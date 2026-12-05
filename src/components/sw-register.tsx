'use client';

import { useEffect } from 'react';

/**
 * 서비스 워커 등록. 오프라인 읽기와 홈화면 설치를 위해 필요하다.
 * 실패해도 앱은 그대로 동작해야 하므로 조용히 넘긴다 (사파리 프라이빗 모드 등).
 */
export function ServiceWorkerRegister() {
  /**
   * 앱 아이콘의 뱃지(점)를 지운다.
   *
   * 서비스 워커는 푸시를 받을 때 점을 켜지만 **끄는 건 여기서만 알 수 있다** — 사용자가
   * 알림을 거치지 않고 홈 화면 아이콘으로 직접 들어오는 경우가 더 많고, 그때도 본 것이다.
   * `visibilitychange` 까지 보는 이유: 앱을 백그라운드에 두고 푸시를 받은 뒤 다시 전환해
   * 돌아오면 마운트는 일어나지 않는다.
   */
  useEffect(() => {
    if (!('clearAppBadge' in navigator)) return; // iOS 사파리에는 없다

    const clear = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.clearAppBadge?.().catch(() => {
        /* 부가 기능이라 실패를 드러내지 않는다 */
      });
    };

    clear();
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    // 개발 중에는 캐시가 오히려 방해가 된다
    if (process.env.NODE_ENV !== 'production') return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* 등록 실패는 기능 저하일 뿐 오류가 아니다 */
      });
    };

    // 첫 화면 렌더를 방해하지 않게 로드 후에 등록한다
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }, []);

  return null;
}
