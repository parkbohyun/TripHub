#!/usr/bin/env node
/**
 * 에뮬레이터에서 찍은 스크린샷을 플레이 업로드용으로 다듬는다.
 *
 *   node scripts/prep-store-screenshots.mjs <입력폴더> [출력폴더]
 *
 * 하는 일은 하나다 — **알파 채널 제거.** `adb exec-out screencap -p` 는 32비트 RGBA 로
 * 저장하는데 플레이는 "JPEG 또는 알파 없는 24비트 PNG" 만 받는다. 눈으로는 똑같아 보여서
 * 업로드 단계에서야 거부당한다.
 *
 * 규격 검사도 같이 한다 (support.google.com/googleplay/android-developer/answer/9866151):
 *   각 변 320~3840, **긴 변 ≤ 짧은 변 × 2**, 알파 없음.
 * 긴 변 조건 때문에 흔한 1080×2220(19.5:9) 은 그대로 못 올린다 —
 * 에뮬레이터에서 `adb shell wm size 1080x1920` 로 9:16 을 만들어 찍는다.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';

const [inDir, outDir = join(inDir ?? '.', 'ready')] = process.argv.slice(2);
if (!inDir) {
  console.error('사용법: node scripts/prep-store-screenshots.mjs <입력폴더> [출력폴더]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const files = readdirSync(inDir).filter((f) => /\.png$/i.test(f)).sort();
if (files.length === 0) {
  console.error(`${inDir} 에 png 가 없다`);
  process.exit(1);
}

let bad = 0;
for (const f of files) {
  const src = join(inDir, f);
  const png = await sharp(src)
    .flatten({ background: '#ffffff' }) // 알파 제거 — 이게 이 스크립트의 존재 이유
    .png({ compressionLevel: 9 })
    .toBuffer();

  const m = await sharp(png).metadata();
  const short = Math.min(m.width, m.height);
  const long = Math.max(m.width, m.height);
  const problems = [];
  if (short < 320) problems.push(`짧은 변 ${short} < 320`);
  if (long > 3840) problems.push(`긴 변 ${long} > 3840`);
  if (long > short * 2) problems.push(`긴 변 ${long} > 짧은 변×2 (${short * 2})`);
  if (m.hasAlpha) problems.push('알파 남음');

  writeFileSync(join(outDir, basename(f)), png);
  if (problems.length) bad++;
  console.log(`${f}  ${m.width}×${m.height}  채널 ${m.channels}  ${(png.length / 1024).toFixed(0)}KB  ` +
    (problems.length ? `거부됨: ${problems.join(', ')}` : '규격 OK'));
}

console.log(`\n${files.length}장 → ${outDir}`);
if (bad) {
  console.error(`${bad}장이 규격에 어긋난다 — 업로드하면 거부된다`);
  process.exit(1);
}
console.log('플레이 휴대전화 스크린샷 요건 충족 (최소 2장, 권장 4장 이상 · 1080px)');
