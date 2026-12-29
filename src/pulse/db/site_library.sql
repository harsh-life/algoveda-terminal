-- The headline archive, the large data library row, and live mutual fund lookups for the website.
create extension if not exists pg_trgm with schema extensions;
alter table site_snapshot drop constraint if exists site_snapshot_id_check;
alter table site_snapshot add constraint site_snapshot_id_check check (id in (1, 2, 3));

create table if not exists news_archive (id bigint primary key, at timestamptz not null, publisher text, category text, title text not null, url text);
create index if not exists news_archive_title on news_archive using gin (title extensions.gin_trgm_ops);
create index if not exists news_archive_at on news_archive (at desc);
alter table news_archive enable row level security;
revoke all on news_archive from anon, authenticated;
grant select on news_archive to authenticated;
drop policy if exists news_archive_read on news_archive;
create policy news_archive_read on news_archive for select to authenticated using (coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false));

-- any mutual fund, asked for live: the page may only talk to this database
create or replace function fund_get(path text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response;
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) then raise exception 'Not signed in'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '7000');
  r := http(('GET', 'https://api.tigzig.com/mf/v1/' || path, array[http_header('User-Agent', 'algoveda')], null, null)::http_request);
  if r.status <> 200 then raise exception 'The fund service answered %', r.status; end if;
  return r.content::jsonb;
end $$;

create or replace function fund_search(q text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(trim(q)) < 3 then return '[]'; end if;
  return fund_get('search?active=true&limit=30&q=' || urlencode(left(trim(q), 60))) -> 'results';
end $$;

create or replace function fund_nav(code int) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return fund_get('schemes/' || code || '/nav?since=' || to_char(now() - interval '5 years', 'YYYY-MM-DD')) -> 'data';
end $$;

revoke execute on function fund_get(text), fund_search(text), fund_nav(int) from public, anon, authenticated;
grant execute on function fund_search(text), fund_nav(int) to authenticated;
NOTIFY pgrst, 'reload schema';
