#!/usr/bin/env node
/**
 * App Store **Creative Assets** (제품 페이지 헤더 / 검색 결과) 생성.
 *
 *   node scripts/make-store-banners.mjs [출력폴더] [--check]
 *   node scripts/make-store-banners.mjs deploy/store --check
 *
 * `--check` 는 safe area 를 빨간 테두리로 그린 점검본을 `_check/` 에 같이 만든다
 * (업로드용이 아니다 — 커밋하지 않는다).
 *
 * 재료는 `deploy/ios/screenshots/` 의 6.9" 스크린샷(1320×2868)이다.
 *
 * ## 애플 규격 (developer.apple.com/help/app-store-connect → Creative assets specifications)
 *
 * | 칸 | 비율 | 해상도 | art safe area | 확장자 |
 * |---|---|---|---|---|
 * | 제품 페이지 헤더 | 21:9 | 3840×1646 | 1646×661 (x 1097, y 493) | .png |
 * | 검색 결과 | 3:2 | 1920×1280 ~ 3840×2560 | 2168×1030 (x 836, y 765) | .jpg/.png |
 * | **Universal** (두 칸 공용) | 16:9 | 5244×2950 | 1402×962 (x 1921, y 660) | .png |
 *
 * Universal 한 장이면 두 칸을 다 덮는다 — 애플이 칸마다 **잘라서** 쓴다.
 *
 * ## safe area 를 어떻게 다루나
 *
 * 애플의 설명은 두 영역으로 나뉜다.
 *   - **Art Safe Area**: "모든 기기·방향에서 보이도록 핵심 요소를 이 안에 둔다"
 *   - **Auxiliary Art Area**: "분위기와 배경은 캔버스 전체로 펼친다"
 *
 * 그래서 **문구는 safe area 안**에 둔다 — 글자는 반쯤 잘리면 그 자리가 고장나 보인다.
 * **폰은 safe area 를 넘겨 크게** 둔다. 잘려도 배경처럼 읽히고, safe area 가 캔버스의
 * 27%×33%(Universal 기준)뿐이라 그 안에 넣으면 화면 속 글씨가 알아볼 수 없을 만큼 작아진다.
 *
 * ## 넣지 않는 것 (애플 금지 항목)
 *
 * 가격·할인, 웹사이트 URL, 저작권 기호, 증명 못 하는 주장, 타 플랫폼 로고,
 * Editors' Choice 같은 애플 선정 표시. 그래서
 *   - 부제의 "1인 36,000" 을 뺐다 — 앱 안의 금액이지만 **가격으로 읽힐 수 있다**
 *     (스크린샷 **안**의 금액은 앱 UI 라 괜찮다. 애플은 검색 결과에 "인터페이스를 보여 주라" 고 한다)
 *   - 홈 화면 대신 여행 목록을 쓴다 — 홈에는 `Open-Meteo (CC BY 4.0)` 출처 표기가 있다
 *
 * ## 확대하지 않는다
 *
 * 폰 화면 폭이 원본 1320 을 넘으면 글씨가 뭉개진다. `assertNoUpscale()` 로 막는다.
 *
 * ## 폰트
 *
 * 한글 문구가 있어 `gen-icons.mjs` 처럼 폰트를 피할 수 없다. 그래서 **산출물 PNG 를 커밋**한다.
 * 다시 돌릴 때는 한글 고딕이 있는 환경에서 돌리고 결과를 눈으로 확인한다.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'deploy', 'ios', 'screenshots');

const args = process.argv.slice(2);
const check = args.includes('--check');
const outDir = resolve(root, args.find((a) => !a.startsWith('--')) ?? join('deploy', 'store'));

/* ── 브랜드 (gen-icons.mjs 와 같은 값) ── */
const BRAND = '#3b6fd4';
const BRAND_DEEP = '#1b3d85';
const WHITE = '#ffffff';
const BEZEL = '#0d1b33';
const FONT = 'Malgun Gothic, Apple SD Gothic Neo, Noto Sans KR, sans-serif';

const LINE1 = '여행 정산,';
const LINE2 = '숫자로 끝낸다';

/** 가운데가 정산 화면 — 이 앱이 하는 일이 한 화면에 다 있다. */
const SHOTS = { center: '01-settle.png', left: '06-trips.png', right: '05-expense.png' };

const PHONE_RATIO = 1320 / 2868; // 0.4603
const SRC_WIDTH = 1320;

/**
 * 애플이 고시한 값 그대로. 1920×1280 은 표의 최대본(3840×2560)을 **정확히 절반**으로
 * 줄인 것이라 safe area 도 절반으로 둔다.
 */
const TARGETS = [
  {
    file: 'universal-5244x2950', W: 5244, H: 2950,
    safe: { x: 1921, y: 660, w: 1402, h: 962 },
    note: '헤더·검색결과 공용',
  },
  {
    file: 'header-3840x1646', W: 3840, H: 1646,
    safe: { x: 1097, y: 493, w: 1646, h: 661 },
    note: '제품 페이지 헤더 전용',
  },
  {
    file: 'search-3840x2560', W: 3840, H: 2560,
    safe: { x: 836, y: 765, w: 2168, h: 1030 },
    note: '검색 결과 전용 (최대)',
  },
  {
    file: 'search-1920x1280', W: 1920, H: 1280,
    safe: { x: 418, y: 382.5, w: 1084, h: 515 },
    note: '검색 결과 전용 (최소)',
  },
];

/* ──────────────────────────────────────────────────────────────── */

/** 한글·한자·전각·em 대시는 1em, 나머지는 0.55em 로 센다. 넉넉히 잡는 쪽이 안전하다. */
const WIDE_CHAR = /[ᄀ-ᇿ㄰-㆏가-힯一-鿿　-〿—＀-￯]/;
function textWidth(text, fontSize) {
  let em = 0;
  for (const ch of text) em += WIDE_CHAR.test(ch) ? 1.0 : 0.55;
  return em * fontSize;
}
function fitFont(lines, maxW, start) {
  let fs = start;
  while (fs > 8 && lines.some((t) => textWidth(t, fs) > maxW)) fs *= 0.97;
  return fs;
}

/**
 * 배치. safe area 가 **가로로 길면**(헤더 21:9) 문구를 왼쪽에, 폰을 오른쪽에 둔다.
 * 그렇지 않으면 문구를 위에, 폰을 아래에 둔다 — 짧고 넓은 칸에 문구를 쌓으면 글자가
 * 우스울 만큼 작아지고, 네모난 칸에 가로로 늘어놓으면 둘 다 좁아진다.
 */
function layout({ W, H, safe }) {
  const cy = safe.y + safe.h / 2;
  const cx = safe.x + safe.w / 2;
  const sideScale = 0.86;
  const dx = 0.72; // 가운데폭 대비 옆폰 간격

  if (safe.w / safe.h >= 2.2) {
    /* 가로로 긴 safe area — 문구 왼쪽 · 폰 오른쪽 */
    const textW = safe.w * 0.58;
    const head = fitFont([LINE1, LINE2], textW, safe.h * 0.33);
    const blockH = head * 2.18;
    const line1Y = cy - blockH / 2 + head * 0.82;

    const centerH = H * 0.94;
    const centerW = centerH * PHONE_RATIO;
    const sideW = centerW * sideScale;
    // 글자를 덮지 않도록 민다. 캔버스 오른쪽으로 조금 넘치는 것은 허용(배경 역할).
    const minCx = safe.x + textW + H * 0.06 + centerW * dx + sideW / 2;
    const phoneCx = Math.max(minCx, cx + safe.w * 0.24);

    return {
      text: { anchor: 'start', x: safe.x, head, line1Y, line2Y: line1Y + head * 1.18 },
      phones: phoneRow({ cx: phoneCx, top: H * 0.03, centerH, centerW, sideScale, dx }),
    };
  }

  /* 네모난 safe area — 문구 위 · 폰 아래 */
  const head = fitFont([LINE1, LINE2], safe.w * 0.96, safe.h * 0.27);
  const line1Y = safe.y + safe.h * 0.03 + head * 0.82;
  const line2Y = line1Y + head * 1.18;
  const phoneTop = line2Y + head * 0.24 + safe.h * 0.10;

  // 아래로 10% 흘려 보낸다 — 어차피 칸마다 잘린다
  let centerH = H * 1.10 - phoneTop;
  centerH = Math.min(centerH, (safe.w * 0.70) / PHONE_RATIO);
  const centerW = centerH * PHONE_RATIO;

  return {
    text: { anchor: 'middle', x: cx, head, line1Y, line2Y },
    phones: phoneRow({ cx, top: phoneTop, centerH, centerW, sideScale, dx }),
  };
}

/** 가운데 한 대 + 양옆 두 대. 겹침 순서가 그린 순서다. */
function phoneRow({ cx, top, centerH, centerW, sideScale, dx }) {
  const sideH = centerH * sideScale;
  const sideW = centerW * sideScale;
  const sideTop = top + (centerH - sideH) * 0.55;
  return [
    { img: SHOTS.left, w: sideW, h: sideH, x: cx - centerW * dx - sideW / 2, y: sideTop },
    { img: SHOTS.right, w: sideW, h: sideH, x: cx + centerW * dx - sideW / 2, y: sideTop },
    { img: SHOTS.center, w: centerW, h: centerH, x: cx - centerW / 2, y: top },
  ];
}

/** 배경 · 그림자 · 베젤 · 문구 — 스크린샷을 뺀 전부 */
function backgroundSvg({ W, H, safe }, L) {
  const t = L.text;
  // safe area 가 캔버스 가운데 일부뿐이라 바깥은 반드시 빈다. 애플의 지침이
  // "배경은 캔버스 전체로 펼친다" 이므로, 폰 뒤에서 퍼지는 빛으로 그 여백을 채운다.
  const group = L.phones[2]; // 가운데 폰
  const haloX = group.x + group.w / 2;
  const haloY = group.y + group.h * 0.18;
  const haloR = Math.max(W, H) * 0.62;

  const bezels = L.phones
    .map(
      (p) => `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.w * 0.125}"
                    fill="${BEZEL}" filter="url(#shadow)"/>`,
    )
    .join('\n    ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${BRAND}"/>
      <stop offset="1" stop-color="${BRAND_DEEP}"/>
    </linearGradient>
    <radialGradient id="halo" gradientUnits="userSpaceOnUse"
                    cx="${haloX}" cy="${haloY}" r="${haloR}">
      <stop offset="0" stop-color="#9fc4ff" stop-opacity="0.34"/>
      <stop offset="0.45" stop-color="#6f9ff0" stop-opacity="0.14"/>
      <stop offset="1" stop-color="#0f2a63" stop-opacity="0.18"/>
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
  <rect width="${W}" height="${H}" fill="url(#halo)"/>

  <g>
    ${bezels}
  </g>

  <g font-family="${FONT}" font-weight="700" fill="${WHITE}" text-anchor="${t.anchor}">
    <text x="${t.x}" y="${t.line1Y}" font-size="${t.head}">${LINE1}</text>
    <text x="${t.x}" y="${t.line2Y}" font-size="${t.head}">${LINE2}</text>
  </g>
</svg>`;
}

/** 스크린샷을 폰 화면 크기로 줄이고 모서리를 둥글린다. */
async function screenLayer(file, screenW, screenH) {
  const w = Math.round(screenW);
  const h = Math.round(screenH);
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
       <rect width="${w}" height="${h}" rx="${w * 0.095}" fill="#fff"/>
     </svg>`,
  );
  return sharp(join(SRC, file))
    .resize(w, h, { fit: 'cover', kernel: 'lanczos3' })
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

/** safe area 안에 문구가 다 들어갔는지 — 하나라도 넘으면 멈춘다. */
function assertTextInSafeArea(target, L) {
  const { safe } = target;
  const t = L.text;
  const w = Math.max(textWidth(LINE1, t.head), textWidth(LINE2, t.head));
  const left = t.anchor === 'middle' ? t.x - w / 2 : t.x;
  const top = t.line1Y - t.head * 0.82;
  const bottom = t.line2Y + t.head * 0.24;
  const over =
    left < safe.x - 1 ||
    left + w > safe.x + safe.w + 1 ||
    top < safe.y - 1 ||
    bottom > safe.y + safe.h + 1;
  if (over) {
    throw new Error(
      `${target.file}: 문구가 safe area 를 벗어난다 — ` +
        `글자 [${Math.round(left)},${Math.round(top)}]~[${Math.round(left + w)},${Math.round(bottom)}] / ` +
        `safe [${safe.x},${safe.y}]~[${safe.x + safe.w},${safe.y + safe.h}]`,
    );
  }
  return { left, top, w, h: bottom - top };
}

async function build(target) {
  const { file, W, H, safe, note } = target;
  const L = layout(target);
  const box = assertTextInSafeArea(target, L);

  const base = await sharp(Buffer.from(backgroundSvg(target, L))).png().toBuffer();

  const layers = [];
  for (const p of L.phones) {
    const inset = p.w * 0.026;
    const sw = p.w - inset * 2;
    if (sw > SRC_WIDTH) {
      throw new Error(`${file}: 화면 폭 ${Math.round(sw)}px 가 원본 ${SRC_WIDTH}px 보다 크다 (확대 금지)`);
    }
    layers.push({
      input: await screenLayer(p.img, sw, p.h - inset * 2),
      left: Math.round(p.x + inset),
      top: Math.round(p.y + inset),
    });
  }

  // 평탄화는 **따로** 돌린다. sharp 는 composite 를 파이프라인 끝에서 적용하므로
  // 같은 체인의 `.flatten()` 은 합성보다 먼저 실행돼 알파가 다시 붙는다.
  const composed = await sharp(base).composite(layers).png().toBuffer();
  const out = join(outDir, `${file}.png`);
  await sharp(composed)
    .flatten({ background: BRAND_DEEP })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(out);

  const m = await sharp(out).metadata();
  const ok = m.width === W && m.height === H && !m.hasAlpha;
  const bytes = (await sharp(out).toBuffer()).length;
  console.log(
    `  ${ok ? '✓' : '✗'} ${(file + '.png').padEnd(26)} ${m.width}×${m.height}  ` +
      `알파 ${m.hasAlpha ? '있음(문제)' : '없음'}  ${(bytes / 1024 / 1024).toFixed(2)} MB  ` +
      `글자 ${Math.round(L.text.head)}px(높이의 ${((L.text.head / H) * 100).toFixed(1)}%)  — ${note}`,
  );
  if (!ok) process.exitCode = 1;

  if (check) {
    const dir = join(outDir, '_check');
    mkdirSync(dir, { recursive: true });
    const overlay = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
         <rect x="${safe.x}" y="${safe.y}" width="${safe.w}" height="${safe.h}"
               fill="none" stroke="#ff2d55" stroke-width="${H * 0.004}" stroke-dasharray="${H * 0.02} ${H * 0.012}"/>
         <rect x="${box.left}" y="${box.top}" width="${box.w}" height="${box.h}"
               fill="none" stroke="#32d74b" stroke-width="${H * 0.0025}"/>
       </svg>`,
    );
    await sharp(out).composite([{ input: overlay }]).png().toFile(join(dir, `${file}.png`));
  }
}

/* ── 실행 ── */
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) {
  if (/\.png$/.test(f)) rmSync(join(outDir, f));
}
rmSync(join(outDir, '_check'), { recursive: true, force: true });

for (const t of TARGETS) await build(t);

writeFileSync(
  join(outDir, 'README.md'),
  `# App Store Creative Assets (헤더 / 검색 결과)

\`node scripts/make-store-banners.mjs\` 로 만든다. **손으로 고치지 않는다** — 다시 돌리면 덮인다.
\`--check\` 를 붙이면 safe area 를 그린 점검본이 \`_check/\` 에 생긴다 (업로드용 아님 · 커밋 안 함).

| 올릴 곳 | 파일 | 해상도 |
|---|---|---|
| **헤더 + 검색 결과 (공용)** | \`universal-5244x2950.png\` | 5244×2950 (16:9) |
| 제품 페이지 헤더 전용 | \`header-3840x1646.png\` | 3840×1646 (21:9) |
| 검색 결과 전용 | \`search-3840x2560.png\` | 3840×2560 (3:2) |
| 검색 결과 전용 (최소) | \`search-1920x1280.png\` | 1920×1280 (3:2) |

**Universal 한 장이면 두 칸이 다 된다** — 애플이 칸마다 잘라 쓴다. 칸별로 다르게 보이길
원할 때만 전용 파일을 쓴다.

## 지키고 있는 것

- 문구는 애플이 고시한 **art safe area** 안에 둔다 (스크립트가 넘으면 멈춘다).
  폰은 그 바깥까지 크게 둔다 — 애플이 말하는 *auxiliary art* 다.
- 알파 채널 없음 (애플: "Images can't include alpha channels or transparencies").
- 가격·할인·URL·저작권 기호·타 플랫폼 로고·Editors' Choice 류를 넣지 않는다.
- 스크린샷을 확대하지 않는다 (원본 1320px 폭을 넘으면 멈춘다).

재료는 \`deploy/ios/screenshots/\` 다. 그 화면을 다시 찍으면 이 스크립트도 다시 돌린다.
`,
);
console.log(`\n${outDir}`);
