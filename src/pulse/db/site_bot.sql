-- The automatic day trader. It runs in the database every minute of the trading day, so it works with every
-- computer off. It has its own pretend money, never touches anyone's practice account, and no order reaches a broker.
-- Run after site_trading.sql and site_events.sql.
--
-- Four rules, the only ones of 348 tried on 59 days of 5-minute prices (7 Oct to 31 Dec 2026) that did not lose on
-- both the first 35 days and the rest, after 0.2% costs. None of them by a margin that can be told from luck
-- (t between -0.4 and 0.3), so this is a test of the rules, not a way to earn.
--   fall    opened 2-4% below yesterday's close: buy at 9:20, stop 0.6 of a day's usual range
--   volume  one of the 20 shares with at least twice its usual early volume, up in the first 15 minutes: buy when it
--           passes that high, stop 0.6 of the range
--   news    had an exchange filing since the last close, twice its usual volume, down in the first 30 minutes: sell
--           short when it breaks that low, stop 0.35 of the range, following 1% behind
--   weak    at 11:00, the 10 furthest below their average price of the day: sell short, stop 0.35 of the range
-- All are closed by 15:15. A rule whose last 40 trades averaged worse than -0.3% gets one trade a day until it recovers.
create table if not exists bot_state (id int primary key check (id = 1), active boolean not null default true,
  start numeric not null default 100000, per_trade numeric not null default 5000, day_loss numeric not null default 1000,
  last_run timestamptz, note text, filings_day date);
insert into bot_state (id) values (1) on conflict do nothing;
create table if not exists bot_stocks (symbol text primary key, day date not null, atr numeric, prev numeric, v15 numeric, v30 numeric);
create table if not exists bot_day (day date not null, symbol text not null, open numeric, hi15 numeric, lo15 numeric, c15 numeric, rv15 numeric,
  hi30 numeric, lo30 numeric, c30 numeric, rv30 numeric, vw numeric, filed text, price numeric, priced_at timestamptz, primary key (day, symbol));
create table if not exists bot_trades (id bigint generated always as identity primary key, day date not null, symbol text not null, rule text not null,
  side int not null check (side in (1, -1)), qty int not null, entry numeric not null, entry_at timestamptz not null default now(),
  stop numeric not null, trail numeric, best numeric, last numeric, exit numeric, exit_at timestamptz, why text, pnl numeric,
  unique (day, symbol, rule));
alter table bot_state enable row level security;
alter table bot_stocks enable row level security;
alter table bot_day enable row level security;
alter table bot_trades enable row level security;
revoke all on bot_state, bot_stocks, bot_day, bot_trades from anon, authenticated;

create or replace function bot_chart(s text, span text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
  r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(s) || '?' || span, array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
  if r.status <> 200 then return null; end if;
  return r.content::jsonb -> 'chart' -> 'result' -> 0;
exception when others then return null;
end $$;

-- the finished bars of a chart answer, in India time
create or replace function bot_bars(c jsonb) returns table (at timestamp, o numeric, h numeric, l numeric, c numeric, v numeric) language sql immutable as $$
  with q as (select $1 -> 'indicators' -> 'quote' -> 0 as q)
  select to_timestamp(t.v::bigint) at time zone 'Asia/Kolkata', (q.q -> 'open' ->> (t.i - 1)::int)::numeric, (q.q -> 'high' ->> (t.i - 1)::int)::numeric,
    (q.q -> 'low' ->> (t.i - 1)::int)::numeric, (q.q -> 'close' ->> (t.i - 1)::int)::numeric, coalesce((q.q -> 'volume' ->> (t.i - 1)::int)::numeric, 0)
  from q, jsonb_array_elements_text($1 -> 'timestamp') with ordinality t(v, i)
  where q.q -> 'close' ->> (t.i - 1)::int is not null and q.q -> 'open' ->> (t.i - 1)::int is not null
$$;

-- before the open: each busy share's usual daily range and usual early volume, from a month of 15-minute bars
create or replace function bot_prep(many int default 40) returns int language plpgsql security definer set search_path = public as $$
declare s record; done int := 0; today date := (now() at time zone 'Asia/Kolkata')::date; x record;
begin
  for s in select l.symbol from (select symbol from stock_list where series = 'EQ' and turnover_cr >= 5 and name <> symbol order by turnover_cr desc limit 400) l
    left join bot_stocks b using (symbol) where b.day is distinct from today limit many loop
    with bars as (select b.at::date as d, b.* from bot_bars(bot_chart(s.symbol, 'range=1mo&interval=15m')) b where b.at::date < today),
    days as (select d, max(h) as h, min(l) as l, (array_agg(c order by at desc))[1] as c,
      sum(v) filter (where at::time < '09:30') as v15, sum(v) filter (where at::time < '09:45') as v30 from bars group by d),
    ranged as (select d, c, v15, v30, greatest(h - l, abs(h - lag(c) over w), abs(l - lag(c) over w)) / nullif(c, 0) * 100 as tr from days window w as (order by d)),
    last14 as (select * from ranged order by d desc limit 14)
    select avg(tr) as atr, (array_agg(c order by d desc))[1] as prev, avg(v15) as v15, avg(v30) as v30, count(*) as n into x from last14;
    -- a share Yahoo did not answer for is kept without figures and not asked again today
    insert into bot_stocks values (s.symbol, today, case when x.n >= 5 then x.atr end, x.prev, x.v15, x.v30)
    on conflict (symbol) do update set day = excluded.day, atr = excluded.atr, prev = excluded.prev, v15 = excluded.v15, v30 = excluded.v30;
    done := done + 1;
  end loop;
  return done;
end $$;

-- filings made public since the last close, once a morning
create or replace function bot_filings() returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; since date; x jsonb; n int;
begin
  since := today - case extract(isodow from today) when 1 then 3 else 1 end;
  x := nse_get('corporate-announcements?index=equities&from_date=' || to_char(since, 'DD-MM-YYYY') || '&to_date=' || to_char(today, 'DD-MM-YYYY'));
  insert into bot_day (day, symbol, filed)
  select today, i ->> 'symbol', string_agg(distinct left(i ->> 'desc', 60), '; ') from jsonb_array_elements(x) i
  where (i ->> 'an_dt')::timestamp > since + time '15:30' and (i ->> 'an_dt')::timestamp < today + time '09:15'
    and (coalesce(i ->> 'desc', '') ~* 'financial result|outcome of board|acquisition|amalgamation|merger|scheme of arrangement|buy ?back|bonus|split|credit rating|press release'
      or coalesce(i ->> 'desc', '') || ' ' || coalesce(i ->> 'attchmntText', '') ~* 'bagging|receiving of orders|letter of award|letter of intent|order worth|order valued|new order|usfda|regulatory approval|product launch|commissioning')
    and i ->> 'symbol' is not null
  group by i ->> 'symbol'
  on conflict (day, symbol) do update set filed = excluded.filed;
  get diagnostics n = row_count;
  update bot_state set filings_day = today where id = 1;
  return n;
end $$;

-- today's bars of one share, boiled down to what the rules look at
create or replace function bot_scan(s text) returns void language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; clock time := (now() at time zone 'Asia/Kolkata')::time; x record; p bot_stocks;
begin
  select * into p from bot_stocks where symbol = s;
  with bars as (select * from bot_bars(bot_chart(s, 'range=1d&interval=5m')) b where b.at::date = today)
  select (array_agg(o order by at))[1] as o,
    max(h) filter (where at::time < '09:30') as hi15, min(l) filter (where at::time < '09:30') as lo15, (array_agg(c order by at desc) filter (where at::time < '09:30'))[1] as c15, sum(v) filter (where at::time < '09:30') as v15,
    max(h) filter (where at::time < '09:45') as hi30, min(l) filter (where at::time < '09:45') as lo30, (array_agg(c order by at desc) filter (where at::time < '09:45'))[1] as c30, sum(v) filter (where at::time < '09:45') as v30,
    (array_agg(c order by at desc))[1] / nullif(sum((h + l + c) / 3 * v) / nullif(sum(v), 0), 0) * 100 - 100 as vw
  into x from bars;
  insert into bot_day (day, symbol, open) values (today, s, x.o) on conflict (day, symbol) do update set open = excluded.open;
  -- a share with no bars is marked with -1 so that it is not asked for again
  update bot_day set
    hi15 = case when clock >= '09:30' then x.hi15 else hi15 end, lo15 = case when clock >= '09:30' then x.lo15 else lo15 end, c15 = case when clock >= '09:30' then x.c15 else c15 end,
    rv15 = case when clock >= '09:30' then coalesce(x.v15 / nullif(p.v15, 0), -1) else rv15 end,
    hi30 = case when clock >= '09:45' then x.hi30 else hi30 end, lo30 = case when clock >= '09:45' then x.lo30 else lo30 end, c30 = case when clock >= '09:45' then x.c30 else c30 end,
    rv30 = case when clock >= '09:45' then coalesce(x.v30 / nullif(p.v30, 0), -1) else rv30 end,
    vw = case when clock >= '11:00' then coalesce(x.vw, 0) else vw end
  where day = today and symbol = s;
end $$;

-- the latest price of many shares, twenty to a request; a price more than ten minutes old is not stored
create or replace function bot_prices(shares text[]) returns void language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; batch text; i int; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
  for i in 0 .. (coalesce(array_length(shares, 1), 0) - 1) / 20 loop
    begin
      select string_agg(replace(s, '&', '%26') || '.NS', ',') into batch from unnest(shares[i * 20 + 1 : i * 20 + 20]) s;
      continue when batch is null;
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' || batch || '&range=1d&interval=5m', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      insert into bot_day (day, symbol, price, priced_at)
      select today, left(key, -3), (value ->> 'fulldayPrice')::numeric, now() from jsonb_each(r.content::jsonb)
      where value ->> 'fulldayPrice' is not null and to_timestamp((value -> 'timestamp' ->> -1)::bigint) > now() - interval '10 minutes'
      on conflict (day, symbol) do update set price = excluded.price, priced_at = now();
    exception when others then null;
    end;
  end loop;
end $$;

create or replace function bot_close(tid bigint, px numeric, reason text) returns void language sql security definer set search_path = public as $$
  update bot_trades set exit = round(px * (1 - side * 0.0005), 2), exit_at = now(), why = reason, last = px,
    pnl = round(qty * side * (px * (1 - side * 0.0005) - entry) - qty * entry * 0.00106, 2)
  where id = tid and exit is null
$$;

create or replace function bot_benched(r text) returns boolean language sql stable security definer set search_path = public as $$
  select count(*) = 40 and avg(pnl / (qty * entry)) < -0.003 from (select pnl, qty, entry from bot_trades where rule = r and exit is not null order by id desc limit 40) x
$$;

-- one trade, if the limits allow it: 20 open at once, 10 a day for a rule, nothing more after the day's loss limit
create or replace function bot_open(s text, r text, dir int, px numeric, stop_pct numeric, trail numeric default null) returns boolean language plpgsql security definer set search_path = public as $$
declare st bot_state; today date := (now() at time zone 'Asia/Kolkata')::date; fill numeric; n int;
begin
  select * into st from bot_state where id = 1;
  if not st.active or px is null or px <= 0 or stop_pct is null then return false; end if;
  if (select count(*) from bot_trades where exit is null) >= 20 then return false; end if;
  if (select coalesce(sum(coalesce(pnl, qty * side * (last - entry))), 0) from bot_trades where day = today) <= -st.day_loss then return false; end if;
  if (select count(*) from bot_trades where day = today and rule = r) >= (case when bot_benched(r) then 1 else 10 end) then return false; end if;
  -- one position in a share at a time
  if exists (select 1 from bot_trades where day = today and symbol = s and (exit is null or rule = r)) then return false; end if;
  fill := round(px * (1 + dir * 0.0005), 2);
  n := floor(st.per_trade / fill);
  if n < 1 then return false; end if;
  insert into bot_trades (day, symbol, rule, side, qty, entry, stop, trail, best, last)
  values (today, s, r, dir, n, fill, round(fill * (1 - dir * stop_pct / 100), 2), trail, px, px);
  return true;
end $$;

create or replace function bot_run() returns void language plpgsql security definer set search_path = public as $$
declare
  now_ist timestamp := now() at time zone 'Asia/Kolkata'; today date := now_ist::date; clock time := now_ist::time;
  st bot_state; t record; s record; wanted text[]; said text := ''; fresh constant interval := '3 minutes';
begin
  if not pg_try_advisory_xact_lock(hashtext('bot_run')) then return; end if;
  select * into st from bot_state where id = 1;
  if extract(isodow from today) > 5 or clock < '08:30' or clock > '15:59' then return; end if;
  update bot_state set last_run = now() where id = 1;

  if clock < '09:15' then
    said := format('Preparing: %s shares read this minute.', bot_prep(45));
    if st.filings_day is distinct from today and clock >= '09:00' then
      begin perform bot_filings(); exception when others then said := said || ' Filings did not answer.'; end;
    end if;
    update bot_state set note = said where id = 1;
    return;
  end if;

  -- what is open comes first: stops, the trail, and the close of the day
  select array_agg(distinct symbol) into wanted from bot_trades where exit is null;
  perform bot_prices(wanted);
  for t in select b.*, d.price, d.priced_at from bot_trades b left join bot_day d on d.day = today and d.symbol = b.symbol where b.exit is null loop
    if t.day < today then perform bot_close(t.id, coalesce(t.price, t.last), 'Closed late: no price at the close');
    elsif t.price is null or t.priced_at < now() - fresh then
      if clock >= '15:35' then perform bot_close(t.id, t.last, 'Closed at the last price seen'); end if;
    elsif (t.side = 1 and t.price <= t.stop) or (t.side = -1 and t.price >= t.stop) then perform bot_close(t.id, t.price, 'Stop reached');
    elsif clock >= (case t.rule when 'weak' then time '15:15' else time '15:10' end) then perform bot_close(t.id, t.price, 'End of day');
    else
      update bot_trades set last = t.price,
        best = case when side = 1 then greatest(best, t.price) else least(best, t.price) end,
        stop = case when trail is null then stop when side = 1 then greatest(stop, round(greatest(best, t.price) * (1 - trail / 100), 2)) else least(stop, round(least(best, t.price) * (1 + trail / 100), 2)) end
      where id = t.id;
    end if;
  end loop;
  if clock >= '15:10' or not st.active then
    update bot_state set note = case when st.active then 'Closing the day.' else 'Switched off. Open trades are still watched.' end where id = 1;
    return;
  end if;

  -- preparing late, when it could not be done before the open
  if (select count(*) from bot_stocks where day = today) < 300 and clock < '13:00' then
    said := format('Preparing: %s more shares read. ', bot_prep(45));
    update bot_state set note = said where id = 1;
    return;
  end if;
  if st.filings_day is distinct from today then
    begin perform bot_filings(); exception when others then said := 'Filings did not answer. '; end;
  end if;

  -- fall: opened 2-4% below yesterday's close
  if clock >= '09:20' and clock < '09:30' then
    select array_agg(symbol) into wanted from bot_stocks where day = today and atr is not null;
    perform bot_prices(wanted);
    for s in select p.symbol from bot_stocks p join bot_day d on d.day = today and d.symbol = p.symbol
      where p.day = today and d.open is null and d.price / nullif(p.prev, 0) between 0.945 and 0.988 limit 60 loop perform bot_scan(s.symbol); end loop;
    for s in select p.symbol, p.atr, d.price from bot_stocks p join bot_day d on d.day = today and d.symbol = p.symbol
      where p.day = today and p.atr is not null and d.priced_at > now() - fresh and d.open / nullif(p.prev, 0) between 0.96 and 0.98 limit 15 loop
      perform bot_open(s.symbol, 'fall', 1, s.price, s.atr * 0.6);
    end loop;
    update bot_state set note = said || 'Looking at shares that opened sharply lower.' where id = 1;
    return;
  end if;
  if clock < '09:31' then
    update bot_state set note = said || 'Waiting for the first 15 minutes to finish.' where id = 1;
    return;
  end if;

  -- read today's bars, a part of the list each minute
  for s in select p.symbol from bot_stocks p left join bot_day d on d.day = today and d.symbol = p.symbol
    where p.day = today and p.atr is not null and (d.rv15 is null
      or (clock >= '09:46' and d.rv30 is null and d.filed is not null)
      or (clock >= '11:00' and clock < '11:12' and d.vw is null))
    limit 110 loop
    perform bot_scan(s.symbol);
    exit when clock_timestamp() > now() + interval '35 seconds';
  end loop;

  -- volume and news: breakouts of the early range, until 14:00
  if clock < '14:00' then
    select array_agg(symbol) into wanted from (
      (select symbol from bot_day where day = today and rv15 >= 2 order by rv15 desc limit 20)
      union (select symbol from bot_day where day = today and filed is not null and rv30 >= 2 order by rv30 desc limit 20)) w;
    perform bot_prices(wanted);
    for s in select d.symbol, d.price, d.priced_at, d.hi15, d.c15, d.open, p.atr from (select * from bot_day where day = today and rv15 >= 2 order by rv15 desc limit 20) d
      join bot_stocks p on p.symbol = d.symbol loop
      -- not chased: more than half a percent past the level is too late
      if s.c15 > s.open and s.priced_at > now() - fresh and s.price >= s.hi15 and s.price <= s.hi15 * 1.005 then perform bot_open(s.symbol, 'volume', 1, s.price, s.atr * 0.6); end if;
    end loop;
    for s in select d.symbol, d.price, d.priced_at, d.lo30, d.c30, d.open, p.atr from (select * from bot_day where day = today and filed is not null and rv30 >= 2 order by rv30 desc limit 20) d
      join bot_stocks p on p.symbol = d.symbol loop
      if s.c30 < s.open and s.priced_at > now() - fresh and s.price <= s.lo30 and s.price >= s.lo30 * 0.995 then perform bot_open(s.symbol, 'news', -1, s.price, s.atr * 0.35, 1.0); end if;
    end loop;
  end if;

  -- weak: at 11:00, furthest below the day's average price
  if clock >= '11:05' and clock < '11:20' and (select count(*) from bot_day where day = today and vw is not null) >= 250
     and not exists (select 1 from bot_trades where day = today and rule = 'weak') then
    select array_agg(symbol) into wanted from (select symbol from bot_day where day = today and vw < 0 order by vw limit 10) w;
    perform bot_prices(wanted);
    for s in select d.symbol, d.price, d.priced_at, p.atr from (select * from bot_day where day = today and vw < 0 order by vw limit 10) d join bot_stocks p on p.symbol = d.symbol loop
      if s.priced_at > now() - fresh then perform bot_open(s.symbol, 'weak', -1, s.price, s.atr * 0.35); end if;
    end loop;
  end if;

  update bot_state set note = said || format('Watching %s shares, %s with twice their usual volume, %s with a filing.',
    (select count(*) from bot_day where day = today and rv15 is not null), (select count(*) from bot_day where day = today and rv15 >= 2),
    (select count(*) from bot_day where day = today and filed is not null)) where id = 1;
end $$;

-- what the app and the dashboard show
create or replace function bot_report() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st bot_state; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into st from bot_state where id = 1;
  return jsonb_build_object('active', st.active, 'start', st.start, 'perTrade', st.per_trade, 'dayLoss', st.day_loss, 'lastRun', st.last_run, 'note', st.note,
    'balance', st.start + coalesce((select sum(pnl) from bot_trades), 0),
    'today', coalesce((select sum(coalesce(pnl, qty * side * (last - entry) - qty * entry * 0.00106)) from bot_trades where day = today), 0),
    'trades', coalesce((select jsonb_agg(to_jsonb(x) order by x.open desc, x.at desc) from (select symbol, rule, side, qty, entry, stop, last, exit, why, exit is null as open,
        coalesce(pnl, round(qty * side * (last - entry) - qty * entry * 0.00106, 2)) as pnl, coalesce(exit_at, entry_at) as at, entry_at
      from bot_trades where day = today or exit is null) x), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(x) order by x.rule) from (select rule, count(*) as n, count(*) filter (where pnl > 0) as won, sum(pnl) as pnl, bot_benched(rule) as benched
      from bot_trades where exit is not null group by rule) x), '[]'),
    'days', coalesce((select jsonb_agg(to_jsonb(x) order by x.day desc) from (select day, count(*) as n, sum(pnl) as pnl from bot_trades where exit is not null group by day order by day desc limit 20) x), '[]'));
end $$;
create or replace function bot_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform paper_viewer(); return bot_report(); end $$;
create or replace function bot_switch(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin perform paper_viewer(); update bot_state set active = coalesce(p_on, active) where id = 1; end $$;

do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname like 'bot\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function bot_status(), bot_switch(boolean) to authenticated;
grant execute on function bot_report() to service_role;

-- every minute from 8:30 to 15:59 India time (3:00 to 10:29 UTC)
select cron.schedule('algoveda-bot', '* 3-10 * * 1-5', 'set statement_timeout = ''58s''; select public.bot_run()');
NOTIFY pgrst, 'reload schema';
