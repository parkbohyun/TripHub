#!/usr/bin/env node
/**
 * PWA 아이콘 생성. 한 번 돌려 `public/` 에 커밋하면 끝이다 (빌드마다 돌릴 필요 없다).
 *
 *   node scripts/gen-icons.mjs
 *
 * 이모지를 그대로 쓰지 않는 이유: sharp 의 SVG 렌더러는 시스템 폰트에 의존해서
 * 빌드 환경마다 다른 그림이 나온다. 그래서 폰트 없이 순수 도형(path)으로만 그린다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public');
mkdirSync(out, { recursive: true });

/** 여행가방 + 동전(정산) — 이 앱이 하는 두 가지 */
const art = (bg, fg, accent, pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${pad > 0 ? 0 : 112}" fill="${bg}"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - pad * 2) / 512})">
    <!-- 손잡이 -->
    <path d="M196 132v-22a28 28 0 0 1 28-28h64a28 28 0 0 1 28 28v22"
          fill="none" stroke="${fg}" stroke-width="26" stroke-linecap="round"/>
    <!-- 가방 본체 -->
    <rect x="104" y="132" width="304" height="252" rx="40" fill="${fg}"/>
    <!-- 가방 띠 -->
    <rect x="176" y="132" width="30" height="252" fill="${bg}" opacity="0.35"/>
    <rect x="306" y="132" width="30" height="252" fill="${bg}" opacity="0.35"/>
    <!-- 동전 (정산) -->
    <circle cx="352" cy="356" r="72" fill="${accent}" stroke="${bg}" stroke-width="20"/>
    <path d="M330 330h44M330 356h44M352 330v52" stroke="${bg}" stroke-width="16"
          stroke-linecap="round" fill="none"/>
    <!-- 바퀴 -->
    <rect x="150" y="392" width="40" height="26" rx="13" fill="${fg}"/>
    <rect x="230" y="392" width="40" height="26" rx="13" fill="${fg}"/>
  </g>
</svg>`;

const BRAND = '#3b6fd4';
const WHITE = '#ffffff';
const GOLD = '#e8b552';

const targets = [
  { file: 'icon-192.png', size: 192, svg: art(BRAND, WHITE, GOLD, 0) },
  { file: 'icon-512.png', size: 512, svg: art(BRAND, WHITE, GOLD, 0) },
  // maskable: 안전 영역(중앙 80%) 안에 그림이 들어와야 원형으로 잘려도 안 깨진다
  { file: 'icon-maskable-512.png', size: 512, svg: art(BRAND, WHITE, GOLD, 54) },
  { file: 'apple-touch-icon.png', size: 180, svg: art(BRAND, WHITE, GOLD, 0) },
  { file: 'favicon-32.png', size: 32, svg: art(BRAND, WHITE, GOLD, 0) },
];

for (const t of targets) {
  const png = await sharp(Buffer.from(t.svg)).resize(t.size, t.size).png().toBuffer();
  writeFileSync(join(out, t.file), png);
  console.log(`${t.file}  ${t.size}×${t.size}  ${(png.length / 1024).toFixed(1)}KB`);
}

// iOS 앱 아이콘 — 1024 한 장. **모서리를 깎지 않고(rx 0) 알파도 없앤다.**
// 애플이 마스크를 씌우므로 깎아서 넣으면 이중으로 잘리고, 알파가 있으면 업로드가 거부된다.
const iosIcon = join(root, 'ios', 'App', 'App', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-512@2x.png');
const iosSvg = art(BRAND, WHITE, GOLD, 0).replace('rx="112"', 'rx="0"');
const iosPng = await sharp(Buffer.from(iosSvg), { density: 300 })
  .resize(1024, 1024).flatten({ background: BRAND }).png().toBuffer();
writeFileSync(iosIcon, iosPng);
console.log(`AppIcon (iOS)  1024×1024  ${(iosPng.length / 1024).toFixed(1)}KB`);

// iOS 실행 화면(LaunchScreen.storyboard 의 `Splash`). 전에는 **Capacitor 기본 로고**가 그대로
// 들어 있어서, 앱을 켤 때마다 남의 로고가 먼저 떴다. 정사각 2732 한 장을 세 배율에 같이 쓴다.
// 스토리보드가 `scaleAspectFill` 이라 세로 화면에서는 **가운데 세로 띠만** 보인다 —
// 그래서 그림을 가운데에 작게(한 변의 약 16%) 두고 나머지는 브랜드 색으로 채운다.
const splashSvg = art(BRAND, WHITE, GOLD, 215);
const splashPng = await sharp(Buffer.from(splashSvg), { density: 300 })
  .resize(2732, 2732).flatten({ background: BRAND }).png().toBuffer();
const splashDir = join(root, 'ios', 'App', 'App', 'Assets.xcassets', 'Splash.imageset');
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
  writeFileSync(join(splashDir, f), splashPng);
}
console.log(`Splash (iOS)  2732×2732  ${(splashPng.length / 1024).toFixed(1)}KB ×3`);

console.log('\npublic/ · ios/ 에 생성 완료');
