-- The whole market for the website: every NSE share with its latest close, what Yahoo knows about each
-- company, and which headlines and filings name it. Run after site_trading.sql and site_live.sql.
-- the day a share last traded: thin ones keep their last price until they trade again
alter table stock_list add column if not exists traded date;
create table if not exists stock_facts (symbol text primary key, at timestamptz not null default now(), body jsonb not null);
create table if not exists stock_news (symbol text not null, id text not null, at timestamptz not null, kind text not null, title text not null, url text, source text, primary key (symbol, id));
create index if not exists stock_news_at on stock_news (symbol, at desc);
do $$ declare t text; begin
  foreach t in array array['stock_list', 'stock_facts', 'stock_news'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using (coalesce((auth.jwt() -> ''app_metadata'' ->> ''site_viewer'')::boolean, false))', t || '_read', t);
  end loop;
end $$;

-- the exchange's own files: who is listed, and the last trading day's prices
create or replace function stocks_read() returns text language plpgsql security definer set search_path = public, extensions as $$
declare prices text; i int; d date; added int;
begin
  for i in 0 .. 6 loop
    d := (now() at time zone 'Asia/Kolkata')::date - i;
    begin
      prices := digest_get('https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_' || to_char(d, 'DDMMYYYY') || '.csv');
      exit;
    exception when others then prices := null; -- a holiday, or not published yet
    end;
  end loop;
  if prices is null then return 'no price file found'; end if;
  with names as (
    select distinct on (f[1]) f[1] as symbol, f[2] as name from (
      select string_to_array(line, ',') as f from regexp_split_to_table(
        digest_get('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv') || E'\n' || digest_get('https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv'), '\r?\n') line) t
    where f[1] not in ('SYMBOL', '') and f[2] is not null
  ), rows as (
    select f[1] as symbol, f[2] as series, nullif(f[9], '-')::numeric as close, nullif(f[4], '-')::numeric as prev, nullif(f[11], '-')::bigint as volume,
      round(nullif(f[12], '-')::numeric / 100, 2) as turnover_cr, case when f[15] ~ '^[0-9.]+$' then f[15]::numeric end as deliv_pct
    from (select string_to_array(replace(line, ' ', ''), ',') as f from regexp_split_to_table(prices, '\r?\n') line) t
    where f[2] in ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ')
  )
  insert into stock_list (symbol, name, series, close, prev, volume, turnover_cr, deliv_pct, day, traded)
  select distinct on (r.symbol) r.symbol, coalesce(n.name, r.symbol), r.series, r.close, r.prev, r.volume, r.turnover_cr, r.deliv_pct, d, d from rows r left join names n using (symbol) order by r.symbol, r.turnover_cr desc nulls last
  on conflict (symbol) do update set name = excluded.name, series = excluded.series, close = excluded.close, prev = excluded.prev, volume = excluded.volume, turnover_cr = excluded.turnover_cr, deliv_pct = excluded.deliv_pct, day = excluded.day, traded = excluded.traded;
  get diagnostics added = row_count;
  -- listed companies that did not trade that day (suspended or very thin) are known too, without a price
  insert into stock_list (symbol, name, series, day)
  select distinct on (f[1]) f[1], f[2], trim(f[3]), d from (
    select string_to_array(line, ',') as f from regexp_split_to_table(
      digest_get('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv') || E'\n' || digest_get('https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv'), '\r?\n') line) t
  where f[1] not in ('SYMBOL', '') and f[2] is not null
  on conflict (symbol) do update set day = excluded.day where stock_list.traded is distinct from excluded.day;
  -- no "today's move" for a share that did not trade today
  update stock_list set prev = null, volume = null, turnover_cr = null, deliv_pct = null where traded is distinct from d;
  return added || ' traded stocks to ' || d;
end $$;

-- last traded prices for listed shares that have none, from older price files
create or replace function stocks_backfill(days int default 30) returns int language plpgsql security definer set search_path = public, extensions as $$
declare prices text; i int; d date; n int; total int := 0;
begin
  for i in 1 .. days loop
    exit when not exists (select 1 from stock_list where close is null);
    d := (now() at time zone 'Asia/Kolkata')::date - i;
    continue when extract(isodow from d) > 5;
    begin
      prices := digest_get('https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_' || to_char(d, 'DDMMYYYY') || '.csv');
    exception when others then continue; -- a holiday
    end;
    update stock_list s set close = nullif(t.f[9], '-')::numeric, traded = d
    from (select string_to_array(replace(line, ' ', ''), ',') as f from regexp_split_to_table(prices, '\r?\n') line) t
    where s.symbol = t.f[1] and s.close is null and t.f[2] in ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ') and t.f[9] <> '-';
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;

-- everything the website needs for its list, in one answer
create or replace function stocks_all() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise exception 'Not signed in'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_array(l.symbol, regexp_replace(l.name, '\s+(Limited|Ltd\.?)$', '', 'i'), l.close, case when l.prev > 0 then round((l.close / l.prev - 1) * 100, 1) end,
    f.body -> 'm' -> 0, f.body -> 'm' -> 1, f.body -> 'm' -> 2, f.body -> 'm' -> 3, round((f.body ->> 'marketCap')::numeric / 1e7), round((f.body ->> 'trailingPE')::numeric, 1), f.body -> 'sector', l.deliv_pct, l.turnover_cr, l.day, f.body -> 'industry')), '[]')
    from stock_list l left join stock_facts f using (symbol) where l.day > (select max(day) from stock_list) - 10);
end $$;

-- a company's name as it would appear in a headline
create or replace function stocks_plain(t text) returns text language sql immutable as $$
  select ' ' || trim(regexp_replace(regexp_replace(upper(coalesce(t, '')), '\s+(LIMITED|LTD\.?)(?![A-Z])', ' ', 'g'), '[^A-Z0-9&]+', ' ', 'g')) || ' '
$$;

-- names the news uses that the exchange's list does not (the same list as src/terminal/aliases.json)
create table if not exists stock_alias (symbol text not null, name text not null, primary key (symbol, name));
alter table stock_alias enable row level security;
revoke all on stock_alias from anon, authenticated;
insert into stock_alias values
  ('INDIGO', 'IndiGo'),
  ('GESHIP', 'GE Shipping'),
  ('GESHIP', 'Great Eastern Shipping'),
  ('IOLCP', 'IOL Chemicals'),
  ('LICI', 'LIC'),
  ('SBIN', 'SBI'),
  ('LT', 'L&T'),
  ('M&M', 'M&M'),
  ('M&M', 'Mahindra and Mahindra'),
  ('HINDUNILVR', 'HUL'),
  ('HINDUNILVR', 'Hindustan Unilever'),
  ('RELIANCE', 'RIL'),
  ('MARUTI', 'Maruti'),
  ('PAYTM', 'Paytm'),
  ('NYKAA', 'Nykaa'),
  ('ETERNAL', 'Zomato'),
  ('POLICYBZR', 'Policybazaar'),
  ('NAUKRI', 'Info Edge'),
  ('DMART', 'DMart'),
  ('BHARTIARTL', 'Airtel'),
  ('DRREDDY', 'Dr Reddy'),
  ('DRREDDY', 'Dr. Reddy'),
  ('SUNPHARMA', 'Sun Pharma'),
  ('ADANIPORTS', 'Adani Ports'),
  ('ULTRACEMCO', 'UltraTech'),
  ('MAZDOCK', 'Mazagon Dock'),
  ('COCHINSHIP', 'Cochin Shipyard'),
  ('GRSE', 'Garden Reach'),
  ('ONGC', 'Oil and Natural Gas'),
  ('IOC', 'IndianOil'),
  ('IOC', 'Indian Oil'),
  ('BPCL', 'Bharat Petroleum'),
  ('HINDPETRO', 'HPCL'),
  ('HINDPETRO', 'Hindustan Petroleum'),
  ('SAIL', 'Steel Authority'),
  ('POWERGRID', 'Power Grid'),
  ('IRCTC', 'IRCTC'),
  ('RVNL', 'Rail Vikas'),
  ('IRFC', 'Indian Railway Finance'),
  ('PNB', 'Punjab National Bank'),
  ('BANKBARODA', 'BoB'),
  ('KOTAKBANK', 'Kotak Bank'),
  ('AXISBANK', 'Axis Bank'),
  ('INDUSINDBK', 'IndusInd Bank'),
  ('CGPOWER', 'CG Power'),
  ('TMPV', 'Tata Motors PV'),
  ('HCLTECH', 'HCLTech'),
  ('HCLTECH', 'HCL Tech'),
  ('TECHM', 'Tech Mahindra'),
  ('TCS', 'Tata Consultancy'),
  ('VEDL', 'Vedanta'),
  ('CREDITACC', 'CreditAccess Grameen')
on conflict do nothing;

-- files each headline and filing under the companies it names
create or replace function stocks_news() returns int language plpgsql security definer set search_path = public as $$
declare added int; more int;
begin
  with usable as materialized (
    -- funds that have no company name, and single everyday words, would match almost any headline
    select symbol, stocks_plain(name) as n from stock_list where name <> symbol and length(trim(stocks_plain(name))) >= 5 and trim(stocks_plain(name)) not in
      ('INDIA', 'CAPITAL', 'GLOBAL', 'POWER', 'STEEL', 'TRENT', 'FOCUS', 'SHARE', 'MARKET', 'ENERGY', 'DYNAMIC', 'UNITED', 'UNION', 'ORIENT', 'PRIME', 'SUPREME', 'CENTURY', 'MODERN', 'VISION', 'IMPACT', 'ACCURACY', 'BALANCE', 'SIGNATURE',
       'CONSUMER', 'DEFENCE', 'DIVIDEND', 'METAL', 'CHEMICAL', 'HEALTHCARE', 'INTERNET', 'MOMENTUM', 'SILVER', 'VALUE', 'ALPHA', 'PREMIER', 'SYMPHONY', 'TRIDENT', 'ETERNAL', 'CUPID', 'SONAM', 'SURAJ', 'VIPUL')
    union all select symbol, stocks_plain(name) from stock_alias
  ), headlines as (
    select left(encode(sha256(convert_to(i ->> 'url', 'utf8')), 'hex'), 16) as id, (i ->> 'published_utc')::timestamptz as at, i ->> 'title' as title, i ->> 'url' as url, i ->> 'source' as source,
      replace(stocks_plain(i ->> 'title'), ' RESERVE BANK OF INDIA ', ' RBI ') as t
    from live_news l, jsonb_array_elements(l.news) i where l.id = 1
  ), hits as (
    select u.symbol, u.n, h.* from headlines h join usable u on position(u.n in h.t) > 0
  )
  insert into stock_news (symbol, id, at, kind, title, url, source)
  -- "State Bank of India" is not also "Bank of India"
  select a.symbol, a.id, a.at, 'news', a.title, a.url, a.source from hits a where not exists (select 1 from hits b where b.id = a.id and b.n <> a.n and position(a.n in b.n) > 0)
  on conflict do nothing;
  get diagnostics added = row_count;
  insert into stock_news (symbol, id, at, kind, title, url, source)
  select s.symbol, left(encode(sha256(convert_to(f ->> 'link', 'utf8')), 'hex'), 16), (f ->> 'at')::timestamptz, 'filing', f ->> 'text', f ->> 'link', 'NSE'
  from live_news l, jsonb_array_elements(l.filings) f join stock_list s on stocks_plain(s.name) = stocks_plain(f ->> 'company') where l.id = 1
  on conflict do nothing;
  get diagnostics more = row_count;
  delete from stock_news where at < now() - interval '60 days';
  return added + more;
end $$;

revoke execute on function stocks_read(), stocks_all(), stocks_plain(text), stocks_news(), stocks_backfill(int) from public, anon, authenticated;
grant execute on function stocks_all() to authenticated, service_role;
grant execute on function stocks_read(), stocks_news(), stocks_backfill(int) to service_role;
-- after the exchange publishes (about 7 pm India), and again in case it was late
select cron.schedule('algoveda-stocks', '30 14,17 * * 1-6', 'set statement_timeout = ''3min''; select stocks_read()');
select cron.schedule('algoveda-live', '*/15 * * * *', 'set statement_timeout = ''3min''; select live_read(); select stocks_news()');
NOTIFY pgrst, 'reload schema';
