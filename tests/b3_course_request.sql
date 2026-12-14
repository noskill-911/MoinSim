begin;
do $test$
declare u uuid; p jsonb; a jsonb; b jsonb; inv text;
begin
 select id into strict u from auth.users limit 1;
 p:=jsonb_build_object('label','Test · Wiederholung','request_id',gen_random_uuid(),'scope','all','seats',12,
    'opens',now(),'enroll_until',now()+interval '1 day');
 a:=moinsim_b3.create_course(u,p);
 select invite into strict inv from moinsim_b3.courses where id=(a->>'id')::uuid;
 b:=moinsim_b3.create_course(u,p);
 if a<>b or not exists(select from moinsim_b3.courses where id=(b->>'id')::uuid and invite=inv)
    then raise exception 'Duplicate or QR changed';end if;
 begin
   perform moinsim_b3.create_course(u,p||'{"seats":17}');
   raise exception 'Changed input silently accepted';
 exception when raise_exception then if sqlerrm not like 'Lehrgang bereits%' then raise;end if;end;
 if a=moinsim_b3.create_course(u,p-'request_id') or a=moinsim_b3.create_course(u,p||jsonb_build_object('request_id',gen_random_uuid()))
    then raise exception 'Separate form reused an existing course';end if;
 if has_function_privilege('anon','moinsim_b3.create_course(uuid,jsonb)','execute')
 or has_function_privilege('authenticated','moinsim_b3.create_course(uuid,jsonb)','execute') then raise exception 'Unexpected execution right';end if;
end $test$;
select 'course retry OK' as result;
rollback;
