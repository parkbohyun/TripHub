import { describe, expect, it } from 'vitest';
import { isStaleResponse, MIN_QUERY_LENGTH, placeQueryDecision } from './place-query';

const base = { value: '', searchOff: false, justPicked: null as string | null };

describe('placeQueryDecision', () => {
  it('두 글자 이상이면 검색한다', () => {
    expect(placeQueryDecision({ ...base, value: '도톤' })).toEqual({
      search: true,
      query: '도톤',
    });
  });

  it('앞뒤 공백을 다듬은 값으로 검색한다', () => {
    expect(placeQueryDecision({ ...base, value: '  이치란 라멘  ' })).toEqual({
      search: true,
      query: '이치란 라멘',
    });
  });

  it('공백을 뺀 길이가 기준 미만이면 검색하지 않는다', () => {
    for (const value of ['', ' ', '   ', '가', ' 가 ']) {
      expect(placeQueryDecision({ ...base, value }), value).toEqual({
        search: false,
        reason: 'too-short',
      });
    }
  });

  it('기준 길이는 2 다 (경계값)', () => {
    expect(MIN_QUERY_LENGTH).toBe(2);
    expect(placeQueryDecision({ ...base, value: '가' }).search).toBe(false);
    expect(placeQueryDecision({ ...base, value: '가나' }).search).toBe(true);
  });

  /**
   * 검색이 꺼진 뒤에도 계속 호출하면 503 을 무한히 받는다.
   * 길이가 충분해도, 방금 고른 값이어도 **무조건** 멈춘다.
   */
  it('검색이 꺼져 있으면 무조건 검색하지 않는다', () => {
    expect(placeQueryDecision({ ...base, value: '도톤보리', searchOff: true })).toEqual({
      search: false,
      reason: 'off',
    });
    expect(
      placeQueryDecision({ value: '가', searchOff: true, justPicked: '가' }),
    ).toEqual({ search: false, reason: 'off' });
  });

  /**
   * 장소를 고르면 입력값이 그 이름으로 바뀐다. 그걸로 다시 검색하면
   * 방금 닫은 결과 목록이 400ms 뒤에 다시 열린다.
   */
  it('방금 고른 이름 그대로면 검색하지 않는다', () => {
    expect(
      placeQueryDecision({ ...base, value: '이치란 라멘 도톤보리점', justPicked: '이치란 라멘 도톤보리점' }),
    ).toEqual({ search: false, reason: 'picked' });
  });

  it('고른 이름과 공백 차이만 있어도 같은 값으로 본다 (다시 검색하지 않는다)', () => {
    expect(
      placeQueryDecision({ ...base, value: '  오사카성  ', justPicked: '오사카성' }),
    ).toEqual({ search: false, reason: 'picked' });
  });

  it('고른 뒤 이름을 고치면 다시 검색한다', () => {
    expect(
      placeQueryDecision({ ...base, value: '오사카성 공원', justPicked: '오사카성' }),
    ).toEqual({ search: true, query: '오사카성 공원' });
  });

  it('고른 기록이 없으면(null) 같은 이름이라도 검색한다', () => {
    expect(placeQueryDecision({ ...base, value: '오사카성', justPicked: null })).toEqual({
      search: true,
      query: '오사카성',
    });
  });

  it('고른 이름을 지우면 too-short 로 떨어진다 (picked 로 막히지 않는다)', () => {
    expect(placeQueryDecision({ ...base, value: '', justPicked: '오사카성' })).toEqual({
      search: false,
      reason: 'too-short',
    });
  });
});

describe('isStaleResponse', () => {
  it('최신 순번과 다르면 낡은 응답이다', () => {
    expect(isStaleResponse(1, 2)).toBe(true);
    expect(isStaleResponse(2, 2)).toBe(false);
    // 순번이 앞선 응답도 버린다 (있을 수 없지만 방어적으로)
    expect(isStaleResponse(3, 2)).toBe(true);
  });
});
