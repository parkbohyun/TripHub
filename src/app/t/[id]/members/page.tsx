import { requireMemberPage } from '@/server/auth';
import { env } from '@/server/env';
import { listInvites } from '@/server/repo/invites';
import { leftMembers } from '@/server/repo/members';
import { deletionInfo, getTrip } from '@/server/repo/trips';
import { qrSvgPath, type QrSvg } from '@/lib/qr';
import { MembersBoard } from './members-board';

export const dynamic = 'force-dynamic';

/**
 * QR 생성 실패를 **이 화면 전체의 실패로 만들지 않는다.**
 * QR 은 공유 방법 중 하나이고, 안 되면 링크 복사·공유 시트가 그대로 남아 있다.
 */
function safeQr(text: string): QrSvg | null {
  try {
    return qrSvgPath(text);
  } catch {
    return null;
  }
}

export default async function MembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/members` });

  /**
   * 초대 링크는 **편집 권한부터** 볼 수 있다 (viewer 는 제외 — 링크 자체가 자격증명이다).
   * 라우트도 같은 기준으로 막는다(`api/trips/[id]/invites`).
   */
  const canInvite = ctx.role === 'owner' || ctx.role === 'editor';

  /**
   * 셋을 한꺼번에 띄운다 (성능 검토 P6). `settle`·`expense`·`plan` 화면은 전부 이렇게
   * 하는데 이 화면만 조건부 분기(`role === 'owner' ? ... : null`)가 섞이면서 순차로
   * 남아 있었다. 분기는 유지한 채 묶을 수 있다 — 두 조건 모두 `ctx.role` 만 본다.
   *
   * `leftMembers` 만 아래에 남는다: 나간 멤버가 **있을 때만** 부르는데, 그 판단에
   * `trip.members` 가 필요하다. 조건 없이 묶으면 대부분의 여행에서 헛쿼리가 된다.
   */
  const [trip, deletion, inviteRows] = await Promise.all([
    getTrip(ctx),
    ctx.role === 'owner' ? deletionInfo(ctx) : Promise.resolve(null),
    canInvite ? listInvites(ctx) : Promise.resolve([]),
  ]);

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

  const invites = inviteRows.map((i) => {
    const url = `${env.appOrigin}/i/${i.token}`;
    return {
      token: i.token,
      url,
      role: i.role,
      usedCount: i.usedCount,
      maxUses: i.maxUses,
      expiresAt: i.expiresAt?.toISOString() ?? null,
      /**
       * QR 을 **서버에서** 만들어 내려보낸다. 클라이언트에서 만들면 QR 라이브러리가
       * 번들에 들어가는데, 이 기능은 초대 링크가 있을 때만 쓰고 보통 1~2개다.
       * 서버 렌더 HTML 에 경로 하나로 실리므로 클라이언트 JS 가 늘지 않는다.
       *
       * 링크가 너무 길어 QR 로 못 만드는 경우(40형 초과)에는 `null` 을 내려보내
       * 화면이 그 사실을 적게 한다 — 전체가 500 이 되면 멤버 관리가 통째로 막힌다.
       */
      qr: safeQr(url),
    };
  });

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
