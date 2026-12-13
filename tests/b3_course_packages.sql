begin;
do $test$
declare cid uuid; code text; k text:=encode(extensions.gen_random_bytes(32),'hex'); p jsonb; r jsonb; a jsonb; v int[]; n int; op text;
begin
 select array_agg(no order by no) into v from (select distinct on (body->>'group') no from moinsim_b3.cases
   where published order by body->>'group',no) x;
 select no into strict n from moinsim_b3.cases where published and not no=any(v) limit 1;
 v:=moinsim_b3.course_selection(jsonb_build_object('scope','custom','case_nos',v||v),'{}');
 if cardinality(v)<>2 then raise exception 'expected mixed TH and tactic package';end if;
 begin
   perform moinsim_b3.course_selection('{"scope":"custom","case_nos":[]}','{}');
   raise exception 'empty';
 exception when raise_exception then if sqlerrm not like 'Bitte mindestens%' then raise;end if;end;
 begin
   perform moinsim_b3.course_selection('{"scope":"custom","case_nos":[1000]}','{}');
   raise exception 'unknown case';
 exception when raise_exception then if sqlerrm not like 'Bitte mindestens%' then raise;end if;end;
 insert into moinsim_b3.courses(owner_id,label,scope,case_nos,opens,enroll_until,seats)
 values((select id from auth.users limit 1),'Pakete','custom',v,now()-interval '1 minute',now()+interval '10 minutes',1)
 returning id,invite into cid,code;
 p:=jsonb_build_object('key',k,'invite',code,'staged',true,'mode','exam');
 r:=public.moinsim_b3('activate',p);
 if jsonb_array_length(r->'cases')<>2 then raise exception 'catalog';end if;
 a:=public.moinsim_b3('case',p||jsonb_build_object('no',v[1]));
 p:=p||jsonb_build_object('no',v[1],'rev',a->'rev','attempt',a->'attempt');
 perform public.moinsim_b3('finish',p);
 begin
   perform public.moinsim_b3('case',p||jsonb_build_object('no',n));
   raise exception 'outside package';
 exception when raise_exception then if sqlerrm not like 'Lage nicht mehr%' then raise;end if;end;
 update moinsim_b3.courses set case_nos=array[n] where id=cid;
 foreach op in array array['status','asset','person','explore','finish','rate'] loop
   begin
     perform public.moinsim_b3(op,p);
     raise exception 'removed case %',op;
   exception when raise_exception then if sqlerrm not like 'Lage nicht mehr%' then raise;end if;end;
 end loop;
 r:=public.moinsim_b3('home',p);
 if r->'learning'<>'{}'::jsonb or jsonb_array_length(r->'cases')<>1 then raise exception 'progress filter';end if;
 update moinsim_b3.courses set scope='all',case_nos=moinsim_b3.course_selection('{"scope":"all"}',v) where id=cid;
 if not (public.moinsim_b3('home',p)->'learning' ? v[1]::text) then raise exception 'retained results';end if;
 if (select invite from moinsim_b3.courses where id=cid)<>code then raise exception 'invite';end if;
end $test$;
rollback;
