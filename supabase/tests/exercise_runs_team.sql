begin;
do $test$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 mail text:=b::text||'@example.invalid'; v jsonb; q jsonb; k text; original text;
begin
 insert into auth.users(id,email,email_confirmed_at) values(a,a::text||'@example.invalid',now()),(b,mail,now());
 insert into traumasim_private.trainers(email) values(a::text||'@example.invalid'),(mail);
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id,arrived_at) values(sid,'Test Durchlauf',a,now());
 insert into public.traumasim_patients(session_id,patient_key,started_at) values(sid,'fahrer',now());
 original:=public.traumasim_trainer('status',sid)->>'join_code';
 perform public.traumasim_observation(sid,'{"path":["recon_targets","Melder"],"expected":[],"value":["Lkw 02","Bus · 5 Personen","Einklemmung 01"]}');
 v:=public.traumasim_observation(sid,'{"path":["leadership","danger"],"expected":null,"value":"observed"}');
 perform public.traumasim_observation(sid,jsonb_build_object('undo',v->'undo_id'));
 begin perform public.traumasim_observation(sid,jsonb_build_object('undo',v->'undo_id'));
   raise exception 'stale undo'; exception when serialization_failure then null; end;
 begin perform public.traumasim_observation(sid,'{"path":["leadership","rtw"],"expected":null,"value":-1}');
   raise exception 'negative count'; exception when invalid_parameter_value then null; end;
 foreach k in array array['guest','observer','patient'] loop
   perform set_config('request.jwt.claim.sub',a::text,true);
   perform public.traumasim_team('grant',sid,mail,k);
   perform set_config('request.jwt.claim.sub',b::text,true);
   v:=public.traumasim_team('live',sid);
   if v->>'role' is distinct from k or v ? 'join_code' then raise exception 'team access'; end if;
   begin perform public.traumasim_run_report(sid);
     raise exception 'report leaked'; exception when insufficient_privilege then null; end;
   if k='observer' then
     perform public.traumasim_observation(sid,'{"path":["leadership","rtw"],"expected":null,"value":1}');
   else
     begin perform public.traumasim_observation(sid);
       raise exception 'sheet leaked'; exception when insufficient_privilege then null; end;
   end if;
   if k='patient' then
     q:=public.traumasim_team('category',sid,null,null,'fahrer','{"category":"red","revision":0,"version":0,"reason":"Reaktion auf Rettung"}');
     if q#>>'{patients,0,manual_category}' is distinct from 'red' then raise exception 'category'; end if;
   else
     begin perform public.traumasim_team('category',sid,null,null,'fahrer','{"category":"red","revision":0,"version":0}');
       raise exception 'category allowed'; exception when insufficient_privilege then null; end;
   end if;
 end loop;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.traumasim_team('revoke',sid,mail);
 perform set_config('request.jwt.claim.sub',b::text,true);
 begin perform public.traumasim_team('live',sid); raise exception 'revocation ineffective'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.traumasim_team('grant',sid,mail,'observer');
 v:=public.traumasim_trainer('reset_all',sid,null,'1');
 if v->>'run_no' is distinct from '2' or v->>'join_code' is distinct from original then raise exception 'run id'; end if;
 q:=public.traumasim_run_report(sid,1);
 if q#>>'{sheet,leadership,rtw}' is distinct from '1' or q#>>'{sheet,leadership,danger}' is not null
   or q#>>'{report,arrived_at}' is null or q#>>'{report,patients,0,first_contact_at}' is null
   or q#>>'{events,4,value}' is distinct from 'Reaktion auf Rettung · SK I · Rot'
   or jsonb_array_length(q->'events') is distinct from 5 then raise exception 'snapshot'; end if;
 begin perform public.traumasim_trainer('reset_all',sid,null,'1');
   raise exception 'stale reset'; exception when serialization_failure then null; end;
 if public.traumasim_run_report(sid)#>>'{report,arrived_at}' is not null then raise exception 'arrival'; end if;
 begin perform public.traumasim_observation(sid,'{"run_no":1,"path":["leadership","rtw"],"expected":null,"value":1}');
   raise exception 'stale sheet'; exception when serialization_failure then null; end;
 perform public.traumasim_observation(sid,'{"run_no":2,"path":["leadership","rtw"],"expected":null,"value":2}');
 update public.traumasim_sessions set created_at=now()-interval '25 hours',last_reset_day=last_reset_day-1 where id=sid;
 perform traumasim_private.reset_due_exercise(sid,clock_timestamp());
 q:=public.traumasim_run_report(sid,2);
 if q#>>'{sheet,leadership,rtw}' is distinct from '2' or q->>'reason'<>'midnight' or q->>'current'<>'3' then raise exception 'midnight'; end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 begin perform public.traumasim_team('live',sid); raise exception 'team retained'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.traumasim_trainer('close',sid);
 begin delete from auth.users where id=a; raise exception 'account cascade'; exception when foreign_key_violation then null; end;
 perform traumasim_private.handover(a,b);
 perform set_config('request.jwt.claim.sub',b::text,true);
 if public.traumasim_run_report(sid,1)->>'run_no' is distinct from '1' then raise exception 'handover'; end if;
 perform set_config('moinsim_test.archived',sid::text,true);
 if has_function_privilege('authenticated','traumasim_private.handover(uuid,uuid)','execute')
 or has_function_privilege('anon','public.traumasim_run_report(uuid,integer)','execute')
 or has_table_privilege('authenticated','traumasim_private.exercise_events','select') then raise exception 'ACL'; end if;
end;
$test$;
set local role authenticated;
do $acl$
declare
 sid uuid:=current_setting('moinsim_test.archived')::uuid;
begin
 if public.traumasim_run_report(sid,1)->>'run_no' is distinct from '1' then raise exception 'owner report'; end if;
 if public.traumasim_observation(sid)->>'editable' is distinct from 'false' then raise exception 'archive'; end if;
 if jsonb_typeof(public.traumasim_team('inbox')) is distinct from 'array' then raise exception 'team inbox'; end if;
end;
$acl$;
reset role;
rollback;
