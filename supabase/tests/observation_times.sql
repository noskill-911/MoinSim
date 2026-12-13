-- Synthetic trainer and session, discarded on completion.
begin;
do $test$
declare
 uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 stamp text:=to_char((clock_timestamp()-interval '3 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 v jsonb; e jsonb; change jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) values(uid,uid::text||'@example.invalid',now());
 insert into traumasim_private.trainers(email) values(uid::text||'@example.invalid');
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id,created_at)
   values(sid,'Test Zeitachse',uid,now()-interval '6 minutes');
 change := '{"run_no":1,"path":["leadership","rtw"],"expected":null,"value":1}';
 v := public.traumasim_observation(sid,change||jsonb_build_object('observed_at',stamp,'queued',true));
 e := public.traumasim_run_report(sid)#>'{events,0}';
 if (e->>'observed_at')::timestamptz is distinct from stamp::timestamptz
    or e->>'queued' is distinct from 'true' or (e->>'at')::timestamptz is null
    or (e->>'at')::timestamptz <= stamp::timestamptz then raise exception 'capture time'; end if;
 perform public.traumasim_observation(sid,jsonb_build_object('undo',v->'undo_id','observed_at','2099-01-01T00:00:00.000Z','queued',false));
 e := public.traumasim_run_report(sid)#>'{events,1}';
 if e->>'undone' is distinct from 'true' or e ? 'observed_at' or e->>'clock_fallback' is distinct from 'true' then raise exception 'future undo'; end if;
 begin
   perform public.traumasim_observation(sid,change||'{"observed_at":"2026-02-31T12:05:00Z"}'::jsonb);
   raise exception 'bad timestamp'; exception when invalid_parameter_value then null;
 end;
 begin
   perform public.traumasim_observation(sid,change||jsonb_build_object('observed_at',stamp,'at',stamp));
   raise exception 'server timestamp override'; exception when invalid_parameter_value then null;
 end;
 perform public.traumasim_observation(sid,change);
 e := public.traumasim_run_report(sid)#>'{events,2}';
 if e->>'at' is null or e ? 'observed_at' then raise exception 'old client'; end if;
 perform public.traumasim_trainer('reset_all',sid,null,'1');
 begin
   perform public.traumasim_observation(sid,change||jsonb_build_object('observed_at',stamp,'queued',true));
   raise exception 'stale change'; exception when serialization_failure then null;
 end;
 perform public.traumasim_observation(sid,change||jsonb_build_object('observed_at',stamp,'run_no',2));
 if public.traumasim_run_report(sid)#>>'{events,0,clock_fallback}' is distinct from 'true' then raise exception 'outside current run'; end if;
 if (public.traumasim_run_report(sid,1)#>>'{events,0,observed_at}')::timestamptz is distinct from stamp::timestamptz then raise exception 'archive'; end if;
end;
$test$;
rollback;
