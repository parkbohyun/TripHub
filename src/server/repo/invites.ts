import { and, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { invites, tripMembers, trips } from '@/db/schema';
import { badRequest, notFound } from '@/lib/errors';
import { inviteToken } from '@/lib/ids';
import type { Role, TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit } from './audit';

export interface InviteRow {
  token: string;
  role: string;
  expiresAt: Date | null;
  maxUses: number | null;
  usedCount: number;
  revokedAt: Date | null;
  createdAt: Date;
}

export async function createInvite(
  ctx: TripContext,
  opts: { role?: Role; expiresInDays?: number | null; maxUses?: number | null },
): Promise<InviteRow> {
  const expiresAt =
    opts.expiresInDays && opts.expiresInDays > 0
      ? new Date(Date.now() + opts.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

  const [row] = await db
    .insert(invites)
    .values({
      token: inviteToken(),
      tripId: ctx.tripId,
      createdBy: ctx.userId,
      role: opts.role ?? 'editor',
      expiresAt,
      maxUses: opts.maxUses ?? null,
    })
    .returning();

  if (!row) throw new Error('초대 링크 생성 실패');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'invite.create',
    targetType: 'invite',
    diff: { role: row.role, expiresAt, maxUses: row.maxUses },
  });

  return row;
}

export async function listInvites(ctx: TripContext): Promise<InviteRow[]> {
  return db
    .select()
    .from(invites)
    .where(and(eq(invites.tripId, ctx.tripId), isNull(invites.revokedAt)));
}

export async function revokeInvite(ctx: TripContext, token: string): Promise<void> {
  const result = await db
    .update(invites)
    .set({ revokedAt: new Date() })
    .where(and(eq(invites.token, token), eq(invites.tripId, ctx.tripId)))
    .returning({ token: invites.token });

  if (result.length === 0) throw notFound('초대 링크를 찾을 수 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'invite.revoke',
    targetType: 'invite',
  });
}

export interface InvitePreview {
  tripId: string;
  tripName: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  coverEmoji: string;
  memberCount: number;
  role: string;
  invalidReason: null | 'revoked' | 'expired' | 'exhausted';
}

/**
 * 비로그인 상태에서도 볼 수 있는 최소 정보만 돌려준다.
 * 멤버 이름·지출·예약번호 같은 건 절대 포함하지 않는다 (링크가 유출될 수 있다).
 */
export async function previewInvite(token: string): Promise<InvitePreview> {
  const [row] = await db
    .select({
      tripId: invites.tripId,
      role: invites.role,
      expiresAt: invites.expiresAt,
      maxUses: invites.maxUses,
      usedCount: invites.usedCount,
      revokedAt: invites.revokedAt,
      tripName: trips.name,
      destination: trips.destination,
      startDate: trips.startDate,
      endDate: trips.endDate,
      coverEmoji: trips.coverEmoji,
    })
    .from(invites)
    .innerJoin(trips, eq(trips.id, invites.tripId))
    .where(eq(invites.token, token))
    .limit(1);

  if (!row) throw notFound('초대 링크가 올바르지 않습니다');

  const [countRow] = await db.execute<{ n: string }>(raw`
    SELECT count(*)::text AS n FROM trip_members
     WHERE trip_id = ${row.tripId} AND left_at IS NULL
  `);

  return {
    tripId: row.tripId,
    tripName: row.tripName,
    destination: row.destination,
    startDate: row.startDate,
    endDate: row.endDate,
    coverEmoji: row.coverEmoji,
    memberCount: Number(countRow?.n ?? 0),
    role: row.role,
    invalidReason: invalidReasonOf(row),
  };
}

function invalidReasonOf(row: {
  revokedAt: Date | null;
  expiresAt: Date | null;
  maxUses: number | null;
  usedCount: number;
}): InvitePreview['invalidReason'] {
  if (row.revokedAt) return 'revoked';
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return 'expired';
  if (row.maxUses !== null && row.usedCount >= row.maxUses) return 'exhausted';
  return null;
}

const REASON_TEXT: Record<NonNullable<InvitePreview['invalidReason']>, string> = {
  revoked: '이 초대 링크는 사용 중지되었습니다',
  expired: '초대 링크가 만료되었습니다',
  exhausted: '초대 링크의 사용 횟수를 모두 썼습니다',
};

/**
 * 초대 수락. 동시에 여러 명이 마지막 한 자리를 눌러도 초과되지 않도록
 * used_count 증가를 조건부 UPDATE 로 처리한다 (낙관적 경합 처리).
 */
export async function acceptInvite(input: {
  token: string;
  userId: string;
  displayName: string;
}): Promise<{ tripId: string; alreadyMember: boolean }> {
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(invites)
      .where(eq(invites.token, input.token))
      .for('update')
      .limit(1);

    if (!invite) throw notFound('초대 링크가 올바르지 않습니다');

    const reason = invalidReasonOf(invite);
    if (reason) throw badRequest(REASON_TEXT[reason]);

    const [existing] = await tx
      .select({ leftAt: tripMembers.leftAt })
      .from(tripMembers)
      .where(
        and(eq(tripMembers.tripId, invite.tripId), eq(tripMembers.userId, input.userId)),
      )
      .limit(1);

    if (existing && !existing.leftAt) {
      // 이미 멤버라면 사용 횟수를 소모하지 않는다 (링크를 두 번 눌렀을 뿐이다)
      return { tripId: invite.tripId, alreadyMember: true };
    }

    if (existing) {
      // 나갔던 사람이 다시 들어오는 경우 — 기존 행을 되살린다
      await tx
        .update(tripMembers)
        .set({ leftAt: null, role: invite.role, displayName: input.displayName })
        .where(
          and(eq(tripMembers.tripId, invite.tripId), eq(tripMembers.userId, input.userId)),
        );
    } else {
      await tx.insert(tripMembers).values({
        tripId: invite.tripId,
        userId: input.userId,
        role: invite.role,
        displayName: input.displayName,
      });
    }

    await tx
      .update(invites)
      .set({ usedCount: invite.usedCount + 1 })
      .where(eq(invites.token, input.token));

    await audit({
      tripId: invite.tripId,
      actor: input.userId,
      action: 'member.join',
      targetType: 'member',
      targetId: input.userId,
      diff: { via: 'invite', role: invite.role },
    });

    // 누가 들어왔는지는 총무만이 아니라 멤버 전원이 알아야 한다 (같이 정산할 사람이다)
    notifyTrip({
      tripId: invite.tripId,
      category: 'member',
      actorId: input.userId,
      title: '새 멤버가 참여했어요',
      body: `${input.displayName}님이 여행에 들어왔습니다`,
    });

    return { tripId: invite.tripId, alreadyMember: false };
  });
}
