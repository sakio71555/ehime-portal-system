-- Apply only after the public clients have switched to the portal_* views and
-- trusted Auth users have app_metadata.portal_role = "admin".
do $$
begin
  if exists (select 1 from auth.users)
     and not exists (select 1 from auth.users where raw_app_meta_data->>'portal_role' = 'admin') then
    raise exception 'Assign a trusted portal administrator before tightening the live boundary';
  end if;
end
$$;
create schema if not exists portal_private;
revoke all on schema portal_private from public, anon, authenticated;
grant usage on schema portal_private to authenticated;

create function portal_private.is_admin() returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(auth.jwt()->'app_metadata'->>'portal_role' = 'admin', false)
     and auth.uid() is not null
     and not coalesce(auth.jwt()->>'is_anonymous' = 'true', false)
$$;
revoke all on function portal_private.is_admin() from public, anon, authenticated;
grant execute on function portal_private.is_admin() to authenticated;

do $$
declare
  target text;
  policy_name text;
begin
  foreach target in array array['subsidies','columns','experts','expert_articles','expert_article_subsidies']
  loop
    execute format('revoke all on public.%I from public, anon', target);
    execute format('alter table public.%I enable row level security', target);
    for policy_name in
      select policyname from pg_policies where schemaname = 'public' and tablename = target
        and policyname in (
          'public can read published subsidies', 'authenticated admins can manage subsidies',
          'public can read published columns', 'authenticated admins can manage columns',
          'public can read active experts', 'authenticated admins can manage experts',
          'public can read published expert articles', 'authenticated admins can manage expert articles',
          'public can read published expert article subsidies', 'authenticated admins can manage expert article subsidies'
        )
    loop
      execute format('drop policy %I on public.%I', policy_name, target);
    end loop;
    -- Restrictive policies remain effective if an older permissive policy is still present.
    execute format('create policy portal_admin_limit on public.%I as restrictive for all to authenticated using ((select portal_private.is_admin())) with check ((select portal_private.is_admin()))', target);
    execute format('create policy portal_admin_access on public.%I for all to authenticated using ((select portal_private.is_admin())) with check ((select portal_private.is_admin()))', target);
  end loop;
end
$$;

-- Supabase can grant explicit per-column privileges separately from table grants.
do $$
declare item record;
begin
  for item in
    select table_name, column_name from information_schema.columns
    where table_schema = 'public' and table_name in
      ('subsidies','columns','experts','expert_articles','expert_article_subsidies')
  loop
    execute format('revoke all (%I) on public.%I from public, anon', item.column_name, item.table_name);
  end loop;
end
$$;

alter default privileges in schema public revoke select on tables from anon;
alter default privileges in schema public revoke select, insert, update, delete on tables from authenticated;

-- Public artwork remains readable; only editor roles may modify these buckets.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute $policy$
      create policy portal_media_admin_insert on storage.objects as restrictive
      for insert to authenticated with check (
        bucket_id not in ('column-images', 'expert-avatars') or (select portal_private.is_admin())
      )
    $policy$;
    execute $policy$
      create policy portal_media_admin_update on storage.objects as restrictive
      for update to authenticated using (
        bucket_id not in ('column-images', 'expert-avatars') or (select portal_private.is_admin())
      ) with check (
        bucket_id not in ('column-images', 'expert-avatars') or (select portal_private.is_admin())
      )
    $policy$;
    execute $policy$
      create policy portal_media_admin_delete on storage.objects as restrictive
      for delete to authenticated using (
        bucket_id not in ('column-images', 'expert-avatars') or (select portal_private.is_admin())
      )
    $policy$;
    execute 'create policy portal_media_anon_insert on storage.objects as restrictive for insert to anon with check (bucket_id not in (''column-images'', ''expert-avatars''))';
    execute 'create policy portal_media_anon_update on storage.objects as restrictive for update to anon using (bucket_id not in (''column-images'', ''expert-avatars'')) with check (bucket_id not in (''column-images'', ''expert-avatars''))';
    execute 'create policy portal_media_anon_delete on storage.objects as restrictive for delete to anon using (bucket_id not in (''column-images'', ''expert-avatars''))';
  end if;
end
$$;
