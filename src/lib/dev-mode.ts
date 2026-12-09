'use client';

import { useEffect, useState } from 'react';

/**
 * 개발자 모드 — **이 기기에서만** 켜지는 표시 전환이다 (localStorage).
 *
 * 켜면 테스트 알림 버튼·등록 기기 수·원본 오류 문구처럼 **진단용 정보**가 보인다.
 * 일반 이용자에게는 의미가 없고, 원본 오류(`e.addListener(...).then is not a function`)는
 * 오히려 불안을 준다 — 그래서 기본은 숨기고 설정 → 계정의 프로필을 5번 눌러 켠다.
 *
 * **권한이 아니다.** 숨기는 것은 화면뿐이고 API 는 그대로다 — 테스트 알림도 본인 기기로만 간다
 * (`api/push/test`). 누가 켜도 남의 정보를 볼 수 없어야 하므로 서버 권한과 엮지 않는다.
 */
const KEY = 'th_dev_mode';
const EVENT = 'th-dev-mode';

export function readDevMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setDevMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* 사생활 보호 모드 등에서 저장이 막히면 이번 화면에서만 바뀐다 */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: on }));
}

/** 같은 화면의 여러 컴포넌트가 함께 바뀌도록 이벤트로 알린다. 서버 렌더에서는 항상 꺼짐 */
export function useDevMode(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(readDevMode());
    const onChange = (e: Event) => setOn(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener(EVENT, onChange);
    return () => window.removeEventListener(EVENT, onChange);
  }, []);
  return on;
}
