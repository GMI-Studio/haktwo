-- Haktwo Production Supabase Schema & Row-Level Security (RLS)
-- Enforces:
--   1. Signed-in visibility for profiles, teams, statuses, and matching
--   2. High school isolation across profiles, going, past_hackathons, teams,
--      team_members, requests, and contacts — stage is required and locked once set
--   3. Contacts stored in a dedicated table readable ONLY by people who share
--      a team RIGHT NOW (access ends immediately when someone leaves)
--   4. Atomic accept_team_request() RPC checks recipient, blocks, stage rule,
--      and team max_size; no direct inserts into team_members except a creator
--      adding themselves to their own new team
--   5. Setting going.status = 'not_going' automatically leaves teams for that
--      event and reopens the spot; verified_by_organizer cannot be self-written
--   6. Self-service account deletion RPC (delete_my_account)

create extension if not exists pgcrypto;

-- Remove obsolete non-spec tables if present from earlier drafts
drop table if exists public.application_submissions cascade;
drop table if exists public.hosted_applications cascade;
drop table if exists public.friends cascade;

-- 1. Public-safe hacker profiles (never stores résumé, essays, or private email)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  school text not null default '',
  program text not null default '',
  year_of_education text not null default '',
  city text not null default '',
  country text not null default '',
  stage text not null default '' check (stage in ('', 'school', 'university', 'other')),
  level text not null default '' check (level in ('', 'beginner', 'intermediate', 'advanced')),
  interests text not null default '',
  roles text[] not null default '{}',
  skills text[] not null default '{}',
  goal text not null default '' check (goal in ('', 'win', 'learn', 'fun')),
  hackathon_years text not null default '' check (hackathon_years in ('', 'first', '<1', '1-2', '3+')),
  hackathons_attended integer not null default 0 check (hackathons_attended >= 0 and hackathons_attended <= 99),
  wins_count integer not null default 0 check (wins_count >= 0 and wins_count <= 99),
  won_hackathons text[] not null default '{}',
  achievements text[] not null default '{}',
  projects jsonb not null default '[]'::jsonb,
  github text not null default '',
  github_handle text not null default '',
  github_languages jsonb not null default '[]'::jsonb,
  github_repos jsonb not null default '[]'::jsonb,
  github_stats jsonb,
  devpost text not null default '',
  devpost_handle text not null default '',
  linkedin text not null default '',
  open_to_any_event boolean not null default false,
  available_from date,
  available_until date,
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Private teammate contacts (strictly isolated table)
create table if not exists public.contacts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  contact_type text not null default 'discord' check (contact_type in ('discord', 'instagram', 'email')),
  contact_value text not null default '',
  updated_at timestamptz not null default now()
);

-- 3. Past hackathons (normalized table per spec)
create table if not exists public.past_hackathons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_name text not null,
  project_title text not null default '',
  what_built text not null default '',
  role_played text not null default '',
  prize text not null default '',
  project_url text not null default '',
  created_at timestamptz not null default now()
);

-- 4. Event attendance statuses (Interested / Applied / Accepted / Not going)
create table if not exists public.going (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id text not null,
  status text not null check (status in ('interested', 'applied', 'accepted', 'not_going')),
  looking boolean not null default true,
  verified_by_organizer boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- 5. Teams & active members
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  event_id text not null,
  max_size integer not null default 4 check (max_size >= 2 and max_size <= 8),
  goal text not null default '' check (goal in ('', 'win', 'learn', 'fun')),
  pitch text not null default '',
  needed_roles text[] not null default '{}',
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  roles text[] not null default '{}',
  status text not null default 'applied' check (status in ('interested', 'applied', 'accepted')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- 6. Team-up requests (new rows must be pending; accept goes via accept_team_request RPC)
create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  event_id text not null,
  team_id uuid references public.teams(id) on delete set null,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  check (from_id <> to_id)
);

-- Ensure updated status check constraint if table already existed
do $$
begin
  alter table public.requests drop constraint if exists requests_status_check;
  alter table public.requests
    add constraint requests_status_check
    check (status in ('pending', 'accepted', 'declined', 'cancelled'));
  alter table public.requests drop constraint if exists requests_from_to_diff;
  alter table public.requests
    add constraint requests_from_to_diff
    check (from_id <> to_id);
exception when others then
  null;
end $$;

-- 7. Alerts, blocks & moderation reports
create table if not exists public.alerts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  details text not null default '',
  created_at timestamptz not null default now(),
  check (reporter_id <> target_id)
);

-- ==========================================================================
-- SECURITY DEFINER HELPERS (avoid RLS recursion & enforce core invariants)
-- ==========================================================================

create or replace function public.viewer_stage()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select stage from public.profiles where id = auth.uid()), '');
$$;

-- Both users must have a non-empty stage. High school matches ONLY high school.
create or replace function public.stages_compatible(a uuid, b uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sa text;
  sb text;
begin
  if a is null or b is null then
    return false;
  end if;
  if a = b then
    return true;
  end if;
  select coalesce(stage, '') into sa from public.profiles where id = a;
  select coalesce(stage, '') into sb from public.profiles where id = b;
  if sa is null or sa = '' or sb is null or sb = '' then
    return false;
  end if;
  if sa = 'school' or sb = 'school' then
    return sa = 'school' and sb = 'school';
  end if;
  return true;
end;
$$;

create or replace function public.is_blocked_pair(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b)
       or (blocker_id = b and blocked_id = a)
  );
$$;

-- Contacts are visible ONLY to people who share a team RIGHT NOW (ends when leaving)
create or replace function public.share_active_team(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select a = b
    or exists (
      select 1
      from public.team_members tm1
      join public.team_members tm2 on tm1.team_id = tm2.team_id
      where tm1.user_id = a and tm2.user_id = b
    );
$$;

-- Keep legacy name pointing to strict active-team check if referenced anywhere
create or replace function public.are_accepted_teammates(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.share_active_team(a, b);
$$;

-- Team visibility enforces stage compatibility & block rules for creator and all members
create or replace function public.team_visible_to(p_team_id uuid, p_viewer uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teams t
    where t.id = p_team_id
      and (
        t.created_by = p_viewer
        or exists (
          select 1 from public.team_members tm
          where tm.team_id = t.id and tm.user_id = p_viewer
        )
        or (
          not public.is_blocked_pair(p_viewer, t.created_by)
          and public.stages_compatible(p_viewer, t.created_by)
          and not exists (
            select 1 from public.team_members tm
            where tm.team_id = t.id
              and (
                public.is_blocked_pair(p_viewer, tm.user_id)
                or not public.stages_compatible(p_viewer, tm.user_id)
              )
          )
        )
      )
  );
$$;

-- ==========================================================================
-- TRIGGERS (starter profile, immutable stage, organizer-only verify, not_going)
-- ==========================================================================

-- Automatically create a starter public.profiles row whenever a user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, name, github_handle, confirmed)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      new.raw_user_meta_data ->> 'user_name',
      ''
    ),
    coalesce(new.raw_user_meta_data ->> 'user_name', ''),
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Lock student stage once set so users cannot switch into or out of high school
create or replace function public.prevent_stage_change()
returns trigger
language plpgsql
as $$
begin
  if old.stage <> '' and new.stage is distinct from old.stage and auth.uid() is not null then
    raise exception 'Student stage cannot be changed once set' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_lock_stage on public.profiles;
create trigger trg_profiles_lock_stage
  before update on public.profiles
  for each row execute procedure public.prevent_stage_change();

-- Prevent users from self-marking verified_by_organizer = true
create or replace function public.protect_going_verified()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' and new.verified_by_organizer is true then
      raise exception 'Only organizers can verify attendance' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.verified_by_organizer is distinct from old.verified_by_organizer then
      raise exception 'Only organizers can verify attendance' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_going_protect_verified on public.going;
create trigger trg_going_protect_verified
  before insert or update on public.going
  for each row execute procedure public.protect_going_verified();

-- When a user marks "not_going", leave every team for that event and reopen spots;
-- when they update status to interested/applied/accepted, sync their member badge.
create or replace function public.handle_going_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'not_going' then
    delete from public.team_members tm
    using public.teams t
    where tm.team_id = t.id
      and tm.user_id = new.user_id
      and t.event_id = new.event_id;
  elsif new.status in ('interested', 'applied', 'accepted') then
    update public.team_members tm
    set status = new.status
    from public.teams t
    where tm.team_id = t.id
      and tm.user_id = new.user_id
      and t.event_id = new.event_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_going_status_sync on public.going;
create trigger trg_going_status_sync
  after insert or update of status on public.going
  for each row execute procedure public.handle_going_status_change();

-- Clean up empty teams once the last member leaves
create or replace function public.cleanup_empty_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.teams t
  where t.id = old.team_id
    and not exists (
      select 1 from public.team_members tm where tm.team_id = old.team_id
    );
  return old;
end;
$$;

drop trigger if exists trg_team_members_cleanup on public.team_members;
create trigger trg_team_members_cleanup
  after delete on public.team_members
  for each row execute procedure public.cleanup_empty_team();

-- Keep request participants/event/team immutable on direct client updates
create or replace function public.protect_request_fields()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('haktwo.accepting_request', true), '') <> '1' then
    if new.from_id is distinct from old.from_id
       or new.to_id is distinct from old.to_id
       or new.event_id is distinct from old.event_id
       or new.team_id is distinct from old.team_id then
      raise exception 'Request participants and event cannot be modified' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_requests_protect_fields on public.requests;
create trigger trg_requests_protect_fields
  before update on public.requests
  for each row execute procedure public.protect_request_fields();

-- Cancel pending requests automatically when someone blocks another user
create or replace function public.cleanup_on_block()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.requests
  set status = 'cancelled'
  where status = 'pending'
    and (
      (from_id = new.blocker_id and to_id = new.blocked_id)
      or (from_id = new.blocked_id and to_id = new.blocker_id)
    );
  return new;
end;
$$;

drop trigger if exists trg_blocks_cleanup_requests on public.blocks;
create trigger trg_blocks_cleanup_requests
  after insert on public.blocks
  for each row execute procedure public.cleanup_on_block();

-- ==========================================================================
-- ATOMIC RPC FUNCTIONS
-- ==========================================================================

-- Single atomic acceptance function: checks caller is recipient, request is pending,
-- neither user blocked the other, both have compatible non-empty stages, and team
-- has room; creates a team if needed and adds members.
create or replace function public.accept_team_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_team public.teams%rowtype;
  v_team_id uuid;
  v_count integer;
  v_from_name text;
  v_to_name text;
  v_from_roles text[];
  v_to_roles text[];
  v_from_goal text;
  v_to_goal text;
  v_from_status text;
  v_to_status text;
  v_from_on_team boolean;
  v_to_on_team boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_req
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  if v_req.to_id <> v_uid then
    raise exception 'Only the recipient can accept a team request' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'Request is no longer pending' using errcode = '22023';
  end if;

  if public.is_blocked_pair(v_req.from_id, v_req.to_id) then
    raise exception 'Cannot accept request from a blocked user' using errcode = '42501';
  end if;

  if not public.stages_compatible(v_req.from_id, v_req.to_id) then
    raise exception 'Both teammates must have compatible student stages' using errcode = '42501';
  end if;

  select coalesce(nullif(split_part(trim(name), ' ', 1), ''), 'Hacker'),
         coalesce(roles, '{}'),
         coalesce(goal, '')
    into v_from_name, v_from_roles, v_from_goal
  from public.profiles where id = v_req.from_id;

  select coalesce(nullif(split_part(trim(name), ' ', 1), ''), 'Hacker'),
         coalesce(roles, '{}'),
         coalesce(goal, '')
    into v_to_name, v_to_roles, v_to_goal
  from public.profiles where id = v_req.to_id;

  select case when status in ('interested', 'applied', 'accepted') then status else 'applied' end
    into v_from_status
  from public.going where user_id = v_req.from_id and event_id = v_req.event_id;
  v_from_status := coalesce(v_from_status, 'applied');

  select case when status in ('interested', 'applied', 'accepted') then status else 'applied' end
    into v_to_status
  from public.going where user_id = v_req.to_id and event_id = v_req.event_id;
  v_to_status := coalesce(v_to_status, 'applied');

  if v_req.team_id is not null then
    select * into v_team
    from public.teams
    where id = v_req.team_id
    for update;

    if not found then
      raise exception 'Target team no longer exists' using errcode = 'P0002';
    end if;

    if v_team.event_id <> v_req.event_id then
      raise exception 'Team does not match request event' using errcode = '22023';
    end if;

    select exists(select 1 from public.team_members where team_id = v_team.id and user_id = v_req.from_id)
      into v_from_on_team;
    select exists(select 1 from public.team_members where team_id = v_team.id and user_id = v_req.to_id)
      into v_to_on_team;

    if not v_from_on_team and not v_to_on_team then
      raise exception 'Neither participant belongs to the requested team' using errcode = '42501';
    end if;

    -- Verify compatibility and blocks against every existing team member
    if exists (
      select 1 from public.team_members tm
      where tm.team_id = v_team.id
        and (
          public.is_blocked_pair(tm.user_id, v_req.from_id)
          or public.is_blocked_pair(tm.user_id, v_req.to_id)
          or not public.stages_compatible(tm.user_id, v_req.from_id)
          or not public.stages_compatible(tm.user_id, v_req.to_id)
        )
    ) then
      raise exception 'Team members are not compatible with this request' using errcode = '42501';
    end if;

    select count(*) into v_count from public.team_members where team_id = v_team.id;
    if (not v_from_on_team or not v_to_on_team) and v_count >= v_team.max_size then
      raise exception 'Team is already full' using errcode = '22023';
    end if;

    v_team_id := v_team.id;
  else
    -- Reuse an existing open compatible team led by or containing either user for this event, if any
    select t.* into v_team
    from public.teams t
    join public.team_members tm on tm.team_id = t.id
    where t.event_id = v_req.event_id
      and tm.user_id in (v_req.to_id, v_req.from_id)
      and (select count(*) from public.team_members m where m.team_id = t.id) < t.max_size
      and not exists (
        select 1 from public.team_members m
        where m.team_id = t.id
          and (
            public.is_blocked_pair(m.user_id, v_req.from_id)
            or public.is_blocked_pair(m.user_id, v_req.to_id)
            or not public.stages_compatible(m.user_id, v_req.from_id)
            or not public.stages_compatible(m.user_id, v_req.to_id)
          )
      )
    order by t.created_at asc
    limit 1
    for update of t;

    if found then
      v_team_id := v_team.id;
    else
      insert into public.teams (name, event_id, max_size, goal, pitch, needed_roles, created_by)
      values (
        left(v_to_name || ' + ' || v_from_name, 60),
        v_req.event_id,
        4,
        coalesce(nullif(v_to_goal, ''), v_from_goal, ''),
        coalesce(nullif(trim(v_req.note), ''), 'Building together on Haktwo.'),
        '{}',
        v_uid
      )
      returning id into v_team_id;
    end if;
  end if;

  insert into public.team_members (team_id, user_id, roles, status)
  values (v_team_id, v_req.from_id, v_from_roles, v_from_status)
  on conflict (team_id, user_id) do nothing;

  insert into public.team_members (team_id, user_id, roles, status)
  values (v_team_id, v_req.to_id, v_to_roles, v_to_status)
  on conflict (team_id, user_id) do nothing;

  -- Re-check max_size defensively
  select count(*) into v_count from public.team_members where team_id = v_team_id;
  select max_size into v_team.max_size from public.teams where id = v_team_id;
  if v_count > v_team.max_size then
    raise exception 'Team is already full' using errcode = '22023';
  end if;

  perform set_config('haktwo.accepting_request', '1', true);
  update public.requests
  set status = 'accepted', team_id = v_team_id
  where id = p_request_id;

  return v_team_id;
end;
$$;

grant execute on function public.accept_team_request(uuid) to authenticated;

-- Self-service account deletion RPC (cascades profiles, contacts, teams, requests)
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

grant execute on function public.delete_my_account() to authenticated;

-- ==========================================================================
-- ROW-LEVEL SECURITY POLICIES
-- ==========================================================================

alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.past_hackathons enable row level security;
alter table public.going enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.requests enable row level security;
alter table public.alerts enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;

-- PROFILES (signed-in only, stage required, high school isolation, no blocked pairs)
drop policy if exists "profiles_select_compatible" on public.profiles;
create policy "profiles_select_compatible" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      confirmed = true
      and not public.is_blocked_pair(auth.uid(), id)
      and public.stages_compatible(auth.uid(), id)
    )
  );

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- CONTACTS (strictly self or active shared team ONLY — ends when someone leaves)
drop policy if exists "contacts_select_teammates_only" on public.contacts;
create policy "contacts_select_teammates_only" on public.contacts
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not public.is_blocked_pair(auth.uid(), user_id)
      and public.stages_compatible(auth.uid(), user_id)
      and public.share_active_team(auth.uid(), user_id)
    )
  );

drop policy if exists "contacts_upsert_own" on public.contacts;
create policy "contacts_upsert_own" on public.contacts
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- PAST HACKATHONS (high school isolation + block check)
drop policy if exists "past_hackathons_select" on public.past_hackathons;
create policy "past_hackathons_select" on public.past_hackathons
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not public.is_blocked_pair(auth.uid(), user_id)
      and public.stages_compatible(auth.uid(), user_id)
    )
  );

drop policy if exists "past_hackathons_write_own" on public.past_hackathons;
create policy "past_hackathons_write_own" on public.past_hackathons
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- GOING (high school isolation + block check; verified_by_organizer locked by trigger)
drop policy if exists "going_select_signed_in" on public.going;
create policy "going_select_signed_in" on public.going
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not public.is_blocked_pair(auth.uid(), user_id)
      and public.stages_compatible(auth.uid(), user_id)
    )
  );

drop policy if exists "going_write_own" on public.going;
create policy "going_write_own" on public.going
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- TEAMS (stage required to create, stage + block checked to view)
drop policy if exists "teams_select_signed_in" on public.teams;
create policy "teams_select_signed_in" on public.teams
  for select to authenticated
  using (public.team_visible_to(id, auth.uid()));

drop policy if exists "teams_insert_own" on public.teams;
create policy "teams_insert_own" on public.teams
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.viewer_stage() <> ''
  );

drop policy if exists "teams_update_creator" on public.teams;
create policy "teams_update_creator" on public.teams
  for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

drop policy if exists "teams_delete_creator" on public.teams;
create policy "teams_delete_creator" on public.teams
  for delete to authenticated
  using (created_by = auth.uid());

-- TEAM_MEMBERS (stage + block checked to view; direct insert ONLY for creator adding self!)
drop policy if exists "team_members_select" on public.team_members;
create policy "team_members_select" on public.team_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not public.is_blocked_pair(auth.uid(), user_id)
      and public.stages_compatible(auth.uid(), user_id)
      and public.team_visible_to(team_id, auth.uid())
    )
  );

drop policy if exists "team_members_insert" on public.team_members;
create policy "team_members_insert" on public.team_members
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.viewer_stage() <> ''
    and exists (
      select 1 from public.teams t
      where t.id = team_id and t.created_by = auth.uid()
    )
  );

drop policy if exists "team_members_update_self" on public.team_members;
create policy "team_members_update_self" on public.team_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "team_members_delete_self" on public.team_members;
create policy "team_members_delete_self" on public.team_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.teams t where t.id = team_id and t.created_by = auth.uid())
  );

-- REQUESTS (new rows MUST be pending; sender can only cancel; recipient declines or calls accept_team_request RPC)
drop policy if exists "requests_select_participants" on public.requests;
create policy "requests_select_participants" on public.requests
  for select to authenticated
  using (
    (from_id = auth.uid() or to_id = auth.uid())
    and not public.is_blocked_pair(from_id, to_id)
    and public.stages_compatible(from_id, to_id)
  );

drop policy if exists "requests_insert_sender" on public.requests;
create policy "requests_insert_sender" on public.requests
  for insert to authenticated
  with check (
    from_id = auth.uid()
    and from_id <> to_id
    and status = 'pending'
    and not public.is_blocked_pair(auth.uid(), to_id)
    and public.stages_compatible(auth.uid(), to_id)
    and (team_id is null or public.team_visible_to(team_id, auth.uid()))
  );

drop policy if exists "requests_update_participants" on public.requests;
drop policy if exists "requests_cancel_sender" on public.requests;
create policy "requests_cancel_sender" on public.requests
  for update to authenticated
  using (from_id = auth.uid() and status = 'pending')
  with check (from_id = auth.uid() and status = 'cancelled');

drop policy if exists "requests_decline_recipient" on public.requests;
create policy "requests_decline_recipient" on public.requests
  for update to authenticated
  using (to_id = auth.uid() and status = 'pending')
  with check (to_id = auth.uid() and status = 'declined');

-- ALERTS, BLOCKS, REPORTS
drop policy if exists "alerts_own" on public.alerts;
create policy "alerts_own" on public.alerts
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "blocks_own" on public.blocks;
create policy "blocks_own" on public.blocks
  for all to authenticated
  using (blocker_id = auth.uid())
  with check (blocker_id = auth.uid());

drop policy if exists "reports_select_own" on public.reports;
create policy "reports_select_own" on public.reports
  for select to authenticated
  using (reporter_id = auth.uid());

drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports
  for insert to authenticated
  with check (reporter_id = auth.uid() and reporter_id <> target_id);

-- Helpful indexes
create index if not exists idx_going_event on public.going(event_id, status);
create index if not exists idx_teams_event on public.teams(event_id);
create index if not exists idx_requests_to on public.requests(to_id, status);
create index if not exists idx_requests_from on public.requests(from_id, status);
create index if not exists idx_alerts_event on public.alerts(event_id);
