-- Test copies only. Never edit a live case or a pre-existing draft.
begin;
do $$
declare n integer; warnings text[];
begin
 select k into strict n from generate_series(999,900,-1) k
 where not exists(select from moinsim_b3.cases where no=k) and not exists(select from moinsim_b3.drafts where no=k)
 and not exists(select from moinsim_b3.phase_images where case_no=k) limit 1;
 insert into moinsim_b3.drafts(no,body,feedback)
 values(n,jsonb_build_object('n',n,'title','Test','group','th','media',jsonb_build_array('missing.jpg','missing.jpg'),
  'nums',jsonb_build_array(1,1),'captions',jsonb_build_array('A','B'),'findings','[["Frage","Antwort",4]]'::jsonb,
  'patients','[{"role":"A","profile":"urgent","view":3},{"role":"A","view":2}]'::jsonb),'{}'::jsonb);
 select issues into strict warnings from moinsim_b3.quality_rows() where no=n and draft;
 if not ('Bildnummern müssen eindeutig und aufsteigend sein'=any(warnings)
  and 'Bild 1 · Datei fehlt, ist gesperrt oder unvollständig'=any(warnings)
  and 'Anfahrtsbild fehlt'=any(warnings)
  and 'Person 1 · Bild, Rolle, Profil, Aussage oder Befund prüfen'=any(warnings)
  and 'Rollen unterscheiden, damit Aufträge eindeutig zugeordnet werden'=any(warnings)
  and 'Auskunft ohne passende Bildnummer, Frage oder Antwort'=any(warnings))
 then raise exception 'Fehlende Diagnose %',warnings; end if;
 if has_function_privilege('anon','moinsim_b3.quality_report()','execute') or
    has_function_privilege('authenticated','moinsim_b3.quality_rows()','execute') then raise exception 'Rollen prüfen';end if;
end $$;
select count(*) as active,sum(people) as contacts,sum(views) as main_views,sum(cardinality(issues)) as findings
 from moinsim_b3.quality_rows() where not draft;
rollback;
