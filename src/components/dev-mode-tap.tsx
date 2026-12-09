'use client';

import { useRef } from 'react';
import { readDevMode, setDevMode, useDevMode } from '@/lib/dev-mode';
import { useSnackbar } from './snackbar';

/** 연속으로 몇 번 눌러야 하는지, 탭 사이 간격이 얼마를 넘으면 처음부터 다시 세는지 */
const TAPS = 5;
const GAP_MS = 1500;

/**
 * 설정 → 계정의 프로필 줄. **5번 연속으로 누르면 개발자 모드를 켜고 끈다** (`lib/dev-mode.ts`).
 *
 * 버튼처럼 보이지 않게 둔다 — 찾아서 누를 기능이 아니다. 대신 키보드로도 닿게 `button` 으로 감싼다.
 */
export function DevModeTap({ children }: { children: React.ReactNode }) {
  const { notify } = useSnackbar();
  const on = useDevMode();
  const count = useRef(0);
  const last = useRef(0);

  function tap() {
    const now = Date.now();
    count.current = now - last.current > GAP_MS ? 1 : count.current + 1;
    last.current = now;
    if (count.current < TAPS) return;
    count.current = 0;
    const next = !readDevMode();
    setDevMode(next);
    notify(next ? '개발자 모드가 활성화되었습니다' : '개발자 모드가 비활성화되었습니다');
  }

  return (
    <div>
      <button type="button" onClick={tap} className="block w-full text-left" aria-label="내 프로필">
        {children}
      </button>
      {on && (
        <p className="pt-2 text-caption text-(--color-brand-ink)">
          개발자 모드 켜짐 — 프로필을 {TAPS}번 누르면 꺼집니다.
        </p>
      )}
    </div>
  );
}
