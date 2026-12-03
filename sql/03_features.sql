-- ============================================================
-- FAZA 2 — Katalogu i punëve, Regjistrimi vetë-shërbim, Gjurmët (audit)
-- Ekzekuto një herë te projekti (idempotent).
-- ============================================================

-- ---------- 1. KATALOGU (lookup) — "kur nuk gjen, shtoje" ----------
create table if not exists public.pm_lookup (
  id         bigint generated always as identity primary key,
  category   text not null check (category in ('detyre_javore','pune_mujore','kpi','sektor','pozicion','lloj_dokumenti')),
  label      text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (category, label)
);
alter table public.pm_lookup enable row level security;

drop policy if exists pm_lookup_select on public.pm_lookup;
create policy pm_lookup_select on public.pm_lookup for select to authenticated using (true);
drop policy if exists pm_lookup_insert on public.pm_lookup;
create policy pm_lookup_insert on public.pm_lookup for insert to authenticated with check (true);
drop policy if exists pm_lookup_delete on public.pm_lookup;
create policy pm_lookup_delete on public.pm_lookup for delete to authenticated using (public.pm_is_manager());

grant select, insert, delete on public.pm_lookup to authenticated;

-- Vlerat fillestare të katalogut
insert into public.pm_lookup (category, label) values
  ('detyre_javore','Posta bankës (dorëzimi)'),
  ('detyre_javore','Mbyllja e javës (raporti)'),
  ('detyre_javore','Rakordim i orëve / bloqe'),
  ('detyre_javore','Kontroll i dokumentacionit'),
  ('detyre_javore','Komunikim me klientët'),
  ('detyre_javore','Regjistrimi i akteve hyrëse'),
  ('detyre_javore','Arkivimi i dokumenteve'),
  ('detyre_javore','Dorëzimi i raporteve në afat'),
  ('pune_mujore','Shpërndarja e pagave'),
  ('pune_mujore','Qira — Skënder Peqini'),
  ('pune_mujore','Energji elektrike — Skënder Peqini'),
  ('pune_mujore','Rakordim i karburantit'),
  ('pune_mujore','Faturat mujore (Mireli)'),
  ('kpi','Fatura të regjistruara në afat'),
  ('kpi','Pagesa pa devijime'),
  ('kpi','Mbulimi i punës së planifikuar'),
  ('sektor','Financa'),
  ('sektor','Prokurimi'),
  ('sektor','Administrata'),
  ('sektor','Burime njerëzore'),
  ('sektor','Arkiva'),
  ('sektor','Drejtimi'),
  ('pozicion','Kontabilist'),
  ('pozicion','Specialist'),
  ('pozicion','Administrator / Arkivist'),
  ('pozicion','Shef Sektori'),
  ('pozicion','Ekonomist'),
  ('lloj_dokumenti','Faturë'),
  ('lloj_dokumenti','Dëshmi pagese / ekstrakt bankar'),
  ('lloj_dokumenti','Regjistër orësh'),
  ('lloj_dokumenti','Korrespondencë zyrtare'),
  ('lloj_dokumenti','Raport dorëzimi'),
  ('lloj_dokumenti','Akt rakordimi')
on conflict (category, label) do nothing;

-- ---------- 2. REGJISTRIMI VETË-SHËRBIM — profili krijohet vetë ----------
create or replace function public.pm_on_auth_user_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.pm_profiles (id, full_name, position, sector, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name',''), split_part(new.email,'@',1)),
    coalesce(new.raw_user_meta_data->>'position',''),
    coalesce(new.raw_user_meta_data->>'sector',''),
    'punonjes'  -- gjithmonë punonjes; menaxher/admin vetëm nga menaxher ekzistues
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists pm_on_auth_user_created on auth.users;
create trigger pm_on_auth_user_created after insert on auth.users
  for each row execute function public.pm_on_auth_user_created();

-- ---------- 3. GJURMËT (AUDIT LOG) në server ----------
create table if not exists public.pm_audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid,
  actor_email text,
  action     text not null,           -- INSERT / UPDATE / DELETE
  table_name text not null,
  record_id  text,
  details    jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pm_audit_created on public.pm_audit_log (created_at desc);
alter table public.pm_audit_log enable row level security;

drop policy if exists pm_audit_select on public.pm_audit_log;
create policy pm_audit_select on public.pm_audit_log for select to authenticated using (public.pm_is_manager());
drop policy if exists pm_audit_insert on public.pm_audit_log;
create policy pm_audit_insert on public.pm_audit_log for insert to authenticated with check (true);
grant select, insert on public.pm_audit_log to authenticated;

create or replace function public.pm_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  v_details jsonb;
  v_record text;
begin
  select email into v_email from auth.users where id = auth.uid();

  v_details := case tg_table_name
    when 'pm_reports' then
      jsonb_build_object(
        'employee_id', coalesce(v_new->>'employee_id', v_old->>'employee_id'),
        'week_start',  coalesce(v_new->>'week_start', v_old->>'week_start'),
        'status_old',  v_old->>'status',
        'status_new',  v_new->>'status',
        'week_pct',    coalesce(v_new->>'week_pct', v_old->>'week_pct'),
        'done_tasks',  coalesce(v_new->>'done_tasks', v_old->>'done_tasks'))
    when 'pm_rakordime' then
      jsonb_build_object(
        'employee_id', coalesce(v_new->>'employee_id', v_old->>'employee_id'),
        'period',      coalesce(v_new->>'period', v_old->>'period'),
        'score_old',   v_old->>'score',
        'score_new',   v_new->>'score',
        'decision',    coalesce(v_new->>'decision', v_old->>'decision'),
        'acknowledgment', coalesce(v_new->>'acknowledgment', v_old->>'acknowledgment'))
    when 'pm_documents' then
      jsonb_build_object(
        'employee_id', coalesce(v_new->>'employee_id', v_old->>'employee_id'),
        'name',        coalesce(v_new->>'name', v_old->>'name'))
    when 'pm_profiles' then
      jsonb_build_object(
        'role_old',  v_old->>'role',
        'role_new',  v_new->>'role',
        'full_name', coalesce(v_new->>'full_name', v_old->>'full_name'))
    else jsonb_build_object('ref', coalesce(v_new->>'id', v_old->>'id'))
  end;

  v_record := coalesce(v_new->>'id', v_old->>'id');

  insert into public.pm_audit_log (actor, actor_email, action, table_name, record_id, details)
  values (auth.uid(), coalesce(v_email, 'sistemi'), tg_op, tg_table_name, v_record, v_details);
  return coalesce(new, old);
end $$;

drop trigger if exists pm_audit_reports on public.pm_reports;
create trigger pm_audit_reports after insert or update or delete on public.pm_reports for each row execute function public.pm_audit();
drop trigger if exists pm_audit_rakordime on public.pm_rakordime;
create trigger pm_audit_rakordime after insert or update or delete on public.pm_rakordime for each row execute function public.pm_audit();
drop trigger if exists pm_audit_documents on public.pm_documents;
create trigger pm_audit_documents after insert or update or delete on public.pm_documents for each row execute function public.pm_audit();
drop trigger if exists pm_audit_profiles on public.pm_profiles;
create trigger pm_audit_profiles after insert or update or delete on public.pm_profiles for each row execute function public.pm_audit();
drop trigger if exists pm_audit_lookup on public.pm_lookup;
create trigger pm_audit_lookup after insert or delete on public.pm_lookup for each row execute function public.pm_audit();

-- Realtime (sinkronizim i menjëhershëm te paneli i menaxherit):
-- pm_reports / pm_rakordime / pm_audit_log publikohen në supabase_realtime;
-- REPLICA IDENTITY FULL është i detyrueshëm që ngjarjet UPDATE/DELETE të mbërrijnë.
alter publication supabase_realtime add table public.pm_reports;
alter publication supabase_realtime add table public.pm_rakordime;
alter publication supabase_realtime add table public.pm_audit_log;
alter table public.pm_reports replica identity full;
alter table public.pm_rakordime replica identity full;
alter table public.pm_audit_log replica identity full;
