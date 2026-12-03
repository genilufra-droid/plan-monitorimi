/* ============================================================
   PM_REM_CORE — motori i mbikëqyrësit automatik
   Llogarit riskun 0–100 për çdo punonjës, nxjerr sinjalizimet,
   krijon pyetjet «Çka u bë me këtë detyrë?» dhe ndërton mesazhet
   e kujtesave (SMS). Pa varësi nga UI-ja — funksione të pastra.
   ============================================================ */
(function () {
  "use strict";

  var WEIGHT = { high: 18, med: 9, low: 4 };
  var SEV_LABEL = { high: "e lartë", med: "mesatare", low: "e ulët" };
  var KIND_LABEL = {
    report_missing: "Raport i munguar",
    draft_unsent: "Plan draft i padërguar",
    task_late: "Detyrë me vonesë",
    task_work: "Detyrë e nisur e papërfunduar",
    task_plan: "Detyrë e planifikuar e pafilluar",
    low_activity: "Pak ditë aktive",
    checkpoint_missed: "Pikë kontrolli e humbur",
    kpi_low: "KPI nën objektiv",
    repeat_weak: "Trend negativ 2 javë"
  };

  function pad(n) { return String(n).padStart(2, "0"); }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function mondayISO(d) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return isoDate(x);
  }
  function dmy(s) {
    var d = new Date(s + "T00:00:00");
    return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear();
  }
  function weekLabel(ws) {
    var a = new Date(ws + "T00:00:00"), b = new Date(a);
    b.setDate(a.getDate() + 6);
    return dmy(ws) + " – " + dmy(isoDate(b));
  }

  /* Numri i rreshtave të një tabele — 5 detyra / 5 punë / 3 KPI si bazë */
  function tableCount(store, which) {
    var t = (store && store[which]) || {};
    var c = parseInt(t.count, 10);
    if (c > 0) return Math.min(10, c);
    var names = t.name || {}, max = -1;
    Object.keys(names).forEach(function (k) {
      if (String(names[k] == null ? "" : names[k]).trim() !== "") max = Math.max(max, +k);
    });
    var def = which === "kpi" ? 3 : 5;
    return Math.max(def, max + 1);
  }

  function rows(store, which) {
    var t = (store && store[which]) || {};
    var n = tableCount(store, which);
    var names = t.name || {}, status = t.status || {}, out = [];
    for (var i = 0; i < n; i++) {
      out.push({
        index: i,
        name: String(names[i] == null ? "" : names[i]).trim(),
        status: status[i] || "plan"
      });
    }
    return out;
  }

  function kpiPct(store) {
    var t = (store && store.kpi) || {}, n = tableCount(store, "kpi");
    var target = t.target || {}, actual = t.actual || {}, out = [];
    for (var i = 0; i < n; i++) {
      var s = parseFloat(String(target[i] == null ? "" : target[i]).replace(",", "."));
      var a = parseFloat(String(actual[i] == null ? "" : actual[i]).replace(",", "."));
      var pct = (!isNaN(s) && !isNaN(a) && s > 0) ? Math.round(a / s * 100) : null;
      out.push({ index: i, name: String((t.name || {})[i] || "").trim(), target: s, actual: a, pct: pct });
    }
    return out;
  }

  function daysActive(store) {
    var days = (store && store.week && store.week.days) || {}, n = tableCount(store, "week"), active = 0;
    for (var d = 0; d < 7; d++) {
      var any = false;
      for (var i = 0; i < n; i++) if (days[i] && days[i][d]) { any = true; break; }
      if (any) active++;
    }
    return active;
  }

  /* Pikat e kontrollit mujore (7, 14, 21, 28) që duhej të ishin shënuar */
  function missedCheckpoints(store, now) {
    var t = (store && store.month) || {}, n = tableCount(store, "month"), ms = t.ms || {};
    var today = now.getDate(), missed = [];
    var marks = [7, 14, 21, 28];
    for (var i = 0; i < n; i++) {
      for (var w = 0; w < 4; w++) {
        if (marks[w] <= today && !(ms[i] && ms[i][w])) {
          missed.push({ index: i, checkpoint: w, day: marks[w], name: String((t.name || {})[i] || "").trim() });
        }
      }
    }
    return missed;
  }

  function severityRank(s) { return s === "high" ? 0 : s === "med" ? 1 : 2; }
  function riskOf(items) {
    var sum = 0;
    items.forEach(function (it) { sum += WEIGHT[it.severity] || 0; });
    return Math.min(100, sum);
  }

  function alert(e, kind, severity, title, detail, extra) {
    return Object.assign({
      employee_id: e.id,
      employee_name: e.full_name,
      kind: kind,
      kind_label: KIND_LABEL[kind] || kind,
      severity: severity,
      title: title,
      detail: detail,
      week_start: null,
      task_index: null,
      task_name: ""
    }, extra || {});
  }

  /* ============================================================
     ANALIZA — për një javë (weekStart) dhe një listë punonjësish
     ============================================================ */
  function analyze(opts) {
    var employees = opts.employees || [];
    var reports = opts.reports || [];
    var weekStart = opts.weekStart;
    var now = opts.now ? new Date(opts.now) : new Date();
    var curMonday = mondayISO(now);
    var byKey = {};
    reports.forEach(function (r) { byKey[r.employee_id + "|" + r.week_start] = r; });

    var items = [], risks = {}, byEmployee = {};

    employees.forEach(function (e) {
      var list = [];
      var rep = byKey[e.id + "|" + weekStart];

      if (!rep) {
        var sev = weekStart < curMonday ? "high" : (now.getDay() >= 3 ? "med" : "low");
        list.push(alert(e, "report_missing", sev,
          "Raporti i javës nuk u dorëzua",
          "Plani/raporti për javën " + weekLabel(weekStart) + " mungon plotësisht.",
          { week_start: weekStart }));
      } else {
        var store = rep.data || {};
        var lateWeek = weekStart < curMonday;

        if (rep.status === "draft") {
          list.push(alert(e, "draft_unsent", "med",
            "Plani mbeti draft",
            "Plani u plotësua por nuk u dërgua te menaxheri (java " + weekLabel(weekStart) + ").",
            { week_start: weekStart }));
        }

        rows(store, "week").forEach(function (t) {
          if (!t.name) return;
          if (t.status === "late") {
            list.push(alert(e, "task_late", "high",
              "Detyrë me vonesë: " + t.name,
              "Detyra «" + t.name + "» është shënuar «Me vonesë» për javën " + weekLabel(weekStart) + ".",
              { week_start: weekStart, task_index: t.index, task_name: t.name }));
          } else if (t.status === "work") {
            list.push(alert(e, "task_work", lateWeek ? "high" : "med",
              "Detyrë e nisur e papërfunduar: " + t.name,
              "Detyra «" + t.name + "» mbeti «Në punë» — nuk është mbyllur.",
              { week_start: weekStart, task_index: t.index, task_name: t.name }));
          } else if (t.status === "plan") {
            list.push(alert(e, "task_plan", lateWeek ? "med" : "low",
              "Detyrë e planifikuar e pafilluar: " + t.name,
              "Detyra «" + t.name + "» është ende «E planifikuar» — nuk ka filluar.",
              { week_start: weekStart, task_index: t.index, task_name: t.name }));
          }
        });

        var active = daysActive(store);
        if (active < 3) {
          list.push(alert(e, "low_activity", lateWeek ? "med" : "low",
            "Vetëm " + active + "/7 ditë aktive",
            "Punonjësi ka shënuar kryerje në " + active + " ditë të javës — pritet të paktën 3.",
            { week_start: weekStart }));
        }

        if (weekStart === curMonday) {
          var missed = missedCheckpoints(store, now);
          if (missed.length) {
            list.push(alert(e, "checkpoint_missed", "med",
              missed.length + " pikë kontrolli mujore të pashënuara",
              "Kontrolli i ditëve 7/14/21/28 ka " + missed.length + " pikë të pashënuara (deri më sot).",
              { week_start: weekStart }));
          }
        }

        var kp = kpiPct(store).filter(function (k) { return k.pct !== null && k.pct < 70; });
        if (kp.length) {
          list.push(alert(e, "kpi_low", "med",
            kp.length + " tregues KPI nën 70%",
            kp.map(function (k) { return (k.name || "Tregues " + (k.index + 1)) + ": " + k.pct + "%"; }).join(" · "),
            { week_start: weekStart }));
        }
      }

      /* 2 javë radhazi nën 70% */
      var w1 = byKey[e.id + "|" + weekStart];
      var prevMonday = new Date(weekStart + "T00:00:00"); prevMonday.setDate(prevMonday.getDate() - 7);
      var w2 = byKey[e.id + "|" + isoDate(prevMonday)];
      var p1 = w1 ? ((w1.metrics && w1.metrics.pct) != null ? w1.metrics.pct : w1.week_pct) : null;
      var p2 = w2 ? ((w2.metrics && w2.metrics.pct) != null ? w2.metrics.pct : w2.week_pct) : null;
      if (p1 !== null && p2 !== null && p1 < 70 && p2 < 70) {
        list.push(alert(e, "repeat_weak", "med",
          "Dy javë radhazi nën 70%",
          "Realizimi: " + p2 + "% (java e kaluar) dhe " + p1 + "% (kjo javë).",
          { week_start: weekStart }));
      }

      list.sort(function (a, b) { return severityRank(a.severity) - severityRank(b.severity); });
      items = items.concat(list);
      byEmployee[e.id] = { employee: e, items: list, risk: riskOf(list) };
      risks[e.id] = riskOf(list);
    });

    items.sort(function (a, b) {
      if (a.severity !== b.severity) return severityRank(a.severity) - severityRank(b.severity);
      return a.employee_name < b.employee_name ? -1 : 1;
    });

    return { items: items, risks: risks, byEmployee: byEmployee, weekStart: weekStart };
  }

  /* ============================================================
     PYETJET «Çka u bë me këtë detyrë?»
     Një pyetje për çdo detyrë të pa kryer — id-ja është e qëndrueshme,
     prandaj nuk krijohet dy herë.
     ============================================================ */
  function questionId(employeeId, weekStart, kind, taskIndex) {
    return "q-" + employeeId + "-" + weekStart + "-" + kind + "-" + (taskIndex == null ? "x" : taskIndex);
  }

  function buildQuestions(analysis) {
    var out = [];
    (analysis.items || []).forEach(function (it) {
      var needsQuestion = it.kind === "task_late" || it.kind === "task_work" || it.kind === "task_plan";
      if (!needsQuestion) return;
      // «E planifikuar» e javës aktuale pyetet vetëm pasi java kalon —
      // në javën në vijim nuk ka kuptim të pyesësh për detyra që s'kanë nisur.
      if (it.kind === "task_plan" && it.week_start >= mondayISO(new Date())) return;
      out.push({
        id: questionId(it.employee_id, it.week_start, it.kind, it.task_index),
        employee_id: it.employee_id,
        employee_name: it.employee_name,
        week_start: it.week_start,
        kind: it.kind,
        task_index: it.task_index,
        task_name: it.task_name || "",
        title: "Çka u bë me këtë detyrë?",
        detail: it.detail,
        status: "open",
        answer_kind: null,
        answer_note: "",
        created_at: new Date().toISOString(),
        answered_at: null
      });
    });
    return out;
  }

  /* ============================================================
     KUJTESAT (SMS) — një përmbledhje në ditë për çdo punonjës
     ============================================================ */
  function buildMessages(analysis, cfg) {
    cfg = cfg || {};
    var org = cfg.orgName ? (" — " + cfg.orgName) : "";
    var today = cfg.now ? isoDate(new Date(cfg.now)) : isoDate(new Date());
    var grouped = {};
    (analysis.items || []).forEach(function (it) {
      if (it.kind === "checkpoint_missed" || it.kind === "repeat_weak") return; // informojnë menaxherin, jo SMS
      grouped[it.employee_id] = grouped[it.employee_id] || { employee_id: it.employee_id, employee_name: it.employee_name, items: [] };
      grouped[it.employee_id].items.push(it);
    });

    var out = [];
    Object.keys(grouped).forEach(function (id) {
      var g = grouped[id];
      var late = g.items.filter(function (x) { return x.kind === "task_late"; }).length;
      var work = g.items.filter(function (x) { return x.kind === "task_work"; }).length;
      var plan = g.items.filter(function (x) { return x.kind === "task_plan"; }).length;
      var missing = g.items.some(function (x) { return x.kind === "report_missing"; });
      var draft = g.items.some(function (x) { return x.kind === "draft_unsent"; });
      var parts = [];
      if (missing) parts.push("raporti i javës mungon");
      if (draft) parts.push("plani mbeti draft për t'u dërguar");
      if (late) parts.push(late + " detyrë me vonesë");
      if (work) parts.push(work + " detyrë në punë");
      if (plan) parts.push(plan + " detyrë e pafilluar");
      if (!parts.length) parts.push(g.items.length + " pikë për verifikim te plani");
      var message = "Pershendetje " + g.employee_name + "! Sistemi i monitorimit: " + parts.join(", ") +
        ". Hyr në sistem dhe përgjigju: «Çka u bë me këtë detyrë?»" + org;
      if (message.length > 300) message = message.slice(0, 297) + "…";
      out.push({
        employee_id: id,
        employee_name: g.employee_name,
        kind: "digest",
        message: message,
        dedupe: id + "|" + today + "|digest",
        day: today,
        severity: g.items[0] ? g.items[0].severity : "low",
        count: g.items.length
      });
    });
    return out;
  }

  function inQuiet(now, from, to) {
    try {
      var n = now instanceof Date ? now : new Date(now);
      var fmt = function (s) { var p = String(s || "").split(":"); return parseInt(p[0], 10) * 60 + (parseInt(p[1], 10) || 0); };
      var cur = n.getHours() * 60 + n.getMinutes();
      var a = fmt(from || "21:00"), b = fmt(to || "07:00");
      if (isNaN(a) || isNaN(b)) return false;
      if (a === b) return false;
      return a < b ? (cur >= a && cur < b) : (cur >= a || cur < b);
    } catch (e) { return false; }
  }

  window.PM_REM_CORE = {
    analyze: analyze,
    buildQuestions: buildQuestions,
    buildMessages: buildMessages,
    inQuiet: inQuiet,
    riskOf: riskOf,
    rows: rows,
    tableCount: tableCount,
    kpiPct: kpiPct,
    daysActive: daysActive,
    weekLabel: weekLabel,
    mondayISO: mondayISO,
    isoDate: isoDate,
    dmy: dmy,
    WEIGHT: WEIGHT,
    SEV_LABEL: SEV_LABEL,
    KIND_LABEL: KIND_LABEL
  };
})();
