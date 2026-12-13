create table moinsim_b3.references_(id text primary key, url text not null check(url like 'https://app.notion.com/p/%'));
revoke all on table moinsim_b3.references_ from public,anon,authenticated;
alter table moinsim_b3.references_ enable row level security;
create or replace function moinsim_b3.manage(p_action text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='Europe/Berlin' as $$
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
 if p_action='read' then
   select * into item from moinsim_b3.cases where no=(p->>'no')::integer;
   return to_jsonb(item);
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
    d:=(d-'pdf')||jsonb_build_object('n',v_no,'no',case when v_no<10 then '0'||v_no else v_no::text end,'keyword','THK','engine','05-HLF-1');
    if item.no is null then insert into moinsim_b3.cases(no,body,feedback,published) values(v_no,d,fb,coalesce((p->>'published')::bool,false));
    else
     insert into moinsim_b3.history values(v_no,item.rev,item.body,item.feedback,item.modified);
     update moinsim_b3.cases set body=d,feedback=fb,rev=rev+1,published=coalesce((p->>'published')::boolean,false),modified=now() where no=v_no;
    end if;
   else raise exception 'Lage fehlt.';end if;
   return '{"ok":true}';
 end if;
 raise exception 'Unbekannte Aktion.';
end $$;
