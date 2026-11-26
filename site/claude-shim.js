/*!
 * claude-shim.js — يشغّل أنظمة بنار خارج Claude على Firebase
 * -------------------------------------------------------------
 * الأنظمة مكتوبة على واجهة claude.use("db" | "user" | "assets" | "downloads" | "artifact").
 * هذا الملف يوفّر نفس الواجهة فوق Firebase (Auth + Firestore + Storage)
 * بحيث يبقى كود الأنظمة كما هو تقريباً.
 *
 * الاستخدام في <head> لكل صفحة (بعد مكتبات Firebase و firebase-config.js):
 *   <script src="/claude-shim.js" data-page="banks"></script>
 *   ولصفحات وجا/جسارة أضف data-state-key="waja-state" أو "jasarah-state"
 */
(function () {
  "use strict";
  var me = document.currentScript;
  var PAGE = (me && me.dataset.page) || "default";
  var STATE_KEY = (me && me.dataset.stateKey) || "";
  var C = window.BANAR_CONFIG || {};
  var lower = function (a) { return (a || []).map(function (x) { return String(x).trim().toLowerCase(); }); };
  var OWNERS = lower(C.owners), WRITERS = lower(C.writers), VIEWERS = lower(C.viewers);

  if (!window.firebase || !C.firebase) {
    console.error("[shim] Firebase أو firebase-config.js غير محمّل");
    window.claude = { use: function () { return Promise.resolve(null); } };
    return;
  }
  if (!firebase.apps.length) firebase.initializeApp(C.firebase);
  var auth = firebase.auth();
  var fs = firebase.firestore();
  var storage = firebase.storage ? firebase.storage() : null;
  var BUCKET = C.firebase.storageBucket || "";
  var PREFIX = "apps/" + PAGE + "/";

  /* رابط ملف مرفوع (صورة / PDF) — يحل محل /_blob/<id> في Claude */
  window.__blob = function (id) {
    return "https://firebasestorage.googleapis.com/v0/b/" + BUCKET + "/o/" +
      encodeURIComponent("blobs/" + id) + "?alt=media";
  };

  /* ---------- تسجيل الدخول ---------- */
  var css = "#shimLogin{position:fixed;inset:0;z-index:9999;background:#234a3a;display:flex;align-items:center;justify-content:center;padding:20px;font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif;direction:rtl}" +
    "#shimLogin .b{background:#fff;color:#18231e;border-radius:18px;padding:28px;width:100%;max-width:380px;box-shadow:0 30px 60px -20px #0008}" +
    "#shimLogin h2{margin:0 0 4px;font-size:22px;color:#234a3a}#shimLogin p{margin:0 0 18px;color:#66716b;font-size:14px}" +
    "#shimLogin input{width:100%;min-height:44px;font-size:16px;padding:8px 12px;border:1px solid #e4dfd3;border-radius:10px;margin-bottom:10px;font-family:inherit;box-sizing:border-box}" +
    "#shimLogin button{width:100%;min-height:44px;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;margin-top:4px}" +
    "#shimLogin .pri{background:#234a3a;color:#fff;border:0}#shimLogin .alt{background:#fff;color:#234a3a;border:1px solid #e4dfd3}" +
    "#shimLogin .e{color:#a8413a;font-size:14px;min-height:20px;margin-top:8px}" +
    "#shimOut{position:fixed;bottom:12px;left:12px;z-index:9998;font:13px 'IBM Plex Sans Arabic',Tahoma,sans-serif;background:#234a3acc;color:#fff;border:0;border-radius:10px;padding:6px 12px;cursor:pointer}";
  function addCss() { var s = document.createElement("style"); s.textContent = css; document.head.appendChild(s); }
  function showLogin(msg) {
    var go = function () {
      if (document.getElementById("shimLogin")) return;
      addCss();
      var d = document.createElement("div"); d.id = "shimLogin";
      d.innerHTML = '<form class="b"><h2>بنار</h2><p>سجّل الدخول للمتابعة</p>' +
        '<input id="shE" type="email" placeholder="البريد الإلكتروني" autocomplete="username" required>' +
        '<input id="shP" type="password" placeholder="كلمة المرور" autocomplete="current-password" required>' +
        '<button class="pri" type="submit">دخول</button>' +
        '<button class="alt" type="button" id="shG">الدخول بحساب Google</button>' +
        '<div class="e" id="shErr"></div></form>';
      document.body.appendChild(d);
      var err = d.querySelector("#shErr"); if (msg) err.textContent = msg;
      d.querySelector("form").onsubmit = function (e) {
        e.preventDefault(); err.textContent = "";
        auth.signInWithEmailAndPassword(d.querySelector("#shE").value.trim(), d.querySelector("#shP").value)
          .catch(function () { err.textContent = "البريد أو كلمة المرور غير صحيحة"; });
      };
      d.querySelector("#shG").onclick = function () {
        auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(function (e) { err.textContent = "تعذّر الدخول: " + (e.code || ""); });
      };
    };
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
  }
  function showOut() {
    var go = function () {
      if (document.getElementById("shimOut")) return;
      var b = document.createElement("button"); b.id = "shimOut"; b.textContent = "تسجيل الخروج";
      b.onclick = function () { auth.signOut().then(function () { location.reload(); }); };
      document.body.appendChild(b);
    };
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
  }

  var ready = new Promise(function (resolve) {
    auth.onAuthStateChanged(function (u) {
      if (!u) { showLogin(); return; }
      var em = String(u.email || "").toLowerCase();
      var all = OWNERS.concat(WRITERS, VIEWERS);
      if (all.length && all.indexOf(em) < 0) {
        auth.signOut(); showLogin("هذا الحساب غير مصرّح له بالدخول"); return;
      }
      var box = document.getElementById("shimLogin"); if (box) box.remove();
      showOut();
      fs.doc("profiles/" + u.uid).set({ name: u.displayName || em.split("@")[0], email: em }, { merge: true }).catch(function () {});
      resolve(u);
    });
  });

  /* ---------- مزامنة حالة وجا/جسارة (بديل artifact.publish) ---------- */
  var stateRef = fs.doc(PREFIX + "state/main");
  if (STATE_KEY) {
    ready.then(function () { return stateRef.get(); }).then(function (snap) {
      if (!snap.exists) return;
      var r = snap.data() || {};
      var local = null; try { local = JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) {}
      if ((r.savedAt || 0) > ((local && local.savedAt) || 0) && r.json) {
        try { localStorage.setItem(STATE_KEY, r.json); } catch (e) { return; }
        var g = "shim-sync-" + PAGE;
        if (sessionStorage.getItem(g) !== String(r.savedAt)) { sessionStorage.setItem(g, String(r.savedAt)); location.reload(); }
      }
    }).catch(function (e) { console.warn("[shim] state", e); });
  }

  /* ---------- الواجهات ---------- */
  function makeUser(u) {
    var em = String(u.email || "").toLowerCase();
    var owner = OWNERS.indexOf(em) >= 0;
    var writer = owner || WRITERS.indexOf(em) >= 0;
    return Object.freeze({
      id: function () { return Promise.resolve(u.uid); },
      email: function () { return Promise.resolve(em); },
      name: function () { return Promise.resolve(u.displayName || em); },
      isOwner: function () { return Promise.resolve(owner); },
      canEdit: function () { return Promise.resolve(writer); },
      can: function () { return Promise.resolve(writer); },
      profiles: function (ids) {
        return Promise.all((ids || []).map(function (id) {
          return fs.doc("profiles/" + id).get().then(function (s) { return [id, s.exists ? s.data() : null]; }).catch(function () { return [id, null]; });
        })).then(function (rows) { var o = {}; rows.forEach(function (r) { if (r[1]) o[r[0]] = r[1]; }); return o; });
      }
    });
  }
  var db = Object.freeze({
    collection: function (p) { return fs.collection(PREFIX + p); },
    doc: function (p) { return fs.doc(PREFIX + p); }
  });
  var rid = function () { var a = new Uint8Array(16); crypto.getRandomValues(a); return Array.from(a, function (b) { return b.toString(16).padStart(2, "0"); }).join(""); };
  var assets = storage && Object.freeze({
    upload: function (blob, opts) {
      var id = rid(), type = (opts && opts.type) || blob.type || "application/octet-stream";
      return storage.ref("blobs/" + id).put(blob, { contentType: type })
        .then(function () { return { id: id, contentType: type, sizeBytes: blob.size, url: window.__blob(id) }; });
    },
    delete: function (id) { return storage.ref("blobs/" + id).delete(); },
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
      return stateRef.set({ json: JSON.stringify(st), savedAt: st.savedAt || Date.now(), by: auth.currentUser ? auth.currentUser.uid : null })
        .catch(function (e) { throw { code: e && e.code === "permission-denied" ? "not_writer" : "error" }; });
    }
  });

  window.claude = Object.freeze({
    use: function (name) {
      return ready.then(function (u) {
        switch (name) {
          case "db": return db;
          case "user": return makeUser(u);
          case "assets": return assets || null;
          case "downloads": return downloads;
          case "artifact": case "self": return artifact;
          default: return null;
        }
      });
    }
  });
})();
