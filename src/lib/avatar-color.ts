/**
 * 아바타 대체 색 (사진이 없을 때 이니셜 뒤에 깔리는 색).
 *
 * `ui.tsx` 안에 있던 걸 꺼냈다 — **검사할 수 있어야 하기 때문**이다.
 * 색상(hue)만 해시로 돌리므로 360가지가 나오는데, 그중 **하나라도** 흰 글자가 안 읽히면
 * 그 색을 배정받은 사람의 이니셜만 조용히 안 보인다. 눈으로는 못 잡는 종류의 실패다.
 * `contrast.test.ts` 가 360도를 전부 돌려 최악값을 확인한다.
 */

/** 명도·채도는 고정하고 hue 만 돌린다 — 그래야 어떤 색이 나와도 흰 글자가 같은 무게로 읽힌다. */
export const AVATAR_LIGHTNESS = 0.5;
export const AVATAR_CHROMA = 0.13;

/**
 * 키 → 색. userId 로 고정하므로 다시 열어도, 다른 멤버가 봐도 같은 색이다.
 * 무작위로 고르면 "그 파란 사람" 같은 기억이 매번 깨진다.
 */
export function avatarColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % 360;
  }
  return `oklch(${AVATAR_LIGHTNESS} ${AVATAR_CHROMA} ${hash})`;
}
