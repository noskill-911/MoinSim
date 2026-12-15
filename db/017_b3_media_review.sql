-- Source files remain immutable. A checked presentation copy can override delivery
-- only for the matching SHA-256, after existing course and archive authorization.
create table moinsim_b3.media_review (
  source_hash text primary key check(source_hash ~ '^[0-9a-f]{64}$'),
  origin text not null check(origin in ('ai','edited','photo','unknown')),
  people text not null check(people in ('fictional','released','none','unknown')),
  evidence text not null check(length(btrim(evidence))>0),
  rights text not null default 'open' check(rights in ('open','cleared','hold')),
  rights_note text,
  checked_on date not null,
  check(rights='open' or coalesce(length(btrim(rights_note)),0)>0)
);
create table moinsim_b3.display_copy (
  source_hash text not null check(source_hash ~ '^[0-9a-f]{64}$'),
  digest text primary key check(digest ~ '^[0-9a-f]{64}$'),
  kind text not null, bytes integer not null check(bytes>0), purpose text not null,
  enabled boolean not null default false
);
create unique index display_one_active on moinsim_b3.display_copy(source_hash) where enabled;
create table moinsim_b3.display_part (
  digest text references moinsim_b3.display_copy(digest), seq int check(seq>=0),
  payload bytea not null check(octet_length(payload) between 1 and 600000),
  primary key(digest,seq)
);
alter table moinsim_b3.media_review enable row level security;
alter table moinsim_b3.display_copy enable row level security;
alter table moinsim_b3.display_part enable row level security;
revoke all on moinsim_b3.media_review,moinsim_b3.display_copy,moinsim_b3.display_part from public,anon,authenticated;

create function moinsim_b3.check_display_copy() returns trigger
language plpgsql set search_path='' as $$
declare bad boolean;
begin
 if new.enabled then
  if not exists(select from moinsim_b3.files f where f.digest=new.source_hash
     and (f.kind=new.kind or (f.kind like 'image/%' and new.kind='image/webp'))) then
    raise exception 'Unbekannte Quelle oder falsches Format.';
  end if;
  select (count(*)<>ceil(new.bytes/600000.0) or min(seq)<>0 or max(seq)<>count(*)-1
    or sum(octet_length(payload))<>new.bytes
    or encode(extensions.digest(string_agg(payload,''::bytea order by seq),'sha256'),'hex')<>new.digest)
  into bad from moinsim_b3.display_part where digest=new.digest;
  if bad then raise exception 'Unvollständige Ausgabefassung.'; end if;
 end if;
 return new;
end $$;
revoke all on function moinsim_b3.check_display_copy() from public,anon,authenticated;
create trigger check_display before insert or update on moinsim_b3.display_copy
for each row execute function moinsim_b3.check_display_copy();

create or replace function moinsim_b3.read_part(a text, i integer, archive_ok boolean)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('data',replace(encode(case when d.digest is null then p.payload else q.payload end,'base64'),chr(10),''),
  'type',coalesce(d.kind,f.kind),'size',coalesce(d.bytes,f.bytes),'hash',coalesce(d.digest,f.digest),
  'count',ceil(coalesce(d.bytes,f.bytes)/600000.0),'origin',coalesce(r.origin,'unknown'))
 from moinsim_b3.files f
 left join moinsim_b3.media_review r on r.source_hash=f.digest
 left join moinsim_b3.display_copy d on d.source_hash=f.digest and d.enabled
 left join moinsim_b3.display_part q on q.digest=d.digest and q.seq=i
 left join moinsim_b3.parts p on d.digest is null and p.asset=f.id and p.seq=i
 where f.id=a and (archive_ok or not f.archive) and r.rights is distinct from 'hold'
   and (p.seq is not null or q.seq is not null)
$$;

-- Reuse the trainer session check and the project's existing editorial role.
create function moinsim_b3.media_report() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if (moinsim_b3.manage('list','{}'::jsonb)->>'editor')::boolean is not true then
  raise exception 'Nur für Projektleitung.';
 end if;
 return (with uses as (
  select c.no,jsonb_array_elements_text(c.body->'media') id from moinsim_b3.cases c where c.published
  union select c.no,c.body->>'video' from moinsim_b3.cases c where c.published
  union select c.no,p.asset from moinsim_b3.cases c join moinsim_b3.phase_images p on p.case_no=c.no and p.revision=c.rev where c.published
 ), entries as (
  select f.id,f.kind,f.digest,r.origin,r.people,r.evidence,r.checked_on,r.rights,r.rights_note,
    d.purpose,d.digest as output,(select array_agg(no order by no) from uses u where u.id=f.id) as cases
  from moinsim_b3.files f left join moinsim_b3.media_review r on f.digest=r.source_hash
  left join moinsim_b3.display_copy d on f.digest=d.source_hash and d.enabled
  where f.kind like 'image/%' or f.kind like 'video/%'
 ) select coalesce(jsonb_agg(entries order by id),'[]') from entries);
end $$;
revoke all on function moinsim_b3.media_report() from public,anon,authenticated;
grant execute on function moinsim_b3.media_report() to authenticated;
create or replace function public.moinsim_b3_trainer(p_action text, p jsonb)
returns jsonb language sql set search_path='' as $$
 select case when p_action='media_report' then moinsim_b3.media_report()
             else moinsim_b3.manage(p_action,p) end
$$;

