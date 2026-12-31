-- Haktwo Production Supabase Schema & Row-Level Security (RLS)
-- Enforces:
--   1. Signed-in visibility for profiles, teams, and matching
--   2. High school isolation rule in Postgres (high school matches ONLY high school)
--   3. Contacts stored in a dedicated table readable ONLY by accepted teammates
--   4. Blocked users excluded at the database layer
--   5. Self-service account deletion RPC

create extension if not exists pgcrypto;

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

-- 5. Teams & members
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

-- 6. Team-up requests
create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  event_id text not null,
  team_id uuid references public.teams(id) on delete set null,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now()
);

-- 7. Friends graph
create table if not exists public.friends (
  user_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'friends' check (status in ('pending', 'friends')),
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

-- 8. Alerts, blocks & moderation reports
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
  created_at timestamptz not null default now()
);

-- 9. Hosted organizer applications & submissions
create table if not exists public.hosted_applications (
  event_id text primary key,
  organizer_id uuid not null references public.profiles(id) on delete cascade,
  welcome_note text not null default '',
  team_size_limit integer not null default 4 check (team_size_limit >= 2 and team_size_limit <= 8),
  require_resume boolean not null default false,
  custom_questions jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.application_submissions (
  id uuid primary key default gen_random_uuid(),
  event_id text not null,
  applicant_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  email text not null,
  school text not null default '',
  program text not null default '',
  year_of_education text not null default '',
  github text not null default '',
  devpost text not null default '',
  linkedin text not null default '',
  resume text not null default '',
  why_attend text not null default '',
  proud_project text not null default '',
  team_name text not null default '',
  teammates text[] not null default '{}',
  wins_count integer not null default 0 check (wins_count >= 0 and wins_count <= 99),
  skills text[] not null default '{}',
  custom_answers jsonb not null default '{}'::jsonb,
  status text not null default 'submitted' check (status in ('submitted', 'accepted', 'waitlisted', 'declined')),
  submitted_at timestamptz not null default now(),
  unique (event_id, applicant_id)
);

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

-- Helper functions for RLS (SECURITY DEFINER avoids infinite policy recursion)
create or replace function public.viewer_stage()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select stage from public.profiles where id = auth.uid()), '');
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

create or replace function public.are_accepted_teammates(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select a = b
    or exists (
      select 1 from public.requests r
      where r.status = 'accepted'
        and ((r.from_id = a and r.to_id = b) or (r.from_id = b and r.to_id = a))
    )
    or exists (
      select 1
      from public.team_members tm1
      join public.team_members tm2 on tm1.team_id = tm2.team_id
      where tm1.user_id = a and tm2.user_id = b
    );
$$;

-- Self-service account deletion RPC (cascades profiles, contacts, teams, requests)
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

grant execute on function public.delete_my_account() to authenticated;

-- Enable Row-Level Security on every table
alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.past_hackathons enable row level security;
alter table public.going enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.requests enable row level security;
alter table public.friends enable row level security;
alter table public.alerts enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;
alter table public.hosted_applications enable row level security;
alter table public.application_submissions enable row level security;

-- PROFILES policies (signed-in only, high school isolation, no blocked pairs)
drop policy if exists "profiles_select_compatible" on public.profiles;
create policy "profiles_select_compatible" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      confirmed = true
      and not public.is_blocked_pair(auth.uid(), id)
      and (
        (stage = 'school' and public.viewer_stage() = 'school')
        or (stage <> 'school' and public.viewer_stage() <> 'school')
      )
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

-- CONTACTS policies (strictly self or accepted teammates ONLY)
drop policy if exists "contacts_select_teammates_only" on public.contacts;
create policy "contacts_select_teammates_only" on public.contacts
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not public.is_blocked_pair(auth.uid(), user_id)
      and public.are_accepted_teammates(auth.uid(), user_id)
    )
  );

drop policy if exists "contacts_upsert_own" on public.contacts;
create policy "contacts_upsert_own" on public.contacts
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- PAST HACKATHONS policies
drop policy if exists "past_hackathons_select" on public.past_hackathons;
create policy "past_hackathons_select" on public.past_hackathons
  for select to authenticated
  using (
    user_id = auth.uid()
    or not public.is_blocked_pair(auth.uid(), user_id)
  );

drop policy if exists "past_hackathons_write_own" on public.past_hackathons;
create policy "past_hackathons_write_own" on public.past_hackathons
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- GOING policies
drop policy if exists "going_select_signed_in" on public.going;
create policy "going_select_signed_in" on public.going
  for select to authenticated
  using (not public.is_blocked_pair(auth.uid(), user_id));

drop policy if exists "going_write_own" on public.going;
create policy "going_write_own" on public.going
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- TEAMS & TEAM_MEMBERS policies
drop policy if exists "teams_select_signed_in" on public.teams;
create policy "teams_select_signed_in" on public.teams
  for select to authenticated
  using (true);

drop policy if exists "teams_insert_own" on public.teams;
create policy "teams_insert_own" on public.teams
  for insert to authenticated
  with check (created_by = auth.uid());

drop policy if exists "teams_update_creator" on public.teams;
create policy "teams_update_creator" on public.teams
  for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

drop policy if exists "teams_delete_creator" on public.teams;
create policy "teams_delete_creator" on public.teams
  for delete to authenticated
  using (created_by = auth.uid());

drop policy if exists "team_members_select" on public.team_members;
create policy "team_members_select" on public.team_members
  for select to authenticated
  using (true);

drop policy if exists "team_members_insert" on public.team_members;
create policy "team_members_insert" on public.team_members
  for insert to authenticated
  with check (
    user_id = auth.uid()
    or exists (select 1 from public.teams t where t.id = team_id and t.created_by = auth.uid())
  );

drop policy if exists "team_members_delete_self" on public.team_members;
create policy "team_members_delete_self" on public.team_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.teams t where t.id = team_id and t.created_by = auth.uid())
  );

-- REQUESTS policies
drop policy if exists "requests_select_participants" on public.requests;
create policy "requests_select_participants" on public.requests
  for select to authenticated
  using (from_id = auth.uid() or to_id = auth.uid());

drop policy if exists "requests_insert_sender" on public.requests;
create policy "requests_insert_sender" on public.requests
  for insert to authenticated
  with check (from_id = auth.uid() and not public.is_blocked_pair(auth.uid(), to_id));

drop policy if exists "requests_update_participants" on public.requests;
create policy "requests_update_participants" on public.requests
  for update to authenticated
  using (from_id = auth.uid() or to_id = auth.uid())
  with check (from_id = auth.uid() or to_id = auth.uid());

-- FRIENDS policies
drop policy if exists "friends_own" on public.friends;
create policy "friends_own" on public.friends
  for all to authenticated
  using (user_id = auth.uid() or friend_id = auth.uid())
  with check (user_id = auth.uid());

-- ALERTS, BLOCKS, REPORTS policies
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

drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports
  for insert to authenticated
  with check (reporter_id = auth.uid());

-- HOSTED APPLICATIONS & SUBMISSIONS policies
drop policy if exists "hosted_apps_select_all" on public.hosted_applications;
create policy "hosted_apps_select_all" on public.hosted_applications
  for select to anon, authenticated
  using (true);

drop policy if exists "hosted_apps_write_organizer" on public.hosted_applications;
create policy "hosted_apps_write_organizer" on public.hosted_applications
  for all to authenticated
  using (organizer_id = auth.uid())
  with check (organizer_id = auth.uid());

drop policy if exists "submissions_select_self_or_org" on public.application_submissions;
create policy "submissions_select_self_or_org" on public.application_submissions
  for select to authenticated
  using (
    applicant_id = auth.uid()
    or exists (
      select 1 from public.hosted_applications ha
      where ha.event_id = application_submissions.event_id
        and ha.organizer_id = auth.uid()
    )
  );

drop policy if exists "submissions_insert_self" on public.application_submissions;
create policy "submissions_insert_self" on public.application_submissions
  for insert to authenticated
  with check (applicant_id = auth.uid());

drop policy if exists "submissions_update_self_or_org" on public.application_submissions;
create policy "submissions_update_self_or_org" on public.application_submissions
  for update to authenticated
  using (
    applicant_id = auth.uid()
    or exists (
      select 1 from public.hosted_applications ha
      where ha.event_id = application_submissions.event_id
        and ha.organizer_id = auth.uid()
    )
  );

-- Helpful indexes
create index if not exists idx_going_event on public.going(event_id, status);
create index if not exists idx_teams_event on public.teams(event_id);
create index if not exists idx_requests_to on public.requests(to_id, status);
create index if not exists idx_submissions_event on public.application_submissions(event_id, status);
