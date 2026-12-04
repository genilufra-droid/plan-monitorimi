/* ============================================================
   PM_UTIL — ndihmës të përbashkët (frontend + teste)
   · Datat kalendarike YYYY-MM-DD në zonën Europe/Tirane
     (kurrë toISOString(), që zhvendos datën për UTC+1/+2)
   · Java ISO (e Hënë … e Diel), numri i javës, formatet shqip
   · CSV me quoting të saktë + neutralizim i formulave
   Pa varësi nga DOM-i, prandaj testohet edhe në Node.
   ============================================================ */
(function (root) {
  "use strict";

  var TZ = "Europe/Tirane";
  var DTF = null;
  var MS_DAY = 86400000;

  function pad(n) { return String(n).padStart(2, "0"); }

  /* ---------- data kalendarike e zonës Europe/Tirane ---------- */
  function tiraneParts(input) {
    var d = input instanceof Date ? input : new Date(input == null ? Date.now() : input);
    if (isNaN(d.getTime())) throw new Error("Datë e pavlefshme: " + input);
    if (typeof Intl === "undefined" || !Intl.DateTimeFormat) {
      // rezervë (mjedis pa Intl): ora lokale e makinës
      return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds() };
    }
    if (!DTF) {
      DTF = new Intl.DateTimeFormat("en-GB", {
        timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
      });
    }
    var out = {};
    DTF.formatToParts(d).forEach(function (p) { out[p.type] = p.value; });
    return {
      y: parseInt(out.year, 10), m: parseInt(out.month, 10), d: parseInt(out.day, 10),
      h: parseInt(out.hour, 10) % 24, mi: parseInt(out.minute, 10), s: parseInt(out.second, 10)
    };
  }

  /* Data e sotme kalendarike (Europe/Tirane) — YYYY-MM-DD */
  function today(now) { var p = tiraneParts(now); return p.y + "-" + pad(p.m) + "-" + pad(p.d); }

  /* Minutat nga fillimi i ditës, ora Europe/Tirane */
  function minuteOfDay(now) { var p = tiraneParts(now); return p.h * 60 + p.mi; }

  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? "" : s).trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], da = +m[3];
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
    var probe = new Date(Date.UTC(y, mo - 1, da));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== da) return null;
    return { y: y, m: mo, d: da };
  }
  function isYmd(s) { return !!parse(s); }

  /* Mbajtës i datës: Date në UTC-mesnatë, që aritmetika të mos preket nga DST */
  function carrier(input) {
    if (input instanceof Date) {
      var p = tiraneParts(input);
      return new Date(Date.UTC(p.y, p.m - 1, p.d));
    }
    if (typeof input === "string") {
      var q = parse(input);
      if (!q) throw new Error("Datë e pavlefshme (pritet YYYY-MM-DD): " + input);
      return new Date(Date.UTC(q.y, q.m - 1, q.d));
    }
    if (input && typeof input === "object" && input.y) {
      return new Date(Date.UTC(input.y, input.m - 1, input.d));
    }
    return carrier(new Date());
  }
  function fmt(c) { return c.getUTCFullYear() + "-" + pad(c.getUTCMonth() + 1) + "-" + pad(c.getUTCDate()); }
  function ymd(input) { return fmt(carrier(input)); }

  function addDays(input, n) {
    var c = carrier(input);
    c.setUTCDate(c.getUTCDate() + (Number(n) || 0));
    return fmt(c);
  }
  function addMonths(input, n) {
    var c = carrier(input);
    var day = c.getUTCDate();
    c.setUTCDate(1);
    c.setUTCMonth(c.getUTCMonth() + (Number(n) || 0));
    var last = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 0)).getUTCDate();
    c.setUTCDate(Math.min(day, last));
    return fmt(c);
  }
  function mondayOf(input) {
    var c = carrier(input);
    c.setUTCDate(c.getUTCDate() - ((c.getUTCDay() + 6) % 7));
    return fmt(c);
  }
  var WEEKDAYS_LIST = ["E Hënë", "E Martë", "E Mërkurë", "E Enjte", "E Premte", "E Shtunë", "E Diel"];
  function weekdays() { return WEEKDAYS_LIST.slice(); }
  /* 7 datat e javës që fillon me weekStart (e Hënë) */
  function weekDays(weekStart) {
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(weekStart, i));
    return out;
  }
  /* E Premtja e javës */
  function fridayOf(weekStart) { return addDays(weekStart, 4); }

  function isoWeek(input) {
    var c = carrier(input);
    var t = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate()));
    var dayNum = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - dayNum + 3);
    var firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((t - firstThursday) / MS_DAY - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  }
  function fmtDMY(input) {
    var c = carrier(input);
    return pad(c.getUTCDate()) + "." + pad(c.getUTCMonth() + 1) + "." + c.getUTCFullYear();
  }
  function weekLabel(weekStart) { return fmtDMY(weekStart) + " – " + fmtDMY(addDays(weekStart, 6)); }
  function monthName(input, lang) {
    var c = carrier(input), names = lang === "en"
      ? ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
      : ["Janar", "Shkurt", "Mars", "Prill", "Maj", "Qershor", "Korrik", "Gusht", "Shtator", "Tetor", "Nëntor", "Dhjetor"];
    return names[c.getUTCMonth()];
  }

  /* ---------- ora ---------- */
  /* "21:00" -> 1260 minuta; null nëse e pavlefshme */
  function hhmm(v) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(v == null ? "" : v).trim());
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function inQuiet(now, from, to) {
    var a = hhmm(from == null ? "21:00" : from), b = hhmm(to == null ? "07:00" : to);
    if (a === null || b === null || a === b) return false;
    var cur = minuteOfDay(now);
    return a < b ? (cur >= a && cur < b) : (cur >= a || cur < b);
  }
  function timeLabel(now) {
    var p = tiraneParts(now);
    return pad(p.h) + ":" + pad(p.mi);
  }
  function dateTimeLabel(input) {
    var d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) return "";
    var p = tiraneParts(d);
    return pad(p.d) + "." + pad(p.m) + " " + pad(p.h) + ":" + pad(p.mi);
  }

  /* ---------- numra ---------- */
  function parseNum(v) {
    var m = String(v == null ? "" : v).replace(",", ".").match(/-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : NaN;
  }

  /* ---------- CSV ---------- */
  var SEP = ";";
  var FORMULA = /^[=+\-@\t\r\n]/;
  /* Qelizë CSV: quoting i saktë + neutralizim i formulave (CSV injection) */
  function csvCell(value, sep) {
    sep = sep || SEP;
    if (value === null || value === undefined) return "";
    if (typeof value === "number" && isFinite(value)) return String(value);
    var s = String(value);
    var needsQuote = s.indexOf(sep) !== -1 || s.indexOf('"') !== -1 || /[\r\n]/.test(s) ||
      s !== s.trim();
    var out = s.replace(/"/g, '""');
    if (FORMULA.test(s)) out = "'" + out; // Excel/Sheets nuk e ekzekuton si formulë
    return needsQuote ? '"' + out + '"' : out;
  }
  function toCsv(rows, opts) {
    opts = opts || {};
    var sep = opts.sep || SEP, eol = opts.eol || "\r\n";
    return (rows || []).map(function (row) {
      return (row || []).map(function (c) { return csvCell(c, sep); }).join(sep);
    }).join(eol);
  }
  /* Shkarkim CSV në shfletues (BOM që Excel-i të lexojë UTF-8) */
  function downloadCsv(filename, rows, opts) {
    var text = "\ufeff" + toCsv(rows, opts);
    var blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  var API = {
    TZ: TZ,
    today: today, minuteOfDay: minuteOfDay, tiraneParts: tiraneParts,
    ymd: ymd, parse: parse, isYmd: isYmd, addDays: addDays, addMonths: addMonths,
    mondayOf: mondayOf, weekDays: weekDays, weekdays: weekdays, fridayOf: fridayOf,
    isoWeek: isoWeek, fmtDMY: fmtDMY, weekLabel: weekLabel, monthName: monthName,
    hhmm: hhmm, inQuiet: inQuiet, timeLabel: timeLabel, dateTimeLabel: dateTimeLabel,
    parseNum: parseNum, csvCell: csvCell, toCsv: toCsv, downloadCsv: downloadCsv,
    CSV_SEP: SEP
  };

  root.PM_UTIL = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
