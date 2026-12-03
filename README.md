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

### Publikuar në GitHub Pages ✅
Live te `https://genilufra-droid.github.io/plan-monitorimi/` (branch `main`, root). Për përditësim: ngarko dosjen e re te repo → Pages rifreskohet vetë për 1–2 minuta.

<details><summary>Si u publikua (për referencë)</summary>
1. Krijo një repo (p.sh. `plan-monitorimi`) në organizatën/llogarinë tënde GitHub.
2. Ngarko **të gjithë përmbajtjen e kësaj dosjeje** në rrënjë të repo-s (Add file → Upload files → commit).
3. Repo → **Settings → Pages → Source: Deploy from a branch → `main` / (root)** → Save. Pas ~1 minute live te `https://<organizata>.github.io/plan-monitorimi/`
   - (Opsionale) Supabase → Authentication → URL Configuration → Site URL = atë adresë.

</details>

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

## 2bis. FAZA 2 — «Pa lodhje» ✅ (live në server)

- **Regjistrim vetë-shërbim**: skedat **Hyrje / Regjistrim** në login; Emri · Pozicioni (me sugjerime nga katalogu) · Sektori; profili krijohet automatikisht në `pm_profiles` (trigger `pm_on_auth_user_created`, rol `punonjes`).
- **Katalogu i punëve** (`pm_lookup`): zërat (detyra javore / punë mujore / KPI) ndahen për gjithë ekipin; «＋ Te forma» e fut zërin direkt në forma; «Shto» shton zë të ri në katalog + formë (vetëm menaxheri mund ta fshijë nga katalogu).
- **«⧉ Kopjo javën e kaluar»**: ngarkon raportin e javës paraprake në format — kryerjet rifiltojnë nga e para (status=plan, ditët pastrohen), vetëm tekset dhe lista e punëve kopjohen.
- **Sinkronizim i menjëhershëm (Supabase Realtime / WebSocket)** te paneli i menaxherit: sapo ndonjë punonjës ruan/dërgon, ekipi rifreskohet vetë (me debounce 0.8s); polling 25s mbetet si rrjet sigurie. `pm_reports · pm_rakordime · pm_audit_log` janë në publication `supabase_realtime` me `REPLICA IDENTITY FULL`.
- **Çdo gjurmë në server** (`pm_audit_log` + trigger-et `pm_audit` në `pm_reports · pm_rakordime · pm_documents · pm_profiles · pm_lookup`): kush, çfarë, kur, detajet; e lexueshme vetëm nga menaxheri («🔍 Gjurmët e sistemit»); **e pamodifikueshme nga klientet** (RLS pa UPDATE/DELETE).
- Modal demo: gjithë këto funksionojnë edhe pa server (`?demo=1`) me localStorage.

## 3. Shënime sigurie

- Çelësi në `js/config.js` është **publishable** — publik me projektim; të gjitha lejet vendosen nga RLS.
- **Asnjëherë** çelësin `service_role` / secret në frontend ose te GitHub.
- Vetë-regjistrimi është aktiv (skedat «Hyrje / Regjistrim»): profili në `pm_profiles` krijohet automatikisht me trigger në server; roli gjithmonë `punonjes` — promovimi në `menaxher` vetëm nga ana e serverit (SQL).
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
sql/03_features.sql   — FAZA 2: pm_lookup · trigger regjistrimi · pm_audit_log + trigger-et
```

## 5. Modi demo (offline, për prezantime pa rrjet)

Shto `?demo=1` në URL → llogaritë `punonjes@demo.al` / `menaxher@demo.al` (fjalëkalimi `demo123`) funksionojnë pa server, me 3 punonjës × 6 javë të dhëna mostër, dhe gjithçka ruhet në shfletues. Modusi demo aktivizohet automatikisht kur `config.js` është bosh.

## 5bis. FAZA 3 — MBIKËQYRËSI AUTOMATIK, KUJTESAT & RIVENDOSJA ✅

### Rivendosja e fjalëkalimit (pa menaxher)
Në kartën e hyrjes: **«Harruat fjalëkalimin? Rivendoseni këtu»** → 3 hapa:
1. Email + zgjedhja **Kod me e-mail** ose **Link me e-mail**
2. Fusha e kodit 6-shifror (vetëm numra) → «Verifiko kodin»
3. Fjalëkalim i re + përsëritje → «Ruaj fjalëkalimin»

Në demo kodi është **123456**. Lidhja e rikthimit (`#access_token=…&type=recovery`) hap direkt hapin 3.
Menaxheri, për raste pa email, jep kod nga **Kujtesat (SMS) → kolona Rivendosja → «Kod»** (RPC `pm_admin_code`, vlen 24 orë);
«Email» i dërgon punonjësit lidhjen e rivendosjes.

### Shto / fshi rreshta në plan
Poshtë çdo tabele ka buton **«＋ Shto detyrë»**, **«＋ Shto punë mujore»**, **«＋ Shto tregues KPI»**: shton rresht bosh (deri 10), fokuson emrin, aktivizohet vetëm kur rreshtat e mëparshëm kanë emër. Çdo rresht ka **✕** me konfirmim; rreshtat pas tij zhvendosen saktë dhe totalet rillogariten. Kur raporti është dërguar, shtimi/fshirja çaktivizohet.

### «Çka u bë me këtë detyrë?»
Motori (`js/rem-core.js`) kontrollon çdo detyrë të pa kryer dhe krijon një pyetje të vetme për secilën:
- 🔔 në krye të faqes tregon numrin e kujtesave;
- kartela **«Hapi tjetër»** nën rubrikën E: «Ke N detyra pa kryer — Çka u bë?»;
- përgjigjja me 4 zgjedhje — **Përfundova / Në punë / U shty / Nuk ishte e nevojshme** — përditëson menjëherë statusin (dhe ditën) në plan, plus shënim të lirë.

### Paneli i menaxherit — 3 butona të rinj
- **🛡 Monitorimi automatik**: risk 0–100 për çdo punonjës, lista e rasteve me filtra (Pa raport / Me vonesë / Në punë / Nuk e filloi / Draft), «Skano tani», «Shkruaj» (SMS).
- **📊 Raporti javor automatik**: përmbledhje, tabelë për punonjës, narrativë në shqip, **Printo** dhe **Shkarko Excel (.csv)**.
- **📨 Kujtesat (SMS)** — *këtu konfigurohen kujtesat*:
  - numri i telefonit i çdo punonjësi (ruhet te `pm_profiles.phone`);
  - orari i qetësisë (21:00–07:00) dhe ora e përmbledhjes;
  - adresa e funksionit `send-sms` (opsionale);
  - **«Dërgo kujtesat»** → një mesazh/ditë/punonjës, pa dublikata, me status **dërguar / demo / në pritje / në radhë / gabim**;
  - pa adresë funksioni, shfaqet lidhja **sms:+355…** për dërgim manual nga telefoni.
- **Mbrojtja nga harresa**: detyrat e pa kryer të javës së kaluar kopjohen në javën e re me prefiks **↻** (max 10 rreshta, një herë).

### Skedarë të rinj
```
js/rem-core.js                 — motori: risk, sinjalizime, pyetje, mesazhe, orar qetësie
js/reminders.js                — UI: 🔔, «Çka u bë», monitorimi, raporti automatik, kujtesat
js/reset.js                    — rivendosja e fjalëkalimit (kod / link / kod menaxheri)
sql/04_supervisor.sql          — pm_questions, pm_notifications, pm_settings, pm_reset_codes + RPC
tsupabase/functions/send-sms    — dërgimi real i SMS (Twilio / Vonage)
supabase/functions/supervisor-scan — skanim automatik çdo 15 min (pg_cron)
```
Hapi në server: ekzekuto `sql/04_supervisor.sql`, pastaj `supabase functions deploy send-sms` dhe `supervisor-scan`.

## 6. Kufijtë & hapat e radhës

- Nuk ka ende nënshkrim digjital në akt (checkbox + firmë në print) → DocuSign/Adobe Sign ose nënshkrim me imazh.
- SMS-t dërgohen vetëm nga Edge Function; në demo statusi është «demo» dhe asgjë nuk niset.
- Njoftimet me email për menaxherin mund të shtohen mbi të njëjtin regjistër `pm_notifications`.
- Për >50 përdorues aktivë rekomandohet Supabase Pro.
- Eksport Excel nga paneli (në krah të «Printo / PDF») mund të shtohet lehtë.
