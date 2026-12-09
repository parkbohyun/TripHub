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

/**
 * 정책 문자열의 한 지시어가 주어진 URL 을 **허용하는지** 판정한다.
 *
 * 호스트 문자열이 들어 있는지(`toContain`)만 보면 와일드카드를 넓히거나 좁힐 때 거짓 통과가
 * 난다 — `t1.kakaocdn.net` 은 `mts.kakaocdn.net` 을 허용하지 않는데도 "kakaocdn 이 있으니
 * 됐다" 로 보인다. 그래서 브라우저가 하는 일을 작게 흉내 낸다: 스킴·호스트만 비교하고
 * 포트·경로는 보지 않는다 (이 정책은 둘 다 쓰지 않는다).
 */
function allows(policy: string, directive: string, url: string): boolean {
  const found = policy.split('; ').find((d) => d.split(' ')[0] === directive);
  if (found === undefined) return false;
  const { protocol, hostname } = new URL(url);
  return found
    .split(' ')
    .slice(1)
    .some((source) => {
      if (!source.startsWith('https://')) return false;
      const pattern = source.slice('https://'.length);
      if (protocol !== 'https:') return false;
      if (!pattern.startsWith('*.')) return pattern === hostname;
      // `*.a.com` 은 `a.com` 자신이 아니라 **하위 도메인 하나 이상**을 가리킨다
      return hostname.endsWith(pattern.slice(1)) && hostname !== pattern.slice(2);
    });
}

/**
 * 판정기 자신의 시험. 이게 없으면 `allows()` 가 늘 `true` 를 주도록 망가져도 아래 테스트가
 * 전부 통과한다 — 두 번째 줄이 **이번에 실제로 났던 버그**다.
 */
describe('allows() — CSP 판정기', () => {
  const policy = "img-src 'self' data: https://t1.kakaocdn.net; script-src 'self'";

  it.each([
    ['허용된 호스트', 'img-src', 'https://t1.kakaocdn.net/a.png', true],
    ['형제 서브도메인은 안 된다', 'img-src', 'https://mts.kakaocdn.net/a.png', false],
    ['다른 도메인', 'img-src', 'https://evil.com/a.png', false],
    ['없는 지시어', 'font-src', 'https://t1.kakaocdn.net/a.woff', false],
    ['http 는 안 된다', 'img-src', 'http://t1.kakaocdn.net/a.png', false],
  ])('%s', (_label, directive, url, expected) => {
    expect(allows(policy, directive as string, url as string)).toBe(expected);
  });

  it('와일드카드는 하위 도메인만 덮고 루트 도메인은 덮지 않는다', () => {
    const wild = 'img-src https://*.kakaocdn.net';
    expect(allows(wild, 'img-src', 'https://mts.kakaocdn.net/a.png')).toBe(true);
    expect(allows(wild, 'img-src', 'https://kakaocdn.net/a.png')).toBe(false);
  });
});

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
      ['지도 SDK 로더', 'https://dapi.kakao.com/v2/maps/sdk.js'],
      ['지도 SDK 본체', 'https://t1.kakaocdn.net/mapjsapi/js/main/4.5.31/kakao.js'],
      ['지도 하위 라이브러리', 'https://t1.daumcdn.net/mapjsapi/js/libs/services/1.1.5/services.js'],
    ])('script-src 가 %s 를 허용한다', (_label, url) => {
      expect(allows(csp(), 'script-src', url)).toBe(true);
    });

    /**
     * 브라우저가 실제로 부르는데 정책에 빠져 있으면, Report-Only 는 그 요청마다 콘솔에 한 줄씩
     * 남긴다. 지도 타일은 화면당 20~30장이라 **진짜 오류가 그 아래로 밀려난다** (2026-12-10).
     * 아래 호스트는 전부 브라우저에서 직접 확인한 것이다.
     */
    it.each([
      ['지도 타일', 'https://mts.kakaocdn.net/api/v1/tile/PNGSD02/v27_ad33v/latest/5/484/247.png'],
      ['프로필 원본', 'https://k.kakaocdn.net/dn/abc/img_640x640.jpg'],
      ['프로필 썸네일', 'https://img1.kakaocdn.net/thumb/R640x640.q70/'],
      ['지도 SDK UI', 'https://t1.daumcdn.net/mapjsapi/images/2x/bg_tile.png'],
    ])('img-src 가 %s 를 덮는다', (_label, url) => {
      expect(allows(csp(), 'img-src', url)).toBe(true);
    });

    /**
     * 지도 SDK(`kakao.js`)가 모듈을 `eval` 로 평가한다. 우리가 끌 수 없고, 빼 두면 지도 탭을
     * 열 때마다 위반이 찍힌다 — `next.config.mjs` 의 `script-src` 주석 참고.
     */
    it("지도 SDK 를 위해 'unsafe-eval' 을 허용한다", () => {
      expect(csp()).toContain("'unsafe-eval'");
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
