-- Manual changes belong to the patient run. Sampling at a past cuff time must
-- return the category that was active then, including switches back to automatic.
create or replace function traumasim_private.manual_category_at(p_state jsonb, p_seconds numeric)
returns text language sql immutable set search_path = '' as $$
 select nullif(case when p_seconds is null then p_state #>> '{category_changes,-1,category}'
   else (select change->>'category'
     from jsonb_array_elements(p_state->'category_changes') with ordinality as events(change,seq)
     where (change->>'at')::numeric <= p_seconds order by seq desc limit 1) end, 'automatic');
$$;

create or replace function traumasim_private.live_vitals(p_model jsonb, p_manual text, p_seconds numeric)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 sample record;
 phase numeric := p_seconds + coalesce((p_model->>'car_number')::integer,0)*13
   + coalesce((p_model->>'car_patient_number')::integer,0)*7;
begin
 if p_manual is null then return traumasim_private.vitals(p_model, p_seconds); end if;
 if p_manual in ('affected','black') then return null; end if;
 -- Reference frames of the built-in minor, urgent and critical exercise profiles.
 select * into strict sample from (values
   ('green',125,80,86,17,98,15), ('yellow',125,80,103,22,98,15), ('red',94,62,122,26,98,14)
 ) as profiles(category,s,d,h,r,o,g) where profiles.category=p_manual;
 return jsonb_build_object('s',sample.s,'d',sample.d,'o',sample.o,'g',sample.g,
   'h',round(sample.h + 1.4*sin(2*pi()*phase/31) + 0.6*sin(2*pi()*phase/67)),
   'r',round(sample.r + 1.15*sin(2*pi()*phase/33)));
end;
$$;

-- Reuse station descriptions and survey generation with the effective profile.
-- Never persist this overlay into the scenario, print model or template.
create or replace function traumasim_private.live_model(p_model jsonb, p_manual text)
returns jsonb language sql immutable set search_path = '' as $$
 select case when p_manual is null then p_model else
   (p_model - 'progression' - 'builtin_voice_stages') || jsonb_build_object(
     'manual_category',p_manual,'affected',p_manual='affected','black',p_manual='black',
     'car_profile',case p_manual when 'green' then 'minor' when 'yellow' then 'urgent' when 'red' then 'critical' else p_manual end,
     'car_injury',case when p_manual not in ('black','affected') then p_model->'car_injury' end)
   end;
$$;

create or replace function traumasim_private.manual_voice(p_live_model jsonb, p_patient text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 category text := p_live_model->>'manual_category';
 station jsonb;
 condition text;
 story text;
begin
 if category is null then return null; end if;
 station := traumasim_private.station_story(p_live_model,p_patient,category,
   case category when 'red' then 14 when 'black' then 3 else 15 end);
 if station is not null then
   story := concat_ws(E'\n\n',station->>'story','Ergänzende Fallinformation: ' || (station->>'additional'));
   condition := station->>'condition';
 else
   select v.story,v.condition into strict story,condition from (values
     ('green','Ich bin wach. Ich habe leichte Beschwerden und kann euch sagen, was passiert ist.','Wach und orientiert. Die Person antwortet klar.'),
     ('yellow','Ich habe starke Schmerzen. Könnt ihr bei mir bleiben?','Wach und ansprechbar. Die Person klagt über deutliche Beschwerden.'),
     ('red','Mir ist schwindelig … Bleibt bitte hier.','Blass und kaltschweißig. Die Person antwortet verzögert.'),
     ('affected','Was ist passiert? Bitte bleibt bei mir.','Aufgewühlt und ansprechbar. Die Person gibt keine Verletzung an.'),
     ('black','Die Person gibt keine Antwort.','Keine Reaktion auf Ansprache. Keine Atembewegungen erkennbar.')
   ) as v(category,story,condition) where v.category=p_live_model->>'manual_category';
 end if;
 return jsonb_build_object('story',story,'questions',null,'intro','','condition',condition);
end;
$$;

revoke all on function traumasim_private.manual_category_at(jsonb,numeric),
 traumasim_private.live_vitals(jsonb,text,numeric), traumasim_private.live_model(jsonb,text),
 traumasim_private.manual_voice(jsonb,text) from public, anon, authenticated;

create or replace function traumasim_private.primary_survey(
 p_model jsonb, p_patient text, p_category text, p_vitals jsonb, p_bp jsonb
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 bus_seat text := case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' then split_part(p_patient, '-', 3) end;
 profile text := coalesce(p_model->>'car_profile', case p_model->'progression'->>'to'
   when 'yellow' then 'green-yellow' when 'red' then 'urgent-red' when 'black' then 'red-ex'
 end);
 station boolean := p_patient like any (array['car-%', 'truck-%', 'object-%']);
 gcs integer := (p_vitals->>'g')::integer;
 pulse integer := (p_vitals->>'h')::integer;
 systolic integer := (p_bp->>'s')::integer;
 x_finding text := 'Keine kritische äußere Blutung im Fallprofil beschrieben.';
 a_finding text := 'Atemweg und HWS-Befund sind im Fallprofil nicht gesondert beschrieben.';
 b_finding text;
 c_finding text;
 d_finding text;
 e_finding text;
 focus text[] := '{}';
 risks text[] := '{}';
begin
 if p_model is null then return null; end if;

 if p_category = 'black' then
   b_finding := 'Keine Atembewegungen erkennbar.';
   c_finding := 'Kein Kreislauf im Übungsmodell dargestellt.';
   d_finding := 'Keine Reaktion auf Ansprache.';
   focus := array['B', 'C', 'D'];
 elsif p_category = 'affected' then
   b_finding := 'Keine Atembeschwerden im Fallprofil beschrieben.';
   c_finding := 'Keine Kreislaufbeschwerden im Fallprofil beschrieben.';
   d_finding := 'Ansprechbar und orientiert. Wirkt aufgewühlt.';
   e_finding := 'Unverletzt betroffen. Betreuung steht im Vordergrund.';
   focus := array['E'];
 else
   b_finding := format('AF %s/min · SpO₂ %s %%', p_vitals->>'r', p_vitals->>'o');
   c_finding := concat_ws(' · ', format('Puls %s/min', pulse),
     case when systolic is not null then format('letzter Blutdruck %s/%s mmHg', systolic, p_bp->>'d') end);
   d_finding := format('GCS %s', gcs);
   if gcs < 15 then focus := array_append(focus, 'D'); end if;
   if gcs <= 12 then
     risks := array_append(risks, 'A · Bei weiterer Bewusstseinseintrübung kann der Atemweg gefährdet werden.');
   end if;
 end if;

 if p_model ? 'manual_category' and p_category in ('affected','black') then
   -- Keep this role's findings independent of injuries from its scheduled profile.
   null;
 elsif p_patient = 'fahrer' then
   e_finding := 'Linkes Bein im Fußraum eingeklemmt, am Oberschenkel sichtbar deformiert.';
   focus := focus || array['C', 'E'];
   risks := array_append(risks, 'C · Fortschreitender Blutverlust mit zunehmender Kreislaufverschlechterung.');
 elsif p_patient = 'beifahrer' then
   b_finding := 'Schmerzen beim tiefen Einatmen. ' || b_finding;
   e_finding := 'Druckschmerz im Bereich der Rippen.';
   focus := array['B', 'E'];
   risks := array_append(risks, 'B · Schmerzen können die Atemtiefe einschränken.');
 elsif bus_seat is not null and p_category not in ('affected', 'black') then
   e_finding := case bus_seat
     when '01' then 'Schmerz an der linken Schulter, Person gehfähig.'
     when '02' then 'Platzwunde an der Stirn und Kopfschmerzen.'
     when '03' then 'Linker Unterarm schmerzhaft, geschwollen und sichtbar verformt.'
     when '04' then 'Anprall an einer Sitzlehne mit Bauchbeschwerden. Äußerlich kaum Verletzungen sichtbar.'
     when '06' then 'Rechtes Knie schmerzhaft, aber belastbar.'
     when '07' then 'Linkes Sprunggelenk geschwollen. Auftreten ist nicht möglich.'
     when '08' then 'Schmerzen an der rechten Schulter, Arm in Schonhaltung.'
     when '09' then 'Seitlicher Druckschmerz an der Hüfte. Person gehfähig.'
     when '10' then 'Schmerzhafter Finger nach Einklemmung am Sitz.'
   end;
   if p_model ? 'manual_category' and p_category <> 'green' then
     e_finding := replace(e_finding, 'Person gehfähig.', 'Mobilität vor Ort prüfen.');
   end if;
   focus := focus || array['E'];
   if bus_seat = '02' then
     d_finding := case when p_model ? 'builtin_voice_stages' and gcs = 13
       then 'Öffnet die Augen auf Ansprache, antwortet verwirrt, folgt Aufforderungen (E3/V4/M6). '
       when p_model ? 'builtin_voice_stages' and gcs = 12
       then 'Öffnet die Augen auf Ansprache, äußert einzelne Wörter, folgt Aufforderungen (E3/V3/M6). '
       else '' end || d_finding;
     focus := focus || array['D'];
     risks := array_append(risks, 'D · Die Bewusstseinslage kann sich nach dem Kopfaufprall verschlechtern.');
   elsif bus_seat = '04' then
     if p_category = 'red' then
       c_finding := 'Blässe und Kreislaufauffälligkeiten nach dem Bauchanprall. ' || c_finding;
     end if;
     focus := focus || array['C'];
     risks := array_append(risks, 'C · Nach stumpfem Bauchtrauma ist eine verzögerte Kreislaufverschlechterung durch innere Blutung möglich.');
   end if;
 elsif station and p_category not in ('affected', 'black') then
   e_finding := case
     when profile = 'green-yellow' and p_category = 'yellow' then 'Zunehmende Schmerzen und eingeschränkte Beweglichkeit.'
     when profile = 'urgent' then 'Starke Schmerzen und Schonhaltung im betroffenen Bereich.'
     when profile in ('urgent-red', 'red-ex', 'critical') then 'Schmerzen oder Anprall nach dem Unfallmechanismus.'
     when p_category = 'green' then 'Leichte Schmerzen im betroffenen Bereich.'
     else 'Beschwerden nach dem Unfall; siehe Patientenstory.' end;
   if p_model->>'car_entrapment' not in ('none', 'enclosed') then
     e_finding := e_finding || ' Die Einklemmung begrenzt die Untersuchung.';
   elsif p_model->>'car_entrapment' = 'enclosed' then
     e_finding := e_finding || ' Die Person ist eingeschlossen.';
   end if;
   focus := focus || array['E'];
   if profile in ('urgent-red', 'red-ex', 'critical') then
     if p_category = 'red' then
       c_finding := 'Blässe und Hinweise auf Kreislaufverschlechterung. ' || c_finding;
       d_finding := case when gcs <= 8 then 'Keine verständliche Auskunft. '
         when gcs <= 12 then 'Nur kurze, unklare Reaktionen. '
         when gcs < 15 then 'Verzögerte Reaktion auf Ansprache. '
         else 'Wach und orientiert. ' end || d_finding;
       focus := focus || array['C', 'D'];
     end if;
     risks := array_append(risks, 'C/D · Zunehmende Kreislaufstörung und Bewusstseinseintrübung im Verlauf möglich.');
   elsif profile = 'green-yellow' and p_category = 'green' then
     risks := array_append(risks, 'E · Schmerzen können zunehmen und die Beweglichkeit einschränken.');
   end if;
 end if;

 return jsonb_build_object(
   'findings', jsonb_build_object('X', x_finding, 'A', a_finding, 'B', b_finding, 'C', c_finding, 'D', d_finding,
     'E', coalesce(e_finding, 'Weitere Verletzungen und Temperatur sind im Fallprofil nicht gesondert beschrieben.')),
   'focus', focus, 'risks', risks,
   'note', case when station then nullif(btrim(p_model->>'car_injury'), '') end
 );
end;
$$;

create or replace function traumasim_private.student_snapshot(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer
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
   'triage', case when (exercise.triage_mode = 'automatic' and patient.started_at is not null
     and (seconds >= triage_delay or ((patient.state ? 'category_changes') and patient.first_triage_at is not null)))
     or (can_select and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'affected', 'black'))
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

create or replace function traumasim_private.list_overview(p_trainer uuid, p_now timestamptz)
returns jsonb language sql stable set search_path = '' as $$
 with entries as (
   select s.id, s.title, s.case_key, s.expires_at, s.inactive_at,
     least(p_now, s.expires_at, s.inactive_at) as course_at,
     case when s.inactive_at is null and s.expires_at > p_now then 'active' else 'inactive' end as section,
     case when s.inactive_at is null and s.expires_at > p_now then s.created_at
       else coalesce(s.inactive_at, s.expires_at) end as sort_at,
     null::jsonb as saved_patients
   from public.traumasim_sessions s where s.trainer_id = p_trainer
   union all
   select t.id, t.title, t.case_key, null, null, p_now, 'templates', t.created_at, t.patients
   from traumasim_private.exercise_templates t where t.trainer_id = p_trainer
 ), roster as (
   select e.id, e.section, p.patient_key, p.scenario_model, p.started_at,
     p.paused_at, p.accumulated_pause_seconds, p.state
   from entries e join public.traumasim_patients p on p.session_id = e.id
   where e.section <> 'templates'
   union all
   select e.id, e.section, p.patient_key, p.scenario_model, null, null, 0, '{}'::jsonb
   from entries e
   cross join lateral jsonb_to_recordset(e.saved_patients) as p(patient_key text, scenario_model jsonb)
   where e.section = 'templates'
 ), summaries as (
   select e.id, e.section,
     jsonb_build_object(
       'car', count(distinct case when p.patient_key like 'car-%' then split_part(p.patient_key, '-', 2)
         when e.case_key = 'vu-baum' and p.patient_key in ('fahrer', 'beifahrer') then 'preset' end),
       'truck', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'truck-%'),
       'bus', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'bus-%'),
       'object', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'object-%'),
       'patients', count(p.patient_key)
     ) as counts,
     jsonb_build_object(
       'red', count(*) filter (where category.value = 'red'),
       'yellow', count(*) filter (where category.value = 'yellow'),
       'green', count(*) filter (where category.value = 'green'),
       'affected', count(*) filter (where category.value = 'affected'),
       'black', count(*) filter (where category.value = 'black')
     ) as categories
   from entries e
   left join roster p on p.id = e.id and p.section = e.section
   left join traumasim_private.models m on m.case_key = e.case_key and m.patient_key = p.patient_key
   cross join lateral (select coalesce(p.scenario_model, m.model) as model) patient_model
   cross join lateral (select least(traumasim_private.patient_duration(patient_model.model),
     traumasim_private.elapsed(p.started_at, least(p.paused_at, e.course_at), p.accumulated_pause_seconds, e.course_at)
   ) as seconds) t
   cross join lateral (select case when p.patient_key is not null then
     coalesce(traumasim_private.manual_category_at(p.state,null),
       traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
         t.seconds, traumasim_private.vitals(patient_model.model, t.seconds))) end as value) category
   group by e.id, e.section
 ), overview as (
   select e.section, e.sort_at, e.id,
     jsonb_build_object('id', e.id, 'title', e.title, 'counts', s.counts, 'categories', s.categories)
     || case when e.section = 'templates' then '{}'::jsonb
       else jsonb_build_object('expires_at', e.expires_at, 'inactive_at', e.inactive_at) end as item
   from entries e join summaries s on s.id = e.id and s.section = e.section
 )
 select jsonb_build_object(
   'active', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'active'), '[]'::jsonb),
   'inactive', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'inactive'), '[]'::jsonb),
   'templates', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'templates'), '[]'::jsonb)
 )
 from overview;
$$;

create or replace function traumasim_private.exercise_report(p_exercise public.traumasim_sessions, p_now timestamptz)
returns jsonb language sql stable set search_path = '' as $$
 with timing as (
   select p_exercise.inactive_at is null and p_exercise.expires_at > p_now as active,
     least(p_now, p_exercise.expires_at, p_exercise.inactive_at) as course_at
 )
 select jsonb_build_object(
   'id', p_exercise.id,
   'title', p_exercise.title,
   'active', timing.active,
   'created_at', p_exercise.created_at,
   'ended_at', case when not timing.active then coalesce(p_exercise.inactive_at, p_exercise.expires_at) end,
   'arrived_at', p_exercise.arrived_at,
   'patients', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', p.patient_key,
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
 category_request jsonb;
 target_category text;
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
       category_request := p_title::jsonb;
       target_category := category_request->>'category';
       if target_category is null or target_category not in ('red','yellow','green','affected','black','automatic')
          or jsonb_typeof(category_request->'revision') is distinct from 'number'
          or jsonb_typeof(category_request->'version') is distinct from 'number' then
         raise exception using errcode = '22023', message = 'Ungültiger Zustandswechsel.';
       end if;
       update public.traumasim_patients p
       set state = case when coalesce(traumasim_private.manual_category_at(p.state,null),'automatic') = target_category then p.state
         else jsonb_set(p.state,'{category_changes}',coalesce(p.state->'category_changes','[]'::jsonb)
           || jsonb_build_array(jsonb_build_object('category',target_category,'at',
             traumasim_private.elapsed(p.started_at,p.paused_at,p.accumulated_pause_seconds,snapshot_time)))) end,
         updated_at = snapshot_time
       where p.session_id = exercise.id and p.patient_key = p_patient
         and p.revision = (category_request->>'revision')::numeric
         and coalesce(jsonb_array_length(p.state->'category_changes'),0) = (category_request->>'version')::numeric;
       if not found then
         raise exception using errcode = '40001', message = 'Der Patientenstand hat sich geändert. Prüfe den aktuellen Zustand.';
       end if;
     when 'set_triage_mode' then
       if p_title is null or p_title not in ('automatic', 'choose') then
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
 end if;

 snapshot_time := clock_timestamp();
 select jsonb_agg(jsonb_build_object(
   'id', p.patient_key,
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
   'expires_at', exercise.expires_at, 'patients', coalesce(result, '[]'::jsonb), 'triage_mode', exercise.triage_mode,
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;
