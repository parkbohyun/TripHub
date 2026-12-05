/** @type {import('next').NextConfig} */
const nextConfig = {
  // NAS는 npm이 없다. standalone 실행본만 올려 `node server.js` 로 띄운다.
  output: 'standalone',

  // 인증이 걸린 응답이 Cloudflare 엣지에 캐시되면 타인 데이터가 노출된다.
  // 서버에서 한 번 더 못을 박는다 (계획서 9-4의 5번).
  async headers() {
    return [
      {
        /**
         * `.well-known` 을 제외한다: Digital Asset Links 는 사용자별 응답이 아니고,
         * 크롬이 앱 실행마다 읽으므로 캐시가 허용돼야 한다. `no-store` 를 씌우면
         * TWA 검증 요청이 매번 서버까지 온다.
         */
        source: '/((?!_next/static|_next/image|icons|manifest|\\.well-known).*)',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },

  // Windows에서 빌드하고 리눅스(NAS)에서 실행한다. sharp 네이티브 의존을 피한다.
  images: { unoptimized: true },

  experimental: {
    // 서버 액션 바디 상한 (영수증 업로드는 별도 Route Handler 사용)
    serverActions: { bodySizeLimit: '1mb' },
  },
};

export default nextConfig;
