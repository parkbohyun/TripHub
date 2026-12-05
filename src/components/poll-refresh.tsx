'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * 폴링 기반 동기화.
 *
 * SSE/WebSocket 대신 이 방식을 쓰는 이유는 계획서 8-2 에 있다(DSM nginx + Cloudflare
 * 2단 프록시에서 버퍼링 디버깅이 최악이다). 응답이 200바이트 이하라 5초 간격도 부담이 없다.
 *
 * - 화면이 보일 때만 돈다 (`visibilitychange`)
 * - 변경 지문이 바뀔 때만 `router.refresh()` → 서버 컴포넌트만 다시 그린다
 * - 실패는 조용히 넘긴다 (지하철·해외에서 끊기는 게 정상이다)
 */
export function PollRefresh({ tripId, intervalMs = 5000 }: { tripId: string; intervalMs?: number }) {
  const router = useRouter();
  const stamp = useRef<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let aborted = false;

    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const res = await fetch(`/api/trips/${tripId}/changes`, { cache: 'no-store' });
          if (res.ok) {
            const next = JSON.stringify(await res.json());
            if (stamp.current !== null && stamp.current !== next) router.refresh();
            stamp.current = next;
          }
        } catch {
          // 네트워크 단절은 정상 상황으로 취급한다
        }
      }
      if (!aborted) timer = setTimeout(tick, intervalMs);
    };

    timer = setTimeout(tick, intervalMs);

    const onVisible = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      aborted = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tripId, intervalMs, router]);

  return null;
}
