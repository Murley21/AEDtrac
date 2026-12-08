-- AEDtrac database (Supabase / Postgres). Run once in a new Supabase project (SQL editor or management API).
-- Who can do what (Row Level Security):
--   anyone (anon)   : read the AED list; add an inspection (checked: real AED, this month, sane sizes); ask
--                     "was this AED inspected this month?" (last_this_month) — nothing else
--   admins          : everything. An admin is a signed-in user whose email is in public.admins.
--   contacts, records, fixes, settings: admins only.

create extension if not exists pgcrypto;

create table public.admins (
  email text primary key check (email = lower(email) and email like '%@%')
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where email = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;

create table public.aeds (
  id          text primary key check (id ~ '^aed-[A-Za-z0-9-]{1,40}$'),
  kind        text not null check (kind in ('building', 'vehicle')),
  site        text not null check (length(site) between 1 and 120),
  spot        text not null check (length(spot) between 1 and 120),
  address     text not null default '' check (length(address) <= 200),
  model       text not null default '' check (length(model) <= 80),
  serial      text not null check (length(serial) between 1 and 40),
  pads_exp    date,
  battery_exp date,
  since       text not null check (since ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- first month this AED counts (YYYY-MM)
  lat         double precision check (lat between -90 and 90),
  lng         double precision check (lng between -180 and 180),
  created_at  timestamptz not null default now()
);

create table public.contacts (
  id    text primary key references public.aeds(id) on delete cascade,   -- same id as the AED
  name  text not null default '' check (length(name) <= 200),
  phone text not null default '' check (length(phone) <= 100)
);

-- Inspection records stay even if an AED is deleted (no foreign key on purpose).
create table public.inspections (
  id          text primary key default gen_random_uuid()::text,
  aed_id      text not null,
  month       text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  at          text not null check (at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),      -- inspector's local time
  "by"        text not null check (length(btrim("by")) between 1 and 80),
  items       jsonb not null,
  ok          boolean not null,
  notes       text not null default '' check (length(notes) <= 1000),
  pads_exp    date,
  battery_exp date,
  created_at  timestamptz not null default now()
);
create index inspections_aed_month on public.inspections (aed_id, month);

create table public.fixes (
  id            text primary key default gen_random_uuid()::text,
  aed_id        text not null,
  at            text not null check (at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  note          text not null check (length(note) between 1 and 1000),
  inspection_id text,
  created_at    timestamptz not null default now()
);

create table public.config (
  id       text primary key check (id = 'app'),
  base_url text not null default '' check (base_url = '' or base_url like 'https://%')
);

-- An anonymous inspection must be for a real AED, for the current month (Texas time), with exactly the 3 checks.
create or replace function public.valid_new_inspection(i public.inspections) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.aeds a where a.id = i.aed_id)
     and i.month = to_char(now() at time zone 'America/Chicago', 'YYYY-MM')
     and left(i.at, 7) = i.month
     and jsonb_typeof(i.items) = 'object'
     and (select count(*) from jsonb_object_keys(i.items)) = 3
     and i.items ->> 'ready' in ('pass', 'fail')
     and i.items ->> 'clean' in ('pass', 'fail')
     and i.items ->> 'kit'   in ('pass', 'fail')
     and i.ok = (i.items ->> 'ready' = 'pass' and i.items ->> 'clean' = 'pass' and i.items ->> 'kit' = 'pass')
     and i.pads_exp is null and i.battery_exp is null      -- inspectors don't change dates (owner 2026-12-08)
$$;

-- "Already inspected this month" for the sticker form, without opening the records to everyone.
create or replace function public.last_this_month(p_aed text)
returns table (at text, "by" text)
language sql stable security definer set search_path = public as $$
  select i.at, i."by" from public.inspections i
  where i.aed_id = p_aed and i.month = to_char(now() at time zone 'America/Chicago', 'YYYY-MM')
  order by i.at desc limit 1
$$;

alter table public.admins      enable row level security;
alter table public.aeds        enable row level security;
alter table public.contacts    enable row level security;
alter table public.inspections enable row level security;
alter table public.fixes       enable row level security;
alter table public.config      enable row level security;

create policy "anyone reads AEDs"   on public.aeds for select to anon, authenticated using (true);
create policy "admins change AEDs"  on public.aeds for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins: contacts"    on public.contacts for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins: fixes"       on public.fixes for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins: config"      on public.config for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins see admins"   on public.admins for select to authenticated using (public.is_admin());
create policy "anyone adds an inspection" on public.inspections for insert to anon, authenticated
  with check (public.valid_new_inspection(inspections));
create policy "admins: inspections" on public.inspections for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on function public.valid_new_inspection(public.inspections) from public;
grant execute on function public.valid_new_inspection(public.inspections) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.last_this_month(text) to anon, authenticated;
-- Supabase gives anon/authenticated every table permission by default; start from none, then allow only these.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.aeds to anon;
grant insert on public.inspections to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
