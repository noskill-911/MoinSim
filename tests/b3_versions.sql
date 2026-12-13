-- Isolated copy of a case and a new test course. All changes roll back.
begin;
do $test$
declare
 n integer; u uuid; k text:=encode(extensions.gen_random_bytes(32),'hex'); inv text;
 base jsonb; ctx jsonb; part jsonb; started jsonb; exam jsonb; old jsonb; current_case jsonb;
 d jsonb; f jsonb; payload jsonb; stub jsonb; original jsonb; testing jsonb; h jsonb; t text;
begin
 select i into n from generate_series(11,19) as i where not exists(select 1 from moinsim_b3.cases where no=i)
 and not exists(select 1 from moinsim_b3.drafts where no=i) limit 1;
 if n is null then raise exception 'Test needs an unused case number between 11 and 19.';end if;
 select id into u from auth.users limit 1;
 insert into moinsim_b3.courses(owner_id,label,scope,opens,enroll_until,seats)
 values(u,'Versionsprüfung','th',now()-interval '1 minute',now()+interval '10 minutes',2) returning invite into inv;
 ctx:=jsonb_build_object('key',k,'invite',inv);
 perform public.moinsim_b3('activate',ctx);
 select body,feedback into d,f from moinsim_b3.cases where no=10;
 payload:=jsonb_build_object('no',n,'rev',0,'body',d,'feedback',f,'published',false);
 perform moinsim_b3.edit_case('save',payload);
 if exists(select from jsonb_array_elements(moinsim_b3.case_list(false)) x where x->>'no'=n::text)
   or exists(select from jsonb_array_elements(public.moinsim_b3('home',ctx)->'cases') x where x->>'no'=n::text)
   then raise exception 'internal draft visible';end if;
 select x into stub from jsonb_array_elements(moinsim_b3.case_list(true)) x where x->>'no'=n::text;
 if stub->>'rev' is distinct from '0' or stub#>>'{draft,rev}' is distinct from '1' then raise exception 'draft metadata';end if;
 perform moinsim_b3.edit_case('save',payload||jsonb_build_object('token',stub#>>'{draft,token}','published',true));
 base:=ctx||jsonb_build_object('no',n,'staged',true);
 started:=public.moinsim_b3('case',base||'{"mode":"guide"}');
 if started ? 'patients' or started ? 'findings' or started#>>'{attempt,mode}' is distinct from 'guide' then raise exception 'staged';end if;
 old:=base||jsonb_build_object('rev',1,'attempt',started->'attempt');
 original:=public.moinsim_b3('explore',old||'{"view":3}');
 perform public.moinsim_b3('finish',old);
 perform public.moinsim_b3('rate',old||'{"rating":"safe"}');
 exam:=base||jsonb_build_object('rev',1,'attempt',public.moinsim_b3('case',base||'{"mode":"exam"}')->'attempt');
 perform public.moinsim_b3('finish',exam);
 perform public.moinsim_b3('finish',exam);
 h:=public.moinsim_b3('home',ctx)->'learning'->(n::text);
 if h#>>'{guide,rating}' is distinct from 'safe' or h#>>'{exam,rating}' is distinct from 'done'
   or h#>>'{exam,count}' is distinct from '1' then raise exception 'separation or duplicate';end if;
 started:=public.moinsim_b3('case',base||'{"mode":"guide"}');
 old:=base||jsonb_build_object('rev',1,'attempt',started->'attempt');
 begin
   perform public.moinsim_b3('rate',old||'{"rating":"again"}');
   raise exception 'rated unfinished attempt';
 exception when raise_exception then if sqlerrm not like 'Zuerst%' then raise;end if;end;
 payload:=payload||jsonb_build_object('rev',1,'body',d||'{"title":"Zweite Fassung","findings":[]}', 'review',true);
 perform moinsim_b3.edit_case('save',payload);
 if public.moinsim_b3('case',base)->>'rev' is distinct from '1' then raise exception 'draft replaced public case';end if;
 select token::text into t from moinsim_b3.drafts where no=n and review;
 if t is null then raise exception 'review';end if;
 begin
   perform moinsim_b3.edit_case('save',payload);
   raise exception 'outdated editor';
 exception when raise_exception then if sqlerrm not like 'Stand wurde%' then raise;end if;end;
 perform moinsim_b3.edit_case('save',payload||jsonb_build_object('token',t,'published',true));
 current_case:=public.moinsim_b3('case',base||'{"mode":"exam"}');
 if current_case->>'rev' is distinct from '2' or public.moinsim_b3('explore',old||'{"view":3}') is distinct from original
    or public.moinsim_b3('explore',base||'{"view":3,"rev":2}')->'findings' is distinct from '[]'::jsonb then raise exception 'revision isolation';end if;
 perform public.moinsim_b3('asset',old||jsonb_build_object('file',d#>>'{media,0}','seq',0));
 perform public.moinsim_b3('person',old||'{"op":"contact","idx":0,"path":"contact"}');
 perform public.moinsim_b3('status',old);
 perform public.moinsim_b3('finish',old);
 h:=public.moinsim_b3('home',ctx)->'learning'->(n::text);
 if h#>>'{guide,count}' is distinct from '2' or h#>>'{guide,rating}' is distinct from 'done' then raise exception 'repeat';end if;
 begin
   perform public.moinsim_b3('finish',jsonb_set(old,'{attempt,mode}','"exam"'));
   raise exception 'ticket reused in wrong mode';
 exception when raise_exception then if sqlerrm not like 'Dieser Durchlauf%' then raise;end if;end;
 testing:=jsonb_build_object('no',n,'rev',2,'source',1);
 perform moinsim_b3.edit_case('restore',testing);
 if not exists(select from moinsim_b3.drafts where no=n and not review and body->>'title'=d->>'title')
    or public.moinsim_b3('case',base)->>'rev' is distinct from '2' then raise exception 'restore';end if;
 select token::text into t from moinsim_b3.drafts where no=n;
 perform moinsim_b3.edit_case('discard',testing||jsonb_build_object('token',t));
 perform moinsim_b3.edit_case('publish',testing||'{"published":false}');
 begin
   perform public.moinsim_b3('status',old);
   raise exception 'withdrawn';
 exception when raise_exception then if sqlerrm not like 'Lage nicht mehr%' then raise;end if;end;
 perform moinsim_b3.edit_case('save',payload||'{"rev":2,"published":true}');
 begin
   perform public.moinsim_b3('finish',old);
   raise exception 'withdrawn attempt resumed';
 exception when raise_exception then if sqlerrm not like 'Diese Fassung%' then raise;end if;end;
 part:=base||jsonb_build_object('rev',3,'attempt',public.moinsim_b3('case',base||'{"mode":"exam"}')->'attempt');
 perform public.moinsim_b3('finish',part);
 perform public.moinsim_b3('rate',part||'{"rating":"practice"}');
 h:=public.moinsim_b3('home',ctx)->'learning'->(n::text);
 if h#>>'{exam,count}' is distinct from '1' or h#>>'{exam,rev}' is distinct from '3'
    or h#>>'{exam,rating}' is distinct from 'practice' or h#>>'{guide,rev}' is distinct from '1' then raise exception 'new version';end if;
 update moinsim_b3.courses set enabled=false where invite=inv;
 begin
   perform public.moinsim_b3('finish',part);
   raise exception 'course disabled';
 exception when raise_exception then if sqlerrm not like 'Lehrgang zurzeit%' then raise;end if;end;
 if has_function_privilege('authenticated','moinsim_b3.edit_case(text,jsonb)','execute')
 or has_function_privilege('anon','moinsim_b3.learning(uuid)','execute')
 or has_table_privilege('authenticated','moinsim_b3.completions','select') then raise exception 'private data'; end if;
end;
$test$;
rollback;
