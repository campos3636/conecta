-- Campos Calls only. Apply to a new, exclusive Supabase project before signup.
begin;
do $$
begin
  if exists(select 1 from auth.users limit 1)
     or to_regclass('public.usernames') is not null then
    raise exception 'EXCLUSIVE_EMPTY_PROJECT_REQUIRED';
  end if;
end;
$$;

create schema calls_private;
revoke all on schema calls_private from public, anon, authenticated;
grant usage on schema calls_private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 30 and display_name = btrim(display_name)),
  avatar text not null default 'gamepad' check (avatar in ('gamepad','headset','fox','cat','robot','rocket','ghost','panda')),
  avatar_path text check (avatar_path is null or char_length(avatar_path) <= 128),
  updated_at timestamptz not null default clock_timestamp()
);
create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  theme text not null default 'green' check (theme in ('green','purple','blue','cyan','teal','yellow','orange','red','pink','gray')),
  sounds_enabled boolean not null default true,
  sound_volume integer not null default 50 check (sound_volume between 0 and 100),
  updated_at timestamptz not null default clock_timestamp()
);
create table calls_private.rate_limits (
  actor text not null,
  action text not null,
  window_start timestamptz not null,
  hits integer not null check (hits > 0),
  primary key (actor, action)
);
alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table calls_private.rate_limits enable row level security;

create function calls_private.is_confirmed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null);
$$;
create function calls_private.require_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not calls_private.is_confirmed() then raise exception 'AUTH_REQUIRED'; end if;
  return auth.uid();
end;
$$;
create function calls_private.limit_request(actor_id text, action_name text, maximum integer, seconds integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
  total integer;
begin
  insert into calls_private.rate_limits as r(actor,action,window_start,hits)
    values(actor_id,action_name,now_at,1)
    on conflict(actor,action) do update set
      hits = case when r.window_start + make_interval(secs => seconds) <= now_at then 1 else r.hits + 1 end,
      window_start = case when r.window_start + make_interval(secs => seconds) <= now_at then now_at else r.window_start end
    returning hits into total;
  if total > maximum then raise exception 'RATE_LIMITED'; end if;
end;
$$;
create function calls_private.public_profile(owner_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',p.id,'username',p.username,'displayName',p.display_name,'avatar',p.avatar,'avatarPath',p.avatar_path)
  from public.profiles p join auth.users u on u.id = p.id
  where p.id = owner_id and u.email_confirmed_at is not null;
$$;
create function calls_private.valid_avatar_path(value text, owner_id uuid) returns boolean
language sql immutable set search_path = '' as $$ select value is null; $$;

create function calls_private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  signup_name text := lower(btrim(coalesce(new.raw_user_meta_data->>'username','')));
  display_name text := btrim(coalesce(new.raw_user_meta_data->>'display_name',signup_name));
begin
  if signup_name !~ '^[a-z0-9_]{3,24}$' or char_length(display_name) not between 1 and 30 then
    raise exception 'INVALID_PROFILE';
  end if;
  insert into public.profiles(id,username,display_name) values(new.id,signup_name,display_name);
  insert into public.user_preferences(user_id) values(new.id);
  return new;
end;
$$;
create trigger calls_profile_after_signup after insert on auth.users
  for each row execute function calls_private.create_profile();

create policy read_own_profile on public.profiles for select to authenticated
  using (id = auth.uid() and calls_private.is_confirmed());
create policy read_own_preferences on public.user_preferences for select to authenticated
  using (user_id = auth.uid() and calls_private.is_confirmed());
revoke all on public.profiles,public.user_preferences from public,anon,authenticated;
grant select on public.profiles,public.user_preferences to authenticated;
grant all on public.profiles,public.user_preferences to service_role;

create function public.save_my_preferences(patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := calls_private.require_user();
  saved public.user_preferences;
begin
  if patch is null or jsonb_typeof(patch) <> 'object' or octet_length(patch::text) > 2048
     or exists(select 1 from jsonb_object_keys(patch) k where k not in ('theme','soundsEnabled','soundVolume')) then
    raise exception 'INVALID_PREFERENCES';
  end if;
  if patch ? 'theme' and (jsonb_typeof(patch->'theme') is distinct from 'string'
      or patch->>'theme' not in ('green','purple','blue','cyan','teal','yellow','orange','red','pink','gray')) then
    raise exception 'INVALID_PREFERENCES';
  end if;
  if patch ? 'soundsEnabled' and jsonb_typeof(patch->'soundsEnabled') is distinct from 'boolean' then
    raise exception 'INVALID_PREFERENCES';
  end if;
  if patch ? 'soundVolume' then
    if jsonb_typeof(patch->'soundVolume') is distinct from 'number' then raise exception 'INVALID_PREFERENCES'; end if;
    if (patch->>'soundVolume')::numeric not between 0 and 100
       or trunc((patch->>'soundVolume')::numeric) <> (patch->>'soundVolume')::numeric then
      raise exception 'INVALID_PREFERENCES';
    end if;
  end if;
  update public.user_preferences set
    theme = case when patch ? 'theme' then patch->>'theme' else theme end,
    sounds_enabled = case when patch ? 'soundsEnabled' then (patch->>'soundsEnabled')::boolean else sounds_enabled end,
    sound_volume = case when patch ? 'soundVolume' then (patch->>'soundVolume')::integer else sound_volume end,
    updated_at = clock_timestamp()
  where user_id = owner_id returning * into saved;
  return jsonb_build_object('theme',saved.theme,'soundsEnabled',saved.sounds_enabled,'soundVolume',saved.sound_volume);
end;
$$;

create function public.save_my_profile(patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := calls_private.require_user();
  requested_name text;
  requested_display text;
  requested_path text;
begin
  if patch is null or jsonb_typeof(patch) <> 'object' or octet_length(patch::text) > 2048
     or exists(select 1 from jsonb_object_keys(patch) k where k not in ('username','displayName','avatar','avatarPath')) then
    raise exception 'INVALID_PROFILE';
  end if;
  if patch ? 'username' then
    requested_name := lower(btrim(patch->>'username'));
    if jsonb_typeof(patch->'username') is distinct from 'string' or requested_name !~ '^[a-z0-9_]{3,24}$' then
      raise exception 'INVALID_USERNAME';
    end if;
  end if;
  if patch ? 'displayName' then
    requested_display := btrim(patch->>'displayName');
    if jsonb_typeof(patch->'displayName') is distinct from 'string' or char_length(requested_display) not between 1 and 30 then
      raise exception 'INVALID_PROFILE';
    end if;
  end if;
  if patch ? 'avatar' and (jsonb_typeof(patch->'avatar') is distinct from 'string'
      or patch->>'avatar' not in ('gamepad','headset','fox','cat','robot','rocket','ghost','panda')) then
    raise exception 'INVALID_PROFILE';
  end if;
  if patch ? 'avatarPath' then
    if jsonb_typeof(patch->'avatarPath') not in ('null','string') then raise exception 'INVALID_AVATAR'; end if;
    requested_path := patch->>'avatarPath';
    if not calls_private.valid_avatar_path(requested_path,owner_id) then raise exception 'INVALID_AVATAR'; end if;
  end if;
  update public.profiles set
    username = case when patch ? 'username' then requested_name else username end,
    display_name = case when patch ? 'displayName' then requested_display else display_name end,
    avatar = case when patch ? 'avatar' then patch->>'avatar' else avatar end,
    avatar_path = case when patch ? 'avatarPath' then requested_path else avatar_path end,
    updated_at = clock_timestamp()
  where id = owner_id;
  return calls_private.public_profile(owner_id);
end;
$$;

create function public.find_profile(username text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := calls_private.require_user();
  requested_name text := lower(btrim(username));
  target_id uuid;
begin
  if requested_name is null or requested_name !~ '^[a-z0-9_]{3,24}$' then raise exception 'INVALID_USERNAME'; end if;
  perform calls_private.limit_request(owner_id::text,'profile-search',30,60);
  select p.id into target_id from public.profiles p where p.username = requested_name;
  return calls_private.public_profile(target_id);
end;
$$;

revoke all on all functions in schema calls_private from public,anon,authenticated;
grant execute on function calls_private.is_confirmed() to authenticated;
revoke all on function public.save_my_preferences(jsonb),public.save_my_profile(jsonb),public.find_profile(text) from public,anon,authenticated;
grant execute on function public.save_my_preferences(jsonb),public.save_my_profile(jsonb),public.find_profile(text) to authenticated;
notify pgrst,'reload schema';
commit;
