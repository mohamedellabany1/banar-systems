#!/usr/bin/env python3
"""
نقل أنظمة بنار من روابط Claude إلى نسخة الإنترنت.

المدخلات (مجلد staging):
  pages/<id>/index.html     كود كل نظام كما هو على Claude (اختياري: لو موجود يتحدّث الكود)
  db/<app>__<coll>.jsonl    بيانات كل نظام: سطر لكل مستند {"id":..., "data":...}
  blobs/<id> [+ <id>.type]  المرفقات

المخرجات:
  original/<id>/index.html  نسخة طبق الأصل
  site/<id>/index.html      نفس الكود + سطر claude-shim.js
  data/                     بيانات أول تشغيل (db/, state/, blobs/)
  dist/banar-claude-backup-<date>.zip   ملف «بيانات فقط» يترجع من زر «استرجاع من نسخة»

الاستخدام:  python3 tools/sync_from_claude.py <staging-dir> [--no-code] [--no-zip]
"""
import json, os, re, shutil, subprocess, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SYSTEMS = json.load(open(os.path.join(ROOT, "tools", "systems.json"), encoding="utf-8"))
BY_CLAUDE = {s["claude"]: s for s in SYSTEMS}
DB_RE = re.compile(r'(<script id="db" type="application/json">)([\s\S]*?)(</script>)')


def site_path(s):
    return "/" if s.get("site") == "" else "/" + s.get("site", s["id"]) + "/"


def port_page(sysdef, html):
    """يحوّل صفحة Claude لصفحة تشتغل على خادم بنار بدون تغيير منطقها."""
    sid = sysdef["id"]
    attrs = f' data-page="{sid}"' + (f' data-state-key="{sysdef["stateKey"]}"' if sysdef.get("stateKey") else "")
    tag = f'<script src="/claude-shim.js?v=3"{attrs}></script>\n'
    html = re.sub(r'<script src="/claude-shim\.js[^"]*"[^>]*></script>\n?', "", html)
    i = html.find("</title>")
    if i < 0:
        raise SystemExit(f"{sid}: مفيش <title> في الصفحة")
    html = html[: i + 8] + "\n" + tag + html[i + 8:]
    # «نسخ الرابط» يشاور على الموقع نفسه بدل رابط Claude
    html = re.sub(r"`https://claude\.ai/artifact/" + re.escape(sysdef["claude"]) + r"\$\{", "`${location.origin}${location.pathname}${", html)
    # وجا وجسارة: البيانات بتتحمّل من الخادم، مش من داخل الملف
    if sysdef.get("stateKey"):
        html = DB_RE.sub(lambda m: m.group(1) + '{"v":1,"projects":[]}' + m.group(3), html, count=1)
    return html


def extract_state(html):
    m = DB_RE.search(html)
    if not m:
        return None
    st = json.loads(m.group(2))
    return {"json": json.dumps(st, ensure_ascii=False), "savedAt": st.get("savedAt") or 0}


def map_url(u):
    m = re.match(r"https://claude\.ai/artifact/([A-Za-z0-9]+)(#[\w-]*)?$", u or "")
    if m and m.group(1) in BY_CLAUDE:
        return site_path(BY_CLAUDE[m.group(1)]) + (m.group(2) or "")
    return u


def main():
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    st = os.path.abspath(sys.argv[1])
    do_code = "--no-code" not in sys.argv
    do_zip = "--no-zip" not in sys.argv
    data = os.path.join(ROOT, "data")

    # 1) الكود
    states = {}
    for s in SYSTEMS:
        src = os.path.join(st, "pages", s["id"], "index.html")
        if not os.path.exists(src):
            continue
        html = open(src, encoding="utf-8").read()
        if s.get("stateKey"):
            states[s["id"]] = extract_state(html)
        if do_code and s["id"] != "portal":
            for base, content in (("original", html), ("site", port_page(s, html))):
                d = os.path.join(ROOT, base, s.get("site", s["id"]) or "")
                os.makedirs(d, exist_ok=True)
                open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(content)
            print("code  ", s["id"])

    # 2) البيانات
    srcdb = os.path.join(st, "db")
    if os.path.isdir(srcdb):
        shutil.rmtree(os.path.join(data, "db"), ignore_errors=True)
        os.makedirs(os.path.join(data, "db"))
        for f in sorted(os.listdir(srcdb)):
            if not re.match(r"^[a-z0-9-]+__[A-Za-z0-9_-]+\.jsonl$", f):
                continue
            rows = [json.loads(l) for l in open(os.path.join(srcdb, f), encoding="utf-8") if l.strip()]
            if f == "portal__systems.jsonl":
                for r in rows:
                    r["data"]["url"] = map_url(r["data"].get("url"))
            with open(os.path.join(data, "db", f), "w", encoding="utf-8") as out:
                for r in rows:
                    out.write(json.dumps({"id": r["id"], "data": r["data"], **({"updatedAt": r["updatedAt"]} if r.get("updatedAt") else {})}, ensure_ascii=False) + "\n")
            print("data  ", f, len(rows))
    if states:
        os.makedirs(os.path.join(data, "state"), exist_ok=True)
        for sid, v in states.items():
            if v:
                json.dump(v, open(os.path.join(data, "state", sid + ".json"), "w", encoding="utf-8"), ensure_ascii=False)
                print("state ", sid, len(json.loads(v["json"]).get("projects", [])), "projects")
    srcbl = os.path.join(st, "blobs")
    if os.path.isdir(srcbl):
        os.makedirs(os.path.join(data, "blobs"), exist_ok=True)
        for f in os.listdir(srcbl):
            if re.match(r"^[a-f0-9]{16,64}(\.type)?$", f):
                shutil.copyfile(os.path.join(srcbl, f), os.path.join(data, "blobs", f))
        print("blobs ", len([f for f in os.listdir(srcbl) if not f.endswith(".type")]))

    # 3) ملف النسخة الاحتياطية
    if do_zip:
        os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
        now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)
        out = os.path.join(ROOT, "dist", f"banar-claude-backup-{now:%Y-%m-%d-%H%M}.zip")
        subprocess.check_call(["node", os.path.join(ROOT, "tools", "make-data-backup.js"), data, out])


if __name__ == "__main__":
    main()
