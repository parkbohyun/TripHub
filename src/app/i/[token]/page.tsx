import { Icon } from '@/components/icons';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/server/auth';
import { previewInvite } from '@/server/repo/invites';
import { isMember } from '@/server/repo/members';
import { AcceptForm } from './accept-form';

export const dynamic = 'force-dynamic';

const INVALID_TEXT = {
  revoked: '이 초대 링크는 사용 중지되었습니다.',
  expired: '초대 링크가 만료되었습니다.',
  exhausted: '초대 링크의 사용 횟수를 모두 썼습니다.',
} as const;

function periodText(start: string | null, end: string | null): string | null {
  if (!start && !end) return null;
  if (start && end) return `${start} ~ ${end}`;
  return start ?? end;
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let preview;
  try {
    preview = await previewInvite(token);
  } catch {
    return (
      <Shell>
        <Icon name="link" size={36} className="text-(--color-ink-soft) opacity-60" />
        <h1 className="text-heading font-bold">초대 링크가 올바르지 않습니다</h1>
        <p className="text-body text-(--color-ink-soft)">
          링크가 잘렸을 수 있습니다. 보내주신 분께 다시 요청해 주세요.
        </p>
      </Shell>
    );
  }

  const user = await getCurrentUser();

  // 이미 멤버면 초대 화면을 거치지 않고 바로 여행으로 보낸다.
  if (user && (await isMember(preview.tripId, user.id))) {
    redirect(`/t/${preview.tripId}`);
  }

  const period = periodText(preview.startDate, preview.endDate);

  return (
    <Shell>
      <div className="space-y-2">
        <p className="text-5xl">{preview.coverEmoji}</p>
        <h1 className="text-heading font-bold">{preview.tripName}</h1>
        <p className="text-body text-(--color-ink-soft)">
          {[preview.destination, period, `${preview.memberCount}명 참여 중`]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>

      {preview.invalidReason ? (
        <p className="rounded-(--radius-control) bg-(--color-brand-soft) px-4 py-3 text-body">
          {INVALID_TEXT[preview.invalidReason]}
        </p>
      ) : user ? (
        <AcceptForm token={token} defaultName={user.nickname} tripId={preview.tripId} />
      ) : (
        <div className="space-y-3">
          <Link
            href={`/login?next=${encodeURIComponent(`/i/${token}`)}`}
            className="block rounded-(--radius-card) bg-[#FEE500] px-5 py-4 text-center text-body font-semibold text-[#191600]"
          >
            카카오로 로그인하고 참여
          </Link>
          <p className="text-meta text-(--color-ink-soft)">
            정산 대상을 정확히 가리기 위해 로그인이 필요합니다.
          </p>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-6 py-16">
      {children}
    </main>
  );
}
