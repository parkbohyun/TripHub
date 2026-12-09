#!/usr/bin/env node
/**
 * 스토어 **헤더 / 검색결과** 이미지 생성.
 *
 *   node scripts/make-store-banners.mjs [출력폴더]
 *   node scripts/make-store-banners.mjs deploy/store
 *
 * 재료는 `deploy/ios/screenshots/` 의 6.9" 스크린샷(1320×2868)이다.
 *
 * ## 왜 "리사이즈" 가 아니라 "합성" 인가
 *
 * 받는 칸은 전부 **가로**(16:9 · 21:9 · 3:2)인데 가진 것은 **세로 0.46:1** 스크린샷뿐이다.
 * 그대로 늘리면 찌그러지고, `cover` 로 자르면 화면이 거의 안 보인다. 그래서 배경·폰 프레임·
 * 문구를 새로 그리고 스크린샷은 **화면 안쪽에만** 얹는다.
 *
 * ## 확대하지 않는다
 *
 * 폰 크기는 칸 높이에서 계산하는데, 가장 큰 5244×2950 에서도 화면 폭이 원본 1320 보다
 * 작다(=축소). 확대 보간이 들어가면 글씨가 뭉개지므로 `assertNoUpscale()` 로 막는다.
 *
 * ## 폰트
 *
 * `gen-icons.mjs` 는 폰트를 피했다 — 환경마다 다른 그림이 나오기 때문이다. 여기서는 한글
 * 문구가 있어 피할 수 없으므로 **산출물 PNG 를 커밋**한다(아이콘과 같은 방식). 다시 돌릴 때는
 * 한글 고딕이 있는 환경에서 돌리고, 결과를 눈으로 확인한다. 로고만은 그대로 path 로 그린다.
 */
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'deploy', 'ios', 'screenshots');
const outDir = resolve(root, process.argv[2] ?? join('deploy', 'store'));

/* ── 브랜드 (gen-icons.mjs 와 같은 값) ── */
const BRAND = '#3b6fd4';
const BRAND_DEEP = '#1b3d85';
const WHITE = '#ffffff';
const GOLD = '#e8b552';
const BEZEL = '#0d1b33';

/** 한글이 있는 칸. 없으면 sharp 가 조용히 빈 글자를 그린다 — 결과를 꼭 눈으로 본다. */
const FONT = 'Malgun Gothic, Apple SD Gothic Neo, Noto Sans KR, sans-serif';

/** 세 장을 쓴다. 가운데가 이 앱의 핵심 화면(정산)이다. */
const SHOTS = {
  center: '01-settle.png',
  left: '02-home.png',
  right: '05-expense.png',
};

const PHONE_RATIO = 1320 / 2868; // 0.4603 — 6.9" 스크린샷 비율

/**
 * 만들 칸. `sizes` 는 그 칸이 받는 크기 전부 — 콘솔에서 고를 수 있게 다 뽑아 둔다.
 */
const TARGETS = [
  { kind: 'header', sizes: ['5244x2950', '3840x1646'] },
  { kind: 'search', sizes: ['5244x2950', '3840x2560', '1920x1280'] },
];

/* ──────────────────────────────────────────────────────────────── */

/**
 * 글자 폭 어림. sharp 로는 렌더 전 실측이 안 되므로 글자 종류로 센다
 * (한글·한자·전각·em 대시는 1em, 나머지는 0.55em). 넉넉히 잡는 쪽이 안전하다.
 */
const WIDE_CHAR = /[ᄀ-ᇿ㄰-㆏가-힯一-鿿　-〿—＀-￯]/;
function textWidth(text, fontSize) {
  let em = 0;
  for (const ch of text) em += WIDE_CHAR.test(ch) ? 1.0 : 0.55;
  return em * fontSize;
}

/**
 * 칸 폭을 넘지 않을 때까지 글자를 줄인다.
 *
 * 없으면 16:9 헤더에서 부제가 글상자를 넘어 **왼쪽 폰 뒤로 들어가 잘렸다.**
 * 비율마다 글상자 폭이 달라서 한 번 맞춰 둔 크기로는 전부를 못 덮는다.
 */
function fitFont(text, maxW, start) {
  let fs = start;
  while (fs > 8 && textWidth(text, fs) > maxW) fs *= 0.97;
  return fs;
}

/** gen-icons.mjs 의 그림 그대로 — 여행가방 + 동전. 폰트에 기대지 않는다. */
function logoMark(x, y, size) {
  const s = size / 512;
  return `
  <g transform="translate(${x} ${y}) scale(${s})">
    <rect width="512" height="512" rx="112" fill="${WHITE}"/>
    <path d="M196 132v-22a28 28 0 0 1 28-28h64a28 28 0 0 1 28 28v22"
          fill="none" stroke="${BRAND}" stroke-width="26" stroke-linecap="round"/>
    <rect x="104" y="132" width="304" height="252" rx="40" fill="${BRAND}"/>
    <rect x="176" y="132" width="30" height="252" fill="${WHITE}" opacity="0.35"/>
    <rect x="306" y="132" width="30" height="252" fill="${WHITE}" opacity="0.35"/>
    <circle cx="352" cy="356" r="72" fill="${GOLD}" stroke="${WHITE}" stroke-width="20"/>
    <path d="M330 330h44M330 356h44M352 330v52" stroke="${WHITE}" stroke-width="16"
          stroke-linecap="round" fill="none"/>
    <rect x="150" y="392" width="40" height="26" rx="13" fill="${BRAND}"/>
    <rect x="230" y="392" width="40" height="26" rx="13" fill="${BRAND}"/>
  </g>`;
}

/**
 * 폰 세 대의 자리를 칸 크기에서 계산한다.
 *
 * 가운데 1.0, 양옆 0.86 배로 두고 가로로 `0.72 × 가운데폭` 씩 밀어 겹친다.
 * 폭·높이 **둘 다** 로 제한을 걸어, 21:9 처럼 납작한 칸에서도 넘치지 않는다.
 */
function phoneLayout({ areaX, areaW, areaTop, areaH }) {
  const SIDE = 0.86;
  const DX = 0.72;
  // 가로로 차지하는 총폭 = 2·DX·중앙폭 + 옆폭  →  중앙폭 = 가용폭 / (2·DX + SIDE)
  const byWidth = (areaW / (2 * DX + SIDE)) / PHONE_RATIO;
  const centerH = Math.min(areaH, byWidth);
  const centerW = centerH * PHONE_RATIO;
  const sideH = centerH * SIDE;
  const sideW = centerW * SIDE;
  const cx = areaX + areaW / 2;

  return [
    // 뒤에 깔리는 것부터 — 겹침 순서가 그린 순서다
    { img: SHOTS.left, w: sideW, h: sideH, x: cx - centerW * DX - sideW / 2, y: areaTop + (centerH - sideH) * 0.62 },
    { img: SHOTS.right, w: sideW, h: sideH, x: cx + centerW * DX - sideW / 2, y: areaTop + (centerH - sideH) * 0.62 },
    { img: SHOTS.center, w: centerW, h: centerH, x: cx - centerW / 2, y: areaTop },
  ];
}

/** 칸 비율에 따라 문구와 폰의 자리를 다르게 잡는다. */
function layout(W, H, kind) {
  const wide = W / H >= 1.7;
  const pad = W * 0.05;

  if (wide) {
    // 문구 왼쪽 · 폰 오른쪽
    const textW = W * 0.40;
    const areaTop = H * 0.10;
    return {
      wide: true,
      text: { x: pad, w: textW, cy: H * 0.5 },
      phones: phoneLayout({
        areaX: pad + textW + W * 0.02,
        areaW: W - (pad + textW + W * 0.02) - pad,
        areaTop,
        // 아래로 조금 흘려 보낸다 — 납작한 칸에서 폰이 커 보인다
        areaH: H * 1.06 - areaTop,
      }),
      scale: H,
    };
  }

  // 3:2 처럼 네모난 칸 — 문구 위, 폰 아래(아래쪽은 잘려 나간다)
  const areaTop = H * 0.42;
  return {
    wide: false,
    text: { x: pad, w: W - pad * 2, cy: H * 0.21 },
    phones: phoneLayout({
      areaX: pad,
      areaW: W - pad * 2,
      areaTop,
      areaH: H * 1.22 - areaTop,
    }),
    scale: H * 1.18, // 글자가 너무 작아지지 않게 보정
  };
}

/** 배경 · 그림자 · 베젤 · 문구 — 스크린샷을 뺀 전부 */
function backgroundSvg(W, H, kind, L) {
  const s = L.scale;
  const tw = L.text.w;

  const LINE1 = '여행 정산,';
  const LINE2 = '숫자로 끝낸다';
  const SUB = '4명 균등 · 1인 36,000 — 계산 근거가 함께 보인다';

  // 두 줄 중 긴 쪽을 기준으로 머리말 크기를 정한다
  const head = Math.min(
    fitFont(LINE1, tw, s * (L.wide ? 0.105 : 0.088)),
    fitFont(LINE2, tw, s * (L.wide ? 0.105 : 0.088)),
  );
  const sub = fitFont(SUB, tw, head * 0.34);
  const mark = head * 1.05;
  const word = head * 0.42;

  const tx = L.text.x;
  // 로고 · 머리말 2줄 · 부제 를 세로 가운데 기준으로 쌓는다
  const blockH = mark + head * 0.55 + head * 2.3 + (kind === 'header' ? sub * 2.2 : 0);
  // 위 모서리에 붙지 않게 막는다 — 3:2 칸에서 로고가 잘렸다
  let ty = Math.max(H * 0.06, L.text.cy - blockH / 2);

  const markY = ty;
  ty += mark + head * 0.55;
  const line1Y = ty + head * 0.82;
  const line2Y = line1Y + head * 1.18;
  const subY = line2Y + sub * 2.0;

  const bezels = L.phones
    .map((p) => {
      const rx = p.w * 0.125;
      return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${rx}"
                    fill="${BEZEL}" filter="url(#shadow)"/>`;
    })
    .join('\n    ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${BRAND}"/>
      <stop offset="1" stop-color="${BRAND_DEEP}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.72" cy="0.18" r="0.75">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="170%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${H * 0.016}"/>
      <feOffset dy="${H * 0.018}" result="b"/>
      <feFlood flood-color="#06142e" flood-opacity="0.45"/>
      <feComposite in2="b" operator="in"/>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>

  <g font-family="${FONT}">
    ${logoMark(tx, markY, mark)}
    <text x="${tx + mark + mark * 0.30}" y="${markY + mark * 0.68}"
          font-size="${word}" font-weight="700" fill="${WHITE}" letter-spacing="${word * 0.01}">TripHub</text>

    <text x="${tx}" y="${line1Y}" font-size="${head}" font-weight="700" fill="${WHITE}">${LINE1}</text>
    <text x="${tx}" y="${line2Y}" font-size="${head}" font-weight="700" fill="${WHITE}">${LINE2}</text>
    ${kind === 'header' ? `<text x="${tx}" y="${subY}" font-size="${sub}" fill="${GOLD}">${SUB}</text>` : ''}
  </g>

  <g>
    ${bezels}
  </g>
</svg>`;
}

/** 스크린샷을 폰 화면 크기로 줄이고 모서리를 둥글린다. */
async function screenLayer(file, screenW, screenH) {
  const w = Math.round(screenW);
  const h = Math.round(screenH);
  const rx = w * 0.095;
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
       <rect width="${w}" height="${h}" rx="${rx}" fill="#fff"/>
     </svg>`,
  );
  return sharp(join(SRC, file))
    .resize(w, h, { fit: 'cover', kernel: 'lanczos3' })
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

/** 확대가 섞이면 글씨가 뭉개진다 — 그 전에 멈춘다. */
function assertNoUpscale(label, screenW) {
  if (screenW > 1320) {
    throw new Error(`${label}: 화면 폭 ${Math.round(screenW)}px 가 원본 1320px 보다 크다 (확대 금지)`);
  }
}

async function build(kind, size) {
  const [W, H] = size.split('x').map(Number);
  const L = layout(W, H, kind);
  const base = await sharp(Buffer.from(backgroundSvg(W, H, kind, L)))
    .png()
    .toBuffer();

  const layers = [];
  for (const p of L.phones) {
    const inset = p.w * 0.026; // 베젤 두께
    const sw = p.w - inset * 2;
    const sh = p.h - inset * 2;
    assertNoUpscale(`${kind} ${size}`, sw);
    layers.push({
      input: await screenLayer(p.img, sw, sh),
      left: Math.round(p.x + inset),
      top: Math.round(p.y + inset),
    });
  }

  const out = join(outDir, `${kind}-${size}.png`);

  // 평탄화를 **따로** 돌린다. sharp 는 composite 를 파이프라인 끝에서 적용하므로
  // 같은 체인에 `.flatten()` 을 넣으면 합성보다 먼저 실행돼 알파가 다시 붙는다.
  const composed = await sharp(base).composite(layers).png().toBuffer();
  await sharp(composed)
    .flatten({ background: BRAND_DEEP }) // 투명도 제거 — 스토어가 알파를 거부한다
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(out);

  const m = await sharp(out).metadata();
  const ok = m.width === W && m.height === H && !m.hasAlpha;
  const kb = (await sharp(out).toBuffer()).length / 1024;
  console.log(
    `  ${ok ? '✓' : '✗'} ${kind}-${size}.png  ${m.width}×${m.height}  ` +
      `알파 ${m.hasAlpha ? '있음(문제)' : '없음'}  ${(kb / 1024).toFixed(2)} MB`,
  );
  if (!ok) process.exitCode = 1;
}

/* ── 실행 ── */
mkdirSync(outDir, { recursive: true });
// 크기를 바꿔 다시 돌릴 때 옛 파일이 남아 혼동되는 것을 막는다
for (const f of readdirSync(outDir)) {
  if (/^(header|search)-\d+x\d+\.png$/.test(f)) unlinkSync(join(outDir, f));
}

for (const { kind, sizes } of TARGETS) {
  console.log(`\n[${kind}]`);
  for (const size of sizes) await build(kind, size);
}

writeFileSync(
  join(outDir, 'README.md'),
  `# 스토어 헤더 / 검색결과 이미지

\`node scripts/make-store-banners.mjs\` 로 만든다. **손으로 고치지 않는다** — 다시 돌리면 덮인다.

| 칸 | 올릴 파일 |
|---|---|
| 헤더 | \`header-5244x2950.png\` (16:9) · \`header-3840x1646.png\` (21:9) |
| 검색 결과 | \`search-5244x2950.png\` (16:9) · \`search-3840x2560.png\` (3:2) · \`search-1920x1280.png\` (3:2) |

칸이 받는 크기를 전부 뽑아 뒀으니 콘솔이 요구하는 것 하나만 올린다.

재료는 \`deploy/ios/screenshots/\` 의 6.9" 스크린샷이다. 그 화면을 다시 찍으면
(\`scripts/shoot-ios.mjs\`) 이 스크립트도 다시 돌린다.

한글 문구가 들어가므로 **한글 고딕이 있는 환경**에서 돌리고 결과를 눈으로 확인한다
(\`gen-icons.mjs\` 가 폰트를 피한 이유와 같은 문제 — 그래서 산출물 PNG 를 커밋한다).
`,
);
console.log(`\n${outDir}`);
