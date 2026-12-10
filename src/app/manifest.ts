import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'TripHub — 여행 계획과 정산',
    short_name: 'TripHub',
    description: '친구·가족과 여행 일정을 함께 짜고 지출을 자동으로 N분의 1 정산합니다',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    lang: 'ko',
    /**
     * 안드로이드(설치한 PWA · TWA)의 **스플래시 바탕**이 이 값이다 — 이 색을 깔고 가운데
     * 아이콘과 앱 이름을 그린다. `#ffffff` 였을 때는 iOS 는 브랜드 파랑
     * (`LaunchScreen.storyboard` → `Splash` 애셋), 안드로이드는 흰 화면으로 **플랫폼마다
     * 다른 앱처럼 보였다.** 값의 원본은 `scripts/gen-icons.mjs` 의 `BRAND` 이고,
     * iOS 오버레이(`TripHubViewController.swift`)도 같은 값을 쓴다.
     *
     * 이 색은 스플래시에만 쓰인다 — 페이지가 뜬 뒤의 배경은 `--color-surface` 다.
     */
    background_color: '#3b6fd4',
    theme_color: '#3b6fd4',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      // maskable 은 안드로이드에서 아이콘을 원형/사각으로 잘라 쓸 때 여백을 확보한다
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
