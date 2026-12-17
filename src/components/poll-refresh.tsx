'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * 폴링 기반 동기화.
 *
 * SSE/WebSocket 대신 이 방식을 쓰는 이유는 계획서 8-2 에 있다(DSM nginx + Cloudflare
 * 2단 프록시에서 버퍼링 디버깅이 최악이다).
 *
 * - 화면이 보일 때만 돈다 (`visibilitychange`)
 * - 변경 지문이 바뀔 때만 `router.refresh()` → 서버 컴포넌트만 다시 그린다
 * - 실패는 조용히 넘긴다 (지하철·해외에서 끊기는 게 정상이다)
 *
 * ## 유휴 백오프 (성능 검토 P5)
 *
 * 전에는 **무조건 5초**였다. 주석에는 "응답이 200바이트 이하라 5초 간격도 부담이 없다"
 * 고 적혀 있었는데, 네트워크 관점에서는 맞지만 **DB 관점에서는 틀렸다**: 한 틱이
 * 쿼리 3개(세션·멤버십·지문)를 쓰고, 그게 사용자마다 분당 36개다. 운영 Postgres 는
 * `max_connections=20` 에 앱 풀이 8이라 이게 이 앱의 가장 큰 상시 쿼리 발생원이었다.
 *
 * 그래서 **변경이 없는 동안만** 간격을 늘린다. 여행 중 활발히 입력할 때의 반응성은
 * 그대로다 — 지문이 한 번이라도 바뀌면 즉시 5초로 돌아온다. 아무 일도 없는
 * 대부분의 시간에서만 부하가 떨어진다.
 */
const MAX_INTERVAL_MS = 40_000;

export function PollRefresh({ tripId, intervalMs = 5000 }: { tripId: string; intervalMs?: number }) {
  const router = useRouter();
  const stamp = useRef<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let aborted = false;
    let delay = intervalMs;

    /**
     * 지문을 한 번 읽는다. 바뀌었으면 `true`.
     *
     * **첫 호출은 항상 `false`** 다 — 비교 대상이 없을 때 "바뀌었다" 고 하면
     * 화면을 열자마자 쓸데없이 한 번 더 그린다. 서버가 방금 그려준 화면이다.
     */
    const poll = async (): Promise<boolean> => {
      try {
        const res = await fetch(`/api/trips/${tripId}/changes`, { cache: 'no-store' });
        if (!res.ok) return false;
        const next = JSON.stringify(await res.json());
        const changed = stamp.current !== null && stamp.current !== next;
        stamp.current = next;
        return changed;
      } catch {
        // 네트워크 단절은 정상 상황으로 취급한다
        return false;
      }
    };

    const tick = async () => {
      if (document.visibilityState === 'visible') {
        const changed = await poll();
        if (changed) router.refresh();
        // 조용하면 늘리고, 뭔가 오면 되돌린다
        delay = changed ? intervalMs : Math.min(delay * 2, MAX_INTERVAL_MS);
      }
      if (!aborted) timer = setTimeout(tick, delay);
    };

    timer = setTimeout(tick, delay);

    /**
     * 탭으로 돌아왔을 때.
     *
     * **전에는 지문을 보지 않고 무조건 `router.refresh()` 했다.** 바뀐 게 없어도
     * 서버 컴포넌트 전체가 다시 그려졌고, 정산 화면이면 그게 쿼리 열몇 개다.
     * 탭을 왔다 갔다 하는 것만으로 그 비용이 났다.
     *
     * 돌아왔다는 건 그동안 못 본 변경이 있을 수 있다는 뜻이므로 **간격은 되돌린다** —
     * 백오프가 40초까지 늘어난 채로 복귀하면 한참 멍하니 있는 화면이 된다.
     */
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      delay = intervalMs;
      if (timer) clearTimeout(timer);
      void (async () => {
        if (await poll()) router.refresh();
        if (!aborted) timer = setTimeout(tick, delay);
      })();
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
