/*
 * ─────────────────────────────── 보안 헤더 (검토 R4) ───────────────────────────────
 *
 * 검토 전에는 `nosniff`·`Referrer-Policy`·`X-Frame-Options` 만 있었다.
 * CSP·HSTS·Permissions-Policy 가 없었고, 그 셋이 여기서 붙는다.
 *
 * ## CSP 를 왜 **두 개**로 나눠 붙이는가
 *
 * 이 앱에는 인라인 `<script>` 가 있다(`layout.tsx` 의 테마 선점·설치 프롬프트). 게다가
 * Next App Router 는 RSC 페이로드를 **자기 인라인 스크립트**로 심는다. 그 둘을 nonce 로
 * 덮으려면 요청마다 값이 달라야 하고, 그러면 미들웨어가 필요하다 — 미들웨어를 켜면
 * Edge 런타임이 켜지고 `instrumentation.ts` 의 `web-push`(node `https`)가 빌드되지 않는다
 * (`server/auth.ts` 의 `requireMemberPage` 주석에 같은 이유가 적혀 있다. NAS 는 node 18 고정).
 *
 * 그래서 **지금 확실히 켤 수 있는 것만 강제**하고, 스크립트 쪽은 관측부터 한다.
 *
 *  1. 강제(`Content-Security-Policy`) — `script-src` 를 **넣지 않는다.** 넣지 않은 지시어는
 *     검사되지 않으므로 인라인 스크립트가 깨지지 않는다. 대신 아래 넷은 그 자체로 실제
 *     공격 경로를 닫는다.
 *       `base-uri`       : 주입된 `<base>` 로 모든 상대 경로를 남의 서버로 돌리는 공격
 *       `object-src`     : `<object>`/`<embed>` 플러그인 실행
 *       `frame-ancestors`: 클릭재킹 (`X-Frame-Options` 와 같은 뜻, 이쪽이 현행 표준)
 *       `form-action`    : XSS 가 폼의 전송 대상을 남의 서버로 바꿔 입력값을 빼가는 경로
 *  2. 관측(`Content-Security-Policy-Report-Only`) — 나중에 강제하고 싶은 **전체 정책**.
 *     위반해도 막지 않고 브라우저 콘솔에만 남는다. 계획서 P2 의 "report-only 를 먼저" 가 이것이다.
 *     여기서 위반 0 을 확인한 뒤에야 강제 쪽으로 옮긴다 — 순서를 바꾸면 지도가 조용히 죽는다.
 *
 * 허용 호스트는 **실제로 부르는 곳만** 적는다. 외부 API(날씨·길찾기·장소)는 전부 서버가
 * 대신 부르므로 브라우저는 우리 출처 외에 카카오만 본다.
 *   `dapi.kakao.com`   지도 SDK 로더 (`lib/kakao-map-sdk.ts`)
 *   `*.daumcdn.net`    지도 SDK 가 **다시 받아오는** 하위 스크립트·UI 이미지
 *   `*.kakaocdn.net`   지도 SDK 본체(`t1`)·지도 타일(`mts`)·프로필 사진(`k`, `img1`)
 *
 * **왜 `*.kakaocdn.net` 으로 넓혔는가** (2026-12-10). 전에는 `t1.kakaocdn.net` 하나만 적혀
 * 있었다. 그런데 브라우저가 실제로 부르는 kakaocdn 호스트는 넷이다 —
 *   `mts.kakaocdn.net`   지도 타일. **한 화면에 20~30장**, 확대·이동할 때마다 또 받는다
 *   `k.kakaocdn.net`     카카오 프로필 원본 (멤버 아바타)
 *   `img1.kakaocdn.net`  카카오 프로필 썸네일 (`/thumb/R640x640...`)
 * 셋이 빠져 있어서 Report-Only 가 이들을 전부 위반으로 찍었다. 지도를 한 번 열면 콘솔에
 * `[Report Only] Refused to load the image ...` 가 수십 줄 쌓여, **진짜 오류가 묻힌다** —
 * 관측용 정책의 목적이 바로 그 반대다. 호스트별로 넷을 나열하는 대신 와일드카드를 쓴다:
 * 카카오는 타일 서버를 예고 없이 늘리고(`mts1`, `mts2` …), 그때마다 또 같은 일이 난다.
 *
 * 와일드카드가 느슨해 보이지만 `*.kakaocdn.net` 은 **이미지·스크립트 CDN 한 도메인**이고,
 * 여기에 올릴 수 있는 사람은 카카오뿐이다. 반면 얻는 것은 "위반 0" 이라는 신호다.
 */
const KAKAO_SCRIPT = 'https://dapi.kakao.com https://*.daumcdn.net https://*.kakaocdn.net';
const KAKAO_ASSET = 'https://*.daumcdn.net https://*.kakaocdn.net';

/**
 * 네이버·구글 프로필 사진 호스트 (0024).
 *
 * 이 둘은 **이미지뿐**이다 — 스크립트도 `connect-src` 도 아니다. 네이버·구글 로그인은
 * 전부 서버가 돌리고(`server/oauth.ts`), 브라우저가 그 도메인에 직접 가는 일은 멤버
 * 아바타 `<img>` 하나다.
 *   `*.pstatic.net`          네이버 프로필 (`phinf.pstatic.net`, `ssl.pstatic.net`)
 *   `lh3.googleusercontent.com`  구글 프로필
 *
 * 구글은 와일드카드를 쓰지 않는다 — `*.googleusercontent.com` 은 **사용자가 올린 콘텐츠**가
 * 사는 도메인이라 범위가 지나치게 넓다. 프로필 사진은 `lh3`(때로 `lh4`~`lh6`)에서 오는데,
 * 리포트에 다른 호스트가 찍히면 그때 그 호스트를 더한다. 카카오 CDN 에 와일드카드를 쓴
 * 판단(위 주석)과 다른 이유는 도메인의 성격이 다르기 때문이다.
 */
const SOCIAL_AVATAR = 'https://*.pstatic.net https://lh3.googleusercontent.com';

/** 지금 **강제**하는 정책 — `script-src` 없음(위 주석 1번) */
const CSP_ENFORCED = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

/** 나중에 강제하고 싶은 **전체** 정책 — 지금은 관측만 한다 (위 주석 2번) */
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  /**
   * `'unsafe-inline'` 이 아직 들어 있다. 빼는 것이 목표지만, 빼면 Next 의 RSC 인라인
   * 스크립트까지 위반으로 잡혀 리포트가 전부 소음이 된다 — nonce 를 붙일 수 있게 되면
   * 그때 뺀다. 지금도 **외부 스크립트 주입**은 이 목록으로 막힌다.
   *
   * `'unsafe-eval'` 은 **지도 SDK 때문에** 들어 있다. `t1.kakaocdn.net/mapjsapi/js/main/
   * 4.5.31/kakao.js:59` 가 모듈을 `eval` 로 평가한다 — 우리 코드가 아니고 끌 수 있는
   * 옵션도 없다. 빼 두면 지도 탭을 열 때마다 위반이 한 줄 찍히는데, **고칠 수 없는 경고는
   * 결국 아무도 안 본다.** 나중에 강제로 옮길 때도 어차피 필요한 값이라, 지금 정확하게
   * 적어 둔다.
   *
   * 지금 강제되는 정책에는 `script-src` 자체가 없다 — 즉 이 줄은 **오늘 막히던 것을
   * 푸는 변경이 아니다.** 앞으로 강제할 정책의 모습을 사실대로 적는 것뿐이다.
   */
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${KAKAO_SCRIPT}`,
  // Tailwind 가 만드는 스타일과 지도 SDK 의 인라인 스타일 때문에 필요하다
  "style-src 'self' 'unsafe-inline'",
  // 프로필 사진은 카카오·네이버·구글이 호스팅하고, 지도 타일·QR 은 data:/blob: 으로 그린다
  `img-src 'self' data: blob: ${KAKAO_ASSET} ${SOCIAL_AVATAR}`,
  `connect-src 'self' https://dapi.kakao.com ${KAKAO_ASSET}`,
  "font-src 'self' data:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'self'",
  "frame-src 'none'",
  'upgrade-insecure-requests',
].join('; ');

/**
 * 쓰지 않는 기능은 **끈다.** 이 앱은 카메라·마이크·위치·결제·센서를 전혀 쓰지 않는다
 * (`navigator.geolocation` 사용처 0건). XSS 가 들어와도 권한 프롬프트를 띄울 수 없게 한다.
 */
const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'payment=()',
  'usb=()',
  'interest-cohort=()',
].join(', ');

/**
 * HSTS — **`preload` 는 넣지 않는다.** preload 목록은 한 번 들어가면 빼는 데 몇 달이 걸리고,
 * `includeSubDomains` 와 묶여 `*.trip.d-hub.kr` 전체를 영구히 HTTPS 로 못박는다.
 * 1년(31536000)은 OWASP 권고값이고, 브라우저는 HTTP 응답에서는 이 헤더를 무시하므로
 * 로컬 개발(http://localhost)에는 영향이 없다.
 */
const HSTS = 'max-age=31536000; includeSubDomains';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // NAS는 npm이 없다. standalone 실행본만 올려 `node server.js` 로 띄운다.
  output: 'standalone',

  async headers() {
    return [
      {
        /**
         * **보안 헤더는 경로를 가리지 않는다.** 캐시 규칙(아래)과 분리한 이유가 이것이다 —
         * 예전에는 한 규칙에 묶여 있어서, `no-store` 를 피하려고 제외한 `_next/static`·
         * `manifest`·`.well-known` 이 `nosniff` 까지 함께 잃고 있었다.
         *
         * 두 규칙이 같은 키를 쓰지 않게 나눈다. Next 는 일치하는 규칙의 헤더를 **모두**
         * 붙이므로, 같은 키가 양쪽에 있으면 응답에 중복으로 나간다.
         */
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // `frame-ancestors` 와 겹치지만, 구형 브라우저는 CSP 쪽을 모른다 → 둘 다 둔다
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: CSP_ENFORCED },
          { key: 'Content-Security-Policy-Report-Only', value: CSP_REPORT_ONLY },
          { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
          { key: 'Strict-Transport-Security', value: HSTS },
        ],
      },
      {
        /**
         * 인증이 걸린 응답이 Cloudflare 엣지에 캐시되면 타인 데이터가 노출된다.
         * 서버에서 한 번 더 못을 박는다 (계획서 9-4의 5번).
         *
         * `.well-known` 을 제외한다: Digital Asset Links 는 사용자별 응답이 아니고,
         * 크롬이 앱 실행마다 읽으므로 캐시가 허용돼야 한다. `no-store` 를 씌우면
         * TWA 검증 요청이 매번 서버까지 온다.
         *
         * ## 공개 문서 네 개도 제외한다 (성능 검토 P7)
         *
         * `about` · `privacy` · `support` · `offline` 은 **로그인과 무관한 고정 문서**다.
         * 비공개 데이터가 한 글자도 없고, 스토어 심사와 앱 안 링크가 이 경로를 가리킨다.
         * 여기에 `no-store` 를 씌우면 같은 문서를 매번 서버까지 와서 받아 간다.
         *
         * `sw.js` 도 뺀다. 서비스 워커는 브라우저가 알아서 24시간마다 갱신을 확인하므로
         * `no-store` 가 없어도 업데이트가 막히지 않는다 — 지금은 방문마다 전체를 다시 받고 있다.
         *
         * **여기에 더할 때는 "로그인한 사람마다 내용이 달라지는가" 만 본다.**
         * 하나라도 달라지면 넣으면 안 된다. 그게 이 규칙의 전부다.
         */
        source:
          '/((?!_next/static|_next/image|icons|manifest|sw\\.js|offline|about|privacy|support|\\.well-known).*)',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
    ];
  },

  // Windows에서 빌드하고 리눅스(NAS)에서 실행한다. sharp 네이티브 의존을 피한다.
  images: { unoptimized: true },

  experimental: {
    /**
     * 서버 액션 바디 상한.
     *
     * **파일 업로드 경로는 아직 없다** (보안 검토 G-08). 전에는 여기에 "영수증 업로드는
     * 별도 Route Handler 사용" 이라고 적혀 있었는데 그 Route Handler 가 없었다.
     * 업로드는 보안 검토에서 늘 먼저 보는 표면이라, **"있다" 고 적힌 주석이 남아 있으면
     * 다음 검토가 없는 것을 찾느라 시간을 쓴다** — 실제로 그렇게 됐다.
     *
     * 그래서 지금 이 값은 "서버 액션은 폼 데이터만 받는다" 는 뜻일 뿐이다.
     * 업로드가 생기면 Route Handler 로 받고(서버 액션 바디로 받지 않는다) 상한은
     * 이 값이 아니라 그쪽에서 정한다.
     */
    serverActions: { bodySizeLimit: '1mb' },
  },
};

export default nextConfig;
