#!/usr/bin/env node
/**
 * iOS 시뮬레이터에서 앱스토어 스크린샷(6.9" iPhone)을 찍는다.
 *
 *   node scripts/shoot-ios.mjs <출력폴더> <이름> [이름 ...]
 *   node scripts/shoot-ios.mjs deploy/ios/screenshots 01-settle 02-home 03-plan 04-map 05-expense 06-pack
 *
 * **화면 이동은 사람이 한다.** 이름마다 "이 화면으로 옮긴 뒤 Enter" 를 묻는다.
 * 플레이(`deploy/play/shoot.mjs`)처럼 딥링크로 보내지 않는 이유: 앱이 외부에서 받은 URL 로
 * 웹뷰를 이동시키는 경로가 없다(유니버설 링크 처리 미구현). 탭 좌표 자동화보다 이쪽이 확실하다.
 *
 * 하는 일:
 *  1. 상태 막대를 고정한다 (9:41 · 배터리 100% · 신호 최대) — 캡처마다 시각이 달라 보이지 않게
 *  2. `simctl io screenshot` 으로 찍는다 (기기 네이티브 픽셀)
 *  3. **알파 채널을 제거한다** — simctl 은 RGBA 로 저장하고 애플은 투명도를 거부한다
 *  4. 6.9" 규격(1260×2736 · 1290×2796 · 1320×2868) 인지 검사한다
 *
 * 끝나면 상태 막대 고정을 푼다. **찍은 그림은 반드시 눈으로 확인한다** — 규격 검사는
 * 내용이 맞는지(이전 화면이 찍혔는지) 알려주지 않는다.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import sharp from 'sharp';

const [outDir, ...names] = process.argv.slice(2);
if (!outDir || names.length === 0) {
  console.error('사용법: node scripts/shoot-ios.mjs <출력폴더> <이름> [이름 ...]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

/** 6.9" iPhone 으로 App Store Connect 가 받는 세로 크기 */
const ALLOWED = ['1260x2736', '1290x2796', '1320x2868'];

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' });

try {
  simctl('status_bar', 'booted', 'override', '--time', '9:41', '--dataNetwork', 'wifi',
    '--wifiMode', 'active', '--wifiBars', '3', '--cellularMode', 'active', '--cellularBars', '4',
    '--batteryState', 'charged', '--batteryLevel', '100');
} catch {
  console.error('부팅된 시뮬레이터가 없다 — Xcode 에서 iPhone 18 Pro Max 로 앱을 실행한 뒤 다시 돌린다');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const tmp = join(outDir, '.raw.png');
let bad = 0;

try {
  for (const name of names) {
    await rl.question(`\n[${name}] 시뮬레이터에서 이 화면으로 옮긴 뒤 Enter `);
    simctl('io', 'booted', 'screenshot', '--type=png', tmp);

    const png = await sharp(readFileSync(tmp))
      .flatten({ background: '#ffffff' }) // 알파 제거
      .png({ compressionLevel: 9 })
      .toBuffer();
    const m = await sharp(png).metadata();
    const size = `${m.width}x${m.height}`;
    const ok = ALLOWED.includes(size) && !m.hasAlpha;
    if (!ok) bad++;

    const file = join(outDir, `${name}.png`);
    writeFileSync(file, png);
    console.log(`${file}  ${m.width}×${m.height}  ${(png.length / 1024).toFixed(0)}KB  ` +
      (ok ? '규격 OK' : `규격 위반 ← 6.9" 는 ${ALLOWED.join(' / ')}`));
  }
} finally {
  rl.close();
  rmSync(tmp, { force: true });
  simctl('status_bar', 'booted', 'clear');
}

if (bad) {
  console.error(`\n${bad}장이 규격에 어긋난다 — 6.9" 시뮬레이터(iPhone 18 Pro Max 등)로 다시 찍는다`);
  process.exit(1);
}
console.log('\n끝. 찍은 그림을 하나씩 열어 내용(화면·접두어·개인정보)을 눈으로 확인한다.');
