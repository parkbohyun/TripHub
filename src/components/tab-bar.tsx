'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '@/components/icons';
import { enabledTabs, type OptionalTab } from '@/lib/trip-tabs';

interface Tab {
  seg: string;
  label: string;
  icon: IconName;
  optional: boolean;
}

/**
 * 하단 탭. `seg` 가 빈 문자열이면 여행 홈이다.
 *
 * `optional: true` 인 것만 총무가 끌 수 있다 — 홈·지출·정산은 끌 수 없다
 * (`lib/trip-tabs.ts` 주석 참고). 준비물·예약은 하단 탭이 아니라 홈의 "더보기" 로
 * 들어가므로 여기에 없다.
 */
const TRIP_TABS = [
  { seg: '', label: '홈', icon: 'home', optional: false },
  { seg: 'plan', label: '일정', icon: 'calendar', optional: true },
  { seg: 'map', label: '지도', icon: 'map', optional: true },
  { seg: 'expense', label: '지출', icon: 'receipt', optional: false },
  { seg: 'settle', label: '정산', icon: 'wallet', optional: false },
] as const satisfies readonly Tab[];

/**
 * 모임에는 일정·준비물·예약이 없다 — 하루에 끝나고, 차수와 돈만 있다.
 * 안 쓰는 탭을 남겨두면 눌러보고 빈 화면을 만나게 된다.
 */
const DRINK_TABS = [
  { seg: 'drink', label: '차수', icon: 'utensils', optional: false },
  { seg: 'expense', label: '지출', icon: 'receipt', optional: false },
  { seg: 'settle', label: '정산', icon: 'wallet', optional: false },
] as const satisfies readonly Tab[];

/** 모바일 하단 탭바. 그 외 화면(멤버·준비물 등)은 홈에서 들어간다. */
export function TabBar({
  tripId,
  kind = 'trip',
  tabs,
}: {
  tripId: string;
  kind?: string;
  /**
   * 총무가 켜둔 계획 탭. **`undefined` = 전부 켜짐**(`lib/trip-tabs.ts`).
   * 모임에는 적용하지 않는다 — 모임 탭 구성은 이미 고정이다.
   */
  tabs?: string[] | null;
}) {
  const pathname = usePathname();
  const base = `/t/${tripId}`;
  const on = enabledTabs(tabs);
  const TABS =
    kind === 'drink'
      ? DRINK_TABS
      : TRIP_TABS.filter((tab) => !tab.optional || on.has(tab.seg as OptionalTab));

  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-(--color-line) bg-(--color-card)/95 backdrop-blur">
      <ul className="mx-auto flex max-w-md">
        {TABS.map((tab) => {
          const href = tab.seg ? `${base}/${tab.seg}` : base;
          const active = tab.seg
            ? pathname.startsWith(`${base}/${tab.seg}`)
            : pathname === base;
          return (
            <li key={tab.seg} className="flex-1">
              <Link
                href={href}
                /**
                 * **현재 위치를 세 가지로 말한다**: 아이콘 뒤의 연한 바탕, 색, 글자 굵기.
                 *
                 * 전에는 색과 굵기뿐이었다. 아이콘이 이모지라 어느 상태에서나 똑같은
                 * 그림이었기 때문인데, 그러면 색으로 구분하기 어려운 사람에게는 굵기
                 * 차이만 남는다 — 작은 글자에서 그건 거의 차이가 아니다.
                 *
                 * `aria-current` 도 없었다 — 스크린리더는 지금 어느 탭인지 알 수 없었다.
                 */
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center gap-1 py-2 text-caption ${
                  active ? 'font-semibold text-(--color-brand-ink)' : 'text-(--color-ink-soft)'
                }`}
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full ${
                    active ? 'bg-(--color-brand-soft)' : ''
                  }`}
                >
                  <Icon name={tab.icon} size={20} strokeWidth={active ? 2 : 1.5} />
                </span>
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="h-[env(safe-area-inset-bottom)]" />
    </nav>
  );
}
