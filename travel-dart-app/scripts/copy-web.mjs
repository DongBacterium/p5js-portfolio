// ../travel-dart 의 웹 파일을 www/ 로 복사한다 (도구 폴더는 빼고)
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', '..', 'travel-dart');
const out = join(here, '..', 'www');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['index.html', 'privacy.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'assets', 'icons']) {
  cpSync(join(src, f), join(out, f), { recursive: true });
}
console.log('웹 파일을 www/ 로 복사했어요:', out);
