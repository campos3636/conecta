begin;

create table calls_private.call_identities (
  reference uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  peer_id text not null check (char_length(peer_id) between 1 and 200),
  expires_at timestamptz not null
);
create index call_identities_expiry on calls_private.call_identities(expires_at);
alter table calls_private.call_identities enable row level security;
revoke all on calls_private.call_identities from public,anon,authenticated;

create function public.register_call_identity(peer_id text, reference uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := calls_private.require_user();
  saved calls_private.call_identities;
begin
  if $1 is null or char_length($1) not between 1 and 200 then raise exception 'INVALID_PROFILE'; end if;
  perform calls_private.limit_request(actor::text,'identity-register',12,60);
  delete from calls_private.call_identities c where c.reference in (
    select old.reference from calls_private.call_identities old
    where old.expires_at <= clock_timestamp() order by old.expires_at limit 100
  );
  if $2 is null then
    insert into calls_private.call_identities(user_id,peer_id,expires_at)
      values(actor,$1,clock_timestamp()+interval '10 minutes') returning * into saved;
  else
    update calls_private.call_identities c set expires_at=clock_timestamp()+interval '10 minutes'
      where c.reference=$2 and c.user_id=actor and c.peer_id=$1 and c.expires_at>clock_timestamp()
      returning c.* into saved;
    if not found then raise exception 'INVALID_PROFILE'; end if;
  end if;
  return jsonb_build_object('reference',saved.reference,'expires_at',saved.expires_at);
end;
$$;

create function public.resolve_call_identity(reference uuid, peer_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid;
begin
  if $1 is null or $2 is null or char_length($2) not between 1 and 200 then return null; end if;
  select c.user_id into actor from calls_private.call_identities c
    where c.reference=$1 and c.peer_id=$2 and c.expires_at>clock_timestamp();
  if actor is null then return null; end if;
  perform calls_private.limit_request($1::text,'identity-resolve',120,60);
  return calls_private.public_profile(actor);
end;
$$;

create function public.revoke_my_call_identity(reference uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := calls_private.require_user();
begin
  delete from calls_private.call_identities c where c.reference=$1 and c.user_id=actor;
end;
$$;

revoke all on function public.register_call_identity(text,uuid),public.resolve_call_identity(uuid,text),public.revoke_my_call_identity(uuid) from public,anon,authenticated;
grant execute on function public.register_call_identity(text,uuid),public.revoke_my_call_identity(uuid) to authenticated;
grant execute on function public.resolve_call_identity(uuid,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
