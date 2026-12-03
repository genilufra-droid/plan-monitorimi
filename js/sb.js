/* ============================================================
   Klient minimal Supabase (REST + Auth) pa paketa të jashtme.
   Përdor PostgREST + GoTrue drejtpërdrejt — mjafton për prototipin.
   ============================================================ */
(function () {
  "use strict";
  var CFG = window.PM_CONFIG || {};
  var SESSION_KEY = "pm_session";

  function isConfigured() {
    var u = (CFG.SUPABASE_URL || "").trim();
    var k = (CFG.SUPABASE_ANON_KEY || "").trim();
    return /^https:\/\//.test(u) && k.length > 20 &&
           u.indexOf("PASTE") === -1 && k.indexOf("PASTE") === -1;
  }

  function base() { return (CFG.SUPABASE_URL || "").replace(/\/+$/, ""); }
  function anon() { return (CFG.SUPABASE_ANON_KEY || "").trim(); }

  function saveSession(s) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {} }
  function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }
  function getSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }

  function authHeaders(token) {
    var h = { "apikey": anon(), "Content-Type": "application/json" };
    h["Authorization"] = "Bearer " + (token || anon());
    return h;
  }

  async function signIn(email, password) {
    var res = await fetch(base() + "/auth/v1/token?grant_type=password", {
      method: "POST", headers: authHeaders(null), body: JSON.stringify({ email: email, password: password })
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(body.error_description || body.msg || "Email ose fjalëkalim i gabuar.");
    var session = { access_token: body.access_token, refresh_token: body.refresh_token, user: body.user };
    saveSession(session);
    return session;
  }

  async function refresh() {
    var s = getSession(); if (!s || !s.refresh_token) return null;
    var res = await fetch(base() + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST", headers: authHeaders(null), body: JSON.stringify({ refresh_token: s.refresh_token })
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) { clearSession(); return null; }
    var session = { access_token: body.access_token, refresh_token: body.refresh_token, user: body.user || s.user };
    saveSession(session);
    return session;
  }

  async function signOut() {
    var s = getSession();
    try { if (s) await fetch(base() + "/auth/v1/logout", { method: "POST", headers: authHeaders(s.access_token) }); } catch (e) {}
    clearSession();
  }

  async function rest(path, opts) {
    opts = opts || {};
    var s = getSession();
    var method = opts.method || "GET";
    var headers = authHeaders(s && s.access_token);
    if (opts.prefer) headers["Prefer"] = opts.prefer;
    var res = await fetch(base() + "/rest/v1/" + path, {
      method: method, headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (res.status === 401 && s && s.refresh_token) {
      var ns = await refresh();
      if (ns) { headers = authHeaders(ns.access_token); if (opts.prefer) headers["Prefer"] = opts.prefer;
        res = await fetch(base() + "/rest/v1/" + path, { method: method, headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined }); }
    }
    var text = await res.text();
    var body = text ? JSON.parse(text) : null;
    if (!res.ok) {
      var msg = (body && (body.message || body.error || body.hint)) || ("Gabim HTTP " + res.status);
      var err = new Error(msg); err.status = res.status; err.body = body; throw err;
    }
    return body;
  }

  /* Ngarkim skedari në Supabase Storage */
  async function upload(bucket, path, file) {
    var s = getSession();
    var res = await fetch(base() + "/storage/v1/object/" + encodeURIComponent(bucket) + "/" + path, {
      method: "POST",
      headers: { "apikey": anon(), "Authorization": "Bearer " + (s && s.access_token), "x-upsert": "true", "Content-Type": file.type || "application/octet-stream" },
      body: file
    });
    var body = await res.json().catch(function(){ return {}; });
    if (!res.ok) throw new Error(body.message || body.error || ("Ngarkimi dështoi (" + res.status + ")"));
    return body;
  }

  async function signedUrl(bucket, path, expiresIn) {
    var s = getSession();
    var res = await fetch(base() + "/storage/v1/object/sign/" + encodeURIComponent(bucket) + "/" + path, {
      method: "POST", headers: authHeaders(s && s.access_token),
      body: JSON.stringify({ expiresIn: expiresIn || 3600 })
    });
    var body = await res.json().catch(function(){ return {}; });
    if (!res.ok) throw new Error(body.message || "Lidhja nuk u krijua.");
    return base() + "/storage/v1" + body.signedURL;
  }

  window.SB = {
    isConfigured: isConfigured,
    signIn: signIn, refresh: refresh, signOut: signOut,
    rest: rest, upload: upload, signedUrl: signedUrl,
    getSession: getSession, clearSession: clearSession
  };
})();
