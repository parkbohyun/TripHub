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
    background_color: '#ffffff',
    theme_color: '#3b6fd4',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      // maskable 은 안드로이드에서 아이콘을 원형/사각으로 잘라 쓸 때 여백을 확보한다
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
