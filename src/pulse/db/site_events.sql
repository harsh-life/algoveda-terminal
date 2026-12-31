-- Results dates, dividends, splits and bonus issues still to come, and the days the market is shut, read from NSE's own
-- pages twice a day so that the phone app can warn with every computer off. Run after site_stocks.sql.
-- NSE gives this for information only: it is shown to the signed-in user and not published anywhere.
create table if not exists stock_events (symbol text not null, day date not null, kind text not null, detail text not null, primary key (symbol, day, kind, detail));
create table if not exists market_holidays (day date primary key, name text not null);
do $$ declare t text; begin
  foreach t in array array['stock_events', 'market_holidays'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using (coalesce((auth.jwt() -> ''app_metadata'' ->> ''site_viewer'')::boolean, false))', t || '_read', t);
  end loop;
end $$;

create or replace function nse_get(path text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '15000');
  r := http(('GET', 'https://www.nseindia.com/api/' || path, array[http_header('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'),
    http_header('Accept', 'application/json'), http_header('Referer', 'https://www.nseindia.com/')], null, null)::http_request);
  if r.status <> 200 then raise exception 'HTTP % from NSE', r.status; end if;
  return r.content::jsonb;
end $$;

create or replace function events_read() returns text language plpgsql security definer set search_path = public as $$
declare span text; x jsonb; meetings int := 0; actions int := 0; shut int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  span := '&from_date=' || to_char(today, 'DD-MM-YYYY') || '&to_date=' || to_char(today + 60, 'DD-MM-YYYY');
  -- each source on its own, so that one that does not answer leaves what is already known
  begin
    x := nse_get('event-calendar?index=equities' || span);
    delete from stock_events where day >= today and kind in ('results', 'meeting');
    insert into stock_events select i ->> 'symbol', to_date(i ->> 'date', 'DD-Mon-YYYY'), case when i ->> 'purpose' ~* 'result' then 'results' else 'meeting' end, left(i ->> 'purpose', 200)
      from jsonb_array_elements(x) i where i ->> 'symbol' is not null on conflict do nothing;
    get diagnostics meetings = row_count;
  exception when others then raise notice 'results dates not read: %', sqlerrm;
  end;
  begin
    x := nse_get('corporates-corporateActions?index=equities' || span);
    delete from stock_events where day >= today and kind not in ('results', 'meeting');
    insert into stock_events select i ->> 'symbol', to_date(i ->> 'exDate', 'DD-Mon-YYYY'),
        case when i ->> 'subject' ~* 'split|sub-division' then 'split' when i ->> 'subject' ~* 'bonus' then 'bonus' when i ->> 'subject' ~* 'dividend' then 'dividend' when i ->> 'subject' ~* 'rights' then 'rights' else 'other' end,
        left(i ->> 'subject', 200)
      from jsonb_array_elements(x) i where i ->> 'symbol' is not null and i ->> 'exDate' ~ '^\d\d-\w{3}-\d{4}$' on conflict do nothing;
    get diagnostics actions = row_count;
  exception when others then raise notice 'corporate actions not read: %', sqlerrm;
  end;
  begin
    x := nse_get('holiday-master?type=trading') -> 'CM';
    insert into market_holidays select to_date(i ->> 'tradingDate', 'DD-Mon-YYYY'), i ->> 'description' from jsonb_array_elements(x) i on conflict (day) do update set name = excluded.name;
    get diagnostics shut = row_count;
  exception when others then raise notice 'holidays not read: %', sqlerrm;
  end;
  delete from stock_events where day < today - 90;
  return format('%s meetings, %s ex dates, %s holidays', meetings, actions, shut);
end $$;

revoke execute on function nse_get(text), events_read() from public, anon, authenticated;
select cron.schedule('algoveda-events', '10 2,13 * * *', 'set statement_timeout = ''2min''; select events_read()');
NOTIFY pgrst, 'reload schema';
