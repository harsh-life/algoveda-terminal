-- The website's copy of the dashboard, encrypted on your computer. Only the signed-in website account
-- (marked site_viewer, which only the secret key can set) may fetch it. Writing needs the secret key.
create table if not exists site_snapshot (
  id int primary key default 1 check (id = 1),
  updated_at timestamptz not null default now(),
  salt text not null,
  iv text not null,
  data text not null
);
-- row 1 is sent by your computer, row 2 (news only) by GitHub Actions
alter table site_snapshot drop constraint if exists site_snapshot_id_check;
alter table site_snapshot add constraint site_snapshot_id_check check (id in (1, 2));
alter table site_snapshot enable row level security;
drop policy if exists site_snapshot_read on site_snapshot;
create policy site_snapshot_read on site_snapshot for select to authenticated
  using (coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false));
-- row level security already refuses these; taking the rights away too means one mistake is not enough
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
NOTIFY pgrst, 'reload schema';
