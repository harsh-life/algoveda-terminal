-- The live strip on the website: Nifty from NSE, Sensex from BSE, asked for at most every 8 seconds however many
-- pages are open. Only the signed-in website account may call it.
create table if not exists site_now (id int primary key check (id = 1), at timestamptz not null, body jsonb not null);
alter table site_now enable row level security;
revoke all on site_now from anon, authenticated;

create or replace function live_board() returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; x jsonb; old site_now; res jsonb; nifty jsonb; sensex jsonb; said text;
begin
  perform paper_viewer();
  select * into old from site_now where id = 1;
  if old.at > now() - interval '15 seconds' then return old.body; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '4000');
  -- one source failing leaves the other
  begin
    r := http(('GET', 'https://www.nseindia.com/api/marketStatus', array[http_header('User-Agent', 'Mozilla/5.0'), http_header('Accept', 'application/json'), http_header('Referer', 'https://www.nseindia.com/')], null, null)::http_request);
    select m into x from jsonb_array_elements(r.content::jsonb -> 'marketState') m where m ->> 'market' = 'Capital Market';
    said := x ->> 'marketStatusMessage';
    nifty := jsonb_build_object('price', (x ->> 'last')::numeric, 'points', (x ->> 'variation')::numeric, 'change', (x ->> 'percentChange')::numeric);
  exception when others then nifty := old.body -> 'nifty'; said := old.body ->> 'message';
  end;
  begin
    r := http(('GET', 'https://api.bseindia.com/RealTimeBseIndiaAPI/api/GetSensexData/w', array[http_header('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'), http_header('Referer', 'https://www.bseindia.com/'), http_header('Origin', 'https://www.bseindia.com'), http_header('Accept', 'application/json')], null, null)::http_request);
    x := r.content::jsonb -> 0;
    if to_date(split_part(x ->> 'dttm', ' |', 1), 'DD Mon YY') = (now() at time zone 'Asia/Kolkata')::date then
      sensex := jsonb_build_object('price', replace(x ->> 'ltp', ',', '')::numeric, 'points', replace(replace(x ->> 'chg', ',', ''), '+', '')::numeric, 'change', replace(x ->> 'perchg', '+', '')::numeric, 'asOf', trim(split_part(x ->> 'dttm', '|', 2)));
    end if;
  exception when others then sensex := old.body -> 'sensex';
  end;
  -- BSE turns cloud servers away, so then Yahoo's figure, which can run some minutes late and carries its time
  if sensex is null then
    begin
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/%5EBSESN?range=10d&interval=1d', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      x := r.content::jsonb -> 'chart' -> 'result' -> 0;
      if (to_timestamp((x -> 'meta' ->> 'regularMarketTime')::bigint) at time zone 'Asia/Kolkata') >= (now() at time zone 'Asia/Kolkata')::date + time '09:15' then
        -- the close of the last day before today: Yahoo's own "previous close" can be a day older
        select jsonb_build_object('price', p.now, 'points', round(p.now - c.v::numeric, 2), 'change', round((p.now / c.v::numeric - 1) * 100, 2),
                 'asOf', to_char(to_timestamp((x -> 'meta' ->> 'regularMarketTime')::bigint) at time zone 'Asia/Kolkata', 'HH24:MI'))
          into sensex
          from (select (x -> 'meta' ->> 'regularMarketPrice')::numeric as now) p,
               jsonb_array_elements_text(x -> 'timestamp') with ordinality d(t, i)
               join jsonb_array_elements_text(x -> 'indicators' -> 'quote' -> 0 -> 'close') with ordinality c(v, i) using (i)
         where c.v is not null and (to_timestamp(d.t::bigint) at time zone 'Asia/Kolkata')::date < (now() at time zone 'Asia/Kolkata')::date
         order by d.i desc limit 1;
      end if;
    exception when others then sensex := old.body -> 'sensex';
    end;
  end if;
  res := jsonb_build_object('message', coalesce(said, 'The exchange did not answer'), 'nifty', nifty, 'sensex', sensex);
  insert into site_now values (1, now(), res) on conflict (id) do update set at = excluded.at, body = excluded.body;
  return res;
end $$;
revoke all on function live_board() from public, anon;
grant execute on function live_board() to authenticated;
NOTIFY pgrst, 'reload schema';
