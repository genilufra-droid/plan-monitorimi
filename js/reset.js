/* ============================================================
   RIVENDOSJA E FJALËKALIMIT — 3 hapa, pa menaxher.
   1) Email + zgjedhja: kod 6-shifror ose link me e-mail
   2) Kodi → verifikohet
   3) Fjalëkalim i re + përsëritje → ruhet

   Menaxheri (kur s'ka email) gjeneron kod nga paneli:
   RPC pm_admin_code / pm_set_password_with_code.
   Në demo kodi është 123456.
   ============================================================ */
(function () {
  "use strict";
  var Q = function (s) { return document.querySelector(s); };
  var DEMO_CODE = "123456";
  var isDemo = function () { return !window.SB.isConfigured() || /[?&]demo=1/.test(location.search); };

  var st = { stage: 1, email: "", mode: "code", session: null, adminCode: false };

  function err(m) { var e = Q("#resetErr"); if (e) { e.textContent = m || ""; e.className = "reset-msg err"; } }
  function ok(m) { var e = Q("#resetErr"); if (e) { e.textContent = m || ""; e.className = "reset-msg good"; } }
  function clearMsg() { var e = Q("#resetErr"); if (e) { e.textContent = ""; e.className = "reset-msg"; } }

  function showStage(n) {
    st.stage = n;
    ["#rsStep1", "#rsStep2", "#rsStep3"].forEach(function (s, i) {
      var el = Q(s); if (el) el.hidden = (i + 1) !== n;
    });
    var dots = document.querySelectorAll("#rsSteps span");
    for (var i = 0; i < dots.length; i++) dots[i].className = i < n ? "on" : "";
    clearMsg();
    if (n === 1) { var e1 = Q("#rsEmail"); if (e1 && !e1.value) e1.value = st.email; }
    if (n === 2) {
      var ver = Q("#rsVerify"); if (ver) ver.hidden = (st.mode === "link");
      var c = Q("#rsCode"); if (c) { c.value = ""; setTimeout(function () { c.focus(); }, 80); }
    }
    if (n === 3) { var p = Q("#rsPass"); if (p) { p.value = ""; Q("#rsPass2").value = ""; } }
  }

  function open(prefillEmail) {
    st.stage = 1; st.session = null; st.adminCode = false;
    if (prefillEmail) { st.email = prefillEmail; Q("#rsEmail").value = prefillEmail; }
    else { var le = Q("#fEmail"); if (le && le.value) Q("#rsEmail").value = le.value; }
    Q("#resetModal").hidden = false;
    showStage(1);
  }
  function close() { Q("#resetModal").hidden = true; }

  function setMode(m) {
    st.mode = m;
    Q("#rsModeCode").classList.toggle("on", m === "code");
    Q("#rsModeLink").classList.toggle("on", m === "link");
    Q("#rsModeHint").textContent = m === "code"
      ? "Do të marrësh një kod 6-shifror në email. Në demo kodi është 123456."
      : "Do të marrësh një lidhje në email; duke e hapur kalon direkt te hapi i fjalëkalimit të re.";
  }

  async function requestCodeOrLink() {
    var email = Q("#rsEmail").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err("Shkruaj një email të vlefshëm."); return; }
    st.email = email;
    var btn = Q("#rsSend"); btn.disabled = true; clearMsg();
    try {
      if (isDemo()) {
        // demo — kodi i rivendosjes ruhet lokalisht
        try { localStorage.setItem("pm_demo_reset", JSON.stringify({ email: email, code: DEMO_CODE, at: Date.now() })); } catch (e) {}
        ok("Kodi u dërgua. Demo: 123456");
        showStage(2);
        return;
      }
      if (st.mode === "link") {
        await window.SB.recover(email);
        ok("Të dërguam një lidhje në email. Hape nga telefoni ose kompjuteri.");
        showStage(2);
        Q("#rsCodeForm").hidden = true;
        Q("#rsLinkForm").hidden = false;
        return;
      }
      Q("#rsCodeForm").hidden = false;
      Q("#rsLinkForm").hidden = true;
      await window.SB.sendOtp(email);
      ok("Kodi 6-shifror u dërgua në email.");
      showStage(2);
    } catch (e) {
      err("Nuk mundëm ta dërgojmë: " + (e.message || e));
    }
    btn.disabled = false;
  }

  async function verifyCode() {
    var code = String(Q("#rsCode").value || "").replace(/\D/g, "").slice(0, 6);
    Q("#rsCode").value = code;
    if (code.length !== 6) { err("Kodi ka 6 shifra."); return; }
    var btn = Q("#rsVerify"); btn.disabled = true; clearMsg();
    try {
      if (isDemo()) {
        var rec = null;
        try { rec = JSON.parse(localStorage.getItem("pm_demo_reset") || "null"); } catch (e) {}
        var admin = window.PM_DEMO && window.PM_DEMO.checkAdminCode ? window.PM_DEMO.checkAdminCode(st.email, code) : false;
        if (code === DEMO_CODE || (rec && rec.email === st.email && rec.code === code) || admin) {
          st.adminCode = !!admin;
          ok("Kodi u verifikua. Vendos fjalëkalimin e re.");
          showStage(3);
        } else err("Kodi nuk është i saktë ose ka skaduar.");
        return;
      }
      var res = null;
      try {
        res = await window.SB.verifyOtp(st.email, code);
      } catch (e1) { res = null; }

      if (res && (res.access_token || (res.session && res.session.access_token))) {
        var session = res.session || res;
        st.session = { access_token: session.access_token, refresh_token: session.refresh_token, user: res.user || session.user };
        window.SB.saveSession(st.session);
        st.adminCode = false;
        ok("Kodi u verifikua. Vendos fjalëkalimin e re.");
        showStage(3);
        return;
      }
      // provo kodin e dhënë nga menaxheri (RPC)
      var good = false;
      try { good = await window.SB.rpc("pm_check_code", { p_email: st.email, p_code: code }); } catch (e2) { good = false; }
      if (good === true) {
        st.adminCode = true;
        ok("Kodi i menaxherit u verifikua. Vendos fjalëkalimin e re.");
        showStage(3);
      } else {
        err("Kodi nuk është i saktë ose ka skaduar. Kërko një kod të re.");
      }
    } catch (e) {
      err("Verifikimi dështoi: " + (e.message || e));
    }
    btn.disabled = false;
  }

  var REASON = {
    invalid: "Kodi nuk është i saktë ose ka skaduar.",
    expired: "Kodi ka skaduar ose është përdorur. Kërko një kod të re.",
    weak_password: "Fjalëkalimi duhet të ketë të paktën 8 karaktere dhe nuk mund të jetë emri i email-it."
  };
  async function savePassword() {
    var p1 = Q("#rsPass").value, p2 = Q("#rsPass2").value;
    if (p1.length < 8) { err(REASON.weak_password); return; }
    if (p1 !== p2) { err("Dy fjalëkalimet nuk përputhen."); return; }
    var btn = Q("#rsSave"); btn.disabled = true; clearMsg();
    try {
      if (isDemo()) {
        if (!window.PM_DEMO || !window.PM_DEMO.setDemoPassword) throw new Error("Modi demo nuk e mban fjalëkalimin.");
        if (p1.length < 8) throw new Error(REASON.weak_password);
        window.PM_DEMO.setDemoPassword(st.email, p1);
        try { localStorage.removeItem("pm_demo_reset"); } catch (e) {}
        ok("Fjalëkalimi u ndryshua. Tani mund të hysh me fjalëkalimin e re.");
        setTimeout(function () { close(); var fe = Q("#fEmail"); if (fe) fe.value = st.email; var fp = Q("#fPass"); if (fp) { fp.value = ""; fp.focus(); } }, 1200);
        return;
      }
      if (st.session && st.session.access_token && !st.adminCode) {
        // rrjedha zyrtare e Supabase Auth (sesion nga kodi/lidhja e email-it)
        await window.SB.updatePassword(st.session.access_token, p1);
      } else {
        // kodi i menaxherit: RPC atomik — numëron provat, skadon dhe konsumon kodin
        if (!st.email) throw new Error("Mungon email-i.");
        var code = String(Q("#rsCode").value || "").replace(/\D/g, "");
        if (code.length !== 6) throw new Error("Kodi ka 6 shifra.");
        var done = await window.SB.rpc("pm_redeem_reset_code", {
          p_email: st.email, p_code: code, p_new_password: p1
        });
        if (!done || done.ok !== true) throw new Error(REASON[done && done.reason] || REASON.invalid);
        try { window.SB.clearSession(); } catch (e) {}
      }
      ok("Fjalëkalimi u ndryshua me sukses. Hyr me fjalëkalimin e re.");
      setTimeout(function () { close(); var fe = Q("#fEmail"); if (fe) fe.value = st.email; var fp = Q("#fPass"); if (fp) { fp.value = ""; fp.focus(); } }, 1200);
    } catch (e) {
      err("Ruajtja dështoi: " + (e.message || e));
    }
    btn.disabled = false;
  }

  /* Lidhja e rikthimit: #access_token=...&type=recovery */
  function handleRecoveryHash() {
    var h = location.hash || "";
    if (h.indexOf("access_token=") === -1 || h.indexOf("type=recovery") === -1) return false;
    var p = {};
    h.replace(/^#/, "").split("&").forEach(function (kv) {
      var i = kv.indexOf("="); if (i > 0) p[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    if (!p.access_token) return false;
    st.session = { access_token: p.access_token, refresh_token: p.refresh_token || null, user: null };
    try { window.SB.saveSession(st.session); } catch (e) {}
    st.email = p.email || "";
    history.replaceState(null, "", location.pathname + location.search);
    setTimeout(function () {
      Q("#resetModal").hidden = false;
      var e1 = Q("#rsEmail"); if (e1 && st.email) e1.value = st.email;
      showStage(3);
      ok("Lidhja u hap. Vendos fjalëkalimin e re.");
    }, 350);
    return true;
  }

  function init() {
    var link = Q("#btnForgot");
    if (link) link.addEventListener("click", function (ev) { ev.preventDefault(); open(); });
    Q("#rsClose").addEventListener("click", close);
    Q("#resetModal").addEventListener("click", function (ev) { if (ev.target === this) close(); });
    Q("#rsModeCode").addEventListener("click", function () { setMode("code"); });
    Q("#rsModeLink").addEventListener("click", function () { setMode("link"); });
    Q("#rsSend").addEventListener("click", requestCodeOrLink);
    Q("#rsVerify").addEventListener("click", verifyCode);
    Q("#rsSave").addEventListener("click", savePassword);
    Q("#rsBack1").addEventListener("click", function () { showStage(1); });
    Q("#rsBack2").addEventListener("click", function () { showStage(2); });
    Q("#rsCode").addEventListener("input", function () { this.value = this.value.replace(/\D/g, "").slice(0, 6); });
    Q("#rsCode").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); verifyCode(); } });
    setMode("code");
    handleRecoveryHash();
  }

  window.PM_RESET = { open: open, init: init };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
