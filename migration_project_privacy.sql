-- REVIEW BEFORE PRODUCTION: inspect existing RLS, views, RPCs, triggers, storage
-- policies and foreign keys, then test with two independent authenticated users.
-- All existing projects stay team-visible. Private can only be chosen at creation.
-- NO new tables, columns, constraints or existing row updates. Uses existing
-- projects.notes and projects.created_by. Adds policies, trigger and RPC only.
begin;

-- Fail rather than assume the production schema or widen existing permissions.
do $$
declare
  t text;
  unexpected text;
begin
  foreach t in array array['projects','transactions','project_progress','project_files','basts','documents'] loop
    if not exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=t and c.relkind in ('r','p') and c.relrowsecurity
    ) then raise exception 'Required table with active RLS missing: public.%', t; end if;
    if not exists (select 1 from pg_catalog.pg_policies where schemaname='public' and tablename=t and permissive='PERMISSIVE') then
      raise exception 'Existing permissive policies missing on public.% — review manually', t;
    end if;
  end loop;
  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='projects' and column_name='notes'
      and data_type in ('text','character varying') and character_maximum_length is null
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='projects' and column_name='created_by' and udt_name='uuid'
  ) then raise exception 'Existing unrestricted notes text and created_by UUID required'; end if;
  -- The system prefix is reserved. Abort rather than reclassify historical data.
  if exists (
    select 1 from public.projects
    where left(coalesce(notes,''),length(E'[RR_PRIVATE_PROJECT_V1]\n'))=E'[RR_PRIVATE_PROJECT_V1]\n'
  ) then raise exception 'Existing private prefix detected; review before applying'; end if;
  -- Catch additional public project-linked relations not present in the app source.
  select string_agg(distinct table_name,', ') into unexpected
  from information_schema.columns
  where table_schema='public' and column_name='project_id'
    and table_name not in ('transactions','project_progress','project_files','basts','documents');
  if unexpected is not null then
    raise exception 'Additional project-linked relations require review: %', unexpected;
  end if;
  if not exists(select 1 from storage.buckets where id='project-files' and public is false) then
    raise exception 'Expected a non-public project-files bucket; do not enable private projects';
  end if;
  if not exists(
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='storage' and c.relname='objects' and c.relrowsecurity
  ) then raise exception 'Storage objects RLS must be enabled'; end if;
end $$;

-- Restrictive policies are ANDed with existing permissive policies, which remain
-- unchanged. This protects private rows even if existing team policies are broad.
create policy rr_private_project_gate on public.projects
  as restrictive for all to public
  using ((select auth.uid()) is not null and (left(coalesce(notes,''),length(E'[RR_PRIVATE_PROJECT_V1]\n'))<>E'[RR_PRIVATE_PROJECT_V1]\n' or created_by=(select auth.uid())))
  with check ((select auth.uid()) is not null and (left(coalesce(notes,''),length(E'[RR_PRIVATE_PROJECT_V1]\n'))<>E'[RR_PRIVATE_PROJECT_V1]\n' or created_by=(select auth.uid())));

-- Do not allow a private project's creator or visibility to be changed through
-- PATCH, even by its owner. Shared-to-private conversion needs its own workflow
-- because already-issued file links and downloaded copies cannot be recalled.
create function public.rr_prevent_project_privacy_change() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  was_private boolean := left(coalesce(old.notes,''),length(E'[RR_PRIVATE_PROJECT_V1]\n'))=E'[RR_PRIVATE_PROJECT_V1]\n';
  will_be_private boolean := left(coalesce(new.notes,''),length(E'[RR_PRIVATE_PROJECT_V1]\n'))=E'[RR_PRIVATE_PROJECT_V1]\n';
begin
  if will_be_private is distinct from was_private
     or (was_private and new.created_by is distinct from old.created_by) then
    raise exception 'Project visibility and private owner are fixed at creation'
      using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.rr_prevent_project_privacy_change() from public, anon, authenticated;
create trigger rr_prevent_project_privacy_change
  before update on public.projects for each row execute function public.rr_prevent_project_privacy_change();

-- Project notes include RAB, work items and profit distributions. The parent row
-- policy covers those. Other per-project records need their own RLS as well.
do $$
declare t text;
begin
  foreach t in array array['transactions','project_progress','project_files','basts','documents'] loop
    execute format(
      'create policy rr_private_parent_gate on public.%1$I as restrictive for all to public
       using (exists(select 1 from public.projects p where p.id=%1$I.project_id))
       with check (exists(select 1 from public.projects p where p.id=%1$I.project_id))',t
    );
  end loop;
end $$;

-- The app stores every project file, design, photo and BAST signature under
-- projectId/... in the private project-files bucket. Other buckets are untouched.
create policy rr_private_storage_gate on storage.objects
  as restrictive for all to public
  using (bucket_id <> 'project-files' or exists (
    select 1 from public.projects p where p.id::text=split_part(storage.objects.name,'/',1)
  ))
  with check (bucket_id <> 'project-files' or exists (
    select 1 from public.projects p where p.id::text=split_part(storage.objects.name,'/',1)
  ));

-- UI readiness marker lives in the same transaction as the RLS changes.
-- Checks that the seven restrictive policies and RLS remain enabled; no grants
-- to project data are added. The browser never silently falls back to shared.
create function public.rr_project_privacy_notes_ready() returns boolean
language sql stable security invoker set search_path='' as $$
  select count(*)=7 and exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid=t.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='projects'
      and t.tgname='rr_prevent_project_privacy_change' and t.tgenabled in ('O','A')
  )
  from pg_catalog.pg_policies p
  join pg_catalog.pg_namespace n on n.nspname=p.schemaname
  join pg_catalog.pg_class c on c.relnamespace=n.oid and c.relname=p.tablename
  where p.permissive='RESTRICTIVE' and c.relrowsecurity and (
    (p.schemaname='public' and p.tablename='projects' and p.policyname='rr_private_project_gate')
    or (p.schemaname='public' and p.tablename in ('transactions','project_progress','project_files','basts','documents') and p.policyname='rr_private_parent_gate')
    or (p.schemaname='storage' and p.tablename='objects' and p.policyname='rr_private_storage_gate')
  )
$$;
revoke all on function public.rr_project_privacy_notes_ready() from public, anon;
grant execute on function public.rr_project_privacy_notes_ready() to authenticated;
commit;
