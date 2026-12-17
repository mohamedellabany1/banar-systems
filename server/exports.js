/* ملفات Excel (CSV) المقروءة داخل النسخة الاحتياطية — تعمل على خريطة المستندات { "apps/x/y/id": { data } } */
"use strict";

const segs = p => String(p || "").split("/").filter(Boolean);
function csv(rows) {
  const cell = v => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return "﻿" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
function collection(docs, prefix) {
  const out = [], n = segs(prefix).length + 1;
  for (const [k, v] of Object.entries(docs)) if (k.startsWith(prefix + "/") && segs(k).length === n && v && v.data) out.push({ id: segs(k).pop(), data: v.data });
  return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
const doc = (docs, p) => (docs[p] && docs[p].data) || null;

function readableExports(docs) {
  const files = [];
  const add = (name, rows) => { if (rows.length > 1) files.push({ name: "excel/" + name + ".csv", data: csv(rows) }); };

  /* البنوك */
  const bank = [["التاريخ", "البنك", "الشركة", "الرصيد"]], ded = [["التاريخ", "البيان", "المبلغ"]];
  collection(docs, "apps/banks/days").forEach(d => {
    (d.data.rows || []).forEach(r => bank.push([d.data.date, r.bank, r.company, r.amount]));
    (d.data.deductions || []).forEach(x => ded.push([d.data.date, x.label, x.amount]));
  });
  add("البنوك-الأرصدة", bank); add("البنوك-الالتزامات", ded);

  /* سداد المصروفات */
  const ST = { draft: "مسودة", submitted: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", partial: "معتمد جزئياً" };
  const DEC = { approved: "معتمد", rejected: "مرفوض", pending: "قيد المراجعة" };
  const ex = [["التاريخ", "حالة الطلب", "البيان", "المشروع", "المبلغ", "القرار", "تم السداد", "تاريخ السداد", "ملاحظة", "المرفقات"]];
  collection(docs, "apps/expenses/reports").forEach(r => (r.data.items || []).forEach(it => ex.push([
    r.data.date, ST[r.data.status] || r.data.status,
    it.kind === "transfer" ? `تحويل من ${it.from || ""} إلى ${it.to || ""}` : it.desc, it.project || "",
    it.amount, DEC[it.decision] || it.decision, it.paid ? "نعم" : "", it.paidAt || "", it.note, (it.files || []).map(f => f.name).join(" | ")])));
  add("سداد-المصروفات", ex);

  /* وجا وجسارة و Dit */
  for (const [app, label] of [["waja", "وجا"], ["jasara", "جسارة"], ["dit", "Dit"]]) {
    const st = doc(docs, `apps/${app}/state/main`);
    let s = null; try { s = st && JSON.parse(st.json); } catch {}
    if (!s || !Array.isArray(s.projects)) continue;
    const e = [["المشروع", "التاريخ", "الدافع", "المورد", "البيان", "المبلغ", "ضريبة", "ملاحظات"]];
    const p = [["المشروع", "العميل", "قيمة العقد", "التاريخ", "الدفعة المحصّلة", "ملاحظة"]];
    s.projects.forEach(pr => {
      (pr.expenses || []).forEach(x => e.push([pr.name, x.date, x.payer, x.supplier, x.desc, x.amount, x.vat ? "نعم" : "", x.notes]));
      (pr.payments || []).forEach(x => p.push([pr.name, pr.client, pr.value, x.date, x.amount, x.note]));
      if (!(pr.payments || []).length) p.push([pr.name, pr.client, pr.value, "", "", ""]);
    });
    add(`${label}-المصروفات`, e); add(`${label}-المشاريع-والدفعات`, p);
  }

  /* عقود الضيافة */
  const hc = [["الشركة", "الحالة", "الشهر", "المبلغ", "رقم الفاتورة", "رقم السند", "إرسال الفاتورة", "استلام", "الدفع", "الفاتورة الضريبية", "ملاحظة"]];
  collection(docs, "apps/hospitality/companies").sort((a, b) => (a.data.order || 0) - (b.data.order || 0)).forEach(c =>
    (c.data.cycles || []).forEach(y => hc.push([c.data.name, c.data.status === "stopped" ? "متوقف" : "ساري", y.m, y.amt, y.inv, y.pyt, y.s1, y.s2, y.s3, y.s4, y.note])));
  add("الضيافة-الدورات-الشهرية", hc);

  /* دفعات المقاول */
  const projs = collection(docs, "apps/contractor/projects");
  const pname = {}, iname = {};
  projs.forEach(p => { pname[p.id] = p.data.name; (p.data.items || []).forEach(i => iname[p.id + "/" + i.id] = i.desc); });
  const cp = [["المشروع", "البند", "النوع", "النسبة", "المبلغ"]];
  const KIND = { c: "دفعة عقد", g: "ضمان", x: "أعمال إضافية" };
  projs.forEach(p => (p.data.items || []).forEach(i => cp.push([p.data.name, i.desc, KIND[i.kind] || i.kind, i.pct == null ? "" : i.pct, i.amount])));
  add("المقاول-بنود-المشاريع", cp);
  const ct = [["التاريخ", "إجمالي التحويل", "المشروع", "البند", "المبلغ", "ملاحظة"]];
  collection(docs, "apps/contractor/transfers").forEach(t => (t.data.lines || []).forEach(l => ct.push([t.data.date || "رصيد سابق", t.data.amount, pname[l.pid] || l.pid, iname[l.pid + "/" + l.iid] || l.iid, l.amount, t.data.note])));
  add("المقاول-التحويلات", ct);

  /* أرامكو */
  const ap = [["أمر الشراء", "التاريخ", "القيمة", "ملاحظة"]];
  collection(docs, "apps/aramco/pos").forEach(x => ap.push([x.data.no || x.id, x.data.date, x.data.value, x.data.note]));
  add("أرامكو-أوامر-الشراء", ap);
  const au = [["التاريخ", "الصنف", "أمر الشراء", "الكمية", "التكلفة", "الحالة"]];
  collection(docs, "apps/aramco/purchases").forEach(x => au.push([x.data.date, x.data.item, x.data.po, x.data.qty, x.data.cost, x.data.status]));
  add("أرامكو-المشتريات", au);
  const ae = [["التاريخ", "التصنيف", "البيان", "المبلغ"]];
  collection(docs, "apps/aramco/expenses").forEach(x => ae.push([x.data.date, x.data.category, x.data.desc, x.data.amount]));
  add("أرامكو-المصروفات", ae);
  const ay = [["التاريخ", "أمر الشراء", "المبلغ", "ملاحظة"]];
  collection(docs, "apps/aramco/payments").forEach(x => ay.push([x.data.date, x.data.po, x.data.amount, x.data.note]));
  add("أرامكو-المحصّل", ay);

  return files;
}

module.exports = { readableExports, csv };
