/* يبني ملف نسخة احتياطية «بيانات فقط» من مجلد data/ — يترجع على نسخة الإنترنت من زر «استرجاع من نسخة» ويسيب الحسابات كما هي */
"use strict";
const fs = require("fs"), path = require("path");
const { createZip } = require("../server/zip");
const { readableExports } = require("../server/exports");
const [, , dataDir, out] = process.argv;
if (!dataDir || !out) { console.error("usage: node tools/make-data-backup.js <data-dir> <out.zip>"); process.exit(1); }

const docs = {};
const dbDir = path.join(dataDir, "db");
for (const f of fs.readdirSync(dbDir).filter(f => /^[a-z0-9-]+__[A-Za-z0-9_-]+\.jsonl$/.test(f))) {
  const [app, coll] = f.replace(/\.jsonl$/, "").split("__");
  for (const line of fs.readFileSync(path.join(dbDir, f), "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    docs[`apps/${app}/${coll}/${r.id}`] = { data: r.data, updatedAt: r.updatedAt || new Date().toISOString() };
  }
}
const stDir = path.join(dataDir, "state");
if (fs.existsSync(stDir)) for (const f of fs.readdirSync(stDir).filter(f => f.endsWith(".json")))
  docs[`apps/${f.replace(/\.json$/, "")}/state/main`] = { data: JSON.parse(fs.readFileSync(path.join(stDir, f), "utf8")), updatedAt: new Date().toISOString() };

const entries = [];
const blDir = path.join(dataDir, "blobs");
const blobs = fs.existsSync(blDir) ? fs.readdirSync(blDir).filter(f => /^[a-f0-9]{16,64}(\.type)?$/.test(f)) : [];
const stamp = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
entries.push({ name: "manifest.json", data: JSON.stringify({ app: "banar-systems", format: 1, kind: "data", source: "claude", createdAt: new Date().toISOString(), documents: Object.keys(docs).length, files: blobs.filter(f => !f.endsWith(".type")).length }, null, 1) });
entries.push({ name: "اقرأني.txt", data:
  "نسخة بيانات من روابط Claude — أنظمة بنار\r\nتاريخ النسخة: " + stamp + " (بتوقيت الرياض)\r\n\r\n" +
  "للاسترجاع على نسخة الإنترنت: لوحة المتابعة ← النسخ الاحتياطي ← استرجاع من نسخة، واختر الملف ده زي ما هو.\r\n" +
  "الملف ده فيه بيانات الأنظمة بس؛ الحسابات وكلمات المرور اللي على نسخة الإنترنت مش بتتغيّر.\r\n\r\n" +
  "مجلد excel/ فيه نسخة مقروءة من البيانات بتفتح في Excel.\r\n" });
entries.push({ name: "db.json", data: JSON.stringify({ docs }) });
for (const f of blobs) entries.push({ name: "blobs/" + f, data: fs.readFileSync(path.join(blDir, f)) });
for (const f of readableExports(docs)) entries.push(f);
fs.writeFileSync(out, createZip(entries));
const apps = {};
Object.keys(docs).forEach(k => { const a = k.split("/")[1]; apps[a] = (apps[a] || 0) + 1; });
console.log("backup", out, Object.keys(docs).length, "docs", JSON.stringify(apps), blobs.filter(f => !f.endsWith(".type")).length, "files");
