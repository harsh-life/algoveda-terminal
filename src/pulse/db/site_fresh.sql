-- What the phone app asks for so that news, filings and charts are as fresh as their sources. Run after
-- site_live.sql, site_stocks.sql and site_trading.sql.

-- headlines and filings are read again if the last read is over two minutes old, however many phones ask
create or replace function live_fresh() returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform paper_viewer();
  if coalesce((select at < now() - interval '2 minutes' from live_news where id = 1), true) and pg_try_advisory_xact_lock(hashtext('live_fresh')) then
    begin
      perform live_read();
      perform stocks_news();
    exception when others then raise notice 'not refreshed: %', sqlerrm;
    end;
  end if;
  return live_feed();
end $$;

-- one share through the latest trading day, a price every two minutes: [[unix seconds, price], ...]
create or replace function paper_intraday(s text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; res jsonb;
begin
  perform paper_viewer();
  if not paper_ok(upper(s)) then raise exception 'Unknown stock'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '5000');
  r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(upper(s)) || '?interval=2m&range=1d', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
  if r.status <> 200 then return '[]'; end if;
  res := r.content::jsonb -> 'chart' -> 'result' -> 0;
  return coalesce((select jsonb_agg(jsonb_build_array(t.v::bigint, round(c.v::numeric, 2)) order by t.i)
    from jsonb_array_elements_text(res -> 'timestamp') with ordinality t(v, i)
    join jsonb_array_elements_text(res -> 'indicators' -> 'quote' -> 0 -> 'close') with ordinality c(v, i) using (i) where c.v is not null), '[]');
end $$;

revoke execute on function live_fresh(), paper_intraday(text) from public, anon, authenticated;
grant execute on function live_fresh(), paper_intraday(text) to authenticated;
NOTIFY pgrst, 'reload schema';
