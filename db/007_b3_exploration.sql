-- Per-view exploration in the B3 exercise. Preserve the existing RPCs and their grants.
CREATE OR REPLACE FUNCTION moinsim_b3.check_people(n integer, d jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare person jsonb;
begin
 if d->>'group'='th' then
   if jsonb_typeof(d->'nums') is distinct from 'array' or jsonb_array_length(d->'nums') <>
      (select count(distinct v) from jsonb_array_elements(d->'nums') as nums(v)
       where jsonb_typeof(v)='number' and v::text ~ '^[1-9][0-9]?$') then
     raise exception 'Jede Ansicht benötigt eine eindeutige Bildnummer.';
   end if;
   if jsonb_typeof(coalesce(d->'findings','[]'))<>'array' or exists(
      select 1 from jsonb_array_elements(d->'findings') as answers(v)
      where jsonb_typeof(v) is distinct from 'array' or nullif(btrim(v->>0),'') is null
       or nullif(btrim(v->>1),'') is null or jsonb_typeof(v->2) is distinct from 'number'
       or not (d->'nums' @> jsonb_build_array(v->2))) then
     raise exception 'Jede Erkundungsfrage braucht eine Antwort und eine vorhandene Bildnummer.';
   end if;
 end if;
 if not d ? 'patients' then return; end if;
 if jsonb_typeof(d->'patients') is distinct from 'array' or jsonb_array_length(d->'patients')>20 then
   raise exception 'Bitte maximal 20 Personen eintragen.';
 end if;
 for person in select value from jsonb_array_elements(d->'patients') loop
   if not coalesce(n between 1 and 19 and d->>'group'='th'
     and jsonb_typeof(person)='object'
     and length(btrim(person->>'role')) between 1 and 90
     and length(btrim(person->>'name')) between 1 and 90
     and (person->>'age') ~ '^[0-9]{1,3}$' and (person->>'age')::int between 1 and 110
     and person->>'profile' in ('minor','urgent','critical','critical-steady','affected','unaffected')
     and length(btrim(person->>'story')) between 1 and 600
     and jsonb_typeof(person->'view')='number' and (d->'nums') @> jsonb_build_array(person->'view')
     and (person->>'profile' in ('affected','unaffected') or length(btrim(person->>'injury')) between 1 and 600),false)
   then raise exception 'Person, Alter, Bildnummer, Aussage und Befund für die Lagen 01–19 prüfen.'; end if;
 end loop;
end $function$;

CREATE OR REPLACE FUNCTION moinsim_b3.access(p_action text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'Europe/Berlin'
AS $function$
declare
 c moinsim_b3.courses; m moinsim_b3.members; item moinsim_b3.cases;
 k text:=p->>'key'; v_invite text:=p->>'invite'; st jsonb; meta jsonb; a text:=p->>'file';
begin
 if p_action in ('preview','activate') then
   if v_invite is null or v_invite !~ '^[a-f0-9]{48}$' then raise exception 'QR-Code ungültig.'; end if;
   select * into c from moinsim_b3.courses where courses.invite=v_invite for update;
   if c.id is null or not c.enabled then raise exception 'Lehrgang nicht freigeschaltet.'; end if;
   if now()<c.opens then raise exception 'Freischaltung am % Uhr.',to_char(c.opens,'DD.MM.YYYY HH24:MI');end if;
   if now()>=c.enroll_until then raise exception 'Anmeldefrist abgelaufen. Nutzt euren persönlichen Link.';end if;
   if p_action='preview' then return jsonb_build_object('label',c.label,'id',c.id,'until',least(c.stops,now()+interval '3 months'));end if;
 end if;
 if k is null or k !~ '^[a-f0-9]{64}$' then raise exception 'Persönlicher Zugang fehlt.';end if;
 if p_action='activate' then
   select * into m from moinsim_b3.members where key_hash=sha256(convert_to(k,'UTF8'));
   if m.id is null then
     if (select count(*) from moinsim_b3.members where course=c.id and not revoked and expires>now())>=c.seats then raise exception 'Alle Plätze sind belegt. Bitte an die Übungsleitung wenden.';end if;
     insert into moinsim_b3.members(course,key_hash,expires) values(c.id,sha256(convert_to(k,'UTF8')),now()+interval '3 months') returning * into m;
   elsif m.course<>c.id then raise exception 'Dieser Zugang gehört zu einem anderen Lehrgang.';end if;
 else
   select * into m from moinsim_b3.members where key_hash=sha256(convert_to(k,'UTF8'));
   if m.id is null then raise exception 'Zugang unbekannt. Bitte persönlichen Link öffnen.';end if;
   select * into c from moinsim_b3.courses where id=m.course;
 end if;
 if m.revoked or m.expires<=now() or c.stops<=now() then raise exception 'Zugang abgelaufen oder beendet.';end if;
 if c.id is null or not c.enabled or now()<c.opens then raise exception 'Lehrgang zurzeit gesperrt.';end if;
 if p_action in ('activate','home','status') then
   meta:=jsonb_build_object('id',c.id,'member',left(m.id::text,8),'label',c.label,'until',least(c.stops,m.expires));
   if p_action='status' then return meta;end if;
   return meta||jsonb_build_object('progress',m.progress,'cases',coalesce((select jsonb_agg(jsonb_build_object('no',no,'rev',rev,'group',body->>'group','label',body->>'obj','date',modified) order by no)
      from moinsim_b3.cases where published and (c.scope='all' or body->>'group'=c.scope)),'[]'::jsonb));
 end if;
 select * into item from moinsim_b3.cases where no=(p->>'no')::int and published and (c.scope='all' or body->>'group'=c.scope);
 if item.no is null then raise exception 'Lage nicht mehr freigegeben.';end if;
 if p_action='case' then
   if item.body->>'group'='th' then
     if p->>'staged'='true' then
       return (item.body-array['findings','patients','story','title','facts','task','change','captions'])
         ||jsonb_build_object('rev',item.rev,'captions',jsonb_build_array(item.body->'captions'->0));
     elsif item.body->'findings'->0->2 is not null then
       raise exception 'Die Erkundung wurde aktualisiert. Bitte die Seite neu laden.';
     end if;
   end if;
   return moinsim_b3.participant_body(item.body)||jsonb_build_object('rev',item.rev);
 end if;
 if item.rev is distinct from (p->>'rev')::integer then raise exception 'Die Lage wurde aktualisiert. Bitte erneut öffnen.';end if;
 if p_action='explore' then
   if item.body->>'group' is distinct from 'th' or jsonb_typeof(p->'view') is distinct from 'number'
     or not coalesce(item.body->'nums' @> jsonb_build_array(p->'view'),false) then
     raise exception 'Bildnummer prüfen.';
   end if;
   return jsonb_build_object(
     'caption',(select item.body->'captions'->(i::int-1) from jsonb_array_elements(item.body->'nums') with ordinality as nums(v,i) where v=p->'view'),
     'change',case when item.body->'nums'->1=p->'view' then item.body->'change' end,
     'findings',coalesce((select jsonb_agg(jsonb_build_array(v->0,v->1) order by i)
       from jsonb_array_elements(item.body->'findings') with ordinality as rows(v,i)
       where coalesce(v->2,item.body->'nums'->-1)=p->'view'),'[]'::jsonb),
     'people',coalesce((select jsonb_agg(jsonb_build_object('idx',i-1,'role',v->>'role') order by i)
       from jsonb_array_elements(item.body->'patients') with ordinality as people(v,i)
       where v->'view'=p->'view'),'[]'::jsonb));
 end if;
 if p_action='person' then return moinsim_b3.person_frame(item,'member/'||m.id::text,p);end if;
 if p_action='asset' then
   if not coalesce((item.body->'media' ? a or item.body->>'video'=a or item.body->>'pdf'=a),false) then raise exception 'Medium nicht freigegeben.';end if;
   return moinsim_b3.read_part(a,(p->>'seq')::int,false);
 end if;
 if p_action='finish' then
   st:=jsonb_build_object('rev',item.rev,'date',now(),'rating','done');
   update moinsim_b3.members set progress=jsonb_set(progress,array[item.no::text],
    case when progress->item.no::text->>'rev'=item.rev::text then progress->item.no::text else st end) where id=m.id;
   return item.feedback||jsonb_build_object('targets',moinsim_b3.person_review(item.body));
 end if;
 if p_action='rate' and p->>'rating' in ('safe','again','practice') then
   update moinsim_b3.members set progress=jsonb_set(progress,array[item.no::text,'rating'],p->'rating')
   where id=m.id and progress->item.no::text->>'rev'=item.rev::text;
   if not found then raise exception 'Zuerst die Lage abschließen.';end if;
   return '{"ok":true}';
 end if;
 raise exception 'Unbekannte Aktion.';
end $function$;
