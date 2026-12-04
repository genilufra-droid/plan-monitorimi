/* ============================================================
   PM_AUTOSAVE — radha e ruajtjes me identitet të lidhur
   Zgjidh problemet e konkurrencës (FAZA e auditimit A08):

   1. Çdo ruajtje lidhet me identitetin e saj (punonjës + javë).
      Një ruajtje e vonuar për javën e kaluar NUK shkruan kurrë
      mbi javën e re.
   2. Ruajtjet serializohen: nuk ka dy kërkesa paralele që
      mbishkruajnë njëra-tjetrën.
   3. Versionim optimist: konflikti (dikush tjetër e ndryshoi
      raportin) raportohet te UI-ja, pa e fshirë punën e përdoruesit.
   4. Dështimi i rrjetit e mban snapshot-in "të pambrojtur" dhe
      provon përsëri, në vend që ta harrojë në heshtje.

   Pa varësi nga DOM-i: testohet në Node me një save() të rremë.
   ============================================================ */
(function (root) {
  "use strict";

  function create(opts) {
    opts = opts || {};
    var save = opts.save;                  // async (identity, data, baseVersion) -> {version}
    var delay = opts.delay == null ? 1200 : opts.delay;
    var onState = opts.onState || function () {};
    var onConflict = opts.onConflict || function () {};
    var onError = opts.onError || function () {};
    var maxAttempts = opts.maxAttempts == null ? 3 : opts.maxAttempts;

    var identity = null;                   // konteksti aktual i UI-së
    var dirty = {};                        // identity -> { data, baseVersion, attempts }
    var versions = {};                     // identity -> version e njohur
    var inflight = null;                   // zinxhiri i serializimit
    var timer = null;
    var lastError = null;
    var conflicts = {};

    function clone(v) {
      if (v === undefined) return undefined;
      try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
    }
    function state() {
      onState({
        identity: identity,
        pending: Object.keys(dirty).length,
        saving: !!inflight,
        error: lastError,
        conflicts: Object.keys(conflicts)
      });
    }
    function setIdentity(id, version) {
      identity = id;
      if (version !== undefined) versions[id] = version;
      state();
      return id;
    }
    function versionOf(id) { return versions[id] == null ? null : versions[id]; }

    function schedule(id, data) {
      if (!id) throw new Error("PM_AUTOSAVE: mungon identiteti");
      // snapshot i pavarur: ndryshimet e mëvonshme të state.store nuk e prekin
      dirty[id] = { data: clone(data), baseVersion: versionOf(id), attempts: 0 };
      clearTimeout(timer);
      state();
      timer = setTimeout(function () { flush(); }, delay);
      return true;
    }
    var success = null;

    function saveOne(id, entry) {
      if (typeof save !== "function") return Promise.resolve(null);
      return Promise.resolve()
        .then(function () { return save(id, clone(entry.data), entry.baseVersion); })
        .then(function (res) {
          var v = res && res.version != null ? res.version : null;
          if (v != null) versions[id] = v;
          if (dirty[id] && dirty[id].data === entry.data) delete dirty[id];
          delete conflicts[id];
          lastError = null;
          success = { identity: id, res: res };
          state();
          return res;
        })
        .catch(function (err) {
          if (err && err.conflict) {
            conflicts[id] = true;
            // puna e përdoruesit mbetet në dirty — nuk fshihet
            lastError = err;
            state();
            onConflict(id, err, dirty[id] ? clone(dirty[id].data) : null);
            return null;
          }
          entry.attempts = (entry.attempts || 0) + 1;
          lastError = err;
          state();
          if (entry.attempts >= maxAttempts) {
            onError(id, err, dirty[id] ? clone(dirty[id].data) : null);
            return null;
          }
          return new Promise(function (resolve) { setTimeout(resolve, 400 * entry.attempts); })
            .then(function () { return saveOne(id, entry); });
        });
    }

    function flush() {
      clearTimeout(timer);
      timer = null;
      if (inflight) return inflight.then(function () { return flush(); });
      var ids = Object.keys(dirty);
      if (!ids.length) { state(); return Promise.resolve({ ok: true, saved: 0 }); }
      var saved = 0;
      inflight = ids.reduce(function (chain, id) {
        return chain.then(function () {
          var entry = dirty[id];
          if (!entry) return null;
          return saveOne(id, entry).then(function () { saved++; });
        });
      }, Promise.resolve()).then(function () {
        inflight = null;
        state();
        return { ok: Object.keys(dirty).length === 0 && !Object.keys(conflicts).length, saved: saved, pending: Object.keys(dirty).length };
      });
      state();
      return inflight;
    }

    function pending(id) {
      if (id) return !!dirty[id];
      return Object.keys(dirty).length > 0;
    }
    function discard(id) { if (id) delete dirty[id]; else dirty = {}; state(); }
    function markSaved(id, version) {
      if (version != null) versions[id] = version;
      delete dirty[id];
      delete conflicts[id];
      state();
    }
    function hasConflict(id) { return !!conflicts[id]; }
    function lastSaved() { return success; }
    function error() { return lastError; }

    return {
      setIdentity: setIdentity,
      versionOf: versionOf,
      schedule: schedule,
      flush: flush,
      pending: pending,
      discard: discard,
      markSaved: markSaved,
      hasConflict: hasConflict,
      lastSaved: lastSaved,
      error: error,
      _state: state
    };
  }

  var API = { create: create };
  root.PM_AUTOSAVE = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
