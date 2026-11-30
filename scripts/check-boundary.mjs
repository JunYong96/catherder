// 계층 경계 검사 (01-requirements 1.3, 03-architecture 3장)
// - core, shared는 electron을 import하지 않는다(타입 포함). 나중에 데몬으로 옮길 수 있어야 한다.
// - core는 main·preload·renderer를 import하지 않는다.
// - shared는 다른 계층을 import하지 않는다.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', 'src');
const rules = [
  { dir: 'core', banned: [/^electron$/, /\/(main|preload|renderer)\//] },
  { dir: 'shared', banned: [/^electron$/, /\/(core|main|preload|renderer)\//, /^node:/] },
];
const importRe = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) yield p;
  }
}

const errors = [];
for (const { dir, banned } of rules) {
  for (const file of walk(path.join(root, dir))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(importRe)) {
      const spec = m[1] ?? m[2] ?? m[3];
      const resolved = spec.startsWith('.') ? '/' + path.relative(root, path.resolve(path.dirname(file), spec)).replace(/\\/g, '/') + '/' : spec;
      if (banned.some((re) => re.test(spec) || re.test(resolved))) errors.push(`${path.relative(root, file)}: '${spec}'`);
    }
  }
}

if (errors.length) {
  console.error('계층 경계 위반:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log('계층 경계 검사 통과');
