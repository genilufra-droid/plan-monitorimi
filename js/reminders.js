/* ============================================================
   PM_REM — UI dhe ruajtja për mbikëqyrësin automatik
   · Punonjësi: kujtesa «Çka u bë me këtë detyrë?» (🔔 + kartelë)
   · Menaxheri: monitorimi automatik, raporti javor automatik,
     kujtesat SMS (numrat, orari i qetësisë, dërgimi, regjistri)
   Punon në demo (localStorage) dhe në Supabase (tabelat pm_questions,
   pm_notifications, pm_settings).
   ============================================================ */
(function () {
  "use strict";
  var R = window.PM_REM_CORE, CFG = window.PM_CONFIG || {};
  var ctx = null;
  var cache = { questions: [], notifications: [], settings: null, phones: {}, analysis: null, filter: "all" };
  var KEYS = { q: "pm_demo_questions", n: "pm_demo_notifications", s: "pm_demo_settings", p: "pm_demo_phones" };
  var DEFAULT_SETTINGS = { quietFrom: "21:00", quietTo: "07:00", summaryHour: "18", endpoint: "", sendEnabled: true, channels: { sms: true, inapp: true } };

  var STATUS_LABEL = { derguar: "Dërguar", demo: "Demo", pritje: "Në pritje", radhe: "Në radhë", gabim: "Gabim" };
  var SEV_CLASS = { high: "sev-high", med: "sev-med", low: "sev-low" };

  function qs(s, c) { return (c || document).querySelector(s); }
  function qsa(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]); }); }
  function demo() { return !!(ctx && ctx.state && ctx.state.demo); }
  function ls(k, d) { try { return JSON.parse(localStorage.getItem(k) || JSON.stringify(d)); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function toast(m) { if (ctx && ctx.toast) ctx.toast(m); }
  function fmtTime(t) { try { return new Date(t).toLocaleString("sq-AL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch (e) { return t || ""; } }
  /* «7», «07:00», 18 → «07:00». <input type="time"> e lë fushën BOSH me vlerë
     jo HH:MM (parazgjedhja «18»/«7» në DB) — kështu humbte ora e përmbledhjes. */
  function hhm(v) {
    var m = String(v == null ? "" : v).trim().match(/^(\d{1,2})(?::(\d{1,2}))?$/);
    if (!m) return "";
    var h = Math.min(23, parseInt(m[1], 10) || 0);
    var mi = Math.min(59, parseInt(m[2] || "0", 10) || 0);
    return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
  }
  /* Ora ruhet si numër ore («7»), që ta lexojë edhe SQL-ja (summaryHour::int). */
  function hourValue(v, fallback) {
    var t = hhm(v) || hhm(fallback) || "18:00";
    return String(parseInt(t.slice(0, 2), 10));
  }

  /* ============================================================
     RUAJTJA — demo localStorage / Supabase
     ============================================================ */
  async function loadSettings() {
    if (demo()) { cache.settings = Object.assign({}, DEFAULT_SETTINGS, ls(KEYS.s, {})); return cache.settings; }
    try {
      var rows = await window.SB.rest("pm_settings?key=eq.reminders&select=*");
      cache.settings = Object.assign({}, DEFAULT_SETTINGS, (rows && rows[0] && rows[0].value) || {});
    } catch (e) { cache.settings = Object.assign({}, DEFAULT_SETTINGS); }
    return cache.settings;
  }
  async function saveSettings(patch) {
    cache.settings = Object.assign({}, cache.settings || DEFAULT_SETTINGS, patch);
    if (demo()) { lsSet(KEYS.s, cache.settings); return; }
    await window.SB.rest("pm_settings?on_conflict=key", {
      method: "POST",
      body: { key: "reminders", value: cache.settings },
      prefer: "resolution=merge-duplicates,return=representation"
    });
  }
  function loadPhones() {
    cache.phones = demo() ? ls(KEYS.p, {}) : {};
    if (!demo() && ctx.state.employees) {
      ctx.state.employees.forEach(function (e) { if (e.phone) cache.phones[e.id] = e.phone; });
    }
    return cache.phones;
  }
  async function savePhone(employeeId, phone) {
    cache.phones[employeeId] = phone;
    if (demo()) { lsSet(KEYS.p, cache.phones); return; }
    await window.SB.rest("pm_profiles?id=eq." + encodeURIComponent(employeeId), { method: "PATCH", body: { phone: phone } });
  }

  async function loadQuestions() {
    if (demo()) { cache.questions = ls(KEYS.q, []); return cache.questions; }
    try { cache.questions = await window.SB.rest("pm_questions?select=*&order=created_at.desc") || []; }
    catch (e) { cache.questions = []; }
    return cache.questions;
  }
  async function persistQuestions(list) {
    if (!list.length) return [];
    var known = {};
    cache.questions.forEach(function (q) { known[q.id] = true; });
    var fresh = list.filter(function (q) { return !known[q.id]; });
    if (!fresh.length) return [];
    if (demo()) {
      cache.questions = fresh.concat(cache.questions).slice(0, 400);
      lsSet(KEYS.q, cache.questions);
      return fresh;
    }
    try {
      var rows = await window.SB.rest("pm_questions?on_conflict=id", {
        method: "POST", body: fresh, prefer: "resolution=ignore-duplicates,return=representation"
      });
      cache.questions = (rows || []).concat(cache.questions);
      return rows || [];
    } catch (e) { return []; }
  }
  async function markAnswered(q, kind, note) {
    var at = new Date().toISOString();
    if (demo()) {
      cache.questions = cache.questions.map(function (x) {
        if (x.id !== q.id) return x;
        return Object.assign({}, x, { status: "answered", answer_kind: kind, answer_note: note || "", answered_at: at });
      });
      lsSet(KEYS.q, cache.questions);
      return;
    }
    await window.SB.rest("pm_questions?id=eq." + encodeURIComponent(q.id), {
      method: "PATCH", body: { status: "answered", answer_kind: kind, answer_note: note || "", answered_at: at }
    });
    cache.questions = cache.questions.map(function (x) {
      return x.id === q.id ? Object.assign({}, x, { status: "answered", answer_kind: kind, answer_note: note || "", answered_at: at }) : x;
    });
  }
  async function loadNotifications() {
    if (demo()) { cache.notifications = ls(KEYS.n, []); return cache.notifications; }
    try { cache.notifications = await window.SB.rest("pm_notifications?select=*&order=created_at.desc&limit=60") || []; }
    catch (e) { cache.notifications = []; }
    return cache.notifications;
  }
  async function addNotification(n) {
    cache.notifications = [n].concat(cache.notifications).slice(0, 200);
    if (demo()) { lsSet(KEYS.n, cache.notifications); return; }
    try { await window.SB.rest("pm_notifications", { method: "POST", body: n }); } catch (e) {}
  }

  /* ============================================================
     ANALIZA
     ============================================================ */
  function selfAnalysis() {
    var st = ctx.state, p = st.profile;
    var rep = {
      id: "self", employee_id: p.id, week_start: st.weekStart,
      status: st.reportStatus, data: st.store, metrics: window.PM_DEMO.metricsOf(st.store),
      week_pct: window.PM_DEMO.metricsOf(st.store).pct
    };
    return R.analyze({
      employees: [{ id: p.id, full_name: p.full_name }],
      reports: [rep],
      weekStart: st.weekStart,
      now: new Date()
    });
  }
  function managerAnalysis() {
    var st = ctx.state;
    var emps = (st.employees || []).filter(function (e) { return e.role !== "menaxher"; })
      .map(function (e) { return { id: e.id, full_name: e.full_name, position: e.position, phone: e.phone }; });
    return R.analyze({ employees: emps, reports: st.reports || [], weekStart: st.weekFilter, now: new Date() });
  }

  /* ============================================================
     PUNONJËSI — 🔔 + «Çka u bë me këtë detyrë?»
     ============================================================ */
  function pendingForMe() {
    var id = ctx.state.profile.id;
    return cache.questions.filter(function (q) { return q.employee_id === id && q.status === "open"; });
  }
  function updateBell() {
    var bell = qs("#btnBell"), count = qs("#bellCount");
    if (!bell || !count) return;
    var isEmp = ctx.state.view === "employee";
    var n = isEmp ? pendingForMe().length : 0;
    bell.hidden = !isEmp;
    count.textContent = n;
    bell.classList.toggle("has", n > 0);
    bell.title = n ? n + " detyra pa përgjigje" : "Nuk ka kujtesa";
  }
  var guardTimer = null;
  async function onEmployeeLoaded() {
    loadPhones();
    await loadQuestions();
    // krijo pyetjet që mungojnë (një herë secila)
    var a = selfAnalysis();
    var fresh = R.buildQuestions(a);
    if (fresh.length) await persistQuestions(fresh);
    renderNextStep();
    updateBell();
    if (!guardTimer) {
      guardTimer = setInterval(function () {
        if (document.hidden || !ctx || !ctx.state.profile) return;
        if (ctx.state.view === "employee") onEmployeeLoaded();
      }, 60000); // roja e mbikëqyrësit — kontroll çdo minutë
    }
  }
  function renderNextStep() {
    var card = qs("#nextStepCard"); if (!card) return;
    var pending = pendingForMe();
    if (!pending.length) { card.hidden = true; return; }
    card.hidden = false;
    var phone = cache.phones[ctx.state.profile.id] || "";
    card.innerHTML =
      '<div class="ns-icon">🔔</div>' +
      '<div class="ns-body">' +
        '<div class="ns-title">Ke ' + pending.length + ' detyra pa kryer — Çka u bë?</div>' +
        '<div class="ns-sub">Sistemi mbikëqyrësi i kontrollon detyrat çdo ditë. Përgjigju me një klik dhe plani përditësohet vetë.' +
        (phone ? ' Kujtesat vijnë me SMS te <b>' + esc(phone) + '</b>.' : '') + '</div>' +
        '<button class="btn btn-red" id="btnOpenQuestions">Përgjigju tani</button>' +
      '</div>';
    qs("#btnOpenQuestions").addEventListener("click", openQuestions);
  }
  function openQuestions() {
    var pending = pendingForMe();
    if (!pending.length) { toast("Nuk ke kujtesa të hapura."); return; }
    var box = qs("#questionBody");
    qs("#questionModal").hidden = false;
    renderAllQuestions(box, pending);
  }
  function renderAllQuestions(box, list) {
    box.innerHTML = list.map(function (q, i) {
      return '<div class="q-card" data-qid="' + esc(q.id) + '">' +
        '<div class="q-head"><span class="q-n">' + (i + 1) + '/' + list.length + '</span>' +
        '<b>' + esc(q.task_name || (q.kind === "report_missing" ? "Raporti i javës" : "Detyra")) + '</b></div>' +
        '<div class="q-detail">' + esc(q.detail) + '</div>' +
        '<div class="q-btns">' +
          '<button class="mini-btn q-ans" data-kind="done">✓ Përfundova</button>' +
          '<button class="mini-btn q-ans" data-kind="work">▶ Në punë</button>' +
          '<button class="mini-btn q-ans" data-kind="postponed">⏸ U shty</button>' +
          '<button class="mini-btn q-ans" data-kind="notneeded">— Nuk ishte e nevojshme</button>' +
        '</div>' +
        '<input type="text" class="q-note" maxlength="140" placeholder="Shënim i shkurtër (opsional)">' +
      '</div>';
    }).join("") + '<div class="q-foot">Përgjigjet përditësojnë menjëherë planin e punës dhe i shfaqen menaxherit.</div>';

    qsa(".q-ans", box).forEach(function (b) {
      b.addEventListener("click", async function () {
        var card = b.closest(".q-card");
        var qid = card.getAttribute("data-qid");
        var q = list.filter(function (x) { return x.id === qid; })[0];
        var note = qs(".q-note", card).value.trim();
        b.disabled = true;
        try {
          await answerQuestion(q, b.getAttribute("data-kind"), note);
          card.remove();
          var rest = pendingForMe();
          if (!rest.length) {
            qs("#questionBody").innerHTML = '<div class="q-empty">✓ Të gjitha detyrat u përgjigjën. Kujtesat u mbyllën.</div>';
            setTimeout(function () { qs("#questionModal").hidden = true; }, 1100);
          } else renderAllQuestions(qs("#questionBody"), rest);
        } catch (e) { toast("Ruajtja dështoi: " + e.message); b.disabled = false; }
      });
    });
  }
  async function answerQuestion(q, kind, note) {
    var statusMap = { done: "done", work: "work", postponed: "plan", notneeded: "na" };
    var status = statusMap[kind] || "work";
    var s = ctx.state.store;
    var applied = false;

    if (s && q.week_start === ctx.state.weekStart) {
      if (q.kind === "report_missing" || q.kind === "draft_unsent") {
        // s'ka detyrë konkrete — përgjigjja vetëm regjistrohet
      } else if (ctx.state.reportStatus !== "draft") {
        // A03: raporti i dorëzuar nuk ndryshohet nga kujtesat; menaxheri e rihap
        toast("Raporti është dorëzuar — përgjigjja u regjistrua, menaxheri sheh kërkesën për rihapje.");
      } else if (typeof q.task_index === "number") {
        s.week.status = s.week.status || {};
        s.week.status[q.task_index] = status;
        if (kind === "done") {
          var dayIdx = (new Date().getDay() + 6) % 7;
          s.week.days = s.week.days || {};
          s.week.days[q.task_index] = s.week.days[q.task_index] || {};
          s.week.days[q.task_index][dayIdx] = 1;
        }
        if (note) { s.week.notes = s.week.notes || {}; s.week.notes[q.task_index] = note; }
        applied = true;
        ctx.render();
        await ctx.persist(ctx.state.reportStatus === "derguar" ? "derguar" : "draft", true);
      }
    }
    await markAnswered(q, kind, note);
    await persistQuestions(R.buildQuestions(selfAnalysis()));
    updateBell(); renderNextStep();
    if (applied) toast("Plani u përditësua sipas përgjigjes.");
    else toast("Përgjigjja u regjistrua.");
  }

  /* ============================================================
     MENAXHERI
     ============================================================ */
  var bound = false;
  async function onManagerLoaded() {
    if (!ctx.state.profile || ctx.state.profile.role !== "menaxher") return;
    await loadSettings(); loadPhones(); await loadNotifications(); await loadQuestions();
    bindManagerUI();
    renderMonitor();
    renderAutoReport();
    renderReminders();
  }
  function bindManagerUI() {
    if (bound) return;
    bound = true;
    ["#btnMonMonitor", "#btnMonReport", "#btnMonRemind"].forEach(function (id) {
      var b = qs(id); if (!b) return;
      b.addEventListener("click", function () {
        var target = id === "#btnMonMonitor" ? "#monitorPanel" : id === "#btnMonReport" ? "#autoReportPanel" : "#reminderPanel";
        ["#monitorPanel", "#autoReportPanel", "#reminderPanel"].forEach(function (p) {
          var el = qs(p); if (el) el.hidden = (p !== target) ? true : el.hidden;
        });
        var panel = qs(target);
        panel.hidden = !panel.hidden;
        qsa(".monbtn").forEach(function (x) { x.classList.toggle("on", !qs("#" + x.getAttribute("data-panel")).hidden); });
        if (!panel.hidden) {
          if (target === "#monitorPanel") renderMonitor();
          if (target === "#autoReportPanel") renderAutoReport();
          if (target === "#reminderPanel") renderReminders();
          panel.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });
    var scan = qs("#btnScanNow");
    if (scan) scan.addEventListener("click", async function () {
      scan.disabled = true;
      await loadQuestions();
      var a = managerAnalysis();
      var created = await persistQuestions(R.buildQuestions(a));
      renderMonitor();
      scan.disabled = false;
      toast("Skanimi përfundoi: " + a.items.length + " raste, " + created.length + " kujtesa të reja.");
    });
    qsa("#monFilters .pill").forEach(function (b) {
      b.addEventListener("click", function () { cache.filter = b.getAttribute("data-filter"); renderMonitor(); });
    });
    var printBtn = qs("#btnPrintAuto");
    if (printBtn) printBtn.addEventListener("click", printAutoReport);
    var csvBtn = qs("#btnCsvAuto");
    if (csvBtn) csvBtn.addEventListener("click", downloadAutoCsv);
    var saveSet = qs("#btnSaveRemSettings");
    if (saveSet) saveSet.addEventListener("click", saveRemSettings);
    var send = qs("#btnSendReminders");
    if (send) send.addEventListener("click", function () { sendReminders(send); });
    var smsClose = qs("#smsClose"); if (smsClose) smsClose.addEventListener("click", function () { qs("#smsModal").hidden = true; });
    var smsSend = qs("#smsSend"); if (smsSend) smsSend.addEventListener("click", sendSingleSms);
    var qClose = qs("#questionClose"); if (qClose) qClose.addEventListener("click", function () { qs("#questionModal").hidden = true; });
    var quest = qs("#questionModal");
    if (quest) quest.addEventListener("click", function (e) { if (e.target === this) this.hidden = true; });
  }

  function severityPill(sev) {
    var label = sev === "high" ? "E lartë" : sev === "med" ? "Mesatare" : "E ulët";
    return '<span class="sev ' + SEV_CLASS[sev] + '">' + label + '</span>';
  }

  function renderMonitor() {
    var box = qs("#monitorBody"); if (!box) return;
    var a = managerAnalysis();
    cache.analysis = a;
    var items = a.items;
    var riskList = Object.keys(a.byEmployee).map(function (id) { return a.byEmployee[id]; })
      .sort(function (x, y) { return y.risk - x.risk; });

    var counts = { high: 0, med: 0, low: 0 };
    items.forEach(function (i) { counts[i.severity]++; });
    var top = '<div class="mon-stats">' +
      '<div class="mstat"><div class="t">Raste gjithsej</div><div class="n">' + items.length + '</div><div class="c">java ' + esc(R.weekLabel(ctx.state.weekFilter)) + '</div></div>' +
      '<div class="mstat"><div class="t">Rëndësi e lartë</div><div class="n red">' + counts.high + '</div><div class="c">kërkojnë veprim sot</div></div>' +
      '<div class="mstat"><div class="t">Rëndësi mesatare</div><div class="n amber">' + counts.med + '</div><div class="c">për ndjekje</div></div>' +
      '<div class="mstat"><div class="t">Punonjës me risk</div><div class="n">' + riskList.filter(function (r) { return r.risk > 0; }).length + '</div><div class="c">me të paktën 1 sinjalizim</div></div>' +
      '</div>';

    var riskHTML = riskList.length ? '<div class="risk-list">' + riskList.map(function (r) {
      return '<div class="risk-row"><span class="risk-name">' + esc(r.employee.full_name) + '</span>' +
        '<div class="risk-bar"><i style="width:' + r.risk + '%"></i></div><b>' + r.risk + '</b></div>';
    }).join("") + '</div>' : '<div class="mon-empty">Asnjë punonjës për këtë javë.</div>';

    var filtered = cache.filter === "all" ? items : items.filter(function (i) { return i.kind === cache.filter; });
    var rowsHTML = filtered.length ? filtered.map(function (it) {
      return '<tr>' +
        '<td>' + severityPill(it.severity) + '</td>' +
        '<td><b>' + esc(it.employee_name) + '</b><br><span class="muted-sm">' + esc(it.kind_label) + '</span></td>' +
        '<td>' + esc(it.title) + '<br><span class="muted-sm">' + esc(it.detail) + '</span></td>' +
        '<td class="nowrap">' + fmtTime(new Date()) + '</td>' +
        '<td class="nowrap"><button class="mini-btn" data-write="' + esc(it.employee_id) + '" data-name="' + esc(it.employee_name) + '">Shkruaj</button></td>' +
      '</tr>';
    }).join("") : '<tr><td colspan="5" class="mon-empty">Nuk ka raste për këtë filtër.</td></tr>';

    box.innerHTML = top + '<div class="sc-lab" style="margin:10px 0 6px">Risku sipas punonjësit (0–100)</div>' + riskHTML +
      '<div class="sc-lab" style="margin:16px 0 6px">Lista e rasteve</div>' +
      '<div class="mon-filters" id="monFilters">' +
        filt("all", "Të gjitha") + filt("report_missing", "Pa raport") + filt("task_late", "Me vonesë") +
        filt("task_work", "Në punë") + filt("task_plan", "Nuk e filloi") + filt("draft_unsent", "Draft") +
      '</div>' +
      '<div class="tbl-scroll"><table class="dt-table"><thead><tr><th>Rëndësia</th><th>Punonjësi</th><th>Rasti</th><th>Koha</th><th></th></tr></thead><tbody>' + rowsHTML + '</tbody></table></div>';

    qsa("#monFilters .pill", box).forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-filter") === cache.filter);
      b.addEventListener("click", function () { cache.filter = b.getAttribute("data-filter"); renderMonitor(); });
    });
    qsa("[data-write]", box).forEach(function (b) {
      b.addEventListener("click", function () { openSms(b.getAttribute("data-write"), b.getAttribute("data-name")); });
    });
  }
  function filt(key, label) {
    return '<button class="pill' + (cache.filter === key ? " on" : "") + '" data-filter="' + key + '">' + label + '</button>';
  }

  function renderAutoReport() {
    var box = qs("#autoReportBody"); if (!box) return;
    var a = managerAnalysis();
    var st = ctx.state, wf = st.weekFilter;
    var emps = (st.employees || []).filter(function (e) { return e.role !== "menaxher"; });
    var reports = (st.reports || []).filter(function (r) { return r.week_start === wf; });
    var sent = reports.filter(function (r) { return r.status === "derguar" || r.status === "rakordimuar"; });
    var done = 0, total = 0, late = 0, pctSum = 0;
    reports.forEach(function (r) {
      var m = r.metrics || { done: r.done_tasks || 0, total: r.total_tasks || 0, late: r.late_tasks || 0, pct: r.week_pct || 0 };
      done += m.done || 0; total += m.total || 0; late += m.late || 0; pctSum += m.pct || 0;
    });
    var avgPct = reports.length ? Math.round(pctSum / reports.length) : 0;
    var avgRisk = emps.length ? Math.round(emps.reduce(function (s, e) { return s + (a.risks[e.id] || 0); }, 0) / emps.length) : 0;
    var missing = emps.filter(function (e) { return !reports.some(function (r) { return r.employee_id === e.id; }); });

    var head = '<div class="mon-stats">' +
      '<div class="mstat"><div class="t">Punonjës</div><div class="n">' + emps.length + '</div><div class="c">në ekip</div></div>' +
      '<div class="mstat"><div class="t">Detyra të kryera</div><div class="n">' + done + '/' + total + '</div><div class="c">' + avgPct + '% realizim mesatar</div></div>' +
      '<div class="mstat"><div class="t">Raporte që mungojnë</div><div class="n red">' + missing.length + '</div><div class="c">pa plan/raport</div></div>' +
      '<div class="mstat"><div class="t">Risk mesatar</div><div class="n">' + avgRisk + '</div><div class="c">' + late + ' detyra me vonesë</div></div>' +
      '</div>';

    var rows = emps.map(function (e) {
      var r = reports.filter(function (x) { return x.employee_id === e.id; })[0];
      var m = r ? (r.metrics || { done: r.done_tasks || 0, total: r.total_tasks || 0, late: r.late_tasks || 0, pct: r.week_pct || 0 }) : null;
      var risk = a.risks[e.id] || 0;
      var stTxt = !r ? '<span class="badge b-mungon">Mungon</span>' : r.status === "derguar" || r.status === "rakordimuar" ? '<span class="badge b-derguar">Po</span>' : '<span class="badge b-draft">Draft</span>';
      return '<tr><td><b>' + esc(e.full_name) + '</b><br><span class="muted-sm">' + esc(e.position || "") + '</span></td>' +
        '<td>' + (m ? m.pct + '%' : '—') + '</td>' +
        '<td><b class="' + (risk >= 45 ? "red" : risk >= 18 ? "amber" : "") + '">' + risk + '</b></td>' +
        '<td>' + (m ? m.done + '/' + m.total : '—') + '</td>' +
        '<td>' + (m ? m.late : '—') + '</td>' +
        '<td>' + stTxt + '</td></tr>';
    }).join("");

    var narrative = "Për javën " + R.weekLabel(wf) + ", ekipi ka " + emps.length + " punonjës: " +
      "raporte të dorëzuara " + sent.length + ", pa raport " + missing.length + ". " +
      "Realizimi mesatar është " + avgPct + "% me " + done + " detyra të kryera nga " + total + " të planifikuara dhe " + late + " detyra me vonesë. " +
      "Sistemi ka " + a.items.length + " sinjalizime aktive" +
      (a.items.filter(function (i) { return i.severity === "high"; }).length ?
        ", prej të cilave " + a.items.filter(function (i) { return i.severity === "high"; }).length + " me rëndësi të lartë që kërkojnë veprim sot." : ".") +
      (missing.length ? " Pa raport: " + missing.map(function (e) { return e.full_name; }).join(", ") + "." : "");

    box.innerHTML = head +
      '<div class="narr">' + esc(narrative) + '</div>' +
      '<div class="tbl-scroll"><table class="dt-table"><thead><tr><th>Punonjësi</th><th>Realizimi</th><th>Risku</th><th>Kryer</th><th>Vonesa</th><th>Raporti</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="report-actions no-print"><button class="btn btn-out" id="btnPrintAuto2">🖨 Printo</button><button class="btn btn-out" id="btnCsvAuto2">⬇ Shkarko Excel (.csv)</button></div>';
    var p2 = qs("#btnPrintAuto2"), c2 = qs("#btnCsvAuto2");
    if (p2) p2.addEventListener("click", printAutoReport);
    if (c2) c2.addEventListener("click", downloadAutoCsv);
  }

  function printAutoReport() {
    var st = ctx.state, wf = st.weekFilter;
    var a = managerAnalysis();
    var emps = (st.employees || []).filter(function (e) { return e.role !== "menaxher"; });
    var reports = (st.reports || []).filter(function (r) { return r.week_start === wf; });
    var rows = emps.map(function (e) {
      var r = reports.filter(function (x) { return x.employee_id === e.id; })[0];
      var m = r ? (r.metrics || { done: r.done_tasks || 0, total: r.total_tasks || 0, late: r.late_tasks || 0, pct: r.week_pct || 0 }) : null;
      return '<tr><td>' + esc(e.full_name) + '</td><td>' + (m ? m.pct + '%' : '—') + '</td><td>' + (a.risks[e.id] || 0) +
        '</td><td>' + (m ? m.done + '/' + m.total : '—') + '</td><td>' + (m ? m.late : '—') + '</td><td>' +
        (!r ? 'Mungon' : (r.status === "draft" ? 'Draft' : 'Po')) + '</td></tr>';
    }).join("");
    var alerts = a.items.slice(0, 40).map(function (i) {
      return '<tr><td>' + esc(i.employee_name) + '</td><td>' + esc(i.kind_label) + '</td><td>' + esc(i.title) + '</td></tr>';
    }).join("");
    var w = window.open("", "_blank", "width=900,height=1100");
    if (!w) { toast("Lejo dritaret kërcyese për printim."); return; }
    w.document.open();
    w.document.write('<!DOCTYPE html><html lang="sq"><head><meta charset="UTF-8"><title>Raporti javor automatik</title>' +
      '<style>@page{size:A4 portrait;margin:16mm;}body{font-family:Georgia,serif;font-size:12px;color:#111;line-height:1.5;}' +
      'h1{font-size:19px;letter-spacing:2px;text-align:center;border-top:2px solid #111;border-bottom:2px solid #111;padding:9px 0;margin:8px 0 4px;}' +
      '.sub{text-align:center;color:#555;font-size:11px;margin-bottom:16px;}h2{font-size:12px;letter-spacing:1.4px;text-transform:uppercase;border-bottom:1px solid #111;padding-bottom:3px;margin:18px 0 6px;}' +
      'table{width:100%;border-collapse:collapse;font-size:11.5px;}th,td{border-bottom:1px solid #bbb;padding:5px 7px;text-align:left;}' +
      'th{font-size:9px;text-transform:uppercase;letter-spacing:.8px;color:#444;}.narr{border:1px solid #999;padding:10px;font-size:11.5px;line-height:1.6;}' +
      '.foot{margin-top:20px;text-align:center;font-size:9px;color:#888;}</style></head><body>' +
      '<h1>RAPORTI JAVOR AUTOMATIK I MONITORIMIT</h1>' +
      '<div class="sub">' + esc((CFG.ORG_NAME || "Organizata")) + ' · Java ' + esc(R.weekLabel(wf)) + ' · gjeneruar ' + esc(new Date().toLocaleString("sq-AL")) + '</div>' +
      '<h2>1. Përmbledhja për punonjës</h2><table><tr><th>Punonjësi</th><th>Realizimi</th><th>Risku</th><th>Kryer</th><th>Vonesa</th><th>Raporti</th></tr>' + rows + '</table>' +
      '<h2>2. Rastet që kërkojnë veprim (' + a.items.length + ')</h2>' +
      (alerts ? '<table><tr><th>Punonjësi</th><th>Lloji</th><th>Rasti</th></tr>' + alerts + '</table>' : '<div class="narr">Asnjë rast i hapur për këtë javë.</div>') +
      '<h2>3. Konkluzion</h2><div class="narr">Raporti gjenerohet automatikisht nga motori i mbikëqyrësit: kontrolli i detyrave të pa kryera, raporteve që mungojnë, pikave të kontrollit dhe KPI-ve. Menaxheri duhet të ndjekë rastet me rëndësi të lartë brenda ditës dhe të kërkojë përgjigje «Çka u bë me këtë detyrë?» për çdo detyrë të hapur.</div>' +
      '<div class="foot">Plan Monitorimi &amp; Raportimi i Punës · raport automatik</div></body></html>');
    w.document.close(); w.focus();
    setTimeout(function () { w.print(); }, 400);
  }

  function downloadAutoCsv() {
    var st = ctx.state, wf = st.weekFilter, a = managerAnalysis();
    var emps = (st.employees || []).filter(function (e) { return e.role !== "menaxher"; });
    var reports = (st.reports || []).filter(function (r) { return r.week_start === wf; });
    // A09: CSV me quoting të saktë dhe neutralizim të formulave
    var rows = [["Punonjesi", "Pozicioni", "Realizimi %", "Risku", "Detyra te kryera", "Detyra totale", "Vonesa", "Raporti", "Raste aktive"]];
    emps.forEach(function (e) {
      var r = reports.filter(function (x) { return x.employee_id === e.id; })[0];
      var m = r ? (r.metrics || { done: r.done_tasks || 0, total: r.total_tasks || 0, late: r.late_tasks || 0, pct: r.week_pct || 0 }) : null;
      var cases = a.items.filter(function (i) { return i.employee_id === e.id; }).length;
      rows.push([e.full_name, e.position || "", m ? m.pct : "", a.risks[e.id] || 0, m ? m.done : "", m ? m.total : "", m ? m.late : "",
        !r ? "Mungon" : (r.status === "draft" ? "Draft" : "Po"), cases]);
    });
    window.PM_UTIL.downloadCsv("raport-monitorimi-" + wf + ".csv", rows);
    toast("Raporti u shkarkua si CSV.");
  }

  /* ---------- KUJTESAT: konfigurimi ---------- */
  function renderReminders() {
    var box = qs("#reminderBody"); if (!box) return;
    var s = cache.settings || DEFAULT_SETTINGS;
    var emps = (ctx.state.employees || []).filter(function (e) { return e.role !== "menaxher"; });
    var phones = loadPhones();

    box.innerHTML =
      '<div class="rem-grid">' +
        '<div class="rem-box">' +
          '<div class="sc-lab">Ku konfigurohen kujtesat</div>' +
          '<p class="rem-p">Kujtesat dërgohen vetë nga menaxheri: sistemi përgatit një mesazh për çdo punonjës që ka detyra të pa kryer. Shkruaj numrin e telefonit, cakto orarin dhe shtyp «Dërgo kujtesat».</p>' +
          '<label class="rem-lab">Ora e fillimit të qetësisë</label><input type="time" id="remQuietFrom" value="' + esc(hhm(s.quietFrom)) + '">' +
          '<label class="rem-lab">Ora e përfundimit të qetësisë</label><input type="time" id="remQuietTo" value="' + esc(hhm(s.quietTo)) + '">' +
          '<label class="rem-lab">Ora e përmbledhjes ditore</label><input type="time" id="remSummaryHour" value="' + esc(hhm(s.summaryHour)) + '">' +
        '<label class="rem-lab" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="remEnabled" style="width:auto" ' + (s.sendEnabled === false ? "" : "checked") + '> Dërgimi i kujtesave është i aktivizuar</label>' +
          '<label class="rem-lab">Adresa e funksionit send-sms (opsionale)</label>' +
          '<input type="text" id="remEndpoint" placeholder="https://<projekti>.functions.supabase.co/send-sms" value="' + esc(s.endpoint || "") + '">' +
          '<div class="rem-hint">Pa këtë adresë, mesazhet shfaqen si lidhje <b>sms:</b> për t\'i dërguar nga telefoni — asgjë nuk humbet.</div>' +
          '<div class="rem-actions"><button class="btn btn-out" id="btnSaveRemSettings">Ruaj orarin</button>' +
          '<button class="btn btn-red" id="btnSendReminders">📨 Dërgo kujtesat</button></div>' +
        '</div>' +
        '<div class="rem-box">' +
          '<div class="sc-lab">Numrat e telefonit të punonjësve</div>' +
          '<div class="tbl-scroll"><table class="dt-table"><thead><tr><th>Punonjësi</th><th>Telefoni</th><th>Rivendosja</th></tr></thead><tbody>' +
          (emps.length ? emps.map(function (e) {
            return '<tr><td><b>' + esc(e.full_name) + '</b><br><span class="muted-sm">' + esc(e.position || "") + '</span></td>' +
              '<td><input class="phone-inp" data-emp="' + esc(e.id) + '" type="tel" placeholder="+355 6X XXX XXXX" value="' + esc(phones[e.id] || "") + '"></td>' +
              '<td class="nowrap"><button class="mini-btn" data-admcode="' + esc(e.id) + '" data-name="' + esc(e.full_name) + '">Kod</button>' +
              '<button class="mini-btn" data-admemail="' + esc(e.id) + '" data-name="' + esc(e.full_name) + '">Email</button></td></tr>';
          }).join("") : '<tr><td colspan="3" class="mon-empty">Asnjë punonjës në ekip.</td></tr>') +
          '</tbody></table></div>' +
          '<div id="admCodeBox" class="adm-code" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="sc-lab" style="margin:18px 0 6px">Regjistri i kujtesave</div>' +
      '<div class="tbl-scroll"><table class="dt-table"><thead><tr><th>Kur</th><th>Punonjësi</th><th>Mesazhi</th><th>Statusi</th></tr></thead><tbody>' +
      (cache.notifications.length ? cache.notifications.slice(0, 40).map(function (n) {
        var stTxt = (STATUS_LABEL[n.status] || n.status || "—") + (n.verified_at && n.status === "derguar" ? " ✓" : "");
        var link = (n.status === "pritje" && n.to_phone) ? ' <a href="sms:' + esc(n.to_phone) + '">sms: ' + esc(n.to_phone) + '</a>' : '';
        return '<tr><td class="nowrap">' + fmtTime(n.created_at) + '</td><td>' + esc(n.employee_name || n.employee_id) + '</td>' +
          '<td class="msg-cell">' + esc(n.message) + link + (n.error ? '<br><span class="red">' + esc(n.error) + '</span>' : '') + '</td>' +
          '<td><span class="st-pill st-' + esc(n.status) + '">' + esc(stTxt) + '</span></td></tr>';
      }).join("") : '<tr><td colspan="4" class="mon-empty">Ende asnjë kujtesë e dërguar. Konfiguro numrat dhe shtyp «Dërgo kujtesat».</td></tr>') +
      '</tbody></table></div>';

    qsa(".phone-inp", box).forEach(function (inp) {
      inp.addEventListener("change", async function () {
        try { await savePhone(inp.getAttribute("data-emp"), inp.value.trim()); toast("Numri u ruajt."); }
        catch (e) { toast("Ruajtja e numrit dështoi: " + e.message); }
      });
    });
    qsa("[data-admcode]", box).forEach(function (b) {
      b.addEventListener("click", function () { adminCode(b.getAttribute("data-admcode"), b.getAttribute("data-name")); });
    });
    qsa("[data-admemail]", box).forEach(function (b) {
      b.addEventListener("click", function () { adminEmail(b.getAttribute("data-admemail"), b.getAttribute("data-name")); });
    });
    var saveBtn = qs("#btnSaveRemSettings");
    if (saveBtn) saveBtn.addEventListener("click", saveRemSettings);
    var sendBtn = qs("#btnSendReminders");
    if (sendBtn) sendBtn.addEventListener("click", function () { sendReminders(sendBtn); });
  }

  async function saveRemSettings() {
    var prev = cache.settings || DEFAULT_SETTINGS;
    var enabled = qs("#remEnabled") ? !!qs("#remEnabled").checked : true;
    var patch = {
      quietFrom: hhm(qs("#remQuietFrom").value) || hhm(prev.quietFrom) || "21:00",
      quietTo: hhm(qs("#remQuietTo").value) || hhm(prev.quietTo) || "07:00",
      summaryHour: hourValue(qs("#remSummaryHour").value, prev.summaryHour),
      sendEnabled: enabled,
      channels: { sms: enabled, inapp: true },
      endpoint: (qs("#remEndpoint").value || "").trim()
    };
    try { await saveSettings(patch); toast("Orari i kujtesave u ruajt."); }
    catch (e) { toast("Ruajtja dështoi: " + e.message); }
  }

  /* ---------- Dërgimi ---------- */
  async function proxies() { return cache.notifications.map(function (n) { return n.dedupe; }); }

  async function sendReminders(btn) {
    if (!cache.settings) await loadSettings();
    var a = managerAnalysis();
    var msgs = R.buildMessages(a, { orgName: CFG.ORG_NAME, now: new Date() });
    var phones = loadPhones();
    if (!msgs.length) { toast("Nuk ka punonjës me detyra të pa kryer për këtë javë."); return; }
    btn.disabled = true;
    try {
      if (demo()) await sendRemindersDemo(msgs, phones);
      else await sendRemindersServer(msgs, phones);
    } catch (e) { toast("Kujtesat dështuan: " + e.message); }
    btn.disabled = false;
    await loadNotifications();
    renderReminders();
  }

  /* Demo: lokal, pa rrjet */
  async function sendRemindersDemo(msgs, phones) {
    var existing = await proxies(), sent = 0, queued = 0, skipped = 0;
    var quiet = R.inQuiet(new Date(), cache.settings.quietFrom, cache.settings.quietTo);
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      if (existing.indexOf(m.dedupe) !== -1) { skipped++; continue; }
      var rec = {
        id: "n-" + Date.now() + "-" + i,
        employee_id: m.employee_id, employee_name: m.employee_name,
        channel: "sms", kind: "digest", to_phone: phones[m.employee_id] || "",
        message: m.message, status: quiet ? "radhe" : "demo", provider: "demo",
        error: quiet ? "Orar qetësie — në radhë" : "", dedupe: m.dedupe, day: m.day,
        created_at: new Date().toISOString(), sent_at: quiet ? null : new Date().toISOString()
      };
      if (quiet) queued++; else sent++;
      await addNotification(rec);
    }
    toast("Kujtesat: " + sent + " të dërguara (demo), " + queued + " në radhë, " + skipped + " dublikata u hoqën.");
  }

  /* Real: serveri validon, dedupe-on, zbaton orarin/kufijtë dhe radhën */
  async function sendRemindersServer(msgs, phones) {
    var queued = 0, duplicates = 0, skipped = 0, errors = 0;
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i], phone = (phones[m.employee_id] || "").trim();
      if (!phone) { skipped++; continue; }
      try {
        var r = await window.SB.rpc("pm_enqueue_notification", {
          p_employee_id: m.employee_id, p_to_phone: phone, p_message: m.message,
          p_kind: "digest", p_dedupe: m.dedupe
        });
        if (r && r.duplicate) duplicates++;
        else if (r && r.skipped) skipped++;
        else queued++;
      } catch (e) { errors++; }
    }
    var drained = { sent: 0, failed: 0 };
    if (cache.settings.endpoint) {
      try { drained = await callSmsFunction({ action: "drain", limit: 20 }); }
      catch (e) { toast("Radha u krijua, por dërgimi dështoi: " + e.message); }
    }
    if (drained.windowClosed) {
      toast("Kujtesat u radhëzuan — dërgimi nis sipas orarit" +
        (drained.nextAt ? ": " + fmtTime(drained.nextAt) : " (qetësia ose ora e përmbledhjes)") +
        ". " + queued + " në radhë, " + duplicates + " dublikata, " + skipped + " pa numër.");
      return;
    }
    toast("Kujtesat: " + drained.sent + " dërguar, " + drained.failed + " dështuar, " +
      queued + " në radhë, " + duplicates + " dublikata, " + skipped + " pa numër" +
      (errors ? ", " + errors + " gabime" : "") + ".");
  }

  /* Thirrja e funksionit send-sms: {action:'drain'} ose {action:'send'}. */
  async function callSmsFunction(payload) {
    if (!cache.settings.endpoint) throw new Error("Pa adresë send-sms");
    var s = window.SB.getSession ? window.SB.getSession() : null;
    var res = await fetch(cache.settings.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + ((s && s.access_token) || "") },
      body: JSON.stringify(payload)
    });
    var body = await res.json().catch(function () { return {}; });
    // 429 = jashtë dritares së dërgimit: nuk është gabim, radha pret orarin.
    if (res.status !== 429 && !res.ok) throw new Error(body.error || ("HTTP " + res.status));
    return {
      ok: body.ok !== false, sent: body.sent || 0, failed: body.failed || 0,
      queued: body.queued || 0, provider: body.provider || "",
      windowClosed: res.status === 429 || body.window_open === false,
      nextAt: body.next_send_at || null
    };
  }

  function openSms(employeeId, name) {
    var phones = loadPhones();
    var a = managerAnalysis();
    var msgs = R.buildMessages(a, { orgName: CFG.ORG_NAME, now: new Date() });
    var m = msgs.filter(function (x) { return x.employee_id === employeeId; })[0];
    qs("#smsTo").value = phones[employeeId] || "";
    qs("#smsMsg").value = m ? m.message : "Pershendetje " + name + "! Të lutem hyr në sistem dhe përditëso detyrat e javës.";
    qs("#smsEmp").textContent = name;
    qs("#smsModal").dataset.emp = employeeId;
    qs("#smsModal").dataset.empName = name;
    qs("#smsModal").hidden = false;
  }

  async function sendSingleSms() {
    if (!cache.settings) await loadSettings();
    var modal = qs("#smsModal");
    var to = qs("#smsTo").value.trim();
    var message = qs("#smsMsg").value.trim();
    if (!to) { toast("Shkruaj numrin e telefonit."); return; }
    if (!message) { toast("Shkruaj mesazhin."); return; }
    var employeeId = modal.dataset.emp;

    if (demo()) {
      await addNotification({
        id: "n-" + Date.now(), employee_id: employeeId, employee_name: modal.dataset.empName,
        channel: "sms", kind: "manual", to_phone: to, message: message,
        status: "demo", provider: "demo", error: "",
        dedupe: "m-" + Date.now(), day: R.isoDate(new Date()),
        created_at: new Date().toISOString(), sent_at: new Date().toISOString()
      });
      qs("#smsModal").hidden = true;
      renderReminders(); renderMonitor();
      toast("Mesazhi u regjistrua (demo).");
      return;
    }

    try {
      var r = await window.SB.rpc("pm_enqueue_notification", {
        p_employee_id: employeeId, p_to_phone: to, p_message: message,
        p_kind: "manual", p_dedupe: "m-" + employeeId + "-" + Date.now()
      });
      if (r && r.skipped) { toast("Kufiri ditor i kujtesave u arrit për këtë punonjës."); return; }
      var sent = false;
      if (cache.settings.endpoint && r && r.id && !r.duplicate) {
        var out = await callSmsFunction({ action: "send", notificationId: r.id });
        sent = out.sent > 0;
      }
      qs("#smsModal").hidden = true;
      await loadNotifications();
      renderReminders(); renderMonitor();
      toast(sent ? "Mesazhi u dërgua." : "Mesazhi u radhëzua (kontrollo regjistrin).");
    } catch (e) { toast("Dërgimi dështoi: " + e.message); }
  }

  /* ---------- Rivendosja nga menaxheri ---------- */
  async function adminCode(employeeId, name) {
    var box = qs("#admCodeBox");
    box.hidden = false;
    if (demo()) {
      var code = String(Math.floor(100000 + Math.random() * 900000));
      window.PM_DEMO.setAdminCode(prompt("Email i punonjësit " + name + " (për kodin e rivendosjes):") || "", code);
      box.innerHTML = '<b>Kod rivendosjeje për ' + esc(name) + ':</b> <code>' + code + '</code> — vlen 24 orë. Jepja punonjësit: ai e shkruan te «Harruat fjalëkalimin?» së bashku me email-in.';
      return;
    }
    var email = prompt("Email i punonjësit " + name + ":");
    if (!email) return;
    try {
      var code2 = await window.SB.rpc("pm_admin_code", { p_email: email.trim().toLowerCase() });
      box.innerHTML = '<b>Kod rivendosjeje për ' + esc(name) + ':</b> <code>' + esc(code2) + '</code> — vlen 24 orë. Jepja punonjësit për ta përdorur te «Harruat fjalëkalimin?».';
    } catch (e) { box.innerHTML = '<span class="red">' + esc(e.message) + '</span>'; }
  }
  async function adminEmail(employeeId, name) {
    var box = qs("#admCodeBox");
    box.hidden = false;
    var email = prompt("Email i punonjësit " + name + ":");
    if (!email) return;
    if (demo()) { box.innerHTML = "Modi demo — email-i nuk dërgohet. Kodi i rivendosjes është <code>123456</code>."; return; }
    try {
      await window.SB.recover(email.trim().toLowerCase());
      box.innerHTML = "✓ Email-i i rivendosjes u dërgua te <b>" + esc(email) + "</b>.";
    } catch (e) { box.innerHTML = '<span class="red">' + esc(e.message) + '</span>'; }
  }

  /* ============================================================
     NISJA
     ============================================================ */
  function init(context) {
    ctx = context;
    loadSettings();
  }

  window.PM_REM = {
    init: init,
    onEmployeeLoaded: onEmployeeLoaded,
    onManagerLoaded: onManagerLoaded,
    openQuestions: openQuestions,
    updateBell: updateBell,
    renderMonitor: renderMonitor
  };
})();
