-- The live panel on the website: index charts through the day and a price for every Nifty 100 share, so it moves
-- with the computer switched off. Asked of Yahoo at most once a minute however many pages are open.
-- Same shape as src/terminal/heat.ts, which serves the dashboard on the computer.
create table if not exists site_map (id int primary key check (id = 1), at timestamptz not null, body jsonb not null);
alter table site_map enable row level security;
revoke all on site_map from anon, authenticated;

create or replace function live_map(shares text[]) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  old site_map; r extensions.http_response; x jsonb; k text; one jsonb;
  names constant jsonb := '{"^NSEI":"Nifty 50","^BSESN":"Sensex","^NSEBANK":"Bank Nifty","^INDIAVIX":"India VIX"}';
  wanted text[]; batch text; indices jsonb := '[]'; stocks jsonb := '{}'; newest bigint := 0; i int;
begin
  perform paper_viewer();
  select * into old from site_map where id = 1;
  if old.at > now() - interval '60 seconds' then return old.body; end if;
  -- only names that can be a share: the list comes from the page
  select array_agg(s) into wanted from (select s from unnest(shares) s where s ~ '^[A-Z0-9&-]{1,20}$' limit 120) a;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '5000');

  begin
    r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=%5ENSEI,%5EBSESN,%5ENSEBANK,%5EINDIAVIX&range=1d&interval=5m', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
    foreach k in array array['^NSEI', '^BSESN', '^NSEBANK', '^INDIAVIX'] loop
      one := r.content::jsonb -> k;
      continue when one ->> 'fulldayPrice' is null or one ->> 'fulldayChangePercent' is null;
      select jsonb_build_object('key', k, 'name', names ->> k, 'last', (one ->> 'fulldayPrice')::numeric, 'pct', round((one ->> 'fulldayChangePercent')::numeric, 2),
               't', coalesce(jsonb_agg(t.v::bigint order by t.n), '[]'), 'c', coalesce(jsonb_agg(round(c.v::numeric, 2) order by t.n), '[]')), greatest(newest, coalesce(max(t.v::bigint), 0))
        into x, newest
        from jsonb_array_elements_text(one -> 'timestamp') with ordinality t(v, n)
        join jsonb_array_elements_text(one -> 'close') with ordinality c(v, n) using (n)
       where c.v is not null;
      indices := indices || x;
    end loop;
  exception when others then indices := coalesce(old.body -> 'indices', '[]');
  end;

  for i in 0 .. (coalesce(array_length(wanted, 1), 0) - 1) / 20 loop
    begin
      select string_agg(replace(s, '&', '%26') || '.NS', ',') into batch from unnest(wanted[i * 20 + 1 : i * 20 + 20]) s;
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' || batch || '&range=1d&interval=15m', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      select stocks || coalesce(jsonb_object_agg(left(key, -3), jsonb_build_array((value ->> 'fulldayPrice')::numeric, round((value ->> 'fulldayChangePercent')::numeric, 2))), '{}')
        into stocks from jsonb_each(r.content::jsonb) where value ->> 'fulldayPrice' is not null and value ->> 'fulldayChangePercent' is not null;
    exception when others then null;
    end;
  end loop;

  if jsonb_array_length(indices) = 0 and stocks = '{}' then
    if old.body is null then raise exception 'Live prices are not answering just now.'; end if;
    return old.body;
  end if;
  x := jsonb_build_object('at', to_char((case when newest > 0 then to_timestamp(newest) else now() end) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'indices', indices, 'stocks', stocks);
  insert into site_map values (1, now(), x) on conflict (id) do update set at = excluded.at, body = excluded.body;
  return x;
end $$;
revoke all on function live_map(text[]) from public, anon;
grant execute on function live_map(text[]) to authenticated;
NOTIFY pgrst, 'reload schema';
