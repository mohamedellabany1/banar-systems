# أنظمة بنار — الكود الكامل مع البيانات الحالية

دي نسخة كاملة من لوحة المتابعة اليومية والأنظمة الأربعة اللي جواها، بالشكل والهوية والشعارات والبيانات المسجّلة لحد يوم 26/11/2026.

## محتوى الملف

```
banar-systems/
├── original/        الكود الأصلي زي ما هو شغال على Claude (بدون أي تعديل)
│   ├── portal/      لوحة المتابعة اليومية
│   ├── banks/       موقف البنوك
│   ├── waja/        مشاريع وجا
│   ├── jasara/      مشاريع جسارة
│   └── expenses/    سداد المصروفات اليومية
│
├── site/            نسخة جاهزة للرفع على موقع خارجي (Firebase)
│   ├── index.html            لوحة المتابعة (الصفحة الرئيسية للموقع)
│   ├── banks/ waja/ jasara/ expenses/
│   ├── claude-shim.js        الجسر اللي بيشغّل الأنظمة على Firebase بدل Claude
│   ├── firebase-config.js    ← هنا تحط مفاتيح مشروعك والإيميلات
│   └── import.html           صفحة استيراد البيانات (تُحذف بعد الاستخدام)
│
├── data/            البيانات الحالية (JSON) — خارج مجلد site فمش بتترفع على الاستضافة
│   ├── banks-days.json           أرصدة البنوك (22–25 نوفمبر)
│   ├── expenses-reports.json     طلبات السداد (22، 23، 25، 26 نوفمبر)
│   ├── expenses-versions.json    سجل النسخ (إرسال/اعتماد)
│   ├── expenses-settings.json    إعدادات نظام السداد
│   ├── portal-systems.json       قائمة الأنظمة في اللوحة
│   ├── waja-state.json           كل مشاريع وجا ومصروفاتها
│   └── jasara-state.json         كل مشاريع جسارة ومصروفاتها
│
├── firestore.rules  صلاحيات قاعدة البيانات
├── storage.rules    صلاحيات المرفقات (PDF والصور)
├── firebase.json    إعداد الاستضافة
└── cors.json        (احتياطي) لو عارض الـ PDF ما فتح المرفقات
```

## ليه فيه نسختين؟

الأنظمة على Claude بتحفظ بياناتها في قاعدة بيانات Claude نفسه (`claude.use("db")`)، ودي مش موجودة بره Claude.
عشان كده النسخة اللي في `site/` فيها ملف `claude-shim.js` بيوفّر **نفس الواجهة بالظبط** لكن فوق Firebase من Google
(تسجيل دخول + قاعدة بيانات + تخزين ملفات). كود الأنظمة نفسه ما اتغيّرش تقريباً، التعديلات الوحيدة:

- إضافة سطور تحميل Firebase والجسر في `<head>` كل صفحة.
- روابط المرفقات `/_blob/...` بقت `__blob(...)` عشان تقرأ من Firebase Storage.
- روابط اللوحة بقت داخلية: `/banks/` و `/waja/` و `/jasara/` و `/expenses/`.
- زر «نسخ الرابط» في البنوك بياخد رابط موقعك.
- بيانات وجا وجسارة اتشالت من داخل ملف الـ HTML (كانت مكتوبة جواه) واتنقلت لقاعدة البيانات، عشان ما تبقاش مكشوفة لأي حد يفتح الملف.

## خطوات التشغيل

1. **أنشئ مشروع Firebase** من https://console.firebase.google.com
   - Authentication ← فعّل **Email/Password** و **Google**.
   - Firestore Database ← Create database (اختار منطقة قريبة، مثلاً `me-central2` الدمام).
   - Storage ← Get started.
   - Project settings ← Your apps ← أضف Web app وانسخ الإعدادات.

2. **عدّل `site/firebase-config.js`**: الصق إعدادات Firebase، واكتب الإيميلات:
   - `owners`: إنت (بتسجّل الأرصدة، وتجهّز طلبات السداد، وتضيف أنظمة للوحة).
   - `writers`: المدير (بيعتمد طلبات السداد ويقدر يعدّل المشاريع).
   - `viewers`: عرض فقط.

3. **اكتب نفس الإيميلات في `firestore.rules`** (السطور اللي فيها `owner@banar.sa` و `manager@banar.sa`).

4. **ارفع الموقع**:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use --add          # اختار مشروعك
   firebase deploy
   ```

5. **أنشئ الحسابات** من Authentication ← Users ← Add user (أو خليهم يدخلوا بحساب Google).

6. **انقل البيانات الحالية**: افتح `https://موقعك/import.html`، سجّل دخول بحساب المالك، اختار كل ملفات مجلد `data`، واضغط «استيراد».
   بعدها **احذف `site/import.html`** واعمل `firebase deploy` تاني.

> تقدر ترفع مجلد `site/` على أي استضافة تانية (Netlify، Vercel، سيرفر الشركة…) لأنه ملفات ثابتة؛ المهم يكون مشروع Firebase شغال كخلفية، وتضيف دومين الموقع في Authentication ← Settings ← Authorized domains.

## ملاحظات مهمة

- **مرفقات سداد المصروفات (ملفات PDF)**: الطلبات نفسها اتنقلت كاملة، لكن ملفات الـ PDF المرفقة (حوالي 18 ملف) محفوظة في تخزين Claude،
  وما قدرتش أنزّلها. هتلاقي أسماءها ظاهرة في الطلبات القديمة، لكنها مش هتفتح في الموقع الجديد.
  لو محتاجها، نزّلها من النظام الأصلي على Claude وارفعها تاني على الطلب.
- **أسماء الأشخاص في السجل القديم**: سجل الإرسال والاعتماد القديم فيه معرّفات حسابات Claude، فمش هتظهر جنبه أسماء. أي عملية جديدة هتظهر باسم صاحبها.
- **«تمت المراجعة» في اللوحة** بتبدأ من الصفر في الموقع الجديد.
- **مجلد `data/` فيه أرقام مالية**؛ ما ترفعوش على الاستضافة ولا تبعته لحد.
- **المرفقات في Storage** متاحة لأي حد معاه رابط الملف بالظبط (أسماء الملفات عشوائية 32 حرف وما ينفعش تتخمّن)، عشان تقدر تظهر في الصفحة. لو عايزها مقفولة تماماً لازم سيرفر وسيط.
- لو عارض الـ PDF ما فتح المرفقات الجديدة، شغّل مرة واحدة: `gsutil cors set cors.json gs://your-project.appspot.com`

## النشر التلقائي من GitHub

مع كل `push` على `main` بيتنشر الموقع على Firebase Hosting تلقائياً (`.github/workflows/deploy.yml`).
أضف في Settings ← Secrets and variables ← Actions:

- `FIREBASE_PROJECT_ID`: معرّف مشروع Firebase.
- `FIREBASE_SERVICE_ACCOUNT`: محتوى ملف JSON لحساب خدمة (Firebase Console ← Project settings ← Service accounts ← Generate new private key).

الأمر ده بينشر الاستضافة بس. صلاحيات Firestore و Storage انشرها مرة من جهازك: `firebase deploy --only firestore:rules,storage`.

> مجلد `data/` فيه البيانات المالية الحالية (أرصدة وطلبات سداد ومشاريع). خلي الريبو **Private** دايماً.
