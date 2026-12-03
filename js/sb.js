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

  /* ---------- Rivendosja e fjalëkalimit (GoTrue) ---------- */
  async function recover(email) {
    var res = await fetch(base() + "/auth/v1/recover", {
      method: "POST", headers: authHeaders(null), body: JSON.stringify({ email: email })
    });
    if (!res.ok) {
      var b = await res.json().catch(function () { return {}; });
      throw new Error(b.msg || b.error_description || ("Email-i nuk u dërgua (" + res.status + ")"));
    }
    return true;
  }
  async function sendOtp(email) {
    var res = await fetch(base() + "/auth/v1/otp", {
      method: "POST", headers: authHeaders(null), body: JSON.stringify({ email: email, create_user: false })
    });
    if (!res.ok) {
      var b = await res.json().catch(function () { return {}; });
      throw new Error(b.msg || b.error_description || b.error || ("Kodi nuk u dërgua (" + res.status + ")"));
    }
    return true;
  }
  async function verifyOtp(email, token) {
    var res = await fetch(base() + "/auth/v1/verify", {
      method: "POST", headers: authHeaders(null), body: JSON.stringify({ type: "email", email: email, token: String(token) })
    });
    var b = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(b.msg || b.error_description || b.error || "Kodi nuk është i saktë.");
    return b;
  }
  async function updatePassword(token, password) {
    var res = await fetch(base() + "/auth/v1/user", {
      method: "PUT", headers: authHeaders(token), body: JSON.stringify({ password: password })
    });
    var b = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(b.msg || b.error_description || b.error || "Fjalëkalimi nuk u ndryshua.");
    return b;
  }
  /* ---------- RPC (funksione SQL) ---------- */
  async function rpc(fn, args) {
    var s = getSession();
    var res = await fetch(base() + "/rest/v1/rpc/" + fn, {
      method: "POST", headers: authHeaders(s && s.access_token), body: JSON.stringify(args || {})
    });
    var text = await res.text();
    var body = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error((body && (body.message || body.hint)) || ("Gabim " + res.status));
    return body;
  }

  async function signUp(email, password, metadata) {
    var res = await fetch(base() + "/auth/v1/signup", {
      method: "POST", headers: authHeaders(null),
      body: JSON.stringify({ email: email, password: password, options: { data: metadata || {} } })
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var msg = body.error_description || body.msg || body.error || body.message || ("Regjistrimi dështoi (" + res.status + ")");
      throw new Error(msg);
    }
    return body; // { user, session? } — pa session kur kërkohet konfirmim email
  }

  /* Lidhje Realtime (WebSocket, Phoenix channels) — postgres_changes */
  function realtime(channelName, tables, onChange) {
    var closed = false, retry = 0, ws = null, hb = null, ref = 0;
    var url = base().replace(/^http/, "ws") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(anon()) + "&vsn=1.0.0";
    function send(o) { o.ref = String(++ref); try { ws.send(JSON.stringify(o)); } catch (e) {} }
    function connect() {
      var s = getSession();
      try { ws = new WebSocket(url); } catch (e) { retryLater(); return; }
      ws.onopen = function () {
        retry = 0;
        send({
          topic: "realtime:" + channelName, event: "phx_join",
          payload: {
            config: {
              broadcast: { ack: false }, presence: { key: "" },
              postgres_changes: tables.map(function (t) { return { event: "*", schema: "public", table: t }; })
            },
            access_token: (s && s.access_token) || null
          }
        });
        clearInterval(hb);
        hb = setInterval(function () { send({ topic: "phoenix", event: "heartbeat", payload: {} }); }, 25000);
      };
      ws.onmessage = function (ev) {
        var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.event === "postgres_changes") {
          var change = (msg.payload && msg.payload.data) || msg.payload;
          try { onChange(change); } catch (e) {}
        }
      };
      ws.onclose = function () { clearInterval(hb); if (!closed) retryLater(); };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    }
    function retryLater() {
      clearInterval(hb);
      retry = Math.min(retry + 1, 6);
      setTimeout(function () { if (!closed) connect(); }, 1000 * Math.pow(2, Math.max(0, retry - 1)));
    }
    connect();
    return { close: function () { closed = true; clearInterval(hb); try { if (ws) ws.close(); } catch (e) {} } };
  }

  window.SB = {
    isConfigured: isConfigured,
    realtime: realtime,
    recover: recover, sendOtp: sendOtp, verifyOtp: verifyOtp, updatePassword: updatePassword, rpc: rpc,
    signIn: signIn, refresh: refresh, signOut: signOut, signUp: signUp,
    rest: rest, upload: upload, signedUrl: signedUrl,
    getSession: getSession, clearSession: clearSession, saveSession: saveSession
  };
})();
