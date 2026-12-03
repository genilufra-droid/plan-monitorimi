-- ============================================================
-- LIVE SEED — PROFILET E LLOGARIVE DEMO-TUAJA
-- Llogaritë janë krijuar tashmë (2026-11-28) në projektin tuaj:
--   punonjes@demo.al  → UUID b4325c89-a6b4-4839-8e3a-3206a5d506a2
--   menaxher@demo.al  → UUID a05e08b7-991b-4718-99da-cb0a29769bb2
--
-- HAPI PRAPAKONFIRMUAR: projekti yt kërkon "email confirmation".
-- Para se të hyjnë me këto llogari: Dashboard → Authentication →
-- Users → kliko secilin nga dy përdoruesit → "Confirm user".
-- (Ose fshiji dhe rikrijo me "Add user" + "Auto Confirm User" ✓)
--
-- Pas skemës (sql/01_schema.sql), ekzekutoje këtë skedar në SQL Editor:
-- ============================================================

insert into public.pm_profiles (id, full_name, position, sector, role)
values
  ('b4325c89-a6b4-4839-8e3a-3206a5d506a2', 'Elira Hoxha', 'Kontabiliste', 'Financa', 'punonjes'),
  ('a05e08b7-991b-4718-99da-cb0a29769bb2', 'Artur Shehu', 'Shef Sektori',  'Drejtimi', 'menaxher')
on conflict (id) do update set
  full_name = excluded.full_name,
  position  = excluded.position,
  sector    = excluded.sector,
  role      = excluded.role;

-- Kontrollo:
-- select id, full_name, role from public.pm_profiles;
-- Shto staf real më vonë: krijo përdoruesin te Authentication → Users,
-- pastaj INSERT me role = 'punonjes' (menaxher vetëm me SQL Editor).
