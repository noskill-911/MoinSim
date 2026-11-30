-- Preserve the origin of the first recorded triage. Existing records remain unknown.
begin;
alter table public.traumasim_patients
 add column if not exists first_triage_source text
 check (first_triage_source in ('student_choice', 'automatic', 'instructor'));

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
 if not found or exercise.triage_mode is distinct from snapshot->>'triage_mode' or exercise.expires_at <= clock_timestamp()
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

create or replace function traumasim_private.student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security definer set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision, null);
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
       'category', traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
         t.seconds, traumasim_private.vitals(patient_model.model, t.seconds)),
       'elapsed', floor(t.seconds),
       'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_contact_seconds', floor(extract(epoch from (p.started_at - p_exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - p_exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - p_exercise.arrived_at)))
     ) order by p.patient_key)
     from public.traumasim_patients p
     left join traumasim_private.models m on m.case_key = p_exercise.case_key and m.patient_key = p.patient_key
     cross join lateral (select coalesce(p.scenario_model, m.model) as model,
       traumasim_private.patient_duration(coalesce(p.scenario_model, m.model)) as duration) patient_model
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

   if p_action in ('reset', 'pause', 'resume', 'mark_triage') and not exists (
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
           < traumasim_private.patient_duration(p.scenario_model);
       if p_action = 'close' then
         update public.traumasim_sessions s set inactive_at = archive_time where s.id = exercise.id;
         return jsonb_build_object('id', exercise.id, 'closed', true);
       end if;
       update public.traumasim_sessions s set inactive_at = null, expires_at = snapshot_time + interval '24 hours'
       where s.id = exercise.id returning s.* into exercise;
     when 'delete_exercise' then
       delete from public.traumasim_sessions s where s.id = exercise.id;
       return jsonb_build_object('id', exercise.id, 'deleted', true);
     when 'reset', 'reset_all' then
       update public.traumasim_patients
       set started_at = null, paused_at = null, accumulated_pause_seconds = 0,
           state = '{}'::jsonb, updated_at = snapshot_time, revision = revision + 1,
           first_triage_at = null, first_triage_source = null, first_care_at = null
       where session_id = exercise.id and (p_action = 'reset_all' or patient_key = p_patient);
       if p_action = 'reset_all' then
         update public.traumasim_sessions s set arrived_at = null where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'pause' then
       update public.traumasim_patients
       set paused_at = snapshot_time, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient
         and started_at is not null and paused_at is null
         and traumasim_private.elapsed(started_at, paused_at, accumulated_pause_seconds, snapshot_time)
           < traumasim_private.patient_duration(scenario_model);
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
   'model', patient_model.model,
   'primary_survey', traumasim_private.primary_survey(patient_model.model, p.patient_key,
     live_survey.category, live_vitals.sample, live_survey.bp),
   'station_stories', case when initial_story.payload is not null then jsonb_build_object(
     'before', initial_story.payload - 'additional',
     'after', case when patient_model.model->'progression'->>'to' is not null
       then traumasim_private.station_story(patient_model.model, p.patient_key,
         patient_model.model->'progression'->>'to') - 'additional' end,
     'additional', initial_story.payload->'additional'
   ) end,
   'custom', p.scenario_model is not null,
   'elapsed', floor(t.seconds),
   'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_contact_seconds', floor(extract(epoch from (p.started_at - exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - exercise.arrived_at))),
   'category', case when p.started_at is not null then live_survey.category end,
   'status', case when p.started_at is null then 'ready'
     when t.seconds >= limit_time.duration then 'finished' when p.paused_at is not null then 'paused' else 'running' end
 ) order by p.patient_key) into result
 from public.traumasim_patients p
 left join traumasim_private.models m on m.case_key = exercise.case_key and m.patient_key = p.patient_key
 cross join lateral (select coalesce(p.scenario_model, m.model) as model) patient_model
 cross join lateral (select case when p.patient_key like any (array['car-%', 'truck-%', 'object-%'])
   then traumasim_private.station_story(patient_model.model, p.patient_key,
     coalesce(patient_model.model->'progression'->>'from',
       traumasim_private.patient_category(patient_model.model, p.patient_key, true, 0,
         traumasim_private.vitals(patient_model.model, 0))))
   end as payload) initial_story
 cross join lateral (select traumasim_private.patient_duration(p.scenario_model) as duration) limit_time
 cross join lateral (select least(limit_time.duration,
   traumasim_private.elapsed(p.started_at, p.paused_at, p.accumulated_pause_seconds, snapshot_time)) as seconds) t
 cross join lateral (select traumasim_private.vitals(patient_model.model, t.seconds) as sample,
   case when patient_model.model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end as bp_interval) live_vitals
 cross join lateral (select
   traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
     t.seconds, live_vitals.sample) as category,
   case when t.seconds >= 70 then traumasim_private.vitals(patient_model.model,
     70 + floor((t.seconds - 70) / live_vitals.bp_interval) * live_vitals.bp_interval) end as bp
 ) live_survey
 where p.session_id = exercise.id;
 return jsonb_build_object('id', exercise.id, 'title', exercise.title, 'case', exercise.case_key,
   'expires_at', exercise.expires_at, 'patients', coalesce(result, '[]'::jsonb), 'triage_mode', exercise.triage_mode,
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;

create or replace function public.traumasim_student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision);
$$;

create or replace function public.traumasim_student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_source text
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision, p_source);
$$;
revoke all on function traumasim_private.student_mark_triage(text, text, text, integer, text),
 public.traumasim_student_mark_triage(text, text, text, integer, text) from public, anon, authenticated;
grant execute on function traumasim_private.student_mark_triage(text, text, text, integer, text),
 public.traumasim_student_mark_triage(text, text, text, integer, text) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
