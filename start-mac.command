#!/bin/bash
# تشغيل أنظمة بنار على ماك (دبل كليك)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo ""; echo "  Node.js غير مثبت. ثبّت نسخة LTS من الصفحة اللي هتفتح، وبعدين شغّل الملف ده تاني."; echo ""
  open "https://nodejs.org/en/download" 2>/dev/null || xdg-open "https://nodejs.org/en/download" 2>/dev/null
  read -r -p "اضغط Enter للخروج"; exit 1
fi
export PORT="${PORT:-8080}"
# البيانات في مكان ثابت، مهما كان الفولدر اللي بتشغّل منه
export DATA_DIR="${DATA_DIR:-$HOME/banar-data}"
export LEGACY_DATA_DIR="$(pwd)/banar-data"
# لو نسخة قديمة من النظام شغالة على نفس البورت، اقفلها
OLD=$(lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null)
if [ -n "$OLD" ]; then echo "  فيه نسخة قديمة شغالة على البورت $PORT — بيتم إيقافها..."; kill $OLD 2>/dev/null; sleep 2; fi
echo ""; echo "  أنظمة بنار شغالة على: http://localhost:$PORT"
echo "  سيب النافذة دي مفتوحة طول ما بتستخدم النظام. اقفلها علشان توقفه."
echo "  البيانات والنسخ الاحتياطية في: $DATA_DIR"; echo ""
( sleep 2; open "http://localhost:$PORT" 2>/dev/null || xdg-open "http://localhost:$PORT" 2>/dev/null ) &
exec node server/server.js
