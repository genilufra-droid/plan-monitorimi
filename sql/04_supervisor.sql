-- ============================================================
-- FAZA 3 — MBIKËQYRËSI AUTOMATIK, KUJTESAT (SMS) DHE RIVENDOSJA
-- Ekzekutoje pas 01_schema.sql dhe 03_features.sql (idempotent).
-- Supabase → SQL Editor → New query → Run.
-- ============================================================

-- ---------- 0. Zgjerimi për fjalëkalime (bcrypt) ----------
create extension if not exists pgcrypto with schema extensions;

-- ---------- 1. TELEFONI I PUNONJËSIT (për SMS) ----------
alter table public.pm_profiles add column if not exists phone text default '';

-- ---------- 2. PYETJET «Çka u bë me këtë detyrë?» ----------
create table if not exists public.pm_questions (
  id            text primary key,
  employee_id   uuid not null references public.pm_profiles(id) on delete cascade,
  week_start    date not null,
  kind          text not null,           -- task_late / task_work / task_plan / report_missing
  task_index    int,
  task_name     text default '',
  status        text not null default 'open' check (status in ('open','answered')),
  answer_kind   text,                    -- done / work / postponed / notneeded
  answer_note   text default '',
  created_at    timestamptz not null default now(),
  answered_at   timestamptz
);
create index if not exists pm_questions_emp_status on public.pm_questions (employee_id, status);
create index if not exists pm_questions_week on public.pm_questions (week_start desc);

-- ---------- 3. KUJTESAT / NJOFTIMET ----------
create table if not exists public.pm_notifications (
  id            text primary key,
  employee_id   uuid references public.pm_profiles(id) on delete cascade,
  employee_name text default '',
  channel       text not null default 'sms' check (channel in ('sms','email')),
  kind          text default 'digest',
  to_phone      text default '',
  message       text not null,
  status        text not null default 'pritje',   -- pritje / radhe / derguar / demo / gabim
  provider      text default '',
  error         text default '',
  dedupe        text unique,                      -- 1 mesazh / ditë / temë
  day           date,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);
create index if not exists pm_notifications_day on public.pm_notifications (day desc);
create index if not exists pm_notifications_emp on public.pm_notifications (employee_id, created_at desc);

-- ---------- 4. CILËSIMET (orari i qetësisë, endpoint-i) ----------
create table if not exists public.pm_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- 5. KODET E RIVENDOSJES (nga menaxheri) ----------
create table if not exists public.pm_reset_codes (
  email      text primary key,
  code       text not null,
  attempts   int not null default 0,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now()
);

-- ---------- 6. RLS ----------
alter table public.pm_questions     enable row level security;
alter table public.pm_notifications enable row level security;
alter table public.pm_settings      enable row level security;
alter table public.pm_reset_codes   enable row level security;  -- vetëm funksionet, pa politika

drop policy if exists pm_questions_select on public.pm_questions;
create policy pm_questions_select on public.pm_questions for select to authenticated
  using (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_questions_insert on public.pm_questions;
create policy pm_questions_insert on public.pm_questions for insert to authenticated
  with check (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_questions_update on public.pm_questions;
create policy pm_questions_update on public.pm_questions for update to authenticated
  using (employee_id = auth.uid() or public.pm_is_manager())
  with check (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_questions_delete on public.pm_questions;
create policy pm_questions_delete on public.pm_questions for delete to authenticated
  using (public.pm_is_manager());

drop policy if exists pm_notifications_select on public.pm_notifications;
create policy pm_notifications_select on public.pm_notifications for select to authenticated
  using (employee_id = auth.uid() or public.pm_is_manager());
drop policy if exists pm_notifications_insert on public.pm_notifications;
create policy pm_notifications_insert on public.pm_notifications for insert to authenticated
  with check (public.pm_is_manager());
drop policy if exists pm_notifications_update on public.pm_notifications;
create policy pm_notifications_update on public.pm_notifications for update to authenticated
  using (public.pm_is_manager()) with check (public.pm_is_manager());
drop policy if exists pm_notifications_delete on public.pm_notifications;
create policy pm_notifications_delete on public.pm_notifications for delete to authenticated
  using (public.pm_is_manager());

drop policy if exists pm_settings_select on public.pm_settings;
create policy pm_settings_select on public.pm_settings for select to authenticated using (true);
drop policy if exists pm_settings_upsert on public.pm_settings;
create policy pm_settings_upsert on public.pm_settings for insert to authenticated
  with check (public.pm_is_manager());
drop policy if exists pm_settings_update on public.pm_settings;
create policy pm_settings_update on public.pm_settings for update to authenticated
  using (public.pm_is_manager()) with check (public.pm_is_manager());

grant select, insert, update, delete on public.pm_questions     to authenticated;
grant select, insert, update, delete on public.pm_notifications to authenticated;
grant select, insert, update on public.pm_settings              to authenticated;

-- ============================================================
-- 7. RIVENDOSJA E FJALËKALIMIT
-- ============================================================

-- 7a. Menaxheri gjeneron kod 6-shifror për një email (vlen 24 orë)
create or replace function public.pm_admin_code(p_email text)
returns text
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_email text := lower(trim(p_email));
  v_code  text;
begin
  if not public.pm_is_manager() then
    raise exception 'Vetëm menaxheri mund të japë kod rivendosjeje.';
  end if;
  if not exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Nuk ka llogari me këtë email.';
  end if;
  v_code := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');
  insert into public.pm_reset_codes (email, code, attempts, expires_at)
  values (v_email, v_code, 0, now() + interval '24 hours')
  on conflict (email) do update
    set code = excluded.code, attempts = 0, expires_at = excluded.expires_at, created_at = now();
  return v_code;
end $$;

-- 7b. Kontrolli i kodit (përdoret në hapin 2 të rivendosjes)
create or replace function public.pm_check_code(p_email text, p_code text)
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_rec public.pm_reset_codes;
begin
  select * into v_rec from public.pm_reset_codes where email = lower(trim(p_email));
  if v_rec.email is null then return false; end if;
  if v_rec.expires_at < now() then return false; end if;
  if v_rec.attempts >= 8 then return false; end if;
  if v_rec.code <> trim(p_code) then
    update public.pm_reset_codes set attempts = attempts + 1 where email = v_rec.email;
    return false;
  end if;
  return true;
end $$;

-- 7c. Vendosja e fjalëkalimit të re me kod (pa sesion)
create or replace function public.pm_set_password_with_code(p_email text, p_code text, p_new_password text)
returns boolean
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_email text := lower(trim(p_email));
  v_rec public.pm_reset_codes;
begin
  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'Fjalëkalimi duhet të ketë të paktën 6 karaktere.';
  end if;
  select * into v_rec from public.pm_reset_codes where email = v_email;
  if v_rec.email is null or v_rec.expires_at < now() or v_rec.code <> trim(p_code) then
    return false;
  end if;
  update auth.users
     set encrypted_password = crypt(p_new_password, gen_salt('bf')),
         updated_at = now()
   where lower(email) = v_email;
  delete from public.pm_reset_codes where email = v_email;
  return true;
end $$;

revoke all on function public.pm_admin_code(text) from anon;
grant execute on function public.pm_admin_code(text) to authenticated;
grant execute on function public.pm_check_code(text, text) to anon, authenticated;
grant execute on function public.pm_set_password_with_code(text, text, text) to anon, authenticated;

-- ============================================================
-- 8. SKANIMI AUTOMATIK (alternativë server-side, nëse s'përdoret
--    Edge Function supervisor-scan). Krijon pyetjet që mungojnë.
-- ============================================================
create or replace function public.pm_scan_questions(p_week_start date default null)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_week date := coalesce(p_week_start, date_trunc('week', current_date)::date);
  v_count int := 0;
  r record;
  t record;
begin
  for r in
    select rep.employee_id, rep.week_start, rep.data
      from public.pm_reports rep
     where rep.week_start = v_week
  loop
    -- data->'week'->'name' është objekt {"0":"…","1":"…"}, prandaj përdorim jsonb_each
    for t in
      select (kv.key)::int as idx,
             (kv.value #>> '{}') as name,
             coalesce((r.data->'week'->'status'->kv.key) #>> '{}', 'plan') as status
        from jsonb_each(coalesce(r.data->'week'->'name', '{}'::jsonb)) as kv
       where coalesce(kv.value #>> '{}', '') <> ''
    loop
      if t.status in ('late','work','plan') then
        insert into public.pm_questions (id, employee_id, week_start, kind, task_index, task_name)
        values ('q-' || r.employee_id || '-' || r.week_start || '-' ||
                case t.status when 'late' then 'task_late' when 'work' then 'task_work' else 'task_plan' end ||
                '-' || t.idx,
                r.employee_id, r.week_start,
                case t.status when 'late' then 'task_late' when 'work' then 'task_work' else 'task_plan' end,
                t.idx, t.name)
        on conflict (id) do nothing;
        if found then v_count := v_count + 1; end if;
      end if;
    end loop;
  end loop;
  return v_count;
end $$;

grant execute on function public.pm_scan_questions(date) to authenticated;

-- ============================================================
-- 9. REALTIME për kujtesat (paneli i menaxherit rifreskohet vetë)
-- ============================================================
do $$ begin
  alter publication supabase_realtime add table public.pm_questions;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.pm_notifications;
exception when duplicate_object then null; end $$;
alter table public.pm_questions replica identity full;
alter table public.pm_notifications replica identity full;
