import { oklchToHex } from './contrast';

/**
 * 일정 종류별 색. 지도 핀과 목록 번호 배지가 **같은 색**을 써야 "지도의 3번" 과
 * "목록의 3번" 이 이어진다.
 *
 * 전에는 `map-board.tsx` 안에 hex 6개가 박혀 있었다. 두 가지가 문제였다:
 *
 * 1. **흰 글자가 안 읽혔다.** 배지는 색 위에 흰 번호를 올리는데, 6색 중 5색이 AA 미달이었다
 *    (`#10b981` 2.54:1, `#0ea5e9` 2.77:1, `#f97316` 2.80:1 …). 색을 눈으로 고르면
 *    "선명하고 예쁜" 쪽을 고르게 되고, 선명한 색은 대개 밝아서 흰 글자를 죽인다.
 * 2. 토큰 체계 밖이라 다크 모드 대응이 없었다.
 *
 * 그래서 **명도·채도를 고정하고 색상(hue)만 돌린다** — 아바타 색과 같은 방식이다
 * (`avatar-color.ts`). 명도가 전부 같으므로 **어느 색이 걸려도 흰 번호가 같은 무게로 읽힌다.**
 * 테마가 바뀌어도 그대로 둔다: 지도 타일은 다크 모드가 없고, 지도와 목록이 서로 다른 색이면
 * 둘을 잇는다는 목적 자체가 깨진다.
 */

/** 흰 글자가 AA 를 넘는 명도. `kind-color.test.ts` 가 6색 전부를 확인한다. */
const KIND_LIGHTNESS = 0.5;
const KIND_CHROMA = 0.15;

/**
 * 색상(hue)만 다르다. 브랜드(240)·보낼돈(25)과 겹치지 않게 띄웠다 —
 * 겹치면 "핀 색" 과 "상태 색" 이 같은 의미로 읽힌다.
 */
const KIND_HUE = {
  move: 285, // 보라
  stay: 200, // 청록
  eat: 55, // 주황
  see: 150, // 초록
  play: 330, // 자홍
  etc: 250, // 회청 (아래에서 채도를 낮춘다)
} as const;

export type Kind = keyof typeof KIND_HUE;

/** `etc` 는 "분류되지 않음" 이므로 채도를 낮춰 **의미 없는 색**으로 보이게 한다. */
const ETC_CHROMA = 0.03;

function pin(kind: Kind): string {
  return oklchToHex({
    l: KIND_LIGHTNESS,
    c: kind === 'etc' ? ETC_CHROMA : KIND_CHROMA,
    h: KIND_HUE[kind],
  });
}

/** 키를 넓은 `string` 으로 두지 않는다 — 그러면 오타가 조용히 `etc` 로 떨어진다. */
export const KIND_COLOR: Record<Kind, string> = {
  move: pin('move'),
  stay: pin('stay'),
  eat: pin('eat'),
  see: pin('see'),
  play: pin('play'),
  etc: pin('etc'),
};

/** 경로선. 핀보다 뒤로 물러나야 해서 채도를 낮추고 한 단계 밝힌다. */
export const ROUTE_COLOR = oklchToHex({ l: 0.55, c: 0.09, h: 240 });

/** DB 에서 오는 `kind` 는 넓은 `string` 이다 — 모르는 값은 `etc` 로 떨어뜨린다. */
export function kindColor(kind: string): string {
  return KIND_COLOR[kind as Kind] ?? KIND_COLOR.etc;
}

/** 검사용 — 테스트가 명도·채도 전제를 직접 확인할 수 있게 내보낸다. */
export const KIND_COLOR_SPEC = { KIND_LIGHTNESS, KIND_CHROMA, ETC_CHROMA, KIND_HUE };
