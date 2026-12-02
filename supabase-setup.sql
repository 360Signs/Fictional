-- Run once in this Supabase project's SQL Editor.
-- This creates only Multiverse Arena objects and is safe to rerun.
begin;

create table if not exists public.arena_state (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0
);
create table if not exists public.arena_records (
  owner_id uuid not null references auth.users(id) on delete cascade,
  bucket text not null check (bucket in ('fighters', 'battles', 'tournaments')),
  id text not null check (length(id) between 1 and 100),
  data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  primary key (owner_id, bucket, id)
);
create table if not exists public.arena_requests (
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  revision bigint not null,
  primary key (owner_id, request_id)
);

alter table public.arena_records drop constraint if exists arena_records_bucket_check;
alter table public.arena_records add constraint arena_records_bucket_check check(bucket in ('fighters','battles','tournaments'));

alter table public.arena_state enable row level security;
alter table public.arena_records enable row level security;
alter table public.arena_requests enable row level security;
-- Tables are accessible only through the authenticated, owner-scoped RPCs below.
revoke all on public.arena_state, public.arena_records, public.arena_requests from anon, authenticated;

create or replace function public.arena_read(p_revision bigint default -1)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  current_owner uuid := auth.uid();
  current_revision bigint;
  result jsonb;
begin
  if current_owner is null then raise exception 'Sign in first'; end if;
  insert into public.arena_state(owner_id) values(current_owner) on conflict do nothing;
  -- The shared lock gives the entire snapshot a consistent revision.
  select revision into current_revision from public.arena_state
    where owner_id = current_owner for share;
  if current_revision = p_revision then
    return jsonb_build_object('revision', current_revision, 'unchanged', true);
  end if;
  select jsonb_build_object(
    'revision', current_revision,
    'fighters', coalesce(jsonb_agg(data order by id) filter (where bucket = 'fighters'), '[]'::jsonb),
    'battles', coalesce(jsonb_agg(data order by data->>'date', id) filter (where bucket = 'battles'), '[]'::jsonb),
    'tournaments', coalesce(jsonb_agg(data order by id) filter (where bucket = 'tournaments'), '[]'::jsonb)
  ) into result from public.arena_records where owner_id = current_owner;
  return result;
end;
$$;


-- Internal validation shared by batch saves. Only the owner-scoped RPC calls this.
create or replace function public.arena_validate_record(record_bucket text, record_data jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  team_size integer;
  winners jsonb;
  losers jsonb;
  entry jsonb;
  match jsonb;
  alive jsonb := '{}'::jsonb;
  seen_matches jsonb := '{}'::jsonb;
  member_id text;
  winner_id text;
  loser_id text;
begin
  if jsonb_typeof(record_data) is distinct from 'object'
    or jsonb_typeof(record_data->'id') is distinct from 'string'
    or length(record_data->>'id') not between 1 and 100 then
    raise exception 'Invalid record';
  end if;
  if record_bucket = 'fighters' then
    if jsonb_typeof(record_data->'name') is distinct from 'string'
      or jsonb_typeof(record_data->'verse') is distinct from 'string'
      or length(trim(record_data->>'name')) not between 1 and 120
      or length(trim(record_data->>'verse')) not between 1 and 120
      or length(coalesce(record_data->>'notes','')) > 5000
      or length(coalesce(record_data->>'image','')) > 3000
      or (coalesce(record_data->>'image','') <> '' and record_data->>'image' not like 'https://%')
    then raise exception 'Invalid combatant'; end if;
    if record_data ? 'factions' then
      if jsonb_typeof(record_data->'factions') is distinct from 'array' then raise exception 'Invalid factions'; end if;
      if jsonb_array_length(record_data->'factions') > 20 then raise exception 'Too many factions'; end if;
      for entry in select value from jsonb_array_elements(record_data->'factions') loop
        if jsonb_typeof(entry) <> 'string' or length(entry #>> '{}') > 120 then raise exception 'Invalid faction'; end if;
      end loop;
    end if;
  elsif record_bucket = 'battles' then
    team_size := case coalesce(record_data->>'mode','duel') when 'duel' then 1 when 'doubles' then 2 when 'triples' then 3 end;
    winners := coalesce(record_data->'winners',jsonb_build_array(record_data->>'winner'));
    losers := coalesce(record_data->'losers',jsonb_build_array(record_data->>'loser'));
    if team_size is null or jsonb_typeof(winners) is distinct from 'array' or jsonb_typeof(losers) is distinct from 'array'
      then raise exception 'Invalid teams'; end if;
    if jsonb_array_length(winners) <> team_size or jsonb_array_length(losers) <> team_size
      or (select count(distinct value) from jsonb_array_elements(winners || losers)) <> team_size * 2
      or exists(select 1 from jsonb_array_elements(winners || losers) where jsonb_typeof(value) <> 'string' or value = 'null'::jsonb)
      or coalesce(record_data->>'result','') not in ('close','easy')
      or jsonb_typeof(record_data->'date') is distinct from 'string'
      or jsonb_typeof(record_data->'voided') is distinct from 'boolean'
      or length(coalesce(record_data->>'notes','')) > 5000
    then raise exception 'Invalid battle'; end if;
    perform (record_data->>'date')::timestamptz;
  elsif record_bucket = 'tournaments' then
    if jsonb_typeof(record_data->'name') is distinct from 'string'
      or length(trim(record_data->>'name')) not between 1 and 120
      or jsonb_typeof(record_data->'participants') is distinct from 'array'
      or jsonb_typeof(record_data->'matches') is distinct from 'array'
      or jsonb_typeof(record_data->'pending') is distinct from 'array'
      or jsonb_typeof(record_data->'createdAt') is distinct from 'string'
    then raise exception 'Invalid tournament'; end if;
    perform (record_data->>'createdAt')::timestamptz;
    if jsonb_array_length(record_data->'participants') not between 2 and 100000 then raise exception 'Invalid entrant count'; end if;
    for entry in select value from jsonb_array_elements(record_data->'participants') loop
      perform public.arena_validate_record('fighters',entry);
      member_id := entry->>'id';
      if alive ? member_id then raise exception 'Duplicate tournament entrant'; end if;
      alive := alive || jsonb_build_object(member_id,true);
    end loop;
    for match in select value from jsonb_array_elements(record_data->'matches') loop
      perform public.arena_validate_record('battles',match);
      winner_id := coalesce(match->'winners'->>0,match->>'winner');
      loser_id := coalesce(match->'losers'->>0,match->>'loser');
      if coalesce(match->>'mode','duel') <> 'duel' or match->>'voided' <> 'false'
        or not (alive ? winner_id) or not (alive ? loser_id) or seen_matches ? (match->>'id')
      then raise exception 'Invalid knockout history'; end if;
      alive := alive - loser_id;
      seen_matches := seen_matches || jsonb_build_object(match->>'id',true);
    end loop;
    if jsonb_array_length(record_data->'pending') not in (0,2)
      or (select count(distinct value) from jsonb_array_elements(record_data->'pending')) <> jsonb_array_length(record_data->'pending')
    then raise exception 'Invalid pending matchup'; end if;
    for entry in select value from jsonb_array_elements(record_data->'pending') loop
      if jsonb_typeof(entry) <> 'string' or not (alive ? (entry #>> '{}')) then raise exception 'Eliminated entrant in pending matchup'; end if;
    end loop;
  else raise exception 'Invalid record collection';
  end if;
end;
$$;
revoke all on function public.arena_validate_record(text,jsonb) from public, anon, authenticated;

create or replace function public.arena_apply(
  p_revision bigint, p_request uuid, p_changes jsonb
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  current_owner uuid := auth.uid();
  current_revision bigint;
  previous_revision bigint;
  change jsonb;
  record_data jsonb;
  record_id text;
  record_bucket text;
  action text;
begin
  if current_owner is null then raise exception 'Sign in first'; end if;
  if p_request is null or jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'Invalid change request';
  end if;
  insert into public.arena_state(owner_id) values(current_owner) on conflict do nothing;
  select revision into current_revision from public.arena_state
    where owner_id = current_owner for update;
  select revision into previous_revision from public.arena_requests
    where owner_id = current_owner and request_id = p_request;
  if found then return previous_revision; end if;
  if p_revision is distinct from current_revision then
    raise exception 'ARENA_CONFLICT: Another device changed this archive. Refresh and try again.';
  end if;
  for change in select value from jsonb_array_elements(p_changes) loop
    record_bucket := change->>'bucket';
    action := change->>'action';
    record_data := change->'data';
    record_id := coalesce(record_data->>'id', change->>'id');
    if record_bucket is null or record_bucket not in ('fighters','battles','tournaments') then
      raise exception 'Invalid record collection';
    end if;
    if action = 'clear' then
      delete from public.arena_records where owner_id = current_owner and bucket = record_bucket;
    elsif action = 'delete' then
      delete from public.arena_records
        where owner_id = current_owner and bucket = record_bucket and id = record_id;
    elsif action in ('add','put') then
      if record_id is null or length(record_id) not between 1 and 100 then
        raise exception 'Invalid record ID';
      end if;
      perform public.arena_validate_record(record_bucket, record_data);
      if action = 'add' then
        insert into public.arena_records values(current_owner, record_bucket, record_id, record_data);
      else
        insert into public.arena_records values(current_owner, record_bucket, record_id, record_data)
          on conflict (owner_id, bucket, id) do update set data = excluded.data;
      end if;
    else
      raise exception 'Invalid change action';
    end if;
  end loop;
  -- All members of both teams must still exist in the main roster.
  if exists (
    select 1 from public.arena_records b,
      lateral jsonb_array_elements_text(
        coalesce(b.data->'winners', jsonb_build_array(b.data->>'winner')) ||
        coalesce(b.data->'losers', jsonb_build_array(b.data->>'loser'))
      ) as participant(id)
    where b.owner_id = current_owner and b.bucket = 'battles'
      and not exists (select 1 from public.arena_records f where f.owner_id = current_owner
        and f.bucket = 'fighters' and f.id = participant.id)
  ) then raise exception 'A battle references a missing combatant'; end if;
  current_revision := current_revision + 1;
  update public.arena_state set revision = current_revision where owner_id = current_owner;
  insert into public.arena_requests values(current_owner, p_request, current_revision);
  return current_revision;
end;
$$;
revoke all on function public.arena_read(bigint) from public, anon;
revoke all on function public.arena_apply(bigint, uuid, jsonb) from public, anon;
grant execute on function public.arena_read(bigint) to authenticated;
grant execute on function public.arena_apply(bigint, uuid, jsonb) to authenticated;
commit;
