begin;
do $test$
declare k text:=encode(extensions.gen_random_bytes(32),'hex'); code text; p jsonb; r jsonb; a jsonb; pic record; other text; n integer;
begin
 insert into moinsim_b3.courses(owner_id,label,scope,opens,enroll_until,seats)
 values((select id from auth.users limit 1),'Phasenbilder · Test','th',now()-interval '1 minute',now()+interval '10 minutes',1)
 returning invite into code;
 p:=jsonb_build_object('key',k,'invite',code,'staged',true,'mode','exam');
 r:=public.moinsim_b3('activate',p);
 for n in select distinct case_no from moinsim_b3.phase_images loop
   a:=public.moinsim_b3('case',p||jsonb_build_object('no',n));
   if a ? 'findings' or a ? 'patients' or a->'phaseImages' is distinct from moinsim_b3.phase_manifest(n,(a->>'rev')::int) then raise exception 'case %',n;end if;
   for pic in select * from moinsim_b3.phase_images where case_no=n and revision=(a->>'rev')::int loop
     r:=public.moinsim_b3('asset',p||jsonb_build_object('no',n,'attempt',a->'attempt','rev',a->'rev','file',pic.asset,'seq',0));
     if encode(sha256(decode(r->>'data','base64')),'hex') is distinct from pic.asset then raise exception 'hash %',n;end if;
   end loop;
   select asset into other from moinsim_b3.phase_images where case_no<>n and slot<>'trip' and not exists(select 1 from moinsim_b3.phase_images own where own.case_no=n and own.asset=phase_images.asset) limit 1;
   if other is not null then
     begin
       perform public.moinsim_b3('asset',p||jsonb_build_object('no',n,'attempt',a->'attempt','rev',a->'rev','file',other,'seq',0));
       raise exception 'outside case';
     exception when raise_exception then if sqlerrm not like 'Medium nicht freigegeben%' then raise;end if;end;
   end if;
 end loop;
end $test$;
select count(*) assignments,count(distinct asset) images,count(distinct case_no) scenarios from moinsim_b3.phase_images;
rollback;
