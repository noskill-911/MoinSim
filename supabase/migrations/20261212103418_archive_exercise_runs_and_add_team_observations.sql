create or replace function traumasim_private.require_trainer()
returns uuid language plpgsql stable set search_path = '' as $$
declare
 trainer uuid := auth.uid();
begin
 if not exists (
   select 1 from auth.users u
   join traumasim_private.trainers t on t.email = lower(u.email)
   left join traumasim_private.trainer_access_requests r on r.email = t.email and r.completed_at is not null
   where u.id = trainer and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and u.email_confirmed_at is not null
     and (r.email is null or (r.activated_user_id = u.id and exists (
       select 1 from auth.sessions s where s.user_id = u.id and s.id::text = auth.jwt()->>'session_id'
         and s.created_at >= r.completed_at
     )))
 ) then
   raise exception using errcode = '42501', message = 'Konto nicht für die Ausbilderansicht freigegeben';
 end if;
 return trainer;
end;
$$;

-- A run belongs to its exercise. Only explicitly deleting the exercise removes its history.
alter table public.traumasim_sessions add column if not exists run_no integer not null default 1;
alter table public.traumasim_sessions
 drop constraint if exists traumasim_sessions_trainer_id_fkey,
 add constraint traumasim_sessions_trainer_id_fkey foreign key (trainer_id) references auth.users(id) on delete restrict;
alter table traumasim_private.exercise_templates
 drop constraint if exists exercise_templates_trainer_id_fkey,
 add constraint exercise_templates_trainer_id_fkey foreign key (trainer_id) references auth.users(id) on delete restrict;

create table if not exists traumasim_private.exercise_runs (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 run_no integer not null, ended_at timestamptz not null, reason text not null,
 report jsonb not null, sheet jsonb not null, primary key(session_id,run_no)
);
create table if not exists traumasim_private.exercise_events (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 run_no integer not null, seq bigint generated always as identity,
 entry jsonb not null, primary key(session_id,run_no,seq)
);
create table if not exists traumasim_private.exercise_team (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 member_id uuid references auth.users(id) on delete cascade,
 email text not null, duty text not null check(duty in ('guest','patient','observer')),
 primary key(session_id,member_id), unique(session_id,email)
);
create index if not exists exercise_team_member on traumasim_private.exercise_team(member_id);
alter table traumasim_private.exercise_runs enable row level security;
alter table traumasim_private.exercise_events enable row level security;
alter table traumasim_private.exercise_team enable row level security;
revoke all on traumasim_private.exercise_runs, traumasim_private.exercise_events,
 traumasim_private.exercise_team from public, anon, authenticated;
alter table traumasim_private.exercise_observation_sheets add column if not exists undo jsonb;

create or replace function traumasim_private.team_duty(sid uuid, member uuid)
returns text language sql stable set search_path='' as $$
 select t.duty from traumasim_private.exercise_team t join auth.users u on u.id=t.member_id
 where t.session_id=sid and t.member_id=member and t.email=lower(u.email) and u.email_confirmed_at is not null;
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
 update public.traumasim_sessions set run_no=run_no+1 where id=s.id;
end;
$$;

create or replace function traumasim_private.reset_due_exercise(p_session uuid, p_now timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare
 local_day date := (p_now at time zone 'Europe/Berlin')::date;
 midnight_at timestamptz := local_day::timestamp at time zone 'Europe/Berlin';
 exercise public.traumasim_sessions%rowtype;
begin
 select s.* into exercise from public.traumasim_sessions s
 where s.id=p_session and s.last_reset_day < local_day and s.created_at < midnight_at
   and s.trainer_id is not null and s.inactive_at is null and s.expires_at > p_now for update;
 if not found then return false; end if;
 perform traumasim_private.finish_run(exercise,midnight_at,'midnight');
 update public.traumasim_sessions s set last_reset_day=local_day,
   arrived_at=case when s.arrived_at >= midnight_at then s.arrived_at end where s.id=p_session;
 perform traumasim_private.reset_patient_runs(p_session, null, p_now, midnight_at);
 return true;
end;
$$;

create or replace function traumasim_private.run_report(p_session uuid,p_run integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := traumasim_private.require_trainer();
 s public.traumasim_sessions%rowtype;
 payload jsonb;
 n integer;
begin
 select * into s from public.traumasim_sessions where id=p_session and trainer_id=uid for update;
 if not found then raise exception using errcode='42501',message='Bericht nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(s.id,clock_timestamp()) then
   select * into s from public.traumasim_sessions where id=p_session;
 end if;
 n := coalesce(p_run,s.run_no);
 if n=s.run_no then
   payload := jsonb_build_object('report',traumasim_private.exercise_report(s,clock_timestamp()),
     'sheet',traumasim_private.observation(s.id,null),'reason','current');
 else
   select jsonb_build_object('report',r.report,'sheet',r.sheet,'reason',r.reason) into payload
   from traumasim_private.exercise_runs r where r.session_id=s.id and r.run_no=n;
   if not found then raise exception using errcode='22023',message='Durchlauf nicht verfügbar.'; end if;
 end if;
 return payload || jsonb_build_object('run_no',n,'current',s.run_no,
   'runs',coalesce((select jsonb_agg(jsonb_build_object('number',r.run_no,'ended_at',r.ended_at,'reason',r.reason)
     order by r.run_no desc) from traumasim_private.exercise_runs r where r.session_id=s.id),'[]'::jsonb),
   'events',coalesce((select jsonb_agg(e.entry order by e.seq) from traumasim_private.exercise_events e
     where e.session_id=s.id and e.run_no=n),'[]'::jsonb));
end;
$$;
create or replace function public.traumasim_run_report(p_session uuid,p_run integer default null)
returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.run_report(p_session,p_run);
$$;
revoke all on function traumasim_private.team_duty(uuid,uuid),
 traumasim_private.finish_run(public.traumasim_sessions,timestamptz,text),
 traumasim_private.run_report(uuid,integer), public.traumasim_run_report(uuid,integer) from public, anon, authenticated;
grant execute on function traumasim_private.run_report(uuid,integer), public.traumasim_run_report(uuid,integer) to authenticated;


-- Shared by the owner and the explicitly assigned patient instructor.
create or replace function traumasim_private.steer(exercise public.traumasim_sessions, p_patient text,
 category_request jsonb, snapshot_time timestamptz)
returns void language plpgsql set search_path='' as $$
declare
 target_category text;
 previous text;
begin
 select coalesce(traumasim_private.manual_category_at(p.state,null),'automatic') into previous
 from public.traumasim_patients p where p.session_id=exercise.id and p.patient_key=p_patient;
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
 if previous is distinct from target_category then
   insert into traumasim_private.exercise_events(session_id,run_no,entry)
   values(exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
    'value',case when category_request->>'reason' in
      ('Reaktion auf Erstversorgung','Reaktion auf Rettung','Verzögerte Versorgung','Lageänderung')
      then (category_request->>'reason') || ' · ' else '' end ||
     case target_category when 'red' then 'SK I · Rot' when 'yellow' then 'SK II · Gelb'
     when 'green' then 'SK III · Grün' when 'affected' then 'Betroffene' when 'black' then 'SK Schwarz'
     else 'Automatischen Verlauf wieder aufgenommen' end));
 end if;
end;
$$;
revoke all on function traumasim_private.steer(public.traumasim_sessions,text,jsonb,timestamptz) from public, anon, authenticated;

create or replace function traumasim_private.team(p_action text,p_session uuid,p_email text,p_duty text,p_patient text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := traumasim_private.require_trainer();
 s public.traumasim_sessions%rowtype;
 duty_name text;
 recipient uuid;
 address text := lower(btrim(p_email));
 data jsonb;
 targets jsonb;
begin
 if p_action='inbox' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'role',t.duty) order by x.created_at desc)
     from traumasim_private.exercise_team t join public.traumasim_sessions x on x.id=t.session_id
     join auth.users u on u.id=t.member_id and lower(u.email)=t.email
     where t.member_id=uid and x.inactive_at is null and x.expires_at>clock_timestamp()
       and x.last_reset_day >= (clock_timestamp() at time zone 'Europe/Berlin')::date),'[]'::jsonb);
 end if;
 select * into s from public.traumasim_sessions x where x.id=p_session and x.inactive_at is null
   and (x.trainer_id=uid or traumasim_private.team_duty(x.id,uid) is not null) for update;
 if not found or s.expires_at<=clock_timestamp() then
   raise exception using errcode='42501',message='Live-Zugriff nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(s.id,clock_timestamp()) then
   select * into s from public.traumasim_sessions where id=p_session;
 end if;
 if s.trainer_id=uid and p_action in ('members','grant','revoke') then
   if p_action='grant' then
     select u.id into recipient from auth.users u join traumasim_private.trainers t on t.email=lower(u.email)
     where t.email=address and u.email_confirmed_at is not null and u.id<>uid and u.deleted_at is null
       and (u.banned_until is null or u.banned_until<=clock_timestamp());
     if not found or p_duty is null or p_duty not in ('observer','patient','guest') then
       raise exception using errcode='22023',message='Ein anderes bestätigtes Ausbilderkonto und eine Rolle auswählen.'; end if;
     delete from traumasim_private.exercise_team where session_id=s.id and (email=address or member_id=recipient);
     insert into traumasim_private.exercise_team(session_id,member_id,email,duty) values(s.id,recipient,address,p_duty);
   elsif p_action='revoke' then
     delete from traumasim_private.exercise_team where session_id=s.id and email=address;
   end if;
   return coalesce((select jsonb_agg(jsonb_build_object('email',t.email,'role',t.duty) order by t.email)
     from traumasim_private.exercise_team t where t.session_id=s.id),'[]'::jsonb);
 end if;
 duty_name := traumasim_private.team_duty(s.id,uid);
 if duty_name is null or p_action is null or p_action not in ('live','category')
   or (p_action='category' and duty_name<>'patient') then
   raise exception using errcode='42501',message='Keine Freigabe für diese Aktion.'; end if;
 if p_action='category' then perform traumasim_private.steer(s,p_patient,p_request,clock_timestamp()); end if;
 select coalesce(jsonb_agg(distinct label order by label) filter(where label is not null),'[]'::jsonb) into targets
 from (
   select case when p.patient_key ~ '^bus-(5|10)-[0-9]{2}$' then 'Bus · '||split_part(p.patient_key,'-',2)||' Personen'
     when p.scenario_model->>'car_number' is not null then
       (case p.scenario_model->>'station_kind' when 'truck' then 'Lkw ' when 'object' then 'Einklemmung ' else 'PKW ' end)
       || lpad(p.scenario_model->>'car_number',greatest(2,length(p.scenario_model->>'car_number')),'0')
     when s.case_key='vu-baum' and p.patient_key in ('fahrer','beifahrer') then 'Beispiel-Pkw' end as label
   from public.traumasim_patients p where p.session_id=s.id
 ) q;
 data := jsonb_build_object('id',s.id,'title',s.title,'role',duty_name,'run_no',s.run_no,'targets',targets,'arrived_at',s.arrived_at);
 if duty_name='observer' then return data; end if;
 data := data || traumasim_private.exercise_report(s,clock_timestamp());
 if duty_name='patient' then
   data := jsonb_set(data,'{patients}',coalesce((select jsonb_agg(a.item || jsonb_build_object(
     'manual_category',traumasim_private.manual_category_at(p.state,null),'revision',p.revision,
     'category_version',coalesce(jsonb_array_length(p.state->'category_changes'),0)) order by a.n)
     from jsonb_array_elements(data->'patients') with ordinality as a(item,n) join public.traumasim_patients p
     on p.session_id=s.id and p.patient_key=a.item->>'id'),'[]'::jsonb));
 end if;
 return data;
end;
$$;
create or replace function public.traumasim_team(p_action text,p_session uuid default null,p_email text default null,
 p_duty text default null,p_patient text default null,p_request jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.team(p_action,p_session,p_email,p_duty,p_patient,p_request);
$$;
revoke all on function traumasim_private.team(text,uuid,text,text,text,jsonb), public.traumasim_team(text,uuid,text,text,text,jsonb)
 from public, anon, authenticated;
grant execute on function traumasim_private.team(text,uuid,text,text,text,jsonb), public.traumasim_team(text,uuid,text,text,text,jsonb) to authenticated;


create or replace function traumasim_private.patch_recon_targets(
 p_sheet jsonb, p_recipient text, p_expected jsonb, p_desired jsonb
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
 label_pattern constant text := '(Umfeld|Beispiel-Pkw|(?:PKW|Lkw|Einklemmung) [0-9]{2,}|Bus · (?:5|10) Personen)';
 -- Same whitespace as String.prototype.trim() on the observation page.
 whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
 expected_targets text[];
 desired_targets text[];
 current_targets text[] := '{}';
 orders jsonb := p_sheet->'orders';
 order_ids jsonb := p_sheet->'order_ids';
 item record;
 lines text[];
 separators text[];
 kept text;
 have_kept_line boolean;
 changed boolean;
 label text;
 row_no integer;
 new_id text;
begin
 if p_recipient is null or p_recipient not in ('Melder','HLF 1','Drehleiter','HLF 2','GWR-2')
    or jsonb_typeof(p_expected) is distinct from 'array' or jsonb_typeof(p_desired) is distinct from 'array' then
   raise exception using errcode='22023', message='Ungültige Erkundungszuordnung.';
 end if;
 if exists (
   select from jsonb_array_elements(p_expected || p_desired) as labels(value)
   where jsonb_typeof(value)<>'string' or (value #>> '{}') !~ ('^'||label_pattern||'$')
      or (value #>> '{}') ~ '^(?:PKW|Lkw|Einklemmung) 0+$'
 ) then raise exception using errcode='22023', message='Ungültiges Erkundungsziel.'; end if;
 if p_recipient='GWR-2' and p_sheet->'include_gwr2' is distinct from 'true'::jsonb then
   raise exception using errcode='40001', message='Der GWR-2 ist nicht ausgewählt. Bitte den Bogen aktualisieren.';
 end if;
 expected_targets := array(select jsonb_array_elements_text(p_expected));
 desired_targets := array(select jsonb_array_elements_text(p_desired));

 for item in select key,value from jsonb_each(orders) where value->>'recipient'=p_recipient loop
   lines := regexp_split_to_array(item.value->>'task', E'\\r\\n|\\r|\\n');
   separators := array(select m[1] from regexp_matches(item.value->>'task', E'(\\r\\n|\\r|\\n)', 'g') m);
   kept := '';
   have_kept_line := false;
   changed := false;
   for row_no in 1..cardinality(lines) loop
     label := substring(btrim(lines[row_no],whitespace) from ('^'||label_pattern||' erkunden$'));
     if label is not null and label !~ '^(?:PKW|Lkw|Einklemmung) 0+$' then
       current_targets := array_append(current_targets,label);
       if not (label=any(desired_targets)) then
         changed := true;
         continue;
       end if;
     end if;
     if have_kept_line then kept := kept || separators[row_no-1]; end if;
     kept := kept || lines[row_no];
     have_kept_line := true;
   end loop;
   if changed then
     if btrim(kept,whitespace)='' then
       orders := orders - item.key;
       order_ids := order_ids - item.key;
     else
       orders := jsonb_set(orders,array[item.key,'task'],to_jsonb(kept));
     end if;
   end if;
 end loop;

 -- Even the same desired set must not silently acknowledge a stale matrix edit.
 if not (current_targets @> expected_targets and expected_targets @> current_targets) then
   raise exception using errcode='40001', message='Die Erkundungsziele wurden inzwischen geändert. Bitte den aktuellen Stand prüfen.';
 end if;
 foreach label in array desired_targets loop
   if not (label=any(current_targets)) then
     if length(label || ' erkunden')>600 then
       raise exception using errcode='22023', message='Ein Erkundungsauftrag darf bis zu 600 Zeichen enthalten.';
     end if;
     new_id := gen_random_uuid()::text;
     orders := jsonb_set(orders,array[new_id],jsonb_build_object('recipient',p_recipient,'task',label||' erkunden'));
     order_ids := order_ids || jsonb_build_array(new_id);
     current_targets := array_append(current_targets,label);
   end if;
 end loop;
 return p_sheet || jsonb_build_object('orders',orders,'order_ids',order_ids);
end;
$$;
revoke all on function traumasim_private.patch_recon_targets(jsonb,text,jsonb,jsonb) from public, anon, authenticated;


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
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,'run_no',exercise.run_no,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;

create or replace function traumasim_private.observation(p_session uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 owner_id uuid := traumasim_private.require_trainer();
 editable boolean;
 sheet jsonb;
 field_path text[];
 target jsonb;
 previous jsonb;
 slot text;
 section_data jsonb;
 counter_measure text;
 invalid text := 'Ungültige Änderung am Beobachtungsbogen.';
 recipient text;
 task text;
 session_row public.traumasim_sessions%rowtype;
 old_sheet jsonb;
 undo_state jsonb;
 change_entry jsonb;
begin
 select s.* into session_row from public.traumasim_sessions s
 where s.id=p_session and (s.trainer_id=owner_id or traumasim_private.team_duty(s.id,owner_id)='observer') for update;
 if not found then raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(p_session,clock_timestamp()) then
   select * into session_row from public.traumasim_sessions where id=p_session;
 end if;
 editable := session_row.inactive_at is null and session_row.expires_at>clock_timestamp();
 if session_row.trainer_id is distinct from owner_id and
    (not editable or traumasim_private.team_duty(p_session,owner_id) is distinct from 'observer') then
   raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.';
 end if;
 select o.sheet,o.undo into sheet,undo_state from traumasim_private.exercise_observation_sheets o where o.session_id=p_session;
 if not found then
   sheet := traumasim_private.empty_observation_sheet();
 else
   -- Upgrade legacy booleans in the response even for immutable archives.
   -- Persist the normalized shape only when an actual edit is saved.
   foreach slot in array array['1','2','3'] loop
     section_data := sheet #> array['sections',slot];
     if not (section_data ?& array['medical_count','technical_count'])
        or not ((section_data->'measures') ?& array['binding','support']) then
       section_data := jsonb_build_object(
         'medical_count',case when section_data #> '{measures,medical}'='true'::jsonb then 1 else 0 end,
         'technical_count',case when section_data #> '{measures,technical}'='true'::jsonb then 1 else 0 end
       ) || section_data;
       section_data := jsonb_set(section_data,'{measures}',
         '{"binding":false,"support":false}'::jsonb || (section_data->'measures'));
       sheet := jsonb_set(sheet,array['sections',slot],section_data);
     end if;
   end loop;
 end if;

 if p_change is not null then
   if not editable then
     raise exception using errcode='55000', message='Die Übung ist abgeschlossen. Der Beobachtungsbogen ist schreibgeschützt.';
   end if;
   if coalesce(p_change->>'run_no','1') <> session_row.run_no::text then
     raise exception using errcode='40001',message='Durchlauf gewechselt. Bitte neu laden.';
   end if;
   if jsonb_typeof(p_change)='object' then p_change := p_change-'run_no'; end if;
   old_sheet := sheet;
   if p_change ? 'undo' then
     if undo_state is null or p_change is distinct from jsonb_build_object('undo',undo_state->'id') then
       raise exception using errcode='40001',message='Die letzte Änderung hat sich inzwischen geändert.';
     end if;
     sheet := undo_state->'sheet';
     change_entry := jsonb_build_object('at',clock_timestamp(),'path',undo_state->'path',
       'previous',undo_state->'value','value',undo_state->'previous','undone',true);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     update traumasim_private.exercise_observation_sheets o set sheet=undo_state->'sheet',undo=null where o.session_id=p_session;
     undo_state := null;
   else
   if jsonb_typeof(p_change) <> 'object' or not (p_change ?& array['path','expected','value'])
      or p_change - 'path' - 'expected' - 'value' <> '{}'::jsonb
      or jsonb_typeof(p_change->'path') is distinct from 'array' then
     raise exception using errcode='22023', message=invalid;
   end if;
   if jsonb_array_length(p_change->'path') not between 1 and 4 or exists (
     select 1 from jsonb_array_elements(p_change->'path') e where jsonb_typeof(e) <> 'string'
   ) then raise exception using errcode='22023', message=invalid; end if;
   select array_agg(v order by n) into field_path
   from jsonb_array_elements_text(p_change->'path') with ordinality as fields(v,n);
   target := p_change->'value';
   if cardinality(field_path)=3 and field_path[1]='sections' and field_path[2] in ('1','2','3') then
     counter_measure := case field_path[3] when 'medical_count' then 'medical' when 'technical_count' then 'technical' end;
   end if;

   -- The whitelist keeps addressing and validation on the server. Hidden section
   -- slots and the optional vehicle retain their entries when the layout changes.
   case
   when field_path[1]='recon_targets' and cardinality(field_path)=2 then
     target := traumasim_private.patch_recon_targets(sheet,field_path[2],p_change->'expected',target);
   when field_path[1]='leadership' and cardinality(field_path)=2 then
     if field_path[2] ~ '^(leader|location|patients)_[123]$' and right(field_path[2],1) > (sheet->>'section_count') then
       raise exception using errcode='40001',message='Einsatzabschnitt ausgeblendet.';
     end if;
     if not (case
       when field_path[2] ~ '^(recon|danger|decision|orders|organization|communication|requests|control|conduct|arrival_report|initial_report|qualified_report|followup_report|final_report)$'
         then target='null'::jsonb or target in ('"observed"','"partial"','"missed"','"unknown"')
       when field_path[2] ~ '^(rtw|nef|hlf|gwr2|command|police|other|patients_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='number' and target::text ~ '^[0-9]{1,3}$')
       when field_path[2] ~ '^(leader_[123]|location_[123]|other_label)$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=100)
       when field_path[2] ~ '^(strengths|improvements|alternatives|goal_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=600)
       else false end) then raise exception using errcode='22023',message=invalid; end if;
     if not sheet ? 'leadership' then sheet := sheet || '{"leadership":{}}'::jsonb; end if;
   when counter_measure is not null then
     if jsonb_typeof(target)<>'number' or jsonb_typeof(p_change->'expected')<>'number' then
       raise exception using errcode='22023', message='Bitte eine ganze Anzahl ab null angeben.';
     end if;
     -- Keep every supported count exactly representable in the browser.
     if exists (select from (values (target::numeric),((p_change->'expected')::numeric)) as input(n)
                where n<0 or n<>trunc(n) or n>9007199254740991) then
       raise exception using errcode='22023', message='Die Anzahl muss eine nichtnegative, exakt darstellbare ganze Zahl sein.';
     end if;
     target := to_jsonb(target::bigint);
   when field_path=array['section_count'] then
     if target not in ('1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path=array['include_gwr2'] then
     if jsonb_typeof(target) <> 'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='vehicles' and cardinality(field_path)=2
        and field_path[2] in ('hlf1','dlk','hlf2','gwr2') then
     if target not in ('null'::jsonb,'1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='name'
        and cardinality(field_path)=3 then
     if jsonb_typeof(target)<>'string' or length(target #>> '{}')>100 then
       raise exception using errcode='22023', message='Der Abschnittsname darf bis zu 100 Zeichen enthalten.';
     end if;
     target := to_jsonb(btrim(target #>> '{}', E' \t\r\n'));
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='measures'
        and cardinality(field_path)=4 and field_path[4] in
        ('medical','rolling','sliding','fire','stabilization','binding','support','traffic','technical','pneumatic','hydraulic') then
     if jsonb_typeof(target)<>'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='orders' and cardinality(field_path)=2 and
        field_path[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
     if target <> 'null'::jsonb then
       if jsonb_typeof(target)<>'object' or jsonb_typeof(target->'recipient') is distinct from 'string'
          or jsonb_typeof(target->'task') is distinct from 'string'
          or target - 'recipient' - 'task' <> '{}'::jsonb then
         raise exception using errcode='22023', message=invalid;
       end if;
       recipient := btrim(target->>'recipient', E' \t\r\n');
       task := btrim(target->>'task', E' \t\r\n');
       if length(recipient) not between 1 and 120 or length(task) not between 1 and 600 then
         raise exception using errcode='22023', message='Empfänger (1–120 Zeichen) und Erkundungsauftrag (1–600 Zeichen) angeben.';
       end if;
       target := jsonb_build_object('recipient',recipient,'task',task);
     end if;
   else raise exception using errcode='22023', message=invalid;
   end case;

   if field_path[1]='recon_targets' then
     -- The per-recipient target-set comparison already ran under the session lock.
     previous := sheet;
   else
     previous := coalesce(sheet #> field_path,'null'::jsonb);
     -- Equal targets do not make competing increments idempotent: the second
     -- observer must see the conflict, including when both attempted 0 -> 1.
     if previous is distinct from p_change->'expected' and (counter_measure is not null or field_path[1]='leadership' or target is distinct from previous) then
       raise exception using errcode='40001', message='Dieser Eintrag wurde inzwischen geändert. Bitte den aktuellen Stand prüfen.';
     end if;
   end if;
   if target is distinct from previous then
     if (case when field_path[1]='sections' then field_path[2]::integer > (sheet->>'section_count')::integer else false end)
        or (field_path[1]='vehicles' and
          ((field_path[2]='gwr2' and sheet->'include_gwr2'='false'::jsonb)
           or (target<>'null'::jsonb and target > (sheet->'section_count')))) then
       raise exception using errcode='40001', message='Die Fahrzeug- oder Abschnittsauswahl hat sich geändert. Bitte den aktuellen Stand prüfen.';
     end if;
     if field_path[1]='sections' and field_path[4] in ('pneumatic','hydraulic') and target='true'::jsonb
        and (sheet #>> array['sections',field_path[2],'technical_count'])::bigint = 0 then
       raise exception using errcode='40001', message='Die technische Rettung ist für diesen Abschnitt nicht ausgewählt.';
     end if;
     if field_path[1]='recon_targets' then
       sheet := target;
     elsif field_path[1]='orders' and target='null'::jsonb then
       sheet := jsonb_set(sheet #- field_path,'{order_ids}',(sheet->'order_ids')-field_path[2]);
     else
       sheet := jsonb_set(sheet,field_path,target);
       if counter_measure is not null then
         sheet := jsonb_set(sheet,array['sections',field_path[2],'measures',counter_measure],to_jsonb(target::numeric>0));
       elsif field_path[1]='sections' and field_path[3]='measures' and field_path[4] in ('medical','technical') then
         -- Old clients still send a checkbox. A repeated true keeps a higher
         -- count via the unchanged-value path; explicitly clearing it resets to zero.
         sheet := jsonb_set(sheet,array['sections',field_path[2],field_path[4]||'_count'],
           case when target='true'::jsonb then '1'::jsonb else '0'::jsonb end);
       end if;
       if field_path[1]='orders' and previous='null'::jsonb then
         sheet := jsonb_set(sheet,'{order_ids}',(sheet->'order_ids')||jsonb_build_array(field_path[2]));
       end if;
     end if;
     change_entry := jsonb_build_object('at',clock_timestamp(),'path',field_path,
       'value',case when field_path[1]='recon_targets' then p_change->'value' else target end,
       'previous',case when field_path[1]='recon_targets' then p_change->'expected' else previous end);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     undo_state := change_entry || jsonb_build_object('id',gen_random_uuid(),'sheet',old_sheet);
     insert into traumasim_private.exercise_observation_sheets as o(session_id,sheet,undo)
     values(p_session,sheet,undo_state) on conflict(session_id) do update set sheet=excluded.sheet,undo=excluded.undo;
   end if;
   end if;
 end if;
 return sheet || jsonb_build_object('session_id',p_session,'editable',editable,'run_no',session_row.run_no,'undo_id',undo_state->'id');
end;
$$;

-- Administrator-only, explicit handover. Never expose through the public API.
create or replace function traumasim_private.handover(p_from uuid,p_to uuid)
returns void language plpgsql set search_path='' as $$
begin
 if p_from is null or p_to is null or p_from=p_to or not exists (
    select from auth.users u join traumasim_private.trainers t on t.email=lower(u.email)
    where u.id=p_to and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())) then
   raise exception using errcode='22023',message='Zielkonto prüfen.';
 end if;
 perform 1 from public.traumasim_sessions where trainer_id=p_from order by id for update;
 if exists(select from public.traumasim_sessions where trainer_id=p_from and inactive_at is null and expires_at>clock_timestamp()) then
   raise exception using errcode='55000',message='Aktive Übungen zunächst deaktivieren.';
 end if;
 -- Unique title collisions abort the whole handover instead of overwriting templates.
 update traumasim_private.exercise_templates set trainer_id=p_to where trainer_id=p_from;
 delete from traumasim_private.exercise_shares where recipient_id=p_from or session_id in
   (select id from public.traumasim_sessions where trainer_id=p_from);
 delete from traumasim_private.exercise_team where member_id=p_from or session_id in
   (select id from public.traumasim_sessions where trainer_id=p_from);
 update public.traumasim_sessions set trainer_id=p_to where trainer_id=p_from;
end;
$$;
revoke all on function traumasim_private.handover(uuid,uuid) from public, anon, authenticated;
notify pgrst, 'reload schema';
