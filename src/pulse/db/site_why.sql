-- "Why did it move?" in the phone app: one share's own NSE filings and headlines of the last five days, read when
-- asked for and kept for twenty minutes. Nothing here says a story caused a move. Run after site_events.sql.
create table if not exists stock_why_cache (symbol text primary key, at timestamptz not null, body jsonb not null);
alter table stock_why_cache enable row level security;
revoke all on stock_why_cache from anon, authenticated;

create or replace function stock_why(s text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare named text; spoken text[]; kept jsonb; filed jsonb := '[]'; told jsonb := '[]'; failed boolean := false; answer jsonb;
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) then raise exception 'Not signed in'; end if;
  -- only a listed share's symbol and name ever go into an address
  select regexp_replace(name, '\s+(Limited|Ltd\.?)$', '', 'i') into named from stock_list where symbol = s;
  if named is null then return '[]'; end if;
  -- a headline has to name the company itself: by its symbol, the first two words of its name, or a usual short name
  spoken := array[stocks_plain(s), stocks_plain(array_to_string((string_to_array(named, ' '))[1:2], ' '))]
    || coalesce((select array_agg(stocks_plain(a.name)) from stock_alias a where a.symbol = s), '{}');
  select body into kept from stock_why_cache where symbol = s and at > now() - interval '20 minutes';
  if kept is not null then return kept; end if;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'filing', 'at', at, 'title', title, 'url', url, 'source', 'NSE') order by at desc), '[]') into filed from (
      select (i ->> 'an_dt')::timestamp at time zone 'Asia/Kolkata' as at,
        left(coalesce(i ->> 'desc', '') || coalesce(': ' || nullif(i ->> 'attchmntText', ''), ''), 220) as title, i ->> 'attchmntFile' as url
      from jsonb_array_elements(nse_get('corporate-announcements?index=equities&symbol=' || urlencode(s))) i
      where coalesce(i ->> 'desc', '') || ' ' || coalesce(i ->> 'attchmntText', '') !~* 'trading window|newspaper|share certificate'
      order by 1 desc limit 6) t
    where at > now() - interval '5 days';
  exception when others then failed := true;
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'news', 'at', at, 'title', regexp_replace(title, ' - [^-]+$', ''), 'url', url, 'source', source) order by at desc), '[]') into told from (
      select x.title, x.url, x.source, x.published::timestamptz as at
      from xmltable('//item' passing xmlparse(document digest_get('https://news.google.com/rss/search?hl=en-IN&gl=IN&ceid=IN:en&q=' || urlencode('"' || named || '" when:5d')))
        columns title text path 'title', url text path 'link', published text path 'pubDate', source text path 'source') x
      -- a price page is not a story
      where exists (select 1 from unnest(spoken) w where position(w in stocks_plain(regexp_replace(x.title, ' - [^-]+$', ''))) > 0)
        and x.title !~* 'share price (today|live|highlights)|share price,|stock price (today|live)|share price - '
      order by 4 desc limit 6) t;
  exception when others then failed := true;
  end;
  answer := filed || told;
  -- a source that did not answer is asked again next time
  if not failed then
    insert into stock_why_cache values (s, now(), answer) on conflict (symbol) do update set at = now(), body = excluded.body;
  end if;
  return answer;
end $$;

revoke execute on function stock_why(text) from public, anon;
grant execute on function stock_why(text) to authenticated;
NOTIFY pgrst, 'reload schema';
