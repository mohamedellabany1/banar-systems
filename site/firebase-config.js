/* اعدادات Firebase — انسخها من Firebase Console > Project settings > Your apps > Web app */
window.BANAR_CONFIG = {
  firebase: {
    apiKey: "PUT-YOUR-API-KEY",
    authDomain: "your-project.firebaseapp.com",
    projectId: "your-project",
    storageBucket: "your-project.appspot.com",
    messagingSenderId: "000000000000",
    appId: "1:000000000000:web:xxxxxxxxxxxx"
  },
  /* المالك: يعدّل كل شيء (يسجّل الأرصدة، يجهّز طلبات السداد، يضيف أنظمة للوحة) */
  owners:  ["owner@banar.sa"],
  /* المدير / المعتمد: يراجع ويعتمد طلبات السداد ويعدّل المشاريع */
  writers: ["manager@banar.sa"],
  /* عرض فقط */
  viewers: []
  /* نفس الإيميلات لازم تتكتب في firestore.rules */
};
