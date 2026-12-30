-- The live panel on the website: index charts through the day and a price for every Nifty 100 share, so it moves
-- with the computer switched off. Asked of Yahoo at most once a minute however many pages are open.
-- Same shape as src/terminal/heat.ts, which serves the dashboard on the computer.
create table if not exists site_map (id int primary key check (id = 1), at timestamptz not null, body jsonb not null);
alter table site_map enable row level security;
revoke all on site_map from anon, authenticated;

create or replace function live_map(shares text[]) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  old site_map; r extensions.http_response; x jsonb; stocks jsonb := '{}'; groups jsonb := '{}'; g record; k record; one jsonb; list jsonb;
  wanted text[]; batch text; newest bigint := 0; last_bar bigint; i int;
  -- the same names, in the same order, as src/terminal/heat.ts
  asked constant jsonb := '[
    {"interval":"5m","lists":{"indices":[["^NSEI","Nifty 50"],["^BSESN","Sensex"],["^NSEBANK","Bank Nifty"],["NIFTY_MIDCAP_100.NS","Midcap 100"],["^CNXSC","Smallcap 100"],["^INDIAVIX","India VIX"]]}},
    {"interval":"15m","lists":{"sectors":[["^CNXIT","IT"],["^CNXAUTO","Auto"],["^CNXPHARMA","Pharma"],["^CNXMETAL","Metals"],["^CNXFMCG","FMCG"],["^CNXENERGY","Energy"],["^CNXREALTY","Realty"],["^CNXPSUBANK","PSU banks"]],
      "world":[["INR=X","Dollar in rupees"],["BZ=F","Brent oil"],["GC=F","Gold, US"],["ES=F","S&P 500 future"],["NQ=F","Nasdaq future"],["^TNX","US 10 year yield"],["^GDAXI","Germany DAX"],["^N225","Japan Nikkei"],["^HSI","Hong Kong"]]}}]';
begin
  perform paper_viewer();
  select * into old from site_map where id = 1;
  -- an answer saved before sectors and the world were added is not reused
  if old.at > now() - interval '60 seconds' and old.body ? 'world' then return old.body; end if;
  -- only names that can be a share: the list comes from the page
  select array_agg(s) into wanted from (select s from unnest(shares) s where s ~ '^[A-Z0-9&-]{1,20}$' limit 120) a;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '5000');

  for g in select value from jsonb_array_elements(asked) loop
    begin
      select string_agg(replace(replace(replace(p ->> 0, '^', '%5E'), '=', '%3D'), '&', '%26'), ',') into batch
        from jsonb_each(g.value -> 'lists') l, jsonb_array_elements(l.value) p;
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' || batch || '&range=1d&interval=' || (g.value ->> 'interval'), array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      for k in select key, value from jsonb_each(g.value -> 'lists') loop
        list := '[]';
        for i in 0 .. jsonb_array_length(k.value) - 1 loop
          one := r.content::jsonb -> (k.value -> i ->> 0);
          continue when one ->> 'fulldayPrice' is null or one ->> 'fulldayChangePercent' is null;
          select jsonb_build_object('key', k.value -> i ->> 0, 'name', k.value -> i ->> 1, 'last', (one ->> 'fulldayPrice')::numeric, 'pct', round((one ->> 'fulldayChangePercent')::numeric, 2),
                   't', coalesce(jsonb_agg(t.v::bigint order by t.n), '[]'), 'c', coalesce(jsonb_agg(round(c.v::numeric, 3) order by t.n), '[]')), coalesce(max(t.v::bigint), 0)
            into x, last_bar
            from jsonb_array_elements_text(one -> 'timestamp') with ordinality t(v, n)
            join jsonb_array_elements_text(one -> 'close') with ordinality c(v, n) using (n)
           where c.v is not null;
          list := list || x;
          -- the page's "live" is about the Indian market, so only its indices date the answer
          if k.key = 'indices' then newest := greatest(newest, last_bar); end if;
        end loop;
        groups := groups || jsonb_build_object(k.key, list);
      end loop;
    exception when others then
      for k in select key from jsonb_each(g.value -> 'lists') loop
        groups := groups || jsonb_build_object(k.key, coalesce(old.body -> k.key, '[]'));
      end loop;
    end;
  end loop;

  for i in 0 .. (coalesce(array_length(wanted, 1), 0) - 1) / 20 loop
    begin
      select string_agg(replace(s, '&', '%26') || '.NS', ',') into batch from unnest(wanted[i * 20 + 1 : i * 20 + 20]) s;
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' || batch || '&range=1d&interval=15m', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      select stocks || coalesce(jsonb_object_agg(left(key, -3), jsonb_build_array((value ->> 'fulldayPrice')::numeric, round((value ->> 'fulldayChangePercent')::numeric, 2))), '{}')
        into stocks from jsonb_each(r.content::jsonb) where value ->> 'fulldayPrice' is not null and value ->> 'fulldayChangePercent' is not null;
    exception when others then null;
    end;
  end loop;

  if jsonb_array_length(coalesce(groups -> 'indices', '[]')) = 0 and stocks = '{}' then
    if old.body is null then raise exception 'Live prices are not answering just now.'; end if;
    return old.body;
  end if;
  x := groups || jsonb_build_object('at', to_char((case when newest > 0 then to_timestamp(newest) else now() end) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'stocks', stocks);
  insert into site_map values (1, now(), x) on conflict (id) do update set at = excluded.at, body = excluded.body;
  return x;
end $$;
revoke all on function live_map(text[]) from public, anon;
grant execute on function live_map(text[]) to authenticated;
NOTIFY pgrst, 'reload schema';
