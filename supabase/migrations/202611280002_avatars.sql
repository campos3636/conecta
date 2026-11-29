-- Public presentation avatars for Campos Calls.
-- Photos are re-encoded by the browser before upload; the bucket is public so
-- guests can see a participant's photo, but it must never be listable.
begin;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('calls-avatars','calls-avatars',true,262144,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- DELETE needs SELECT visibility for its row lookup/RETURNING. Limit that
-- visibility to delete operations, never list or authenticated downloads.
create policy avatar_select_for_own_delete on storage.objects for select to authenticated
  using (
    bucket_id = 'calls-avatars'
    and calls_private.is_confirmed()
    and (storage.foldername(name))[1] = auth.uid()::text
    and storage.allow_any_operation(array['object.delete','object.delete_many'])
  );

drop policy if exists avatar_insert_own on storage.objects;
create policy avatar_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'calls-avatars'
    and calls_private.is_confirmed()
    and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$')
  );

drop policy if exists avatar_delete_own on storage.objects;
create policy avatar_delete_own on storage.objects for delete to authenticated
  using (
    bucket_id = 'calls-avatars'
    and calls_private.is_confirmed()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Objects are immutable: no update policy is granted. A replacement is a new
-- versioned object; the profile reference changes first, the old blob second.

create or replace function calls_private.valid_avatar_path(value text, owner_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select value is null or (
    value ~ ('^' || owner_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$')
    and exists(select 1 from storage.objects o where o.bucket_id = 'calls-avatars' and o.name = value)
  );
$$;
revoke all on function calls_private.valid_avatar_path(text,uuid) from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
