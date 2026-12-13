-- B3 self-training. No patient session, real identity or participant choices
-- are stored. A signed start time lets the same run continue between views.
create table moinsim_b3.clock_key (
 singleton boolean primary key default true check(singleton),
 secret text not null default encode(extensions.gen_random_bytes(32),'hex')
);
revoke all on moinsim_b3.clock_key from public,anon,authenticated;
alter table moinsim_b3.clock_key enable row level security;
insert into moinsim_b3.clock_key default values;

create function moinsim_b3.check_people(n int, d jsonb) returns void
language plpgsql set search_path='' as $$
declare person jsonb;
begin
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
     and person->>'profile' in ('minor','urgent','critical','critical-steady','affected')
     and length(btrim(person->>'story')) between 1 and 600
     and jsonb_typeof(person->'view')='number' and (d->'nums') @> jsonb_build_array(person->'view')
     and (person->>'profile'='affected' or length(btrim(person->>'injury')) between 1 and 600),false)
   then raise exception 'Person, Alter, Bildnummer, Aussage und Befund für die Lagen 01–19 prüfen.'; end if;
 end loop;
end $$;

create function moinsim_b3.participant_body(d jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select case when d ? 'patients' then jsonb_set(d,'{patients}',coalesce((
   select jsonb_agg(jsonb_build_object('role',v->>'role','view',v->'view') order by i)
   from jsonb_array_elements(d->'patients') with ordinality as people(v,i)
 ),'[]'::jsonb)) else d end
$$;

-- Same six exercise frames as book_car. Use the shared vital interpolation,
-- category and primary survey. A steady critical profile preserves static cases.
create function moinsim_b3.person_model(profile text, n int, pos int) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('car_number',n,'car_patient_number',pos+1,
  'affected',profile='affected','car_profile',case when profile='critical-steady' then 'critical' else profile end,
  'points',jsonb_agg(jsonb_build_object('t',t,
   's',case when profile='critical' then s when profile='critical-steady' then 94 else 125 end,
   'd',case when profile='critical' then d when profile='critical-steady' then 62 else 80 end,
   'h',case profile when 'critical' then h when 'critical-steady' then 122 when 'urgent' then 103 else 86 end,
   'r',case profile when 'critical' then r when 'critical-steady' then 26 when 'urgent' then 22 else 17 end,
   'o',case when profile='critical' then o else 98 end,
   'g',case when profile='critical' then g when profile='critical-steady' then 14 else 15 end
  ) order by t))
 from (values (0,94,62,122,26,98,14),(5,90,58,127,28,98,14),(10,86,54,131,29,97,13),
              (15,83,52,134,30,97,13),(20,80,51,136,30,96,12),(25,78,49,138,31,96,12))
 as frames(t,s,d,h,r,o,g)
$$;
create function moinsim_b3.person_review(d jsonb) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(traumasim_private.patient_category(
   moinsim_b3.person_model(v->>'profile', (d->>'n')::int, i::int-1),'b3',false,0,null) order by i),'[]'::jsonb)
 from jsonb_array_elements(d->'patients') with ordinality as people(v,i)
$$;

create function moinsim_b3.person_frame(item moinsim_b3.cases, actor text, p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
 idx int := (p->>'idx')::int;
 person jsonb := item.body->'patients'->idx;
 prof text := person->>'profile';
 op text := p->>'op';
 ts bigint := floor(extract(epoch from clock_timestamp())*1000);
 since_ms bigint;
 proof text;
 payload jsonb;
 sec int;
 model jsonb; vals jsonb; bp jsonb; category text; survey jsonb;
 stamp int; cycle int;
begin
 if item.no is null or item.rev is distinct from (p->>'rev')::int or item.no not between 1 and 19 or item.body->>'group'<>'th'
    or idx is null or idx<0 or person is null or actor is null then raise exception 'Person oder Stand der Lage nicht verfügbar.'; end if;
 payload:=jsonb_build_object('name',person->>'name','age',person->>'age','story',person->>'story','support',prof='affected');
 if op='contact' then return payload; end if;
 if op='care' then since_ms:=ts;
 elsif op='monitor' then since_ms:=(p->>'at')::bigint;
 else raise exception 'Aktion fehlt.'; end if;
 if since_ms is null or since_ms>ts then raise exception 'Zeitpunkt fehlt.'; end if;
 select encode(extensions.hmac(concat_ws('/',actor,item.no,item.rev,idx,since_ms),secret,'sha256'),'hex')
 into strict proof from moinsim_b3.clock_key;
 if op='monitor' and proof is distinct from p->>'proof' then raise exception 'Versorgung bitte erneut bestätigen.'; end if;
 sec:=((ts-since_ms)/1000)::int;
 payload:=payload||jsonb_build_object('at',since_ms,'proof',proof,'elapsed',sec);
 if prof='affected' then return payload; end if;
 model:=moinsim_b3.person_model(prof,item.no,idx);
 vals:=traumasim_private.live_vitals(model,null,sec);
 category:=traumasim_private.patient_category(model,'b3',false,sec,vals);
 cycle:=case when category='red' then 180 else 300 end;
 if sec>=70 then
   stamp:=70+((sec-70)/cycle)*cycle;
   bp:=traumasim_private.live_vitals(model,null,stamp);
 end if;
 survey:=traumasim_private.primary_survey(model,'b3',category,vals,bp)->'findings';
 return payload||jsonb_build_object(
   'monitor',jsonb_strip_nulls(jsonb_build_object(
     'h',case when sec>=25 then vals->'h' end,'o',case when sec>=25 then vals->'o' end,
     'r',case when sec>=40 then vals->'r' end,'g',case when sec>=45 then vals->'g' end,
     's',bp->'s','d',bp->'d','bp_at',stamp,'ecg',sec>=90)),
   'findings',jsonb_strip_nulls(jsonb_build_object(
     'X',coalesce(nullif(person->>'bleeding',''),survey->>'X'),
     'A',case when sec>=5 then 'Auf Ansprache ist eine verbale Reaktion möglich.' end,
     'B',case when sec>=40 then survey->>'B' end,
     'C',case when sec>=25 then survey->>'C' end,
     'D',case when sec>=45 then survey->>'D' end,
     'E',case when sec>=50 then person->>'injury' end)));
end $$;
revoke all on function moinsim_b3.check_people(int,jsonb),moinsim_b3.participant_body(jsonb),
 moinsim_b3.person_model(text,int,int),moinsim_b3.person_review(jsonb),
 moinsim_b3.person_frame(moinsim_b3.cases,text,jsonb) from public,anon,authenticated;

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
 if p_action='case' then return moinsim_b3.participant_body(item.body)||jsonb_build_object('rev',item.rev);end if;
 if item.rev is distinct from (p->>'rev')::integer then raise exception 'Die Lage wurde aktualisiert. Bitte erneut öffnen.';end if;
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

CREATE OR REPLACE FUNCTION moinsim_b3.manage(p_action text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'Europe/Berlin'
AS $function$
declare
 uid uuid:=traumasim_private.require_trainer(); c moinsim_b3.courses; editor boolean; v_no int; d jsonb; fb jsonb; item moinsim_b3.cases;
 a text:=p->>'file'; bin bytea; mime text; ref text;
begin
 if uid is null or not exists(select 1 from auth.sessions s where s.user_id=uid and s.id::text=auth.jwt()->>'session_id' and s.created_at>now()-interval '24 hours' and (not_after is null or not_after>now())) then raise exception 'Bitte erneut als Ausbilder anmelden.';end if;
 editor:=moinsim_b3.editor();
 if p_action='list' then
  return jsonb_build_object('editor',editor,'standard',(select url from moinsim_b3.references_ where id='standard'),'courses',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
   select id,label,scope,invite,opens,enroll_until,stops,enabled,seats,created_at,
    (select count(*) from moinsim_b3.members m where m.course=t.id and not revoked and expires>now()) used
   from moinsim_b3.courses t where owner_id=uid) x),'[]'::jsonb),
   'cases',coalesce((select jsonb_agg(jsonb_build_object('no',no,'title',body->>'title','group',body->>'group','rev',rev,'published',published,'modified',modified) order by no)
   from moinsim_b3.cases),'[]'::jsonb),
   'files',(select jsonb_agg(id order by id) from moinsim_b3.files where archive and (editor or id not like '%Quellen%')));
 end if;
 if p_action='create' then
  insert into moinsim_b3.courses(owner_id,label,scope,opens,enroll_until,stops,seats)
   values(uid,btrim(p->>'label'),p->>'scope',(p->>'opens')::timestamptz,(p->>'enroll_until')::timestamptz,nullif(p->>'stops','')::timestamptz,(p->>'seats')::int)
   returning * into c;
  return jsonb_build_object('id',c.id);
 end if;
 if p_action in ('edit','switch','rotate','members','revoke') then
   select * into c from moinsim_b3.courses where id=(p->>'id')::uuid and owner_id=uid for update;
   if c.id is null then raise exception 'Unbekannter Lehrgang.';end if;
   if p_action='edit' then
    if (p->>'seats')::int < (select count(*) from moinsim_b3.members where course=c.id and not revoked and expires>now()) then raise exception 'Weniger Plätze als aktive Zugänge.'; end if;
    update moinsim_b3.courses set label=btrim(p->>'label'),scope=p->>'scope',opens=(p->>'opens')::timestamptz,
    enroll_until=(p->>'enroll_until')::timestamptz,stops=nullif(p->>'stops','')::timestamptz,seats=(p->>'seats')::int where id=c.id;
   elsif p_action='switch' then update moinsim_b3.courses set enabled=(p->>'enabled')::boolean where id=c.id;
   elsif p_action='rotate' then update moinsim_b3.courses set invite=encode(extensions.gen_random_bytes(24),'hex') where id=c.id;
   elsif p_action='members' then return coalesce((select jsonb_agg(jsonb_build_object('id',id,'activated',activated,'expires',least(expires,c.stops),'revoked',revoked) order by activated) from moinsim_b3.members where course=c.id),'[]'::jsonb);
   else update moinsim_b3.members set revoked=true where course=c.id and id=(p->>'member')::uuid;
   end if;
   return '{"ok":true}';
 end if;
 if p_action='asset' then
   if not editor and a like '%Quellen%' then raise exception 'Nur für Projektleitung.';end if;
   return moinsim_b3.read_part(a,(p->>'seq')::int,true);
 end if;
 if p_action='person' then
   select * into item from moinsim_b3.cases where no=(p->>'no')::integer;
   return moinsim_b3.person_frame(item,'preview/'||uid::text,p);
 end if;
 if p_action='read' then
   select * into item from moinsim_b3.cases where no=(p->>'no')::integer;
   return to_jsonb(item)||jsonb_build_object('targets',moinsim_b3.person_review(item.body));
 end if;
 if not editor then raise exception 'Der zentrale Bestand wird durch die Projektleitung gepflegt.';end if;
 if p_action='upload' then
   bin:=decode(p->>'data','base64');mime:=p->>'type';
   if length(bin)>12582912 or not ((mime='image/jpeg' and substring(bin,1,3)=decode('ffd8ff','hex')) or (mime='image/png' and substring(bin,1,8)=decode('89504e470d0a1a0a','hex')) or (mime='image/webp' and substring(bin,9,4)=convert_to('WEBP','UTF8')) or (mime='video/mp4' and substring(bin,5,4)=convert_to('ftyp','UTF8'))) or mime is null then raise exception 'Ungültiges Bild oder Video.';end if;
   a:=encode(sha256(bin),'hex');
   insert into moinsim_b3.files(id,bytes,digest,kind) values(a,length(bin),a,mime) on conflict do nothing;
   insert into moinsim_b3.parts select a,j,substring(bin,1+j*600000,600000) from generate_series(0,(length(bin)-1)/600000) j on conflict do nothing;
   return jsonb_build_object('id',a);
 end if;
 if p_action in ('save','publish') then
   v_no:=(p->>'no')::integer;
   select * into item from moinsim_b3.cases where no=v_no for update;
   if coalesce(item.rev,0) is distinct from (p->>'rev')::integer then raise exception 'Stand wurde geändert. Bitte neu laden.';end if;
   if p_action='publish' and item.no is not null then
     update moinsim_b3.cases set published=(p->>'published')::boolean, modified=now() where no=v_no;
   elsif p_action='save' then
    d:=p->'body';fb:=p->'feedback';
    if not coalesce(jsonb_typeof(d)='object' and d->>'group' in ('th','tactic') and jsonb_typeof(fb->'guide')='array' and jsonb_array_length(fb->'guide')=8 and jsonb_typeof(fb->'points')='array'
    and length(btrim(d->>'title'))>0 and length(btrim(d->>'info'))>0 and jsonb_typeof(d->'media')='array' and jsonb_array_length(d->'media') between 2 and 4 and jsonb_array_length(d->'captions')=jsonb_array_length(d->'media')
    and jsonb_array_length(d->'nums')=jsonb_array_length(d->'media') and octet_length(d::text)+octet_length(fb::text)<100000,false) then raise exception 'Lage unvollständig.';end if;
    for ref in select jsonb_array_elements_text(d->'media') loop
     if not exists(select 1 from moinsim_b3.files where id=ref and not archive and kind like 'image/%') then raise exception 'Bild fehlt.';end if;
    end loop;
    if d->>'video' is not null and not exists(select 1 from moinsim_b3.files where id=d->>'video' and kind='video/mp4') then raise exception 'Video fehlt.';end if;
    d:=(d-'pdf')||jsonb_build_object('n',v_no,'no',case when v_no<10 then '0'||v_no else v_no::text end,'keyword',case when coalesce(d->>'keyword',item.body->>'keyword')='THY' then 'THY' else 'THK' end,'engine','05-HLF-1');
    if item.body ? 'patients' and not d ? 'patients' then
      d:=d||jsonb_build_object('patients',item.body->'patients');
    end if;
    perform moinsim_b3.check_people(v_no,d);
    if item.no is null then insert into moinsim_b3.cases(no,body,feedback,published) values(v_no,d,fb,coalesce((p->>'published')::bool,false));
    else
     insert into moinsim_b3.history values(v_no,item.rev,item.body,item.feedback,item.modified);
     update moinsim_b3.cases set body=d,feedback=fb,rev=rev+1,published=coalesce((p->>'published')::boolean,false),modified=now() where no=v_no;
    end if;
   else raise exception 'Lage fehlt.';end if;
   return '{"ok":true}';
 end if;
 raise exception 'Unbekannte Aktion.';
end $function$;
