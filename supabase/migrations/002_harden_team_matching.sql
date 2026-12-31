-- Student stages are self-reported and are used only for separation.
-- Upgrade the original team schema in place. Keep legacy data, which the new
-- interface no longer reads, available for administrators and prior exports.
alter table public.requests drop constraint if exists requests_status_check;
alter table public.requests add constraint requests_status_check
  check (status in ('pending', 'accepted', 'declined', 'cancelled'));

-- Preserve old rows if an earlier client sent a request to itself.
alter table public.requests drop constraint if exists requests_from_to_diff;
alter table public.requests add constraint requests_from_to_diff
  check (from_id <> to_id) not valid;

do $$
declare
  relation text;
begin
  foreach relation in array array['friends', 'hosted_applications', 'application_submissions'] loop
    if to_regclass('public.' || relation) is not null then
      execute format('revoke all on table public.%I from public, anon, authenticated', relation);
    end if;
  end loop;
end;
$$;

-- Earlier clients could add somebody without their approval. Legacy rows stay
-- intact, but both teammates must affirm sharing before contacts are readable.
alter table public.team_members add column if not exists contact_consent boolean not null default false;

-- Keep the team if the creator deletes their account while others are still members.
alter table public.teams alter column created_by drop not null;
alter table public.teams drop constraint if exists teams_created_by_fkey;
alter table public.teams add constraint teams_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

create schema if not exists haktwo_private;
grant usage on schema haktwo_private to authenticated;

create or replace function haktwo_private.viewer_stage()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select stage from public.profiles where id = auth.uid()), '');
$$;

-- Both users must have a non-empty stage. High school matches ONLY high school.
create or replace function haktwo_private.stages_compatible(a uuid, b uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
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

create or replace function haktwo_private.is_blocked_pair(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b)
       or (blocker_id = b and blocked_id = a)
  );
$$;

-- Contacts are visible ONLY to people who share a team RIGHT NOW (ends when leaving)
create or replace function haktwo_private.share_active_team(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select a = b
    or exists (
      select 1
      from public.team_members tm1
      join public.team_members tm2 on tm1.team_id = tm2.team_id
      where tm1.user_id = a and tm2.user_id = b
        and tm1.contact_consent and tm2.contact_consent
    );
$$;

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


-- Team mutations are short and use the same event lock. This orders acceptance,
-- team creation, withdrawal, and roster updates even when an RSVP does not exist yet.
create or replace function haktwo_private.lock_team_event(event_id text)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('haktwo-team:' || event_id, 0));
$$;

create or replace function haktwo_private.has_withdrawn(account_id uuid, event text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.going
    where user_id = account_id and event_id = event and status = 'not_going'
  );
$$;

create or replace function haktwo_private.team_visible_to(team uuid, viewer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.team_members member
    where member.team_id = team and member.user_id = viewer
  ) or (
    exists (select 1 from public.team_members member where member.team_id = team)
    and not exists (
      select 1 from public.team_members member
      where member.team_id = team and (
        haktwo_private.is_blocked_pair(viewer, member.user_id)
        or not haktwo_private.stages_compatible(viewer, member.user_id)
      )
    )
  );
$$;

create or replace function haktwo_private.before_going_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.user_id, new.event_id) is distinct from (old.user_id, old.event_id) then
    raise exception 'Attendance account and event cannot be changed' using errcode = '22023';
  end if;
  perform haktwo_private.lock_team_event(new.event_id);
  if new.status = 'not_going' then
    new.looking := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_going_team_lock on public.going;
create trigger trg_going_team_lock before insert or update on public.going
  for each row execute function haktwo_private.before_going_write();

create or replace function haktwo_private.handle_going_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'not_going' then
    update public.requests
    set status = 'cancelled'
    where status = 'pending' and event_id = new.event_id
      and new.user_id in (from_id, to_id);

    delete from public.team_members tm
    using public.teams t
    where tm.team_id = t.id and tm.user_id = new.user_id and t.event_id = new.event_id;
  else
    update public.team_members tm
    set status = new.status
    from public.teams t
    where tm.team_id = t.id and tm.user_id = new.user_id and t.event_id = new.event_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_going_status_sync on public.going;
create trigger trg_going_status_sync after insert or update of status on public.going
  for each row execute function haktwo_private.handle_going_status_change();

create or replace function haktwo_private.cleanup_empty_team()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  empty_team boolean;
begin
  select not exists (select 1 from public.team_members tm where tm.team_id = old.team_id)
  into empty_team;

  update public.requests
  set status = 'cancelled'
  where team_id = old.team_id and status = 'pending'
    and (empty_team or old.user_id in (from_id, to_id));

  if empty_team then
    delete from public.teams where id = old.team_id;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_team_members_cleanup on public.team_members;
create trigger trg_team_members_cleanup after delete on public.team_members
  for each row execute function haktwo_private.cleanup_empty_team();

-- Clients may edit only status. Internal acceptance and FK cleanup can update team_id.
drop trigger if exists trg_requests_protect_fields on public.requests;
revoke update on table public.requests from public, anon, authenticated;
grant update (status) on table public.requests to authenticated;

create or replace function haktwo_private.check_new_team_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.from_id <> auth.uid() or new.status <> 'pending'
     or not haktwo_private.stages_compatible(new.from_id, new.to_id)
     or haktwo_private.is_blocked_pair(new.from_id, new.to_id) then
    raise exception 'Cannot send this invitation' using errcode = '42501';
  end if;

  perform haktwo_private.lock_team_event(new.event_id);
  if haktwo_private.has_withdrawn(new.from_id, new.event_id)
     or haktwo_private.has_withdrawn(new.to_id, new.event_id) then
    raise exception 'Both participants must be available for this event' using errcode = '22023';
  end if;

  if new.team_id is not null and not exists (
    select 1 from public.teams t join public.team_members member on member.team_id = t.id
    where t.id = new.team_id and t.event_id = new.event_id
      and member.user_id in (new.from_id, new.to_id)
  ) then
    raise exception 'A participant must belong to the selected team' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_requests_insert on public.requests;
create trigger trg_requests_insert before insert on public.requests
  for each row execute function haktwo_private.check_new_team_request();

-- Cancel pending requests automatically when someone blocks another user
create or replace function haktwo_private.cleanup_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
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
  for each row execute procedure haktwo_private.cleanup_on_block();

create or replace function public.create_team(
  p_name text, p_event_id text, p_max_size integer, p_goal text,
  p_pitch text, p_needed_roles text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id uuid;
  v_roles text[];
  v_status text;
begin
  if v_uid is null or haktwo_private.viewer_stage() = '' then
    raise exception 'Choose your student stage first' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_event_id), '') = '' then
    raise exception 'A team name and event are required' using errcode = '22023';
  end if;

  perform haktwo_private.lock_team_event(p_event_id);
  if haktwo_private.has_withdrawn(v_uid, p_event_id) then
    raise exception 'You are marked as not going to this event' using errcode = '22023';
  end if;

  select roles into v_roles from public.profiles where id = v_uid;
  select status into v_status from public.going where user_id = v_uid and event_id = p_event_id;

  insert into public.teams (name, event_id, max_size, goal, pitch, needed_roles, created_by)
  values (left(trim(p_name), 60), p_event_id, p_max_size, coalesce(p_goal, ''),
          left(coalesce(p_pitch, ''), 300), coalesce(p_needed_roles, '{}'), v_uid)
  returning id into v_team_id;

  insert into public.team_members (team_id, user_id, roles, status, contact_consent)
  values (v_team_id, v_uid, coalesce(v_roles, '{}'), coalesce(v_status, 'interested'), true);

  return v_team_id;
end;
$$;

create or replace function public.leave_team(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_event_id text;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  select t.event_id into v_event_id
  from public.teams t join public.team_members member on member.team_id = t.id
  where t.id = p_team_id and member.user_id = v_uid;

  if found then
    perform haktwo_private.lock_team_event(v_event_id);
    delete from public.team_members where team_id = p_team_id and user_id = v_uid;
  end if;
end;
$$;

create or replace function public.confirm_team_contact_sharing(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_event_id text;
begin
  select t.event_id into v_event_id
  from public.teams t join public.team_members member on member.team_id = t.id
  where t.id = p_team_id and member.user_id = v_uid;

  if not found then
    raise exception 'Only a current teammate can share their contact' using errcode = '42501';
  end if;

  perform haktwo_private.lock_team_event(v_event_id);
  update public.team_members set contact_consent = true
  where team_id = p_team_id and user_id = v_uid;
end;
$$;

create or replace function public.accept_team_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_team_id uuid;
  v_event_id text;
  v_from_name text;
  v_to_name text;
  v_max_size integer;
  v_count integer;
  v_already_joined integer;
begin
  select event_id into v_event_id
  from public.requests where id = p_request_id and to_id = v_uid;

  if not found then
    raise exception 'Only the recipient can accept this invitation' using errcode = '42501';
  end if;

  perform haktwo_private.lock_team_event(v_event_id);
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.status <> 'pending' then
    raise exception 'This invitation is no longer pending' using errcode = '22023';
  end if;

  if not haktwo_private.stages_compatible(v_req.from_id, v_req.to_id)
     or haktwo_private.is_blocked_pair(v_req.from_id, v_req.to_id) then
    raise exception 'Both participants must be compatible' using errcode = '42501';
  end if;
  if haktwo_private.has_withdrawn(v_req.from_id, v_req.event_id)
     or haktwo_private.has_withdrawn(v_req.to_id, v_req.event_id) then
    raise exception 'Both participants must be available for this event' using errcode = '22023';
  end if;

  if v_req.team_id is not null then
    select t.id, t.max_size into v_team_id, v_max_size
    from public.teams t where t.id = v_req.team_id and t.event_id = v_req.event_id for update;
    if not found then
      raise exception 'The team is no longer available' using errcode = '22023';
    end if;

    select count(*), count(*) filter (where user_id in (v_req.from_id, v_req.to_id))
    into v_count, v_already_joined
    from public.team_members where team_id = v_team_id;
    if v_already_joined = 0 then
      raise exception 'A participant must belong to the selected team' using errcode = '42501';
    end if;
    if v_count + 2 - v_already_joined > v_max_size then
      raise exception 'The team is full' using errcode = '22023';
    end if;

    if exists (
      select 1 from public.team_members member where member.team_id = v_team_id and (
        haktwo_private.is_blocked_pair(member.user_id, v_req.from_id)
        or haktwo_private.is_blocked_pair(member.user_id, v_req.to_id)
        or not haktwo_private.stages_compatible(member.user_id, v_req.from_id)
        or not haktwo_private.stages_compatible(member.user_id, v_req.to_id)
      )
    ) then
      raise exception 'The participants are incompatible with this team' using errcode = '42501';
    end if;
  else
    -- A peer invitation consents only to the two participants.
    select coalesce(nullif(split_part(trim(name), ' ', 1), ''), 'Hacker') into v_from_name
    from public.profiles where id = v_req.from_id;
    select coalesce(nullif(split_part(trim(name), ' ', 1), ''), 'Hacker') into v_to_name
    from public.profiles where id = v_req.to_id;

    insert into public.teams (name, event_id, max_size, created_by)
    values (left(v_to_name || ' + ' || v_from_name, 60), v_req.event_id, 4, v_uid)
    returning id into v_team_id;
  end if;

  insert into public.team_members (team_id, user_id, roles, status, contact_consent)
  select v_team_id, profile.id, profile.roles, coalesce(going.status, 'interested'), true
  from public.profiles profile
  left join public.going going on going.user_id = profile.id and going.event_id = v_req.event_id
  where profile.id in (v_req.from_id, v_req.to_id)
  on conflict (team_id, user_id) do update set contact_consent = true;

  update public.requests set status = 'accepted', team_id = v_team_id where id = p_request_id;
  return v_team_id;
end;
$$;

create or replace function public.team_candidates(p_event_id text, p_offset integer, p_limit integer)
returns table (profile jsonb, event_status text)
language sql
stable
security definer
set search_path = ''
as $$
  with eligible_ids as (
    select id from public.profiles where confirmed and open_to_any_event
    union
    select user_id from public.going
    where event_id = p_event_id and looking and status <> 'not_going'
  )
  select to_jsonb(candidate)
           - array['github_stats', 'github_repos', 'github_languages', 'created_at', 'updated_at'],
         coalesce(rsvp.status, '')
  from eligible_ids
  join public.profiles candidate on candidate.id = eligible_ids.id
  join public.profiles viewer on viewer.id = auth.uid()
  left join public.going rsvp on rsvp.user_id = candidate.id and rsvp.event_id = p_event_id
  where candidate.id <> viewer.id
    and candidate.confirmed
    and viewer.stage <> '' and candidate.stage <> ''
    and (viewer.stage = 'school') = (candidate.stage = 'school')
    and not haktwo_private.is_blocked_pair(viewer.id, candidate.id)
    and coalesce(rsvp.status, '') <> 'not_going'
  order by
    (viewer.school <> '' and lower(trim(viewer.school)) = lower(trim(candidate.school))) desc,
    (viewer.city <> '' and lower(trim(viewer.city)) = lower(trim(candidate.city))
      and viewer.country = candidate.country) desc,
    candidate.id
  offset greatest(p_offset, 0)
  limit greatest(1, least(p_limit, 100));
$$;

revoke execute on function public.create_team(text, text, integer, text, text, text[]),
  public.leave_team(uuid), public.confirm_team_contact_sharing(uuid), public.accept_team_request(uuid),
  public.team_candidates(text, integer, integer), public.delete_my_account()
  from public, anon;
grant execute on function public.create_team(text, text, integer, text, text, text[]),
  public.leave_team(uuid), public.confirm_team_contact_sharing(uuid), public.accept_team_request(uuid),
  public.team_candidates(text, integer, integer), public.delete_my_account()
  to authenticated;

drop policy if exists "profiles_select_compatible" on public.profiles;
create policy "profiles_select_compatible" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      confirmed = true
      and not haktwo_private.is_blocked_pair(auth.uid(), id)
      and haktwo_private.stages_compatible(auth.uid(), id)
    )
  );

drop policy if exists "contacts_select_teammates_only" on public.contacts;
create policy "contacts_select_teammates_only" on public.contacts
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not haktwo_private.is_blocked_pair(auth.uid(), user_id)
      and haktwo_private.stages_compatible(auth.uid(), user_id)
      and haktwo_private.share_active_team(auth.uid(), user_id)
    )
  );

drop policy if exists "past_hackathons_select" on public.past_hackathons;
create policy "past_hackathons_select" on public.past_hackathons
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not haktwo_private.is_blocked_pair(auth.uid(), user_id)
      and haktwo_private.stages_compatible(auth.uid(), user_id)
    )
  );

drop policy if exists "going_select_signed_in" on public.going;
create policy "going_select_signed_in" on public.going
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      looking and status <> 'not_going'
      and not haktwo_private.is_blocked_pair(auth.uid(), user_id)
      and haktwo_private.stages_compatible(auth.uid(), user_id)
    )
  );

drop policy if exists "teams_select_signed_in" on public.teams;
create policy "teams_select_signed_in" on public.teams
  for select to authenticated
  using (haktwo_private.team_visible_to(id, auth.uid()));

drop policy if exists "team_members_select" on public.team_members;
create policy "team_members_select" on public.team_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      not haktwo_private.is_blocked_pair(auth.uid(), user_id)
      and haktwo_private.stages_compatible(auth.uid(), user_id)
      and haktwo_private.team_visible_to(team_id, auth.uid())
    )
  );

drop policy if exists "requests_select_participants" on public.requests;
create policy "requests_select_participants" on public.requests
  for select to authenticated
  using (
    (from_id = auth.uid() or to_id = auth.uid())
    and not haktwo_private.is_blocked_pair(from_id, to_id)
    and haktwo_private.stages_compatible(from_id, to_id)
  );

drop policy if exists "requests_insert_sender" on public.requests;
create policy "requests_insert_sender" on public.requests
  for insert to authenticated
  with check (
    from_id = auth.uid()
    and from_id <> to_id
    and status = 'pending'
    and not haktwo_private.is_blocked_pair(auth.uid(), to_id)
    and haktwo_private.stages_compatible(auth.uid(), to_id)
    and (team_id is null or haktwo_private.team_visible_to(team_id, auth.uid()))
  );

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

drop policy if exists "reports_select_own" on public.reports;
create policy "reports_select_own" on public.reports
  for select to authenticated
  using (reporter_id = auth.uid());

drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports
  for insert to authenticated
  with check (reporter_id = auth.uid() and reporter_id <> target_id);
drop policy if exists "team_members_insert" on public.team_members;
drop policy if exists "team_members_update_self" on public.team_members;
drop policy if exists "team_members_delete_self" on public.team_members;
drop policy if exists "teams_insert_own" on public.teams;
drop policy if exists "teams_update_creator" on public.teams;
drop policy if exists "teams_delete_creator" on public.teams;
drop policy if exists "requests_update_participants" on public.requests;

-- Retain the original invitation as the private record. Clear legacy pitches
-- where the accepted invitation note was copied into the team's public text.
update public.teams t set pitch = ''
where t.pitch <> '' and exists (
  select 1 from public.requests r
  where r.team_id = t.id and r.status = 'accepted' and r.to_id = t.created_by
    and t.pitch = trim(r.note)
);

-- Repair already-withdrawn records before opening the updated workflow.
update public.requests r set status = 'cancelled'
where r.status = 'pending' and (
  haktwo_private.has_withdrawn(r.from_id, r.event_id)
  or haktwo_private.has_withdrawn(r.to_id, r.event_id)
);
delete from public.team_members tm using public.teams t
where tm.team_id = t.id and haktwo_private.has_withdrawn(tm.user_id, t.event_id);

create index if not exists idx_team_members_user on public.team_members(user_id, team_id);
create index if not exists idx_profiles_opted_in on public.profiles(id)
  where open_to_any_event and confirmed;

revoke execute on function public.viewer_stage(), public.is_blocked_pair(uuid, uuid),
  public.are_accepted_teammates(uuid, uuid) from public, anon, authenticated;

create index if not exists idx_going_looking_event on public.going(event_id, user_id)
  where looking and status <> 'not_going';
create index if not exists idx_requests_from on public.requests(from_id, status);

-- Projects that ran the draft before 002 can still have the old public helpers.
do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.stages_compatible(uuid, uuid)',
    'public.share_active_team(uuid, uuid)',
    'public.team_visible_to(uuid, uuid)'
  ] loop
    if to_regprocedure(signature) is not null then
      execute 'revoke execute on function ' || signature || ' from public, anon, authenticated';
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
