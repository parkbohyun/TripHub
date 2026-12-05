import { describe, expect, it } from 'vitest';
import {
  addRecent,
  parseRecent,
  RECENT_LIMIT,
  type RecentPlace,
  suggestQueries,
} from './recent-places';

const place = (name: string, lat = 35.1, lng = 135.5): RecentPlace => ({
  name,
  address: `${name} 주소`,
  category: '관광명소',
  lat,
  lng,
  url: `https://map.kakao.com/${name}`,
});

describe('addRecent', () => {
  it('맨 앞에 넣는다 (최근 것이 먼저 보여야 한다)', () => {
    const list = addRecent([place('A', 1, 1)], place('B', 2, 2));
    expect(list.map((p) => p.name)).toEqual(['B', 'A']);
  });

  it('같은 곳을 다시 고르면 중복으로 쌓지 않고 맨 앞으로 올린다', () => {
    const a = place('A', 1, 1);
    const b = place('B', 2, 2);
    const list = addRecent(addRecent([a], b), a);
    expect(list.map((p) => p.name)).toEqual(['A', 'B']);
    expect(list).toHaveLength(2);
  });

  /** 이름이 달라도 좌표가 같으면 같은 곳이다 — 카카오가 같은 장소를 다르게 적어주는 일이 있다 */
  it('좌표가 같으면 이름이 달라도 같은 곳으로 본다', () => {
    const list = addRecent([place('이치란 라멘', 34.6, 135.5)], place('이치란', 34.6, 135.5));
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe('이치란');
  });

  it('1m 넘게 떨어지면 다른 곳이다', () => {
    const list = addRecent([place('A', 34.6, 135.5)], place('B', 34.61, 135.5));
    expect(list).toHaveLength(2);
  });

  it(`${RECENT_LIMIT}개를 넘기지 않는다`, () => {
    let list: RecentPlace[] = [];
    for (let i = 0; i < RECENT_LIMIT + 4; i += 1) list = addRecent(list, place(`P${i}`, i, i));
    expect(list).toHaveLength(RECENT_LIMIT);
    // 가장 최근 것이 남고 오래된 것이 밀려난다
    expect(list[0]!.name).toBe(`P${RECENT_LIMIT + 3}`);
    expect(list.some((p) => p.name === 'P0')).toBe(false);
  });

  it('입력 배열을 바꾸지 않는다', () => {
    const original = [place('A', 1, 1)];
    addRecent(original, place('B', 2, 2));
    expect(original).toHaveLength(1);
  });
});

describe('parseRecent', () => {
  it('없으면 빈 배열', () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent('')).toEqual([]);
  });

  /** 깨진 값에서 예외가 나면 장소 검색 입력칸 전체가 렌더되지 않는다 */
  it('JSON 이 깨져도 던지지 않는다', () => {
    expect(parseRecent('{{{')).toEqual([]);
  });

  it('배열이 아니면 버린다', () => {
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('"문자열"')).toEqual([]);
  });

  it('정상 항목을 읽는다', () => {
    const raw = JSON.stringify([place('오사카성', 34.68, 135.52)]);
    const [p] = parseRecent(raw);
    expect(p?.name).toBe('오사카성');
    expect(p?.lat).toBe(34.68);
  });

  /** 좌표가 없는 항목은 눌러도 지도에 찍히지 않는다 → 애초에 넣지 않는다 */
  it('좌표가 숫자가 아닌 항목은 걸러낸다', () => {
    const raw = JSON.stringify([
      { name: '좌표없음', address: 'x', lat: '34.6', lng: 135.5 },
      { name: 'NaN', address: 'x', lat: Number.NaN, lng: 135.5 },
      place('정상', 34.6, 135.5),
    ]);
    expect(parseRecent(raw).map((p) => p.name)).toEqual(['정상']);
  });

  it('이름이 비었거나 없는 항목은 걸러낸다', () => {
    const raw = JSON.stringify([
      { name: '', lat: 1, lng: 1 },
      { name: '   ', lat: 1, lng: 1 },
      { lat: 1, lng: 1 },
      place('정상', 2, 2),
    ]);
    expect(parseRecent(raw).map((p) => p.name)).toEqual(['정상']);
  });

  it('주소·카테고리·링크가 없어도 읽는다 (빈 값으로 채운다)', () => {
    const raw = JSON.stringify([{ name: '최소', lat: 1, lng: 1 }]);
    const [p] = parseRecent(raw);
    expect(p).toEqual({ name: '최소', address: '', category: null, lat: 1, lng: 1, url: '' });
  });

  it('저장값이 많아도 상한까지만 읽는다', () => {
    const raw = JSON.stringify(
      Array.from({ length: 50 }, (_, i) => place(`P${i}`, i, i)),
    );
    expect(parseRecent(raw)).toHaveLength(RECENT_LIMIT);
  });

  it('객체가 아닌 항목이 섞여도 넘어간다', () => {
    const raw = JSON.stringify([null, 1, '문자', place('정상', 3, 3)]);
    expect(parseRecent(raw).map((p) => p.name)).toEqual(['정상']);
  });
});

describe('suggestQueries', () => {
  /**
   * 목적지를 붙이지 않으면 전국 아무 데나 나온다 — 오사카 여행 화면에서 서울 카페를
   * 추천하는 셈이다. 그건 도움이 아니라 잘못된 정보다.
   */
  it('목적지를 앞에 붙인다', () => {
    expect(suggestQueries('오사카')).toContain('오사카 맛집');
    expect(suggestQueries('오사카').every((q) => q.startsWith('오사카 '))).toBe(true);
  });

  it('목적지가 없으면 추천하지 않는다 — 지어내지 않는다', () => {
    expect(suggestQueries(null)).toEqual([]);
    expect(suggestQueries(undefined)).toEqual([]);
    expect(suggestQueries('')).toEqual([]);
    expect(suggestQueries('   ')).toEqual([]);
  });

  it('목적지 앞뒤 공백을 다듬는다', () => {
    expect(suggestQueries('  부산  ')[0]).toBe('부산 맛집');
  });
});
