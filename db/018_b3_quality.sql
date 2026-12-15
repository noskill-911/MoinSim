-- Read-only editorial diagnostics. Keep content, identities and draft tokens server-side.
create or replace function moinsim_b3.quality_rows()
returns table(no integer,rev integer,draft boolean,views integer,people integer,issues text[])
language sql stable set search_path='' as $quality$
with inputs as (
 select c.no,c.rev,false draft,c.body b,c.feedback fb from moinsim_b3.cases c where c.published
 union all
 select d.no,coalesce(c.rev,0)+1,true,d.body,d.feedback from moinsim_b3.drafts d left join moinsim_b3.cases c using(no)
), items as (
 select i.*,b->>'group' typ,b->'phase'->'version'='1'::jsonb special,
  case when jsonb_typeof(b->'media')='array' then b->'media' else '[]' end media,
  case when jsonb_typeof(b->'nums')='array' then b->'nums' else '[]' end nums,
  case when jsonb_typeof(b->'captions')='array' then b->'captions' else '[]' end captions,
  case when jsonb_typeof(b->'patients')='array' then b->'patients' else '[]' end persons,
  case when jsonb_typeof(b->'findings')='array' then b->'findings' else '[]' end findings
 from inputs i
), links as (
 select s.no,s.rev,p.* from items s join moinsim_b3.phase_images p on p.case_no=s.no and p.revision=s.rev
), required as (
 select no,rev,v id,'image' kind,'Bild '||coalesce(nums->>(idx::int-1),idx::text) label
 from items cross join lateral jsonb_array_elements_text(media) with ordinality t(v,idx)
 union all select no,rev,asset,'image',label from links
 union all select no,rev,b->>'video','video','Video' from items where b->>'video' is not null
 union all select no,rev,b->>'pdf','application','Depesche' from items where b->>'pdf' is not null
), used_files as (
 select distinct id from required
), assets as (
 select f.id,f.kind,f.archive,r.origin,r.rights,
  coalesce(d.bytes,f.bytes) expected,case when d.digest is null then a.n else z.n end actual,
  case when d.digest is null then a.ok else z.ok end intact
 from used_files u join moinsim_b3.files f using(id)
 left join moinsim_b3.media_review r on r.source_hash=f.digest
 left join moinsim_b3.display_copy d on d.source_hash=f.digest and d.enabled
 left join lateral (select sum(octet_length(payload)) n,
  min(seq)=0 and max(seq)=count(*)-1 and count(*)=ceil(f.bytes/600000.0) ok
  from moinsim_b3.parts where asset=f.id) a on true
 left join lateral (select sum(octet_length(payload)) n,
  min(seq)=0 and max(seq)=count(*)-1 and count(*)=ceil(d.bytes/600000.0) ok
  from moinsim_b3.display_part where digest=d.digest) z on true
), contacts as (
 select no,rev,nums,v,idx,lower(btrim(v->>'role')) role from items cross join lateral jsonb_array_elements(persons) with ordinality t(v,idx)
), prompts as (
 select no,rev,nums,q,coalesce(nullif(q->2,'null'),nums->-1) ref from items cross join lateral jsonb_array_elements(findings) t(q)
), issues as (
 select no,rev,'Lagennummer, Bereich oder Titel prüfen' issue from items where
   b->'n' is distinct from to_jsonb(no) or coalesce(typ,'') not in ('th','tactic') or nullif(btrim(b->>'title'),'') is null
 union all select no,rev,'Anzahl der Bilder, Bildnummern und Bildtexte abgleichen' from items
  where jsonb_array_length(media) not between 2 and 4 or jsonb_array_length(nums)<>jsonb_array_length(media)
  or jsonb_array_length(nums)<>jsonb_array_length(captions)
  or exists(select from jsonb_array_elements_text(captions) t(v) where nullif(btrim(v),'') is null)
 union all select no,rev,'Bildnummern müssen eindeutig und aufsteigend sein' from items
  where exists(select from jsonb_array_elements(nums) with ordinality t(v,i) where jsonb_typeof(v)<>'number'
   or v::text !~ '^[1-9][0-9]?$' or (i>1 and v<=nums->(i::int-2)))
 union all select r.no,r.rev,r.label||' · Datei fehlt, ist gesperrt oder unvollständig' from required r left join assets a using(id)
  where a.id is null or a.archive or a.rights='hold' or a.expected is distinct from a.actual or a.intact is not true
   or (r.kind='application' and a.kind<>'application/pdf') or split_part(a.kind,'/',1)<>r.kind
 union all select r.no,r.rev,r.label||' · Herkunft nachtragen' from required r join assets a using(id)
  where r.kind<>'application' and coalesce(a.origin,'unknown')='unknown'
 union all select no,rev,'Keine Person für das Führungstraining hinterlegt · Absicht prüfen' from items where typ='th' and jsonb_array_length(persons)=0
 union all select no,rev,'Person '||idx||' · Bild, Rolle, Profil, Aussage oder Befund prüfen' from contacts
  where jsonb_typeof(v->'view') is distinct from 'number' or not (nums @> jsonb_build_array(v->'view'))
   or nullif(role,'') is null or nullif(btrim(v->>'story'),'') is null
   or coalesce(v->>'profile','') not in ('affected','unaffected','minor','urgent','critical','critical-steady')
   or (v->>'profile' not in ('affected','unaffected') and nullif(btrim(v->>'injury'),'') is null)
 union all select no,rev,'Rollen unterscheiden, damit Aufträge eindeutig zugeordnet werden' from contacts group by no,rev,role having count(*)>1
 union all select no,rev,'Auskunft ohne passende Bildnummer, Frage oder Antwort' from prompts
  where not (nums @> jsonb_build_array(ref)) or nullif(btrim(q->>0),'') is null or nullif(btrim(q->>1),'') is null
 union all select s.no,s.rev,l.label||' · Auslöser oder Phase prüfen' from items s join links l using(no,rev)
  where case
   when l.slot like 'view:%' then not exists(select from jsonb_array_elements_text(nums) t(v) where v=split_part(l.slot,':',2))
   when l.slot like 'finding:%' then typ<>'th' or special is true or
    (select count(*) from prompts p where p.no=s.no and p.rev=s.rev and p.ref::text=split_part(l.slot,':',2))<=split_part(l.slot,':',3)::numeric
   when l.slot='medic' then nullif(btrim(b->>'medic'),'') is null or typ<>'th' or special is true
   else typ<>'th' or special is true end
 union all select no,rev,'Mehrere Freigaben in derselben Ansicht' from links where reveal group by no,rev,split_part(slot,':',2) having count(*)>1
 union all select l.no,l.rev,'Freigabe ohne nachfolgende Auskunft oder Person' from links l where reveal
   and not exists(select from contacts c where c.no=l.no and c.rev=l.rev and c.v->>'view'=split_part(l.slot,':',2))
   and (select count(*) from prompts p where p.no=l.no and p.rev=l.rev and p.ref::text=split_part(l.slot,':',2))=split_part(l.slot,':',3)::numeric+1
 union all select no,rev,'Aufstellung benötigt Fahrzeug und beide Glieder' from links where slot in ('work','work:front','work:back')
  group by no,rev having bool_or(slot<>'work') and (count(*)<>3 or count(distinct asset)<>3)
 union all select s.no,s.rev,'Anfahrtsbild fehlt' from items s where typ='th' and special is not true
  and not exists(select from links l where l.no=s.no and l.rev=s.rev and slot='trip')
 union all select no,rev,'Arbeitsphase benötigt vier Bilder, eine Person zu Beginn, Detailbefund, Rettungsdienst und Übergabe' from items
  where b ? 'phase' and (special is not true or jsonb_array_length(media)<>4 or jsonb_array_length(persons)<>1 or
    persons->0->'view' is distinct from nums->0 or not exists(select from jsonb_array_elements(findings) t(v) where v->2=nums->1)
    or nullif(btrim(b->>'medic'),'') is null or nullif(btrim(b->>'handover'),'') is null or b->'endAtHandover' is distinct from 'true'::jsonb)
 union all select no,rev,'Lageänderung ohne Meldung' from items where typ='th' and b->'event'='true'::jsonb and nullif(btrim(b->>'change'),'') is null
 union all select no,rev,'Taktikaufgabe oder Zusatzbefund fehlt' from items where typ='tactic' and
   (nullif(btrim(b->>'task'),'') is null or nullif(btrim(b->>'facts'),'') is null)
 union all select no,rev,'Beobachtungen und acht Leitfragen der Nachbesprechung prüfen' from items where
   case when jsonb_typeof(fb->'guide')='array' and jsonb_typeof(fb->'points')='array'
    then jsonb_array_length(fb->'guide')<>8 or jsonb_array_length(fb->'points')=0 else true end
 -- Regression checks for the current teaching scenarios, not a rule for every new case.
 union all select s.no,s.rev,'Radfahrer erst nach Prüfung der rechten Fahrzeugseite freigeben' from items s
 where s.no=6 and (not exists(select from links l where l.no=s.no and l.rev=s.rev and slot='finding:2:0' and reveal)
  or not exists(select from contacts c where c.no=s.no and c.rev=s.rev and c.role like '%radfahrer%' and c.v->'view'='2'::jsonb)
  or (select q->>0 from jsonb_array_elements(s.findings) with ordinality t(q,idx) where q->>2='2' order by idx limit 1) is distinct from 'Rechte Fahrzeugseite prüfen')
 union all select s.no,s.rev,'Bäckerei · vier Kontakte, Kundin und Ersthelfer erst im Verkaufsraum, RTW vor Übergabe prüfen' from items s
 where s.no=10 and (jsonb_array_length(persons)<>4
  or not exists(select from contacts c where c.no=s.no and c.rev=s.rev and c.role like '%kundin%' and c.v->'view'='3'::jsonb)
  or not exists(select from contacts c where c.no=s.no and c.rev=s.rev and c.role like '%ersthelfer%' and c.v->'view'='3'::jsonb)
  or (select count(*) from links l where l.no=s.no and l.rev=s.rev and l.slot in ('medic','handover'))<>2)
 union all select no,rev,'Einstieg in der Arbeitsphase fehlt' from items where no=12 and special is not true
 union all select s.no,s.rev,'Übersicht, Aufstellung oder Führungsdienst unvollständig' from items s where s.no between 1 and 10
  and (select count(*) from links l where l.no=s.no and l.rev=s.rev and l.slot in ('work','work:front','work:back','handover'))<>4
 -- Compare drafts with the release, never previous editors' incomplete work.
 union all select s.no,s.rev,'Personenzahl gegenüber der Freigabe gesunken · Änderung bestätigen' from items s join moinsim_b3.cases c using(no)
  where s.draft and jsonb_array_length(s.persons)<case when jsonb_typeof(c.body->'patients')='array' then jsonb_array_length(c.body->'patients') else 0 end
 union all select s.no,s.rev,'Verzögerte Freigabe gegenüber der Vorfassung geändert' from items s
  where exists(select from moinsim_b3.phase_images x where x.case_no=s.no and x.revision=s.rev-1 and x.reveal and
    not exists(select from links l where l.no=s.no and l.rev=s.rev and l.reveal and l.slot=x.slot))
)
select s.no,s.rev,s.draft,jsonb_array_length(s.nums),jsonb_array_length(s.persons),
 array(select distinct i.issue from issues i where i.no=s.no and i.rev=s.rev order by 1)
from items s order by s.no,s.draft;
$quality$;
revoke all on function moinsim_b3.quality_rows() from public,anon,authenticated;

create or replace function moinsim_b3.quality_report() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if (moinsim_b3.manage('list','{}'::jsonb)->>'editor')::boolean is not true then
  raise exception 'Nur für Projektleitung.';
 end if;
 return (select coalesce(jsonb_agg(q order by q.no,q.draft),'[]'::jsonb) from moinsim_b3.quality_rows() q);
end $$;
revoke all on function moinsim_b3.quality_report() from public,anon,authenticated;
grant execute on function moinsim_b3.quality_report() to authenticated;
create or replace function public.moinsim_b3_trainer(p_action text, p jsonb)
returns jsonb language sql set search_path='' as $$
 select case when p_action='media_report' then moinsim_b3.media_report()
             when p_action='quality' then moinsim_b3.quality_report()
             else moinsim_b3.manage(p_action,p) end
$$;
