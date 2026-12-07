/**
 * 색 대비 계산. **토큰 값을 눈으로 고르지 않기 위해** 있다.
 *
 * 이게 필요했던 이유: `--color-brand` 하나가 *칠하는 색* 과 *쓰는 색* 두 역할을 겸하고 있었다.
 * 다크에서 글자로 읽히게 밝혔더니(`oklch(0.74 …)`) 그 위의 흰 글자가 **2.27:1** 이 됐다 —
 * 주요 버튼(`+ 지출 입력`)이 사실상 안 읽혔는데, 색을 눈으로 고르는 한 아무도 알아채지 못한다.
 *
 * 그래서 토큰은 `globals.css` 에 그대로 두고(디자이너가 고치는 자리는 거기 하나여야 한다),
 * **검사만 코드로** 한다. `contrast.test.ts` 가 그 파일을 읽어 조합을 계산한다.
 */

export type Oklch = { l: number; c: number; h: number };

/** `oklch(0.58 0.15 240)` / `oklch(0.22 0.02 250 / 0.04)` → 값. 못 읽으면 null. */
export function parseOklch(input: string): Oklch | null {
  const m = /oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)/i.exec(input);
  if (!m) return null;
  const [, rawL = '0', rawC = '0', rawH = '0'] = m;
  // `50%` 표기도 받아둔다 — CSS 에서 둘 다 유효하다
  const l = rawL.endsWith('%') ? Number(rawL.slice(0, -1)) / 100 : Number(rawL);
  return { l, c: Number(rawC), h: Number(rawH) };
}

/**
 * OKLCH → 선형 sRGB. 변환 계수는 Björn Ottosson 의 원 정의 그대로다.
 *
 * 색역을 벗어난 값은 0~1 로 자른다. 브라우저도 같은 결과를 보여주므로,
 * **화면에 보이는 것** 기준으로 계산하려면 자르는 쪽이 맞다.
 */
export function oklchToLinearRgb({ l, c, h }: Oklch): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const lp = l + 0.3963377774 * a + 0.2158037573 * b;
  const mp = l - 0.1055613458 * a - 0.0638541728 * b;
  const sp = l - 0.0894841775 * a - 1.291485548 * b;

  const L = lp ** 3;
  const M = mp ** 3;
  const S = sp ** 3;

  const rgb: [number, number, number] = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return rgb.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
}

/**
 * OKLCH → `#RRGGBB`.
 *
 * 색을 OKLCH 로 **정의**하되 hex 로 **내보내야** 하는 자리가 있다: 카카오 지도 SDK 는
 * 마커·선 색을 문자열로 받고 CSS 변수를 읽지 못한다. 그런 자리에서도 색의 출처는
 * 한 곳이어야 하므로, 정의는 OKLCH 로 두고 여기서 변환한다.
 */
export function oklchToHex(color: Oklch): string {
  const channels = oklchToLinearRgb(color).map((v) => {
    // 선형 → sRGB 감마
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, s)) * 255);
  });
  return `#${channels.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG 상대 휘도. 이미 선형 RGB 라 감마 역변환은 필요 없다. */
export function luminanceOf(color: Oklch): number {
  const [r, g, b] = oklchToLinearRgb(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** `#RRGGBB` 상대 휘도. 타사 브랜드색(카카오·토스)처럼 OKLCH 로 못 적는 값에 쓴다. */
export function luminanceOfHex(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const [r = 0, g = 0, b = 0] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 대비비. 순서는 상관없다. */
export function contrastRatio(a: number, b: number): number {
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** 토큰 두 개의 대비비. */
export function ratio(fg: Oklch, bg: Oklch): number {
  return contrastRatio(luminanceOf(fg), luminanceOf(bg));
}

/**
 * `globals.css` 에서 테마별 `--color-*` 를 뽑는다.
 *
 * 라이트는 `@theme { … }`, 다크는 `:root[data-theme='dark'] { … }` 에 있고,
 * 다크는 **라이트를 덮어쓰는 방식**이라 라이트 값을 바탕에 깔고 위에 얹는다
 * (`globals.css` 주석의 설계 그대로다 — 덮어쓰지 않은 토큰은 라이트 값을 쓴다).
 */
export function parseThemeTokens(css: string): {
  light: Record<string, Oklch>;
  dark: Record<string, Oklch>;
} {
  /**
   * **주석을 먼저 지운다.** 안 지우면 조용히 틀린다: `globals.css` 머리말 주석이
   * `:root[data-theme='dark']` 를 설명하느라 그 문자열을 포함하고 있어서, 선택자를 그냥
   * 찾으면 주석에 먼저 걸리고 → 그 뒤의 첫 `{` 인 `@theme` 블록을 다크로 읽는다.
   * 그러면 다크 토큰 검사가 **라이트를 두 번 검사하고 통과**한다. 실제로 그렇게 통과했었다.
   */
  const source = stripComments(css);
  const light = collectColors(blockOf(source, '@theme'));
  const darkOverrides = collectColors(blockOf(source, ":root[data-theme='dark']"));
  if (Object.keys(darkOverrides).length === 0) {
    throw new Error('다크 테마 블록에서 색 토큰을 하나도 읽지 못했습니다 — 선택자가 바뀌었습니까?');
  }
  // 다크는 라이트를 **덮어쓰는** 방식이다. 덮어쓰지 않은 토큰은 라이트 값을 그대로 쓴다.
  return { light, dark: { ...light, ...darkOverrides } };
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 중괄호 짝을 세어 블록 본문을 자른다. 안에 중첩 블록이 있어도 안전하다. */
function blockOf(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`globals.css 에서 ${selector} 블록을 찾지 못했습니다`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error(`${selector} 블록이 닫히지 않았습니다`);
}

function collectColors(block: string): Record<string, Oklch> {
  const out: Record<string, Oklch> = {};
  for (const [, name, value] of block.matchAll(/(--color-[\w-]+)\s*:\s*([^;]+);/g)) {
    if (!name || !value) continue;
    const color = parseOklch(value);
    // 투명도가 붙은 그림자 변수 등은 색 토큰이 아니다 — 못 읽으면 조용히 건너뛴다
    if (color) out[name] = color;
  }
  return out;
}
