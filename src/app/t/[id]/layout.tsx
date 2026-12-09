import Link from 'next/link';
import { OfflineBar } from '@/components/offline-bar';
import { PollRefresh } from '@/components/poll-refresh';
import { ThemeToggle } from '@/components/theme';
import { TabBar } from '@/components/tab-bar';
import { requireMemberPage } from '@/server/auth';
import { getTrip } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

export default async function TripLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // 여기서 한 번 막으면 하위 모든 화면이 보호된다. 멤버가 아니면 notFound 가 던져진다.
  const ctx = await requireMemberPage(id, { next: `/t/${id}` });
  const trip = await getTrip(ctx);

  return (
    <>
      {/* 하단 탭바는 여행 내부만 오간다. 목록으로 나가는 길이 여기 있어야 한다. */}
      <header className="sticky top-0 z-10 border-b pt-[env(safe-area-inset-top)] border-(--color-line) bg-(--color-card)/95 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-md items-center gap-2 px-3">
          <Link
            href="/"
            className="-ml-1 flex shrink-0 items-center gap-1 rounded-(--radius-chip) px-2 py-1.5 text-meta text-(--color-ink-soft)"
          >
            <span aria-hidden>←</span> 내 여행
          </Link>
          <p className="min-w-0 flex-1 truncate text-center text-meta font-medium">
            {trip.coverEmoji} {trip.name}
          </p>
          <ThemeToggle />
          <Link
            href={`/t/${id}/members`}
            className="shrink-0 rounded-(--radius-chip) px-2 py-1.5 text-meta text-(--color-ink-soft)"
          >
            {/* "설정" 이 아니라 "관리" — 여기 있는 건 멤버·초대·여행 정보·보관/삭제다.
                알림·테마·로그아웃 같은 **계정 설정**은 `/settings` 에 따로 있어서
                같은 이름을 쓰면 어느 쪽인지 알 수 없다. */}
            관리
          </Link>
        </div>
      </header>

      <OfflineBar tripId={id} currency={trip.baseCurrency} />

      <div className="mx-auto max-w-md px-5 pt-5 pb-24">{children}</div>

      <TabBar tripId={id} kind={trip.kind} tabs={trip.enabledTabs} />
      <PollRefresh tripId={id} />
    </>
  );
}
