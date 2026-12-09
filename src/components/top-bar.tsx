import Link from 'next/link';
import { BrandMark } from './brand';
import { Icon } from './icons';
import { ThemeToggle } from './theme';

/**
 * 여행 밖(메인·로그인·설정) 화면의 상단 바.
 * 여행 안에서는 별도 헤더(뒤로가기·여행명·여행 설정)를 쓴다.
 *
 * 로그아웃은 설정 화면으로 옮겼다 — 상단 바에 있으면 실수로 눌리고,
 * 로그아웃은 설정에 있는 게 사용자가 찾는 위치다.
 */
export function TopBar({ loggedIn }: { loggedIn: boolean }) {
  return (
    <header className="sticky top-0 z-10 border-b pt-[env(safe-area-inset-top)] border-(--color-line) bg-(--color-card)/95 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-md items-center gap-1 px-3">
        <Link href="/" className="flex items-center gap-1.5 rounded-(--radius-chip) px-2 py-1.5">
          {/* 글자색 클래스를 주지 않는다 — 마크는 배포된 앱 아이콘과 같은 고정 3색이다 */}
          <BrandMark size={18} />
          <span className="text-body font-bold tracking-tight">TripHub</span>
        </Link>

        <div className="flex-1" />

        {/* 빠른 전환용 — 명시적인 3단 선택은 설정 화면에 있다 */}
        <ThemeToggle />

        {loggedIn && (
          <Link
            href="/settings"
            className="flex shrink-0 items-center gap-1 rounded-(--radius-control) px-2.5 py-1.5 text-meta text-(--color-ink-soft)"
          >
            <Icon name="settings" size={16} /> 설정
          </Link>
        )}
      </div>
    </header>
  );
}
