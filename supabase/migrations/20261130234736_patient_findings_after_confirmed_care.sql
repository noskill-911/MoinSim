create or replace function traumasim_private.student_snapshot(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer
) returns jsonb language plpgsql set search_path = '' as $$
declare
 exercise public.traumasim_sessions%rowtype;
 patient public.traumasim_patients%rowtype;
 model jsonb;
 snapshot_time timestamptz;
 seconds numeric;
 run_seconds numeric;
 care_start numeric;
 care_seconds numeric;
 first_bp_time integer;
 pause_entry record;
 survey jsonb;
 duration integer;
 progression jsonb;
 vitals jsonb;
 bp_interval integer;
 bp_time integer;
 bp_values jsonb;
 previous_bp_values jsonb;
 bp_wall_time timestamptz;
 previous_bp_wall_time timestamptz;
 next_bp_wall_time timestamptz;
 next_bp_time integer;
 tracked_pause_seconds numeric;
 bp_pause_seconds numeric;
 previous_bp_pause_seconds numeric;
 affected boolean;
 static_black boolean;
 category text;
 triage_delay integer;
 condition_index integer;
 observation text;
 generated_story jsonb;
 current_voice jsonb;
 can_select boolean;
 exercise_access boolean := split_part(p_code, '.', 2) like 'j%';
 preview_access boolean := split_part(p_code, '.', 2) like 'p%';
begin
 if p_code is null or p_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[jp]?[0-9a-f]{64}$' then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 select s.* into exercise
 from public.traumasim_sessions s
 where s.id = split_part(p_code, '.', 1)::uuid and s.case_key = p_case
   and s.trainer_id is not null
   and s.inactive_at is null and s.expires_at > clock_timestamp();
 if not found or p_patient is null
   or sha256(convert_to(case
        when exercise_access then traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key)
        when preview_access then traumasim_private.preview_code(exercise.id, p_patient, exercise.signing_key)
        else traumasim_private.patient_code(exercise.id, p_patient, exercise.signing_key) end, 'UTF8'))
        <> sha256(convert_to(p_code, 'UTF8')) then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 if exercise_access and p_patient like any (array['car-%', 'truck-%', 'object-%']) then
   raise exception using errcode = 'P0002', message = 'Für diesen Patienten ist der einzelne Stations-QR erforderlich.';
 end if;

 -- A first scan can arrive before cron has acquired this exercise's lock.
 if not preview_access and exercise.last_reset_day < (clock_timestamp() at time zone 'Europe/Berlin')::date then
   perform traumasim_private.reset_due_exercise(exercise.id, clock_timestamp());
 end if;

 if p_start_revision is not null and not preview_access then
   -- Serialize starts with whole-exercise resets and instructor commands.
   select s.* into exercise from public.traumasim_sessions s
   where s.id = exercise.id and s.inactive_at is null and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
   end if;
   update public.traumasim_patients
   set started_at = clock_timestamp(), updated_at = clock_timestamp()
   where session_id = exercise.id and patient_key = p_patient
     and revision = p_start_revision and started_at is null;
 end if;

 select p.* into patient from public.traumasim_patients p
 where p.session_id = exercise.id and p.patient_key = p_patient;
 if not found then
   if exercise_access then
     raise exception using errcode = 'P0002', message = 'Diese Station gehört nicht zu deiner Übung.';
   end if;
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 model := patient.scenario_model;
 if model is null then
   select m.model into model from traumasim_private.models m
   where m.case_key = p_case and m.patient_key = p_patient;
 end if;
 if model is null then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 model := traumasim_private.builtin_clinical_view(p_patient,model);
 snapshot_time := clock_timestamp();
 duration := traumasim_private.patient_duration(model);
 progression := model->'progression';
 run_seconds := traumasim_private.elapsed(patient.started_at, patient.paused_at, patient.accumulated_pause_seconds, snapshot_time);
 seconds := least(duration, run_seconds);
 if patient.first_care_at is not null and patient.started_at is not null then
   -- Locate the confirmation on the simulation clock, including confirmations during a pause.
   care_start := extract(epoch from (patient.first_care_at - patient.started_at));
   for pause_entry in
     select p.at, p.duration from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb))
       as p(at numeric, duration numeric) order by p.at
   loop
     exit when care_start <= pause_entry.at;
     care_start := greatest(pause_entry.at, care_start - pause_entry.duration);
   end loop;
   if patient.paused_at < patient.first_care_at then
     care_start := care_start - extract(epoch from (patient.first_care_at - patient.paused_at));
   end if;
   care_start := greatest(0, care_start);
   care_seconds := greatest(0, run_seconds - care_start);
   first_bp_time := ceil(care_start + 70)::integer;
 end if;
 vitals := traumasim_private.vitals(model, seconds);
 bp_interval := case when model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end;
 if run_seconds >= first_bp_time then
   -- Hold the last completed cuff reading. Allow a first measurement even after the case plateau.
   bp_time := first_bp_time + floor((least(run_seconds, greatest(duration, first_bp_time)) - first_bp_time) / bp_interval)::integer * bp_interval;
   bp_values := traumasim_private.vitals(model, least(duration, bp_time));
   if bp_time > first_bp_time then
     previous_bp_values := traumasim_private.vitals(model, least(duration, bp_time - bp_interval));
   end if;
   -- Only pauses before a completed measurement shift its wall-clock timestamp.
   select coalesce(sum(p.duration), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time - bp_interval), 0)
   into tracked_pause_seconds, bp_pause_seconds, previous_bp_pause_seconds
   from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb)) as p(at numeric, duration numeric);
   -- Older exercises may contain pauses without a recorded position.
   if tracked_pause_seconds = patient.accumulated_pause_seconds then
     bp_wall_time := patient.started_at + make_interval(secs => (bp_time + bp_pause_seconds)::double precision);
     if previous_bp_values is not null then
       previous_bp_wall_time := patient.started_at + make_interval(
         secs => (bp_time - bp_interval + previous_bp_pause_seconds)::double precision);
     end if;
   end if;
 end if;
 next_bp_time := coalesce(bp_time + bp_interval, first_bp_time);
 if patient.paused_at is null and next_bp_time <= greatest(duration, first_bp_time)
    and (progression->>'to' is distinct from 'black' or next_bp_time < duration) then
   next_bp_wall_time := patient.started_at + make_interval(
     secs => (next_bp_time + patient.accumulated_pause_seconds)::double precision);
   if next_bp_wall_time >= exercise.expires_at then
     next_bp_wall_time := null;
   end if;
 end if;
 category := traumasim_private.patient_category(model, p_patient, patient.scenario_model is not null, seconds, vitals);
 affected := category = 'affected';
 static_black := model->'black' = 'true'::jsonb;
 -- Training timings follow the category available at the current patient time.
 triage_delay := case category when 'affected' then 10 when 'green' then 10 when 'yellow' then 20 else 35 end;
 condition_index := case
   when p_patient = 'beifahrer' then least(3, floor(seconds / 420)::integer)
   when (vitals->>'g')::integer <= 12 then 3
   when (vitals->>'s')::integer < 100 then 2
   when (vitals->>'h')::integer >= 110 then 1
   else 0 end;
 observation := case
   when static_black then 'Die Person reagiert nicht.'
   when category = 'black' then 'Die Person reagiert im Übungsmodell nicht mehr.'
   when progression->>'from' = 'green' then case category
     when 'green' then 'Wach und orientiert. Schmerzen am Unterschenkel, kann noch selbst gehen.'
     else 'Der Unterschenkel schwillt an. Die Schmerzen nehmen zu, Auftreten ist nicht mehr möglich.' end
   when progression->>'to' = 'red' and category = 'red' then 'Die Person wird blass und benommen. Der Kreislauf verschlechtert sich.'
   else model->'condition'->>condition_index end;
 generated_story := traumasim_private.station_story(model, p_patient, category, (vitals->>'g')::integer);
 observation := coalesce(generated_story->>'condition', observation);
 if model ? 'builtin_voice_stages' then
   select stage - 'at_seconds' into current_voice
   from jsonb_array_elements(model->'builtin_voice_stages') stage
   where (stage->>'at_seconds')::integer <= seconds
   order by (stage->>'at_seconds')::integer desc limit 1;
   observation := coalesce(current_voice->>'condition', observation);
 end if;
 -- A team can record its own category from first contact.
 can_select := exercise.triage_mode = 'choose' and patient.started_at is not null;
 if care_seconds is not null then
   survey := traumasim_private.primary_survey(model, p_patient, category, vitals, bp_values)
     || jsonb_build_object('risks','[]'::jsonb,'note',null,'focus','[]'::jsonb);
   -- The survey must not disclose numerical findings ahead of the monitor.
   if category not in ('black','affected') then
     if care_seconds < 40 then
       survey := jsonb_set(survey, '{findings,B}', '"Befund wird erhoben …"');
     end if;
     if care_seconds < 25 then
       survey := jsonb_set(survey, '{findings,C}', '"Befund wird erhoben …"');
     end if;
     if care_seconds < 45 then
       survey := jsonb_set(survey, '{findings,D}', '"Befund wird erhoben …"');
     end if;
   end if;
 end if;
 return jsonb_build_object(
   'exercise_id', exercise.id,
   'identity', patient.identity_profile,
   'revision', patient.revision,
   'first_triage_at', patient.first_triage_at,
   'first_care_at', patient.first_care_at,
   'first_support_at', patient.first_support_at,
   'first_finding_at', patient.first_finding_at,
   'status', case when patient.started_at is null then 'ready'
     when seconds >= duration then 'finished' when patient.paused_at is not null then 'paused' else 'running' end,
   'elapsed', floor(seconds),
   'server_time', snapshot_time,
   'triage_mode', exercise.triage_mode,
   'triage_selectable', can_select,
   'observation', case when can_select then observation end,
   'current_voice', current_voice,
   'primary_survey', survey,
   'triage', case when (exercise.triage_mode = 'automatic' and seconds >= triage_delay)
     or (can_select and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'affected', 'black'))
     then jsonb_build_object(
     'category', category, 'red', category = 'red',
     'condition', observation,
     'reason', coalesce(generated_story->>'reason', case when category = 'black' then 'Im Übungsmodell verstorben'
       when affected then 'Unverletzt, aufgewühlt und betreuungsbedürftig'
       when category = 'red' then coalesce(nullif(model->>'triageReason', ''),
       'Soll-SK nach vereinfachter Übungsregel für Puls, systolischen Blutdruck oder Bewusstseinslage.')
       when category = 'green' then 'Gehfähig; Nachsichtung vorgesehen'
       when patient.scenario_model is not null then 'Schwer verletzt, ohne erkennbare vitale Bedrohung (Übungsmodell)'
       when p_patient = 'beifahrer' then 'Schwer verletzt, zunächst ohne erkennbare vitale Bedrohung'
       else 'Schwere Verletzung, Kreislauf zunächst kompensiert' end)
   ) end,
   'monitor', case when not affected and category <> 'black' and care_seconds is not null then jsonb_strip_nulls(jsonb_build_object(
     'h', case when care_seconds >= 25 then vitals->'h' end,
     'o', case when care_seconds >= 25 then vitals->'o' end,
     'r', case when care_seconds >= 40 then vitals->'r' end,
     'g', case when care_seconds >= 45 then vitals->'g' end,
     's', bp_values->'s',
     'd', bp_values->'d',
     'bp_at', bp_time,
     'bp_wall_at', bp_wall_time,
     'bp_next_wall_at', next_bp_wall_time,
     'bp_previous', case when previous_bp_values is not null then jsonb_build_object(
       's', previous_bp_values->'s', 'd', previous_bp_values->'d', 'at', bp_time - bp_interval,
       'wall_at', previous_bp_wall_time
     ) end,
     'ecg', case when care_seconds >= 90 then true end
   )) end,
   -- Preserve the complete snapshot for previously loaded student pages.
   'vitals', case when not affected and category <> 'black' and care_seconds >= 120 then vitals || jsonb_build_object('s', bp_values->'s', 'd', bp_values->'d') end
 ) || case when patient.scenario_model is not null then jsonb_build_object('brief', jsonb_build_object(
   'title', exercise.title,
   'name', coalesce(case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' and model ? 'bus_briefing' then
     'Bus · ' || split_part(p_patient, '-', 3) || case when split_part(p_patient, '-', 3) = '01' then ' Fahrer' else ' Fahrgast' end
     when p_patient like 'car-%' then
     'Pkw ' || (model->>'car_number') || ' – ' || coalesce(case model->>'car_seat'
       when 'driver' then 'Fahrer' when 'front' then 'Beifahrer'
       when 'rear-left' then 'hinten links' when 'rear-center' then 'hinten Mitte'
       when 'rear-right' then 'hinten rechts' end,
       (regexp_match(model->>'name', ' · (Fahrer|Beifahrer|hinten links|hinten Mitte|hinten rechts)(platz)?$'))[1])
     end, model->>'name'),
   'intro', case when model->>'station_kind' = 'truck' and model->>'car_entrapment' = 'door'
     then regexp_replace(model->>'intro', 'Tür und B-Säule eingeklemmt[.]$', 'Tür und Kabinenrahmen eingeklemmt.')
     when generated_story is not null and (model->>'car_seat' like 'rear-%'
       or model->>'name' ~ ' · hinten (links|Mitte|rechts)$')
     then regexp_replace(model->>'intro', 'zwischen Sitz und Armaturenbrett eingeklemmt[.]$',
       'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.')
     else model->>'intro' end,
   'story', case
     when generated_story is not null then concat_ws(E'\n\n', generated_story->>'story',
       'Ergänzende Fallinformation: ' || (generated_story->>'additional'))
     when current_voice is not null then current_voice->>'story'
     when static_black then coalesce(nullif(model->>'story', ''), observation)
     when category = 'black' then 'Die Person gibt im Übungsmodell keine Antwort mehr.'
     else model->>'story' end,
   'questions', case when current_voice is not null then current_voice->>'questions' when category <> 'black' then model->>'questions' end
 )) else '{}'::jsonb end;
end;
$$;

create or replace function traumasim_private.student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 snapshot jsonb;
 expected_action text;
 result jsonb;
begin
 -- The internal selection only resolves the model category. No comparison leaves this RPC.
 snapshot := traumasim_private.action_snapshot(p_case, p_patient, p_code, p_seen_revision, 'green');
 if snapshot is null or snapshot#>>'{triage,category}' is null
    or (snapshot->>'triage_mode' = 'choose' and snapshot->>'first_triage_at' is null) then
   return jsonb_build_object('recorded', false);
 end if;
 expected_action := case snapshot#>>'{triage,category}'
   when 'affected' then 'support' when 'black' then 'finding' else 'medical' end;
 if p_action is distinct from expected_action then
   return jsonb_build_object('recorded', false);
 end if;
 update public.traumasim_patients p
 set first_care_at = case when p_action = 'medical' then coalesce(p.first_care_at, (snapshot->>'server_time')::timestamptz) else p.first_care_at end,
     first_support_at = case when p_action = 'support' then coalesce(p.first_support_at, (snapshot->>'server_time')::timestamptz) else p.first_support_at end,
     first_finding_at = case when p_action = 'finding' then coalesce(p.first_finding_at, (snapshot->>'server_time')::timestamptz) else p.first_finding_at end
 where p.session_id = (snapshot->>'exercise_id')::uuid and p.patient_key = p_patient
 returning jsonb_build_object('recorded', true, 'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at, 'first_finding_at', p.first_finding_at) into result;
 return result;
end;
$$;
