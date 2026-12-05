#!/usr/bin/env node
/**
 * 플레이 스토어 등록정보용 그래픽 이미지 생성.
 *
 *   node scripts/gen-store-assets.mjs
 *
 * 한 번 돌려 `deploy/play/` 에 넣으면 끝이다 (빌드마다 돌릴 필요 없다).
 *
 * **아이콘과 달리 여기서는 텍스트를 폰트로 그린다.** `gen-icons.mjs` 는 빌드 환경마다
 * 그림이 달라지면 안 되니 도형만 썼지만, 이 파일은 사람이 한 번 만들어 결과물을
 * 저장소에 넣는 용도라 폰트에 의존해도 된다 — 대신 결과 PNG 를 반드시 눈으로 확인한다.
 *
 * 플레이 규격 (support.google.com/googleplay/android-developer/answer/9866151):
 *   그래픽 이미지 = 1024×500, JPEG 또는 **알파 없는** 24비트 PNG.
 *   알파 채널이 있으면 업로드가 거부되므로 `flatten()` 으로 알파를 제거한다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'deploy', 'play');
mkdirSync(out, { recursive: true });

const BRAND = '#3b6fd4';
const BRAND_DARK = '#2a54a8';
const WHITE = '#ffffff';
const GOLD = '#e8b552';

/** 아이콘과 같은 그림 — 스토어에서 아이콘과 같은 앱으로 보여야 한다 */
const luggage = `
  <path d="M196 132v-22a28 28 0 0 1 28-28h64a28 28 0 0 1 28 28v22"
        fill="none" stroke="${WHITE}" stroke-width="26" stroke-linecap="round"/>
  <rect x="104" y="132" width="304" height="252" rx="40" fill="${WHITE}"/>
  <rect x="176" y="132" width="30" height="252" fill="${BRAND}" opacity="0.35"/>
  <rect x="306" y="132" width="30" height="252" fill="${BRAND}" opacity="0.35"/>
  <circle cx="352" cy="356" r="72" fill="${GOLD}" stroke="${BRAND}" stroke-width="20"/>
  <path d="M330 330h44M330 356h44M352 330v52" stroke="${BRAND}" stroke-width="16"
        stroke-linecap="round" fill="none"/>
  <rect x="150" y="392" width="40" height="26" rx="13" fill="${WHITE}"/>
  <rect x="230" y="392" width="40" height="26" rx="13" fill="${WHITE}"/>`;

/**
 * 가로로 넓은 그래픽이라 로고를 왼쪽, 글씨를 오른쪽에 둔다.
 *
 * 플레이는 이 이미지를 배치에 따라 **가장자리를 잘라낼 수 있다.** 그래서 글자와 로고를
 * 가운데 쪽으로 모으고 좌우에 여백을 넉넉히 둔다 (양쪽 96px 은 잘려도 되는 영역).
 */
const feature = `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${BRAND}"/>
      <stop offset="1" stop-color="${BRAND_DARK}"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="500" fill="url(#bg)"/>

  <!-- 로고: 512 좌표계를 250px 로 줄여 왼쪽에 배치 -->
  <g transform="translate(150 125) scale(0.488)">${luggage}</g>

  <text x="452" y="230" font-family="Arial, Helvetica, sans-serif"
        font-size="96" font-weight="bold" fill="${WHITE}">TripHub</text>
  <text x="456" y="296" font-family="Arial, Helvetica, sans-serif"
        font-size="36" fill="${WHITE}" opacity="0.92">일정은 같이, 정산은 자동으로</text>
  <text x="456" y="352" font-family="Arial, Helvetica, sans-serif"
        font-size="30" fill="${GOLD}">여행 · 지출 · N분의 1 정산 · 지도</text>
</svg>`;

/** 알파를 남기면 플레이가 거부한다 — 흰색으로 눌러 24비트 PNG 로 만든다 */
const png = await sharp(Buffer.from(feature))
  .flatten({ background: WHITE })
  .png({ compressionLevel: 9 })
  .toBuffer();

const file = join(out, 'feature-graphic.png');
writeFileSync(file, png);

const meta = await sharp(png).metadata();
console.log(`feature-graphic.png  ${meta.width}×${meta.height}  채널 ${meta.channels}` +
  `  알파 ${meta.hasAlpha ? '있음 ← 문제!' : '없음'}  ${(png.length / 1024).toFixed(1)}KB`);

if (meta.width !== 1024 || meta.height !== 500 || meta.hasAlpha) {
  console.error('규격 불일치 — 업로드하면 거부된다');
  process.exit(1);
}
console.log(`\n${file}`);
