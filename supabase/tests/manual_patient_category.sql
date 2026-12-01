-- Rollback-only contract test, scoped to synthetic accounts, exercises and patients.
begin;
do $fixture$
declare
  person uuid := gen_random_uuid();
  address text := person::text || '@example.invalid';
  session_id uuid := gen_random_uuid();
  monitored_session uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values(person,address,now());
  insert into traumasim_private.trainers(email) values(address);
  insert into public.traumasim_sessions(id,title,trainer_id,triage_mode)
    values(session_id,'MoinSim rollback-only integration test',person,'choose');
  -- Legacy (scenario_model null), started well before first care.
  insert into public.traumasim_patients(session_id,patient_key,started_at)
    values(session_id,'fahrer',clock_timestamp()-interval '5 minutes');
  insert into public.traumasim_sessions(id,title,trainer_id)
    values(monitored_session,'MoinSim rollback-only monitor test',person);
  insert into public.traumasim_patients(session_id,patient_key,started_at,first_care_at)
    values(monitored_session,'beifahrer',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '4 minutes');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
  perform set_config('moinsim_test.session',session_id::text,true);
  perform set_config('moinsim_test.monitored_session',monitored_session::text,true);
end;
$fixture$;
set local role authenticated;
do $flow$
declare
  exercise uuid := current_setting('moinsim_test.session')::uuid;
  tr jsonb;
  p jsonb;
  st jsonb;
  idx jsonb;
  first_version int;
  original_revision int;
  original_category text;
  target text;
  tok text;
  timestamp_first text;
  oldmarks jsonb;
begin
  tr := public.traumasim_trainer('status',exercise,null,null);
  p := tr->'patients'->0;
  tok := p->>'code';
  original_revision := (p->>'revision')::int;
  first_version := (p->>'category_version')::int;
  original_category := p->>'category';
  if tok is null or original_revision is null or first_version is null or original_category is null then
    raise exception 'Missing fields in legacy trainer snapshot'; end if;
  st := public.traumasim_student('vu-baum','fahrer',tok,null);
  if st->>'triage' is not null or st->>'monitor' is not null or st->>'primary_survey' is not null then
    raise exception 'Learner sees findings before triage/care'; end if;
  foreach target in array array['red','green'] loop
    tr := public.traumasim_trainer('set_patient_category',exercise,'fahrer',
      jsonb_build_object('category',target,'revision',original_revision,'version',(p->>'category_version')::int)::text);
    p := tr->'patients'->0;
    if p->>'category' is distinct from target or p->>'manual_category' is distinct from target
       or (p->>'revision')::int is distinct from original_revision then
      raise exception 'Trainer mismatch for %',target; end if;
    st := public.traumasim_student('vu-baum','fahrer',tok,null);
    if st->>'triage' is not null or st->>'monitor' is not null or st->>'primary_survey' is not null
      or st ?| array['manual_category','live_vitals','live_voice'] then
      raise exception 'Trainer-only state or care data escapes into the learner view'; end if;
  end loop;
  begin
    perform public.traumasim_trainer('set_patient_category',exercise,'fahrer',
      jsonb_build_object('category','yellow','revision',original_revision,'version',first_version)::text);
    raise exception 'Missing stale write rejection';
  exception when serialization_failure then
    null;
  end;
  tr := public.traumasim_trainer('status',exercise,null,null);
  if tr#>>'{patients,0,manual_category}' is distinct from 'green'
     or tr#>>'{patients,0,category_version}' is distinct from p->>'category_version' then
    raise exception 'An older trainer popup overwrote a newer intervention'; end if;
  st := public.traumasim_student_record_choice('vu-baum','fahrer',tok,original_revision,'yellow',gen_random_uuid());
  if st->>'recorded' is distinct from 'true' then raise exception 'Student choice failed after override'; end if;
  st := public.traumasim_student_assess('vu-baum','fahrer',tok,'yellow',original_revision);
  if st#>>'{triage,category}' is distinct from 'green' then raise exception 'Student received stale target'; end if;
  tr := public.traumasim_trainer('status',exercise,null,null);
  p := tr->'patients'->0;
  oldmarks := p->'triage_decisions';
  if jsonb_array_length(oldmarks) <> 1 then raise exception 'Missing student decision'; end if;
  st := public.traumasim_student_mark_care('vu-baum','fahrer',tok,original_revision,'medical');
  if st->>'recorded' is distinct from 'true' then raise exception 'Care confirmation failed'; end if;
  timestamp_first := st->>'first_care_at';
  st := public.traumasim_student('vu-baum','fahrer',tok,null);
  if st->>'monitor' is null or st->>'primary_survey' is null or (st->'monitor') ? 'h' then
    raise exception 'New care should open survey and monitor with delayed measurements'; end if;
  tr := public.traumasim_trainer('pause',exercise,'fahrer',null);
  p := tr->'patients'->0;
  foreach target in array array['black','automatic'] loop
    tr := public.traumasim_trainer('set_patient_category',exercise,'fahrer',
      jsonb_build_object('category',target,'revision',original_revision,'version',(p->>'category_version')::int)::text);
    p := tr->'patients'->0;
    st := public.traumasim_student_assess('vu-baum','fahrer',tok,'yellow',original_revision);
    if st->>'status' is distinct from 'paused' or st->>'first_care_at' is distinct from timestamp_first
       or p->'triage_decisions' is distinct from oldmarks then raise exception 'Intervention altered recorded care, decision history or pause'; end if;
    if target='black' and (st#>>'{triage,category}' is distinct from 'black' or st->>'monitor' is not null or st->>'vitals' is not null)
       then raise exception 'Black patient has stale data'; end if;
    if target='automatic' and (p->>'manual_category' is not null or p->>'category' is distinct from original_category or
       st#>>'{triage,category}' is distinct from original_category) then raise exception 'Original course was not restored'; end if;
  end loop;
  tr := public.traumasim_trainer('set_patient_category',exercise,'fahrer',
    jsonb_build_object('category','red','revision',original_revision,'version',(p->>'category_version')::int)::text);
  perform public.traumasim_trainer('close',exercise,null,null);
  tr := public.traumasim_trainer('archive_report',exercise,null,null);
  if tr#>>'{patients,0,category}' is distinct from 'red' then raise exception 'Archive misreports last category'; end if;
  idx := public.traumasim_trainer('list_overview',null,null,null);
  if idx#>>'{inactive,0,categories,red}' is distinct from '1' then raise exception 'Archive overview counts use old model'; end if;
  perform public.traumasim_trainer('reactivate',exercise,null,null);
  tr := public.traumasim_trainer('reset',exercise,'fahrer',null);
  p := tr->'patients'->0;
  st := public.traumasim_student('vu-baum','fahrer',tok,null);
  if p->>'manual_category' is not null or p->>'first_care_at' is not null or st->>'status' is distinct from 'ready'
       or st->>'monitor' is not null or st->>'primary_survey' is not null then raise exception 'Reset leaked the previous run'; end if;
end;
$flow$;
do $monitor$
declare
  exercise uuid := current_setting('moinsim_test.monitored_session')::uuid;
  tr jsonb;
  p jsonb;
  s jsonb;
  changes jsonb := '{}'::jsonb;
  target text;
  tok text;
begin
  tr := public.traumasim_trainer('pause',exercise,'beifahrer',null);
  p := tr->'patients'->0;
  tok := p->>'code';
  foreach target in array array['red','green','affected'] loop
    tr := public.traumasim_trainer('set_patient_category',exercise,'beifahrer',
      jsonb_build_object('category',target,'revision',(p->>'revision')::int,'version',(p->>'category_version')::int)::text);
    p := tr->'patients'->0;
    s := public.traumasim_student('vu-baum','beifahrer',tok,null);
    if s#>>'{triage,category}' is distinct from target then raise exception 'Automatic SK disagrees with trainer'; end if;
    if target='affected' then
      if s->>'monitor' is not null or s->>'vitals' is not null then raise exception 'SK B exposes a monitor'; end if;
    else
      if s#>>'{monitor,h}' is null or s#>>'{monitor,o}' is null or s#>>'{monitor,g}' is null or
         p#>>'{live_vitals,h}' is distinct from s#>>'{monitor,h}' then raise exception 'Frozen trainer and learner pulse disagree'; end if;
      changes := changes || jsonb_build_object(target,jsonb_build_object(
        'pulse',s#>'{monitor,h}', 'neurology',s#>'{primary_survey,findings,D}',
        'voice',coalesce(s#>>'{current_voice,story}',s#>>'{brief,story}')));
    end if;
  end loop;
  if changes#>'{green,pulse}' is not distinct from changes#>'{red,pulse}' then raise exception 'Student pulse did not adapt'; end if;
  if changes#>>'{green,voice}' is not distinct from changes#>>'{red,voice}' then raise exception 'Patient speech did not adapt'; end if;
  if changes#>>'{green,neurology}' is not distinct from changes#>>'{red,neurology}' then raise exception 'Survey did not adapt'; end if;
end;
$monitor$;
rollback;
