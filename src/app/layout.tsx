import type { Metadata, Viewport } from 'next';
import { installPromptScript } from '@/components/install';
import { NativePushBoot } from '@/components/native-push';
import { SnackbarProvider } from '@/components/snackbar';
import { ServiceWorkerRegister } from '@/components/sw-register';
import { themeInitScript } from '@/components/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'TripHub — 같이 계획하고, 깔끔하게 정산',
  description: '친구·가족과 여행 일정을 함께 짜고 지출을 자동으로 N분의 1 정산하는 서비스',
  applicationName: 'TripHub',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'TripHub' },
  formatDetection: { telephone: false },
  /**
   * **기본은 차단이다.** 이 앱의 주소 대부분(`/t/*`, `/settings`, `/i/<토큰>`)은 남의
   * 여행이거나 자격증명이라 검색에 떠서는 안 된다. 그래서 루트에서 전부 막고,
   * **공개해야 하는 페이지만 자기 파일에서 `index: true` 로 뒤집는다**:
   * `/`(`page.tsx`), `/privacy`, `/support`, `/delete-account`.
   *
   * 반대로(기본 허용 + 막을 곳에 `noindex`) 하지 않는 이유: 새 화면을 만들 때 깜빡하면
   * 그 화면이 **공개된다.** 지금 방향으로 깜빡하면 공개되지 않을 뿐이다 — 틀렸을 때
   * 덜 나쁜 쪽을 기본값으로 둔다.
   *
   * ## 왜 전면 차단이 문제가 됐나 (2026-12-11)
   *
   * 구글 OAuth 브랜드 심사가 **"개인정보처리방침에 충분한 내용이 없다"** 로 반려했는데,
   * `/privacy` 는 72KB 짜리 문서였다. 원인은 내용이 아니라 `nofollow` 였다 — 심사 도구는
   * 홈페이지에서 방침 링크를 **따라가서** 확인하고, `nofollow` 가 걸려 있으면 링크가
   * 화면에 보여도 따라가지 않는다. 그래서 `index` 뿐 아니라 **`follow` 도 함께** 풀어야
   * 한다. 둘은 다른 것이다: `index` 는 이 페이지를 결과에 넣을지, `follow` 는 이 페이지의
   * 링크를 따라갈지다.
   */
  robots: { index: false, follow: false },
  /** 네이버 서치어드바이저 사이트 소유 확인 — 색인 설정과는 별개다 */
  verification: { other: { 'naver-site-verification': '2fa326f66bef94925f511623ff3043060552b35c' } },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  /**
   * `maximumScale: 1` 을 **두지 않는다.** 확대를 막으면 WCAG 1.4.4 위반이고,
   * 이 앱은 작은 글자가 많아서(목록 메타, 계산 근거) 확대가 실제로 필요하다.
   *
   * 원래 넣는 이유는 iOS 에서 입력칸을 탭할 때 화면이 확 커지는 현상인데,
   * 그건 **입력칸 글자가 16px 미만일 때만** 일어난다. 확대 금지 대신 입력칸 글자를
   * 16px(`--text-input`) 로 맞춰 푼다 — `INPUT_CLASS` · `AMOUNT_INPUT_CLASS` 가 그 값이고,
   * 손으로 클래스를 적은 입력칸도 `text-input` 이상을 쓴다.
   */
  /**
   * **`viewportFit: 'cover'` 가 있어야 `env(safe-area-inset-*)` 가 0 이 아니게 된다.**
   *
   * 없으면 브라우저가 안전영역 **안쪽에만** 페이지를 그리고 inset 을 0 으로 알려 준다.
   * 사파리 탭에서는 그게 맞지만, iOS 네이티브 래퍼(전체화면 WKWebView)에서는 상·하단에
   * 띠가 생기거나 노치·홈 인디케이터가 글자를 가린다. `globals.css` 의
   * `padding-bottom: env(safe-area-inset-bottom)` 은 이 값이 있어야 비로소 동작한다.
   */
  viewportFit: 'cover',
  /**
   * 브라우저 크롬(주소창·상태바) 색. **`--color-surface` 와 같아야 한다** — 다르면
   * 화면 맨 위에 이음매가 보이고, 설치형(TWA)에서는 상태바와 페이지가 다른 색이 된다.
   *
   * CSS 변수를 쓸 수 없는 자리라(메타 태그는 문서보다 먼저 읽힌다) 값을 적어야 하는데,
   * 그래서 토큰이 바뀌면 **여기만 조용히 옛날 색으로 남는다.** 실제로 그랬다 —
   * surface 를 `oklch(0.99)` 에서 `0.96` 으로 내렸을 때 이 값은 `#ffffff` 그대로였다.
   * `design-tokens.test.ts` 가 하드코딩된 색을 세므로 다음에는 테스트가 먼저 잡는다.
   */
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f0f2f4' }, // --color-surface
    { media: '(prefers-color-scheme: dark)', color: '#0e1217' }, // --color-surface (dark)
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // 테마는 클라이언트에서 결정되므로 서버 렌더 결과와 다를 수 있다
    <html lang="ko" suppressHydrationWarning>
      <body>
        {/* 첫 페인트 전에 테마를 확정해 번쩍임을 막는다 */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {/* 설치 프롬프트는 React 마운트보다 먼저 올 수 있어 미리 붙잡아둔다 */}
        <script dangerouslySetInnerHTML={{ __html: installPromptScript }} />
        {/*
          스낵바는 **루트에** 둔다. 화면마다 따로 띄우면 삭제 직후 목록이 다시 렌더될 때
          스낵바를 띄운 컴포넌트가 함께 사라져 되돌리기 버튼이 깜빡 나타났다 없어진다.
        */}
        <SnackbarProvider>{children}</SnackbarProvider>
        <ServiceWorkerRegister />
        {/* iOS 앱에서만 동작한다 — 알림 눌림 처리·토큰 갱신 (웹에서는 아무것도 안 한다) */}
        <NativePushBoot />
      </body>
    </html>
  );
}
