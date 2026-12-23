#!/bin/sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "ไม่พบ Node.js กรุณาติดตั้งจาก https://nodejs.org"; exit 1; }
exec node start.js
