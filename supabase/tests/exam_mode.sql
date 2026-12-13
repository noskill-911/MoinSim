-- Synthetic trainer/patient. Nothing is retained.
begin;
do $test$
declare
 uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); pid uuid;
 evt uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); last_id uuid:=gen_random_uuid();
 code text; a jsonb; r jsonb; v int:=0; wanted text; s text; fresh uuid;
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
 perform public.traumasim_trainer('set_patient_category',sid,'fahrer','{"category":"red","revision":0,"version":0}');
 r:=public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'affected',evt);
 if r<>'{"recorded":true}' then raise exception 'choice';end if;
 foreach s in array array['green','affected',evt::text,'black'] loop
   a:=public.traumasim_student_assess('vu-baum','fahrer',code,s,0);
   if a->>'triage' is not null or a->>'monitor' is not null or a->>'primary_survey' is not null then raise exception 'early disclosure';end if;
 end loop;
 if public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'medical:'||evt)->>'recorded' is distinct from 'false' then raise exception 'wrong action';end if;
 if public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'support:'||evt)->>'recorded' is distinct from 'true' then raise exception 'own action';end if;
 if public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'unaffected',other)->>'recorded' is distinct from 'true' then raise exception 'unaffected';end if;
 if public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'finding:'||other)->>'recorded' is distinct from 'true' then raise exception 'conversation';end if;
 perform public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'green',last_id);
 perform public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'medical:'||last_id);
 a:=public.traumasim_student_assess('vu-baum','fahrer',code,last_id::text,0);
 if a->>'first_care_at' is null or a->>'primary_survey' is null or a->>'triage' is not null then raise exception 'care';end if;
 a:=public.traumasim_student_assess('vu-baum','fahrer',code,evt::text,0);
 if a->>'first_care_at' is not null or a->>'first_support_at' is null or a->>'primary_survey' is not null then raise exception 'separate monitors';end if;
 perform public.traumasim_trainer('set_patient_category',sid,'fahrer','{"category":"yellow","revision":0,"version":1}');
 begin
   perform public.traumasim_trainer('release_review',sid,null,'2');
   raise exception 'stale release';
 exception when serialization_failure then null;end;
 a:=public.traumasim_trainer('release_review',sid,null,'1');
 if a->>'review_released_at' is null then raise exception 'release';end if;
 r:=public.traumasim_student_assess('vu-baum','fahrer',code,evt::text,0);
 if r#>>'{triage,category}' is distinct from 'red' or r->>'triage_selectable' is distinct from 'false' then raise exception 'target at choice';end if;
 if public.traumasim_student_assess('vu-baum','fahrer',code,gen_random_uuid()::text,0)->>'triage' is not null then raise exception 'wrong choice id';end if;
 if public.traumasim_student_record_choice('vu-baum','fahrer',code,0,'green',gen_random_uuid())->>'recorded' is distinct from 'false' then raise exception 'late choice';end if;
 if public.traumasim_student_mark_care('vu-baum','fahrer',code,0,'medical:'||last_id)->>'recorded' is distinct from 'false' then raise exception 'late action';end if;
 r:=public.traumasim_trainer('reset_all',sid,null,'1');
 if r->>'review_released_at' is not null or r->>'run_no'<>'2' then raise exception 'new run';end if;
 a:=public.traumasim_run_report(sid,1);
 if a#>>'{report,triage_mode}' is distinct from 'exam' or jsonb_array_length(a#>'{report,patients,0,triage_decisions}')<>3 then raise exception 'archived mode';end if;
 r:=public.traumasim_trainer('set_triage_mode',sid,null,'choose');
 v:=(r#>>'{patients,0,revision}')::int;
 perform public.traumasim_student('vu-baum','fahrer',code,v);
 perform public.traumasim_student_record_choice('vu-baum','fahrer',code,v,'green',gen_random_uuid());
 if public.traumasim_student_assess('vu-baum','fahrer',code,'green',v)->>'triage' is null then raise exception 'learning';end if;
 if has_function_privilege('anon','traumasim_private.student_snapshot_core(text,text,text,integer,text,integer,boolean)','EXECUTE') then raise exception 'internal access';end if;
end $test$;
rollback;
