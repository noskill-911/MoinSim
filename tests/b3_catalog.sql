-- Read-only release check. Empty result means no structural findings.
-- Outputs case numbers and types of problems only, never links, tokens or people.
with live as (
 select no,rev,body from moinsim_b3.cases where published
), views as (
 select no,rev,body,v,i,body->'media'->>(i::int-1) file
 from live cross join lateral jsonb_array_elements(body->'nums') with ordinality a(v,i)
), links as (
 select l.no,l.rev,l.body,p.slot,p.asset,p.reveal
 from live l join moinsim_b3.phase_images p on p.case_no=l.no and p.revision=l.rev
), required_files as (
 select no,rev,file,'image/%' mime from views
 union all select no,rev,asset,'image/%' from links
 union all select no,rev,body->>'video','video/%' from live where body->>'video' is not null
), problems as (
 select no,rev,'Bilder, Nummern und Beschriftungen zählen' problem from live
 where jsonb_array_length(body->'media') is distinct from jsonb_array_length(body->'nums')
 or jsonb_array_length(body->'media') is distinct from jsonb_array_length(body->'captions')
 or coalesce(jsonb_array_length(body->'media'),0) not between 2 and 4
 union all select no,rev,'Bildnummer doppelt' from views group by no,rev,v having count(*)>1
 union all select no,rev,'Medium fehlt oder ist unvollständig' from required_files r
 where not exists(select from moinsim_b3.files f where f.id=r.file and not f.archive and f.kind like r.mime
   and f.bytes=(select sum(octet_length(payload)) from moinsim_b3.parts where asset=f.id))
 union all select no,rev,'Person ohne passende Ansicht' from live cross join lateral jsonb_array_elements(body->'patients') a(v)
 where not (body->'nums' @> jsonb_build_array(v->'view'))
 union all select no,rev,'Auskunft ohne passende Ansicht' from live cross join lateral jsonb_array_elements(body->'findings') a(v)
 where not (body->'nums' @> jsonb_build_array(coalesce(v->2,body->'nums'->-1)))
 union all select no,rev,'Phasenbild ohne passende Ansicht oder Auskunft' from links l
 where case
 when slot like 'view:%' then not exists(select from views v where v.no=l.no and v.v::text=split_part(slot,':',2))
 when slot like 'finding:%' then (select count(*) from jsonb_array_elements(body->'findings') f(v)
  where coalesce(v->>2,body->'nums'->>-1)=split_part(slot,':',2))<=split_part(slot,':',3)::int
 when slot='medic' then coalesce(body->>'medic','')=''
 else body->>'group'<>'th' or body ? 'phase' end
 union all select no,rev,'Mehrere Freigaberegeln für dieselbe Ansicht' from links
 where reveal group by no,rev,split_part(slot,':',2) having count(*)>1
 union all select no,rev,'Mannschaftsbild unvollständig' from links
 where slot in ('work','work:front','work:back') group by no,rev
 having bool_or(slot like 'work:%') and count(*)<>3
 union all select no,rev,'Anfahrtsbild fehlt' from live l where body->>'group'='th' and not body ? 'phase'
 and not exists(select from links p where p.no=l.no and p.slot='trip')
)
select distinct no,rev,problem from problems order by no,rev,problem;
