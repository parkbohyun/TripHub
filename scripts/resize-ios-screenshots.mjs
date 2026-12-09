#!/usr/bin/env node
/**
 * 6.9" iPhone 스크린샷을 **6.3"/6.1" 칸(15.9cm·15.5cm)** 크기로 줄인다.
 *
 *   node scripts/resize-ios-screenshots.mjs <입력폴더> <출력폴더> [크기]
 *   node scripts/resize-ios-screenshots.mjs deploy/ios/screenshots deploy/ios/screenshots-6.3
 *
 * App Store Connect 의 "15.5cm 또는 15.9cm 디스플레이의 iPhone" 칸이 받는 **앱 스크린샷** 크기:
 *   세로 1179×2556 (6.1" · iPhone 15/16/17) · 1206×2622 (6.3" · iPhone 16/17 Pro)
 *   가로 2556×1179 · 2622×1206
 * 같은 칸의 **앱 미리보기**(영상)는 1920×886 / 886×1920 인데 — 우리는 영상을 넣지 않는다.
 *
 * 기본값을 1206×2622 로 둔 이유는 비율이다. 원본 1320×2868 은 2.1727,
 * 1206×2622 는 2.1741 — **가로 1px 미만만 깎인다**(`fit: cover`). 1179×2556(2.1679)을
 * 고르면 세로가 눈에 보이게 잘리므로 급하지 않으면 1206×2622 로 올린다.
 *
 * 줄이는 것 말고 하는 일:
 *  - **알파 채널 제거** — 애플은 투명도를 거부한다 (`shoot-ios.mjs` 와 같은 이유)
 *  - 크기가 그 칸의 허용 목록에 있는지 검사
 *
 * 다시 찍는 게 가장 좋지만 그건 맥 + 시뮬레이터가 필요하다(`scripts/shoot-ios.mjs`).
 * 이 스크립트는 이미 찍어둔 6.9" 한 벌로 작은 칸을 채우는 용도다.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';

/** 15.5cm/15.9cm iPhone 칸이 받는 앱 스크린샷 크기 */
const ALLOWED = ['1179x2556', '2556x1179', '1206x2622', '2622x1206'];
const DEFAULT_SIZE = '1206x2622';

const [inDir, outDir, size = DEFAULT_SIZE] = process.argv.slice(2);
if (!inDir || !outDir) {
  console.error('사용법: node scripts/resize-ios-screenshots.mjs <입력폴더> <출력폴더> [크기]');
  console.error(`크기는 ${ALLOWED.join(' / ')} 중 하나 (기본 ${DEFAULT_SIZE})`);
  process.exit(1);
}
if (!ALLOWED.includes(size)) {
  console.error(`${size} 는 이 칸이 받지 않는다 — ${ALLOWED.join(' / ')} 중에서 고른다`);
  process.exit(1);
}
const [width, height] = size.split('x').map(Number);
mkdirSync(outDir, { recursive: true });

const files = readdirSync(inDir).filter((f) => /\.png$/i.test(f)).sort();
if (files.length === 0) {
  console.error(`${inDir} 에 png 가 없다`);
  process.exit(1);
}

let bad = 0;
for (const f of files) {
  const src = await sharp(join(inDir, f)).metadata();
  const png = await sharp(join(inDir, f))
    .resize({ width, height, fit: 'cover', position: 'center', kernel: 'lanczos3' })
    .flatten({ background: '#ffffff' }) // 알파 제거 — 애플이 투명도를 거부한다
    .png({ compressionLevel: 9 })
    .toBuffer();

  const m = await sharp(png).metadata();
  const problems = [];
  if (!ALLOWED.includes(`${m.width}x${m.height}`)) problems.push(`${m.width}×${m.height} 는 규격 밖`);
  if (m.hasAlpha) problems.push('알파 남음');
  if (problems.length) bad++;

  writeFileSync(join(outDir, basename(f)), png);
  console.log(`${f}  ${src.width}×${src.height} → ${m.width}×${m.height}  ` +
    `${(png.length / 1024).toFixed(0)}KB  ` + (problems.length ? `거부됨: ${problems.join(', ')}` : '규격 OK'));
}

console.log(`\n${files.length}장 → ${outDir}`);
if (bad) {
  console.error(`${bad}장이 규격에 어긋난다 — 업로드하면 거부된다`);
  process.exit(1);
}
console.log('15.5cm/15.9cm iPhone 칸 요건 충족. 올리기 전에 줄어든 글씨가 읽히는지 눈으로 확인한다.');
