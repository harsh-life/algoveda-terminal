-- US company news, analyst ratings, insider trades and results dates from Finnhub, fetched by the database so
-- the website has them with the computer off. Free key, kept with the mail settings. Run after site_digest.sql.
alter table digest_settings add column if not exists finnhub_key text;
create table if not exists finnhub_cache (name text primary key, at timestamptz not null default now(), body jsonb not null);
alter table finnhub_cache enable row level security;
revoke all on finnhub_cache from anon, authenticated;

create or replace function finnhub_get(path text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare key text; r extensions.http_response;
begin
  select finnhub_key into key from digest_settings where id = 1;
  if key is null then raise exception 'No Finnhub key stored'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');
  r := http(('GET', 'https://finnhub.io/api/v1/' || path, array[http_header('X-Finnhub-Token', key)], null, null)::http_request);
  if r.status <> 200 then return null; end if;
  return r.content::jsonb;
end $$;

-- one company; kept for 15 minutes. "named" is the company's first word, to leave out stories that only sit near it
create or replace function us_finnhub(s text, named text default '') returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb; news jsonb; views jsonb; insiders jsonb; coming jsonb; d text := to_char(current_date, 'YYYY-MM-DD');
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise exception 'Not signed in'; end if;
  if s !~ '^[A-Z]{1,6}([.-][A-Z]{1,2})?$' then raise exception 'Not a US symbol'; end if;
  select body into out from finnhub_cache where name = s and at > now() - interval '15 minutes';
  if out is not null then return out; end if;
  news := finnhub_get('company-news?symbol=' || s || '&from=' || to_char(current_date - 7, 'YYYY-MM-DD') || '&to=' || d);
  views := finnhub_get('stock/recommendation?symbol=' || s);
  insiders := finnhub_get('stock/insider-transactions?symbol=' || s);
  coming := finnhub_get('calendar/earnings?symbol=' || s || '&from=' || d || '&to=' || to_char(current_date + 120, 'YYYY-MM-DD'));
  out := jsonb_build_object('at', now(),
    'news', coalesce((select jsonb_agg(jsonb_build_object('at', to_timestamp((x.i ->> 'datetime')::bigint), 'title', x.i ->> 'headline', 'url', x.i ->> 'url', 'source', x.i ->> 'source')) from (
        select i from jsonb_array_elements(case when jsonb_typeof(news) = 'array' then news else '[]' end) i
        where length(named) < 3 or position(lower(named) in lower(i ->> 'headline')) > 0 or i ->> 'headline' ~ ('\m' || replace(s, '.', '\.') || '\M')
        order by (i ->> 'datetime')::bigint desc limit 15) x), '[]'),
    'views', views -> 0,
    'insiders', coalesce((select jsonb_agg(x.i) from (select i from jsonb_array_elements(coalesce(insiders -> 'data', '[]')) i order by i ->> 'transactionDate' desc limit 10) x), '[]'),
    'results', (select i from jsonb_array_elements(coalesce(coming -> 'earningsCalendar', '[]')) i order by i ->> 'date' limit 1));
  -- a refused or failed call is not remembered
  if news is not null then insert into finnhub_cache values (s, now(), out) on conflict (name) do update set at = now(), body = excluded.body; end if;
  return out;
end $$;

revoke execute on function finnhub_get(text), us_finnhub(text, text) from public, anon, authenticated;
grant execute on function us_finnhub(text, text) to authenticated, service_role;
NOTIFY pgrst, 'reload schema';
