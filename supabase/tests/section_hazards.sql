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
   values(sid,'Test Gefahren',uid,now()-interval '6 minutes');
 change := '{"run_no":1,"path":["leadership","hazard_fire_1"],"expected":null,"value":true}';
 v := public.traumasim_observation(sid,change);
 if public.traumasim_run_report(sid)#>>'{sheet,leadership,hazard_fire_1}' is distinct from 'true'
   then raise exception 'missing danger'; end if;
 perform public.traumasim_observation(sid,jsonb_build_object('undo',v->'undo_id'));
 if public.traumasim_run_report(sid)#>>'{sheet,leadership,hazard_fire_1}' is not null
   then raise exception 'undo'; end if;
 begin
   perform public.traumasim_observation(sid,change||'{"path":["leadership","hazard_fire_2"]}'::jsonb);
   raise exception 'hidden section'; exception when serialization_failure then null;
 end;
 begin
   perform public.traumasim_observation(sid,change||'{"value":"true"}'::jsonb);
   raise exception 'wrong type'; exception when invalid_parameter_value then null;
 end;
 perform public.traumasim_observation(sid,change||'{"path":["leadership","hazard_other_1"],"value":"Beispiel"}'::jsonb);
 perform public.traumasim_observation(sid,change||'{"path":["leadership","goal_1"],"value":"Mein Ziel"}'::jsonb);
 perform public.traumasim_trainer('reset_all',sid,null,'1');
 if public.traumasim_run_report(sid,1)#>>'{sheet,leadership,hazard_other_1}' is distinct from 'Beispiel'
   or public.traumasim_run_report(sid,1)#>>'{sheet,leadership,goal_1}' is distinct from 'Mein Ziel'
   or public.traumasim_run_report(sid)#>>'{sheet,leadership,hazard_other_1}' is not null
   then raise exception 'archive'; end if;
end;
$test$;
rollback;
