-- READ ONLY. Run in the Reka Ruang project SQL Editor before deployment.
-- No project, client or financial records are selected.
select jsonb_build_object(
  'database',current_database(),
  'tables',(
    select coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.relname,'rls',c.relrowsecurity,'forced_rls',c.relforcerowsecurity) order by n.nspname,c.relname),'[]'::jsonb)
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and (n.nspname='public' or (n.nspname='storage' and c.relname='objects'))
  ),
  'columns',(
    select coalesce(jsonb_agg(to_jsonb(x) order by x.table_name,x.ordinal_position),'[]'::jsonb)
    from (
      select table_name,column_name,data_type,udt_name,is_nullable,character_maximum_length,ordinal_position
      from information_schema.columns where table_schema='public'
    ) x
  ),
  'policies',(
    select coalesce(jsonb_agg(to_jsonb(p) order by p.schemaname,p.tablename,p.policyname),'[]'::jsonb)
    from pg_catalog.pg_policies p where p.schemaname='public' or (p.schemaname='storage' and p.tablename='objects')
  ),
  'project_files_bucket',(select jsonb_build_object('id',b.id,'public',b.public) from storage.buckets b where b.id='project-files'),
  'views',(
    select coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'options',c.reloptions,'definition',pg_get_viewdef(c.oid,true)) order by n.nspname,c.relname),'[]'::jsonb)
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('v','m') and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_temp_%'
      and (n.nspname='public' or (pg_get_viewdef(c.oid,true) ~* 'projects|transactions|project_progress|project_files|basts|documents'))
  ),
  'functions',(
    select coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),'security_definer',p.prosecdef,'authenticated_execute',has_function_privilege('authenticated',p.oid,'EXECUTE'),'anon_execute',has_function_privilege('anon',p.oid,'EXECUTE')) order by n.nspname,p.proname),'[]'::jsonb)
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prokind in ('f','p')
  ),
  'project_foreign_keys',(
    select coalesce(jsonb_agg(jsonb_build_object('table',c.conrelid::regclass::text,'definition',pg_get_constraintdef(c.oid)) order by c.conname),'[]'::jsonb)
    from pg_catalog.pg_constraint c where c.contype='f' and c.confrelid=to_regclass('public.projects')
  )
) as privacy_preflight;
