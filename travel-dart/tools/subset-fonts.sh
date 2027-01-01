#!/usr/bin/env bash
# 사이트에 실제로 나오는 글자만 남겨 글꼴을 가볍게 만든다.
# 필요: python3 -m pip install fonttools brotli
# 사용: tools/subset-fonts.sh <Jua-Regular.ttf> <Pretendard-Regular.woff2> <Pretendard-Bold.woff2>
set -euo pipefail
cd "$(dirname "$0")/.."
CHARS=$(mktemp)
node -e '
const fs = require("fs");
let t = "";
for (const f of ["index.html", "js/app.js", "js/geo.js", "js/mapview.js", "assets/data/places.js", "manifest.webmanifest", "privacy.html"]) if (fs.existsSync(f)) t += fs.readFileSync(f, "utf8");
const src = fs.readFileSync("assets/data/mapdata.js", "utf8");
const D = JSON.parse(src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1));
for (const s of D.sido) t += s.n + s.short;
for (const s of D.sgg) t += s.n;
for (const d of D.dong) t += d.n + (d.u || "");
// 숫자·기호·영문 기본
t += " 0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,:;!?~()[]{}<>+-=*/%&@#·…↗→←↑↓'\''\"“”‘’–—_|^\\";
const set = [...new Set([...t])].filter(c => c.codePointAt(0) >= 32);
fs.writeFileSync(process.argv[1], set.join(""));
console.error("glyphs:", set.length, "hangul:", set.filter(c => /[가-힣]/.test(c)).length);
' "$CHARS"
pyftsubset "$1" --text-file="$CHARS" --flavor=woff2 --layout-features='*' --output-file=assets/fonts/jua-subset.woff2
pyftsubset "$2" --text-file="$CHARS" --flavor=woff2 --layout-features='kern,liga,calt,ccmp,locl,mark,mkmk' --output-file=assets/fonts/pretendard-400-subset.woff2
pyftsubset "$3" --text-file="$CHARS" --flavor=woff2 --layout-features='kern,liga,calt,ccmp,locl,mark,mkmk' --output-file=assets/fonts/pretendard-700-subset.woff2
rm -f "$CHARS"
ls -la assets/fonts
