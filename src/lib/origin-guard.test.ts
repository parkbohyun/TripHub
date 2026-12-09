import { afterEach, describe, expect, it } from 'vitest';
import { isCrossOriginMutation } from './origin-guard';

/**
 * 회귀 테스트 — `R5` 수정의 재현 조건을 그대로 코드로 둔다.
 *
 * 고치기 전에는 **이 파일의 모든 `true` 기대값이 `false`** 였다. 즉 남의 사이트가 만든
 * `POST` 가 세션 쿠키를 달고 그대로 들어왔다.
 */
const SELF = 'https://trip.d-hub.kr';

function req(
  method: string,
  headers: Record<string, string> = {},
  url = `${SELF}/api/trips`,
): Request {
  return new Request(url, { method, headers: { host: 'trip.d-hub.kr', ...headers } });
}

afterEach(() => {
  delete process.env.APP_ORIGIN;
});

describe('isCrossOriginMutation', () => {
  describe('읽기 요청은 보지 않는다', () => {
    it.each(['GET', 'HEAD', 'OPTIONS'])('%s 은 교차 출처여도 통과', (method) => {
      expect(isCrossOriginMutation(req(method, { 'sec-fetch-site': 'cross-site' }))).toBe(
        false,
      );
    });
  });

  describe('Sec-Fetch-Site — 있으면 이것만 본다', () => {
    it('cross-site 는 막는다', () => {
      expect(isCrossOriginMutation(req('POST', { 'sec-fetch-site': 'cross-site' }))).toBe(true);
    });

    it.each(['same-origin', 'same-site', 'none'])('%s 는 통과', (site) => {
      expect(isCrossOriginMutation(req('POST', { 'sec-fetch-site': site }))).toBe(false);
    });

    it('Origin 이 남의 것이어도 Sec-Fetch-Site 가 same-origin 이면 통과', () => {
      // 브라우저가 붙이는 값이 더 믿을 만하다 — 스크립트가 덮어쓸 수 없다
      const r = req('POST', { 'sec-fetch-site': 'same-origin', origin: 'https://evil.test' });
      expect(isCrossOriginMutation(r)).toBe(false);
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s 도 전부 막힌다', (method) => {
      expect(isCrossOriginMutation(req(method, { 'sec-fetch-site': 'cross-site' }))).toBe(true);
    });
  });

  describe('Origin 폴백 — Sec-Fetch-Site 가 없는 브라우저', () => {
    it('남의 출처는 막는다', () => {
      expect(isCrossOriginMutation(req('POST', { origin: 'https://evil.test' }))).toBe(true);
    });

    it('같은 호스트는 통과', () => {
      expect(isCrossOriginMutation(req('POST', { origin: SELF }))).toBe(false);
    });

    it('대소문자가 달라도 같은 출처로 본다', () => {
      expect(isCrossOriginMutation(req('POST', { origin: 'https://TRIP.D-HUB.KR' }))).toBe(
        false,
      );
    });

    it('포트가 다르면 다른 출처다', () => {
      expect(isCrossOriginMutation(req('POST', { origin: 'https://trip.d-hub.kr:8443' }))).toBe(
        true,
      );
    });

    it('`null` 출처(sandbox iframe·data: 문서)는 막는다', () => {
      expect(isCrossOriginMutation(req('POST', { origin: 'null' }))).toBe(true);
    });

    it('X-Forwarded-Host 를 호스트로 쓴다 (프록시 뒤)', () => {
      const r = new Request('http://127.0.0.1:3040/api/trips', {
        method: 'POST',
        headers: { host: '127.0.0.1:3040', 'x-forwarded-host': 'trip.d-hub.kr', origin: SELF },
      });
      expect(isCrossOriginMutation(r)).toBe(false);
    });

    it('APP_ORIGIN 에 적힌 주소도 우리 출처로 본다', () => {
      process.env.APP_ORIGIN = 'https://trip.d-hub.kr/';
      const r = new Request('http://127.0.0.1:3040/api/trips', {
        method: 'POST',
        headers: { host: '127.0.0.1:3040', origin: SELF },
      });
      expect(isCrossOriginMutation(r)).toBe(false);
    });

    it('로컬 개발(localhost:3000)도 그대로 동작한다', () => {
      const r = new Request('http://localhost:3000/api/trips', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
      });
      expect(isCrossOriginMutation(r)).toBe(false);
    });
  });

  describe('브라우저가 아닌 클라이언트는 막지 않는다', () => {
    /**
     * 막으면 `scripts/smoke-e2e.mjs` 와 운영 점검이 전부 깨진다. 그리고 막을 이유도 없다 —
     * CSRF 는 **브라우저가 쿠키를 자동으로 붙이기 때문에** 성립하는 공격이고,
     * 그런 클라이언트는 이 두 헤더를 반드시 보낸다.
     */
    it('헤더가 둘 다 없으면 통과', () => {
      expect(isCrossOriginMutation(req('POST'))).toBe(false);
    });
  });
});
