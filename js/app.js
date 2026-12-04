/* ============================================================
   PLAN MONITORIMI — aplikacioni (prototip)
   Role: punonjes (plotëson planin/raportin online) ·
         menaxher (sheh dashboard-in, raporte ditore/javore/mujore
                   dhe krijon AKT RAKORDIMI)
   Modi DEMO (offline) aktivizohet kur Supabase nuk është
   konfiguruar ose me ?demo=1 në URL.
   ============================================================ */
(function () {
  "use strict";
  var D = window.PM_DEMO, CFG = window.PM_CONFIG || {};
  var U = window.PM_UTIL;
  if (!U) throw new Error("PM_UTIL mungon — kontrollo js/pm-util.js në index.html");
  function qs(s, c) { return (c || document).querySelector(s); }
  function qsa(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]); }); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  function toast(msg) { var t = qs("#toast"); t.textContent = msg; t.classList.add("show"); setTimeout(function () { t.classList.remove("show"); }, 2600); }

  var BASE_TASKS = [
    { name: "Posta bankës (dorëzimi)", prio: "lart" },
    { name: "Mbyllja e javës (raporti)", prio: "lart" },
    { name: "Rakordim i orëve / bloqe", prio: "mes" },
    { name: "Kontroll i dokumentacionit", prio: "ulet" },
    { name: "Komunikim me klientët", prio: "mes" }
  ];
  var MONTH_DEFAULT = ["Shpërndarja e pagave", "Qira — Skënder Peqini", "Energji elektrike — Skënder Peqini", "Rakordim i karburantit", "Faturat mujore (Mireli)"];
  var KPI_DEFAULT = [
    { name: "Fatura të regjistruara në afat", target: "40" },
    { name: "Pagesa pa devijime", target: "15" },
    { name: "Mbulimi i punës së planifikuar", target: "100%" }
  ];
  var PRIO = [["lart", "E lartë", "prio-lart"], ["mes", "Mes", "prio-mes"], ["ulet", "E ulët", "prio-ulet"]];
  var STAT = [["plan", "Të planifikuar", "st-plan"], ["work", "Në punë", "st-work"], ["done", "E kryer", "st-done"], ["late", "Me vonesë", "st-late"], ["na", "Jo e nevojshme", "st-na"]];
  var DAY_NAMES = ["E Hënë", "E Martë", "E Mërkurë", "E Enjte", "E Premte", "E Shtunë", "E Diel"];

  var state = {
    demo: (!window.SB.isConfigured()) || /[?&]demo=1/.test(location.search),
    session: null, profile: null, view: null,
    weekStart: U.mondayOf(new Date()),
    store: null, reportStatus: "draft", reportVersion: 0, detailReport: null, overview: null,
    employees: [], reports: [], rakordime: [],
    weekFilter: U.mondayOf(new Date()),
    selectedEmployeeId: null, tab: "javore",
    signupMode: false, catalogCat: "detyre_javore", _sig: null, pollTimer: null, _rt: null
  };
  if (state.demo) D.ensureSeed();

  /* ============================================================
     AUTH
     ============================================================ */
  function showLogin(msg) {
    qs("#appShell").hidden = true;
    qs("#loginView").hidden = false;
    qs("#loginErr").textContent = msg || "";
    qs("#demoBox").style.display = state.demo ? "block" : "none";
  }
  function showApp() {
    setSignupMode(false);
    qs("#loginView").hidden = true;
    qs("#appShell").hidden = false;
    qs("#modeBanner").classList.toggle("show", state.demo);
    var p = state.profile;
    qs("#uName").textContent = p.full_name;
    qs("#uRole").textContent = p.role === "menaxher" ? "Menaxher / Shef" : "Punonjës";
    qs("#uAvatar").textContent = p.full_name.split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    state.view = p.role === "menaxher" ? "manager" : "employee";
    qs("#viewEmployee").hidden = state.view !== "employee";
    qs("#viewManager").hidden = state.view !== "manager";
    if (window.PM_REM) window.PM_REM.init({ state: state, render: renderForm, persist: persistReport, toast: toast });
    if (state.view === "employee") { qs("#weekPick").value = state.weekStart; loadReport(); }
    else { qs("#mWeekPick").value = state.weekFilter; loadManager(); }
  }
  window.addEventListener("beforeunload", function (ev) {
    if (saver.pending() || saver.hasConflict(reportIdentity())) {
      ev.preventDefault(); ev.returnValue = ""; return "";
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && saver.pending()) saver.flush(); // best-effort kur fshihet skeda
  });
  async function boot() {
    if (state.demo) {
      try { state.session = JSON.parse(localStorage.getItem("pm_demo_session") || "null"); } catch (e) { state.session = null; }
      if (state.session) { state.profile = state.session.profile; showApp(); return; }
      showLogin(); return;
    }
    var s = window.SB.getSession();
    if (!s) { showLogin(); return; }
    try {
      var rows = await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(s.user.id) + "&select=*");
      if (!rows || !rows.length) { showLogin("Profili juaj nuk ekziston në pm_profiles — kërko administratorin."); return; }
      state.session = s; state.profile = rows[0]; showApp();
    } catch (e) { showLogin("Lidhja me Supabase dështoi: " + e.message); }
  }
  function recordAudit(action, table, details) {
    if (!state.demo) return; // modal reali: regjistrimi bëhet automatikisht në server (trigger)
    D.auditAdd({ actor_email: (state.session && state.session.user && state.session.user.email) || "demo", action: action, table_name: table, details: details || {} });
  }
  function setSignupMode(on) {
    state.signupMode = !!on;
    qs("#tabLogin").classList.toggle("on", !state.signupMode);
    qs("#tabSignup").classList.toggle("on", state.signupMode);
    qs("#signupFields").hidden = !state.signupMode;
    qs("#btnLogin").textContent = state.signupMode ? "Krijo llogarinë" : "Hyr në sistem";
    qs("#loginErr").textContent = "";
    var n = qs("#signupNote"); n.hidden = true; n.textContent = "";
  }
  qs("#tabLogin").addEventListener("click", function () { setSignupMode(false); });
  qs("#tabSignup").addEventListener("click", function () { setSignupMode(true); });
  function fillSuggestions() {
    if (!D.lookupAll) return;
    var poss = D.lookupAll().filter(function (x) { return x.category === "pozicion"; }).map(function (x) { return x.label; });
    var secs = D.lookupAll().filter(function (x) { return x.category === "sektor"; }).map(function (x) { return x.label; });
    qs("#posSuggest").innerHTML = poss.map(function (p) { return "<option value=\"" + esc(p) + "\">"; }).join("");
    qs("#sectorSuggest").innerHTML = secs.map(function (p) { return "<option value=\"" + esc(p) + "\">"; }).join("");
  }
  fillSuggestions();

  async function handleLogin(email, pass) {
    if (state.demo) {
      var r = D.signInDemo(email, pass);
      if (!r) throw new Error("Kredenciale të gabuara. (punonjes@demo.al / demo123 ose menaxher@demo.al / demo123)");
      localStorage.setItem("pm_demo_session", JSON.stringify(r));
      state.session = r; state.profile = r.profile;
    } else {
      var s = await window.SB.signIn(email, pass);
      var rows = await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(s.user.id) + "&select=*");
      if (!rows || !rows.length) {
        for (var i = 0; i < 3 && (!rows || !rows.length); i++) { // prit pak — profili krijohet me trigger
          await new Promise(function (res) { setTimeout(res, 700); });
          rows = await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(s.user.id) + "&select=*");
        }
      }
      if (!rows || !rows.length) throw new Error("Profili nuk u krijua akoma — rifresko pas pak ose kërko administratorin.");
      state.session = s; state.profile = rows[0];
    }
  }
  async function handleSignup(email, pass) {
    var fullName = qs("#fName").value.trim(), position = qs("#fPos").value.trim(), sector = qs("#fSector").value.trim();
    if (!fullName) throw new Error("Shkruaj emrin dhe mbiemrin.");
    if (pass.length < 6) throw new Error("Fjalëkalimi duhet të ketë të paktën 6 karaktere.");
    if (state.demo) {
      var em = email.trim().toLowerCase();
      var taken = D.USERS.some(function (u) { return u.email.toLowerCase() === em; }) ||
                  (D.customEmails ? D.customEmails() : []).some(function (x) { return x === em; });
      if (taken) throw new Error("Ky email është i regjistruar tashmë — hyr me «Hyrje».");
      var profile = { id: "demo-custom-" + Date.now(), full_name: fullName, position: position, sector: sector, role: "punonjes" };
      D.signupDemo(email, pass, profile);
      var r = { demo: true, user: { id: profile.id, email: email.toLowerCase() }, profile: profile };
      localStorage.setItem("pm_demo_session", JSON.stringify(r));
      state.session = r; state.profile = r.profile;
      recordAudit("REGJISTRIM", "pm_profiles", { full_name: fullName, role: "punonjes" });
      return "auto";
    }
    var body = await window.SB.signUp(email, pass, { full_name: fullName, position: position, sector: sector });
    recordAudit("REGJISTRIM", "pm_profiles", { full_name: fullName, role: "punonjes" });
    if (body && body.session) { // konfirmimi i emailit është i çaktivizuar — hyr direkt
      state.session = { access_token: body.session.access_token, refresh_token: body.session.refresh_token, user: body.user };
      try { window.SB.saveSession(state.session); } catch (e) {} // ruhet në të njëjtin çelës si signIn-i normal
      var rows = await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(body.user.id) + "&select=*");
      if (rows && rows.length) state.profile = rows[0];
      else state.profile = { id: body.user.id, full_name: fullName, position: position, sector: sector, role: "punonjes" };
      return "auto";
    }
    return "confirm";
  }
  qs("#loginForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var email = qs("#fEmail").value, pass = qs("#fPass").value, btn = qs("#btnLogin");
    btn.disabled = true; qs("#loginErr").textContent = "";
    try {
      if (state.signupMode) {
        var res = await handleSignup(email, pass);
        if (res === "auto") { showApp(); }
        else {
          var n = qs("#signupNote");
          n.textContent = "✓ Llogaria u krijua! Kontrollo email-in (dhe dosjen Spam) për të konfirmuar llogarinë, pastaj hyr me «Hyrje».";
          n.hidden = false; setSignupMode(false);
        }
      } else {
        await handleLogin(email, pass);
        showApp();
      }
    } catch (e) { qs("#loginErr").textContent = e.message; }
    btn.disabled = false;
  });
  var _bell = qs("#btnBell");
  if (_bell) _bell.addEventListener("click", function () { if (window.PM_REM) window.PM_REM.openQuestions(); });
  qs("#btnLogout").addEventListener("click", async function () {
    if (saver.pending()) {
      setSaveIndicator("saving");
      var fl = await saver.flush();
      if (!fl.ok && !confirm("Drafti nuk u ruajt në server. Të dalësh gjithsesi?")) return;
    }
    clearInterval(state.pollTimer); stopManagerRealtime();
    if (state.demo) localStorage.removeItem("pm_demo_session"); else await window.SB.signOut();
    state.session = null; state.profile = null; showLogin();
  });

  /* ============================================================
     RUAJTJA E RAPORTIT (demo + real)
     ============================================================ */
  function emptyStore() {
    return { texts: {}, week: { name: {}, prio: {}, status: {}, days: {}, notes: {}, due: {}, autoLate: {} }, month: { name: {}, ms: {}, status: {}, notes: {} }, kpi: { name: {}, target: {}, actual: {}, status: {}, comments: {} } };
  }
  function demoReports() { try { return JSON.parse(localStorage.getItem("pm_demo_reports") || "[]"); } catch (e) { return []; } }
  function demoRakordime() { try { return JSON.parse(localStorage.getItem("pm_demo_rakordime") || "[]"); } catch (e) { return []; } }
  function demoDocs() { try { return JSON.parse(localStorage.getItem("pm_demo_docs") || "[]"); } catch (e) { return []; } }

  async function fetchReport(employeeId, weekStart) {
    if (state.demo) {
      var r = demoReports().filter(function (x) { return x.employee_id === employeeId && x.week_start === weekStart; })[0];
      return r || null;
    }
    var rows = await window.SB.rest("pm_reports?employee_id=eq." + encodeURIComponent(employeeId) + "&week_start=eq." + encodeURIComponent(weekStart) + "&select=*");
    return rows && rows[0] ? rows[0] : null;
  }
  /* Emrat e parazgjedhur (5 detyra / 5 punë / 3 KPI) bëhen pjesë e
     të dhënave — kështu mbikëqyrësi dhe menaxheri i shohin si detyra reale. */
  function materializeNames() {
    var s = state.store;
    ["week", "month", "kpi"].forEach(function (w) {
      var defs = w === "week" ? BASE_TASKS.map(function (x) { return x.name; })
        : w === "month" ? MONTH_DEFAULT
        : KPI_DEFAULT.map(function (x) { return x.name; });
      s[w] = s[w] || {};
      s[w].name = s[w].name || {};
      var n = D.rowCount(s, w);
      for (var i = 0; i < n; i++) {
        if (s[w].name[i] === undefined && defs[i]) s[w].name[i] = defs[i];
      }
    });
  }

  /* ============================================================
     A08 — RUAJTJA: identitet i lidhur, radhë e serializuar, version
     ============================================================ */
  function reportIdentity() { return String(state.profile && state.profile.id) + "|" + state.weekStart; }
  function buildPayload() {
    var weekNo = parseInt((state.store.texts && state.store.texts["m-java"]) || "0", 10);
    return {
      week_no: isNaN(weekNo) || !weekNo ? null : weekNo,
      periudha: (state.store.texts && state.store.texts["m-periudha"]) || "",
      data: state.store
    };
  }
  /* Shkruan një snapshot në demo (localStorage) ose në server (RPC).
     Serveri rillogarit metrikat dhe ruan versionin — klienti nuk i deklaron. */
  function demoPersist(weekStart, payload, status, baseVersion) {
    var all = demoReports(), idx = -1;
    for (var i = 0; i < all.length; i++) {
      if (all[i].employee_id === state.profile.id && all[i].week_start === weekStart) { idx = i; break; }
    }
    var stored = idx >= 0 && all[idx].version ? all[idx].version : null;
    if (baseVersion != null && stored != null && stored !== baseVersion) {
      throw new Error("PM_CONFLICT 409: raporti u ndryshua në një skedë/pajisje tjetër (version " + stored + ").");
    }
    var version = (stored || 0) + 1;
    var m = D.metricsOf(payload.data);
    var rec = {
      id: idx >= 0 ? all[idx].id : "demo-r-" + Date.now(),
      employee_id: state.profile.id, week_start: weekStart, week_no: payload.week_no,
      periudha: payload.periudha, status: status, data: payload.data, version: version,
      metrics: m, total_tasks: m.total, done_tasks: m.done, late_tasks: m.late,
      checkpoints: m.checkpoints, days_active: m.daysActive, week_pct: m.pct,
      created_at: idx >= 0 ? (all[idx].created_at || new Date().toISOString()) : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    if (idx >= 0) all[idx] = rec; else all.push(rec);
    localStorage.setItem("pm_demo_reports", JSON.stringify(all));
    return { version: version, status: status, metrics: m };
  }
  function saveSnapshot(identity, payload, baseVersion) {
    var weekStart = String(identity).split("|")[1];
    if (state.demo) {
      var out;
      try { out = demoPersist(weekStart, payload, "draft", baseVersion); }
      catch (e) {
        if (/PM_CONFLICT/.test(e && e.message || "")) { var ce = new Error(e.message); ce.conflict = true; throw ce; }
        throw e;
      }
      if (identity === reportIdentity()) { state.reportVersion = out.version; markAutosaved(); }
      return Promise.resolve({ version: out.version, status: out.status });
    }
    return window.SB.rpc("pm_save_report", {
      p_week_start: weekStart,
      p_data: payload.data,
      p_week_no: payload.week_no,
      p_periudha: payload.periudha,
      p_expected_version: baseVersion == null ? null : baseVersion
    }).then(function (r) {
      if (identity === reportIdentity()) { state.reportVersion = r.version; state.reportStatus = r.status; markAutosaved(); }
      return { version: r.version, status: r.status };
    }).catch(function (e) {
      var msg = e && e.message || String(e);
      if (/PM_CONFLICT/.test(msg)) { var err = new Error(msg); err.conflict = true; throw err; }
      throw e;
    });
  }
  var saver = window.PM_AUTOSAVE.create({
    delay: 1500,
    save: saveSnapshot,
    onState: function (st) {
      if (st.saving) setSaveIndicator("saving");
      else if (st.error && !st.error.conflict) setSaveIndicator("error");
      else if (autosavedOnce && !st.pending && !st.error && state.reportStatus === "draft") setSaveIndicator("saved", new Date());
    },
    onConflict: function (identity) {
      if (identity !== reportIdentity()) return;
      setSaveIndicator("conflict");
      toast("Raporti u ndryshua në pajisje tjetër — kliko treguesin për ta zgjidhur.");
    },
    onError: function (identity, err) {
      if (identity !== reportIdentity()) return;
      setSaveIndicator("error");
      toast("Ruajtja dështoi: " + (err.message || err) + " — puna mbetet në formular.");
    }
  });
  var autosavedOnce = false;
  function markAutosaved() { autosavedOnce = true; }
  function scheduleAutosave() {
    if (!state.store || !state.profile) return;
    saver.setIdentity(reportIdentity(), state.reportVersion);
    saver.schedule(reportIdentity(), buildPayload());
  }
  async function persistReport(status, silent) {
    if (!state.store) return false;
    materializeNames();
    var id = reportIdentity();
    saver.setIdentity(id, state.reportVersion);

    if (status === "derguar") {
      saver.schedule(id, buildPayload()); // snapshot i fundit para dorëzimit
      var flushed = await saver.flush();
      if (!flushed.ok) { toast("Dorëzimi u ndal: drafti nuk u ruajt ose ka konflikt."); return false; }
      try {
        if (state.demo) {
          var out = demoPersist(state.weekStart, buildPayload(), "derguar", state.reportVersion);
          state.reportVersion = out.version;
        } else {
          var r = await window.SB.rpc("pm_submit_report", {
            p_week_start: state.weekStart,
            p_data: buildPayload().data,
            p_week_no: buildPayload().week_no,
            p_periudha: buildPayload().periudha,
            p_expected_version: state.reportVersion
          });
          state.reportVersion = r.version;
        }
        state.reportStatus = "derguar";
        state.savedAt = new Date();
        setSaveIndicator("delivered", state.savedAt);
        renderForm(); // bllokon fushat menjëherë
        if (!silent) {
          recordAudit("DËRGOI RAPORTIN", "pm_reports", { week_start: state.weekStart, status: "derguar" });
          toast("Raporti u dërgua te menaxheri.");
        }
        return true;
      } catch (e) {
        setSaveIndicator("error");
        toast("Dorëzimi dështoi: " + e.message);
        return false;
      }
    }

    saver.schedule(id, buildPayload());
    if (silent) return true;
    var res = await saver.flush();
    if (res.ok) {
      state.savedAt = new Date();
      setSaveIndicator("saved", state.savedAt);
      recordAudit("RUAJTI RAPORTIN", "pm_reports", { week_start: state.weekStart, status: "draft" });
      toast("Drafti u ruajt.");
    }
    return res.ok;
  }

  /* ============================================================
     FAZA 4 — afati i detyrës, statusi automatik dhe treguesi
     i ruajtjes / dorëzimit
     ============================================================ */
  function todayStr() { return U.today(); }
  /* Afati i parazgjedhur: e Premtja e javës që raportohet; nëse ka kaluar, sot. */
  function defaultDue() {
    var fri = U.fridayOf(state.weekStart);
    var today = U.today();
    return fri < today ? today : fri;
  }
  /* Detyrat me afat të kaluar kalojnë vetë në «Me vonesë» (dhe kthehen
     në statusin e mëparshëm nëse afati zhvendoset në të ardhmen). */
  function autoStatus() {
    var s = state.store;
    if (!s || !s.week || isLocked()) return 0;
    materializeNames(); // emrat e parazgjedhur bëhen pjesë e të dhënave para kontrollit
    s.week.due = s.week.due || {}; s.week.autoLate = s.week.autoLate || {};
    s.week.status = s.week.status || {};
    var n = D.rowCount(s, "week"), today = todayStr(), changed = 0;
    for (var i = 0; i < n; i++) {
      var nm = String((s.week.name && s.week.name[i]) || "").trim();
      var due = s.week.due[i] || "";
      var st = s.week.status[i] || "plan";
      if (!nm || st === "done" || st === "na") { delete s.week.autoLate[i]; continue; }
      var expired = !!due && due < today;
      if (expired && (st === "plan" || st === "work")) {
        s.week.status[i] = "late"; s.week.autoLate[i] = st; changed++;
      } else if (!expired && s.week.autoLate[i] && st === "late") {
        s.week.status[i] = s.week.autoLate[i]; delete s.week.autoLate[i]; changed++;
      }
    }
    return changed;
  }
  function updateDueHint() {
    var h = qs("#dueHint"); if (!h) return;
    var s = state.store;
    if (!s || !s.week || isLocked()) { h.textContent = ""; return; }
    var n = D.rowCount(s, "week"), today = todayStr(), late = 0, soon = 0;
    var dueMap = s.week.due || {}, statusMap = s.week.status || {};
    for (var i = 0; i < n; i++) {
      if (!String((s.week.name && s.week.name[i]) || "").trim()) continue;
      var st = statusMap[i] || "plan";
      if (st === "done" || st === "na") continue;
      var due = dueMap[i]; if (!due) continue;
      if (due < today) late++; else if (due === today) soon++;
    }
    var parts = [];
    if (late) parts.push(late + (late === 1 ? " detyrë me afat të kaluar" : " detyra me afat të kaluar") + " — statusi u vendos automatikisht «Me vonesë»");
    if (soon) parts.push(soon + (soon === 1 ? " detyrë ka afat sot" : " detyra kanë afat sot"));
    h.textContent = parts.join(" · ");
  }
  /* Treguesi «Duke ruajtur / Draft / Dorëzuar / Gabim». */
  function setSaveIndicator(kind, when) {
    var box = qs("#saveStatus"); if (!box) return;
    var d = when instanceof Date ? when : null;
    var clock = d ? d.toLocaleTimeString("sq-AL", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
    var day = d ? U.fmtDMY(d).slice(0, 5) : "";
    if (kind === "loading") { box.textContent = "Duke ngarkuar…"; box.className = "status"; }
    else if (kind === "saving") { box.textContent = "Duke ruajtur…"; box.className = "status draft"; }
    else if (kind === "saved") { box.textContent = "✓ Ruajtur " + clock + " · Draft"; box.className = "status draft"; }
    else if (kind === "delivered") { box.textContent = "✓ Dorëzuar " + day + " " + clock; box.className = "status ok"; }
    else if (kind === "conflict") { box.textContent = "⚠ Konflikt versioni — kliko"; box.className = "status conflict"; }
    else { box.textContent = "✗ Ruajtja dështoi — provo përsëri"; box.className = "status draft"; }
  }
  (function bindStatusBox() {
    var box = qs("#saveStatus");
    if (!box) return;
    box.addEventListener("click", function () {
      if (!saver.hasConflict(reportIdentity())) return;
      if (!confirm("Raporti u ndryshua në një pajisje/përdorues tjetër.\n\nOK = rikarko versionin e serverit (ndryshimet e paruajtura këtu humbin).\nAnulo = qëndro me ndryshimet e tua dhe provo ta ruash përsëri.")) return;
      saver.discard(reportIdentity());
      loadReport();
    });
  })();
  /* Kontrolli para dorëzimit: pengesa (bllokojnë) dhe paralajmërime. */
  function validateBeforeSend() {
    var s = state.store, out = { errs: [], warns: [] };
    materializeNames();
    var n = D.rowCount(s, "week"), names = 0, planned = [], lateNoNote = [], noName = [];
    for (var i = 0; i < n; i++) {
      var raw = String((s.week.name && s.week.name[i]) || "").trim();
      var st = (s.week.status && s.week.status[i]) || "plan";
      var days = (s.week.days && s.week.days[i]) || {};
      var touched = Object.keys(days).some(function (d) { return !!days[d]; });
      if (!raw) { if (st !== "plan" || touched) noName.push(i + 1); continue; }
      names++;
      if (st === "plan") planned.push(raw);
      if (st === "late" && !String((s.week.notes && s.week.notes[i]) || "").trim()) lateNoNote.push(raw);
    }
    if (!names) out.errs.push("Pjesa A nuk ka asnjë detyrë të emërtuar — raporti do të ishte bosh.");
    if (noName.length) out.warns.push("Rreshtat " + noName.join(", ") + " kanë status ose ditë të shënuara, por pa emër detyre.");
    if (planned.length) out.warns.push(planned.length + (planned.length === 1 ? " detyrë është" : " detyra janë") + " ende «Të planifikuar»: " + planned.slice(0, 3).join(", ") + (planned.length > 3 ? "…" : "") + " — shëno statusin real ose «Jo e nevojshme».");
    if (lateNoNote.length) out.warns.push(lateNoNote.length + (lateNoNote.length === 1 ? " detyrë «Me vonesë» është" : " detyra «Me vonesë» janë") + " pa shënim arsyeje: " + lateNoNote.slice(0, 3).join(", ") + (lateNoNote.length > 3 ? "…" : "") + ".");
    var emptyCards = 0, cards = ["d1", "d2", "d3", "d4", "d5", "d6"];
    cards.forEach(function (k) { if (!String((s.texts && s.texts[k]) || "").trim()) emptyCards++; });
    if (emptyCards) out.warns.push("Pjesa D: " + emptyCards + " nga 6 rubrika të raportit javor janë bosh.");
    var kno = 0, kn = D.rowCount(s, "kpi");
    for (var k = 0; k < kn; k++) {
      var knm = String((s.kpi.name && s.kpi.name[k]) || "").trim();
      var kact = String((s.kpi.actual && s.kpi.actual[k]) || "").trim();
      if (knm && !kact) kno++;
    }
    if (kno) out.warns.push(kno + (kno === 1 ? " tregues KPI pa" : " tregues KPI pa") + " vlerë të arritur (pjesa C).");
    return out;
  }
  function openPreSubmit(v) {
    var list = qs("#psList");
    list.innerHTML = v.errs.map(function (t) { return '<li class="err">' + esc(t) + "</li>"; }).join("") +
                     v.warns.map(function (t) { return '<li class="warn">' + esc(t) + "</li>"; }).join("");
    qs("#psSummary").textContent = v.errs.length
      ? "Raporti ka " + v.errs.length + " pengesë që duhet rregulluar para dërgimit."
      : "Këto " + v.warns.length + " pika ia vlen t'i plotësosh — pastaj shtyp «Dërgo gjithsesi».";
    qs("#psSend").hidden = v.errs.length > 0;
    qs("#preSubmitModal").hidden = false;
  }
  qs("#psCancel").addEventListener("click", function () { qs("#preSubmitModal").hidden = true; });
  qs("#preSubmitModal").addEventListener("click", function (e) { if (e.target === this) this.hidden = true; });
  qs("#psSend").addEventListener("click", function () { qs("#preSubmitModal").hidden = true; persistReport("derguar", false); });

  /* ============================================================
     FORMA E PLOTËSIMIT (A–E) — render + ngjarje
     ============================================================ */
  function makeChip(options, current, onChange) {
    var wrap = el("span", "chipwrap");
    var sel = el("select", "chip");
    options.forEach(function (o) { var op = el("option"); op.value = o[0]; op.textContent = o[1]; if (o[0] === current) op.selected = true; sel.appendChild(op); });
    var cur = options.filter(function (o) { return o[0] === current; })[0];
    sel.className = "chip " + (cur ? cur[2] : "");
    sel.addEventListener("change", function () {
      var o = options.filter(function (x) { return x[0] === sel.value; })[0];
      sel.className = "chip " + (o ? o[2] : "");
      onChange(sel.value);
    });
    wrap.appendChild(sel);
    return { wrap: wrap, select: sel };
  }
  function parseNum(v) { var m = String(v).replace(",", ".").match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; }

  /* ============================================================
     RRESHTAT DINAMIKË — ＋ Shto / ✕ Fshi (deri 10 rreshta)
     ============================================================ */
  var ROW_MAX = 10;
  function rowCount(which) { return D.rowCount(state.store, which); }
  function isLocked() { return state.reportStatus === "derguar"; }
  function compactMap(map, idx) {
    var out = {};
    Object.keys(map || {}).forEach(function (k) {
      var i = +k;
      if (isNaN(i) || i === idx) return;
      out[i > idx ? i - 1 : i] = map[k];
    });
    return out;
  }
  function deleteRow(which, idx) {
    if (isLocked()) { toast("Raporti është dërguar — nuk mund të fshihen rreshta."); return; }
    if (!confirm("Të fshihet rreshti " + (idx + 1) + "? Veprimi nuk kthehet mbrapsht.")) return;
    materializeNames();
    var t = state.store[which], n = rowCount(which);
    ["name", "prio", "status", "days", "notes", "due", "autoLate", "ms", "target", "actual", "comments"].forEach(function (k) {
      if (t[k]) t[k] = compactMap(t[k], idx);
    });
    t.count = Math.max(1, n - 1);
    renderForm(); scheduleAutosave();
    toast("Rreshti u fshi — rreshtat pas tij u zhvendosën saktë.");
  }
  function addRow(which) {
    if (isLocked()) { toast("Raporti është dërguar — nuk mund të shtohen rreshta."); return; }
    var t = state.store[which], n = rowCount(which);
    if (n >= ROW_MAX) { toast("Maksimumi " + ROW_MAX + " rreshta për këtë tabelë."); return; }
    if (n > 0) {
      var defs = which === "week" ? BASE_TASKS.map(function (x) { return x.name; })
        : which === "month" ? MONTH_DEFAULT
        : KPI_DEFAULT.map(function (x) { return x.name; });
      var raw = t.name && t.name[n - 1] != null ? t.name[n - 1] : defs[n - 1];
      if (!String(raw == null ? "" : raw).trim()) {
        toast("Plotëso emrin e rreshtit të fundit para se të shtosh një të re."); return;
      }
    }
    t.count = n + 1;
    if (which === "week") { t.due = t.due || {}; if (!t.due[n]) t.due[n] = defaultDue(); }
    renderForm(); scheduleAutosave();
    var tbl = which === "week" ? "#tblWeek" : which === "month" ? "#tblMonth" : "#tblKpi";
    var cell = qs(tbl + " tbody tr:last-child .taskcell");
    if (cell) { cell.focus(); }
    toast("Rresht i re u shtua — shkruaj emrin.");
  }
  function bindAddButtons() {
    [["#btnAddWeek", "week"], ["#btnAddMonth", "month"], ["#btnAddKpi", "kpi"]].forEach(function (pair) {
      var b = qs(pair[0]);
      if (!b || b._bound) return;
      b._bound = true;
      b.addEventListener("click", function () { addRow(pair[1]); });
    });
  }
  function updateRowHints() {
    if (!state.store) return;
    var locked = isLocked();
    [["#btnAddWeek", "#hintWeek", "week"], ["#btnAddMonth", "#hintMonth", "month"], ["#btnAddKpi", "#hintKpi", "kpi"]].forEach(function (x) {
      var b = qs(x[0]), h = qs(x[1]);
      if (!b) return;
      b.disabled = locked || rowCount(x[2]) >= ROW_MAX;
      if (h) h.textContent = locked ? "Raporti u dërgua — vetëm lexim" : rowCount(x[2]) + "/" + ROW_MAX + " rreshta";
    });
  }

  function renderForm() {
    var store = state.store;
    var locked = isLocked();
    bindAddButtons();

    // A — detyrat javore (numri i rreshtave është dinamik)
    var tbodyW = qs("#tblWeek tbody"); tbodyW.innerHTML = "";
    var nW = rowCount("week");
    for (var iw = 0; iw < nW; iw++) (function (i) {
      var base = BASE_TASKS[i] || { name: "", prio: "mes" };
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell");
      if (!locked) name.setAttribute("contenteditable", "true");
      name.textContent = (store.week.name && store.week.name[i] !== undefined) ? store.week.name[i] : base.name;
      name.addEventListener("input", function () { store.week.name = store.week.name || {}; store.week.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      var prioCur = (store.week.prio && store.week.prio[i]) || base.prio;
      var prioTd = el("td");
      prioTd.appendChild(makeChip(PRIO, prioCur, function (v) { store.week.prio = store.week.prio || {}; store.week.prio[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(prioTd);
      var stCur = (store.week.status && store.week.status[i]) || "plan";
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, stCur, function (v) { store.week.status = store.week.status || {}; store.week.status[i] = v; scheduleAutosave(); refreshStats(); updateDueHint(); }).wrap); tr.appendChild(stTd);
      var dueTd = el("td", "c duecell");
      var dueInp = document.createElement("input");
      dueInp.type = "date"; dueInp.className = "due-inp";
      dueInp.value = (store.week.due && store.week.due[i]) || "";
      dueInp.disabled = locked;
      dueInp.title = "Afati — pas kësaj date statusi kalon vetë në «Me vonesë»";
      dueInp.addEventListener("change", function () {
        if (locked) return;
        store.week.due = store.week.due || {}; store.week.due[i] = dueInp.value;
        var ch = autoStatus();
        renderForm(); scheduleAutosave(); refreshStats();
        toast(ch ? "Statusi u përditësua automatikisht sipas afatit." : "Afati u ruajt.");
      });
      dueTd.appendChild(dueInp); tr.appendChild(dueTd);
      for (var d = 0; d < 7; d++) (function (dayIdx) {
        var td = el("td", "c");
        var chk = el("button", "chk"); chk.setAttribute("type", "button");
        var on = !!(store.week.days[i] && store.week.days[i][dayIdx]);
        if (on) chk.classList.add("on");
        chk.addEventListener("click", function () {
          if (locked) { toast("Raporti është dërguar — nuk mund të ndryshohet."); return; }
          store.week.days[i] = store.week.days[i] || {};
          var now = !chk.classList.contains("on");
          chk.classList.toggle("on", now);
          store.week.days[i][dayIdx] = now ? 1 : 0;
          scheduleAutosave(); refreshStats();
        });
        td.appendChild(chk); tr.appendChild(td);
      })(d);
      var note = el("span", "notecell");
      if (!locked) note.setAttribute("contenteditable", "true");
      note.textContent = (store.week.notes && store.week.notes[i]) || "";
      note.addEventListener("input", function () { store.week.notes = store.week.notes || {}; store.week.notes[i] = note.textContent; scheduleAutosave(); });
      var noteTd = el("td"); noteTd.appendChild(note); tr.appendChild(noteTd);
      var delTd = el("td", "c delcell");
      if (!locked) {
        var del = el("button", "rowdel", "✕");
        del.type = "button"; del.title = "Fshi këtë rresht";
        del.addEventListener("click", function () { deleteRow("week", i); });
        delTd.appendChild(del);
      }
      tr.appendChild(delTd);
      tbodyW.appendChild(tr);
    })(iw);

    // B — punët mujore
    var tbodyM = qs("#tblMonth tbody"); tbodyM.innerHTML = "";
    var nM = rowCount("month");
    for (var im = 0; im < nM; im++) (function (i) {
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell");
      if (!locked) name.setAttribute("contenteditable", "true");
      name.textContent = (store.month.name && store.month.name[i] !== undefined) ? store.month.name[i] : (MONTH_DEFAULT[i] || "");
      name.addEventListener("input", function () { store.month.name = store.month.name || {}; store.month.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      for (var w = 0; w < 4; w++) (function (weekIdx) {
        var td = el("td", "c");
        var ms = el("button", "ms"); ms.setAttribute("type", "button");
        var on = !!(store.month.ms[i] && store.month.ms[i][weekIdx]);
        ms.textContent = on ? "✓" : "✓ / —"; if (on) ms.classList.add("on");
        ms.addEventListener("click", function () {
          if (locked) { toast("Raporti është dërguar — nuk mund të ndryshohet."); return; }
          store.month.ms[i] = store.month.ms[i] || {};
          var now = !ms.classList.contains("on");
          ms.classList.toggle("on", now); ms.textContent = now ? "✓" : "✓ / —";
          store.month.ms[i][weekIdx] = now ? 1 : 0;
          scheduleAutosave(); refreshStats();
        });
        td.appendChild(ms); tr.appendChild(td);
      })(w);
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, (store.month.status && store.month.status[i]) || "plan", function (v) { store.month.status = store.month.status || {}; store.month.status[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(stTd);
      var note = el("span", "notecell");
      if (!locked) note.setAttribute("contenteditable", "true");
      note.textContent = (store.month.notes && store.month.notes[i]) || "";
      note.addEventListener("input", function () { store.month.notes = store.month.notes || {}; store.month.notes[i] = note.textContent; scheduleAutosave(); });
      var noteTd = el("td"); noteTd.appendChild(note); tr.appendChild(noteTd);
      var delTd = el("td", "c delcell");
      if (!locked) {
        var del = el("button", "rowdel", "✕");
        del.type = "button"; del.title = "Fshi këtë rresht";
        del.addEventListener("click", function () { deleteRow("month", i); });
        delTd.appendChild(del);
      }
      tr.appendChild(delTd);
      tbodyM.appendChild(tr);
    })(im);

    // C — KPI
    var tbodyK = qs("#tblKpi tbody"); tbodyK.innerHTML = "";
    var nK = rowCount("kpi");
    for (var ik = 0; ik < nK; ik++) (function (i) {
      var base = KPI_DEFAULT[i] || { name: "", target: "" };
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell");
      if (!locked) name.setAttribute("contenteditable", "true");
      name.textContent = (store.kpi.name && store.kpi.name[i] !== undefined) ? store.kpi.name[i] : base.name;
      name.addEventListener("input", function () { store.kpi.name = store.kpi.name || {}; store.kpi.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      var tgt = document.createElement("input"); tgt.type = "text"; tgt.className = "num";
      tgt.disabled = locked;
      tgt.value = (store.kpi.target && store.kpi.target[i] !== undefined) ? store.kpi.target[i] : base.target;
      var tgtTd = el("td", "c"); tgtTd.appendChild(tgt); tr.appendChild(tgtTd);
      var ach = document.createElement("input"); ach.type = "text"; ach.className = "num";
      ach.disabled = locked;
      ach.value = (store.kpi.actual && store.kpi.actual[i] !== undefined) ? store.kpi.actual[i] : "";
      var achTd = el("td", "c"); achTd.appendChild(ach); tr.appendChild(achTd);
      var pctTd = el("td", "c pctcell", "—"); pctTd.setAttribute("data-pct", i); tr.appendChild(pctTd);
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, (store.kpi.status && store.kpi.status[i]) || "plan", function (v) { store.kpi.status = store.kpi.status || {}; store.kpi.status[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(stTd);
      var com = el("span", "notecell");
      if (!locked) com.setAttribute("contenteditable", "true");
      com.textContent = (store.kpi.comments && store.kpi.comments[i]) || "";
      com.addEventListener("input", function () { store.kpi.comments = store.kpi.comments || {}; store.kpi.comments[i] = com.textContent; scheduleAutosave(); });
      var comTd = el("td"); comTd.appendChild(com); tr.appendChild(comTd);
      var delTd = el("td", "c delcell");
      if (!locked) {
        var del = el("button", "rowdel", "✕");
        del.type = "button"; del.title = "Fshi këtë tregues";
        del.addEventListener("click", function () { deleteRow("kpi", i); });
        delTd.appendChild(del);
      }
      tr.appendChild(delTd);
      tbodyK.appendChild(tr);
      function recalc() {
        store.kpi.target = store.kpi.target || {}; store.kpi.actual = store.kpi.actual || {};
        store.kpi.target[i] = tgt.value; store.kpi.actual[i] = ach.value;
        var s = parseNum(tgt.value), a = parseNum(ach.value);
        pctTd.textContent = "—"; pctTd.className = "c pctcell";
        if (!isNaN(s) && !isNaN(a) && s > 0) {
          var p = Math.round(a / s * 100);
          pctTd.textContent = p + "%"; pctTd.classList.add(p >= 90 ? "good" : (p >= 70 ? "mid" : "bad"));
        }
        scheduleAutosave();
      }
      tgt.addEventListener("input", recalc); ach.addEventListener("input", recalc);
    })(ik);

    // tekste statike (meta + D + E)
    qsa("[data-key]", qs("#viewEmployee")).forEach(function (node) {
      var k = node.getAttribute("data-key");
      node.textContent = (store.texts && store.texts[k] !== undefined) ? store.texts[k] : "";
      node.removeEventListener("input", node._h);
      node._h = function () { store.texts[k] = node.textContent; scheduleAutosave(); };
      node.addEventListener("input", node._h);
    });
    refreshStats();
    updateRowHints();
    updateDueHint();
  }
  function refreshStats() {
    var store = state.store; if (!store) return;
    var m = D.metricsOf(store);
    qs("#pgTasks").textContent = m.done + "/" + m.total + " detyra të kryera (" + m.pct + "%)";
    qs("#pgDays").textContent = m.daysActive + "/7 ditë aktive";
    qs("#tileDone").textContent = m.done + "/" + m.total;
    qs("#tileDonePct").textContent = m.pct + "% e realizuar";
    qs("#tileDays").textContent = m.daysActive + "/7";
    qs("#tileCheckpoints").textContent = m.checkpoints + "/" + ((m.monthRows || 5) * 4);
    qs("#tileLate").textContent = String(m.late);
    qsa("#tblKpi tbody tr").forEach(function (tr) {
      var inputs = tr.querySelectorAll("input.num");
      var pctCell = tr.querySelector("[data-pct]");
      var s = parseNum(inputs[0].value), a = parseNum(inputs[1].value);
      pctCell.textContent = "—"; pctCell.className = "c pctcell";
      if (!isNaN(s) && !isNaN(a) && s > 0) {
        var p = Math.round(a / s * 100);
        pctCell.textContent = p + "%"; pctCell.classList.add(p >= 90 ? "good" : (p >= 70 ? "mid" : "bad"));
      }
    });
  }
  /* Mbrojtja nga harresa: detyrat e pa kryer të javës së kaluar
     kopjohen në javën e re me prefiks ↻ (një herë, max 10 rreshta). */
  async function carryOverUnfinished() {
    var curMonday = U.mondayOf(new Date());
    if (state.weekStart !== curMonday) return;
    var prev = U.addDays(state.weekStart, -7);
    try {
      var rec = await fetchReport(state.profile.id, prev);
      if (!rec || !rec.data) return;
      var src = rec.data, status = (src.week && src.week.status) || {}, names = (src.week && src.week.name) || {};
      var pending = [], n = D.rowCount(src, "week");
      for (var i = 0; i < n; i++) {
        var s = status[i] || "plan";
        if (s === "done" || s === "na") continue;
        var nm = String(names[i] == null ? "" : names[i]).trim();
        if (!nm) continue;
        pending.push(nm);
      }
      if (!pending.length) return;
      var base = rowCount("week");
      var take = Math.min(pending.length, ROW_MAX - base);
      if (take <= 0) return;
      state.store.week.name = state.store.week.name || {};
      state.store.week.count = base + take;
      for (var k = 0; k < take; k++) state.store.week.name[base + k] = "↻ " + pending[k];
      renderForm();
      await persistReport("draft", true);
      toast(take + " detyra të pa kryer u kopjuan nga java e kaluar (↻).");
    } catch (e) { /* pa javë paraprake — asgjë për të kopjuar */ }
  }

  async function loadReport() {
    var statusEl = qs("#saveStatus"); setSaveIndicator("loading");
    qs("#docList").innerHTML = "";
    try {
      var rec = await fetchReport(state.profile.id, state.weekStart);
      state._isNewReport = !rec;
      if (rec) {
        state.store = rec.data || emptyStore();
        state.reportStatus = rec.status || "derguar";
        state.reportVersion = rec.version || 1;
      } else {
        state.store = emptyStore(); state.reportStatus = "draft"; state.reportVersion = 0;
        var we = U.addDays(state.weekStart, 6);
        state.store.texts = { "m-kompania": "Administrata Tatimore", "m-punetori": state.profile.full_name, "m-pozicioni": state.profile.position || "", "m-menaxheri": "Artur Shehu (Shef)", "m-java": String(U.isoWeek(state.weekStart)), "m-periudha": U.fmtDMY(state.weekStart) + " – " + U.fmtDMY(we), "e-punetori": state.profile.full_name, "e-data-1": U.fmtDMY(we) };
      }
      saver.setIdentity(reportIdentity(), state.reportVersion);
      state.detailReport = null;
      // afati i parazgjedhur (e Premtja) për javën aktuale / të ardhme — vetëm pa dorëzuar
      if (state.reportStatus !== "derguar") {
        if (state.weekStart >= U.mondayOf(new Date())) {
          state.store.week = state.store.week || {};
          state.store.week.due = state.store.week.due || {};
          materializeNames();
          var nD = D.rowCount(state.store, "week");
          for (var iD = 0; iD < nD; iD++) if (!state.store.week.due[iD]) state.store.week.due[iD] = defaultDue();
        }
      }
      var when = rec && (rec.updated_at || rec.created_at) ? new Date(rec.updated_at || rec.created_at) : null;
      if (state.reportStatus === "derguar") setSaveIndicator("delivered", when || new Date());
      else if (when) setSaveIndicator("saved", when);
      else { statusEl.textContent = "I ri · nuk është ruajtur ende"; statusEl.className = "status draft"; }
      var autoChanged = autoStatus();
      renderForm();
      if (autoChanged) {
        persistReport(state.reportStatus === "derguar" ? "derguar" : "draft", true);
        toast(autoChanged + (autoChanged === 1 ? " detyrë u shënua" : " detyra u shënuan") + " «Me vonesë» sepse afati ka kaluar.");
      }
      loadDocs();
      loadMyActs();
      if (state._isNewReport) carryOverUnfinished();
      if (window.PM_REM) window.PM_REM.onEmployeeLoaded();
    } catch (e) { statusEl.textContent = "Ngarkimi dështoi: " + e.message; statusEl.className = "status draft"; }
  }
  qs("#weekPick").addEventListener("change", async function () {
    var target = this.value;
    if (!target || target === state.weekStart) return;
    if (U.mondayOf(target) !== target) target = U.mondayOf(target);
    // A08: ruaj ose anulo ndryshimin e javës — kurrë mos i shkruaj të dhënat e vjetra javës së re
    if (saver.pending()) {
      setSaveIndicator("saving");
      var res = await saver.flush();
      if (!res.ok) {
        this.value = state.weekStart;
        toast("Ndryshimet e kësaj jave nuk u ruajtën — qëndrove në të njëjtën javë.");
        return;
      }
    }
    state.weekStart = target;
    loadReport();
  });
  // A08: zgjidhja e konfliktit — ringarkim i kontrolluar, me konfirmim
  qs("#saveStatus").addEventListener("click", async function () {
    var id = reportIdentity();
    if (!id || !saver.hasConflict(id)) return;
    var ok = window.confirm("Ky raport u ndryshua në një pajisje ose skedë tjetër.\n\nOK = ringarko versionin më të re (ndryshimet e paruajtura këtu humbin)\nAnulo = qëndro në këtë faqe dhe kopjo punën tënde");
    if (!ok) return;
    saver.discard(id);
    await loadReport();
  });
  qs("#btnSaveDraft").addEventListener("click", function () { persistReport("draft", false); });
  qs("#btnSend").addEventListener("click", function () {
    if (isLocked()) { toast("Raporti është dërguar — ndryshimet janë të bllokuara."); return; }
    var v = validateBeforeSend();
    if (!v.errs.length && !v.warns.length) { persistReport("derguar", false); return; }
    openPreSubmit(v);
  });
  qs("#btnPrint").addEventListener("click", function () { window.print(); });

  /* ---------- A02: punonjësi njeh/nënshkruan vetëm aktin e vet ---------- */
  async function loadMyActs() {
    var panel = qs("#myActsPanel"); if (!panel) return;
    if (state.view !== "employee" || !state.profile) { panel.hidden = true; return; }
    var acts = [];
    try {
      if (state.demo) acts = demoRakordime().filter(function (a) { return a.employee_id === state.profile.id; });
      else acts = await window.SB.rest("pm_rakordime?employee_id=eq." + encodeURIComponent(state.profile.id) + "&select=*&order=created_at.desc&limit=50") || [];
    } catch (e) { acts = []; }
    if (!acts.length) { panel.hidden = true; return; }
    panel.hidden = false;
    var box = qs("#myActsBody");
    box.innerHTML = acts.map(function (a) {
      var signed = !!(a.acknowledgment || a.acknowledged_at);
      return '<div class="act-item"><b>' + esc(a.period || "Akt rakordimi") + '</b> · Vlerësim: ' + esc(a.score) + '/5 · ' +
        (signed ? '<span class="status ok">Nënshkruar ✓</span>' : '<button class="mini-btn" data-ack="' + esc(a.id) + '">Konfirmo njohjen</button>') +
        '<br><span style="color:var(--muted)">' + esc((a.conclusion || "").slice(0, 240)) + '</span></div>';
    }).join("");
    qsa("[data-ack]", box).forEach(function (b) {
      b.addEventListener("click", async function () {
        b.disabled = true;
        try {
          if (state.demo) {
            var all = demoRakordime().map(function (x) {
              return x.id === b.getAttribute("data-ack")
                ? Object.assign({}, x, { acknowledgment: true, acknowledged_at: new Date().toISOString() }) : x;
            });
            localStorage.setItem("pm_demo_rakordime", JSON.stringify(all));
          } else {
            // RPC i kufizuar: ndryshon vetëm njohjen e aktit të vet
            await window.SB.rpc("pm_ack_act", { p_act_id: b.getAttribute("data-ack") });
          }
          toast("Njohja e aktit u regjistrua.");
          loadMyActs();
        } catch (e) { toast("Nënshkrimi dështoi: " + e.message); b.disabled = false; }
      });
    });
  }

  /* ---------- dokumentet e javës ---------- */
  async function loadDocs() {
    var box = qs("#docList"); box.innerHTML = "";
    var docs = [];
    if (state.demo) docs = demoDocs().filter(function (x) { return x.employee_id === state.profile.id && x.week_start === state.weekStart; });
    else {
      try { docs = await window.SB.rest("pm_documents?employee_id=eq." + encodeURIComponent(state.profile.id) + "&week_start=eq." + encodeURIComponent(state.weekStart) + "&select=*") || []; } catch (e) { docs = []; }
    }
    box.innerHTML = docs.length ? docs.map(function (d) {
      return '<div class="doc-item"><span>📄 <b>' + esc(d.name) + '</b></span><span style="color:var(--muted);font-size:11px">' + esc(d.size || "") + '</span><button class="mini-btn" data-path="' + esc(d.storage_path || "") + '" data-name="' + esc(d.name) + '">Hap</button></div>';
    }).join("") : '<div style="font-size:12px;color:var(--muted)">Asnjë dokument për këtë javë.</div>';
    qsa("button", box).forEach(function (b) {
      b.addEventListener("click", async function () {
        if (state.demo) { toast("Modi demo — dokumenti ruhet vetëm emrin."); return; }
        try { window.open(await window.SB.signedUrl("pm-documents", b.getAttribute("data-path"), 3600), "_blank"); }
        catch (e) { toast("Gabim: " + e.message); }
      });
    });
  }
  qs("#fileDoc").addEventListener("change", async function () {
    var f = this.files && this.files[0]; if (!f) return;
    if (f.size > 8 * 1024 * 1024) { toast("Skedari maksimumi 8 MB."); return; }
    try {
      if (state.demo) {
        var all = demoDocs();
        all.push({ id: "demo-d-" + Date.now(), employee_id: state.profile.id, week_start: state.weekStart, name: f.name, size: Math.round(f.size / 1024) + " KB", created_at: new Date().toISOString() });
        localStorage.setItem("pm_demo_docs", JSON.stringify(all));
      } else {
        var path = state.profile.id + "/" + state.weekStart + "/" + Date.now() + "_" + f.name.replace(/[^\w.\-]+/g, "_");
        await window.SB.upload("pm-documents", path, f);
        await window.SB.rest("pm_documents", { method: "POST", body: { employee_id: state.profile.id, week_start: state.weekStart, name: f.name, storage_path: path, size: Math.round(f.size / 1024) + " KB" }, prefer: "return=representation" });
      }
      recordAudit("NGARKOI DOKUMENTIN", "pm_documents", { name: f.name, week_start: state.weekStart });
      toast("Dokumenti u ngarkua."); loadDocs();
    } catch (e) { toast("Ngarkimi dështoi: " + e.message); }
    this.value = "";
  });



  /* ============================================================
     FAZA 2 — Kopjo javën paraprake · Katalogu · Gjurmët
     ============================================================ */
  qs("#btnCopyPrev").addEventListener("click", async function () {
    var btn = this; btn.disabled = true;
    try {
      var prev = U.addDays(state.weekStart, -7);
      var rec = await fetchReport(state.profile.id, prev);
      if (!rec || !rec.data) { toast("Nuk u gjet asnjë raport për javën paraprake."); return; }
      var d = JSON.parse(JSON.stringify(rec.data));
      d.week = d.week || {}; d.month = d.month || {}; d.kpi = d.kpi || {}; d.texts = d.texts || {};
      d.week.days = {}; Object.keys(d.week.status || {}).forEach(function (i) { d.week.status[i] = "plan"; });
      d.month.ms = {}; Object.keys(d.month.status || {}).forEach(function (i) { d.month.status[i] = "plan"; });
      d.kpi.actual = {}; Object.keys(d.kpi.status || {}).forEach(function (i) { d.kpi.status[i] = "plan"; });
      d.kpi.comments = {};
      var we = U.addDays(state.weekStart, 6);
      d.texts["m-java"] = String(U.isoWeek(state.weekStart));
      d.texts["m-periudha"] = U.fmtDMY(state.weekStart) + " – " + U.fmtDMY(we);
      d.texts["e-data-1"] = U.fmtDMY(we);
      d.week.due = {}; d.week.autoLate = {};   // afatet e vjetra nuk kopjohen
      var nDue = D.rowCount(d, "week");
      d.week.due = {};
      for (var iDue = 0; iDue < nDue; iDue++) d.week.due[iDue] = defaultDue();
      state.store = d; state.reportStatus = "draft";
      renderForm(); scheduleAutosave();
      toast("Modeli i javës paraprake u ngarkua — shëno kryerjet dhe dërgo.");
    } catch (e) { toast("Gabim: " + e.message); }
    btn.disabled = false;
  });

  /* ---------- katalogu ---------- */
  var CAT_LABEL = { detyre_javore: "Detyra javore", pune_mujore: "Punë mujore", kpi: "KPI" };
  async function catalogFetch() {
    if (state.demo) return D.lookupAll();
    try { return await window.SB.rest("pm_lookup?select=category,label&order=label.asc") || []; } catch (e) { return []; }
  }
  async function openCatalog() {
    qs("#catalogModal").hidden = false;
    renderCatalogTabs();
    await renderCatalogList();
  }
  function closeCatalog() { qs("#catalogModal").hidden = true; }
  function renderCatalogTabs() {
    qsa("#catalogTabs .tab").forEach(function (t) { t.classList.toggle("on", t.getAttribute("data-cat") === state.catalogCat); });
  }
  async function renderCatalogList() {
    var box = qs("#catalogList");
    box.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:8px">Duke ngarkuar…</div>';
    var all = await catalogFetch();
    var items = all.filter(function (x) { return x.category === state.catalogCat; });
    var isMgr = state.profile && state.profile.role === "menaxher";
    box.innerHTML = items.length ? items.map(function (x) {
      return '<div class="catalog-item"><span>' + esc(x.label) + '</span><span style="display:flex;gap:6px">' +
        '<button class="mini-btn" data-add="' + esc(x.label) + '">＋ Te forma</button>' +
        (isMgr ? '<button class="mini-btn" data-del="' + esc(x.label) + '" title="Fshi nga katalogu (vetëm menaxheri)">✕</button>' : '') +
        '</span></div>';
    }).join("") : '<div class="catalog-empty">Asnjë zë ende në këtë kategori — shtoji të parin ↑</div>';
    qsa("[data-add]", box).forEach(function (b) { b.addEventListener("click", function () { catalogInsert(b.getAttribute("data-add")); }); });
    qsa("[data-del]", box).forEach(function (b) { b.addEventListener("click", async function () {
      var label = b.getAttribute("data-del");
      if (state.demo) D.lookupRemove(state.catalogCat, label);
      else await window.SB.rest("pm_lookup?category=eq." + encodeURIComponent(state.catalogCat) + "&label=eq." + encodeURIComponent(label), { method: "DELETE" });
      renderCatalogList();
    }); });
  }
  function catalogInsert(label) {
    materializeNames();
    var st = state.store, cat = state.catalogCat;
    var which = cat === "detyre_javore" ? "week" : cat === "pune_mujore" ? "month" : "kpi";
    if (isLocked()) { toast("Raporti është dërguar — nuk mund të shtohen rreshta."); return; }
    var n = rowCount(which), placed = -1;
    // A09: katalogu respekton numrin dinamik të rreshtave (deri ROW_MAX), jo 5/5/3 fiks
    for (var i = 0; i < n; i++) {
      if (!String((st[which].name && st[which].name[i]) || "").trim()) { placed = i; break; }
    }
    if (placed < 0) {
      if (n >= ROW_MAX) { toast("Tabela ka " + ROW_MAX + " rreshta — fshi një rresht para se të shtosh."); return; }
      placed = n;
      st[which].count = n + 1;
      if (which === "week") { st.week.due = st.week.due || {}; st.week.due[placed] = defaultDue(); }
    }
    st[which].name = st[which].name || {};
    st[which].name[placed] = label;
    renderForm(); scheduleAutosave();
    toast("«" + label + "» u shtua te forma.");
  }
  qs("#btnCatalog").addEventListener("click", openCatalog);
  qs("#catalogClose").addEventListener("click", closeCatalog);
  qs("#catalogModal").addEventListener("click", function (ev) { if (ev.target === this) closeCatalog(); });
  qsa("#catalogTabs .tab").forEach(function (t) { t.addEventListener("click", function () { state.catalogCat = t.getAttribute("data-cat"); renderCatalogTabs(); renderCatalogList(); }); });
  qs("#catalogAddBtn").addEventListener("click", async function () {
    var inp = qs("#catalogNew"), label = inp.value.trim();
    if (label.length < 3) { toast("Shkruaj të paktën 3 karaktere."); return; }
    try {
      if (state.demo) D.lookupAdd(state.catalogCat, label);
      else await window.SB.rest("pm_lookup", { method: "POST", body: { category: state.catalogCat, label: label }, prefer: "return=representation" });
      recordAudit("SHTOI", "pm_lookup", { label: label, category: state.catalogCat });
      inp.value = ""; renderCatalogList();
      toast("U shtua te katalogu.");
    } catch (e) { toast("Gabim: " + e.message); }
  });
  qs("#catalogNew").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); qs("#catalogAddBtn").click(); } });

  /* ---------- gjurmët (audit) ---------- */
  var TBL_LABEL = { pm_reports: "Raporti", pm_rakordime: "Akti i rakordimit", pm_documents: "Dokumenti", pm_profiles: "Profili", pm_lookup: "Katalogu" };
  var ACT_LABEL = { INSERT: "Shtoi", UPDATE: "Ndryshoi", DELETE: "Fshiu" };
  function fmtAuditTime(t) { try { return new Date(t).toLocaleString("sq-AL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) { return t; } }
  function fmtAuditDetails(d) {
    if (!d) return "—";
    return Object.keys(d).filter(function (k) { return d[k] !== null && d[k] !== ""; }).map(function (k) { return k + ": " + d[k]; }).join(" · ");
  }
  async function loadAudit() {
    var tbody = qs("#auditTableBody");
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:16px">Duke ngarkuar…</td></tr>';
    var rows = [];
    try {
      if (state.demo) rows = D.auditAll();
      else rows = await window.SB.rest("pm_audit_log?select=*&order=created_at.desc&limit=100") || [];
    } catch (e) { rows = []; }
    qs("#auditCount").textContent = rows.length ? "(" + rows.length + ")" : "";
    tbody.innerHTML = rows.length ? rows.map(function (r) {
      return "<tr><td style='white-space:nowrap'>" + fmtAuditTime(r.created_at) + "</td><td>" + esc(r.actor_email || "sistemi") +
        "</td><td><b>" + esc(ACT_LABEL[r.action] || r.action) + "</b></td><td>" + esc(TBL_LABEL[r.table_name] || r.table_name) +
        "</td><td>" + esc(fmtAuditDetails(r.details)) + "</td></tr>";
    }).join("") : '<tr><td colspan="5" style="color:var(--muted);padding:16px;text-align:center">Ende asnjë gjurmë e regjistruar.</td></tr>';
  }
  async function toggleAudit() {
    var panel = qs("#auditPanel");
    panel.hidden = !panel.hidden ? true : false;
    if (!panel.hidden) await loadAudit();
  }
  qs("#btnAuditToggle").addEventListener("click", function () { toggleAudit(); });

  /* ============================================================
     MENAXHERI — dashboard, raporte ditore/javore/mujore,
     AKT RAKORDIMI
     ============================================================ */
  var prgMonth = ["Janar","Shkurt","Mars","Prill","Maj","Qershor","Korrik","Gusht","Shtator","Tetor","Nëntor","Dhjetor"];
  function weekEndStr(mondayStr) { return U.fmtDMY(U.addDays(mondayStr, 6)); }
  function weekLabel(mondayStr) { return U.weekLabel(mondayStr); }
  function weekNumber(mondayStr) { return U.isoWeek(mondayStr); }
  function reportFor(empId, weekStr) {
    return state.reports.filter(function (r) { return r.employee_id === empId && r.week_start === weekStr; })[0] || null;
  }
  function employeeById(id) { return state.employees.filter(function (e) { return e.id === id; })[0] || null; }
  function badge(status) {
    var map = { derguar: '<span class="badge b-derguar">Dërguar</span>', draft: '<span class="badge b-draft">Draft</span>', rakordimuar: '<span class="badge b-rakordimuar">Rakordimuar</span>' };
    return map[status] || '<span class="badge b-mungon">Mungon</span>';
  }

  function managerSignature() {
    return state.reports.map(function (r) { return r.id + "|" + r.status + "|" + (r.updated_at || r.created_at || "") + "|" + ((r.metrics ? r.metrics.pct : r.week_pct) || 0); }).sort().join("~");
  }
  /* A09 — një javë, filtrim në server: pa shkarkuar gjithë historikun */
  function rowToReport(r, week) {
    return {
      id: r.report_id, employee_id: r.employee_id, week_start: week, status: r.status,
      version: r.version, week_pct: r.week_pct, done_tasks: r.done_tasks, total_tasks: r.total_tasks,
      late_tasks: r.late_tasks, checkpoints: r.checkpoints, days_active: r.days_active,
      data: r.report_data || null, updated_at: r.updated_at,
      metrics: { done: r.done_tasks, total: r.total_tasks, late: r.late_tasks,
                 checkpoints: r.checkpoints, daysActive: r.days_active, pct: r.week_pct }
    };
  }
  async function fetchWeekBundle(week) {
    var res = await Promise.all([
      window.SB.rpc("pm_week_rows", { p_week: week }),
      window.SB.rpc("pm_manager_overview", { p_week: week }),
      window.SB.rest("pm_rakordime?select=*&order=created_at.desc&limit=200")
    ]);
    var rows = res[0] || [];
    return {
      employees: rows.map(function (r) {
        return { id: r.employee_id, full_name: r.full_name, position: r.position_name, sector: r.sector, phone: r.phone || "", role: "punonjes" };
      }),
      reports: rows.filter(function (r) { return r.report_id; }).map(function (r) { return rowToReport(r, week); }),
      overview: res[1] || null,
      rakordime: res[2] || []
    };
  }
  /* Rifreskim i qetë pa mbyllur panelin e detajeve — për live/poll */
  async function refreshManagerData(source) {
    if (state.view !== "manager") return false;
    try {
      var fresh, bundle = null;
      if (state.demo) { fresh = demoReports(); state.rakordime = demoRakordime(); }
      else {
        bundle = await fetchWeekBundle(state.weekFilter);
        fresh = bundle.reports;
      }
      var sig = fresh.map(function (r) { return r.id + "|" + r.status + "|" + r.version + "|" + (r.updated_at || r.created_at || "") + "|" + ((r.metrics ? r.metrics.pct : r.week_pct) || 0); }).sort().join("~");
      if (sig === state._sig) return false;
      state._sig = sig; state.reports = fresh;
      if (bundle) {
        state.employees = bundle.employees;
        state.rakordime = bundle.rakordime;
        state.overview = bundle.overview;
      }
      renderOverview(); renderEmployeeTable();
      if (!qs("#detailPanel").hidden) renderDetail();
      if (!qs("#auditPanel").hidden) loadAudit();
      toast(source === "live" ? "Të dhënat u azhurnuan nga serveri (live)." : "Të dhënat u azhurnuan nga serveri.");
      return true;
    } catch (e) { return false; }
  }
  var _rtTimer = null;
  function startManagerRealtime() {
    if (state.demo || !window.SB.realtime) return; // modi demo — mbetet vetëm polling-u
    stopManagerRealtime();
    state._rt = window.SB.realtime("plan-monitorimi", ["pm_reports", "pm_rakordime", "pm_audit_log"], function () {
      clearTimeout(_rtTimer);
      _rtTimer = setTimeout(function () {
        if (state.view !== "manager") return;
        refreshManagerData("live"); // rifreskon edhe gjurmët nëse paneli është hapur
      }, 800); // debounce — një tufë ndryshimesh = një rifreskim
    });
  }
  function stopManagerRealtime() {
    clearTimeout(_rtTimer);
    if (state._rt) { try { state._rt.close(); } catch (e) {} state._rt = null; }
  }
  function startManagerPolling() {
    clearInterval(state.pollTimer);
    state._sig = managerSignature();
    state.pollTimer = setInterval(function () {
      if (document.hidden || state.view !== "manager") return;
      refreshManagerData("poll");
    }, 25000); // rrjet sigurie — realtime është mekanizmi kryesor
    startManagerRealtime();
  }
  async function loadManager() {
    var grid = qs("#empTableBody");
    grid.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:22px">Duke ngarkuar…</td></tr>';
    qs("#detailPanel").hidden = true;
    try {
      if (state.demo) {
        state.employees = D.PROFILES.filter(function (p) { return p.role === "punonjes"; }).concat((D.customProfiles ? D.customProfiles() : []).filter(function (p) { return p.role === "punonjes"; }));
        state.reports = demoReports();
        state.rakordime = demoRakordime();
      } else {
        var bundle = await fetchWeekBundle(state.weekFilter);
        state.employees = bundle.employees;
        state.reports = bundle.reports;
        state.rakordime = bundle.rakordime;
        state.overview = bundle.overview;
        state._sig = bundle.reports.map(function (r) { return r.id + "|" + r.status + "|" + r.version + "|" + (r.updated_at || "") + "|" + r.week_pct; }).sort().join("~");
      }
      renderOverview();
      renderEmployeeTable();
      startManagerPolling();
      if (window.PM_REM) window.PM_REM.onManagerLoaded();
    } catch (e) {
      grid.innerHTML = '<tr><td colspan="8" style="color:var(--red);padding:18px">Gabim gjatë ngarkimit: ' + esc(e.message) + '</td></tr>';
    }
  }
  function renderOverview() {
    var wf = state.weekFilter;
    var ov = state.overview;
    if (ov) { // agregat të llogaritur në server (A09)
      qs("#msEmployees").textContent = ov.employees;
      qs("#msSubmitted").textContent = ov.submitted + "/" + ov.employees;
      qs("#msAvg").textContent = ov.reports ? ov.avg_pct + "%" : "—";
      qs("#msLate").textContent = ov.late;
      var missElO = qs("#msMissing"), missing0 = ov.missing || [];
      if (missing0.length) {
        missElO.style.display = "block";
        missElO.innerHTML = "<b>Pa raport këtë javë:</b> " + missing0.map(esc).join(", ");
      } else missElO.style.display = "none";
      return;
    }
    var weekReports = state.reports.filter(function (r) { return r.week_start === wf; });
    var submitted = weekReports.filter(function (r) { return r.status === "derguar" || r.status === "rakordimuar"; });
    var avg = 0, late = 0, i;
    weekReports.forEach(function (r) { late += (r.metrics ? r.metrics.late : r.late_tasks) || 0; });
    if (weekReports.length) {
      weekReports.forEach(function (r) { avg += (r.metrics ? r.metrics.pct : r.week_pct) || 0; });
      avg = Math.round(avg / weekReports.length);
    }
    qs("#msEmployees").textContent = state.employees.length;
    qs("#msSubmitted").textContent = submitted.length + "/" + state.employees.length;
    qs("#msAvg").textContent = (weekReports.length ? avg + "%" : "—");
    qs("#msLate").textContent = late;
    var missing = state.employees.filter(function (e) { return !reportFor(e.id, wf); });
    var missEl = qs("#msMissing");
    if (missing.length) {
      missEl.style.display = "block";
      missEl.innerHTML = "<b>Pa raport këtë javë:</b> " + missing.map(function (e) { return esc(e.full_name); }).join(", ");
    } else missEl.style.display = "none";
  }
  function renderEmployeeTable() {
    var wf = state.weekFilter, tbody = qs("#empTableBody");
    tbody.innerHTML = "";
    qs("#mWeekLabel").textContent = weekLabel(wf);
    state.employees.forEach(function (e, idx) {
      var r = reportFor(e.id, wf);
      var m = r ? (r.metrics || { done: r.done_tasks, total: r.total_tasks, checkpoints: r.checkpoints, late: r.late_tasks, pct: r.week_pct }) : null;
      var tr = el("tr");
      tr.innerHTML =
        '<td class="nr">' + (idx + 1) + '</td>' +
        '<td><b>' + esc(e.full_name) + '</b><br><span style="color:var(--muted);font-size:11px">' + esc(e.position || "") + '</span></td>' +
        '<td>' + (r ? (m.done + "/" + m.total + " · " + m.pct + "%") : "—") + '</td>' +
        '<td>' + (r ? (m.checkpoints + "/" + ((r.data ? D.rowCount(r.data, "month") : 5) * 4)) : "—") + '</td>' +
        '<td>' + (r ? m.late : "—") + '</td>' +
        '<td>' + (r ? badge(r.status) : badge(null)) + '</td>';
      var tdAct = el("td"); tdAct.style.whiteSpace = "nowrap";
      var bOpen = el("button", "mini-btn", "Hap");
      bOpen.addEventListener("click", function () { openDetail(e.id); });
      var bAct = el("button", "mini-btn red", "Akt Rakordimi");
      if (!r) bAct.disabled = true, bAct.style.opacity = .45, bAct.title = "Punonjësi nuk ka raport për këtë javë";
      bAct.addEventListener("click", function () { openRakordimModal(e.id, r); });
      tdAct.appendChild(bOpen); tdAct.appendChild(document.createTextNode(" ")); tdAct.appendChild(bAct);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }
  qs("#mWeekPick").addEventListener("change", function () { state.weekFilter = this.value; qs("#mWeekPick").value = state.weekFilter; loadManager(); });
  qs("#mPrevWeek").addEventListener("click", function () { state.weekFilter = U.addDays(state.weekFilter, -7); qs("#mWeekPick").value = state.weekFilter; loadManager(); });
  qs("#mNextWeek").addEventListener("click", function () { state.weekFilter = U.addDays(state.weekFilter, 7); qs("#mWeekPick").value = state.weekFilter; loadManager(); });

  async function openDetail(empId) {
    state.selectedEmployeeId = empId; state.tab = "javore"; state.detailReport = null;
    qs("#detailPanel").hidden = false;
    renderDetail();
    qs("#detailPanel").scrollIntoView({ behavior: "smooth", block: "start" });
    if (!state.demo) {
      // raporti i plotë (me përmbajtje) lexohet vetëm për këtë punonjës/javë
      try {
        var rows = await window.SB.rest("pm_reports?employee_id=eq." + encodeURIComponent(empId) +
          "&week_start=eq." + encodeURIComponent(state.weekFilter) + "&select=*");
        state.detailReport = rows && rows[0] ? rows[0] : null;
      } catch (err) { toast("Raporti nuk u lexua: " + err.message); }
      renderDetail();
    }
  }
  async function renderDetail() {
    var e = employeeById(state.selectedEmployeeId);
    var body0 = qs("#detailBody");
    if (!e) { body0.innerHTML = ""; return; }
    var dr = state.detailReport;
    var r = (dr && dr.employee_id === e.id && dr.week_start === state.weekFilter) ? dr : reportFor(e.id, state.weekFilter);
    var body = body0;
    if (!e) { body.innerHTML = ""; return; }
    var m = r ? (r.metrics || { done: r.done_tasks, total: r.total_tasks, checkpoints: r.checkpoints, late: r.late_tasks, daysActive: r.days_active, pct: r.week_pct }) : null;
    qs("#dAvatar").textContent = e.full_name.split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    qs("#dName").textContent = e.full_name;
    qs("#dMeta").textContent = (e.position || "") + (e.sector ? " · " + e.sector : "") + " · Java: " + weekLabel(state.weekFilter);
    qsa(".tab", qs("#detailTabs")).forEach(function (t) { t.classList.toggle("on", t.getAttribute("data-tab") === state.tab); });
    var h = "";
    if (state.tab === "ditore") h = renderTabDaily(e, r);
    else if (state.tab === "mujore") h = await renderTabMonthly(e);
    else h = renderTabWeekly(e, r, m);
    // Aktet e rakordimit të punonjësit
    var acts = state.rakordime.filter(function (a) { return a.employee_id === e.id; });
    h += '<div style="margin-top:16px"><div class="sc-lab" style="margin-bottom:6px">Aktet e rakordimit</div>' +
      (acts.length ? acts.map(function (a) {
        return '<div class="act-item"><b>' + esc(a.period || "Akt") + '</b> · Vlerësim: ' + esc(a.score) + '/5 · ' + (a.acknowledged || a.acknowledgment ? "Nënshkruar ✓" : "Pa nënshkrim") + '<br><span style="color:var(--muted)">' + esc((a.conclusion || "").slice(0, 160)) + '</span></div>';
      }).join("") : '<div style="font-size:12px;color:var(--muted)">Ende asnjë akt për këtë punonjës.</div>') + '</div>';
    body.innerHTML = h;
  }
  qsa(".tab", qs("#detailTabs")).forEach(function (t) {
    t.addEventListener("click", function () { state.tab = t.getAttribute("data-tab"); renderDetail(); });
  });
  function renderTabDaily(e, r) {
    if (!r) return '<div class="panel no-print" style="box-shadow:none">Punonjësi nuk ka raport për javën e zgjedhur.</div>';
    var ws = state.weekFilter;
    var days = (r.data && r.data.week && r.data.week.days) || {};
    var names = (r.data && r.data.week && r.data.week.name) || {};
    var base = BASE_TASKS.map(function (t, i) { return (names[i] !== undefined && names[i] !== "") ? names[i] : t.name; });
    var h = '<table class="dt-table"><thead><tr><th>Dita</th><th>Data</th><th>Detyra kryer</th><th>Detajet (✓ për detyrë)</th></tr></thead><tbody>';
    for (var d = 0; d < 7; d++) {
      var date = U.addDays(ws, d);
      var done = [];
      for (var i = 0; i < base.length; i++) if (days[i] && days[i][d]) done.push(base[i]);
      h += '<tr><td><b>' + DAY_NAMES[d] + '</b></td><td>' + U.fmtDMY(date) + '</td><td>' + done.length + '/' + base.length + '</td><td>' + (done.length ? done.map(esc).join(" · ") : '<span style="color:var(--muted)">—</span>') + '</td></tr>';
    }
    h += '</tbody></table><div style="font-size:11.5px;color:var(--muted);margin-top:8px">Raporti ditor nxirret nga shënimet ✓ të planit javor për secilën ditë.</div>';
    return h;
  }
  function renderTabWeekly(e, r, m) {
    if (!r) return '<div style="color:var(--muted)">Punonjësi nuk ka raport për javën e zgjedhur.</div>';
    var d = (r.data && r.data.texts) || {};
    var h = '<div class="mstats" style="grid-template-columns:repeat(4,1fr);margin-bottom:12px">' +
      '<div class="mstat"><div class="t">Kryer / Totale</div><div class="n">' + m.done + '/' + m.total + '</div><div class="c">' + m.pct + '% e realizuar</div></div>' +
      '<div class="mstat"><div class="t">Ditë aktive</div><div class="n">' + m.daysActive + '/7</div><div class="c">nga kontrolli ditor</div></div>' +
      '<div class="mstat"><div class="t">Checkpoint-e mujore</div><div class="n">' + m.checkpoints + '/' + ((r.data ? D.rowCount(r.data, "month") : 5) * 4) + '</div><div class="c">ditët 7 · 14 · 21 · 28</div></div>' +
      '<div class="mstat"><div class="t">Me vonesë</div><div class="n">' + m.late + '</div><div class="c">statusi = me vonesë</div></div></div>';
    // KPI
    var kNames = (r.data && r.data.kpi && r.data.kpi.name) || {}, kT = (r.data && r.data.kpi && r.data.kpi.target) || {}, kA = (r.data && r.data.kpi && r.data.kpi.actual) || {}, kS = (r.data && r.data.kpi && r.data.kpi.status) || {};
    var defNames = ["Fatura të regjistruara në afat", "Pagesa pa devijime", "Mbulimi i punës së planifikuar"];
    h += '<div class="sc-lab" style="margin:10px 0 4px">KPI</div>';
    for (var i = 0; i < 3; i++) {
      var nm = kNames[i] !== undefined && kNames[i] !== "" ? kNames[i] : defNames[i];
      var s = parseNum(kT[i]), a = parseNum(kA[i]);
      var pct = (!isNaN(s) && !isNaN(a) && s > 0) ? Math.round(a / s * 100) + "%" : "—";
      h += '<div class="kpi-line"><span>' + esc(nm) + '</span><span>Syn.: <b>' + esc(kT[i] || "—") + '</b> · Arritur: <b>' + esc(kA[i] || "—") + '</b> · <b>' + pct + '</b></span></div>';
    }
    // D — përmbledhja e punonjësit
    h += '<div class="sc-lab" style="margin:14px 0 4px">Raporti javor i punonjësit</div>';
    var dLab = ["Çfarë u realizua", "Probleme / bllokime", "Rreziqe", "Veprime korrigjuese", "Plani për javën tjetër", "Mbështetje e nevojshme"];
    for (var j = 1; j <= 6; j++) {
      var v = d["d" + j];
      if (v) h += '<div class="kpi-line"><span style="color:var(--muted);min-width:170px">' + dLab[j - 1] + '</span><span style="flex:1">' + esc(v) + '</span></div>';
    }
    return h;
  }
  async function renderTabMonthly(e) {
    var month = parseInt(state.weekFilter.slice(5, 7), 10) - 1;
    var year = parseInt(state.weekFilter.slice(0, 4), 10);
    var monthReports;
    if (state.demo) {
      monthReports = state.reports.filter(function (r) {
        if (r.employee_id !== e.id) return false;
        return r.week_start.slice(0, 7) === state.weekFilter.slice(0, 7);
      }).sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
    } else {
      // A09: faqja e muajit vjen e filtruar nga serveri (max 100 javë)
      var from = state.weekFilter.slice(0, 7) + "-01";
      var to = U.addDays(U.addMonths(from, 1), -1);
      try {
        var page = await window.SB.rpc("pm_reports_page", {
          p_employee_id: e.id, p_from: from, p_to: to, p_limit: 100, p_offset: 0
        });
        monthReports = (page.rows || []).map(function (r) {
          return {
            week_start: r.week_start, week_no: r.week_no, week_pct: r.week_pct, status: r.status,
            metrics: { pct: r.week_pct, done: r.done_tasks, total: r.total_tasks, checkpoints: r.checkpoints, late: r.late_tasks }
          };
        }).reverse();
      } catch (err) { return '<div style="color:var(--red)">Historiku nuk u lexua: ' + esc(err.message) + '</div>'; }
    }
    if (!monthReports.length) return '<div style="color:var(--muted)">Asnjë raport për ' + prgMonth[month] + ' ' + year + '.</div>';
    var sumDone = 0, sumTotal = 0, sumChk = 0, sumLate = 0, sumPct = 0;
    monthReports.forEach(function (r) {
      var m = r.metrics || { done: r.done_tasks, total: r.total_tasks, checkpoints: r.checkpoints, late: r.late_tasks, pct: r.week_pct };
      sumDone += m.done; sumTotal += m.total; sumChk += m.checkpoints; sumLate += m.late; sumPct += m.pct;
    });
    var h = '<div class="mstats" style="grid-template-columns:repeat(4,1fr);margin-bottom:12px">' +
      '<div class="mstat"><div class="t">Javë të raportuara</div><div class="n">' + monthReports.length + '</div><div class="c">' + prgMonth[month] + ' ' + year + '</div></div>' +
      '<div class="mstat"><div class="t">Mesatarja e realizimit</div><div class="n">' + Math.round(sumPct / monthReports.length) + '%</div><div class="c">' + sumDone + '/' + sumTotal + ' detyra</div></div>' +
      '<div class="mstat"><div class="t">Checkpoint-e mujore</div><div class="n">' + sumChk + '</div><div class="c">gjithsej të shënuara</div></div>' +
      '<div class="mstat"><div class="t">Vonesa gjithsej</div><div class="n">' + sumLate + '</div><div class="c">statuse "me vonesë"</div></div></div>';
    h += '<div class="sc-lab" style="margin:6px 0 8px">Realizimi javë pas jave</div>';
    monthReports.forEach(function (r) {
      var m = r.metrics || { pct: r.week_pct || 0 };
      var wnum = r.week_no || U.isoWeek(r.week_start);
      h += '<div class="barrow"><span>Java ' + wnum + '</span><div class="bar" style="width:' + Math.max(2, m.pct) + '%"></div><b>' + m.pct + '%</b></div>';
    });
    return h;
  }

  /* ---------- AKT RAKORDIMI ---------- */
  var pendingRakordim = null; // { employee, report }
  function openRakordimModal(empId, report) {
    var e = employeeById(empId); if (!e || !report) return;
    pendingRakordim = { employee: e, report: report };
    qs("#rkEmp").textContent = e.full_name + " — " + (e.position || "");
    var periudhaSel = qs("#rkPeriod");
    var wnum = report.week_no || U.isoWeek(report.week_start);
    var mIdx = parseInt(report.week_start.slice(5, 7), 10) - 1, mYear = parseInt(report.week_start.slice(0, 4), 10);
    periudhaSel.innerHTML =
      '<option value="week">Java ' + wnum + '/' + mYear + ' (' + weekLabel(report.week_start) + ')</option>' +
      '<option value="month">Muaji ' + prgMonth[mIdx] + ' ' + mYear + '</option>';
    qs("#rkObject").value = "Përputhshmëria e punës së deklaruar nga punonjësi me planin javor/mujor të miratuar dhe me dokumentacionin mbështetës (fatura, orë, raporte, akte).";
    qs("#rkDocs").value = "Faturat e regjistruara në periudhën përkatëse\nDëshmitë e pagesës / ekstrakti bankar\nRegjistri i orëve dhe fletëve të pranisë\nKorrespondenca zyrtare (hyrje/dalje)\nRaportet e dorëzuara nga punonjësi";
    var m = report.metrics || { done: report.done_tasks, total: report.total_tasks, checkpoints: report.checkpoints, late: report.late_tasks, pct: report.week_pct };
    qs("#rkFindings").value =
      "Nga " + m.total + " detyra javore të planifikuara, punonjësi realizoi " + m.done + " (" + m.pct + "%).\n" +
      "Checkpoint-e mujore të shënuara: " + m.checkpoints + "/20 (ditët 7 · 14 · 21 · 28).\n" +
      "Detyra me status “me vonesë”: " + m.late + ".\n" +
      "Dokumentacioni mbështetës u verifikua dhe përputhet / nuk përputhet me shënimet (shëno në konkluzion).";
    qs("#rkConclusion").value = "";
    qs("#rkScore").value = "4";
    qs("#rkDecision").value = "miratim";
    qs("#rkAck").checked = false;
    qs("#rakordimModal").hidden = false;
  }
  qs("#rkClose").addEventListener("click", function () { qs("#rakordimModal").hidden = true; });
  qs("#rakordimModal").addEventListener("click", function (ev) { if (ev.target === this) this.hidden = true; });

  function actNumber() {
    return String(Math.floor(Math.random() * 89) + 10) + "/" + U.today().slice(0, 4);
  }
  function collectActData() {
    var p = pendingRakordim; if (!p) return null;
    var periodSel = qs("#rkPeriod");
    var wnum = p.report.week_no || U.isoWeek(p.report.week_start);
    var mIdx = parseInt(p.report.week_start.slice(5, 7), 10) - 1, mYear = parseInt(p.report.week_start.slice(0, 4), 10);
    var period = periodSel.value === "month" ? ("Muaji " + prgMonth[mIdx] + " " + mYear) : ("Java " + wnum + "/" + mYear);
    return {
      nr: actNumber(), date: U.fmtDMY(new Date()),
      org: CFG.ORG_NAME || "Administrata / Njësia juaj", orgCity: CFG.ORG_CITY || "Tiranë",
      manager: (state.profile && state.profile.full_name) || "",
      managerPos: (state.profile && state.profile.position) || "Shef",
      employee: p.employee.full_name, empPos: p.employee.position || "", empSector: p.employee.sector || "",
      period: period, object: qs("#rkObject").value.trim(),
      docs: qs("#rkDocs").value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean),
      findings: qs("#rkFindings").value.trim(),
      score: qs("#rkScore").value, decision: qs("#rkDecision").value,
      conclusion: qs("#rkConclusion").value.trim(),
      ack: qs("#rkAck").checked,
      weekPct: (p.report.metrics ? p.report.metrics.pct : p.report.week_pct) || 0
    };
  }
  var DECISION_TXT = { miratim: "PUNË E MIRATUAR — performanca e punonjësit pranohet pa vërejtje.", verjetje: "MIRATOHET ME VËREJTJE — punonjësi udhëzohet të përmirësojë pikat e shënuara më sipër.", korrigjuese: "DETYRË KORRIGJUESE — punonjësit i caktohet plan korrigjues brenda 10 ditë pune, me kontroll të përsëritur." };

  function actHTML(a) {
    var docsRows = a.docs.map(function (d) { return '<tr><td style="width:34px;text-align:center">☐</td><td>' + esc(d) + '</td></tr>'; }).join("");
    return '<!DOCTYPE html><html lang="sq"><head><meta charset="UTF-8"><title>Akt Rakordimi nr. ' + esc(a.nr) + '</title>' +
      '<style>@page{size:A4 portrait;margin:18mm 16mm;}body{font-family:Georgia,"Times New Roman",serif;font-size:12.5px;color:#111;line-height:1.55;}' +
      '.org{text-align:center;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#333;}' +
      '.org b{font-size:15px;letter-spacing:3px;}' +
      'h1{text-align:center;font-size:21px;letter-spacing:4px;margin:14px 0 2px;border-top:2.4px solid #111;border-bottom:2.4px solid #111;padding:10px 0;}' +
      '.nrline{text-align:center;font-size:11.5px;color:#444;margin-bottom:18px;}' +
      'h2{font-size:12px;letter-spacing:1.6px;text-transform:uppercase;border-bottom:1.4px solid #111;padding-bottom:4px;margin:20px 0 8px;}' +
      'table{width:100%;border-collapse:collapse;font-size:12px;}td,th{border-bottom:1px solid #bbb;padding:5px 8px;text-align:left;vertical-align:top;}' +
      '.meta td{border:none;padding:3px 0;}' +
      '.box{border:1px solid #999;padding:10px 12px;margin:6px 0;font-size:12px;white-space:pre-line;}' +
      '.sig{display:flex;gap:40px;margin-top:44px;}.sig>div{flex:1;border-top:1.6px solid #111;padding-top:6px;font-size:11.5px;}' +
      '.foot{margin-top:26px;text-align:center;font-size:9px;color:#888;letter-spacing:.6px;}</style></head><body>' +
      '<div class="org">Republika e Shqipërisë<br><b>' + esc(a.org) + '</b><br>' + esc(a.orgCity) + '</div>' +
      '<h1>AKT RAKORDIMI</h1>' +
      '<div class="nrline">Nr. ' + esc(a.nr) + ' &nbsp;·&nbsp; datë ' + esc(a.date) + '</div>' +
      '<table class="meta"><tr><td><b>Subjekt kontrolli:</b> ' + esc(a.employee) + ' — ' + esc(a.empPos) + (a.empSector ? ' · ' + esc(a.empSector) : '') + '</td></tr>' +
      '<tr><td><b>Institucioni kontrollues:</b> ' + esc(a.manager) + ' — ' + esc(a.managerPos) + '</td></tr>' +
      '<tr><td><b>Periudha e rakordimit:</b> ' + esc(a.period) + ' &nbsp;·&nbsp; Realizimi i periudhës: ' + esc(a.weekPct) + '%</td></tr></table>' +
      '<h2>1. Objekti i rakordimit</h2><div class="box">' + esc(a.object) + '</div>' +
      '<h2>2. Dokumentet e verifikuara</h2><table>' + docsRows + '</table>' +
      '<h2>3. Gjetjet e kontrollit</h2><div class="box">' + esc(a.findings) + '</div>' +
      '<h2>4. Vlerësimi i punonjësit</h2><div class="box">Niveli i performancës sipas rubrikës institucionale: <b>' + esc(a.score) + ' / 5</b></div>' +
      '<h2>5. Konkluzioni dhe vendimi</h2><div class="box">' + esc(a.conclusion || "—") + '\n\n' + esc(DECISION_TXT[a.decision] || a.decision) + '</div>' +
      '<h2>6. Njohja e punonjësit</h2><div class="box">' + (a.ack ? 'Punonjësi u njoh me përmbajtjen e këtij akti, e pranoi atë dhe nënshkroi në shenjë miratimi.' : 'Punonjësi NUK e ka nënshkruar aktin deri në datën e këtij rakordimi; njoftimi i dytë do të dërgohet brenda 3 ditë pune.') + '</div>' +
      '<div class="sig"><div>Punonjësi<br><br>' + esc(a.employee) + '<br>nënshkrimi / data</div><div>Menaxheri / Shefi<br><br>' + esc(a.manager) + '<br>nënshkrimi / data</div></div>' +
      '<div class="foot">AKT RAKORDIMI · ' + esc(a.org) + ' · gjenerohet nga Sistemi i Planifikimit &amp; Monitorimit të Punës</div>' +
      '</body></html>';
  }
  qs("#rkPrint").addEventListener("click", function () {
    var a = collectActData(); if (!a) return;
    if (!a.conclusion) { toast("Plotëso konkluzionin para gjenerimit të aktit."); return; }
    var w = window.open("", "_blank", "width=900,height=1100");
    if (!w) { toast("Lejo dritaret kërcyese (pop-ups) për printim."); return; }
    w.document.open(); w.document.write(actHTML(a)); w.document.close();
    w.focus(); setTimeout(function () { w.print(); }, 350);
  });
  qs("#rkSave").addEventListener("click", async function () {
    var a = collectActData(); if (!a) return;
    if (!a.conclusion) { toast("Plotëso konkluzionin para ruajtjes."); return; }
    var p = pendingRakordim;
    try {
      if (state.demo) {
        var all = demoRakordime();
        all.unshift({ id: "demo-rak-" + Date.now(), employee_id: p.employee.id, employee_name: p.employee.full_name, manager_name: a.manager, period: a.period, report_week: p.report.week_start, score: Number(a.score), decision: a.decision, conclusion: a.conclusion, documents_checked: qs("#rkDocs").value.trim(), findings: qs("#rkFindings").value.trim(), acknowledgment: false, acknowledged_at: null, created_at: new Date().toISOString() });
        localStorage.setItem("pm_demo_rakordime", JSON.stringify(all));
        state.rakordime = all;
      } else {
        if (p.report.status === "draft") throw new Error("Raporti nuk është dorëzuar — akti kërkon raport të dorëzuar.");
        await window.SB.rpc("pm_create_rakordim", {
          p_employee_id: p.employee.id,
          p_report_id: p.report.id,
          p_period: a.period,
          p_score: Number(a.score),
          p_decision: a.decision,
          p_findings: qs("#rkFindings").value.trim(),
          p_documents_checked: qs("#rkDocs").value.trim(),
          p_conclusion: a.conclusion
        });
        if (state.detailReport) state.detailReport.status = "rakordimuar";
        await refreshManagerData("manual");
      }
      recordAudit("RUAJTI AKTIN", "pm_rakordime", { period: a.period, score: a.score, decision: a.decision, employee_id: p.employee.id });
      toast("Akti i rakordimit u ruajt."); qs("#rakordimModal").hidden = true; renderDetail();
    } catch (e) { toast("Ruajtja e aktit dështoi: " + e.message); }
  });

  (function hashHooks() {
    var h = location.hash;
    if (h === "#regjistrim") setSignupMode(true);
    setTimeout(function () {
      if (h === "#gjurmet" && state.view === "manager") { var p = qs("#auditPanel"); if (p.hidden) toggleAudit(); }
      else if (h === "#katalogu" && state.view === "employee") openCatalog();
    }, 600);
  })();

  window.PM_APP = {
    openRakordimForSelection: function () {
      if (!state.selectedEmployeeId) return;
      var r = reportFor(state.selectedEmployeeId, state.weekFilter);
      if (!r) { toast("Punonjësi nuk ka raport për javën e zgjedhur."); return; }
      openRakordimModal(state.selectedEmployeeId, r);
    }
  };
  boot();
})();
