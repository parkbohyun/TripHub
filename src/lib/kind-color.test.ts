import { describe, expect, it } from 'vitest';
import { contrastRatio, luminanceOfHex } from './contrast';
import { KIND_COLOR, kindColor, ROUTE_COLOR } from './kind-color';

/**
 * 이 테스트가 있는 이유: 전에 박혀 있던 hex 6색 중 **5색이 흰 글자와 AA 미달**이었다.
 * 지도 목록의 번호 배지(`1` `2` `3`)가 안 읽혔는데, 스크린샷으로는 잡히지 않았다 —
 * 작고, 색마다 다르고, 어느 종류가 걸릴지는 여행마다 다르기 때문이다.
 */

const WHITE = 1;
const AA_TEXT = 4.5;

describe('일정 종류 색', () => {
  it.each(Object.entries(KIND_COLOR))('%s 배지 위의 흰 번호가 AA 를 넘는다', (_kind, hex) => {
    expect(contrastRatio(WHITE, luminanceOfHex(hex))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('여섯 종류가 서로 다른 색이다', () => {
    expect(new Set(Object.values(KIND_COLOR)).size).toBe(6);
  });

  it('모르는 종류는 etc 색으로 떨어진다', () => {
    expect(kindColor('존재하지않음')).toBe(KIND_COLOR.etc);
    expect(kindColor('eat')).toBe(KIND_COLOR.eat);
  });

  it('카카오 지도 SDK 가 받는 형식(#RRGGBB)이다', () => {
    for (const hex of [...Object.values(KIND_COLOR), ROUTE_COLOR]) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
