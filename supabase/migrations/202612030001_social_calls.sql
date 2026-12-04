-- Additive migration: private friend presence/invitations and personal backgrounds.
begin;
create table calls_private.background_preferences(
  user_id uuid primary key references auth.users(id) on delete cascade,
  background text not null check(background in ('gamer','plain','aurora','grid','stars','landscape'))
);
alter table calls_private.background_preferences enable row level security;
revoke all on calls_private.background_preferences from public,anon,authenticated;
create function public.get_my_background() returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user(); result text;
begin select b.background into result from calls_private.background_preferences b where b.user_id=actor;return coalesce(result,'gamer');end;$$;
create function public.save_my_background(background text) returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();
begin
  if $1 is null or $1 not in ('gamer','plain','aurora','grid','stars','landscape') then raise exception 'INVALID_PREFERENCES';end if;
  insert into calls_private.background_preferences values(actor,$1) on conflict(user_id) do update set background=excluded.background;
  return $1;
end;$$;

create table calls_private.social_rooms(
  id uuid primary key default gen_random_uuid(),room_code text unique not null check(room_code ~ '^[a-z0-9]{1,32}$'),
  host_user uuid references auth.users(id) on delete cascade,host_reference uuid not null,host_capability uuid,
  expires_at timestamptz not null
);
create table calls_private.social_presence(
  user_id uuid primary key references auth.users(id) on delete cascade,
  room_id uuid not null references calls_private.social_rooms(id) on delete cascade,
  reference uuid not null,expires_at timestamptz not null
);
create table calls_private.social_actions(
  id uuid primary key default gen_random_uuid(),room_id uuid not null references calls_private.social_rooms(id) on delete cascade,
  from_user uuid not null references auth.users(id) on delete cascade,to_user uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('request','invite')),state text not null default 'pending' check(state in ('pending','approved','declined','used')),
  expires_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),check(from_user<>to_user)
);
create table calls_private.social_tickets(
  id uuid primary key default gen_random_uuid(),action_id uuid unique not null references calls_private.social_actions(id) on delete cascade,
  target_user uuid not null references auth.users(id) on delete cascade,expires_at timestamptz not null,used_at timestamptz
);
create index social_rooms_expiry on calls_private.social_rooms(expires_at);
create index social_actions_inbox on calls_private.social_actions(to_user,expires_at);
alter table calls_private.social_rooms enable row level security;
alter table calls_private.social_presence enable row level security;
alter table calls_private.social_actions enable row level security;
alter table calls_private.social_tickets enable row level security;
revoke all on calls_private.social_rooms,calls_private.social_presence,calls_private.social_actions,calls_private.social_tickets from public,anon,authenticated;

create function calls_private.are_friends(a uuid,b uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.friendships f where f.user_low=least(a,b) and f.user_high=greatest(a,b) and f.status='accepted');
$$;
create function calls_private.active_social_room(actor uuid) returns uuid language sql stable security definer set search_path='' as $$
  select p.room_id from calls_private.social_presence p join calls_private.social_rooms r on r.id=p.room_id
  where p.user_id=actor and p.expires_at>clock_timestamp() and r.expires_at>clock_timestamp()
    and exists(select 1 from calls_private.call_identities i where i.reference=p.reference and i.user_id=actor and i.expires_at>clock_timestamp());
$$;

create function public.social_heartbeat(reference uuid,room_code text,hosting boolean default false,host_secret uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();identity_peer text;current_room calls_private.social_rooms;
begin
  perform calls_private.limit_request(actor::text,'social-heartbeat',12,60);
  select i.peer_id into identity_peer from calls_private.call_identities i where i.reference=$1 and i.user_id=actor and i.expires_at>clock_timestamp();
  if identity_peer is null or $2 is null or $2 !~ '^[a-z0-9]{1,32}$' then raise exception 'INVALID_ACTION';end if;
  if $3 then
    if identity_peer<>'conecta-room-'||$2 then raise exception 'INVALID_ACTION';end if;
    delete from calls_private.social_rooms r where r.id in(select old.id from calls_private.social_rooms old where old.expires_at<clock_timestamp() limit 50);
    insert into calls_private.social_rooms(room_code,host_user,host_reference,expires_at) values($2,actor,$1,clock_timestamp()+interval '90 seconds')
      on conflict on constraint social_rooms_room_code_key do update set host_user=excluded.host_user,host_reference=excluded.host_reference,expires_at=excluded.expires_at
      where social_rooms.host_user=actor or social_rooms.host_capability=$4 returning * into current_room;
    if not found then raise exception 'INVALID_ACTION';end if;
    insert into calls_private.social_presence values(actor,current_room.id,$1,clock_timestamp()+interval '90 seconds')
      on conflict(user_id) do update set room_id=excluded.room_id,reference=excluded.reference,expires_at=excluded.expires_at;
  else
    select r.* into current_room from calls_private.social_rooms r join calls_private.social_presence p on p.room_id=r.id
      where r.room_code=$2 and r.expires_at>clock_timestamp() and p.user_id=actor and p.reference=$1 and p.expires_at>clock_timestamp();
    if not found then raise exception 'INVALID_ACTION';end if;
    update calls_private.social_presence set expires_at=clock_timestamp()+interval '90 seconds' where user_id=actor;
  end if;
  return current_room.id;
end;$$;

create function public.social_remove_member(room_code text,reference uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();
begin
  delete from calls_private.social_presence p using calls_private.social_rooms r
    where r.id=p.room_id and r.room_code=$1 and r.host_user=actor and p.reference=$2 and p.user_id<>actor;
end;$$;

create function public.social_admit_member(room_code text,reference uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();room uuid;target uuid;
begin
  select r.id into room from calls_private.social_rooms r where r.room_code=$1 and r.host_user=actor and r.expires_at>clock_timestamp();
  select i.user_id into target from calls_private.call_identities i where i.reference=$2 and i.expires_at>clock_timestamp();
  if room is null or target is null then raise exception 'INVALID_ACTION';end if;
  insert into calls_private.social_presence values(target,room,$2,clock_timestamp()+interval '90 seconds')
    on conflict(user_id) do update set room_id=excluded.room_id,reference=excluded.reference,expires_at=excluded.expires_at;
end;$$;

create function public.social_leave(reference uuid) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();
begin
  delete from calls_private.social_presence p where p.user_id=actor and p.reference=$1;
  delete from calls_private.social_rooms r where r.host_user=actor and r.host_reference=$1;
end;$$;

create function public.social_send(target_username text,kind text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();target uuid;room uuid;existing uuid;
begin
  if $1 is null or $1 !~ '^[a-z0-9_]{3,24}$' or $2 is null or $2 not in ('request','invite') then raise exception 'INVALID_ACTION';end if;
  select p.id into target from public.profiles p where p.username=$1;
  if target is null or not calls_private.are_friends(actor,target) then raise exception 'INVALID_ACTION';end if;
  room:=calls_private.active_social_room(case when $2='invite' then actor else target end);
  if room is null or ($2='request' and calls_private.active_social_room(actor)=room) then raise exception 'INVALID_ACTION';end if;
  perform calls_private.limit_request(actor::text,'social-send',20,60);
  perform pg_advisory_xact_lock(hashtextextended(actor::text||target::text||room::text||$2,0));
  select a.id into existing from calls_private.social_actions a where a.from_user=actor and a.to_user=target and a.room_id=room and a.kind=$2 and a.state in ('pending','approved') and a.expires_at>clock_timestamp() limit 1;
  if existing is not null then return existing;end if;
  delete from calls_private.social_actions a where a.id in(select old.id from calls_private.social_actions old where old.expires_at<clock_timestamp() limit 50);
  insert into calls_private.social_actions(room_id,from_user,to_user,kind,expires_at) values(room,actor,target,$2,clock_timestamp()+interval '10 minutes') returning id into existing;
  return existing;
end;$$;

create function public.social_respond(action_id uuid,approve boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();action calls_private.social_actions;
begin
  select a.* into action from calls_private.social_actions a where a.id=$1 for update;
  if not found or action.to_user<>actor or action.state<>'pending' or action.expires_at<=clock_timestamp()
    or not calls_private.are_friends(action.from_user,actor)
    or calls_private.active_social_room(case when action.kind='request' then actor else action.from_user end) is distinct from action.room_id then raise exception 'INVALID_ACTION';end if;
  update calls_private.social_actions set state=case when $2 then 'approved' else 'declined' end where id=$1;
end;$$;

create function public.social_join(action_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();action calls_private.social_actions;room calls_private.social_rooms;ticket uuid;expected uuid;sponsor uuid;
begin
  select a.* into action from calls_private.social_actions a where a.id=$1 for update;
  if not found then raise exception 'INVALID_ACTION';end if;
  expected:=case when action.kind='request' then action.from_user else action.to_user end;
  sponsor:=case when action.kind='request' then action.to_user else action.from_user end;
  if actor<>expected or action.state not in ('pending','approved') or (action.kind='request' and action.state<>'approved')
    or action.expires_at<=clock_timestamp() or not calls_private.are_friends(actor,sponsor)
    or calls_private.active_social_room(sponsor) is distinct from action.room_id then raise exception 'INVALID_ACTION';end if;
  select r.* into room from calls_private.social_rooms r where r.id=action.room_id and r.expires_at>clock_timestamp();
  if not found then raise exception 'INVALID_ACTION';end if;
  update calls_private.social_actions set state='approved' where id=$1;
  insert into calls_private.social_tickets(action_id,target_user,expires_at) values($1,actor,clock_timestamp()+interval '2 minutes')
    on conflict on constraint social_tickets_action_id_key do update set expires_at=excluded.expires_at where social_tickets.used_at is null returning id into ticket;
  if ticket is null then raise exception 'INVALID_ACTION';end if;
  return jsonb_build_object('room_code',room.room_code,'ticket',ticket);
end;$$;

create function public.social_consume_ticket(ticket uuid,reference uuid,peer_id text,room_code text,host_secret uuid default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();target calls_private.social_tickets;action calls_private.social_actions;sponsor uuid;room calls_private.social_rooms;
begin
  select t.* into target from calls_private.social_tickets t where t.id=$1 for update;
  if not found or target.used_at is not null or target.expires_at<=clock_timestamp() then return false;end if;
  select a.* into action from calls_private.social_actions a where a.id=target.action_id;
  select r.* into room from calls_private.social_rooms r where r.id=action.room_id and (r.host_user=actor or r.host_capability=$5) and r.room_code=$4 and r.expires_at>clock_timestamp();
  sponsor:=case when action.kind='request' then action.to_user else action.from_user end;
  if room.id is null or action.state<>'approved' or action.expires_at<=clock_timestamp()
    or not calls_private.are_friends(target.target_user,sponsor) or calls_private.active_social_room(sponsor) is distinct from room.id
    or not exists(select 1 from calls_private.call_identities i where i.reference=$2 and i.user_id=target.target_user and i.peer_id=$3 and i.expires_at>clock_timestamp()) then return false;end if;
  update calls_private.social_tickets set used_at=clock_timestamp() where id=$1;
  update calls_private.social_actions set state='used' where id=target.action_id;
  return true;
end;$$;

create function public.list_social_calls() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=calls_private.require_user();friends jsonb;actions jsonb;
begin
  perform calls_private.limit_request(actor::text,'social-list',30,60);
  select coalesce(jsonb_agg(jsonb_build_object('profile',calls_private.public_profile(other_id),'in_call',calls_private.active_social_room(other_id) is not null)),'[]'::jsonb)
    into friends from(select case when f.user_low=actor then f.user_high else f.user_low end as other_id from public.friendships f where actor in(f.user_low,f.user_high) and f.status='accepted') accepted;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'state',a.state,'incoming',a.to_user=actor,
      'profile',calls_private.public_profile(case when a.from_user=actor then a.to_user else a.from_user end),
      'can_join',(a.kind='invite' and a.to_user=actor) or (a.kind='request' and a.from_user=actor and a.state='approved')) order by a.created_at desc),'[]'::jsonb)
    into actions from calls_private.social_actions a join calls_private.social_rooms r on r.id=a.room_id
    where actor in(a.from_user,a.to_user) and a.state in('pending','approved') and a.expires_at>clock_timestamp() and r.expires_at>clock_timestamp()
      and calls_private.are_friends(a.from_user,a.to_user)
      and calls_private.active_social_room(case when a.kind='request' then a.to_user else a.from_user end)=a.room_id;
  return jsonb_build_object('friends',friends,'actions',actions,'in_call',calls_private.active_social_room(actor) is not null);
end;$$;
revoke all on function calls_private.are_friends(uuid,uuid),calls_private.active_social_room(uuid) from public,anon,authenticated;
-- A guest host controls only its own random room through a private capability.
-- This capability never appears in friend lists, peer packets, URLs or diagnostics.
create function public.social_guest_control(room_code text,host_secret uuid,reference uuid default null,remove boolean default false,closing boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare room calls_private.social_rooms;target uuid;headers jsonb;source text;
begin
  if $1 is null or $1 !~ '^[a-z0-9]{1,32}$' or $2 is null then raise exception 'INVALID_ACTION';end if;
  select r.* into room from calls_private.social_rooms r where r.room_code=$1 for update;
  if found and room.expires_at<=clock_timestamp() then delete from calls_private.social_rooms where id=room.id;room:=null;end if;
  if room.id is null then
    if $3 is not null or $4 or $5 then raise exception 'INVALID_ACTION';end if;
    headers:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
    source:=md5(coalesce(headers->>'cf-connecting-ip',headers->>'x-real-ip',split_part(headers->>'x-forwarded-for',',',1),'anonymous'));
    perform calls_private.limit_request(source,'guest-social-create',30,3600);
    if (select count(*) from calls_private.social_rooms where host_user is null and expires_at>clock_timestamp())>=1000 then raise exception 'RATE_LIMITED';end if;
    insert into calls_private.social_rooms(room_code,host_reference,host_capability,expires_at) values($1,$2,$2,clock_timestamp()+interval '90 seconds')
      returning * into room;
  elsif room.host_capability is distinct from $2 then raise exception 'INVALID_ACTION';end if;
  perform calls_private.limit_request($2::text,'guest-social-control',60,60);
  if $5 then delete from calls_private.social_rooms where id=room.id;return null;end if;
  update calls_private.social_rooms set expires_at=clock_timestamp()+interval '90 seconds' where id=room.id;
  if $3 is not null then
    select i.user_id into target from calls_private.call_identities i where i.reference=$3 and i.expires_at>clock_timestamp();
    if target is null then raise exception 'INVALID_ACTION';end if;
    if $4 then delete from calls_private.social_presence p where p.room_id=room.id and p.reference=$3;
    else insert into calls_private.social_presence values(target,room.id,$3,clock_timestamp()+interval '90 seconds')
      on conflict(user_id) do update set room_id=excluded.room_id,reference=excluded.reference,expires_at=excluded.expires_at;end if;
  end if;
  return room.id;
end;$$;
revoke all on function public.get_my_background(),public.save_my_background(text),public.social_heartbeat(uuid,text,boolean,uuid),public.social_admit_member(text,uuid),public.social_remove_member(text,uuid),public.social_leave(uuid),public.social_send(text,text),public.social_respond(uuid,boolean),public.social_join(uuid),public.social_consume_ticket(uuid,uuid,text,text,uuid),public.social_guest_control(text,uuid,uuid,boolean,boolean),public.list_social_calls() from public,anon,authenticated;
grant execute on function public.get_my_background(),public.save_my_background(text),public.social_heartbeat(uuid,text,boolean,uuid),public.social_admit_member(text,uuid),public.social_remove_member(text,uuid),public.social_leave(uuid),public.social_send(text,text),public.social_respond(uuid,boolean),public.social_join(uuid),public.list_social_calls() to authenticated;
grant execute on function public.social_guest_control(text,uuid,uuid,boolean,boolean),public.social_consume_ticket(uuid,uuid,text,text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
