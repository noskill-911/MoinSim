-- One mutable working copy per case. Only publication advances the revision.
create table moinsim_b3.drafts (
 no integer primary key check(no between 1 and 999),
 token uuid not null default gen_random_uuid(),
 body jsonb not null, feedback jsonb not null,
 review boolean not null default false, modified timestamptz not null default now()
);
-- Remember the published revision that was already open in pre-upgrade clients.
-- Explicit withdrawal invalidates all older tickets even after republication.
create table moinsim_b3.release_limits (
 no integer primary key references moinsim_b3.cases(no) on delete cascade,
 withdrawn_through integer not null default 0,
 legacy_rev integer, legacy_until timestamptz
);
insert into moinsim_b3.release_limits(no,legacy_rev,legacy_until)
 select no,rev,now() from moinsim_b3.cases where published;

-- A signed, stateless start creates no learner record. Only completed attempts
-- persist. Their UUID makes a repeated finish request idempotent.
create table moinsim_b3.completions (
 id uuid primary key,
 member_id uuid not null references moinsim_b3.members(id) on delete cascade,
 no integer not null references moinsim_b3.cases(no) on delete cascade,
 rev integer not null, mode text not null check(mode in ('guide','exam')),
 finished_at timestamptz not null default clock_timestamp(),
 rating text not null default 'done' check(rating in ('done','safe','again','practice'))
);
create index b3_completion_member on moinsim_b3.completions(member_id,no,mode,rev desc,finished_at desc);
alter table moinsim_b3.drafts enable row level security;
alter table moinsim_b3.release_limits enable row level security;
alter table moinsim_b3.completions enable row level security;
revoke all on moinsim_b3.drafts,moinsim_b3.release_limits,moinsim_b3.completions from public,anon,authenticated;

create function moinsim_b3.draft_info(d moinsim_b3.drafts, live_rev integer) returns jsonb
language sql stable set search_path='' as $$
 select case when d.no is not null then jsonb_build_object('rev',coalesce(live_rev,0)+1,
   'token',d.token,'review',d.review,'modified',d.modified,'title',d.body->>'title','group',d.body->>'group') end
$$;

create function moinsim_b3.case_list(can_edit boolean) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('no',coalesce(i.no,d.no),
   'title',coalesce(i.body,d.body)->>'title','group',coalesce(i.body,d.body)->>'group',
   'rev',coalesce(i.rev,0),'published',coalesce(i.published,false),
   'modified',coalesce(i.modified,d.modified),'draft',moinsim_b3.draft_info(d,i.rev))
   order by coalesce(i.no,d.no)),'[]'::jsonb)
 from moinsim_b3.cases i full join (select * from moinsim_b3.drafts where can_edit) d using(no)
$$;

create function moinsim_b3.learning(uid uuid) returns jsonb
language sql stable set search_path='' as $$
 with latest as (
   select distinct on (no,mode) no,mode,rev,finished_at,rating,
    count(*) over(partition by no,mode,rev) as num
   from moinsim_b3.completions where member_id=uid
   order by no,mode,rev desc,finished_at desc,id
 ), grouped as (
   select no,jsonb_object_agg(mode,jsonb_build_object('rev',rev,'date',finished_at,'rating',rating,'count',num)) as modes
   from latest group by no
 )
 select coalesce(jsonb_object_agg(no::text,modes),'{}'::jsonb) from grouped
$$;

-- Called only from the editor-authorized branch of manage().
create function moinsim_b3.edit_case(p_action text,p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
 v_no integer:=(p->>'no')::int; item moinsim_b3.cases; work moinsim_b3.drafts;
 d jsonb; fb jsonb; ref text; next_rev int;
begin
 if v_no is null or v_no not between 1 and 999 then raise exception 'Lagennummer prüfen.'; end if;
 -- Also serialize a new case which does not yet have a row to lock.
 perform pg_advisory_xact_lock(30524,v_no);
 select * into item from moinsim_b3.cases where no=v_no for update;
 select * into work from moinsim_b3.drafts where no=v_no for update;
 if coalesce(item.rev,0) is distinct from (p->>'rev')::integer or work.token::text is distinct from (p->>'token') then
    raise exception 'Stand wurde geändert. Bitte neu laden.';
 end if;
 next_rev:=coalesce(item.rev,0)+1;
 if p_action='publish' and item.no is not null and p->'published'='false'::jsonb then
   update moinsim_b3.cases set published=false where no=v_no;
   insert into moinsim_b3.release_limits(no,withdrawn_through) values(v_no,item.rev)
     on conflict(no) do update set withdrawn_through=excluded.withdrawn_through;
   if work.no is not null then update moinsim_b3.drafts set token=gen_random_uuid() where no=v_no;end if;
   return '{"ok":true}';
 elsif p_action='discard' and work.no is not null then
   delete from moinsim_b3.drafts where no=v_no;
   return '{"ok":true}';
 elsif p_action='restore' then
   select body,feedback into d,fb from moinsim_b3.history where no=v_no and rev=(p->>'source')::int;
   if not found then raise exception 'Diese frühere Fassung ist nicht verfügbar.';end if;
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
    if coalesce(work.body,item.body) ? 'patients' and not d ? 'patients' then
      d:=d||jsonb_build_object('patients',coalesce(work.body,item.body)->'patients');
    end if;
    perform moinsim_b3.check_people(v_no,d);
 else raise exception 'Bitte die Lage im Editor prüfen und erneut freigeben.';end if;
 if p_action='save' and p->'published'='true'::jsonb then
   if item.no is not null then
     insert into moinsim_b3.history(no,rev,body,feedback,modified) values(v_no,item.rev,item.body,item.feedback,item.modified);
     update moinsim_b3.cases set rev=next_rev,body=d,feedback=fb,published=true,modified=now() where no=v_no;
   else
     insert into moinsim_b3.cases(no,body,feedback,published) values(v_no,d,fb,true);
   end if;
   delete from moinsim_b3.drafts where no=v_no;
 else
   insert into moinsim_b3.drafts(no,body,feedback,review) values(v_no,d,fb,p_action='save' and coalesce(p->'review'='true'::jsonb,false))
    on conflict(no) do update set token=excluded.token,body=excluded.body,feedback=excluded.feedback,review=excluded.review,modified=excluded.modified;
 end if;
 return jsonb_build_object('ok',true,'rev',next_rev);
end $$;

revoke all on function moinsim_b3.edit_case(text,jsonb),moinsim_b3.learning(uuid),
 moinsim_b3.draft_info(moinsim_b3.drafts,integer),moinsim_b3.case_list(boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION moinsim_b3.manage(p_action text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'Europe/Berlin'
AS $function$
declare
 uid uuid:=traumasim_private.require_trainer(); c moinsim_b3.courses; editor boolean; v_no int; live_rev integer; work moinsim_b3.drafts; item moinsim_b3.cases;
 a text:=p->>'file'; bin bytea; mime text;
begin
 if uid is null or not exists(select 1 from auth.sessions s where s.user_id=uid and s.id::text=auth.jwt()->>'session_id' and s.created_at>now()-interval '24 hours' and (not_after is null or not_after>now())) then raise exception 'Bitte erneut als Ausbilder anmelden.';end if;
 editor:=moinsim_b3.editor();
 if p_action='list' then
  return jsonb_build_object('editor',editor,'standard',(select url from moinsim_b3.references_ where id='standard'),'courses',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
   select id,label,scope,invite,opens,enroll_until,stops,enabled,seats,created_at,
    (select count(*) from moinsim_b3.members m where m.course=t.id and not revoked and expires>now()) used
   from moinsim_b3.courses t where owner_id=uid) x),'[]'::jsonb),
   'cases',moinsim_b3.case_list(editor),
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
 if p_action in ('read','person') then
   v_no:=(p->>'no')::int;
   select * into item from moinsim_b3.cases where no=v_no for share;
   live_rev:=coalesce(item.rev,0);
   if editor then select * into work from moinsim_b3.drafts where no=v_no;end if;
   if p->'draft'='true'::jsonb or item.no is null then
     if work.no is null then raise exception 'Diese Fassung ist nicht verfügbar.';end if;
     if p_action='person' and work.token::text is distinct from p->>'token' then
       raise exception 'Entwurf geändert. Bitte die Vorschau neu öffnen.';
     end if;
     item.no:=v_no;item.body:=work.body;item.feedback:=work.feedback;item.rev:=live_rev+1;
     item.modified:=work.modified;item.published:=coalesce(item.published,false);
   end if;
   if p_action='person' then return moinsim_b3.person_frame(item,'preview/'||uid::text,p);end if;
   return to_jsonb(item)||jsonb_build_object('live_rev',live_rev,'draft',moinsim_b3.draft_info(work,live_rev),
      'targets',moinsim_b3.person_review(item.body));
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
 if p_action='history' then
   return coalesce((select jsonb_agg(jsonb_build_object('rev',rev,'title',body->>'title','modified',modified) order by rev desc)
     from moinsim_b3.history where no=(p->>'no')::int),'[]'::jsonb);
 end if;
 if p_action in ('save','publish','discard','restore') then
   return moinsim_b3.edit_case(p_action,p);
 end if;
 raise exception 'Unbekannte Aktion.';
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
 k text:=p->>'key'; v_invite text:=p->>'invite'; st jsonb; meta jsonb;
 ticket jsonb:=p->'attempt'; ticket_id uuid; training text; proof text;
 requested integer; limits moinsim_b3.release_limits; a text:=p->>'file';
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
   if p_action='status' and not (p ? 'attempt') then return meta;end if;
   if p_action<>'status' then
   return meta||jsonb_build_object('progress',m.progress,'learning',moinsim_b3.learning(m.id),'cases',coalesce((select jsonb_agg(jsonb_build_object('no',no,'rev',rev,'group',body->>'group','label',body->>'obj','date',modified) order by no)
      from moinsim_b3.cases where published and (c.scope='all' or body->>'group'=c.scope)),'[]'::jsonb));
 end if;
 end if;
 select * into item from moinsim_b3.cases where no=(p->>'no')::int and published for share;
 if item.no is null then raise exception 'Lage nicht mehr freigegeben. Bitte zur Lagenauswahl zurückkehren.';end if;
 requested:=case when p_action='case' then item.rev else (p->>'rev')::integer end;
 if p_action='case' and p ? 'mode' then
   training:=p->>'mode';
   ticket_id:=gen_random_uuid();
 elsif p_action<>'case' and ticket is not null then
   training:=ticket->>'mode';
   ticket_id:=(ticket->>'id')::uuid;
 end if;
 if ticket is not null or (p_action='case' and p ? 'mode') then
   if training is null or training not in ('guide','exam') or ticket_id is null or requested is null then
     raise exception 'Trainingsmodus und Durchlauf prüfen.';
   end if;
   select encode(extensions.hmac(concat_ws('/','b3-attempt-v1',m.id,item.no,requested,training,ticket_id),secret,'sha256'),'hex')
     into strict proof from moinsim_b3.clock_key;
   if p_action='case' then
     ticket:=jsonb_build_object('id',ticket_id,'mode',training,'proof',proof);
   elsif ticket->>'proof' is distinct from proof then
     raise exception 'Dieser Durchlauf gehört zu einer anderen Lage oder einem anderen Zugang.';
   end if;
 end if;
 if requested is distinct from item.rev then
   select * into limits from moinsim_b3.release_limits where no=item.no;
   if requested is null or requested<=coalesce(limits.withdrawn_through,0) or requested>item.rev
     or (ticket is null and not coalesce(requested=limits.legacy_rev and m.activated<=limits.legacy_until,false)) then
     if ticket is null then raise exception 'Die Lage wurde aktualisiert. Bitte erneut öffnen.'; end if;
     raise exception 'Diese Fassung wurde zurückgezogen. Bitte die Lage neu öffnen.';
   end if;
   select h.no,h.rev,true,h.body,h.feedback,h.modified into item from moinsim_b3.history h
    where h.no=(p->>'no')::int and h.rev=requested;
 end if;
 if item.no is null or (c.scope<>'all' and item.body->>'group' is distinct from c.scope) then
    raise exception 'Lage nicht mehr freigegeben.';
 end if;
 if p_action='status' then return meta;end if;
 if p_action='case' then
   if item.body->>'group'='th' then
     if p->>'staged'='true' then
       return (item.body-array['findings','patients','story','title','facts','task','change','captions'])
         ||jsonb_build_object('attempt',ticket,'rev',item.rev,'captions',jsonb_build_array(item.body->'captions'->0));
     elsif item.body->'findings'->0->2 is not null then
       raise exception 'Die Erkundung wurde aktualisiert. Bitte die Seite neu laden.';
     end if;
   end if;
   return moinsim_b3.participant_body(item.body)||jsonb_build_object('attempt',ticket,'rev',item.rev);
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
 if ticket_id is not null and p_action='finish' then
   insert into moinsim_b3.completions(id,member_id,no,rev,mode)
    values(ticket_id,m.id,item.no,item.rev,training) on conflict(id) do nothing;
   return item.feedback||jsonb_build_object('targets',moinsim_b3.person_review(item.body));
 end if;
 if ticket_id is not null and p_action='rate' then
   if not coalesce(p->>'rating' in ('safe','again','practice'),false) then raise exception 'Einschätzung prüfen.'; end if;
   update moinsim_b3.completions set rating=p->>'rating'
     where id=ticket_id and member_id=m.id and no=item.no and rev=item.rev and mode=training;
   if not found then raise exception 'Zuerst die Lage abschließen.';end if;
   return '{"ok":true}';
 end if;
 -- Older tabs have no trustworthy mode. Never attribute their results to an exam.
 if p_action='finish' then
   st:=jsonb_build_object('rev',item.rev,'date',now(),'rating','done');
   update moinsim_b3.members set progress=jsonb_set(progress,array[item.no::text],
    st) where id=m.id;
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
