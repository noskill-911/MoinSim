-- Integration test in a rolled-back transaction. Uses an existing owner only as a foreign key.
begin;
do $test$
declare key1 text:=encode(extensions.gen_random_bytes(32),'hex'); inv text; ctx jsonb; f jsonb; c jsonb;
 base jsonb; p jsonb; v jsonb; token jsonb; tm bigint; sig text; actor text; t int; check_count int:=0; d jsonb; view_no jsonb; result jsonb; expected jsonb; m uuid; op text; i integer;
begin
 insert into moinsim_b3.courses(owner_id,label,scope,opens,enroll_until,seats)
 values((select id from auth.users limit 1),'B3 patient test','all',now()-interval '1 minute',now()+interval '10 minutes',1) returning invite into inv;
 ctx:=jsonb_build_object('invite',inv,'key',key1);
 perform public.moinsim_b3('activate',ctx);
 select id into m from moinsim_b3.members where key_hash=sha256(convert_to(key1,'UTF8'));
 actor:='member/'||m::text;
 for i in select no from moinsim_b3.cases where published and body->>'group'='th' order by no loop
  c:=public.moinsim_b3('case',ctx||jsonb_build_object('no',i,'staged',true));
  base:=ctx||jsonb_build_object('no',i,'rev',c->'rev');
  if jsonb_array_length(c->'captions')<>1 or c ?| array['patients','findings','story','title','targets','change'] then raise exception 'case disclosure %',i;end if;
  select body into strict d from moinsim_b3.cases where no=i;
  perform moinsim_b3.check_people(i,d);
  for view_no in select value from jsonb_array_elements(c->'nums') loop
   result:=public.moinsim_b3('explore',base||jsonb_build_object('view',view_no));
   select coalesce(jsonb_agg(a-2 order by pos),'[]') into expected
    from jsonb_array_elements(d->'findings') with ordinality as x(a,pos) where a->2=view_no;
   if result->'findings' is distinct from expected then raise exception 'bad answers % %',i,view_no;end if;
   select coalesce(jsonb_agg(jsonb_build_object('idx',pos-1,'role',a->'role') order by pos),'[]') into expected
    from jsonb_array_elements(d->'patients') with ordinality as x(a,pos) where a->'view'=view_no;
   if result->'people' is distinct from expected then raise exception 'bad roster % %',i,view_no;end if;
   if i=10 and view_no::int<3 and result::text ~* 'Kontaktstellen|eingeklemmt|Ersthelfer|Kundin' then raise exception 'too early';end if;
   if i=9 and ((view_no::int=1 and result->>'change' is not null) or (view_no::int=2 and result->>'change' is distinct from d->>'change')) then raise exception 'event timing';end if;
   if i=10 and view_no::int=3 and result::text !~ 'Kontaktstellen' then raise exception 'missing answer';end if;
  end loop;
  begin
   perform public.moinsim_b3('explore',base||'{"view":-1}');
   raise exception 'invalid view accepted';
  exception when raise_exception then if sqlerrm<>'Bildnummer prüfen.' then raise;end if;end;
  begin
   perform public.moinsim_b3('explore',base||'{"rev":-1,"view":1}');
   raise exception 'outdated revision accepted';
  exception when raise_exception then if sqlerrm not like 'Die Lage wurde aktualisiert.%' then raise;end if;end;
  for j in 0..coalesce(jsonb_array_length(d->'patients'),0)-1 loop
   check_count:=check_count+1;
   p:=base||jsonb_build_object('idx',j);
   -- The same three actions must be possible for every role, independently of the answer key.
   v:=public.moinsim_b3('person',p||'{"op":"contact","path":"contact"}');
   if not (v ?& array['name','age','story']) or v ?| array['triage','support','contactOnly','monitor','findings','proof'] then raise exception 'contact disclosure % %',i,j;end if;
   foreach op in array array['support','medical'] loop
     token:=public.moinsim_b3('person',p||jsonb_build_object('op','care','path',op));
     if token ? 'triage' then raise exception 'early triage';end if;
     if (token->>'support')::bool is distinct from (op='support') or (token ? 'monitor')<>(op='medical')
        or (token ? 'findings')<>(op='medical') then raise exception 'wrong action % % %',i,j,op;end if;
     v:=public.moinsim_b3('person',p||token||jsonb_build_object('op','monitor','path',op));
     if v->'at' is distinct from token->'at' then raise exception 'lost time';end if;
     foreach t in array array[29,30,90] loop
       tm:=floor(extract(epoch from clock_timestamp())*1000)-t*1000;
       select encode(extensions.hmac(concat_ws('/',actor,i,c->>'rev',j,tm,op),secret,'sha256'),'hex') into sig from moinsim_b3.clock_key;
       v:=public.moinsim_b3('person',p||jsonb_build_object('op','monitor','path',op,'at',tm,'proof',sig));
       if (v ? 'triage') is distinct from (op='medical' and t>=30) then raise exception 'triage timing % % % %',i,j,t,op;end if;
       if op='medical' and t>=30 then
         if d->'patients'->j->>'profile' in ('affected','unaffected') then
           if v->>'triage' is distinct from d->'patients'->j->>'profile' then raise exception 'false injury'; end if;
         elsif not coalesce(v->>'triage' in ('red','yellow','green','black'),false) then raise exception 'missing category % %',i,j;end if;
       end if;
     end loop;
     if op='support' then
       begin
         perform public.moinsim_b3('person',p||token||'{"op":"monitor","path":"medical"}');
         raise exception 'support clock accepted';
       exception when raise_exception then if sqlerrm<>'Versorgung bitte erneut bestätigen.' then raise;end if;end;
     else
       if token->'monitor' is distinct from '{"ecg":false}'::jsonb then raise exception 'early values';end if;
       tm:=floor(extract(epoch from clock_timestamp())*1000)-90000;
       select encode(extensions.hmac(concat_ws('/',actor,i,c->>'rev',j,tm,op),secret,'sha256'),'hex') into sig from moinsim_b3.clock_key;
       v:=public.moinsim_b3('person',p||jsonb_build_object('op','monitor','path',op,'at',tm,'proof',sig));
       if not (v->'monitor' ?& array['h','o','r','g','s','d']) or not (v->'findings' ?& array['X','A','B','C','D','E']) then raise exception 'missing readings % %',i,j;end if;
     end if;
   end loop;
   token:=public.moinsim_b3('person',p||'{"op":"care","path":"dispatch"}');
   if token->>'pending' is distinct from '60' or token ?| array['monitor','triage','findings'] then raise exception 'early dispatch';end if;
   foreach t in array array[59,60,85,89,90] loop
     tm:=floor(extract(epoch from clock_timestamp())*1000)-t*1000;
     select encode(extensions.hmac(concat_ws('/',actor,i,c->>'rev',j,tm,'dispatch'),secret,'sha256'),'hex') into sig from moinsim_b3.clock_key;
     v:=public.moinsim_b3('person',p||jsonb_build_object('op','monitor','path','dispatch','at',tm,'proof',sig));
     if t<60 then
       if v ?| array['monitor','triage','findings'] or v->>'pending' is distinct from '1' then raise exception 'early takeover';end if;
     elsif v ? 'pending' or not v ? 'monitor' or (v->>'elapsed')::int is distinct from (t-60)
       or (v->'monitor' ? 'h')<>(t>=85) or (v ? 'triage')<>(t>=90) then raise exception 'takeover timing % % %',i,j,t;end if;
   end loop;
   begin
     perform public.moinsim_b3('person',p||token||'{"op":"monitor","path":"medical"}');
     raise exception 'dispatch clock bypass';
   exception when raise_exception then if sqlerrm<>'Versorgung bitte erneut bestätigen.' then raise;end if;end;
   -- Compatibility with clients that opened before this update.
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
  if exists(select from jsonb_array_elements_text(f->'targets') t where value not in ('injured','affected','unaffected')) then raise exception 'triage in review %',i;end if;
  if i in (7,9,10) and f->'targets'->(case when i=10 then 3 else 1 end) is distinct from '"unaffected"'::jsonb then raise exception 'missing contact-only role %',i;end if;
  if i=7 and f->'targets'->>2 is distinct from 'affected' then raise exception 'SK B missing';end if;
  if jsonb_array_length(f->'targets') is distinct from coalesce(jsonb_array_length(d->'patients'),0) then raise exception 'missing targets'; end if;
 end loop;
 if check_count<>(select coalesce(sum(jsonb_array_length(body->'patients')),0) from moinsim_b3.cases where published and body->>'group'='th') then raise exception 'Persons %',check_count;end if;
 for i in select no from moinsim_b3.cases where published and body->>'group'='tactic' loop
   if public.moinsim_b3('case',ctx||jsonb_build_object('no',i)) ? 'patients' then raise exception 'tactic %',i;end if;
 end loop;
 if has_table_privilege('anon','moinsim_b3.clock_key','SELECT') or has_function_privilege('authenticated','moinsim_b3.person_frame(moinsim_b3.cases,text,jsonb)','EXECUTE') then raise exception 'privilege';end if;
end $test$;
select count(*) tested_cases, sum(jsonb_array_length(body->'patients')) people from moinsim_b3.cases where published and body->>'group'='th';
rollback;
