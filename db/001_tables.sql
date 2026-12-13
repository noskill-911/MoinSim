-- Independent of patient sessions. Data is only accessible via the two RPCs.
create schema moinsim_b3;
revoke all on schema moinsim_b3 from public, anon, authenticated;
create table moinsim_b3.files(
 id text primary key, bytes integer not null check(bytes>0), digest text not null,
 kind text not null check(kind in ('image/jpeg','image/webp','image/png','video/mp4','application/pdf','application/zip','text/html')),
 archive boolean not null default false, created_at timestamptz not null default now());
create table moinsim_b3.parts(
 asset text references moinsim_b3.files(id) on delete cascade, seq integer check(seq>=0), payload bytea not null, primary key(asset,seq));
create table moinsim_b3.cases(
 no integer primary key check(no between 1 and 999), rev integer not null default 1,
 published boolean not null default false, body jsonb not null, feedback jsonb not null,
 modified timestamptz not null default now());
create table moinsim_b3.history(
 no integer,rev integer,body jsonb not null,feedback jsonb not null, modified timestamptz, primary key(no,rev));
create table moinsim_b3.courses(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 label text not null check(length(btrim(label)) between 1 and 90), scope text not null check(scope in ('all','th','tactic')),
 invite text unique not null default encode(extensions.gen_random_bytes(24),'hex'),
 opens timestamptz not null, enroll_until timestamptz not null, stops timestamptz,
 enabled boolean not null default true, seats int not null check(seats between 1 and 500),
 created_at timestamptz not null default now(),check(enroll_until>opens and (stops is null or stops>=enroll_until)));
create index b3_owner on moinsim_b3.courses(owner_id);
create table moinsim_b3.members(
 id uuid primary key default gen_random_uuid(), course uuid not null references moinsim_b3.courses(id) on delete cascade,
 key_hash bytea unique not null, activated timestamptz not null default now(), expires timestamptz not null,
 revoked boolean not null default false,progress jsonb not null default '{}'::jsonb);
create index b3_members on moinsim_b3.members(course);
revoke all on all tables in schema moinsim_b3 from public,anon,authenticated;
alter table moinsim_b3.files enable row level security;
alter table moinsim_b3.parts enable row level security;
alter table moinsim_b3.cases enable row level security;
alter table moinsim_b3.history enable row level security;
alter table moinsim_b3.courses enable row level security;
alter table moinsim_b3.members enable row level security;