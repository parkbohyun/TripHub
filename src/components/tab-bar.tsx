'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { enabledTabs, type OptionalTab } from '@/lib/trip-tabs';

/**
 * 하단 탭. `seg` 가 빈 문자열이면 여행 홈이다.
 *
 * `optional: true` 인 것만 총무가 끌 수 있다 — 홈·지출·정산은 끌 수 없다
 * (`lib/trip-tabs.ts` 주석 참고). 준비물·예약은 하단 탭이 아니라 홈의 "더보기" 로
 * 들어가므로 여기에 없다.
 */
const TRIP_TABS = [
  { seg: '', label: '홈', icon: '🏠', optional: false },
  { seg: 'plan', label: '일정', icon: '📋', optional: true },
  { seg: 'map', label: '지도', icon: '🗺️', optional: true },
  { seg: 'expense', label: '지출', icon: '🧾', optional: false },
  { seg: 'settle', label: '정산', icon: '💰', optional: false },
] as const;

/**
 * 모임에는 일정·준비물·예약이 없다 — 하루에 끝나고, 차수와 돈만 있다.
 * 안 쓰는 탭을 남겨두면 눌러보고 빈 화면을 만나게 된다.
 */
const DRINK_TABS = [
  { seg: 'drink', label: '차수', icon: '🍽️', optional: false },
  { seg: 'expense', label: '지출', icon: '🧾', optional: false },
  { seg: 'settle', label: '정산', icon: '💰', optional: false },
] as const;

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
                className={`flex flex-col items-center gap-0.5 py-2.5 text-caption ${
                  active ? 'font-semibold text-(--color-brand-ink)' : 'text-(--color-ink-soft)'
                }`}
              >
                <span className="text-lg leading-none">{tab.icon}</span>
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
