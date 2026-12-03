/* ============================================================
   Të dhëna demo (offline) + ndihmës të përbashkët.
   Përdoret kur Supabase nuk është konfiguruar ose s’ka rrjet —
   aplikacioni shfaq të dhëna mostër realiste për prezantim.
   ============================================================ */
(function () {
  "use strict";

  /* ---------- ndihmës të përbashkët (përdoren edhe online) ---------- */
  function mondayOf(d) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var day = (x.getDay() + 6) % 7; // Hënë = 0
    x.setDate(x.getDate() - day);
    return x;
  }
  function fmtDMY(d) {
    var p = function (n) { return String(n).padStart(2, "0"); };
    return p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear();
  }
  function isoWeek(d) {
    var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    var dayNum = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - dayNum + 3);
    var firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((t - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  }
  function metricsOf(store) {
    var total = 5, done = 0, late = 0, i;
    var st = (store.week && store.week.status) || {};
    for (i = 0; i < total; i++) { if (st[i] === "done") done++; if (st[i] === "late") late++; }
    var active = 0, d, wDays = (store.week && store.week.days) || {};
    for (d = 0; d < 7; d++) {
      var any = false;
      for (i = 0; i < total; i++) if (wDays[i] && wDays[i][d]) { any = true; break; }
      if (any) active++;
    }
    var checkpoints = 0, mMs = (store.month && store.month.ms) || {};
    for (i = 0; i < 5; i++) for (d = 0; d < 4; d++) if (mMs[i] && mMs[i][d]) checkpoints++;
    return { total: total, done: done, late: late, checkpoints: checkpoints, daysActive: active,
             pct: total ? Math.round(done / total * 100) : 0 };
  }

  /* ---------- profile & llogari demo ---------- */
  var PROFILES = [
    { id: "demo-emp-1", full_name: "Elira Hoxha",  position: "Kontabiliste",        sector: "Financa",   role: "punonjes" },
    { id: "demo-emp-2", full_name: "Gentian Marku", position: "Specialist furnizimi", sector: "Prokurimi", role: "punonjes" },
    { id: "demo-emp-3", full_name: "Sara Leka",     position: "Administratë / Arkiv",  sector: "Administrata", role: "punonjes" },
    { id: "demo-mgr-1", full_name: "Artur Shehu",   position: "Shef Sektori",          sector: "Drejtimi",  role: "menaxher" }
  ];
  var USERS = [
    { email: "punonjes@demo.al", password: "demo123", profileId: "demo-emp-1" },
    { email: "menaxher@demo.al", password: "demo123", profileId: "demo-mgr-1" }
  ];

  /* ---------- gjenerator seed (determinstik) ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var TASKS = {
    "demo-emp-1": ["Posta bankës (dorëzimi)", "Mbyllja e javës (raporti)", "Rakordim i orëve / bloqe", "Kontroll i dokumentacionit", "Komunikim me klientët"],
    "demo-emp-2": ["Porositë e hapura (furnizuesit)", "Rakordim i faturave hyrëse", "Kontroll hyrje-dalje malli", "Oferta për furnizime të reja", "Përditësim i regjistrit të kontratave"],
    "demo-emp-3": ["Regjistrimi i akteve hyrëse", "Arkivimi i dokumenteve të javës", "Përgatitja e përgjigjeve institucionale", "Shpërndarja e korrespondencës", "Kontroll i afateve të depozitimit"]
  };
  var MONTH_TASKS = ["Shpërndarja e pagave", "Qira — Skënder Peqini", "Energji elektrike — Skënder Peqini", "Rakordim i karburantit", "Faturat mujore (Mireli)"];
  var RPT = {
    1: { d1: "U përfundua cikli i plotë i pagesave të javës; u mbyll rakordimi i bankës dhe u verifikuan faturat e furnizorëve.",
         d2: "Vonesë 1-ditore në konfirmimin bankar të pagesës së dytë — u ndoq të nesërmen.",
         d3: "Mbllodhja e deklarimit tatimor të muajit; ngarkesë mbi normën e zakontshme.",
         d4: "U verifikuan të gjitha faturat e hapura dhe u arkivuan dëshmitë e pagesës.",
         d5: "Përfundimi i mbylljes mujore dhe dorëzimi i raportit tek drejtoria.",
         d6: "Kërkohet akses te moduli i arkivës digjitale për rakordimin e dokumenteve." },
    2: { d1: "U regjistruan 18 fatura hyrëse; u rakord: hyrje-dalje për 3 depo kryesore.",
         d2: "Bllokim: 2 furnizues nuk kanë dorëzuar certifikatat; po priten.",
         d3: "Vonesë e mundshme në livrim për artikullin e skeduluar në javën 50.",
         d4: "U kontaktuan furnizuesit me email dhe telefon; u vendos kontroll i përditshëm.",
         d5: "Mbyllja e ofertës për karburantin; rakordim i plotë i faturave të nëntorit.",
         d6: "Nevojitet aprovim për porosinë kornizë nr. 114." },
    3: { d1: "U regjistruan 24 akte hyrëse; u arkivuan 60 dokumente; korrespondenca u shpërnda në kohë.",
         d2: "Mungesë e përkohshme e hapësirës në dosje fizike — arkivimi i vjetër në proces riorganizimi.",
         d3: "Rritje e parashikuar e korrespondencës gjatë periudhës së raportimeve vjetore.",
         d4: "U bë rivendosja e dosjeve dhe u përditësua regjistri elektronik.",
         d5: "Skanimi i arkivës së 2024-ës dhe rakordimi me regjistrin.",
         d6: "Kërkohet blerja e 100 kapsula dosjesh dhe toner për printerin e arkivit." }
  };
  var PERF = { "demo-emp-1": 0.92, "demo-emp-2": 0.55, "demo-emp-3": 0.8 };

  function seedReport(empId, weekStart, weekIdx) {
    var rnd = mulberry32(empId.length * 1000 + weekIdx * 97 + 13);
    var perf = PERF[empId] || 0.8;
    var monday = new Date(weekStart);
    var sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    var tasks = TASKS[empId].slice();
    var prio = ["lart", "lart", "mes", "ulet", "mes"];
    var status = {}, days = {}, notes = {};
    tasks.forEach(function (_, i) {
      var doneIt = rnd() < perf;
      status[i] = doneIt ? "done" : (rnd() < 0.5 ? "work" : "late");
      var d = {};
      var nDays = 1 + Math.floor(rnd() * 3);
      for (var k = 0; k < nDays; k++) d[Math.floor(rnd() * 5)] = 1;
      if (doneIt && Object.keys(d).length === 0) d[Math.floor(rnd() * 5)] = 1;
      days[i] = d;
      if (i === 1 && !doneIt) notes[i] = "Në proces — pritet konfirmim";
      if (i === 3 && perf < 0.7) notes[i] = "Vonësë për shkak të dokumenteve mbështetëse";
    });
    var month = { ms: {}, status: {}, notes: {}, name: {} };
    MONTH_TASKS.forEach(function (_, i) {
      var ms = {};
      for (var w = 0; w < 4; w++) if (rnd() < perf * (0.55 + 0.45 * rnd())) ms[w] = 1;
      month.ms[i] = ms;
      month.status[i] = (Object.keys(ms).length >= 3) ? "done" : (Object.keys(ms).length >= 1 ? "work" : "plan");
      month.name[i] = MONTH_TASKS[i];
    });
    var kTarget = ["40", "15", "100"];
    var kActual = [Math.round(40 * (0.7 + 0.35 * rnd() * perf + 0.15)), Math.round(15 * (0.6 + 0.5 * perf * rnd())), Math.round(80 + 20 * perf * rnd())];
    var store = {
      texts: {
        "m-kompania": "Administrata Tatimore",
        "m-punetori": PROFILES.filter(function (p) { return p.id === empId; })[0].full_name,
        "m-pozicioni": PROFILES.filter(function (p) { return p.id === empId; })[0].position,
        "m-menaxheri": "Artur Shehu (Shef)",
        "m-java": String(isoWeek(monday)),
        "m-periudha": fmtDMY(monday) + " – " + fmtDMY(sunday),
        "d1": RPT[Number(empId.split("-").pop())].d1,
        "d2": RPT[Number(empId.split("-").pop())].d2,
        "d3": RPT[Number(empId.split("-").pop())].d3,
        "d4": RPT[Number(empId.split("-").pop())].d4,
        "d5": RPT[Number(empId.split("-").pop())].d5,
        "d6": RPT[Number(empId.split("-").pop())].d6,
        "e-punetori": PROFILES.filter(function (p) { return p.id === empId; })[0].full_name,
        "e-data-1": fmtDMY(sunday)
      },
      week: { name: tasks, prio: prio, status: status, days: days, notes: notes },
      month: month,
      kpi: {
        name: ["Fatura të regjistruara në afat", "Pagesa pa devijime", "Mbulimi i punës së planifikuar"],
        target: { 0: kTarget[0], 1: kTarget[1], 2: kTarget[2] },
        actual: { 0: String(kActual[0]), 1: String(kActual[1]), 2: String(kActual[2]) },
        status: { 0: "done", 1: "work", 2: "work" },
        comments: {}
      }
    };
    var m = metricsOf(store);
    return {
      id: "demo-r-" + empId + "-" + fmtDMY(monday).replace(/\./g, ""),
      employee_id: empId,
      week_start: monday.toISOString().slice(0, 10),
      week_no: isoWeek(monday),
      periudha: store.texts["m-periudha"],
      status: "derguar",
      data: store,
      metrics: m,
      created_at: sunday.toISOString()
    };
  }

  function ensureSeed() {
    try {
      if (localStorage.getItem("pm_demo_reports")) return;
      var reports = [];
      var now = new Date();
      var thisMonday = mondayOf(now);
      ["demo-emp-1", "demo-emp-2", "demo-emp-3"].forEach(function (empId) {
        for (var w = 5; w >= 0; w--) {
          var d = new Date(thisMonday); d.setDate(thisMonday.getDate() - w * 7);
          if (w === 0 && empId === "demo-emp-2") continue; // Gentian nuk ka dorëzuar ende këtë javë
          var r = seedReport(empId, d, w);
          if (w === 0 && empId === "demo-emp-3") r.status = "draft"; // Sara ende draft
          reports.push(r);
        }
      });
      localStorage.setItem("pm_demo_reports", JSON.stringify(reports));
      // një akt rakordimi i nënshkruar (shembull)
      var rak = [{
        id: "demo-rak-1",
        employee_id: "demo-emp-1",
        employee_name: "Elira Hoxha",
        manager_name: "Artur Shehu",
        period: "Java 47/2026",
        report_week: reports[0].week_start,
        score: 5,
        conclusion: "Puna e kryer përputhet me planin javor dhe me dokumentacionin mbështetës. Rekomandohet vazhdimi i praktikës aktuale të rakordimit.",
        acknowledgment: true,
        created_at: new Date(Date.now() - 7 * 86400000).toISOString()
      }];
      localStorage.setItem("pm_demo_rakordime", JSON.stringify(rak));
    } catch (e) { /* localStorage jo i disponueshëm — demo pa ruajtje */ }
  }

  function signInDemo(email, password) {
    var u = USERS.filter(function (x) { return x.email.toLowerCase() === String(email).trim().toLowerCase() && x.password === password; })[0];
    if (!u) return null;
    var p = PROFILES.filter(function (x) { return x.id === u.profileId; })[0];
    return { demo: true, user: { id: p.id, email: u.email }, profile: p };
  }

  window.PM_DEMO = {
    PROFILES: PROFILES,
    USERS: USERS,
    ensureSeed: ensureSeed,
    signInDemo: signInDemo,
    mondayOf: mondayOf, fmtDMY: fmtDMY, isoWeek: isoWeek, metricsOf: metricsOf
  };
})();
