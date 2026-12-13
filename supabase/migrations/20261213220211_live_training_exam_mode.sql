-- Preserve existing modes and templates. A release only applies to this run.
alter table public.traumasim_sessions
 add column if not exists review_released_at timestamptz,
 drop constraint if exists traumasim_sessions_triage_mode_check,
 add constraint traumasim_sessions_triage_mode_check check (triage_mode in ('automatic','choose','exam'));
alter table traumasim_private.exercise_templates
 drop constraint if exists exercise_templates_triage_mode_check,
 add constraint exercise_templates_triage_mode_check check (triage_mode in ('automatic','choose','exam'));
alter table traumasim_private.triage_decisions
 add column if not exists action_at timestamptz,
 drop constraint if exists triage_decisions_selection_check,
 add constraint triage_decisions_selection_check check(selection in ('green','yellow','red','affected','black','unaffected'));

create or replace function traumasim_private.student_snapshot_core(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer, capture_target boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
 exercise public.traumasim_sessions%rowtype;
 patient public.traumasim_patients%rowtype;
 model jsonb;
 base_model jsonb;
 manual_category text;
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
 previous_bp_time integer;
 cuff_time integer;
 cuff_category text;
 cuff_sample jsonb;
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
 decision traumasim_private.triage_decisions%rowtype;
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
     and revision = p_start_revision and started_at is null and exercise.review_released_at is null;
 end if;

 select p.* into patient from public.traumasim_patients p
 where p.session_id = exercise.id and p.patient_key = p_patient;
 if not found then
   if exercise_access then
     raise exception using errcode = 'P0002', message = 'Diese Station gehört nicht zu deiner Übung.';
   end if;
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 -- Exam care belongs to the confirmed choice on this station. Shared first
 -- timestamps remain available to instructors, but cannot open another monitor.
 if exercise.triage_mode='exam' then
   if p_seen_revision=patient.revision and p_selection ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
     select d.* into decision from traumasim_private.triage_decisions d
       where d.patient_id=patient.id and d.event_id=p_selection::uuid;
   end if;
   patient.first_care_at:=case when decision.selection in ('green','yellow','red') then decision.action_at end;
   patient.first_support_at:=case when decision.selection='affected' then decision.action_at end;
   patient.first_finding_at:=case when decision.selection in ('black','unaffected') then decision.action_at end;
 end if;
 model := patient.scenario_model;
 if model is null then
   select m.model into model from traumasim_private.models m
   where m.case_key = p_case and m.patient_key = p_patient;
 end if;
 if model is null then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 base_model := traumasim_private.builtin_clinical_view(p_patient,model);
 manual_category := traumasim_private.manual_category_at(patient.state,null);
 model := traumasim_private.live_model(base_model,manual_category);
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
 vitals := traumasim_private.live_vitals(base_model, manual_category, seconds);
 bp_interval := case when model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end;
 next_bp_time := first_bp_time;
 if run_seconds >= first_bp_time then
   -- Keep the schedule tied to care. A monitor-free interval produces no cuff reading.
   cuff_time := first_bp_time + floor((least(run_seconds,greatest(duration,first_bp_time)) - first_bp_time) / bp_interval)::integer * bp_interval;
   next_bp_time := cuff_time + bp_interval;
   while cuff_time >= first_bp_time loop
     cuff_category := traumasim_private.manual_category_at(patient.state,cuff_time);
     cuff_sample := traumasim_private.live_vitals(base_model,cuff_category,least(duration,cuff_time));
     if coalesce(cuff_category,traumasim_private.patient_category(base_model,p_patient,patient.scenario_model is not null,
          least(duration,cuff_time),cuff_sample)) not in ('affected','black') then
       if bp_time is null then
         bp_time := cuff_time;
         bp_values := cuff_sample;
       else
         previous_bp_time := cuff_time;
         previous_bp_values := cuff_sample;
         exit;
       end if;
     end if;
     cuff_time := cuff_time - bp_interval;
   end loop;
   -- Only pauses before a completed measurement shift its wall-clock timestamp.
   select coalesce(sum(p.duration), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time), 0),
          coalesce(sum(p.duration) filter (where p.at < previous_bp_time), 0)
   into tracked_pause_seconds, bp_pause_seconds, previous_bp_pause_seconds
   from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb)) as p(at numeric, duration numeric);
   -- Older exercises may contain pauses without a recorded position.
   if tracked_pause_seconds = patient.accumulated_pause_seconds then
     bp_wall_time := patient.started_at + make_interval(secs => (bp_time + bp_pause_seconds)::double precision);
     if previous_bp_values is not null then
       previous_bp_wall_time := patient.started_at + make_interval(
         secs => (previous_bp_time + previous_bp_pause_seconds)::double precision);
     end if;
   end if;
 end if;
 if patient.paused_at is null and next_bp_time <= greatest(duration, first_bp_time)
    and (progression->>'to' is distinct from 'black' or next_bp_time < duration) then
   next_bp_wall_time := patient.started_at + make_interval(
     secs => (next_bp_time + patient.accumulated_pause_seconds)::double precision);
   if next_bp_wall_time >= exercise.expires_at then
     next_bp_wall_time := null;
   end if;
 end if;
 category := coalesce(manual_category,traumasim_private.patient_category(model, p_patient, patient.scenario_model is not null, seconds, vitals));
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
 if manual_category is not null then
   current_voice := traumasim_private.manual_voice(model,p_patient);
   observation := current_voice->>'condition';
 elsif model ? 'builtin_voice_stages' then
   select stage - 'at_seconds' into current_voice
   from jsonb_array_elements(model->'builtin_voice_stages') stage
   where (stage->>'at_seconds')::integer <= seconds
   order by (stage->>'at_seconds')::integer desc limit 1;
   observation := coalesce(current_voice->>'condition', observation);
 end if;
 -- A team can record its own category from first contact.
 can_select := exercise.triage_mode in ('choose','exam') and patient.started_at is not null
   and exercise.review_released_at is null;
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
   'review_released', exercise.review_released_at is not null,
   'observation', case when can_select then observation end,
   'current_voice', current_voice,
   'primary_survey', survey,
   'triage', case
     when exercise.triage_mode='exam' and exercise.review_released_at is not null and decision.event_id is not null then
       jsonb_build_object('category',decision.target,'red',decision.target='red','condition',null,
         'reason','Soll-Sichtung zum Zeitpunkt deiner Entscheidung.')
     when (exercise.triage_mode = 'automatic' and patient.started_at is not null
     and (seconds >= triage_delay or ((patient.state ? 'category_changes') and patient.first_triage_at is not null)))
     or (can_select and exercise.triage_mode='choose' and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'affected', 'black'))
     or (capture_target and can_select and exercise.triage_mode='exam' and p_seen_revision=patient.revision)
     then jsonb_build_object(
     'category', category, 'red', category = 'red',
     'condition', observation,
     'reason', coalesce(generated_story->>'reason', case when manual_category is not null then current_voice->>'condition' end, case when category = 'black' then 'Im Übungsmodell verstorben'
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
       's', previous_bp_values->'s', 'd', previous_bp_values->'d', 'at', previous_bp_time,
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
   'intro', case when manual_category is not null then ''
     when model->>'station_kind' = 'truck' and model->>'car_entrapment' = 'door'
     then regexp_replace(model->>'intro', 'Tür und B-Säule eingeklemmt[.]$', 'Tür und Kabinenrahmen eingeklemmt.')
     when generated_story is not null and (model->>'car_seat' like 'rear-%'
       or model->>'name' ~ ' · hinten (links|Mitte|rechts)$')
     then regexp_replace(model->>'intro', 'zwischen Sitz und Armaturenbrett eingeklemmt[.]$',
       'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.')
     else model->>'intro' end,
   'story', case
     when manual_category is not null then current_voice->>'story'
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
revoke all on function traumasim_private.student_snapshot_core(text,text,text,integer,text,integer,boolean) from public, anon, authenticated;

create or replace function traumasim_private.student_snapshot(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer
) returns jsonb language sql set search_path = '' as $$
 select traumasim_private.student_snapshot_core(p_case,p_patient,p_code,p_start_revision,p_selection,p_seen_revision,false);
$$;

create or replace function traumasim_private.action_snapshot(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_selection text
) returns jsonb language plpgsql set search_path = '' as $$
declare
 snapshot jsonb;
begin
 snapshot := traumasim_private.student_snapshot(p_case, p_patient, p_code, null, null, null);
 if split_part(p_code, '.', 2) like 'p%' or (snapshot->>'revision')::integer is distinct from p_seen_revision then
   return null;
 end if;
 perform 1 from public.traumasim_sessions s where s.id = (snapshot->>'exercise_id')::uuid for update;
 snapshot := traumasim_private.student_snapshot_core(p_case, p_patient, p_code, null, p_selection, p_seen_revision, true);
 if (snapshot->>'revision')::integer is distinct from p_seen_revision or snapshot->>'status' = 'ready' then
   return null;
 end if;
 return snapshot;
end;
$$;

create or replace function traumasim_private.student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_source text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 marked_at timestamptz := clock_timestamp();
 snapshot jsonb;
 exercise public.traumasim_sessions%rowtype;
begin
 snapshot := traumasim_private.student_snapshot(p_case, p_patient, p_code, null, null, null);
 if p_source is not null and p_source not in ('student_choice', 'automatic') then
   raise exception using errcode = '22023', message = 'Die Herkunft der Sichtung ist ungültig.';
 end if;
 if split_part(p_code, '.', 2) like 'p%'
    or (snapshot->'triage_selectable' is distinct from 'true'::jsonb and snapshot->>'triage' is null)
    or (snapshot->>'revision')::integer is distinct from p_seen_revision then
   return jsonb_build_object('recorded', false);
 end if;

 -- Recheck the timing reference, mode and patient revision while serialized with trainer actions.
 select s.* into exercise from public.traumasim_sessions s
 where s.id = (snapshot->>'exercise_id')::uuid and s.inactive_at is null and s.expires_at > clock_timestamp() for update;
 if not found or exercise.triage_mode='exam' or exercise.triage_mode is distinct from snapshot->>'triage_mode' or exercise.expires_at <= clock_timestamp()
    or (p_source = 'student_choice' and exercise.triage_mode <> 'choose')
    or (p_source = 'automatic' and exercise.triage_mode <> 'automatic') then
   return jsonb_build_object('recorded', false);
 end if;
 update public.traumasim_patients p
 set first_triage_at = least(p.first_triage_at, marked_at),
     first_triage_source = case when p.first_triage_at is null or marked_at < p.first_triage_at
       then p_source
       else p.first_triage_source end
 where p.session_id = exercise.id and p.patient_key = p_patient and p.revision = p_seen_revision;
 return jsonb_build_object('recorded', found);
end;
$$;

create or replace function traumasim_private.student_record_choice(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_selection text, p_event_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 snapshot jsonb;
 patient_id_value uuid;
 recorded_time timestamptz;
begin
 if p_event_id is null or p_selection is null or p_selection not in ('green','yellow','red','affected','black','unaffected') then
   raise exception using errcode = '22023', message = 'Ungültige Sichtungsentscheidung.';
 end if;
 snapshot := traumasim_private.action_snapshot(p_case, p_patient, p_code, p_seen_revision, p_selection);
 if snapshot is null or snapshot->>'triage_selectable' is distinct from 'true'
    or snapshot#>>'{triage,category}' is null then
   return jsonb_build_object('recorded', false);
 end if;
 select p.id into strict patient_id_value from public.traumasim_patients p
 where p.session_id = (snapshot->>'exercise_id')::uuid and p.patient_key = p_patient;
 recorded_time := (snapshot->>'server_time')::timestamptz;
 insert into traumasim_private.triage_decisions (patient_id,event_id,recorded_at,elapsed,selection,target)
 values (patient_id_value,p_event_id,recorded_time,(snapshot->>'elapsed')::integer,p_selection,snapshot#>>'{triage,category}')
 on conflict (patient_id,event_id) do nothing;
 if found then
   update public.traumasim_patients set first_triage_at = recorded_time, first_triage_source = 'student_choice'
   where id = patient_id_value and (first_triage_at is null or first_triage_at > recorded_time);
 else
   return jsonb_build_object('recorded', exists (
     select 1 from traumasim_private.triage_decisions d
     where d.patient_id = patient_id_value and d.event_id = p_event_id and d.selection = p_selection));
 end if;
 -- No target is returned on write.
 return jsonb_build_object('recorded', true);
end;
$$;

create or replace function traumasim_private.student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 snapshot jsonb;
 expected_action text;
 exam_choice traumasim_private.triage_decisions%rowtype;
 exam_stamp timestamptz;
 result jsonb;
begin
 -- The internal selection only resolves the model category. No comparison leaves this RPC.
 snapshot := traumasim_private.action_snapshot(p_case, p_patient, p_code, p_seen_revision, 'green');
 if snapshot is null or snapshot#>>'{triage,category}' is null
    or (snapshot->>'triage_mode' = 'choose' and snapshot->>'first_triage_at' is null) then
   return jsonb_build_object('recorded', false);
 end if;
 if snapshot->>'triage_mode'='exam' then
   -- The submitted action must belong to this exact decision. The result is
   -- independent of the model category, including when a choice was incorrect.
   if snapshot->>'review_released'='true' or p_action is null or
      p_action !~ '^(medical|support|finding):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
     return jsonb_build_object('recorded',false);
   end if;
   select d.* into exam_choice from traumasim_private.triage_decisions d
   join public.traumasim_patients p on p.id=d.patient_id
   where p.session_id=(snapshot->>'exercise_id')::uuid and p.patient_key=p_patient
     and d.event_id=split_part(p_action,':',2)::uuid;
   if not found then return jsonb_build_object('recorded',false);end if;
   p_action:=split_part(p_action,':',1);
   expected_action:=case exam_choice.selection when 'affected' then 'support'
     when 'black' then 'finding' when 'unaffected' then 'finding' else 'medical' end;
   if p_action is distinct from expected_action then return jsonb_build_object('recorded',false);end if;
   update traumasim_private.triage_decisions d set action_at=coalesce(d.action_at,(snapshot->>'server_time')::timestamptz)
    where d.patient_id=exam_choice.patient_id and d.event_id=exam_choice.event_id returning action_at into exam_stamp;
 else
   expected_action := case snapshot#>>'{triage,category}'
    when 'affected' then 'support' when 'black' then 'finding' else 'medical' end;
 end if;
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
 if exam_stamp is not null then
   return jsonb_build_object('recorded',true,'first_care_at',case when p_action='medical' then exam_stamp end,
    'first_support_at',case when p_action='support' then exam_stamp end,
    'first_finding_at',case when p_action='finding' then exam_stamp end);
 end if;
 return result;
end;
$$;

create or replace function traumasim_private.decision_timeline(p_patient uuid)
returns jsonb language sql stable set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at', d.recorded_at, 'elapsed', d.elapsed,
   'selection', d.selection, 'target', d.target,'action_at',d.action_at) order by d.recorded_at, d.event_id), '[]'::jsonb)
 from traumasim_private.triage_decisions d where d.patient_id = p_patient;
$$;

create or replace function traumasim_private.finish_run(s public.traumasim_sessions, stamp timestamptz, reason text)
returns void language plpgsql set search_path='' as $$
begin
 -- Caller holds the session lock, which also serializes student and observer changes.
 insert into traumasim_private.exercise_runs(session_id,run_no,ended_at,reason,report,sheet)
 values(s.id,s.run_no,stamp,reason,
   traumasim_private.exercise_report(s,stamp) || jsonb_build_object('active',false,'ended_at',stamp),
   coalesce((select o.sheet from traumasim_private.exercise_observation_sheets o where o.session_id=s.id),
     traumasim_private.empty_observation_sheet()));
 delete from traumasim_private.exercise_observation_sheets o where o.session_id=s.id;
 delete from traumasim_private.exercise_team t where t.session_id=s.id;
 update public.traumasim_sessions set run_no=run_no+1,review_released_at=null where id=s.id;
end;
$$;

create or replace function traumasim_private.exercise_report(p_exercise public.traumasim_sessions, p_now timestamptz)
returns jsonb language sql stable set search_path = '' as $$
 with timing as (
   select p_exercise.inactive_at is null and p_exercise.expires_at > p_now as active,
     least(p_now, p_exercise.expires_at, p_exercise.inactive_at) as course_at
 )
 select jsonb_build_object(
   'id', p_exercise.id,
   'title', p_exercise.title,'triage_mode',p_exercise.triage_mode,'review_released_at',p_exercise.review_released_at,
   'active', timing.active,
   'created_at', p_exercise.created_at,
   'ended_at', case when not timing.active then coalesce(p_exercise.inactive_at, p_exercise.expires_at) end,
   'arrived_at', p_exercise.arrived_at,
   'patients', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', p.patient_key,'triage_mode',p_exercise.triage_mode,
       'identity', p.identity_profile,
       'name', coalesce(nullif(patient_model.model->>'name', ''), case
         when p_exercise.case_key = 'vu-baum' and p.patient_key = 'fahrer' then 'Fahrer'
         when p_exercise.case_key = 'vu-baum' and p.patient_key = 'beifahrer' then 'Beifahrer'
         else p.patient_key end),
       'status', case when p.started_at is null then 'ready'
         when t.seconds >= patient_model.duration then 'finished'
         when p.paused_at is not null or not timing.active then 'paused' else 'running' end,
       'category', coalesce(traumasim_private.manual_category_at(p.state,null),
         traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
           t.seconds, traumasim_private.vitals(patient_model.model, t.seconds))),
       'elapsed', floor(t.seconds),
       'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at,
   'first_finding_at', p.first_finding_at,
   'first_support_seconds', floor(extract(epoch from (p.first_support_at - p_exercise.arrived_at))),
   'first_finding_seconds', floor(extract(epoch from (p.first_finding_at - p_exercise.arrived_at))),
   'triage_decisions', traumasim_private.decision_timeline(p.id),
   'first_contact_seconds', floor(extract(epoch from (p.started_at - p_exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - p_exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - p_exercise.arrived_at)))
     ) order by p.patient_key)
     from public.traumasim_patients p
     left join traumasim_private.models m on m.case_key = p_exercise.case_key and m.patient_key = p.patient_key
     cross join lateral (select coalesce(p.scenario_model, m.model) as model,
       traumasim_private.patient_duration(traumasim_private.live_model(coalesce(p.scenario_model, m.model),traumasim_private.manual_category_at(p.state,null))) as duration) patient_model
     cross join lateral (select least(patient_model.duration,
       traumasim_private.elapsed(p.started_at, least(p.paused_at, timing.course_at),
         p.accumulated_pause_seconds, timing.course_at)) as seconds) t
     where p.session_id = p_exercise.id
   ), '[]'::jsonb)
 )
 from timing;
$$;

create or replace function traumasim_private.trainer(
 p_action text default 'list', p_session uuid default null, p_patient text default null, p_title text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise public.traumasim_sessions%rowtype;
 template traumasim_private.exercise_templates%rowtype;
 template_patients jsonb;
 new_session_id uuid;
 renamed_title text;
 snapshot_time timestamptz;
 archive_time timestamptz;
 exercise_active boolean;
 selected_email text;
 recipient_account uuid;
 share_token text;
 result jsonb;
begin

 if p_action = 'shared_report' then
   if p_title is null or p_title !~ '^[0-9a-f]{64}$' then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   select traumasim_private.exercise_report(s, clock_timestamp()) into result
   from traumasim_private.exercise_shares sh
   join public.traumasim_sessions s on s.id = sh.session_id
   join auth.users u on u.id = sh.recipient_id and lower(u.email) = sh.recipient_email
   where sh.token_hash = sha256(decode(p_title, 'hex')) and u.id = trainer and u.email_confirmed_at is not null;
   if not found then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   return result;
 end if;

 if p_action = 'list_overview' then
   return traumasim_private.list_overview(trainer, clock_timestamp());
 end if;

 if p_action = 'list' then
   select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'expires_at', s.expires_at)
     order by s.created_at desc), '[]'::jsonb) into result
   from public.traumasim_sessions s
   where s.trainer_id = trainer and s.inactive_at is null and s.expires_at > clock_timestamp();
   return result;
 end if;

 if p_action = 'list_templates' then
   select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title)
     order by t.created_at desc), '[]'::jsonb) into result
   from traumasim_private.exercise_templates t where t.trainer_id = trainer;
   return result;
 end if;

 if (p_action in ('create', 'create_empty', 'save_template') or (p_action = 'start_template' and p_title is not null))
    and (p_title is null or length(btrim(p_title)) not between 1 and 120) then
   raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
 end if;

 if p_action = 'start_template' then
   select t.* into template from traumasim_private.exercise_templates t
   where t.id = p_session and t.trainer_id = trainer;
   if not found then
     raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
   end if;
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key, triage_mode)
   values (new_session_id, coalesce(btrim(p_title), template.title), trainer, case when template.case_key like 'custom-%'
     then 'custom-' || new_session_id::text else template.case_key end, template.triage_mode)
   returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key, scenario_model)
   select exercise.id, p.patient_key, p.scenario_model
   from jsonb_to_recordset(template.patients) as p(patient_key text, scenario_model jsonb);
 elsif p_action = 'create_empty' then
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key)
   values (new_session_id, btrim(p_title), trainer, 'custom-' || new_session_id::text)
   returning * into exercise;
 elsif p_action = 'create' then
   insert into public.traumasim_sessions (title, trainer_id)
   values (btrim(p_title), trainer) returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key)
   select exercise.id, m.patient_key from traumasim_private.models m where m.case_key = exercise.case_key;
 else
   select s.* into exercise
   from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer
   for update;
   if not found then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   snapshot_time := clock_timestamp();
   exercise_active := exercise.inactive_at is null and exercise.expires_at > snapshot_time;
   if exercise_active and p_action <> 'reset_all'
      and exercise.last_reset_day < (snapshot_time at time zone 'Europe/Berlin')::date then
     if traumasim_private.reset_due_exercise(exercise.id, snapshot_time) then
       select s.* into exercise from public.traumasim_sessions s where s.id = p_session;
     end if;
   end if;
   if p_action = 'archive_report' then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Der Archivbericht ist nur bei inaktiven Übungen verfügbar.';
     end if;
     return traumasim_private.exercise_report(exercise, snapshot_time);
   end if;

   if p_action = 'share_list' then
     select coalesce(jsonb_agg(jsonb_build_object('email', sh.recipient_email, 'created_at', sh.created_at)
       order by sh.created_at desc, sh.recipient_email), '[]'::jsonb) into result
     from traumasim_private.exercise_shares sh where sh.session_id = exercise.id;
     return result;
   end if;

   if p_action in ('share_create', 'share_revoke') then
     selected_email := lower(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
     if selected_email is null or length(selected_email) not between 3 and 254
       or position('@' in selected_email) < 2 then
       raise exception using errcode = '22023', message = 'Gib eine gültige E-Mail-Adresse an.';
     end if;
     if p_action = 'share_revoke' then
       delete from traumasim_private.exercise_shares sh
       where sh.session_id = exercise.id and sh.recipient_email = selected_email;
       return jsonb_build_object('email', selected_email, 'revoked', true);
     end if;
     select (array_agg(u.id))[1] into recipient_account
     from auth.users u
     join traumasim_private.trainers t on t.email = lower(u.email)
     where t.email = selected_email and u.email_confirmed_at is not null
     having count(*) = 1;
     if not found then
       raise exception using errcode = '22023', message = 'Für diese Adresse ist kein bestätigtes Ausbilderkonto verfügbar.';
     end if;
     share_token := traumasim_private.new_share_token();
     insert into traumasim_private.exercise_shares (session_id, recipient_id, recipient_email, token_hash, created_at)
     values (exercise.id, recipient_account, selected_email, sha256(decode(share_token, 'hex')), snapshot_time)
     on conflict (session_id, recipient_email) do update
     set recipient_id = excluded.recipient_id, token_hash = excluded.token_hash, created_at = excluded.created_at;
     return jsonb_build_object('token', share_token, 'email', selected_email);
   end if;

   if p_action in ('reactivate', 'delete_exercise') then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Diese Aktion ist nur bei inaktiven Übungen möglich.';
     end if;
   elsif not exercise_active then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   if p_action in ('reset', 'pause', 'resume', 'mark_triage', 'set_patient_category') and not exists (
     select 1 from public.traumasim_patients p where p.session_id = exercise.id and p.patient_key = p_patient
   ) then
     raise exception using errcode = '22023', message = 'Patient gehört nicht zu dieser Übung';
   end if;
   case p_action
     when 'status' then null;
     when 'rename_exercise' then
       renamed_title := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
       if renamed_title is null or length(renamed_title) not between 1 and 120 then
         raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
       end if;
       update public.traumasim_sessions s set title = renamed_title where s.id = exercise.id
       returning s.* into exercise;
     when 'start_arrival' then
       if exercise.arrived_at is null then
         update public.traumasim_sessions s set arrived_at = snapshot_time where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'clear_arrival' then
       update public.traumasim_sessions s set arrived_at = null where s.id = exercise.id
       returning s.* into exercise;
     when 'mark_triage' then
       update public.traumasim_patients p set first_triage_at = snapshot_time, first_triage_source = 'instructor'
       where p.session_id = exercise.id and p.patient_key = p_patient and p.first_triage_at is null;
     when 'set_patient_category' then
       perform traumasim_private.steer(exercise,p_patient,p_title::jsonb,snapshot_time);
     when 'release_review' then
       if exercise.triage_mode<>'exam' or p_title is distinct from exercise.run_no::text then
         raise exception using errcode='40001',message='Durchlauf oder Modus geändert. Bitte aktualisieren.';
       end if;
       if not exists(select 1 from traumasim_private.triage_decisions d join public.traumasim_patients p on p.id=d.patient_id where p.session_id=exercise.id) then
         raise exception 'Noch keine Sichtungsentscheidung erfasst.';
       end if;
       update public.traumasim_sessions s set review_released_at=coalesce(s.review_released_at,snapshot_time)
        where s.id=exercise.id returning s.* into exercise;
     when 'set_triage_mode' then
       if p_title is distinct from exercise.triage_mode and (exercise.triage_mode='exam' or p_title='exam')
          and (exercise.review_released_at is not null or exists(select 1 from public.traumasim_patients p
              where p.session_id=exercise.id and p.started_at is not null)) then
          raise exception 'Der Überprüfungsmodus kann nur vor dem ersten Patientenkontakt gewechselt werden. Bitte einen neuen Durchlauf starten.';
       end if;
       if p_title is null or p_title not in ('automatic', 'choose','exam') then
         raise exception using errcode = '22023', message = 'Ungültige Einstellung für die Sichtung.';
       end if;
       update public.traumasim_sessions s set triage_mode = p_title where s.id = exercise.id
       returning s.* into exercise;
     when 'save_template', 'update_template' then
       select jsonb_agg(jsonb_build_object('patient_key', p.patient_key, 'scenario_model', p.scenario_model)
         order by p.patient_key)
       into template_patients
       from public.traumasim_patients p where p.session_id = exercise.id;
       if template_patients is null then
         raise exception using errcode = '22023', message = 'Für die Vorlage wird mindestens ein Patient benötigt.';
       end if;
       if p_action = 'save_template' then
         insert into traumasim_private.exercise_templates (trainer_id, title, case_key, patients, triage_mode)
         values (trainer, btrim(p_title), exercise.case_key, template_patients, exercise.triage_mode)
         on conflict (trainer_id, title) do nothing
         returning * into template;
         if not found then
           raise exception using errcode = '22023', message = 'Eine Vorlage mit diesem Namen ist bereits vorhanden.';
         end if;
       else
         if p_patient is null or p_patient !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
           raise exception using errcode = '22023', message = 'Wähle eine gültige Vorlage aus.';
         end if;
         update traumasim_private.exercise_templates t
         set case_key = exercise.case_key, patients = template_patients, triage_mode = exercise.triage_mode
         where t.id = p_patient::uuid and t.trainer_id = trainer
         returning * into template;
         if not found then
           raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
         end if;
       end if;
       return jsonb_build_object('id', template.id, 'title', template.title);
     when 'close', 'reactivate' then
       archive_time := case when p_action = 'close' then snapshot_time
         else coalesce(exercise.inactive_at, exercise.expires_at) end;
       update public.traumasim_patients p
       set paused_at = greatest(p.started_at, archive_time), updated_at = snapshot_time
       where p.session_id = exercise.id and p.started_at is not null and p.paused_at is null
         and traumasim_private.elapsed(p.started_at, null, p.accumulated_pause_seconds, archive_time)
           < traumasim_private.patient_duration(traumasim_private.live_model(p.scenario_model,traumasim_private.manual_category_at(p.state,null)));
       delete from traumasim_private.exercise_team where session_id=exercise.id;
       if p_action = 'close' then
         update public.traumasim_sessions s set inactive_at = archive_time where s.id = exercise.id;
         return jsonb_build_object('id', exercise.id, 'closed', true);
       end if;
       update public.traumasim_sessions s set inactive_at = null, expires_at = snapshot_time + interval '24 hours',
         last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date
       where s.id = exercise.id returning s.* into exercise;
     when 'delete_exercise' then
       delete from public.traumasim_sessions s where s.id = exercise.id;
       return jsonb_build_object('id', exercise.id, 'deleted', true);
     when 'reset', 'reset_all' then
       if p_action='reset_all' then
         if p_title is not null and p_title<>exercise.run_no::text then
           raise exception using errcode='40001',message='Der Durchlauf wurde bereits gewechselt. Bitte aktualisieren.';
         end if;
         perform traumasim_private.finish_run(exercise,snapshot_time,'manual');
       else
         insert into traumasim_private.exercise_events(session_id,run_no,entry)
         values (exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
           'value','Einzelner Patientenverlauf zurückgesetzt'));
       end if;
       perform traumasim_private.reset_patient_runs(exercise.id,
         case when p_action = 'reset' then p_patient end, snapshot_time);
       if p_action = 'reset_all' then
         update public.traumasim_sessions s set arrived_at = null,
           last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'pause' then
       update public.traumasim_patients
       set paused_at = snapshot_time, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient
         and started_at is not null and paused_at is null
         and traumasim_private.elapsed(started_at, paused_at, accumulated_pause_seconds, snapshot_time)
           < traumasim_private.patient_duration(traumasim_private.live_model(scenario_model,traumasim_private.manual_category_at(state,null)));
     when 'resume' then
       update public.traumasim_patients
       set accumulated_pause_seconds = accumulated_pause_seconds + extract(epoch from (snapshot_time - paused_at)),
           state = jsonb_set(state, '{monitor_pauses}', coalesce(state->'monitor_pauses', '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
               'at', extract(epoch from (paused_at - started_at)) - accumulated_pause_seconds,
               'duration', extract(epoch from (snapshot_time - paused_at))
             ))),
           paused_at = null, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient and paused_at is not null;
     else raise exception using errcode = '22023', message = 'Unbekannte Übungsaktion';
   end case;
   if p_action in ('pause','resume') and found then
     insert into traumasim_private.exercise_events(session_id,run_no,entry)
     values(exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
       'value',case when p_action='pause' then 'Verlauf pausiert' else 'Verlauf fortgesetzt' end));
   end if;
 end if;

 snapshot_time := clock_timestamp();
 select jsonb_agg(jsonb_build_object(
   'id', p.patient_key,'triage_mode',exercise.triage_mode,
   'identity', p.identity_profile,
   'code', traumasim_private.patient_code(exercise.id, p.patient_key, exercise.signing_key),
   'preview_code', traumasim_private.preview_code(exercise.id, p.patient_key, exercise.signing_key),
   'model', patient_model.model - 'builtin_voice_stages',
   'voice_stages', patient_model.model->'builtin_voice_stages',
   'revision', p.revision,
   'category_version', coalesce(jsonb_array_length(p.state->'category_changes'),0),
   'manual_category', steering.category,
   'live_voice', traumasim_private.manual_voice(live.model,p.patient_key),
   'live_vitals', case when live_survey.category not in ('black','affected') then live_vitals.sample end,
   'primary_survey', traumasim_private.primary_survey(live.model, p.patient_key,
     live_survey.category, live_vitals.sample, live_survey.bp),
   'station_stories', case when initial_story.payload is not null then jsonb_build_object(
     'before', initial_story.payload - 'additional',
     'after', case when patient_model.model->'progression'->>'to' is not null
       then traumasim_private.station_story(patient_model.model, p.patient_key,
         patient_model.model->'progression'->>'to') - 'additional' end,
     'reduced_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 12) - 'additional' end,
     'low_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 8) - 'additional' end,
     'additional', initial_story.payload->'additional'
   ) end,
   'custom', p.scenario_model is not null,
   'elapsed', floor(t.seconds),
   'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at,
   'first_finding_at', p.first_finding_at,
   'first_support_seconds', floor(extract(epoch from (p.first_support_at - exercise.arrived_at))),
   'first_finding_seconds', floor(extract(epoch from (p.first_finding_at - exercise.arrived_at))),
   'triage_decisions', traumasim_private.decision_timeline(p.id),
   'first_contact_seconds', floor(extract(epoch from (p.started_at - exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - exercise.arrived_at))),
   'category', case when p.started_at is not null or steering.category is not null then live_survey.category end,
   'status', case when p.started_at is null then 'ready'
     when t.seconds >= limit_time.duration then 'finished' when p.paused_at is not null then 'paused' else 'running' end
 ) order by p.patient_key) into result
 from public.traumasim_patients p
 left join traumasim_private.models m on m.case_key = exercise.case_key and m.patient_key = p.patient_key
 cross join lateral (select traumasim_private.builtin_clinical_view(p.patient_key, coalesce(p.scenario_model, m.model)) as model) patient_model
 cross join lateral (select case when p.patient_key like any (array['car-%', 'truck-%', 'object-%'])
   then traumasim_private.station_story(patient_model.model, p.patient_key,
     coalesce(patient_model.model->'progression'->>'from',
       traumasim_private.patient_category(patient_model.model, p.patient_key, true, 0,
         traumasim_private.vitals(patient_model.model, 0))))
   end as payload) initial_story
 cross join lateral (select traumasim_private.manual_category_at(p.state,null) as category) steering
 cross join lateral (select traumasim_private.live_model(patient_model.model,steering.category) as model) live
 cross join lateral (select traumasim_private.patient_duration(live.model) as duration) limit_time
 cross join lateral (select least(limit_time.duration,
   traumasim_private.elapsed(p.started_at, p.paused_at, p.accumulated_pause_seconds, snapshot_time)) as seconds) t
 cross join lateral (select traumasim_private.live_vitals(patient_model.model,steering.category,t.seconds) as sample,
   case when patient_model.model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end as bp_interval) live_vitals
 cross join lateral (select
   coalesce(steering.category,traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
     t.seconds, live_vitals.sample)) as category,
   case when steering.category is not null then live_vitals.sample
     when t.seconds >= 70 then traumasim_private.vitals(patient_model.model,
       70 + floor((t.seconds - 70) / live_vitals.bp_interval) * live_vitals.bp_interval) end as bp
 ) live_survey
 where p.session_id = exercise.id;
 return jsonb_build_object('id', exercise.id, 'title', exercise.title, 'case', exercise.case_key,
   'expires_at', exercise.expires_at, 'patients', coalesce(result, '[]'::jsonb), 'triage_mode', exercise.triage_mode,'review_released_at',exercise.review_released_at,
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,'run_no',exercise.run_no,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;
