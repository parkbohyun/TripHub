#!/usr/bin/env node
/**
 * 시뮬레이터에 띄운 화면을 그때그때 캡처한다 (자유 캡처용).
 *
 *   npm run cap                 → _captures/ 에 저장
 *   npm run cap -- <출력폴더>
 *
 * 실행하면 입력을 기다린다.
 *   Enter          → 지금 화면을 01.png, 02.png … 로 저장
 *   이름 + Enter   → 그 이름으로 저장 (예: home → home.png)
 *   q + Enter      → 끝내고 폴더를 연다
 *
 * 상태 막대는 9:41 · 배터리 100% 로 고정했다가 끝날 때 푼다.
 * 앱스토어 제출용(규격 검사·알파 제거)은 `scripts/shoot-ios.mjs` 를 쓴다.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const outDir = resolve(process.argv[2] ?? '_captures');
mkdirSync(outDir, { recursive: true });

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const device = simctl('list', 'devices', 'booted').match(/^\s+(.+?) \([0-9A-F-]{36}\) \(Booted\)/m)?.[1];
if (!device) {
  console.error('부팅된 시뮬레이터가 없습니다 — Xcode 에서 앱을 실행한 뒤 다시 돌려 주세요.');
  process.exit(1);
}
try {
  simctl('status_bar', 'booted', 'override', '--time', '9:41', '--dataNetwork', 'wifi',
    '--wifiMode', 'active', '--wifiBars', '3', '--cellularMode', 'active', '--cellularBars', '4',
    '--batteryState', 'charged', '--batteryLevel', '100');
} catch { /* 상태 막대 고정은 없어도 캡처는 된다 */ }

console.log(`기기: ${device}\n저장: ${outDir}\nEnter = 캡처 · 이름+Enter = 이름으로 저장 · q = 끝`);

const rl = createInterface({ input: process.stdin, output: process.stdout });
let n = 0;
const nextFile = () => {
  let f;
  do f = join(outDir, `${String(++n).padStart(2, '0')}.png`); while (existsSync(f));
  return f;
};

rl.setPrompt('> ');
rl.prompt();
try {
  for await (const line of rl) {
    const input = line.trim();
    if (input === 'q') break;
    const file = input ? join(outDir, `${input.replace(/[/\\:]/g, '-')}.png`) : nextFile();
    try {
      simctl('io', 'booted', 'screenshot', '--type=png', file);
      console.log(`  저장 ${file}`);
    } catch (e) {
      console.error(`  실패: ${e.message.split('\n')[0]}`);
    }
    rl.prompt();
  }
} finally {
  rl.close();
  try { simctl('status_bar', 'booted', 'clear'); } catch {}
}
execFileSync('open', [outDir]);
