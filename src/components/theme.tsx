'use client';

import { useEffect, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Button } from '@/components/ui';

export type ThemeChoice = 'light' | 'dark' | 'system';

const KEY = 'th_theme';

/**
 * 첫 페인트 **전에** 실행되어야 하는 스크립트.
 * 이게 없으면 저장된 선택을 읽기 전에 라이트로 한 번 그려져 화면이 번쩍인다(FOUC).
 * 그래서 React 밖에서 동기 실행한다.
 */
export const themeInitScript = `(function(){try{
var c=localStorage.getItem('${KEY}')||'system';
var d=c==='dark'||(c==='system'&&window.matchMedia('(prefers-color-scheme:dark)').matches);
document.documentElement.dataset.theme=d?'dark':'light';
}catch(e){}})();`;

function apply(choice: ThemeChoice): void {
  const dark =
    choice === 'dark' ||
    (choice === 'system' && window.matchMedia('(prefers-color-scheme:dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

const NEXT: Record<ThemeChoice, ThemeChoice> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const LABEL: Record<ThemeChoice, { icon: IconName; text: string }> = {
  system: { icon: 'monitor', text: '시스템' },
  light: { icon: 'sun', text: '라이트' },
  dark: { icon: 'moon', text: '다크' },
};

/**
 * 설정 화면용 명시적 선택기.
 * 상단 바의 토글은 빠르게 바꾸기 좋지만 "지금 뭐로 설정돼 있는지" 가 한눈에 안 보인다.
 */
export function ThemeChoicePicker() {
  const [choice, setChoice] = useState<ThemeChoice | null>(null);

  useEffect(() => {
    setChoice((localStorage.getItem(KEY) as ThemeChoice | null) ?? 'system');
  }, []);

  function pick(next: ThemeChoice) {
    setChoice(next);
    localStorage.setItem(KEY, next);
    apply(next);
  }

  return (
    <div className="flex gap-1.5">
      {(['light', 'dark', 'system'] as const).map((option) => (
        <Button
          key={option}
          variant="tonal"
          selected={choice === option}
          onClick={() => pick(option)}
          className="flex-1 text-meta"
        >
          <Icon name={LABEL[option].icon} size={16} /> {LABEL[option].text}
        </Button>
      ))}
    </div>
  );
}

export function ThemeToggle({ showLabel = false }: { showLabel?: boolean }) {
  // 서버 렌더 시점에는 선택을 알 수 없다 → 마운트 후에만 실제 값을 표시한다
  const [choice, setChoice] = useState<ThemeChoice | null>(null);

  useEffect(() => {
    const stored = (localStorage.getItem(KEY) as ThemeChoice | null) ?? 'system';
    setChoice(stored);

    // '시스템' 선택 중에는 OS 설정 변경을 따라간다
    const mq = window.matchMedia('(prefers-color-scheme:dark)');
    const onChange = () => {
      if ((localStorage.getItem(KEY) as ThemeChoice | null) !== 'dark' &&
          (localStorage.getItem(KEY) as ThemeChoice | null) !== 'light') {
        apply('system');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  function cycle() {
    const next = NEXT[choice ?? 'system'];
    setChoice(next);
    localStorage.setItem(KEY, next);
    apply(next);
  }

  const current = LABEL[choice ?? 'system'];

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={cycle}
      aria-label={`화면 테마: ${current.text} (눌러서 변경)`}
      title={`화면 테마: ${current.text}`}
      className="px-2.5 py-1.5 text-meta"
    >
      {/* 마운트 전에는 아이콘 자리만 잡아둔다 (하이드레이션 불일치 방지) */}
      <Icon name={choice === null ? 'contrast' : current.icon} size={18} />
      {showLabel && <span>{choice === null ? '테마' : current.text}</span>}
    </Button>
  );
}
