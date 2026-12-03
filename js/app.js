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
    weekStart: D.mondayOf(new Date()).toISOString().slice(0, 10),
    store: null, reportStatus: "draft", autosaveTimer: null,
    employees: [], reports: [], rakordime: [],
    weekFilter: D.mondayOf(new Date()).toISOString().slice(0, 10),
    selectedEmployeeId: null, tab: "javore"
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
    if (state.view === "employee") { qs("#weekPick").value = state.weekStart; loadReport(); }
    else { qs("#mWeekPick").value = state.weekFilter; loadManager(); }
  }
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
  qs("#loginForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var email = qs("#fEmail").value, pass = qs("#fPass").value, btn = qs("#btnLogin");
    btn.disabled = true; qs("#loginErr").textContent = "";
    try {
      if (state.demo) {
        var r = D.signInDemo(email, pass);
        if (!r) throw new Error("Kredenciale demo të gabuara. (punonjes@demo.al / demo123 ose menaxher@demo.al / demo123)");
        localStorage.setItem("pm_demo_session", JSON.stringify(r));
        state.session = r; state.profile = r.profile;
      } else {
        var s = await window.SB.signIn(email, pass);
        var rows = await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(s.user.id) + "&select=*");
        if (!rows || !rows.length) throw new Error("Profili nuk ekziston në pm_profiles — kërko administratorin.");
        state.session = s; state.profile = rows[0];
      }
      showApp();
    } catch (e) { qs("#loginErr").textContent = e.message; }
    btn.disabled = false;
  });
  qs("#btnLogout").addEventListener("click", async function () {
    if (state.demo) localStorage.removeItem("pm_demo_session"); else await window.SB.signOut();
    state.session = null; state.profile = null; showLogin();
  });

  /* ============================================================
     RUAJTJA E RAPORTIT (demo + real)
     ============================================================ */
  function emptyStore() {
    return { texts: {}, week: { name: {}, prio: {}, status: {}, days: {}, notes: {} }, month: { name: {}, ms: {}, status: {}, notes: {} }, kpi: { name: {}, target: {}, actual: {}, status: {}, comments: {} } };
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
  async function persistReport(status, silent) {
    var m = D.metricsOf(state.store);
    var weekNo = parseInt((state.store.texts && state.store.texts["m-java"]) || "0", 10) || null;
    var periudha = (state.store.texts && state.store.texts["m-periudha"]) || "";
    var payload = {
      employee_id: state.profile.id, week_start: state.weekStart, week_no: weekNo, periudha: periudha,
      status: status, data: state.store,
      total_tasks: m.total, done_tasks: m.done, late_tasks: m.late,
      checkpoints: m.checkpoints, days_active: m.daysActive, week_pct: m.pct
    };
    try {
      if (state.demo) {
        var all = demoReports();
        var idx = -1;
        for (var i = 0; i < all.length; i++) if (all[i].employee_id === payload.employee_id && all[i].week_start === payload.week_start) { idx = i; break; }
        var rec = Object.assign({ id: idx >= 0 ? all[idx].id : "demo-r-" + Date.now(), created_at: new Date().toISOString() }, payload, { metrics: m });
        if (idx >= 0) all[idx] = rec; else all.push(rec);
        localStorage.setItem("pm_demo_reports", JSON.stringify(all));
      } else {
        await window.SB.rest("pm_reports?on_conflict=employee_id,week_start", { method: "POST", body: payload, prefer: "resolution=merge-duplicates,return=representation" });
      }
      state.reportStatus = status;
      var stEl = qs("#saveStatus");
      stEl.textContent = status === "derguar" ? "✓ Raporti u dërgua" : "✓ Draft i ruajtur";
      stEl.className = "status ok";
      if (!silent) toast(status === "derguar" ? "Raporti u dërgua te menaxheri." : "Drafti u ruajt.");
    } catch (e) {
      qs("#saveStatus").textContent = "✗ Ruajtja dështoi";
      qs("#saveStatus").className = "status draft";
      toast("Gabim ruajtjeje: " + e.message);
    }
  }
  function scheduleAutosave() {
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(function () { persistReport(state.reportStatus === "derguar" ? "derguar" : "draft", true); }, 1500);
  }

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

  function renderForm() {
    var store = state.store;
    // A — detyrat javore
    var tbodyW = qs("#tblWeek tbody"); tbodyW.innerHTML = "";
    BASE_TASKS.forEach(function (t, i) {
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell"); name.setAttribute("contenteditable", "true");
      name.textContent = (store.week.name && store.week.name[i] !== undefined) ? store.week.name[i] : t.name;
      name.addEventListener("input", function () { store.week.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      var prioCur = (store.week.prio && store.week.prio[i]) || t.prio;
      var prioTd = el("td");
      prioTd.appendChild(makeChip(PRIO, prioCur, function (v) { store.week.prio[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(prioTd);
      var stCur = (store.week.status && store.week.status[i]) || "plan";
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, stCur, function (v) { store.week.status[i] = v; scheduleAutosave(); refreshStats(); }).wrap); tr.appendChild(stTd);
      for (var d = 0; d < 7; d++) (function (dayIdx) {
        var td = el("td", "c");
        var chk = el("button", "chk"); chk.setAttribute("type", "button");
        var on = !!(store.week.days[i] && store.week.days[i][dayIdx]);
        if (on) chk.classList.add("on");
        chk.addEventListener("click", function () {
          store.week.days[i] = store.week.days[i] || {};
          var now = !chk.classList.contains("on");
          chk.classList.toggle("on", now);
          store.week.days[i][dayIdx] = now ? 1 : 0;
          scheduleAutosave(); refreshStats();
        });
        td.appendChild(chk); tr.appendChild(td);
      })(d);
      var note = el("span", "notecell"); note.setAttribute("contenteditable", "true");
      note.textContent = (store.week.notes && store.week.notes[i]) || "";
      note.addEventListener("input", function () { store.week.notes[i] = note.textContent; scheduleAutosave(); });
      var noteTd = el("td"); noteTd.appendChild(note); tr.appendChild(noteTd);
      tbodyW.appendChild(tr);
    });
    // B — punët mujore
    var tbodyM = qs("#tblMonth tbody"); tbodyM.innerHTML = "";
    MONTH_DEFAULT.forEach(function (t, i) {
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell"); name.setAttribute("contenteditable", "true");
      name.textContent = (store.month.name && store.month.name[i] !== undefined) ? store.month.name[i] : t;
      name.addEventListener("input", function () { store.month.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      for (var w = 0; w < 4; w++) (function (weekIdx) {
        var td = el("td", "c");
        var ms = el("button", "ms"); ms.setAttribute("type", "button");
        var on = !!(store.month.ms[i] && store.month.ms[i][weekIdx]);
        ms.textContent = on ? "✓" : "✓ / —"; if (on) ms.classList.add("on");
        ms.addEventListener("click", function () {
          store.month.ms[i] = store.month.ms[i] || {};
          var now = !ms.classList.contains("on");
          ms.classList.toggle("on", now); ms.textContent = now ? "✓" : "✓ / —";
          store.month.ms[i][weekIdx] = now ? 1 : 0;
          scheduleAutosave(); refreshStats();
        });
        td.appendChild(ms); tr.appendChild(td);
      })(w);
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, (store.month.status && store.month.status[i]) || "plan", function (v) { store.month.status[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(stTd);
      var note = el("span", "notecell"); note.setAttribute("contenteditable", "true");
      note.textContent = (store.month.notes && store.month.notes[i]) || "";
      note.addEventListener("input", function () { store.month.notes[i] = note.textContent; scheduleAutosave(); });
      var noteTd = el("td"); noteTd.appendChild(note); tr.appendChild(noteTd);
      tbodyM.appendChild(tr);
    });
    // C — KPI
    var tbodyK = qs("#tblKpi tbody"); tbodyK.innerHTML = "";
    KPI_DEFAULT.forEach(function (t, i) {
      var tr = el("tr");
      tr.appendChild(el("td", "nr", String(i + 1)));
      var name = el("span", "taskcell"); name.setAttribute("contenteditable", "true");
      name.textContent = (store.kpi.name && store.kpi.name[i] !== undefined) ? store.kpi.name[i] : t.name;
      name.addEventListener("input", function () { store.kpi.name[i] = name.textContent; scheduleAutosave(); });
      var nameTd = el("td"); nameTd.appendChild(name); tr.appendChild(nameTd);
      var tgt = document.createElement("input"); tgt.type = "text"; tgt.className = "num";
      tgt.value = (store.kpi.target && store.kpi.target[i] !== undefined) ? store.kpi.target[i] : t.target;
      var tgtTd = el("td", "c"); tgtTd.appendChild(tgt); tr.appendChild(tgtTd);
      var ach = document.createElement("input"); ach.type = "text"; ach.className = "num";
      ach.value = (store.kpi.actual && store.kpi.actual[i] !== undefined) ? store.kpi.actual[i] : "";
      var achTd = el("td", "c"); achTd.appendChild(ach); tr.appendChild(achTd);
      var pctTd = el("td", "c pctcell", "—"); pctTd.setAttribute("data-pct", i); tr.appendChild(pctTd);
      var stTd = el("td");
      stTd.appendChild(makeChip(STAT, (store.kpi.status && store.kpi.status[i]) || "plan", function (v) { store.kpi.status[i] = v; scheduleAutosave(); }).wrap); tr.appendChild(stTd);
      var com = el("span", "notecell"); com.setAttribute("contenteditable", "true");
      com.textContent = (store.kpi.comments && store.kpi.comments[i]) || "";
      com.addEventListener("input", function () { store.kpi.comments[i] = com.textContent; scheduleAutosave(); });
      var comTd = el("td"); comTd.appendChild(com); tr.appendChild(comTd);
      tbodyK.appendChild(tr);
      function recalc() {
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
    });
    // tekste statike (meta + D + E)
    qsa("[data-key]", qs("#viewEmployee")).forEach(function (node) {
      var k = node.getAttribute("data-key");
      node.textContent = (store.texts && store.texts[k] !== undefined) ? store.texts[k] : "";
      node.removeEventListener("input", node._h);
      node._h = function () { store.texts[k] = node.textContent; scheduleAutosave(); };
      node.addEventListener("input", node._h);
    });
    refreshStats();
  }
  function refreshStats() {
    var store = state.store; if (!store) return;
    var m = D.metricsOf(store);
    qs("#pgTasks").textContent = m.done + "/" + m.total + " detyra të kryera (" + m.pct + "%)";
    qs("#pgDays").textContent = m.daysActive + "/7 ditë aktive";
    qs("#tileDone").textContent = m.done + "/" + m.total;
    qs("#tileDonePct").textContent = m.pct + "% e realizuar";
    qs("#tileDays").textContent = m.daysActive + "/7";
    qs("#tileCheckpoints").textContent = m.checkpoints + "/20";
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
  async function loadReport() {
    var statusEl = qs("#saveStatus"); statusEl.textContent = "Duke ngarkuar…"; statusEl.className = "status";
    qs("#docList").innerHTML = "";
    try {
      var rec = await fetchReport(state.profile.id, state.weekStart);
      if (rec) { state.store = rec.data; state.reportStatus = rec.status || "derguar"; }
      else {
        state.store = emptyStore(); state.reportStatus = "draft";
        var ws = new Date(state.weekStart + "T00:00:00"), we = new Date(ws); we.setDate(ws.getDate() + 6);
        state.store.texts = { "m-kompania": "Administrata Tatimore", "m-punetori": state.profile.full_name, "m-pozicioni": state.profile.position || "", "m-menaxheri": "Artur Shehu (Shef)", "m-java": String(D.isoWeek(ws)), "m-periudha": D.fmtDMY(ws) + " – " + D.fmtDMY(we), "e-punetori": state.profile.full_name, "e-data-1": D.fmtDMY(we) };
      }
      statusEl.textContent = state.reportStatus === "derguar" ? "Statusi: i dërguar" : "Statusi: draft";
      statusEl.className = "status " + (state.reportStatus === "derguar" ? "ok" : "draft");
      renderForm();
      loadDocs();
    } catch (e) { statusEl.textContent = "Ngarkimi dështoi: " + e.message; statusEl.className = "status draft"; }
  }
  qs("#weekPick").addEventListener("change", function () { state.weekStart = this.value; loadReport(); });
  qs("#btnSaveDraft").addEventListener("click", function () { persistReport("draft", false); });
  qs("#btnSend").addEventListener("click", function () { persistReport("derguar", false); });
  qs("#btnPrint").addEventListener("click", function () { window.print(); });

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
      toast("Dokumenti u ngarkua."); loadDocs();
    } catch (e) { toast("Ngarkimi dështoi: " + e.message); }
    this.value = "";
  });


  /* ============================================================
     MENAXHERI — dashboard, raporte ditore/javore/mujore,
     AKT RAKORDIMI
     ============================================================ */
  var prgMonth = ["Janar","Shkurt","Mars","Prill","Maj","Qershor","Korrik","Gusht","Shtator","Tetor","Nëntor","Dhjetor"];
  function weekEndStr(mondayStr) { var d = new Date(mondayStr + "T00:00:00"); d.setDate(d.getDate() + 6); return D.fmtDMY(d); }
  function weekLabel(mondayStr) { var d = new Date(mondayStr + "T00:00:00"); return D.fmtDMY(d) + " – " + weekEndStr(mondayStr); }
  function reportFor(empId, weekStr) {
    return state.reports.filter(function (r) { return r.employee_id === empId && r.week_start === weekStr; })[0] || null;
  }
  function employeeById(id) { return state.employees.filter(function (e) { return e.id === id; })[0] || null; }
  function badge(status) {
    var map = { derguar: '<span class="badge b-derguar">Dërguar</span>', draft: '<span class="badge b-draft">Draft</span>', rakordimuar: '<span class="badge b-rakordimuar">Rakordimuar</span>' };
    return map[status] || '<span class="badge b-mungon">Mungon</span>';
  }

  async function loadManager() {
    var grid = qs("#empTableBody");
    grid.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:22px">Duke ngarkuar…</td></tr>';
    qs("#detailPanel").hidden = true;
    try {
      if (state.demo) {
        state.employees = D.PROFILES.filter(function (p) { return p.role === "punonjes"; });
        state.reports = demoReports();
        state.rakordime = demoRakordime();
      } else {
        var results = await Promise.all([
          window.SB.rest("pm_profiles?role=eq.punonjes&select=*&order=full_name.asc"),
          window.SB.rest("pm_reports?select=*&order=week_start.desc"),
          window.SB.rest("pm_rakordime?select=*&order=created_at.desc")
        ]);
        state.employees = results[0] || []; state.reports = results[1] || []; state.rakordime = results[2] || [];
      }
      renderOverview();
      renderEmployeeTable();
    } catch (e) {
      grid.innerHTML = '<tr><td colspan="8" style="color:var(--red);padding:18px">Gabim gjatë ngarkimit: ' + esc(e.message) + '</td></tr>';
    }
  }
  function renderOverview() {
    var wf = state.weekFilter;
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
        '<td>' + (r ? (m.checkpoints + "/20") : "—") + '</td>' +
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
  qs("#mPrevWeek").addEventListener("click", function () { var d = new Date(state.weekFilter + "T00:00:00"); d.setDate(d.getDate() - 7); state.weekFilter = D.mondayOf(d).toISOString().slice(0, 10); qs("#mWeekPick").value = state.weekFilter; loadManager(); });
  qs("#mNextWeek").addEventListener("click", function () { var d = new Date(state.weekFilter + "T00:00:00"); d.setDate(d.getDate() + 7); state.weekFilter = D.mondayOf(d).toISOString().slice(0, 10); qs("#mWeekPick").value = state.weekFilter; loadManager(); });

  function openDetail(empId) {
    state.selectedEmployeeId = empId; state.tab = "javore";
    renderDetail();
    qs("#detailPanel").hidden = false;
    qs("#detailPanel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function renderDetail() {
    var e = employeeById(state.selectedEmployeeId);
    var r = reportFor(e.id, state.weekFilter);
    var body = qs("#detailBody");
    if (!e) { body.innerHTML = ""; return; }
    var m = r ? (r.metrics || { done: r.done_tasks, total: r.total_tasks, checkpoints: r.checkpoints, late: r.late_tasks, daysActive: r.days_active, pct: r.week_pct }) : null;
    qs("#dAvatar").textContent = e.full_name.split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    qs("#dName").textContent = e.full_name;
    qs("#dMeta").textContent = (e.position || "") + (e.sector ? " · " + e.sector : "") + " · Java: " + weekLabel(state.weekFilter);
    qsa(".tab", qs("#detailTabs")).forEach(function (t) { t.classList.toggle("on", t.getAttribute("data-tab") === state.tab); });
    var h = "";
    if (state.tab === "ditore") h = renderTabDaily(e, r);
    else if (state.tab === "mujore") h = renderTabMonthly(e);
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
    var ws = new Date(state.weekFilter + "T00:00:00");
    var days = (r.data && r.data.week && r.data.week.days) || {};
    var names = (r.data && r.data.week && r.data.week.name) || {};
    var base = BASE_TASKS.map(function (t, i) { return (names[i] !== undefined && names[i] !== "") ? names[i] : t.name; });
    var h = '<table class="dt-table"><thead><tr><th>Dita</th><th>Data</th><th>Detyra kryer</th><th>Detajet (✓ për detyrë)</th></tr></thead><tbody>';
    for (var d = 0; d < 7; d++) {
      var date = new Date(ws); date.setDate(ws.getDate() + d);
      var done = [];
      for (var i = 0; i < base.length; i++) if (days[i] && days[i][d]) done.push(base[i]);
      h += '<tr><td><b>' + DAY_NAMES[d] + '</b></td><td>' + D.fmtDMY(date) + '</td><td>' + done.length + '/' + base.length + '</td><td>' + (done.length ? done.map(esc).join(" · ") : '<span style="color:var(--muted)">—</span>') + '</td></tr>';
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
      '<div class="mstat"><div class="t">Checkpoint-e mujore</div><div class="n">' + m.checkpoints + '/20</div><div class="c">ditët 7 · 14 · 21 · 28</div></div>' +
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
  function renderTabMonthly(e) {
    var ws = new Date(state.weekFilter + "T00:00:00");
    var month = ws.getMonth(), year = ws.getFullYear();
    var monthReports = state.reports.filter(function (r) {
      if (r.employee_id !== e.id) return false;
      var d = new Date(r.week_start + "T00:00:00");
      return d.getMonth() === month && d.getFullYear() === year;
    }).sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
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
      var wnum = r.week_no || D.isoWeek(new Date(r.week_start + "T00:00:00"));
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
    var ws = new Date(report.week_start + "T00:00:00");
    var wnum = report.week_no || D.isoWeek(ws);
    periudhaSel.innerHTML =
      '<option value="week">Java ' + wnum + '/' + ws.getFullYear() + ' (' + weekLabel(report.week_start) + ')</option>' +
      '<option value="month">Muaji ' + prgMonth[ws.getMonth()] + ' ' + ws.getFullYear() + '</option>';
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
    var d = new Date();
    return String(Math.floor(Math.random() * 89) + 10) + "/" + d.getFullYear();
  }
  function collectActData() {
    var p = pendingRakordim; if (!p) return null;
    var periodSel = qs("#rkPeriod");
    var ws = new Date(p.report.week_start + "T00:00:00");
    var wnum = p.report.week_no || D.isoWeek(ws);
    var period = periodSel.value === "month" ? ("Muaji " + prgMonth[ws.getMonth()] + " " + ws.getFullYear()) : ("Java " + wnum + "/" + ws.getFullYear());
    return {
      nr: actNumber(), date: D.fmtDMY(new Date()),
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
        all.unshift({ id: "demo-rak-" + Date.now(), employee_id: p.employee.id, employee_name: p.employee.full_name, manager_name: a.manager, period: a.period, report_week: p.report.week_start, score: Number(a.score), decision: a.decision, conclusion: a.conclusion, acknowledgment: a.ack, created_at: new Date().toISOString() });
        localStorage.setItem("pm_demo_rakordime", JSON.stringify(all));
        state.rakordime = all;
      } else {
        await window.SB.rest("pm_rakordime", { method: "POST", body: { employee_id: p.employee.id, report_id: p.report.id, manager_id: state.profile.id, period: a.period, score: Number(a.score), decision: a.decision, conclusion: a.conclusion, acknowledgment: a.ack, findings: qs("#rkFindings").value.trim(), documents_checked: qs("#rkDocs").value.trim() }, prefer: "return=representation" });
        var rows = await window.SB.rest("pm_rakordime?select=*&order=created_at.desc"); state.rakordime = rows || [];
      }
      toast("Akti i rakordimit u ruajt."); qs("#rakordimModal").hidden = true; renderDetail();
    } catch (e) { toast("Ruajtja e aktit dështoi: " + e.message); }
  });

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
