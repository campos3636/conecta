begin;

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  requester uuid not null references auth.users(id) on delete cascade,
  status text not null check(status in ('pending','accepted','closed')),
  cooldown_until timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  unique(user_low,user_high),
  check(user_low<user_high),
  check(requester in (user_low,user_high))
);
alter table public.friendships enable row level security;
create policy friendships_read_involved on public.friendships for select to authenticated
  using (calls_private.is_confirmed() and auth.uid() in (user_low,user_high) and status in ('pending','accepted'));
revoke all on public.friendships from public,anon,authenticated;
grant select on public.friendships to authenticated;
grant all on public.friendships to service_role;

create function public.request_friend(target_username text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := calls_private.require_user();
  target uuid;
  low_id uuid;
  high_id uuid;
  relation public.friendships;
begin
  if $1 is null or $1 !~ '^[a-z0-9_]{3,24}$' then raise exception 'INVALID_USERNAME'; end if;
  select p.id into target from public.profiles p join auth.users u on u.id=p.id
    where p.username=$1 and u.email_confirmed_at is not null;
  if target is null or target=actor then raise exception 'INVALID_ACTION'; end if;
  perform calls_private.limit_request(actor::text,'friend-request',20,3600);
  low_id := least(actor,target); high_id := greatest(actor,target);
  perform pg_advisory_xact_lock(hashtextextended(low_id::text || ':' || high_id::text,0));
  select f.* into relation from public.friendships f where f.user_low=low_id and f.user_high=high_id for update;
  if found then
    if relation.status='accepted' then return jsonb_build_object('status','friends','relationship_id',relation.id); end if;
    if relation.status='pending' then
      return jsonb_build_object('status',case when relation.requester=actor then 'outgoing' else 'incoming' end,'relationship_id',relation.id);
    end if;
    if relation.cooldown_until>clock_timestamp() then raise exception 'COOLDOWN'; end if;
    update public.friendships f set requester=actor,status='pending',cooldown_until=null,updated_at=clock_timestamp()
      where f.id=relation.id returning f.* into relation;
  else
    insert into public.friendships(user_low,user_high,requester,status)
      values(low_id,high_id,actor,'pending') returning * into relation;
  end if;
  return jsonb_build_object('status','outgoing','relationship_id',relation.id);
end;
$$;

create function public.respond_friend(relationship_id uuid, action text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := calls_private.require_user();
  relation public.friendships;
begin
  select f.* into relation from public.friendships f where f.id=$1 for update;
  if not found or actor not in (relation.user_low,relation.user_high) then raise exception 'INVALID_ACTION'; end if;
  if $2='accept' and relation.status='pending' and relation.requester<>actor then
    update public.friendships set status='accepted',cooldown_until=null,updated_at=clock_timestamp() where id=$1;
  elsif (($2='decline' and relation.requester<>actor) or ($2='cancel' and relation.requester=actor)) and relation.status='pending' then
    update public.friendships set status='closed',cooldown_until=clock_timestamp()+interval '24 hours',updated_at=clock_timestamp() where id=$1;
  elsif $2='remove' and relation.status='accepted' then
    update public.friendships set status='closed',cooldown_until=null,updated_at=clock_timestamp() where id=$1;
  else raise exception 'INVALID_ACTION';
  end if;
end;
$$;

create function public.list_my_friends() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := calls_private.require_user();
  result jsonb;
begin
  select jsonb_build_object(
    'friends',coalesce(jsonb_agg(item) filter(where state='accepted'),'[]'::jsonb),
    'incoming',coalesce(jsonb_agg(item) filter(where state='pending' and sender<>actor),'[]'::jsonb),
    'outgoing',coalesce(jsonb_agg(item) filter(where state='pending' and sender=actor),'[]'::jsonb)
  ) into result from (
    select f.status as state,f.requester as sender,
      jsonb_build_object('relationship_id',f.id,'profile',calls_private.public_profile(case when f.user_low=actor then f.user_high else f.user_low end)) as item
    from public.friendships f where actor in (f.user_low,f.user_high) and f.status in ('pending','accepted')
    order by f.updated_at desc
  ) entries;
  return result;
end;
$$;

revoke all on function public.request_friend(text),public.respond_friend(uuid,text),public.list_my_friends() from public,anon,authenticated;
grant execute on function public.request_friend(text),public.respond_friend(uuid,text),public.list_my_friends() to authenticated;
notify pgrst,'reload schema';
commit;
