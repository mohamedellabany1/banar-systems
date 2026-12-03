/*
 * خادم أنظمة بنار — بدون أي مكتبات خارجية (Node 18+)
 * - يعرض مجلد site/
 * - تسجيل دخول بحسابات (تُنشأ تلقائياً أول مرة: seed)
 * - قاعدة بيانات مستندات بسيطة محفوظة في DATA_DIR/db.json
 * - تحديث لحظي (Server-Sent Events) ورفع مرفقات إلى DATA_DIR/blobs
 * - أول تشغيل: يستورد البيانات الحالية من مجلد data/
 */
"use strict";
const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const SEED_DIR = path.join(ROOT, "data");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "banar-data"));
const BLOB_DIR = path.join(DATA_DIR, "blobs");
const DB_FILE = path.join(DATA_DIR, "db.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const PORT = Number(process.env.PORT || 8080);
const MAX_JSON = 5 * 1024 * 1024;
const MAX_BLOB = 25 * 1024 * 1024;
const MAX_RESTORE = 1024 * 1024 * 1024;
const KEEP_AUTO_BACKUPS = Number(process.env.KEEP_BACKUPS || 14);
const { createZip, readZip } = require("./zip");
const BACKUP_DIR = path.join(DATA_DIR, "backups");

fs.mkdirSync(BLOB_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

/* ---------------- helpers ---------------- */
const log = (...a) => console.log(new Date().toISOString(), ...a);
function atomicWrite(file, text) {
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return dflt; } }
const segs = p => String(p || "").split("/").filter(Boolean);
const validPath = (p, even) => { const s = segs(p); return s.length > 0 && (s.length % 2 === 0) === even && s.every(x => x !== "." && x !== ".." && x.length <= 300); };
const parentOf = p => segs(p).slice(0, -1).join("/");

/* ---------------- secret ---------------- */
const SECRET_FILE = path.join(DATA_DIR, "secret");
const SECRET = process.env.SESSION_SECRET || (() => {
  try { return fs.readFileSync(SECRET_FILE, "utf8").trim(); } catch {}
  const s = crypto.randomBytes(32).toString("hex"); atomicWrite(SECRET_FILE, s); return s;
})();

/* ---------------- users (seed) ---------------- */
function hashPw(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString("hex");
  return { salt, hash: crypto.scryptSync(String(pw), salt, 64).toString("hex") };
}
function checkPw(u, pw) {
  if (!u || !u.salt) return false;
  const h = crypto.scryptSync(String(pw), u.salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, "hex"));
}
/* معرّفات أول حسابين هي نفس معرّفات Claude القديمة، عشان سجل الاعتماد القديم يظهر بالأسماء */
const SEED_USERS = [
  { id: "u_AYvEKqtqsbR3M9qWUlm2ZA", email: "admin@banar.sa",  name: "مُعِد الطلبات",       role: "owner",  env: "ADMIN_PASSWORD",  dflt: "Banar@Admin2026" },
  { id: "u_WzLFpvnsDSNIW49P3hBETA", email: "ceo@banar.sa",    name: "الرئيس التنفيذي",     role: "writer", env: "CEO_PASSWORD",    dflt: "Banar@Ceo2026" },
  { id: "u_viewer_banar",           email: "viewer@banar.sa", name: "عرض فقط",            role: "viewer", env: "VIEWER_PASSWORD", dflt: "Banar@View2026" }
];
let USERS = readJson(USERS_FILE, null);
if (!Array.isArray(USERS) || !USERS.length) {
  USERS = SEED_USERS.map(s => {
    const pw = process.env[s.env] || s.dflt;
    return Object.assign({ id: s.id, email: s.email, name: s.name, role: s.role, createdAt: new Date().toISOString(), mustChange: !process.env[s.env] }, hashPw(pw));
  });
  atomicWrite(USERS_FILE, JSON.stringify(USERS, null, 1));
  log("seeded users:", USERS.map(u => u.email + " (" + u.role + ")").join(", "));
}
const saveUsers = () => atomicWrite(USERS_FILE, JSON.stringify(USERS, null, 1));
const userById = id => USERS.find(u => u.id === id);
const userByEmail = e => USERS.find(u => u.email.toLowerCase() === String(e || "").trim().toLowerCase());
const publicUser = u => ({ id: u.id, email: u.email, name: u.name, role: u.role, mustChange: !!u.mustChange });

/* ---------------- sessions (signed cookie) ---------------- */
const SESSION_DAYS = 30;
function sign(v) { return crypto.createHmac("sha256", SECRET).update(v).digest("base64url"); }
function makeToken(u) {
  const body = Buffer.from(JSON.stringify({ uid: u.id, v: u.hash.slice(0, 8), exp: Date.now() + SESSION_DAYS * 864e5 })).toString("base64url");
  return body + "." + sign(body);
}
function readToken(req) {
  const m = /(?:^|;\s*)bsess=([^;]+)/.exec(req.headers.cookie || "");
  if (!m) return null;
  const [body, sig] = m[1].split(".");
  if (!body || !sig) return null;
  const good = sign(body);
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  if (!p || p.exp < Date.now()) return null;
  const u = userById(p.uid);
  if (!u || u.hash.slice(0, 8) !== p.v) return null; // تغيير كلمة المرور يلغي الجلسات القديمة
  return u;
}
function setCookie(res, req, token, maxAge) {
  const secure = (req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
  res.setHeader("Set-Cookie", `bsess=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

/* ---------------- database ---------------- */
let DB = readJson(DB_FILE, null);
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { atomicWrite(DB_FILE, JSON.stringify(DB)); } catch (e) { log("save failed", e); } }, 250);
}
function seedDb() {
  DB = { docs: {}, seededAt: new Date().toISOString(), epoch: crypto.randomBytes(6).toString("hex") };
  const put = (p, data, at) => { DB.docs[p] = { data, updatedAt: at || new Date().toISOString() }; };
  const MAP = {
    "banks-days.json": "apps/banks/days",
    "expenses-reports.json": "apps/expenses/reports",
    "expenses-versions.json": "apps/expenses/versions",
    "expenses-settings.json": "apps/expenses/settings",
    "portal-systems.json": "apps/portal/systems"
  };
  for (const [f, coll] of Object.entries(MAP)) {
    const rows = readJson(path.join(SEED_DIR, f), []);
    rows.forEach(r => r && r.id && put(coll + "/" + r.id, r.data));
    log("seed", f, rows.length);
  }
  for (const p of ["waja", "jasara"]) {
    const st = readJson(path.join(SEED_DIR, p + "-state.json"), null);
    if (st) { put(`apps/${p}/state/main`, st); log("seed", p + "-state.json"); }
  }
  atomicWrite(DB_FILE, JSON.stringify(DB));
}
if (!DB || !DB.docs) seedDb();
if (!DB.epoch) { DB.epoch = crypto.randomBytes(6).toString("hex"); persist(); }

/* ---------------- permissions ---------------- */
const isOwner = u => u && u.role === "owner";
const isWriter = u => u && (u.role === "owner" || u.role === "writer");
function canRead(u, p) {
  if (!u) return false;
  const s = segs(p);
  if (s[0] === "apps" && s[1] === "portal" && s[2] === "data" && s[3] === "users") return s[4] === u.id;
  return s[0] === "apps";
}
function canWrite(u, p) {
  if (!u) return false;
  const s = segs(p);
  if (s[0] !== "apps") return false;
  const app = s[1], coll = s[2];
  if (app === "portal") {
    if (coll === "systems") return isOwner(u);
    if (coll === "data" && s[3] === "users") return s[4] === u.id;
    return false;
  }
  if (app === "banks") return isOwner(u);
  if (app === "expenses") return coll === "settings" ? isOwner(u) : isWriter(u);
  if ((app === "waja" || app === "jasara") && coll === "state") return isWriter(u);
  return false;
}

/* ---------------- realtime (SSE) ---------------- */
const clients = new Set();
function broadcast(p) {
  const msg = `data: ${JSON.stringify({ path: p })}\n\n`;
  for (const c of clients) if (canRead(c.user, p)) c.res.write(msg);
}
setInterval(() => { for (const c of clients) c.res.write(": ping\n\n"); }, 25000).unref();

/* ---------------- http helpers ---------------- */
function send(res, code, obj, headers) {
  const body = obj === undefined ? "" : JSON.stringify(obj);
  res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, headers || {}));
  res.end(body);
}
const fail = (res, code, msg, c) => send(res, code, { error: msg, code: c || (code === 403 ? "permission-denied" : code === 401 ? "unauthenticated" : "error") });
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on("data", c => { n += c.length; if (n > limit) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
async function readJsonBody(req) {
  const b = await readBody(req, MAX_JSON);
  try { return JSON.parse(b.toString("utf8") || "{}"); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}

/* ---------------- login rate limit ---------------- */
const attempts = new Map();
function limited(ip) {
  const now = Date.now(), a = (attempts.get(ip) || []).filter(t => now - t < 15 * 60e3);
  attempts.set(ip, a);
  return a.length >= 10;
}

/* ---------------- static ---------------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".webp": "image/webp", ".pdf": "application/pdf" };
async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith("/")) rel += "index.html";
  let file = path.join(SITE, path.normalize(rel).replace(/^([/\\])+/, ""));
  if (!file.startsWith(SITE)) return fail(res, 404, "not found");
  try {
    let st = await fsp.stat(file);
    if (st.isDirectory()) { res.writeHead(301, { Location: urlPath + "/" }); return res.end(); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": TYPES[ext] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": ext === ".html" || ext === ".js" ? "no-cache" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  } catch {
    // مسار بدون شرطة أخيرة لمجلد: /banks → /banks/
    try { const st = await fsp.stat(path.join(SITE, rel)); if (st.isDirectory()) { res.writeHead(301, { Location: urlPath + "/" }); return res.end(); } } catch {}
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;text-align:center;margin-top:20vh">الصفحة غير موجودة — <a href="/">الرئيسية</a></p>');
  }
}


/* ---------------- النسخ الاحتياطي ---------------- */
function riyadhStamp(d) {
  const t = new Date((d || new Date()).getTime() + 3 * 3600e3).toISOString();
  return t.slice(0, 10) + "-" + t.slice(11, 13) + t.slice(14, 16);
}
function csv(rows) {
  const cell = v => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return "﻿" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
function collection(prefix) {
  const out = [];
  for (const [k, v] of Object.entries(DB.docs)) if (k.startsWith(prefix + "/") && segs(k).length === segs(prefix).length + 1) out.push({ id: segs(k).pop(), data: v.data });
  return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
function readableExports() {
  const files = [];
  const days = collection("apps/banks/days");
  const bankRows = [["التاريخ", "البنك", "الشركة", "الرصيد"]];
  const dedRows = [["التاريخ", "البيان", "المبلغ"]];
  days.forEach(d => { (d.data.rows || []).forEach(r => bankRows.push([d.data.date, r.bank, r.company, r.amount])); (d.data.deductions || []).forEach(x => dedRows.push([d.data.date, x.label, x.amount])); });
  files.push({ name: "excel/البنوك-الأرصدة.csv", data: csv(bankRows) }, { name: "excel/البنوك-الالتزامات.csv", data: csv(dedRows) });
  const reps = collection("apps/expenses/reports");
  const exRows = [["التاريخ", "حالة الطلب", "البيان", "المبلغ", "القرار", "تم السداد", "تاريخ السداد", "ملاحظة", "المرفقات"]];
  const DEC = { approved: "معتمد", rejected: "مرفوض", pending: "قيد المراجعة" };
  const ST = { draft: "مسودة", submitted: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض" };
  reps.forEach(r => (r.data.items || []).forEach(it => exRows.push([r.data.date, ST[r.data.status] || r.data.status, it.desc, it.amount, DEC[it.decision] || it.decision, it.paid ? "نعم" : "", it.paidAt || "", it.note, (it.files || []).map(f => f.name).join(" | ")])));
  files.push({ name: "excel/سداد-المصروفات.csv", data: csv(exRows) });
  for (const [app, label] of [["waja", "وجا"], ["jasara", "جسارة"]]) {
    const st = DB.docs[`apps/${app}/state/main`];
    let s = null; try { s = st && JSON.parse(st.data.json); } catch {}
    if (!s || !Array.isArray(s.projects)) continue;
    const eRows = [["المشروع", "التاريخ", "الدافع", "المورد", "البيان", "المبلغ", "ضريبة", "ملاحظات"]];
    const pRows = [["المشروع", "العميل", "قيمة العقد", "التاريخ", "الدفعة المحصّلة", "ملاحظة"]];
    s.projects.forEach(p => {
      (p.expenses || []).forEach(e => eRows.push([p.name, e.date, e.payer, e.supplier, e.desc, e.amount, e.vat ? "نعم" : "", e.notes]));
      (p.payments || []).forEach(x => pRows.push([p.name, p.client, p.value, x.date, x.amount, x.note]));
      if (!(p.payments || []).length) pRows.push([p.name, p.client, p.value, "", "", ""]);
    });
    files.push({ name: `excel/${label}-المصروفات.csv`, data: csv(eRows) }, { name: `excel/${label}-المشاريع-والدفعات.csv`, data: csv(pRows) });
  }
  return files;
}
function buildBackup() {
  const entries = [];
  const blobs = fs.readdirSync(BLOB_DIR).filter(f => /^[a-f0-9]{16,64}(\.type)?$/.test(f));
  const manifest = { app: "banar-systems", format: 1, createdAt: new Date().toISOString(), documents: Object.keys(DB.docs).length, users: USERS.length, files: blobs.filter(f => !f.endsWith(".type")).length };
  entries.push({ name: "manifest.json", data: JSON.stringify(manifest, null, 1) });
  entries.push({ name: "اقرأني.txt", data:
    "نسخة احتياطية كاملة لأنظمة بنار\r\n" +
    "تاريخ النسخة: " + riyadhStamp() + " (بتوقيت الرياض)\r\n\r\n" +
    "للاسترجاع: لوحة المتابعة ← النسخ الاحتياطي ← استرجاع من نسخة، واختر هذا الملف كما هو (بدون فك الضغط).\r\n\r\n" +
    "المحتوى:\r\n- db.json: بيانات كل الأنظمة (البنوك، سداد المصروفات، وجا، جسارة، لوحة المتابعة)\r\n- users.json: الحسابات (كلمات المرور مشفّرة)\r\n- blobs/: المرفقات (فواتير PDF وصور)\r\n- excel/: نسخة مقروءة تفتح في Excel\r\n" });
  entries.push({ name: "db.json", data: JSON.stringify(DB) });
  entries.push({ name: "users.json", data: JSON.stringify(USERS, null, 1) });
  for (const f of blobs) entries.push({ name: "blobs/" + f, data: fs.readFileSync(path.join(BLOB_DIR, f)) });
  for (const f of readableExports()) entries.push(f);
  return createZip(entries);
}
function writeBackupFile(kind) {
  const name = `banar-backup-${riyadhStamp()}${kind ? "-" + kind : ""}.zip`;
  atomicWrite(path.join(BACKUP_DIR, name), buildBackup());
  const autos = fs.readdirSync(BACKUP_DIR).filter(f => /^banar-backup-.*-auto\.zip$/.test(f)).sort();
  while (autos.length > KEEP_AUTO_BACKUPS) fs.rmSync(path.join(BACKUP_DIR, autos.shift()), { force: true });
  log("backup written", name);
  return name;
}
function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter(f => /^banar-backup-[\w-]+\.zip$/.test(f)).map(f => {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    return { name: f, size: st.size, at: st.mtime.toISOString(), kind: f.includes("-auto") ? "auto" : f.includes("-before-restore") ? "before-restore" : "manual" };
  }).sort((a, b) => b.at.localeCompare(a.at));
}
function autoBackupTick() {
  try {
    const last = listBackups().find(b => b.kind === "auto");
    if (!last || Date.now() - new Date(last.at).getTime() > 20 * 3600e3) writeBackupFile("auto");
  } catch (e) { log("auto backup failed", e.message); }
}
function restoreBackup(buf) {
  let z;
  try { z = readZip(buf, MAX_RESTORE); } catch (e) { throw Object.assign(new Error("الملف مش ملف ZIP صالح لنسخة احتياطية"), { status: 400 }); }
  let man, db, users;
  try { man = JSON.parse(z.get("manifest.json")); db = JSON.parse(z.get("db.json")); users = JSON.parse(z.get("users.json")); }
  catch { throw Object.assign(new Error("الملف مش نسخة احتياطية من أنظمة بنار"), { status: 400 }); }
  if (!man || man.app !== "banar-systems") throw Object.assign(new Error("الملف مش نسخة احتياطية من أنظمة بنار"), { status: 400 });
  if (!db || typeof db.docs !== "object") throw Object.assign(new Error("بيانات النسخة غير مكتملة"), { status: 400 });
  if (!Array.isArray(users) || !users.some(u => u && u.role === "owner" && u.hash && u.salt)) throw Object.assign(new Error("النسخة لا تحتوي على حساب مالك"), { status: 400 });
  writeBackupFile("before-restore");
  let files = 0;
  for (const [name, data] of z) {
    const m = /^blobs\/([a-f0-9]{16,64}(?:\.type)?)$/.exec(name);
    if (m) { fs.writeFileSync(path.join(BLOB_DIR, m[1]), data); if (!m[1].endsWith(".type")) files++; }
  }
  clearTimeout(saveTimer);
  DB = db; DB.epoch = crypto.randomBytes(6).toString("hex"); atomicWrite(DB_FILE, JSON.stringify(DB));
  USERS = users; saveUsers();
  log("restored backup from", man.createdAt, "docs", Object.keys(DB.docs).length, "files", files);
  for (const c of clients) c.res.write(`data: ${JSON.stringify({ path: "*" })}\n\n`);
  return { createdAt: man.createdAt, documents: Object.keys(DB.docs).length, users: USERS.length, files };
}
setTimeout(autoBackupTick, 5000).unref();
setInterval(autoBackupTick, 3600e3).unref();

/* ---------------- router ---------------- */
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const user = readToken(req);
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

  if (p === "/healthz") return send(res, 200, { ok: true, version: 3 });

  /* صفحات قديمة محفوظة في المتصفح (نسخة Firebase): امسح الكاش وأعد التحميل */
  if (p === "/firebase-config.js") {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "Clear-Site-Data": '"cache"' });
    return res.end('try{if(!sessionStorage.getItem("bnr-v3")){sessionStorage.setItem("bnr-v3","1");location.replace(location.pathname+"?v3="+Date.now());}}catch(e){}');
  }

  /* auth */
  if (p === "/api/login" && req.method === "POST") {
    if (limited(ip)) return fail(res, 429, "محاولات كثيرة، حاول بعد ربع ساعة", "rate-limited");
    const { email, password } = await readJsonBody(req);
    const u = userByEmail(email);
    if (!u || !checkPw(u, password)) { attempts.get(ip).push(Date.now()); return fail(res, 401, "البريد أو كلمة المرور غير صحيحة", "bad-credentials"); }
    setCookie(res, req, makeToken(u), SESSION_DAYS * 86400);
    log("login", u.email);
    return send(res, 200, { user: publicUser(u) });
  }
  if (p === "/api/logout" && req.method === "POST") { setCookie(res, req, "", 0); return send(res, 200, { ok: true }); }
  if (p === "/api/me") return user ? send(res, 200, { user: publicUser(user), epoch: DB.epoch }) : fail(res, 401, "سجّل الدخول");

  if (!user && (p.startsWith("/api/") || p.startsWith("/_blob/"))) return fail(res, 401, "سجّل الدخول");

  if (p === "/api/password" && req.method === "POST") {
    const { current, next } = await readJsonBody(req);
    if (!checkPw(user, current)) return fail(res, 400, "كلمة المرور الحالية غير صحيحة", "bad-credentials");
    if (!next || String(next).length < 8) return fail(res, 400, "كلمة المرور الجديدة لازم تكون 8 أحرف على الأقل", "weak");
    Object.assign(user, hashPw(next), { mustChange: false });
    saveUsers();
    setCookie(res, req, makeToken(user), SESSION_DAYS * 86400);
    return send(res, 200, { ok: true });
  }

  /* users (owner only) */
  if (p === "/api/users") {
    if (!isOwner(user)) return fail(res, 403, "للمالك فقط");
    if (req.method === "GET") return send(res, 200, { users: USERS.map(publicUser) });
    if (req.method === "POST") {
      const { email, name, role, password } = await readJsonBody(req);
      if (!/^\S+@\S+\.\S+$/.test(email || "")) return fail(res, 400, "بريد غير صحيح");
      if (!["owner", "writer", "viewer"].includes(role)) return fail(res, 400, "صلاحية غير صحيحة");
      if (!password || String(password).length < 8) return fail(res, 400, "كلمة المرور 8 أحرف على الأقل");
      let u = userByEmail(email);
      if (u) Object.assign(u, { name: name || u.name, role }, hashPw(password), { mustChange: true });
      else { u = Object.assign({ id: "u_" + crypto.randomBytes(9).toString("base64url"), email: email.trim().toLowerCase(), name: name || email, role, createdAt: new Date().toISOString(), mustChange: true }, hashPw(password)); USERS.push(u); }
      saveUsers();
      return send(res, 200, { user: publicUser(u) });
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id");
      if (id === user.id) return fail(res, 400, "لا يمكنك حذف حسابك");
      USERS = USERS.filter(x => x.id !== id); saveUsers();
      return send(res, 200, { ok: true });
    }
  }

  /* backup (owner only) */
  if (p === "/api/backup" || p === "/api/restore" || p.startsWith("/api/backups")) {
    if (!isOwner(user)) return fail(res, 403, "للمالك فقط");
    if (p === "/api/backup" && req.method === "GET") {
      const buf = buildBackup();
      const fname = `banar-backup-${riyadhStamp()}.zip`;
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": buf.length, "Content-Disposition": `attachment; filename="${fname}"`, "Cache-Control": "no-store" });
      log("backup downloaded by", user.email, buf.length, "bytes");
      return res.end(buf);
    }
    if (p === "/api/backups" && req.method === "GET") return send(res, 200, { backups: listBackups(), dir: BACKUP_DIR, keep: KEEP_AUTO_BACKUPS });
    if (p === "/api/backups" && req.method === "POST") { const name = writeBackupFile(""); return send(res, 200, { name }); }
    const bm2 = /^\/api\/backups\/(banar-backup-[\w-]+\.zip)$/.exec(p);
    if (bm2 && req.method === "GET") {
      const f = path.join(BACKUP_DIR, bm2[1]);
      try { const st = await fsp.stat(f); res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": st.size, "Content-Disposition": `attachment; filename="${bm2[1]}"`, "Cache-Control": "no-store" }); return fs.createReadStream(f).pipe(res); }
      catch { return fail(res, 404, "النسخة غير موجودة", "not-found"); }
    }
    if (p === "/api/restore" && req.method === "POST") {
      const buf = await readBody(req, MAX_RESTORE);
      return send(res, 200, { ok: true, restored: restoreBackup(buf) });
    }
    return fail(res, 405, "method");
  }

  if (p === "/api/profiles") {
    const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
    const out = {};
    ids.forEach(id => { const u = userById(id); if (u) out[id] = { name: u.name }; });
    return send(res, 200, out);
  }

  /* documents */
  if (p === "/api/doc") {
    const dp = url.searchParams.get("p") || "";
    if (!validPath(dp, true)) return fail(res, 400, "bad path");
    if (req.method === "GET") {
      if (!canRead(user, dp)) return fail(res, 403, "غير مسموح");
      const d = DB.docs[dp];
      return send(res, 200, d ? { id: segs(dp).pop(), data: d.data, updatedAt: d.updatedAt } : { id: segs(dp).pop(), data: null });
    }
    if (!canWrite(user, dp)) return fail(res, 403, "غير مسموح");
    if (req.method === "DELETE") { delete DB.docs[dp]; persist(); broadcast(dp); return send(res, 200, { ok: true }); }
    const body = await readJsonBody(req);
    const data = body && body.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) return fail(res, 400, "bad data");
    const cur = DB.docs[dp];
    if (req.method === "PATCH") {
      if (!cur) return fail(res, 404, "المستند غير موجود", "not-found");
      cur.data = Object.assign({}, cur.data, data); cur.updatedAt = new Date().toISOString();
    } else if (req.method === "PUT") {
      DB.docs[dp] = { data: body.merge && cur ? Object.assign({}, cur.data, data) : data, updatedAt: new Date().toISOString() };
    } else return fail(res, 405, "method");
    persist(); broadcast(dp);
    return send(res, 200, { ok: true });
  }
  if (p === "/api/list") {
    const cp = url.searchParams.get("c") || "";
    if (!validPath(cp, false)) return fail(res, 400, "bad path");
    const pre = cp + "/", n = segs(cp).length + 1, docs = [];
    for (const [k, v] of Object.entries(DB.docs)) {
      if (k.startsWith(pre) && segs(k).length === n && canRead(user, k)) docs.push({ id: segs(k).pop(), data: v.data, updatedAt: v.updatedAt });
    }
    return send(res, 200, { docs });
  }
  if (p === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write("retry: 3000\n\n");
    const c = { res, user }; clients.add(c);
    req.on("close", () => clients.delete(c));
    return;
  }

  /* blobs */
  if (p === "/api/blobs" && req.method === "POST") {
    if (!isWriter(user)) return fail(res, 403, "غير مسموح");
    const buf = await readBody(req, MAX_BLOB);
    const id = crypto.randomBytes(16).toString("hex");
    const type = String(req.headers["content-type"] || "application/octet-stream").slice(0, 100);
    await fsp.writeFile(path.join(BLOB_DIR, id), buf);
    await fsp.writeFile(path.join(BLOB_DIR, id + ".type"), type);
    return send(res, 200, { id, contentType: type, sizeBytes: buf.length });
  }
  const bm = /^\/(?:_blob|api\/blobs)\/([a-f0-9]{16,64})$/.exec(p);
  if (bm) {
    const f = path.join(BLOB_DIR, bm[1]);
    if (req.method === "DELETE") {
      if (!isWriter(user)) return fail(res, 403, "غير مسموح");
      await fsp.rm(f, { force: true }); await fsp.rm(f + ".type", { force: true });
      return send(res, 200, { ok: true });
    }
    try {
      const st = await fsp.stat(f);
      const type = (await fsp.readFile(f + ".type", "utf8").catch(() => "")) || "application/octet-stream";
      res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" });
      return fs.createReadStream(f).pipe(res);
    } catch { return fail(res, 404, "الملف غير موجود", "not-found"); }
  }

  if (p.startsWith("/api/")) return fail(res, 404, "not found");
  if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "method");
  return serveStatic(req, res, p);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => { log("error", req.method, req.url, e.message); if (!res.headersSent) fail(res, e.status || 500, e.status ? e.message : "خطأ في الخادم"); else res.end(); });
});
server.listen(PORT, () => {
  log(`Banar systems on :${PORT}  data=${DATA_DIR}`);
  if (!process.env.DATA_DIR || process.env.SHOW_URLS) {
    const nets = Object.values(require("os").networkInterfaces()).flat().filter(n => n && n.family === "IPv4" && !n.internal);
    console.log(`\n  افتح النظام من الجهاز ده:      http://localhost:${PORT}`);
    nets.forEach(n => console.log(`  ومن أي جهاز على نفس الشبكة:  http://${n.address}:${PORT}`));
    console.log("");
  }
});
function shutdown() { clearTimeout(saveTimer); try { atomicWrite(DB_FILE, JSON.stringify(DB)); } catch {} process.exit(0); }
process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
