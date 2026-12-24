// 게시용 폴더(dist-artifact/)를 만든다. 사용: node tools/stage-artifact.mjs
// 소스는 그대로 복사하고(번들·압축 없음), three.js 본체만 CDN 을 가리키는 한 줄짜리 모듈로 바꾼다.
// CDN 파일은 vendor/three.module.min.js 와 바이트 단위로 같다 (r170, SHA-256 08fd7545…13c39e7).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-artifact');
const THREE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.170.0/three.module.min.js';

fs.rmSync(out, { recursive: true, force: true });
const files = ['index.html', 'vendor/THREE-LICENSE.txt',
  ...fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js')).map(f => 'src/' + f),
  ...fs.readdirSync(path.join(root, 'vendor/csm')).map(f => 'vendor/csm/' + f)];
for (const f of files) {
  fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
  fs.copyFileSync(path.join(root, f), path.join(out, f));
}
fs.writeFileSync(path.join(out, 'vendor/three.module.min.js'),
  `// three.js r170 (MIT). 게시본은 CDN 에서 불러온다.\nexport * from '${THREE_CDN}';\n`);
files.push('vendor/three.module.min.js');
console.log(JSON.stringify(files.sort()));
