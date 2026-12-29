-- The 6 AM email: built and sent by the database itself, so no computer has to be on.
-- Run after site_trading.sql. `npm run digest` stores the mail key and address.
create table if not exists digest_settings (id int primary key check (id = 1), api_key text not null, send_to text not null);
alter table digest_settings add column if not exists sender text not null default 'Algoveda <onboarding@resend.dev>';
create table if not exists digest_log (day date primary key, sent_at timestamptz not null default now(), note text);
alter table digest_settings enable row level security;
alter table digest_log enable row level security;
revoke all on digest_settings, digest_log from anon, authenticated;

create or replace function digest_get(url text) returns text language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '30000');
  r := http(('GET', url, array[http_header('User-Agent', 'Mozilla/5.0 (compatible; algoveda)')], null, null)::http_request);
  if r.status <> 200 then raise exception 'HTTP % from %', r.status, split_part(url, '/', 3); end if;
  return r.content;
end $$;

create or replace function digest_safe(t text) returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

create or replace function digest_link(url text, label text) returns text language sql immutable as $$
  select case when url ~ '^https?://' then '<a href="' || digest_safe(url) || '" style="color:#1a56db;text-decoration:none">' || digest_safe(label) || '</a>' else digest_safe(label) end
$$;

create or replace function digest_section(title text, items text) returns text language sql immutable as $$
  select '<h3 style="margin:22px 0 8px;border-bottom:2px solid #111;padding-bottom:4px">' || title || '</h3>' ||
    case when coalesce(items, '') = '' then '<p style="color:#777">Nothing to report.</p>' else '<ol style="padding-left:22px;margin:0">' || items || '</ol>' end
$$;

create or replace function digest_news(categories text, n int) returns text language plpgsql security definer set search_path = public as $$
declare out text;
begin
  select string_agg('<li style="margin-bottom:6px">' || digest_link(i ->> 'url', i ->> 'title') || ' <span style="color:#888">' || digest_safe(i ->> 'source') || '</span></li>', '' order by ord) into out
  from jsonb_array_elements(digest_get('https://api.tigzig.com/v1/news?since=24&sort=best&limit=' || n || '&category=' || categories)::jsonb -> 'items') with ordinality as t(i, ord);
  return out;
end $$;

-- the exchange's latest announcements, the ones that move prices first, one per company
create or replace function digest_filings(n int) returns text language plpgsql security definer set search_path = public as $$
declare out text;
begin
  with items as (
    select x.company, x.what, x.url, to_timestamp(x.published, 'DD-Mon-YYYY HH24:MI:SS')::timestamp at time zone 'Asia/Kolkata' as at
    from xmltable('//item' passing xmlparse(document digest_get('https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml'))
      columns company text path 'title', what text path 'description', url text path 'link', published text path 'pubDate') x
  ), scored as (
    select *, case
      when what ~* 'fraud|default|insolvency|resignation of (the )?(statutory )?auditor|raid|search and seizure|forensic' then 100
      when what ~* 'bagg|awarded|order (worth|received|win)|receipt of (an )?order|letter of (award|intent)|new contract' then 90
      when what ~* 'acquisition|acquire|merger|amalgamation|demerger|open offer|delisting|buy.?back' then 80
      when what ~* 'financial result|bonus|stock split|sub-division|dividend' then 70
      when what ~* 'fund rais|preferential|qualified institutions|rights issue|warrants' then 60
      when what ~* 'pledge|encumbrance|credit rating|penalty|litigation|dispute|usfda|approval' then 50
      when what ~* 'resignation|appointment' then 15
      else 0 end as score
    from items where at > now() - interval '24 hours' and what !~* 'trading window|newspaper|duplicate|loss of (share )?certificate|analyst|investor meet|postal ballot'
  ), best as (select distinct on (company) * from scored where score > 0 order by company, score desc, at desc)
  select string_agg('<li style="margin-bottom:6px"><b>' || digest_safe(company) || '</b> ' || digest_link(url, left(split_part(regexp_replace(what, '^.*?has informed the Exchange (about|regarding) |\s*\(Sub-para[^)]*\)', '', 'gi'), '|SUBJECT', 1), 150)) || '</li>', '' order by score desc, at desc) into out
  from (select * from best order by score desc, at desc limit n) t;
  return out;
end $$;

-- bulk and block deals of the last trading day, largest first
create or replace function digest_deals(n int) returns text language plpgsql security definer set search_path = public as $$
declare out text;
begin
  with lines as (
    select kind, regexp_match(line, '^([^,]*),([^,]*),("[^"]*"|[^,]*),("[^"]*"|[^,]*),(BUY|SELL),([0-9]+),([0-9.]+)') m
    from unnest(array['bulk', 'block']) kind, regexp_split_to_table(digest_get('https://nsearchives.nseindia.com/content/equities/' || kind || '.csv'), '\r?\n') line
  ), deals as (
    select kind, m[1] as day, m[2] as symbol, trim(both '"' from m[4]) as client, sum(m[6]::numeric * m[7]::numeric * case m[5] when 'BUY' then 1 else -1 end) / 1e7 as net,
      sum(m[6]::numeric * m[7]::numeric) / 1e7 as gross, round(sum(m[6]::numeric * m[7]::numeric) / sum(m[6]::numeric), 2) as price
    from lines where m is not null group by 1, 2, 3, 4
  )
  select string_agg('<li style="margin-bottom:6px"><b>' || digest_safe(symbol) || '</b> ' || digest_safe(client) || ' <b style="color:' || case when net > 0 then '#0a7d38">bought' else '#c22">sold' end ||
    '</b> Rs ' || round(abs(net), 1) || ' cr at ' || price || ' <span style="color:#888">' || kind || ', ' || day || '</span></li>', '' order by abs(net) desc) into out
  -- trading firms that buy and sell the same share the same day keep almost nothing, and are left out
  from (select * from deals where abs(net) > 0.2 * gross order by abs(net) desc limit n) t;
  return out;
end $$;

create or replace function digest_holdings() returns text language plpgsql security definer set search_path = public as $$
declare out text := ''; s record; q paper_quotes;
begin
  for s in select symbol, sum(case side when 'buy' then qty else -qty end) as qty from paper_orders where status = 'filled' group by symbol having sum(case side when 'buy' then qty else -qty end) > 0 order by symbol loop
    begin
      q := paper_fetch(s.symbol, '1 hour');
      out := out || '<li><b>' || digest_safe(s.symbol) || '</b> ' || s.qty || case when s.qty = 1 then ' share, last ' else ' shares, last ' end || q.price ||
        case when q.prev > 0 then ' <span style="color:' || case when q.price >= q.prev then '#0a7d38' else '#c22' end || '">' || round((q.price / q.prev - 1) * 100, 1) || '%</span>' else '' end || '</li>';
    exception when others then out := out || '<li><b>' || digest_safe(s.symbol) || '</b> price not available</li>';
    end;
  end loop;
  return out;
end $$;

-- the whole mail; a source that fails leaves a note and the rest still goes
create or replace function digest_build() returns text language plpgsql security definer set search_path = public as $$
declare part record; body text := ''; items text;
begin
  for part in select * from (values
    (1, 'Your practice shares', 'select digest_holdings()'),
    (2, 'India business news', 'select digest_news(''india_business'', 12)'),
    (3, 'World and market news', 'select digest_news(''us_markets,global_fin,central_bank,commodities,world'', 8)'),
    (4, 'Company filings, last 24 hours', 'select digest_filings(20)'),
    (5, 'Largest bulk and block deals', 'select digest_deals(20)')) v(i, title, ask) order by i
  loop
    begin
      execute part.ask into items;
      body := body || digest_section(part.title, items);
    exception when others then
      body := body || digest_section(part.title, '<li style="color:#c22">Could not be read this morning: ' || digest_safe(sqlerrm) || '</li>');
    end;
  end loop;
  return '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.4;max-width:640px;color:#111">' || body ||
    '<p style="color:#888;font-size:12px;margin-top:24px">Collected automatically; not advice. <a href="https://algoveda-terminal.vercel.app">Open Algoveda</a></p></div>';
end $$;

-- once a day, one mail to each address, so that one refused address does not stop the others; refused ones are tried again
create or replace function digest_run(force boolean default false) returns text language plpgsql security definer set search_path = public, extensions as $$
declare c digest_settings; r extensions.http_response; today date := (now() at time zone 'Asia/Kolkata')::date; html text; who text; done text; report text := '';
begin
  select * into c from digest_settings where id = 1;
  if c.id is null then return 'no mail key stored'; end if;
  select coalesce(note, '') into done from digest_log where day = today;
  done := case when force then '' else coalesce(done, '') end;
  for who in select trim(a) from unnest(string_to_array(c.send_to, ',')) a where trim(a) <> '' loop
    if position(who in done) > 0 then continue; end if;
    html := coalesce(html, digest_build());
    perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '30000');
    r := http(('POST', 'https://api.resend.com/emails', array[http_header('Authorization', 'Bearer ' || c.api_key)], 'application/json',
      jsonb_build_object('from', c.sender, 'to', jsonb_build_array(who), 'subject', 'Morning brief, ' || to_char(today, 'DD Mon'), 'html', html)::text)::http_request);
    if r.status < 300 then done := done || who || ' '; report := report || who || ': sent. ';
    else report := report || who || ': refused (' || r.status || ') ' || left(r.content, 250) || ' '; end if;
  end loop;
  if done <> '' then insert into digest_log (day, note) values (today, done) on conflict (day) do update set sent_at = now(), note = excluded.note; end if;
  return coalesce(nullif(report, ''), 'already sent today');
end $$;

do $$ declare f regprocedure; begin
  for f in select oid from pg_proc where proname like 'digest\_%' and pronamespace = 'public'::regnamespace loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
-- 00:30 UTC is 6:00 in India; the two later runs only matter if the first failed
select cron.schedule('algoveda-digest', '30,40,50 0 * * *', 'select digest_run()');
NOTIFY pgrst, 'reload schema';
