-- Asking the computer to run one of its jobs from the phone. The phone writes the request here; the dashboard on the
-- computer picks it up (it must be on). Only the named jobs, none of which places an order on anyone's account.
create table if not exists pc_jobs (id bigint generated always as identity primary key, owner text not null,
  name text not null check (name in ('refresh', 'news', 'picks', 'learn', 'forecast', 'daily', 'pumps', 'paper')),
  status text not null default 'waiting' check (status in ('waiting', 'running', 'done', 'failed', 'expired')),
  note text, asked_at timestamptz not null default now(), started_at timestamptz, ended_at timestamptz);
create table if not exists pc_seen (id int primary key default 1 check (id = 1), at timestamptz not null, busy text);
alter table pc_jobs enable row level security;
alter table pc_seen enable row level security;
revoke all on pc_jobs, pc_seen from anon, authenticated;
grant select, insert, update, delete on pc_jobs, pc_seen to service_role;

create or replace function pc_ask(p_name text) returns text language plpgsql security definer set search_path = public as $$
begin
  perform paper_viewer();
  if exists (select 1 from pc_jobs where name = p_name and status in ('waiting', 'running')) then return 'Already asked for'; end if;
  if (select count(*) from pc_jobs where asked_at > now() - interval '1 hour') >= 20 then raise exception 'Too many requests. Wait a while'; end if;
  delete from pc_jobs where asked_at < now() - interval '30 days';
  insert into pc_jobs (owner, name) values (paper_owner(), p_name);
  return 'Asked';
end $$;

create or replace function pc_status() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform paper_viewer();
  return jsonb_build_object(
    'seen', (select at from pc_seen where id = 1), 'busy', (select busy from pc_seen where id = 1),
    'jobs', (select coalesce(jsonb_agg(to_jsonb(j) - 'owner' order by j.id desc), '[]') from (select * from pc_jobs order by id desc limit 8) j));
end $$;

revoke execute on function pc_ask(text), pc_status() from public, anon;
grant execute on function pc_ask(text), pc_status() to authenticated;
notify pgrst, 'reload schema';
