#!/usr/bin/env node
/**
 * 플레이 Console 에 붙여넣는 문구들의 **글자수 제한**을 한꺼번에 검사한다.
 *
 *   node scripts/check-store-text.mjs
 *
 * **왜 필요한가**: 제한은 칸마다 다르고(30 / 80 / 500 / 4000), 넘으면 Console 이
 * 저장을 거부한다. 그런데 붙여넣기 전에는 알 수 없어서, 문구를 다 쓰고 옮겨 적는
 * 단계에서야 "500자 이하여야 합니다" 를 만난다. 실제로 앱 액세스 권한 문구를
 * 2,358자로 써 놓고 그 단계에서 되돌린 적이 있다.
 *
 * 검사 대상은 문서 안의 표시로 정한다 — 코드 블록 **바로 위**에 이렇게 적는다.
 *
 *   <!-- store-text: 이름 limit=500 -->
 *   ```
 *   ...본문...
 *   ```
 *
 * 그러면 문구를 옮겨도, 새 칸이 생겨도 이 스크립트를 고칠 필요가 없다.
 *
 * **줄바꿈을 CRLF 로도 세 본다.** 붙여넣는 쪽이 어떻게 세는지 보장할 수 없으므로
 * 둘 중 큰 값으로 판정한다 — 한도에 3자 남은 문구는 통과시키지 않는 편이 안전하다.
 * 글자수는 UTF-16 단위(`length`)가 아니라 **코드포인트**로 센다 (이모지 때문).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEARCH = ['deploy/play', 'docs'];

/** `<!-- store-text: 이름 limit=N -->` 다음에 오는 코드 블록 */
const MARKER = /<!--\s*store-text:\s*(.+?)\s+limit=(\d+)\s*-->\s*\r?\n```[a-z]*\r?\n([\s\S]*?)```/g;

function mdFiles(dir) {
  const abs = join(root, dir);
  let entries;
  try {
    entries = readdirSync(abs);
  } catch {
    return [];
  }
  return entries
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(abs, f))
    .filter((p) => statSync(p).isFile());
}

const count = (s) => [...s].length;

const rows = [];
for (const dir of SEARCH) {
  for (const file of mdFiles(dir)) {
    const md = readFileSync(file, 'utf8');
    for (const m of md.matchAll(MARKER)) {
      const [, label, limitStr, bodyRaw] = m;
      const body = bodyRaw.replace(/\r?\n$/, '');
      const limit = Number(limitStr);
      const lf = count(body);
      const crlf = count(body.replace(/\r?\n/g, '\r\n'));
      const worst = Math.max(lf, crlf);
      rows.push({
        file: relative(root, file).replace(/\\/g, '/'),
        label,
        limit,
        lf,
        crlf,
        worst,
        ok: worst <= limit,
      });
    }
  }
}

if (rows.length === 0) {
  console.error('검사할 문구가 없습니다 — 코드 블록 위에 <!-- store-text: 이름 limit=N --> 를 넣으세요.');
  process.exit(1);
}

const pad = Math.max(...rows.map((r) => r.label.length));
for (const r of rows) {
  const bar = `${String(r.worst).padStart(5)}/${r.limit}`;
  const detail = r.lf === r.crlf ? '' : ` (LF ${r.lf} · CRLF ${r.crlf})`;
  console.log(`${r.ok ? 'OK  ' : 'NG  '}${r.label.padEnd(pad)}  ${bar}${detail}  ${r.file}`);
}

const bad = rows.filter((r) => !r.ok);
if (bad.length > 0) {
  console.error(`\n${bad.length}개가 제한을 넘습니다 — Console 이 저장을 거부합니다.`);
  for (const r of bad) console.error(`  ${r.label}: ${r.worst - r.limit}자 초과`);
  process.exit(1);
}

/** 한도에 너무 붙어 있으면 경고만 한다 (통과는 시킨다) */
const tight = rows.filter((r) => r.limit - r.worst < 10);
if (tight.length > 0) {
  console.log('\n한도에 여유가 10자 미만 — 세는 방식이 조금만 달라도 넘칩니다:');
  for (const r of tight) console.log(`  ${r.label}: ${r.limit - r.worst}자 남음`);
}

console.log(`\n${rows.length}개 모두 제한 이내`);
