import { describe, expect, it } from 'vitest';

/**
 * `next.config.mjs` 의 보안 헤더가 **실제로 붙는지** 확인한다 (보안 검토 R4).
 *
 * 설정 파일은 테스트가 없으면 조용히 되돌아간다 — 누가 리팩터링하다 한 줄을 지워도
 * 빌드도 타입검사도 통과하고, 헤더가 사라진 사실은 배포 후 브라우저에서만 보인다.
 *
 * `.mjs` 라 타입 선언이 없다 — `src/types/next-config.d.ts` 가 `headers()` 한 함수만 선언한다.
 */
const nextConfig = (await import('../../next.config.mjs')).default;
const rules = await nextConfig.headers();

/** 경로를 가리지 않는 규칙 — 보안 헤더는 전부 여기 있어야 한다 */
const universal = rules.find((r) => r.source === '/:path*');
const valueOf = (key: string) =>
  universal?.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;

describe('보안 헤더', () => {
  it('보안 헤더 규칙은 모든 경로에 걸린다', () => {
    // 캐시 규칙이 `_next/static` 등을 제외하고 있어서, 거기 묶여 있으면 정적 응답이 헤더를 잃는다
    expect(universal).toBeDefined();
  });

  it.each([
    'X-Content-Type-Options',
    'Referrer-Policy',
    'X-Frame-Options',
    'Content-Security-Policy',
    'Content-Security-Policy-Report-Only',
    'Permissions-Policy',
    'Strict-Transport-Security',
  ])('%s 가 있다', (key) => {
    expect(valueOf(key)).toBeTruthy();
  });

  describe('강제 CSP', () => {
    const csp = () => valueOf('Content-Security-Policy') ?? '';

    it.each(["base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'"])(
      '%s 를 강제한다',
      (directive) => {
        expect(csp()).toContain(directive);
      },
    );

    /**
     * **`script-src` 를 강제 정책에 넣으면 앱이 깨진다.** nonce 를 붙일 수 없는 상태라
     * (`next.config.mjs` 상단 주석 참고) Next 의 RSC 인라인 스크립트가 전부 차단된다.
     * 넣고 싶어지면 먼저 Report-Only 에서 위반 0 을 확인하고 미들웨어 문제를 풀어야 한다.
     */
    it('script-src 는 강제하지 않는다 (nonce 가 없다)', () => {
      expect(csp()).not.toContain('script-src');
    });
  });

  describe('관측용 CSP (Report-Only)', () => {
    const csp = () => valueOf('Content-Security-Policy-Report-Only') ?? '';

    it("default-src 'self' 로 시작한다", () => {
      expect(csp()).toContain("default-src 'self'");
    });

    it.each([
      ['지도 SDK 로더', 'https://dapi.kakao.com'],
      ['지도 하위 자산', 'https://t1.daumcdn.net'],
      ['카카오톡 공유 SDK', 'https://t1.kakaocdn.net'],
    ])('%s(%s)를 허용한다', (_label, host) => {
      expect(csp()).toContain(host);
    });

    it('우리가 부르지 않는 호스트는 들어 있지 않다', () => {
      // 외부 API(날씨·길찾기·장소)는 전부 서버가 대신 부른다 — 브라우저는 보지 않는다
      for (const host of ['api.open-meteo.com', 'apihub.kma.go.kr', 'kapi.kakao.com']) {
        expect(csp()).not.toContain(host);
      }
    });
  });

  describe('Permissions-Policy', () => {
    it.each(['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()'])(
      '%s — 쓰지 않는 기능은 끈다',
      (feature) => {
        expect(valueOf('Permissions-Policy')).toContain(feature);
      },
    );
  });

  describe('HSTS', () => {
    it('1년 + includeSubDomains', () => {
      expect(valueOf('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains');
    });

    /** preload 는 되돌리는 데 몇 달이 걸린다 — 넣기로 결정하기 전에는 들어가면 안 된다 */
    it('preload 는 넣지 않는다', () => {
      expect(valueOf('Strict-Transport-Security')).not.toContain('preload');
    });
  });

  describe('캐시 규칙은 보안 헤더와 분리돼 있다', () => {
    const cache = rules.find((r) => r.source !== '/:path*');

    it('no-store 규칙은 캐시 헤더 하나만 담는다', () => {
      expect(cache?.headers.map((h) => h.key)).toEqual(['Cache-Control']);
    });

    it('두 규칙이 같은 헤더를 중복으로 붙이지 않는다', () => {
      const a = new Set(universal?.headers.map((h) => h.key.toLowerCase()));
      for (const h of cache?.headers ?? []) expect(a.has(h.key.toLowerCase())).toBe(false);
    });
  });
});
