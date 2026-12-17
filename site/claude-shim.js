/*!
 * claude-shim.js — يشغّل أنظمة بنار خارج Claude على خادم بنار (server/server.js)
 * الأنظمة مكتوبة على واجهة claude.use("db" | "user" | "assets" | "downloads" | "artifact").
 * هذا الملف يوفّر نفس الواجهة فوق الخادم، فيبقى كود الأنظمة كما هو.
 *
 *   <script src="/claude-shim.js" data-page="banks"></script>
 *   ولوجا/جسارة: data-state-key="waja-state" أو "jasarah-state"
 */
(function () {
  "use strict";
  var me = document.currentScript;
  var PAGE = (me && me.dataset.page) || "default";
  var STATE_KEY = (me && me.dataset.stateKey) || "";
  var PREFIX = "apps/" + PAGE + "/";
  var noop = function () {};
  var clone = function (o) { return o == null ? o : JSON.parse(JSON.stringify(o)); };
  var segs = function (p) { return String(p).split("/").filter(Boolean); };
  var parentOf = function (p) { return segs(p).slice(0, -1).join("/"); };
  var rid = function () { var a = new Uint8Array(10); crypto.getRandomValues(a); return Array.from(a, function (b) { return b.toString(16).padStart(2, "0"); }).join(""); };

  window.__blob = function (id) { return "/_blob/" + encodeURIComponent(id); };

  /* ---------- api ---------- */
  function api(method, url, body, raw) {
    var opt = { method: method, credentials: "same-origin", headers: {} };
    if (raw) { opt.body = raw.blob; opt.headers["Content-Type"] = raw.type; }
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && !/\/api\/(login|password)$/.test(url)) { showLogin(); }
        if (!r.ok) { var e = new Error(j.error || ("HTTP " + r.status)); e.code = j.code || "error"; e.status = r.status; throw e; }
        return j;
      });
    });
  }

  /* ---------- realtime ---------- */
  var listeners = new Set(), es = null;
  function ensureEvents() {
    if (es) return;
    es = new EventSource("/api/events");
    es.onmessage = function (e) {
      var m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.path === "*") { try { if (STATE_KEY) localStorage.removeItem(STATE_KEY); } catch (y) {} location.reload(); return; } // تم استرجاع نسخة احتياطية
      listeners.forEach(function (l) { if (l.match(m.path)) l.kick(); });
    };
    es.onerror = function () { /* المتصفح يعيد الاتصال تلقائياً */ };
    es.onopen = function () { listeners.forEach(function (l) { l.kick(); }); };
  }
  function listen(match, run) {
    var busy = false, again = false;
    var l = { match: match, kick: function () {
      if (busy) { again = true; return; }
      busy = true;
      Promise.resolve().then(run).catch(noop).then(function () { busy = false; if (again) { again = false; l.kick(); } });
    } };
    listeners.add(l); ensureEvents(); l.kick();
    return function () { listeners.delete(l); };
  }

  /* ---------- firestore-like db ---------- */
  function docSnap(p, data) {
    return { id: segs(p).pop(), ref: docRef(p), exists: data != null, data: function () { return data == null ? undefined : clone(data); }, metadata: { fromCache: false, hasPendingWrites: false } };
  }
  function docRef(p) {
    var q = "/api/doc?p=" + encodeURIComponent(p);
    var ref = {
      id: segs(p).pop(), path: p,
      get: function () { return api("GET", q).then(function (r) { return docSnap(p, r.data); }); },
      set: function (v, o) { return api("PUT", q, { data: v, merge: !!(o && o.merge) }).then(noop); },
      update: function (v) { return api("PATCH", q, { data: v }).then(noop); },
      delete: function () { return api("DELETE", q).then(noop); },
      onSnapshot: function (cb, err) {
        return listen(function (x) { return x === p; }, function () { return ref.get().then(cb, err || noop); });
      }
    };
    return ref;
  }
  function query(coll, st) {
    st = st || { where: [], order: [], lim: 0 };
    var cmp = function (a, b) { return a < b ? -1 : a > b ? 1 : 0; };
    var run = function () {
      return api("GET", "/api/list?c=" + encodeURIComponent(coll)).then(function (r) {
        var ds = r.docs || [];
        st.where.forEach(function (w) {
          ds = ds.filter(function (d) {
            var v = d.data && d.data[w[0]];
            switch (w[1]) { case "==": return v === w[2]; case "!=": return v !== w[2]; case "<": return v < w[2]; case "<=": return v <= w[2]; case ">": return v > w[2]; case ">=": return v >= w[2]; case "in": return (w[2] || []).indexOf(v) >= 0; case "array-contains": return Array.isArray(v) && v.indexOf(w[2]) >= 0; default: return true; }
          });
        });
        if (st.order.length) ds.sort(function (a, b) {
          for (var i = 0; i < st.order.length; i++) { var o = st.order[i], c = cmp(a.data[o[0]], b.data[o[0]]); if (c) return o[1] === "desc" ? -c : c; }
          return 0;
        });
        if (st.lim) ds = ds.slice(0, st.lim);
        var docs = ds.map(function (d) { return docSnap(coll + "/" + d.id, d.data); });
        return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { fromCache: false, hasPendingWrites: false } };
      });
    };
    var next = function (patch) { return query(coll, Object.assign({ where: st.where.slice(), order: st.order.slice(), lim: st.lim }, patch)); };
    return {
      id: segs(coll).pop(), path: coll,
      where: function (f, op, v) { return next({ where: st.where.concat([[f, op, v]]) }); },
      orderBy: function (f, d) { return next({ order: st.order.concat([[f, d || "asc"]]) }); },
      limit: function (n) { return next({ lim: n }); },
      get: run,
      doc: function (id) { return docRef(coll + "/" + (id || rid())); },
      add: function (v) { var r = docRef(coll + "/" + rid()); return r.set(v).then(function () { return r; }); },
      onSnapshot: function (cb, err) {
        return listen(function (x) { return parentOf(x) === coll; }, function () { return run().then(cb, err || noop); });
      }
    };
  }
  var db = Object.freeze({
    collection: function (p) { return query(PREFIX + p); },
    doc: function (p) { return docRef(PREFIX + p); }
  });

  /* ---------- login UI ---------- */
  var CSS = "#shimLogin{position:fixed;inset:0;z-index:9999;background:#234a3a;display:flex;align-items:center;justify-content:center;padding:20px;font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif;direction:rtl}" +
    "#shimLogin .b{background:#fff;color:#18231e;border-radius:18px;padding:28px;width:100%;max-width:380px;box-shadow:0 30px 60px -20px #0008}" +
    "#shimLogin h2{margin:0 0 4px;font-size:22px;color:#234a3a}#shimLogin p{margin:0 0 18px;color:#66716b;font-size:14px}" +
    "#shimLogin input{width:100%;min-height:44px;font-size:16px;padding:8px 12px;border:1px solid #e4dfd3;border-radius:10px;margin-bottom:10px;font-family:inherit;box-sizing:border-box}" +
    "#shimLogin input:focus{outline:2px solid #c4a464;outline-offset:1px}" +
    "#shimLogin button{width:100%;min-height:44px;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;margin-top:4px;border:0}" +
    "#shimLogin .pri{background:#234a3a;color:#fff}#shimLogin .alt{background:#fff;color:#234a3a;border:1px solid #e4dfd3}" +
    "#shimLogin .e{color:#a8413a;font-size:14px;min-height:20px;margin-top:8px}#shimLogin .ok{color:#2d6b4f}" +
    "#shimBar{position:fixed;bottom:12px;left:12px;z-index:9998;display:flex;gap:6px;font:13px 'IBM Plex Sans Arabic',Tahoma,sans-serif;direction:rtl}" +
    "#shimBar button,#shimBar span{background:#234a3ae6;color:#fff;border:0;border-radius:10px;padding:6px 12px;cursor:pointer;font:inherit}#shimBar span{cursor:default;background:#234a3a99}" +
    "body{padding-bottom:60px}@media print{#shimBar{display:none}body{padding-bottom:0}}";
  var cssOn = false;
  function addCss() { if (cssOn) return; cssOn = true; var s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); }
  function whenBody(f) { if (document.body) f(); else document.addEventListener("DOMContentLoaded", f); }
  function overlay(html) {
    addCss();
    var old = document.getElementById("shimLogin"); if (old) old.remove();
    var d = document.createElement("div"); d.id = "shimLogin"; d.innerHTML = html;
    document.body.appendChild(d); var i = d.querySelector("input"); if (i) i.focus();
    return d;
  }
  var loginShown = false;
  function showLogin() {
    if (loginShown) return; loginShown = true;
    whenBody(function () {
      var d = overlay('<form class="b"><h2>بنار</h2><p>سجّل الدخول للمتابعة</p>' +
        '<input id="shE" type="email" placeholder="البريد الإلكتروني" autocomplete="username" required dir="ltr">' +
        '<input id="shP" type="password" placeholder="كلمة المرور" autocomplete="current-password" required dir="ltr">' +
        '<button class="pri" type="submit">دخول</button><div class="e" id="shErr"></div></form>');
      var err = d.querySelector("#shErr");
      d.querySelector("form").onsubmit = function (e) {
        e.preventDefault(); err.textContent = "";
        api("POST", "/api/login", { email: d.querySelector("#shE").value.trim(), password: d.querySelector("#shP").value })
          .then(function () { location.reload(); })
          .catch(function (x) { err.textContent = x.message || "تعذّر الدخول"; });
      };
    });
  }
  function passwordDialog(forced) {
    var d = overlay('<form class="b"><h2>' + (forced ? "غيّر كلمة المرور" : "تغيير كلمة المرور") + '</h2>' +
      '<p>' + (forced ? "ده أول دخول بالحساب ده، اختار كلمة مرور جديدة." : "8 أحرف على الأقل.") + '</p>' +
      '<input id="shC" type="password" placeholder="كلمة المرور الحالية" autocomplete="current-password" required dir="ltr">' +
      '<input id="shN" type="password" placeholder="كلمة المرور الجديدة" autocomplete="new-password" minlength="8" required dir="ltr">' +
      '<button class="pri" type="submit">حفظ</button>' + (forced ? "" : '<button class="alt" type="button" id="shX">إلغاء</button>') +
      '<div class="e" id="shErr"></div></form>');
    var err = d.querySelector("#shErr");
    var x = d.querySelector("#shX"); if (x) x.onclick = function () { d.remove(); };
    d.querySelector("form").onsubmit = function (e) {
      e.preventDefault(); err.textContent = "";
      api("POST", "/api/password", { current: d.querySelector("#shC").value, next: d.querySelector("#shN").value })
        .then(function () { err.className = "e ok"; err.textContent = "تم الحفظ"; setTimeout(function () { d.remove(); }, 700); })
        .catch(function (y) { err.textContent = y.message || "تعذّر الحفظ"; });
    };
  }
  function showBar(u) {
    whenBody(function () {
      if (document.getElementById("shimBar")) return;
      addCss();
      var b = document.createElement("div"); b.id = "shimBar";
      var n = document.createElement("span"); n.textContent = u.name;
      var pw = document.createElement("button"); pw.type = "button"; pw.textContent = "كلمة المرور"; pw.onclick = function () { passwordDialog(false); };
      var out = document.createElement("button"); out.type = "button"; out.textContent = "خروج";
      out.onclick = function () { api("POST", "/api/logout").then(function () { location.reload(); }); };
      b.append(n, pw, out);
      document.body.appendChild(b);
      if (u.mustChange) passwordDialog(true);
    });
  }

  var ready = api("GET", "/api/me").then(function (r) {
      // بعد استرجاع نسخة احتياطية: امسح أي نسخة محلية قديمة من وجا/جسارة
      try { if (r.epoch && localStorage.getItem("bnr-epoch") !== r.epoch) { if (STATE_KEY) localStorage.removeItem(STATE_KEY); if (localStorage.getItem("bnr-epoch")) { ["waja-state", "jasarah-state", "wejhat-state"].forEach(function (k) { localStorage.removeItem(k); }); } localStorage.setItem("bnr-epoch", r.epoch); } } catch (e) {}
      showBar(r.user); return r.user; })
    .catch(function () { showLogin(); return new Promise(noop); });

  /* ---------- مزامنة حالة وجا/جسارة ---------- */
  var stateRef = docRef(PREFIX + "state/main");
  if (STATE_KEY) {
    ready.then(function () { return stateRef.get(); }).then(function (snap) {
      var r = snap.data(); if (!r || !r.json) return;
      var local = null; try { local = JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) {}
      if ((r.savedAt || 0) > ((local && local.savedAt) || 0)) {
        try { localStorage.setItem(STATE_KEY, r.json); } catch (e) { return; }
        var g = "shim-sync-" + PAGE;
        if (sessionStorage.getItem(g) !== String(r.savedAt)) { sessionStorage.setItem(g, String(r.savedAt)); location.reload(); }
      }
    }).catch(function (e) { console.warn("[shim] state", e); });
    // تحديث لحظي: لو حد عدّل من جهاز تاني والصفحة مفتوحة
    ready.then(function () {
      listen(function (x) { return x === PREFIX + "state/main"; }, function () {
        return stateRef.get().then(function (snap) {
          var r = snap.data(); if (!r) return;
          var local = null; try { local = JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) {}
          if ((r.savedAt || 0) > ((local && local.savedAt) || 0) && !document.querySelector("input:focus,textarea:focus,dialog[open]")) {
            try { localStorage.setItem(STATE_KEY, r.json); } catch (e) { return; }
            location.reload();
          }
        });
      });
    });
  }

  /* ---------- capabilities ---------- */
  function makeUser(u) {
    var owner = u.role === "owner", writer = owner || u.role === "writer";
    return Object.freeze({
      id: function () { return Promise.resolve(u.id); },
      email: function () { return Promise.resolve(u.email); },
      name: function () { return Promise.resolve(u.name); },
      role: function () { return Promise.resolve(u.role); },
      isOwner: function () { return Promise.resolve(owner); },
      canEdit: function () { return Promise.resolve(writer); },
      can: function () { return Promise.resolve(writer); },
      profiles: function (ids) { return api("GET", "/api/profiles?ids=" + encodeURIComponent((ids || []).join(","))); }
    });
  }
  var assets = Object.freeze({
    upload: function (blob, opts) {
      var type = (opts && opts.type) || blob.type || "application/octet-stream";
      return api("POST", "/api/blobs", undefined, { blob: blob, type: type }).then(function (r) { r.url = window.__blob(r.id); return r; });
    },
    delete: function (id) { return api("DELETE", "/api/blobs/" + encodeURIComponent(id)); },
    url: function (id) { return window.__blob(id); }
  });
  var downloads = Object.freeze({
    save: function (o) {
      var blob = o.data instanceof Blob ? o.data : new Blob([o.data]);
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = o.filename || "file";
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      return Promise.resolve();
    }
  });
  var artifact = Object.freeze({
    publish: function (html) {
      var m = /<script id="db" type="application\/json">([\s\S]*?)<\/script>/.exec(html || "");
      if (!m) return Promise.reject({ code: "bad_html" });
      var st; try { st = JSON.parse(m[1]); } catch (e) { return Promise.reject({ code: "bad_json" }); }
      return stateRef.set({ json: JSON.stringify(st), savedAt: st.savedAt || Date.now() })
        .catch(function (e) { throw { code: e && e.code === "permission-denied" ? "not_writer" : "error" }; });
    }
  });

  window.claude = Object.freeze({
    use: function (name) {
      return ready.then(function (u) {
        switch (name) {
          case "db": return db;
          case "user": return makeUser(u);
          case "assets": return assets;
          case "downloads": return downloads;
          case "artifact": case "self": return artifact;
          default: return null;
        }
      });
    }
  });
})();
