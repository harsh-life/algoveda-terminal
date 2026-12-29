-- The website's copy of the dashboard. It is encrypted on your computer, so anyone may fetch the row
-- but only someone with SITE_PASSWORD can read it. Writing needs the secret key.
create table if not exists site_snapshot (
  id int primary key default 1 check (id = 1),
  updated_at timestamptz not null default now(),
  salt text not null,
  iv text not null,
  data text not null
);
alter table site_snapshot enable row level security;
drop policy if exists site_snapshot_read on site_snapshot;
create policy site_snapshot_read on site_snapshot for select to anon using (true);
NOTIFY pgrst, 'reload schema';
