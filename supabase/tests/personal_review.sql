-- Synthetic trainer/patient. Nothing is retained.
begin;
do $test$
declare
 uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); pid uuid;
 evt uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); last_id uuid:=gen_random_uuid();
 receipts jsonb; code text; a jsonb; r jsonb; v int:=0; wanted text; s text; fresh uuid;
begin
 insert into auth.users(id,email,email_confirmed_at) values(uid,uid::text||'@example.invalid',now());
 insert into traumasim_private.trainers(email) values(uid::text||'@example.invalid');
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id) values(sid,'Modustest',uid);
 insert into public.traumasim_patients(session_id,patient_key) values(sid,'fahrer') returning id into pid;
 a:=public.traumasim_trainer('set_triage_mode',sid,null,'exam');
 code:=a#>>'{patients,0,code}';
 if a->>'triage_mode' is distinct from 'exam' then raise exception 'mode';end if;
 a:=public.traumasim_student('vu-baum','fahrer',code,0);
 if a->>'triage' is not null or a->>'triage_selectable' is distinct from 'true' then raise exception 'initial';end if;
 begin
   perform public.traumasim_trainer('set_triage_mode',sid,null,'choose');
   raise exception 'changed running mode';
 exception when raise_exception then if sqlerrm not like 'Der Überprüfungsmodus%' then raise;end if;end;
 perform public.traumasim_trainer('set_patient_category',sid,'fahrer','{"category":"unaffected","revision":0,"version":0}');
 a:=public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'unaffected',evt);
 if a->>'recorded' is distinct from 'true' then raise exception 'record'; end if;
 perform public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'red',other);
 perform public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'medical:'||other);
 a:=public.traumasim_student_assess('vu-baum','fahrer',code,other::text,0);
 if a->>'primary_survey' is not null or a->>'monitor' is not null then raise exception 'unaffected monitor';end if;
 perform public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'finding:'||evt);
 receipts:=jsonb_build_array(jsonb_build_object('patient','fahrer','id',evt),jsonb_build_object('patient','fahrer','id',gen_random_uuid()));
 if public.traumasim_student_review('vu-baum','fahrer',code,1,receipts)<>'[]' then raise exception 'early';end if;
 perform public.traumasim_trainer('set_patient_category',sid,'fahrer','{"category":"affected","revision":0,"version":1}');
 perform public.traumasim_trainer('release_review',sid,null,'1');
 a:=public.traumasim_student_review('vu-baum','fahrer',code,1,receipts);
 if jsonb_array_length(a)<>1 or a#>>'{0,target}' is distinct from 'unaffected' or a#>>'{0,action_at}' is null then raise exception 'wrong review %',a;end if;
 r:=public.traumasim_trainer('reset_all',sid,null,'1');
 if public.traumasim_student_review('vu-baum','fahrer',code,1,receipts)<>'[]' then raise exception 'old run';end if;
 r:=public.traumasim_trainer('set_triage_mode',sid,null,'choose');
 v:=(r#>>'{patients,0,revision}')::int;
 perform public.traumasim_student('vu-baum','fahrer',code,v);
 perform public.traumasim_trainer('set_patient_category',sid,'fahrer',jsonb_build_object('category','unaffected','revision',v,'version',0)::text);
 perform public.traumasim_student_record_choice('vu-baum','fahrer',code,v,'unaffected',evt);
 a:=public.traumasim_student_assess('vu-baum','fahrer',code,'unaffected',v);
 if a#>>'{triage,category}' is distinct from 'unaffected' then raise exception 'learning mode';end if;
 a:=public.traumasim_student_mark_care('vu-baum','fahrer',code,v,'conversation');
 if a->>'first_conversation_at' is null or a->>'first_finding_at' is not null then raise exception 'conversation %',a;end if;
 if public.traumasim_student_review('vu-baum','fahrer',code,2,receipts)<>'[]' then raise exception 'delay';end if;
 update traumasim_private.triage_decisions set recorded_at=recorded_at-interval '5 seconds' where patient_id=pid;
 if jsonb_array_length(public.traumasim_student_review('vu-baum','fahrer',code,2,receipts))<>1 then raise exception 'learning review';end if;
 r:=public.traumasim_book_car('{"occupants":[{"seat":"front","profile":"unaffected","entrapment":"none"}]}'::jsonb,null);
 if r#>>'{patients,0,model,unaffected}' is distinct from 'true' then raise exception 'booking';end if;
 update public.traumasim_patients set started_at=now()-interval '2 minutes'
  where session_id=(r->>'id')::uuid;
 a:=public.traumasim_student(r->>'case',r#>>'{patients,0,id}',r#>>'{patients,0,code}',null);
 if a#>>'{triage,category}' is distinct from 'unaffected' or a->>'monitor' is not null then raise exception 'automatic %',a;end if;
 begin
   perform public.traumasim_book_car('{"occupants":[{"seat":"driver","profile":"unaffected","entrapment":"door"}]}'::jsonb,null);
   raise exception 'accepted trapped helper';
 exception when invalid_parameter_value then null;end;
end $test$;
rollback;