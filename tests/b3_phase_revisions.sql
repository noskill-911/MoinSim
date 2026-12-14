-- Isolated exercise copied into an unused slot. Never modify a live case.
begin;
do $test$
declare n int; src moinsim_b3.cases; p jsonb; m jsonb; t uuid; changed jsonb;
begin
 select i into n from generate_series(11,19) i where not exists(select from moinsim_b3.cases where no=i)
 and not exists(select from moinsim_b3.drafts where no=i) and not exists(select from moinsim_b3.phase_images where case_no=i) limit 1;
 select * into strict src from moinsim_b3.cases where no=6;
 if n is null then raise exception 'Test requires a free number in 11–19';end if;
 p:=jsonb_build_object('no',n,'rev',0,'body',src.body,'feedback',src.feedback,'published',true);
 perform moinsim_b3.edit_case('save',p);
 insert into moinsim_b3.phase_images select n,1,slot,asset,label,reveal from moinsim_b3.phase_images where case_no=src.no and revision=src.rev;
 m:=moinsim_b3.phase_manifest(n,1);
 if m#>>'{finding:2:0,reveal}' is distinct from 'true' then raise exception 'Need a gated test image';end if;
 p:=p||jsonb_build_object('rev',1,'body',src.body||'{"title":"Testfassung"}','published',false);
 perform moinsim_b3.edit_case('save',p);
 select token into t from moinsim_b3.drafts where no=n;
 if moinsim_b3.phase_manifest(n,2)<>m then raise exception 'Draft lost its images'; end if;
 p:=p||jsonb_build_object('token',t,'published',true);
 changed:=jsonb_set(p,'{body,findings,1,0}','"Neue Frage"');
 begin
   perform moinsim_b3.edit_case('save',changed);
   raise exception 'Unverified question accepted';
 exception when raise_exception then if sqlerrm not like 'Phasenbild %' then raise; end if;end;
 if moinsim_b3.phase_manifest(n,2)<>m then raise exception 'Failure damaged draft'; end if;
 perform moinsim_b3.edit_case('save',changed||'{"imageDecisions":{"finding:2:0":"keep"}}');
 if moinsim_b3.phase_manifest(n,2)<>m then raise exception 'Publication lost gate'; end if;
 perform moinsim_b3.edit_case('save',p||'{"rev":2,"token":null,"imageDecisions":{"finding:2:0":"remove"}}');
 if moinsim_b3.phase_manifest(n,3)<>m-'finding:2:0' then raise exception 'Removal failed'; end if;
 p:=jsonb_build_object('no',n,'rev',3,'source',1);
 perform moinsim_b3.edit_case('restore',p);
 if moinsim_b3.phase_manifest(n,4)<>m then raise exception 'Restore lost its links'; end if;
 select token into t from moinsim_b3.drafts where no=n;
 perform moinsim_b3.edit_case('discard',p||jsonb_build_object('token',t));
 if moinsim_b3.phase_manifest(n,4)<>'{}'::jsonb or moinsim_b3.phase_manifest(n,1)<>m
   or moinsim_b3.phase_manifest(n,3)<>m-'finding:2:0' then raise exception 'Discard touched wrong revision';end if;
end $test$;
select 'phase revisions OK' as check_result;
rollback;
