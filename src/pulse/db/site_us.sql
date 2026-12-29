-- US company filings and figures from the SEC, asked for by the website. Run after site_trading.sql.
-- The SEC asks automated users to name a contact; `npm run us` stores it here from SEC_CONTACT in .env.
alter table site_snapshot drop constraint if exists site_snapshot_id_check;
alter table site_snapshot add constraint site_snapshot_id_check check (id in (1, 2, 3, 4));
create table if not exists us_settings (id int primary key check (id = 1), sec_contact text not null);
create table if not exists us_cache (key text primary key, at timestamptz not null default now(), body jsonb not null);
alter table us_settings enable row level security;
alter table us_cache enable row level security;
revoke all on us_settings, us_cache from anon, authenticated;

create or replace function us_sec(url text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; who text;
begin
  select sec_contact into who from us_settings where id = 1;
  if who is null then raise exception 'No SEC contact stored: run npm run us'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
  r := http(('GET', url, array[http_header('User-Agent', 'algoveda ' || who)], null, null)::http_request);
  if r.status = 404 then return null; end if;
  if r.status <> 200 then raise exception 'The SEC answered %', r.status; end if;
  return r.content::jsonb;
end $$;

create or replace function us_filings(cik int) returns jsonb language plpgsql security definer set search_path = public as $$
declare k text := 'filings:' || cik; out jsonb; f jsonb;
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) then raise exception 'Not signed in'; end if;
  select body into out from us_cache where key = k and at > now() - interval '1 hour';
  if out is not null then return out; end if;
  f := us_sec('https://data.sec.gov/submissions/CIK' || lpad(cik::text, 10, '0') || '.json') -> 'filings' -> 'recent';
  -- the newest reports and announcements, and separately the newest trades by directors and officers
  with all_ as (
    select d.i, f -> 'filingDate' ->> (d.i::int - 1) as day, d.v as form, coalesce(nullif(f -> 'primaryDocDescription' ->> (d.i::int - 1), ''), d.v) as what,
      'https://www.sec.gov/Archives/edgar/data/' || cik || '/' || replace(f -> 'accessionNumber' ->> (d.i::int - 1), '-', '') || '/' || (f -> 'primaryDocument' ->> (d.i::int - 1)) as url,
      f -> 'items' ->> (d.i::int - 1) as items
    from jsonb_array_elements_text(f -> 'form') with ordinality d(v, i))
  select jsonb_build_object(
    'reports', coalesce((select jsonb_agg(jsonb_build_array(day, form, what, url, items) order by i) from (select * from all_ where form in ('10-K', '10-Q', '8-K', 'DEF 14A', 'S-1', '6-K', '20-F', 'SC 13D', 'SC 13G', 'SCHEDULE 13D', 'SCHEDULE 13G') order by i limit 30) t), '[]'),
    'insiders', coalesce((select jsonb_agg(jsonb_build_array(day, form, url) order by i) from (select * from all_ where form in ('4', '144') order by i limit 15) t), '[]')) into out;
  insert into us_cache values (k, now(), out) on conflict (key) do update set at = now(), body = excluded.body;
  return out;
end $$;

-- one figure from the company's annual reports: [[year end, value], ...], newest last
create or replace function us_figure(cik int, concept text) returns jsonb language plpgsql security definer set search_path = public as $$
declare k text := concept || ':' || cik; out jsonb; f jsonb;
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) then raise exception 'Not signed in'; end if;
  if concept not in ('Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'NetIncomeLoss', 'EarningsPerShareDiluted', 'Assets', 'Liabilities', 'StockholdersEquity', 'NetCashProvidedByUsedInOperatingActivities') then
    raise exception 'Unknown figure';
  end if;
  select body into out from us_cache where key = k and at > now() - interval '1 day';
  if out is not null then return out; end if;
  f := us_sec('https://data.sec.gov/api/xbrl/companyconcept/CIK' || lpad(cik::text, 10, '0') || '/us-gaap/' || concept || '.json') -> 'units';
  select coalesce(jsonb_agg(jsonb_build_array(e, v) order by e), '[]') into out from (
    select distinct on (x ->> 'end') x ->> 'end' as e, (x ->> 'val')::numeric as v
    from jsonb_each(coalesce(f, '{}')) u, jsonb_array_elements(u.value) x
    where x ->> 'form' in ('10-K', '10-K/A', '20-F') and (x ->> 'start' is null or (x ->> 'end')::date - (x ->> 'start')::date > 340)
    order by x ->> 'end' desc, x ->> 'filed' desc limit 6) t;
  insert into us_cache values (k, now(), out) on conflict (key) do update set at = now(), body = excluded.body;
  return out;
end $$;

revoke execute on function us_sec(text), us_filings(int), us_figure(int, text) from public, anon, authenticated;
grant execute on function us_filings(int), us_figure(int, text) to authenticated;
NOTIFY pgrst, 'reload schema';
