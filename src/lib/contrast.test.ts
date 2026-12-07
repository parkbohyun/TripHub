import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AVATAR_CHROMA, AVATAR_LIGHTNESS } from './avatar-color';
import {
  contrastRatio,
  luminanceOf,
  luminanceOfHex,
  oklchToLinearRgb,
  type Oklch,
  parseThemeTokens,
  ratio,
} from './contrast';

/**
 * **토큰 자체를 검사한다.** 화면을 캡처해서 보는 게 아니라 `globals.css` 를 읽어 계산한다.
 *
 * 화면 캡처로는 안 되는 이유: 어떤 조합이 어느 화면에 등장하는지는 바뀐다. 다크 모드
 * `danger-solid` 버튼은 "되돌릴 수 없는 동작" 전용이라 스크린샷 16장 중 한 장에도 안 나왔는데,
 * 대비는 2.66:1 로 깨져 있었다. 조합을 **목록으로** 두면 화면에 안 나와도 잡힌다.
 */

const CSS = readFileSync(
  fileURLToPath(new URL('../app/globals.css', import.meta.url)),
  'utf8',
);
const { light, dark } = parseThemeTokens(CSS);
const THEMES = { 라이트: light, 다크: dark } as const;

/**
 * 없는 토큰을 조용히 건너뛰지 않는다. 이름을 바꾸거나 오타가 나면 검사가 **통과하는 쪽으로**
 * 사라지는데, 그게 이 테스트가 막으려는 바로 그 실패다.
 */
function token(tokens: Record<string, Oklch>, name: string): Oklch {
  const found = tokens[name];
  if (!found) throw new Error(`globals.css 에 ${name} 토큰이 없습니다`);
  return found;
}

/** 본문 글자 (WCAG AA). 버튼 라벨이 14~15px 이라 "큰 글자" 완화를 받을 수 없다. */
const AA_TEXT = 4.5;
/** 컨트롤 경계·상태 표시 (WCAG 1.4.11). 입력칸 테두리와 포커스 링이 여기 해당한다. */
const AA_NON_TEXT = 3;

/** 글자색 → 그 글자가 올라가는 바탕들 */
const TEXT_PAIRS: Array<[fg: string, backgrounds: string[]]> = [
  // 칠한 색 위의 글자. `--color-on-*` 이 따로 있는 이유가 여기다.
  ['--color-on-brand', ['--color-brand']],
  ['--color-on-minus', ['--color-minus']],
  ['--color-on-plus', ['--color-plus']],
  // 표면 위의 브랜드 글자 (링크, 활성 탭, 선택된 칩). 칠하는 브랜드색과 **다른 토큰**이다.
  ['--color-brand-ink', ['--color-card', '--color-surface', '--color-muted', '--color-brand-soft']],
  // 본문·보조
  ['--color-ink', ['--color-card', '--color-surface', '--color-muted']],
  ['--color-ink-soft', ['--color-card', '--color-surface', '--color-muted']],
  // 금액 — 받을 돈/보낼 돈을 색으로 먼저 읽게 하므로 색 자체가 정보다
  ['--color-plus', ['--color-card', '--color-surface', '--color-muted']],
  ['--color-minus', ['--color-card', '--color-surface', '--color-muted']],
];

/** 글자가 아닌데 보여야 하는 것 → 그 뒤의 바탕들 */
const NON_TEXT_PAIRS: Array<[fg: string, backgrounds: string[]]> = [
  // 입력칸·체크박스·토글의 테두리. **카드 테두리(`--color-line`)와 다른 토큰인 이유**:
  // 컨트롤 경계에는 3:1 이 요구되고, 카드 테두리에는 요구되지 않는다. 한 토큰으로 묶으면
  // 둘 중 하나는 반드시 틀린다 — 흰 카드 위에서 3:1 인 선은 중간 회색이라 너무 무겁다.
  ['--color-control-line', ['--color-card', '--color-surface']],
  // 포커스 링은 "지금 여기" 를 알리는 유일한 수단이다
  ['--color-focus', ['--color-card', '--color-surface', '--color-muted']],
];

describe('색 토큰 대비', () => {
  for (const [themeName, tokens] of Object.entries(THEMES)) {
    describe(themeName, () => {
      it.each(TEXT_PAIRS.flatMap(([fg, bgs]) => bgs.map((bg) => [fg, bg] as const)))(
        '%s on %s ≥ 4.5:1',
        (fg, bg) => {
          expect(ratio(token(tokens, fg), token(tokens, bg))).toBeGreaterThanOrEqual(AA_TEXT);
        },
      );

      it.each(NON_TEXT_PAIRS.flatMap(([fg, bgs]) => bgs.map((bg) => [fg, bg] as const)))(
        '%s on %s ≥ 3:1',
        (fg, bg) => {
          expect(ratio(token(tokens, fg), token(tokens, bg))).toBeGreaterThanOrEqual(AA_NON_TEXT);
        },
      );

      /**
       * 레이어 분리. 카드 경계에 3:1 을 요구하지 **않는다** — 그러면 중간 회색 테두리가 되고
       * 디자인이 무너진다. 대신 **독립적인 단서 두 개**(배경 차이 + 테두리)가 각각
       * 쓸 만한 값인지 본다. 전에는 배경 차이 1.03:1 + 테두리 1.31:1 + 그림자 ≈ 0 이라
       * 약한 단서 세 개가 겹쳐 있었고, 그래서 화면이 평평해 보였다.
       */
      it('카드와 페이지 배경이 구분된다', () => {
        const r = ratio(token(tokens, '--color-card'), token(tokens, '--color-surface'));
        expect(r).toBeGreaterThan(1.06);
      });

      it('카드 테두리가 카드 바탕과 구분된다', () => {
        const r = ratio(token(tokens, '--color-line'), token(tokens, '--color-card'));
        expect(r).toBeGreaterThan(1.5);
      });
    });
  }
});

describe('danger-outline 테두리 (투명도가 섞인 경계)', () => {
  /**
   * `danger-outline` 의 테두리는 `--color-minus/70` 이다. **토큰 그대로가 아니라 섞인 값**이라
   * 위의 짝 검사로는 안 잡힌다 — 그런데 이건 컨트롤 경계라 WCAG 1.4.11 의 3:1 대상이다
   * (`DESIGN.md` §1 "경계도 역할이 두 개다").
   *
   * 눈으로 고른 `/40` 은 **2.02:1** 이었다. 빨갛긴 한데 경계로서는 미달이고, 그 차이는
   * 화면을 봐서는 알 수 없다 — 투명도를 눈으로 고르면 매번 이렇게 된다.
   *
   * 버튼이 놓이는 바탕 셋(카드·페이지·muted)을 전부 본다. 버튼 자신은 `bg-(--color-card)` 라
   * 테두리 안쪽은 늘 카드지만, 바깥쪽은 어디에 놓느냐에 따라 달라진다.
   */
  const BORDER_ALPHA = 0.7;
  const BACKGROUNDS = ['--color-card', '--color-surface', '--color-muted'];

  /**
   * 투명한 색을 바탕 위에 올렸을 때의 실제 휘도.
   *
   * **합성은 sRGB 공간에서 일어난다** — 선형 RGB 에서 섞으면 브라우저가 그리는 것보다
   * 밝게 나와서 대비를 실제보다 후하게 계산한다. 그래서 감마를 씌워 섞고 다시 벗긴다.
   */
  function blendedLuminance(fg: Oklch, bg: Oklch, alpha: number): number {
    const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    const toLinear = (s: number) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    const front = oklchToLinearRgb(fg).map(toSrgb);
    const back = oklchToLinearRgb(bg).map(toSrgb);
    const [r = 0, g = 0, b = 0] = front.map((v, i) =>
      toLinear(v * alpha + (back[i] ?? 0) * (1 - alpha)),
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  for (const [themeName, tokens] of Object.entries(THEMES)) {
    it.each(BACKGROUNDS)(`${themeName}: --color-minus/70 테두리가 %s 위에서 3:1 이상`, (bg) => {
      const background = token(tokens, bg);
      const r = contrastRatio(
        blendedLuminance(token(tokens, '--color-minus'), background, BORDER_ALPHA),
        luminanceOf(background),
      );
      expect(r).toBeGreaterThanOrEqual(AA_NON_TEXT);
    });
  }
});

describe('아바타 대체 색', () => {
  /**
   * hue 는 이름 해시로 정해지므로 **어느 값이 나올지 고를 수 없다.** 360가지 전부에서
   * 흰 이니셜이 읽혀야 한다. 한 각도만 실패해도 그 색을 받은 사람의 이름만 안 보인다.
   */
  it('360개 색상 전부에서 흰 이니셜이 AA 를 넘는다', () => {
    const WHITE = { l: 1, c: 0, h: 0 };
    let worst = { ratio: Number.POSITIVE_INFINITY, hue: -1 };
    for (let hue = 0; hue < 360; hue += 1) {
      const r = ratio(WHITE, { l: AVATAR_LIGHTNESS, c: AVATAR_CHROMA, h: hue });
      if (r < worst.ratio) worst = { ratio: r, hue };
    }
    expect(worst.ratio, `최악 hue=${worst.hue}`).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('타사 브랜드 버튼 (토큰 밖 예외)', () => {
  /**
   * 카카오·토스는 **브랜드 가이드가 색을 지정**하므로 토큰으로 못 옮긴다.
   * 대신 지정된 조합이 접근성을 만족하는지는 확인해 둔다 — 만족하므로 예외로 남겨도 된다.
   */
  it('카카오 버튼 글자가 읽힌다', () => {
    const r = contrastRatio(luminanceOfHex('#191600'), luminanceOfHex('#FEE500'));
    expect(r).toBeGreaterThanOrEqual(AA_TEXT);
  });
});
