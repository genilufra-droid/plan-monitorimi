# Plan Monitorimi & Raportimi i Punës — Sistem Online

Sistem live: **punonjësi** plotëson planin/raportin online (rubrikat A–E) dhe e dërgon te menaxheri · **menaxheri/shefi** sheh raporte **ditore / javore / mujore** për çdo punonjës dhe krijon **AKT RAKORDIMI** kundrejt punës dhe dokumenteve.

Stack: **HTML/CSS/JS statik** → GitHub Pages · **Supabase** (Postgres + Auth + Storage) · pa korniza/build.

---

## ⚡ GJENDJA: SUPABASE ËSHTË LIVE ✅

Projekti `Plani i Punes` (`nuusjftwqadjymgiqyqn.supabase.co`, eu-west-1) është plotësisht i konfiguruar dhe i testuar:
- ✅ Skema u aplikua: tabelat `pm_profiles · pm_reports · pm_documents · pm_rakordime` + RLS (13 politika) + pamjet `v_pm_weekly / v_pm_monthly / v_pm_missing`
- ✅ Skovi Storage privat `pm-documents` u krijua
- ✅ Llogaritë demo u krijuan **dhe u konfirmuan**: `punonjes@demo.al` / `demo123` · `menaxher@demo.al` / `demo123`
- ✅ Profilet u regjistruan (Elira Hoxha → punonjes, Artur Shehu → menaxher)
- ✅ Test i plotë publik: employee sheh vetëm veten; menaxheri sheh ekipin; krijoi→lexoi→fshiu raport test (DB e pastër, zero të dhëna provë)

### Mbeti vetëm publikimi në GitHub Pages (3 hapa, ~2 minuta)
1. Krijo një repo (p.sh. `plan-monitorimi`) në organizatën/llogarinë tënde GitHub.
2. Ngarko **të gjithë përmbajtjen e kësaj dosjeje** në rrënjë të repo-s (Add file → Upload files → commit).
3. Repo → **Settings → Pages → Source: Deploy from a branch → `main` / (root)** → Save. Pas ~1 minute live te `https://<organizata>.github.io/plan-monitorimi/`
   - (Opsionale) Supabase → Authentication → URL Configuration → Site URL = atë adresë.

Pastaj hap faqen → hyr si menaxher → butona gati. URL-ja e faqes mund të shpërndahet lirshëm — çelësi i përdorur është publishable (publik me projektim).

---

## 1. Çfarë bën sistemi

### Punonjësi (roli `punonjes`)
- Plotëson rubrikat **A** (plani javor, ✓ për çdo ditë) · **B** (punët mujore — ditët 7/14/21/28) · **C** (KPI) · **D** (raporti javor, 6 pyetje) · **E** (nënshkrim).
- Ruajtje automatike si draft; butoni **«Dërgo raportin»** → `status = derguar`.
- Ngarkon **dokumente** te skovi privat `pm-documents` (fatura, orë, dëshmi).

### Menaxheri (roli `menaxher`)
- **Panel**: punonjës, raporte të dërguara/javë, realizimi mesatar, vonesat; kush s'ka dërguar shënohet me të kuqe.
- Për çdo punonjës, 3 skeda: **Raport ditor** (✓ ditë-për-ditë) · **Raport javor** (metrikë + KPI) · **Raport mujor** (javë-pas-jave + grafik).
- **Akt Rakordimi**: periudha · dokumentet e verifikuara · gjetje të plotësuara automatikisht nga raporti · vlerësim 1–5 · vendim (miratim / me vërejtje / detyrë korrigjuese) · nënshkrimet → ruhet te `pm_rakordime` dhe printohet si dokument zyrtar (Save as PDF).

## 2. Struktura e databazës (gjenerohet nga `sql/01_schema.sql`)

| Tabela / Pamja | Qëllimi |
|---|---|
| `pm_profiles` | Emri, pozicioni, sektori, `role` (`punonjes`/`menaxher`) |
| `pm_reports` | 1 rresht për punonjës × javë; `data jsonb` = e gjithë fletja A–E + kolonat metrike (`done_tasks`, `week_pct`, `checkpoints`, `days_active`…) |
| `pm_documents` | Meta të dokumenteve (skedarët → Storage, skovi `pm-documents`) |
| `pm_rakordime` | Aktet: perioda, score, vendimi, konkluzioni, njohja e punonjësit |
| `v_pm_weekly` / `v_pm_monthly` / `v_pm_missing` | Raporte menaxheriale gati + lista e mungesave |
| RLS | Punonjësi vetëm rreshtat e veta; menaxheri gjithë ekipin; roli nuk ndryshohet nga vetja; Storage privat |

## 3. Shënime sigurie

- Çelësi në `js/config.js` është **publishable** — publik me projektim; të gjitha lejet vendosen nga RLS.
- **Asnjëherë** çelësin `service_role` / secret në frontend ose te GitHub.
- Krijimi i llogarive qëllimisht NUK ka UI — vetëm administratori i krijon (pasi nuk duam hyrje të pakontrolluar).
- Backup: Supabase bën backup ditor në planin Pro; plani falas ruan 7 ditë. Eksportoje `pm_reports` periodikisht (Table Editor → Export CSV).

## 4. Struktura e skedarëve

```
index.html            — faqja e vetme (login + punonjësi + menaxheri)
css/app.css           — stilet (ekrani + print A4)
js/config.js          — URL + çelësi PUBLISHABLE i Supabase (tashmë e lidhur)
js/sb.js              — klient minimal Supabase (Auth + REST + Storage)
js/demo-data.js       — të dhëna mostër për provë (?demo=1 në URL e aktivizon edhe pa Supabase)
js/app.js             — logjika: hyrja, A–E, ruajtja, dashboard-i, akti
sql/01_schema.sql     — tabelat + RLS + pamjet + skovi (hapi 2)
sql/02_seed_demo.sql  — profilet e llogarive demo (hapi 3)
```

## 5. Modi demo (offline, për prezantime pa rrjet)

Shto `?demo=1` në URL → llogaritë `punonjes@demo.al` / `menaxher@demo.al` (fjalëkalimi `demo123`) funksionojnë pa server, me 3 punonjës × 6 javë të dhëna mostër, dhe gjithçka ruhet në shfletues. Modusi demo aktivizohet automatikisht kur `config.js` është bosh.

## 6. Kufijtë & hapat e radhës

- Nuk ka ende nënshkrim digjital në akt (checkbox + firmë në print) → DocuSign/Adobe Sign ose nënshkrim me imazh.
- Nuk ka ende njoftime për raporte munguese → Edge Functions + cron + email/WhatsApp.
- Për >50 përdorues aktivë rekomandohet Supabase Pro.
- Eksport Excel nga paneli (në krah të «Printo / PDF») mund të shtohet lehtë.
