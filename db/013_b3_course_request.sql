-- One request ID per open creation form, scoped to the signed-in trainer.
-- Old clients omit it, and existing courses have no request ID.
alter table moinsim_b3.courses add column creation_request uuid;
create unique index b3_course_request on moinsim_b3.courses(owner_id,creation_request)
 where creation_request is not null;

create function moinsim_b3.create_course(uid uuid,p jsonb) returns jsonb
language plpgsql set search_path='' set timezone='Europe/Berlin' as $course$
declare
 req uuid:=(p->>'request_id')::uuid; saved moinsim_b3.courses;
 selected integer[]:=moinsim_b3.course_selection(p,'{}');
begin
 insert into moinsim_b3.courses(owner_id,label,scope,case_nos,opens,enroll_until,stops,seats,creation_request)
 values(uid,btrim(p->>'label'),p->>'scope',selected,(p->>'opens')::timestamptz,
   (p->>'enroll_until')::timestamptz,nullif(p->>'stops','')::timestamptz,(p->>'seats')::int,req)
 on conflict(owner_id,creation_request) where creation_request is not null do nothing
 returning * into saved;
 if not found then
   select * into strict saved from moinsim_b3.courses where owner_id=uid and creation_request=req;
   if row(saved.label,saved.scope,saved.case_nos,saved.opens,saved.enroll_until,saved.stops,saved.seats)
    is distinct from row(btrim(p->>'label'),p->>'scope',selected,(p->>'opens')::timestamptz,
    (p->>'enroll_until')::timestamptz,nullif(p->>'stops','')::timestamptz,(p->>'seats')::int) then
      raise exception 'Lehrgang bereits angelegt. Bitte die Lehrgangsliste öffnen und den vorhandenen Eintrag bearbeiten.';
   end if;
 end if;
 return jsonb_build_object('id',saved.id);
end $course$;
revoke all on function moinsim_b3.create_course(uuid,jsonb) from public,anon,authenticated;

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
   select id,label,scope,case_nos,invite,opens,enroll_until,stops,enabled,seats,created_at,
    (select count(*) from moinsim_b3.members m where m.course=t.id and not revoked and expires>now()) used
   from moinsim_b3.courses t where owner_id=uid) x),'[]'::jsonb),
   'cases',moinsim_b3.case_list(editor),
   'files',(select jsonb_agg(id order by id) from moinsim_b3.files where archive and (editor or id not like '%Quellen%')));
 end if;
 if p_action='create' then
   return moinsim_b3.create_course(uid,p);
 end if;
 if p_action in ('edit','switch','rotate','members','revoke') then
   select * into c from moinsim_b3.courses where id=(p->>'id')::uuid and owner_id=uid for update;
   if c.id is null then raise exception 'Unbekannter Lehrgang.';end if;
   if p_action='edit' then
    if (p->>'seats')::int < (select count(*) from moinsim_b3.members where course=c.id and not revoked and expires>now()) then raise exception 'Weniger Plätze als aktive Zugänge.'; end if;
    update moinsim_b3.courses set label=btrim(p->>'label'),scope=p->>'scope',case_nos=moinsim_b3.course_selection(p,c.case_nos),opens=(p->>'opens')::timestamptz,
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
   return to_jsonb(item)||jsonb_build_object('phaseImages',moinsim_b3.phase_manifest(item.no,item.rev),'live_rev',live_rev,'draft',moinsim_b3.draft_info(work,live_rev),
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
