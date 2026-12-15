import { afterEach, describe, expect, it } from 'vitest';
import {
  CROSS_ORIGIN_BLOCKED,
  isCrossOriginMutation,
  isCrossOriginNavigation,
  rejectCrossOriginNavigation,
} from './origin-guard';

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

/**
 * 회귀 테스트 — `G-01` 의 재현 조건을 그대로 코드로 둔다.
 *
 * 고치기 전에는 `GET /api/auth/<프로바이더>/app-complete` 가 **아무 검사도 지나지 않았다.**
 * 남의 사이트가 로그인한 피해자를 그 주소로 보내면 공격자의 소셜 계정이 피해자 계정에
 * 붙었다. 아래 `true` 기대값은 전부 그때 `false` 였던 자리다.
 */
describe('isCrossOriginNavigation', () => {
  const nav = (headers: Record<string, string> = {}) =>
    req('GET', headers, `${SELF}/api/auth/google/app-complete?code=x&verifier=y`);

  describe('`GET` 이어도 본다 — 그게 위 함수와 다른 점이다', () => {
    it('cross-site 이동은 막는다', () => {
      expect(isCrossOriginNavigation(nav({ 'sec-fetch-site': 'cross-site' }))).toBe(true);
      // 대조: 메서드로 거르는 쪽은 같은 요청을 통과시킨다 (그래서 이 함수가 필요했다)
      expect(isCrossOriginMutation(nav({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    });

    it.each(['same-origin', 'same-site', 'none'])('%s 는 통과 — 앱의 정상 경로다', (site) => {
      expect(isCrossOriginNavigation(nav({ 'sec-fetch-site': site }))).toBe(false);
    });
  });

  describe('Referer 폴백 — `Origin` 은 top-level 이동에 붙지 않는다', () => {
    it('남의 페이지에서 온 이동은 막는다', () => {
      expect(isCrossOriginNavigation(nav({ referer: 'https://evil.test/bait' }))).toBe(true);
    });

    it('우리 화면에서 온 이동은 통과', () => {
      expect(isCrossOriginNavigation(nav({ referer: `${SELF}/login` }))).toBe(false);
    });

    it('대소문자가 달라도 같은 출처로 본다', () => {
      expect(isCrossOriginNavigation(nav({ referer: 'https://TRIP.D-HUB.KR/login' }))).toBe(
        false,
      );
    });

    it('Sec-Fetch-Site 가 있으면 Referer 는 보지 않는다', () => {
      // 브라우저가 붙이는 값이 더 믿을 만하다 — Referer 는 정책으로 지워질 수 있다
      const r = nav({ 'sec-fetch-site': 'same-origin', referer: 'https://evil.test/bait' });
      expect(isCrossOriginNavigation(r)).toBe(false);
    });

    it('파싱되지 않는 Referer 는 판단 근거로 쓰지 않는다', () => {
      expect(isCrossOriginNavigation(nav({ referer: 'not a url' }))).toBe(false);
    });
  });

  describe('헤더가 둘 다 없으면 통과 — 구형 웹뷰의 정상 로그인을 끊지 않는다', () => {
    /**
     * iOS 16.3 이하 WKWebView 는 `Sec-Fetch-Site` 를 보내지 않고, 앱이 주소를 직접 열면
     * `Referer` 도 없다. 여기서 막으면 그 기기의 **소셜 로그인이 전부 실패한다.**
     * 이 구간에 남는 틈은 `origin-guard.ts` 주석에 적어 두었다.
     */
    it('아무 헤더도 없으면 통과', () => {
      expect(isCrossOriginNavigation(nav())).toBe(false);
    });
  });

  describe('rejectCrossOriginNavigation — 403 을 만든다', () => {
    it('통과해야 하는 요청에는 null 을 준다 (라우트가 그대로 진행한다)', () => {
      expect(rejectCrossOriginNavigation(nav({ 'sec-fetch-site': 'none' }))).toBeNull();
    });

    it('막을 요청에는 403 과 읽을 수 있는 본문을 준다', async () => {
      const res = rejectCrossOriginNavigation(nav({ 'sec-fetch-site': 'cross-site' }));
      expect(res).not.toBeNull();
      expect(res!.status).toBe(403);
      // 웹뷰 주소창 이동이라 화면에 그대로 보인다 — JSON 이면 중괄호가 보인다
      expect(res!.headers.get('content-type')).toContain('text/plain');
      expect(res!.headers.get('cache-control')).toBe('no-store');
      await expect(res!.text()).resolves.toBe(CROSS_ORIGIN_BLOCKED);
    });
  });
});
