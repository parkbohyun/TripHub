import { requireMemberPage } from '@/server/auth';
import { env } from '@/server/env';
import { listInvites } from '@/server/repo/invites';
import { leftMembers } from '@/server/repo/members';
import { deletionInfo, getTrip } from '@/server/repo/trips';
import { MembersBoard } from './members-board';

export const dynamic = 'force-dynamic';

export default async function MembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/members` });
  const trip = await getTrip(ctx);
  const deletion = ctx.role === 'owner' ? await deletionInfo(ctx) : null;

  // 나간 멤버의 "정리 가능 여부"는 재무 기록 유무로 갈린다 (repo 에서 판정)
  const left = trip.members.some((m) => m.leftAt)
    ? (await leftMembers(ctx)).map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        leftAt: m.leftAt,
        paidCount: m.paidCount,
        shareCount: m.shareCount,
        settlementCount: m.settlementCount,
        roundCount: m.roundCount,
        purgeable: m.purgeable,
      }))
    : [];

  /**
   * 초대 링크는 **편집 권한부터** 볼 수 있다 (viewer 는 제외 — 링크 자체가 자격증명이다).
   * 라우트도 같은 기준으로 막는다(`api/trips/[id]/invites`).
   */
  const canInvite = ctx.role === 'owner' || ctx.role === 'editor';
  const invites = canInvite
      ? (await listInvites(ctx)).map((i) => ({
          token: i.token,
          url: `${env.appOrigin}/i/${i.token}`,
          role: i.role,
          usedCount: i.usedCount,
          maxUses: i.maxUses,
          expiresAt: i.expiresAt?.toISOString() ?? null,
        }))
      : [];

  return (
    <MembersBoard
      tripId={id}
      trip={{
        name: trip.name,
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        coverEmoji: trip.coverEmoji,
        baseCurrency: trip.baseCurrency,
        roundingUnit: trip.roundingUnit,
        enabledTabs: trip.enabledTabs,
        kind: trip.kind,
        archivedAt: trip.archivedAt?.toISOString() ?? null,
      }}
      deletion={deletion}
      myUserId={ctx.userId}
      isOwner={ctx.role === 'owner'}
      canInvite={canInvite}
      members={trip.members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        role: m.role,
        // `getTrip` 이 이미 users 를 조인해 받아오고 있었다 — 화면으로 내려보내지 않았을 뿐이다
        avatarUrl: m.avatarUrl,
        left: Boolean(m.leftAt),
      }))}
      left={left}
      invites={invites}
    />
  );
}
