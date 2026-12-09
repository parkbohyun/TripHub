'use client';

import { Icon, type IconName } from '@/components/icons';
import { useEffect, useState } from 'react';
import { Sheet } from './sheet';
import { Button } from './ui';
import { isIOSApp } from '@/lib/native-app';

/**
 * 홈 화면에 추가(A2HS).
 *
 * 브라우저마다 방식이 전혀 다르다.
 *  - Chrome·Edge·삼성인터넷: `beforeinstallprompt` 를 받아뒀다가 버튼으로 `prompt()` 호출
 *  - iOS 사파리: **설치 API 가 없다.** 공유 버튼 → "홈 화면에 추가" 를 사람이 눌러야 한다
 *    → 우리가 할 수 있는 건 정확히 안내하는 것뿐이다 (iOS 는 이게 웹 푸시의 전제조건이라 중요하다)
 *  - 이미 설치된 상태(standalone): 아무것도 보여주지 않는다
 */

/**
 * `beforeinstallprompt` 는 React 가 마운트되기 **전에** 발생할 수 있다.
 * 그래서 이벤트를 window 에 붙잡아두는 스크립트를 첫 페인트 전에 실행한다.
 */
export const installPromptScript = `(function(){
window.__thInstall=null;
window.addEventListener('beforeinstallprompt',function(e){
  e.preventDefault();          // 브라우저 기본 배너를 막고 우리 버튼으로 유도
  window.__thInstall=e;
  window.dispatchEvent(new Event('th:installable'));
});
window.addEventListener('appinstalled',function(){
  window.__thInstall=null;
  window.dispatchEvent(new Event('th:installed'));
});
})();`;

/**
 * - `prompt`: 브라우저가 설치 프롬프트를 제공한다 (버튼 한 번으로 끝)
 * - `ios`   : 사파리 — API 가 없어 안내만
 * - `manual`: 안드로이드 크롬 등인데 아직 `beforeinstallprompt` 가 오지 않은 상태.
 *             크롬은 "사용자 참여" 조건을 만족해야 이벤트를 주기 때문에 첫 방문에는 안 온다.
 *             이때 버튼을 숨기면 사용자는 설치 방법을 못 찾는다 → 메뉴 위치를 안내한다.
 * - `hidden`: 이미 설치된 상태
 */
type Mode = 'hidden' | 'prompt' | 'ios' | 'manual';

const DISMISS_KEY = 'th_install_dismissed';

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function detect(): Mode {
  if (typeof window === 'undefined') return 'hidden';
  // iOS 앱 안에서 "홈 화면에 추가" 를 권하면 안 된다 — 이미 앱이다 (심사에서도 이상하게 읽힌다)
  if (isIOSApp()) return 'hidden';

  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true);
  if (standalone) return 'hidden';

  if ((window as { __thInstall?: unknown }).__thInstall) return 'prompt';

  // iOS 는 크롬·파이어폭스도 내부가 사파리라 같은 안내가 통한다
  if (/iP(hone|ad|od)/.test(navigator.userAgent)) return 'ios';

  return 'manual';
}

export function InstallButton({ variant = 'inline' }: { variant?: 'inline' | 'banner' }) {
  const [mode, setMode] = useState<Mode>('hidden');
  const [guide, setGuide] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMode(detect());
    setDismissed(localStorage.getItem(DISMISS_KEY) === '1');

    const onInstallable = () => setMode(detect());
    const onInstalled = () => setMode('hidden');
    window.addEventListener('th:installable', onInstallable);
    window.addEventListener('th:installed', onInstalled);
    return () => {
      window.removeEventListener('th:installable', onInstallable);
      window.removeEventListener('th:installed', onInstalled);
    };
  }, []);

  async function install() {
    const event = (window as { __thInstall?: InstallEvent }).__thInstall;
    if (!event) {
      setMode(detect());
      return;
    }
    setBusy(true);
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      // prompt 는 한 번만 쓸 수 있다 — 결과와 무관하게 버린다
      (window as { __thInstall?: InstallEvent | null }).__thInstall = null;
      if (outcome === 'accepted') setMode('hidden');
      else setMode(detect());
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'hidden') return null;
  if (variant === 'banner' && dismissed) return null;

  const action = mode === 'prompt' ? install : () => setGuide(true);

  return (
    <>
      {variant === 'banner' ? (
        <div className="flex items-center gap-3 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-3.5">
          <Icon name="arrowUp" size={22} className="text-(--color-brand-ink)" />
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium">홈 화면에 추가</p>
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              앱처럼 바로 열 수 있고, 알림도 받을 수 있습니다.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={action}
            state={busy ? 'loading' : 'idle'}
            className="text-caption"
          >
            추가
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              localStorage.setItem(DISMISS_KEY, '1');
              setDismissed(true);
            }}
            aria-label="닫기"
            className="px-1 text-meta"
          >
            <Icon name="close" size={16} />
          </Button>
        </div>
      ) : (
        <Button
          block
          onClick={action}
          state={busy ? 'loading' : 'idle'}
          loadingLabel="처리 중…"
        >
          <Icon name="arrowUp" size={16} /> 홈 화면에 추가
        </Button>
      )}

      {guide && (
        <Sheet title="홈 화면에 추가하기" onClose={() => setGuide(false)}>
          <div className="space-y-4">
            <p className="text-body leading-relaxed text-(--color-ink-soft)">
              {mode === 'ios'
                ? 'iPhone·iPad 는 브라우저가 자동 설치를 제공하지 않아 직접 추가해야 합니다.'
                : '이 브라우저는 아직 설치 버튼을 내주지 않았습니다. 메뉴에서 직접 추가할 수 있습니다.'}{' '}
              추가하면 앱처럼 열리고 <strong>알림도 받을 수 있습니다.</strong>
            </p>

            <ol className="space-y-2.5">
              {(mode === 'ios'
                ? ([
                    ['1', '사파리 하단(또는 상단)의 공유 버튼을 누릅니다', 'share'],
                    ['2', '목록을 내려 “홈 화면에 추가”를 선택합니다', 'plus'],
                    ['3', '오른쪽 위 “추가”를 누릅니다', 'check'],
                    ['4', '홈 화면에 생긴 TripHub 아이콘으로 여세요', 'luggage'],
                  ] as const satisfies readonly [string, string, IconName][])
                : ([
                    ['1', '브라우저 오른쪽 위 메뉴(⋮)를 누릅니다', 'settings'],
                    ['2', '“앱 설치” 또는 “홈 화면에 추가”를 선택합니다', 'plus'],
                    ['3', '설치를 확인합니다', 'check'],
                    ['4', '홈 화면에 생긴 TripHub 아이콘으로 여세요', 'luggage'],
                  ] as const satisfies readonly [string, string, IconName][])
              ).map(([step, text, icon]) => (
                <li
                  key={step}
                  className="flex items-start gap-3 rounded-(--radius-control) bg-(--color-muted) px-3.5 py-3"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--color-card) text-caption font-semibold">
                    {step}
                  </span>
                  <p className="flex-1 text-body leading-relaxed">{text}</p>
                  <Icon name={icon} size={18} className="mt-0.5 text-(--color-ink-soft)" />
                </li>
              ))}
            </ol>

            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              {mode === 'ios'
                ? '크롬 앱으로 보고 있다면 사파리로 이 페이지를 다시 열어야 “홈 화면에 추가”가 나타납니다. 알림은 이렇게 추가한 아이콘으로 열었을 때만 동작합니다(iOS 16.4 이상).'
                : '메뉴에 항목이 없으면 이 페이지를 몇 번 더 사용한 뒤 다시 확인해 주세요 — 크롬은 어느 정도 사용한 사이트에만 설치를 제안합니다.'}
            </p>

            <Button variant="primary" size="lg" block onClick={() => setGuide(false)}>
              알겠습니다
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
