-- ============================================================
-- PLAN MONITORIMI — SKEMA E BAZËS SË TË DHËNAVE (Supabase / Postgres)
-- Ekzekutoje në Supabase Dashboard → SQL Editor (një herë, si postgres).
-- Idempotent: mund të riekzekutohet pa dëmtuar të dhënat.
-- ============================================================

-- ---------- 1. PROFILET E PËRDORUESVE ----------
create table if not exists public.pm_profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null,
  position    text default '',
  sector      text default '',
  role        text not null default 'punonjes' check (role in ('punonjes','menaxher')),
  created_at  timestamptz not null default now()
);

-- ---------- 2. RAPORTET JAVORE (forma A–E) ----------
create table if not exists public.pm_reports (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.pm_profiles(id) on delete cascade,
  week_start  date not null,               -- e hëna e javës që raportohet
  week_no     int  default null,
  periudha    text default '',
  status      text not null default 'draft' check (status in ('draft','derguar','rakordimuar')),
  data        jsonb not null default '{}'::jsonb,   -- e gjithë fletja A–E (texts/week/month/kpi)
  total_tasks int not null default 5,
  done_tasks  int not null default 0,
  late_tasks  int not null default 0,
  checkpoints int not null default 0,
  days_active int not null default 0,
  week_pct    int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (employee_id, week_start)
);
create index if not exists pm_reports_emp_week on public.pm_reports (employee_id, week_start desc);

-- ---------- 3. DOKUMENTAT MBËSHTETËS (rakordim me dokumentet) ----------
create table if not exists public.pm_documents (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references public.pm_profiles(id) on delete cascade,
  week_start   date,
  name         text not null,
  storage_path text not null,
  size         text default '',
  created_at   timestamptz not null default now()
);

-- ---------- 4. AKTET E RAKORDIMIT ----------
create table if not exists public.pm_rakordime (
  id               uuid primary key default gen_random_uuid(),
  employee_id      uuid not null references public.pm_profiles(id) on delete cascade,
  report_id        uuid references public.pm_reports(id) on delete set null,
  manager_id       uuid not null references public.pm_profiles(id) on delete cascade,
  period           text not null,           -- p.sh. "Java 48/2026" ose "Muaji Nëntor 2026"
  score            int  not null default 3 check (score between 1 and 5),
  decision         text not null default 'miratim' check (decision in ('miratim','verjetje','korrigjuese')),
  findings         text default '',
  documents_checked text default '',
  conclusion       text not null default '',
  acknowledgment   boolean not null default false,   -- punonjësi nënshkroi / u njoh
  created_at       timestamptz not null default now()
);
create index if not exists pm_rakordime_emp on public.pm_rakordime (employee_id, created_at desc);

-- ---------- 5. UPDATED_AT trigger ----------
create or replace function public.pm_touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists pm_reports_touch on public.pm_reports;
create trigger pm_reports_touch before update on public.pm_reports
  for each row execute function public.pm_touch_updated_at();

-- ---------- 6. Parandalimi i ndryshimit të rolit nga vetja ----------
create or replace function public.pm_protect_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role then
    if not exists (select 1 from public.pm_profiles where id = auth.uid() and role = 'menaxher') then
      raise exception 'Vetëm menaxheri mund të ndryshojë rolet.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists pm_profiles_protect_role on public.pm_profiles;
create trigger pm_profiles_protect_role before update on public.pm_profiles
  for each row execute function public.pm_protect_role();

-- ---------- 7. Ndihmës: a është përdoruesi aktual menaxher? ----------
create or replace function public.pm_is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pm_profiles where id = auth.uid() and role = 'menaxher');
$$;

-- ============================================================
-- 8. ROW LEVEL SECURITY — çdo punonjës sheh vetëm të vetat,
--    menaxheri sheh gjithë ekipin
-- ============================================================
alter table public.pm_profiles  enable row level security;
alter table public.pm_reports   enable row level security;
alter table public.pm_documents enable row level security;
alter table public.pm_rakordime enable row level security;

-- pm_profiles
drop policy if exists pm_profiles_select on public.pm_profiles;
create policy pm_profiles_select on public.pm_profiles for select
  using (id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_profiles_insert on public.pm_profiles;
-- vetë-regjistrim vetëm si punonjes; menaxher bëhet vetëm nga një menaxher ekzistues
-- (krijimi i MENAXHERIT të parë bëhet nga SQL Editor, si postgres)
create policy pm_profiles_insert on public.pm_profiles for insert
  with check ((id = auth.uid() and role = 'punonjes') or public.pm_is_manager());
drop policy if exists pm_profiles_update on public.pm_profiles;
create policy pm_profiles_update on public.pm_profiles for update
  using (id = auth.uid() or public.pm_is_manager())
  with check (id = auth.uid() or public.pm_is_manager());

-- pm_reports
drop policy if exists pm_reports_select on public.pm_reports;
create policy pm_reports_select on public.pm_reports for select
  using (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_reports_insert on public.pm_reports;
create policy pm_reports_insert on public.pm_reports for insert
  with check (employee_id = auth.uid());
drop policy if exists pm_reports_update on public.pm_reports;
create policy pm_reports_update on public.pm_reports for update
  using (employee_id = auth.uid() or public.pm_is_manager())
  with check (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_reports_delete on public.pm_reports;
create policy pm_reports_delete on public.pm_reports for delete
  using (employee_id = auth.uid() and status = 'draft');

-- pm_documents
drop policy if exists pm_documents_select on public.pm_documents;
create policy pm_documents_select on public.pm_documents for select
  using (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_documents_insert on public.pm_documents;
create policy pm_documents_insert on public.pm_documents for insert
  with check (employee_id = auth.uid());
drop policy if exists pm_documents_delete on public.pm_documents;
create policy pm_documents_delete on public.pm_documents for delete
  using (employee_id = auth.uid() or public.pm_is_manager());

-- pm_rakordime
drop policy if exists pm_rakordime_select on public.pm_rakordime;
create policy pm_rakordime_select on public.pm_rakordime for select
  using (employee_id = auth.uid() or manager_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_rakordime_insert on public.pm_rakordime;
create policy pm_rakordime_insert on public.pm_rakordime for insert
  with check (public.pm_is_manager() and manager_id = auth.uid());
drop policy if exists pm_rakordime_update on public.pm_rakordime;
-- menaxheri ndryshon gjithçka; punonjësi mund vetëm të njohë/nënshkruajë aktin
create policy pm_rakordime_update on public.pm_rakordime for update
  using (public.pm_is_manager() or employee_id = auth.uid())
  with check (public.pm_is_manager() or employee_id = auth.uid());

-- ============================================================
-- 9. PAMJET PËR RAPORTET MENAXHERIALE (ditore / javore / mujore)
-- ============================================================
create or replace view public.v_pm_weekly
with (security_invoker = true) as
select r.id, r.employee_id, p.full_name, p.position, p.sector,
       r.week_start, r.week_no, r.periudha, r.status,
       r.total_tasks, r.done_tasks, r.late_tasks, r.checkpoints, r.days_active, r.week_pct,
       case when r.week_pct >= 90 then 'shkëlqyer' when r.week_pct >= 70 then 'në rregull' else 'kritik' end as niveli
from public.pm_reports r
join public.pm_profiles p on p.id = r.employee_id;

create or replace view public.v_pm_monthly
with (security_invoker = true) as
select r.employee_id, p.full_name, p.position, p.sector,
       date_trunc('month', r.week_start)::date as muaji,
       count(*) as jave_te_raportuara,
       round(avg(r.week_pct))::int as mesatarja_pct,
       sum(r.done_tasks) as detyra_kryer,
       sum(r.total_tasks) as detyra_totale,
       sum(r.checkpoints) as checkpoints,
       sum(r.late_tasks) as vonesa,
       sum(r.days_active) as dite_aktive
from public.pm_reports r
join public.pm_profiles p on p.id = r.employee_id
group by r.employee_id, p.full_name, p.position, p.sector, date_trunc('month', r.week_start);

create or replace view public.v_pm_missing
with (security_invoker = true) as
select p.id as employee_id, p.full_name, p.sector
from public.pm_profiles p
where p.role = 'punonjes'
  and not exists (
    select 1 from public.pm_reports r
    where r.employee_id = p.id and r.week_start = (date_trunc('week', current_date)::date)
  );

-- ============================================================
-- 10. STORAGE — kovë private për dokumentet e rakordimit
-- ============================================================
insert into storage.buckets (id, name, public)
values ('pm-documents', 'pm-documents', false)
on conflict (id) do nothing;

drop policy if exists pm_docs_insert on storage.objects;
create policy pm_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'pm-documents' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists pm_docs_select on storage.objects;
create policy pm_docs_select on storage.objects for select to authenticated
  using (bucket_id = 'pm-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.pm_is_manager()));
drop policy if exists pm_docs_delete on storage.objects;
create policy pm_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'pm-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.pm_is_manager()));

-- ============================================================
-- 11. GRANTs (PostgREST)
-- ============================================================
grant select, insert, update, delete on public.pm_profiles  to authenticated;
grant select, insert, update, delete on public.pm_reports   to authenticated;
grant select, insert, update, delete on public.pm_documents to authenticated;
grant select, insert, update, delete on public.pm_rakordime to authenticated;
grant select on public.v_pm_weekly, public.v_pm_monthly, public.v_pm_missing to authenticated;
