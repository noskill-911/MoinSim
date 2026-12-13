-- Integration test in a rolled-back transaction. Uses an existing owner only as a foreign key.
begin;
do $test$
declare key1 text:=encode(extensions.gen_random_bytes(32),'hex'); inv text; ctx jsonb; f jsonb; c jsonb;
 base jsonb; p jsonb; v jsonb; token jsonb; tm bigint; sig text; actor text; t int; check_count int:=0; m uuid; op text;
begin
 insert into moinsim_b3.courses(owner_id,label,scope,opens,enroll_until,seats)
 values((select id from auth.users limit 1),'B3 patient test','all',now()-interval '1 minute',now()+interval '10 minutes',1) returning invite into inv;
 ctx:=jsonb_build_object('invite',inv,'key',key1);
 perform public.moinsim_b3('activate',ctx);
 select id into m from moinsim_b3.members where key_hash=sha256(convert_to(key1,'UTF8'));
 actor:='member/'||m::text;
 for i in 1..10 loop
  c:=public.moinsim_b3('case',ctx||jsonb_build_object('no',i));
  base:=ctx||jsonb_build_object('no',i,'rev',c->'rev');
  if c->'patients' is null or c->'patients'->0 ?| array['name','profile','story','injury','bleeding'] or c ? 'targets' then raise exception 'case disclosure %',i; end if;
  for j in 0..jsonb_array_length(c->'patients')-1 loop
   check_count:=check_count+1;
   p:=base||jsonb_build_object('idx',j);
   v:=public.moinsim_b3('person',p||'{"op":"contact"}');
   if not (v ?& array['name','age','story']) or v ?| array['monitor','findings','at','profile'] then raise exception 'contact % %',i,j;end if;
   if v->>'contactOnly'='true' then
     if v->>'support'<>'false' or v ? 'proof' then raise exception 'contact only % %',i,j;end if;
     foreach op in array array['care','monitor'] loop
       begin
         perform public.moinsim_b3('person',p||jsonb_build_object('op',op));
         raise exception 'unexpected medical data';
       exception when raise_exception then
         if sqlerrm<>'Diese Person ist nur als Gesprächspartner vorgesehen.' then raise; end if;
       end;
     end loop;
     continue;
   end if;
   token:=public.moinsim_b3('person',p||'{"op":"care"}');
   v:=public.moinsim_b3('person',p||token||'{"op":"monitor"}');
   if (v->>'support')::bool then
     if v ? 'monitor' or v ? 'findings' then raise exception 'support %',i;end if;
     continue;
   end if;
   if v->'monitor' is distinct from '{"ecg":false}'::jsonb or v->'findings' ?| array['B','C','D','E'] then raise exception 'early % %',i,v;end if;
   foreach t in array array[5,24,25,39,40,44,45,50,69,70,89,90,305] loop
     tm:=floor(extract(epoch from clock_timestamp())*1000)-t*1000;
     select encode(extensions.hmac(concat_ws('/',actor,i,c->>'rev',j,tm),secret,'sha256'),'hex') into sig from moinsim_b3.clock_key;
     v:=public.moinsim_b3('person',p||jsonb_build_object('op','monitor','at',tm,'proof',sig));
     if (v->'monitor' ? 'h')<>(t>=25) or (v->'monitor' ? 'o')<>(t>=25)
       or (v->'monitor' ? 'r')<>(t>=40) or (v->'monitor' ? 'g')<>(t>=45)
       or (v->'monitor' ?& array['s','d'])<>(t>=70) or (v->'monitor'->>'ecg')::bool<>(t>=90)
       or (v->'findings' ? 'A')<>(t>=5) or (v->'findings' ? 'B')<>(t>=40)
       or (v->'findings' ? 'C')<>(t>=25) or (v->'findings' ? 'D')<>(t>=45)
       or (v->'findings' ? 'E')<>(t>=50) then raise exception 'timing % % % %',i,j,t,v;end if;
   end loop;
   begin
     perform public.moinsim_b3('person',p||token||'{"op":"monitor","proof":"invalid"}');
     raise exception 'invalid clock accepted';
   exception when raise_exception then if sqlerrm<>'Versorgung bitte erneut bestätigen.' then raise; end if; end;
  end loop;
  f:=public.moinsim_b3('finish',base);
  if i in (7,9,10) and f->'targets'->(case when i=10 then 3 else 1 end) is distinct from '"unaffected"'::jsonb then raise exception 'missing contact-only role %',i;end if;
  if i=7 and f->'targets'->>2 is distinct from 'affected' then raise exception 'SK B missing';end if;
  if jsonb_array_length(f->'targets') is distinct from jsonb_array_length(c->'patients') then raise exception 'missing targets'; end if;
 end loop;
 if check_count<>23 then raise exception 'Persons %',check_count;end if;
 if public.moinsim_b3('case',ctx||'{"no":20}') ? 'patients' then raise exception 'tactic';end if;
 if has_table_privilege('anon','moinsim_b3.clock_key','SELECT') or has_function_privilege('authenticated','moinsim_b3.person_frame(moinsim_b3.cases,text,jsonb)','EXECUTE') then raise exception 'privilege';end if;
end $test$;
select count(*) tested_cases, sum(jsonb_array_length(body->'patients')) people from moinsim_b3.cases where no between 1 and 10;
rollback;