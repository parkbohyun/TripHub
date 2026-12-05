'use client';

import { useEffect, useState } from 'react';

/**
 * 하이드레이션이 끝났는지.
 *
 * **왜 필요한가**: 서버가 렌더한 HTML 에는 이벤트 핸들러가 없다. React 가 붙기 전에 누른 클릭은
 * 루트 리스너가 아직 없으므로 **그냥 사라진다** — 사용자에게는 "첫 클릭이 씹힌다" 로 보인다.
 * 지도 탭이 특히 심했다: 페이지 JS 에 카카오 지도 SDK 로딩까지 겹쳐 그 창이 길다.
 *
 * 고칠 수 없는 것과 고칠 수 있는 것을 나눈다.
 *  - 못 고침: 하이드레이션 전에는 어떤 버튼도 동작할 수 없다 (SSR 의 성질이다).
 *  - 고침: **동작하지 않는다는 사실을 보여줄 수** 있다. 눌러도 되는 것처럼 보이는 버튼이
 *    아무 반응을 안 하는 게 문제이고, 흐리게 비활성으로 보이면 사용자는 기다린다.
 *
 * `useEffect` 는 하이드레이션 직후에 돈다 → 그 시점에 true 가 된다.
 * SSR 결과와 첫 클라이언트 렌더가 모두 false 라서 하이드레이션 불일치 경고가 나지 않는다.
 */
export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return hydrated;
}
