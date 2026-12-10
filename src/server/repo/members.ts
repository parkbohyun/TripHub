import { and, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { tripMembers, tripPots, users } from '@/db/schema';
import { badRequest, conflict, forbidden, notFound, requireChanges } from '@/lib/errors';
import type { Role, TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit } from './audit';
import { reassignPotOwner } from './dues';

const ROLE_TEXT: Record<string, string> = { owner: '총무', editor: '편집', viewer: '보기' };

export async function upsertUserByKakao(profile: {
  kakaoId: number;
  nickname: string;
  avatarUrl: string | null;
}): Promise<{ id: string; nickname: string; tokenVersion: number }> {
  const [row] = await db
    .insert(users)
    .values({
      kakaoId: profile.kakaoId,
      nickname: profile.nickname,
      avatarUrl: profile.avatarUrl,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.kakaoId,
      set: {
        // 카카오에서 닉네임/사진을 바꿨으면 따라간다. 여행 내 표시명은 별도라 영향 없다.
        nickname: profile.nickname,
        avatarUrl: profile.avatarUrl,
        lastSeenAt: new Date(),
      },
    })
    .returning({ id: users.id, nickname: users.nickname, tokenVersion: users.tokenVersion });

  if (!row) throw new Error('사용자 저장 실패');
  return row;
}

/**
 * 네이버 · 구글로 들어온 사람 (0024).
 *
 * **닉네임·사진은 매번 따라간다** — 카카오(`upsertUserByKakao`)와 같다. 프로바이더가
 * 매 로그인마다 현재 값을 주므로 덮어써도 잃는 것이 없고, 여행 내 표시명은 따로라
 * 영향이 없다. 애플만 예외다(첫 로그인에만 이름을 준다 — `upsertUserByApple` 주석).
 *
 * `onConflictDoUpdate` 의 `target` 을 문자열로 만들지 않고 갈래로 적는 이유는
 * `link-oauth.ts` 와 같다 — 타입 검사를 잃으면 컬럼이 엉켜도 컴파일이 통과한다.
 */
export async function upsertUserByOAuth(profile: {
  provider: 'naver' | 'google';
  sub: string;
  nickname: string;
  avatarUrl: string | null;
}): Promise<{ id: string; nickname: string; tokenVersion: number }> {
  const touch = { nickname: profile.nickname, avatarUrl: profile.avatarUrl, lastSeenAt: new Date() };

  const [row] =
    profile.provider === 'naver'
      ? await db
          .insert(users)
          .values({ naverSub: profile.sub, ...touch })
          .onConflictDoUpdate({ target: users.naverSub, set: touch })
          .returning({ id: users.id, nickname: users.nickname, tokenVersion: users.tokenVersion })
      : await db
          .insert(users)
          .values({ googleSub: profile.sub, ...touch })
          .onConflictDoUpdate({ target: users.googleSub, set: touch })
          .returning({ id: users.id, nickname: users.nickname, tokenVersion: users.tokenVersion });

  if (!row) throw new Error('사용자 저장 실패');
  return row;
}

export async function updateMember(
  ctx: TripContext,
  targetUserId: string,
  patch: { role?: Role; displayName?: string },
): Promise<void> {
  const [target] = await db
    .select({ role: tripMembers.role, displayName: tripMembers.displayName })
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)))
    .limit(1);

  if (!target) throw notFound('멤버를 찾을 수 없습니다');

  // 표시명은 본인도 바꿀 수 있다. 역할 변경은 owner 전용.
  if (patch.role !== undefined && ctx.role !== 'owner') {
    throw forbidden('역할은 여행 만든 사람만 바꿀 수 있습니다');
  }
  if (patch.displayName !== undefined && ctx.role !== 'owner' && ctx.userId !== targetUserId) {
    throw forbidden('다른 사람의 표시명은 바꿀 수 없습니다');
  }

  // 마지막 owner 를 강등시키면 아무도 멤버 관리를 못 하게 된다.
  if (patch.role && patch.role !== 'owner' && target.role === 'owner') {
    await assertNotLastOwner(ctx.tripId, targetUserId);
  }

  // 빈 patch 를 그대로 넘기면 drizzle 이 `No values to set` 으로 던지고 500 이 된다
  const fields = requireChanges({
    ...(patch.role !== undefined ? { role: patch.role } : {}),
    ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
  });

  await db
    .update(tripMembers)
    .set(fields)
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)));

  if (patch.role && patch.role !== target.role) {
    notifyTrip({
      tripId: ctx.tripId,
      category: 'member',
      actorId: ctx.userId,
      title: '권한이 변경됐어요',
      body: `${target.displayName}님 · ${ROLE_TEXT[target.role] ?? target.role} → ${
        ROLE_TEXT[patch.role] ?? patch.role
      }`,
      onlyUserIds: [targetUserId],
    });
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'member.update',
    targetType: 'member',
    targetId: targetUserId,
    diff: patch,
  });
}

/**
 * 총무 위임 — 모든 권한을 다른 멤버에게 넘기고 **나는 편집으로 내려온다.**
 *
 * `updateMember` 로 두 번 호출해서 처리하지 않는다. 그러면 중간에 실패했을 때
 * **총무가 둘이거나 아무도 아닌 상태**가 남는다. 여행 삭제·정산 확정이 총무 전용이라
 * 그 상태는 곧바로 사고다. 그래서 한 트랜잭션으로 묶는다.
 *
 * 넘긴 사람을 여행에서 빼지 않는 이유: 지출·정산에 이미 이름이 붙어 있고,
 * 본인도 계속 입력해야 한다. 권한만 내려놓는 것이다.
 */
export async function transferOwnership(
  ctx: TripContext,
  targetUserId: string,
): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('총무만 권한을 넘길 수 있습니다');
  if (ctx.userId === targetUserId) throw badRequest('자기 자신에게 넘길 수 없습니다');

  const [target] = await db
    .select({
      role: tripMembers.role,
      displayName: tripMembers.displayName,
      leftAt: tripMembers.leftAt,
    })
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)))
    .limit(1);

  if (!target) throw notFound('멤버를 찾을 수 없습니다');
  if (target.leftAt) throw badRequest('나간 멤버에게는 넘길 수 없습니다');
  if (target.role === 'owner') throw conflict('이미 총무입니다');

  const [me] = await db
    .select({ displayName: tripMembers.displayName })
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, ctx.userId)))
    .limit(1);

  await db.transaction(async (tx) => {
    await tx
      .update(tripMembers)
      .set({ role: 'owner' })
      .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)));
    await tx
      .update(tripMembers)
      .set({ role: 'editor' })
      .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, ctx.userId)));
  });

  // 받은 사람은 반드시 알아야 한다 — 모르면 총무가 해야 할 일(정산 확정)이 멈춘다
  notifyTrip({
    tripId: ctx.tripId,
    category: 'member',
    actorId: ctx.userId,
    title: '총무가 되셨어요',
    body: `${me?.displayName ?? '이전 총무'}님이 ${target.displayName}님에게 모든 권한을 넘겼습니다`,
    onlyUserIds: [targetUserId],
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'member.transfer_owner',
    targetType: 'member',
    targetId: targetUserId,
    diff: { to: target.displayName, from: me?.displayName ?? null, previousRole: target.role },
  });
}

/**
 * 멤버 내보내기 / 나가기. 행은 남기고 left_at 만 채운다 —
 * 과거 지출의 분담자 이름이 사라지면 정산표가 깨진다.
 */
export async function leaveMember(ctx: TripContext, targetUserId: string): Promise<void> {
  if (ctx.userId !== targetUserId && ctx.role !== 'owner') {
    throw forbidden('다른 사람을 내보낼 수 없습니다');
  }

  const [target] = await db
    .select({
      role: tripMembers.role,
      leftAt: tripMembers.leftAt,
      displayName: tripMembers.displayName,
    })
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)))
    .limit(1);

  if (!target) throw notFound('멤버를 찾을 수 없습니다');
  if (target.leftAt) throw conflict('이미 나간 멤버입니다');
  if (target.role === 'owner') await assertNotLastOwner(ctx.tripId, targetUserId);

  /**
   * 정산이 남아 있으면 막는다. 나간 뒤에 "누구한테 받아야 하지?"가 되면 곤란하다.
   *
   * 이 식은 정산 엔진(`netBalances`)과 **같아야 한다.** 낸 돈은 `expense_payers` 기준이고
   * (0011 이후 결제자가 여럿일 수 있다), 오간 돈은 확정 송금과 **보낸 돈(회비)** 양쪽이다.
   * 한 항이라도 빠지면 회비를 다 낸 사람이 "잔액이 남았다" 며 나가지 못한다.
   */
  const [balance] = await db.execute<{ net: string }>(raw`
    SELECT (
      COALESCE((SELECT sum(p.paid_amount) FROM expense_payers p
          JOIN expenses e ON e.id = p.expense_id
        WHERE e.trip_id = ${ctx.tripId} AND e.deleted_at IS NULL
          AND p.user_id = ${targetUserId}), 0)
      - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
          JOIN expenses e2 ON e2.id = s.expense_id
         WHERE e2.trip_id = ${ctx.tripId} AND e2.deleted_at IS NULL
           AND s.user_id = ${targetUserId}), 0)
      + COALESCE((SELECT sum(amount) FROM settlements
         WHERE trip_id = ${ctx.tripId} AND status = 'confirmed'
           AND from_user = ${targetUserId}), 0)
      - COALESCE((SELECT sum(amount) FROM settlements
         WHERE trip_id = ${ctx.tripId} AND status = 'confirmed'
           AND to_user = ${targetUserId}), 0)
      + COALESCE((SELECT sum(amount) FROM contributions
         WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
           AND from_user = ${targetUserId}), 0)
      - COALESCE((SELECT sum(amount) FROM contributions
         WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
           AND to_user = ${targetUserId}), 0)
    )::text AS net
  `);

  if (balance && Number(balance.net) !== 0) {
    throw badRequest('정산이 남아 있어 나갈 수 없습니다. 정산을 먼저 마무리해 주세요.');
  }

  /**
   * **통장 주인이 나가면 주인을 넘긴다** (0019).
   *
   * 막지 않고 넘기는 쪽을 고른 이유: 주인은 "지금부터 송금을 실행할 사람" 이고,
   * 과거 기록과는 무관하다(기록은 통장의 장부상 계정 앞으로 적혀 있다). 그래서
   * 나가는 것을 막을 근거가 없다 — 대신 **아무도 책임지지 않는 상태를 만들지 않는다.**
   * 남은 총무에게 넘기고 알린다.
   *
   * 통장을 지우지도, 거래를 고치지도 않는다. 그게 주인과 자금을 분리한 이유다.
   */
  const nextOwner = await handOverPotIfOwner(ctx, targetUserId);

  await db
    .update(tripMembers)
    .set({ leftAt: new Date() })
    .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)));

  if (nextOwner) {
    notifyTrip({
      tripId: ctx.tripId,
      category: 'settle',
      actorId: ctx.userId,
      title: '모임통장 주인이 되셨어요',
      body: `${target.displayName}님이 나가서 통장 주인이 넘어왔습니다. 거래 기록은 그대로입니다.`,
      url: `/t/${ctx.tripId}/settle`,
      onlyUserIds: [nextOwner],
    });
  }

  notifyTrip({
    tripId: ctx.tripId,
    category: 'member',
    actorId: ctx.userId,
    title: ctx.userId === targetUserId ? '멤버가 나갔어요' : '멤버를 내보냈어요',
    body: `${target.displayName}님이 여행에서 나갔습니다`,
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: ctx.userId === targetUserId ? 'member.leave' : 'member.remove',
    targetType: 'member',
    targetId: targetUserId,
  });
}

/**
 * 떠나는 사람이 모임통장 주인이면 **남은 총무에게 넘긴다** (0019).
 * 넘긴 사람의 id 를 돌려준다 (주인이 아니었거나 통장이 없으면 `null`).
 *
 * 받을 사람을 **총무로 고정**하는 이유: 공동 계좌의 송금을 실행할 사람은 모임에서
 * 책임을 맡은 사람이어야 한다. 아무 멤버나 고르면 "왜 내가?" 가 되고, 그 사람은
 * 계좌 접근 권한도 없을 수 있다. 총무가 여러 명이면 가장 오래된 총무를 쓴다
 * (같은 입력이 같은 결과를 내야 한다).
 */
async function handOverPotIfOwner(
  ctx: TripContext,
  leavingUserId: string,
): Promise<string | null> {
  const [pot] = await db
    .select({ ownerUserId: tripPots.ownerUserId })
    .from(tripPots)
    .where(eq(tripPots.tripId, ctx.tripId))
    .limit(1);

  if (!pot || pot.ownerUserId !== leavingUserId) return null;

  const [next] = await db.execute<{ user_id: string }>(raw`
    SELECT m.user_id FROM trip_members m
      JOIN users u ON u.id = m.user_id
     WHERE m.trip_id = ${ctx.tripId} AND m.left_at IS NULL
       AND u.kind = 'person' AND m.role = 'owner' AND m.user_id <> ${leavingUserId}
     ORDER BY m.joined_at
     LIMIT 1
  `);

  /**
   * 넘길 사람이 없으면 **막는다.** 여기까지 오는 경우는 나가는 사람이 마지막 총무일
   * 때인데 `assertNotLastOwner` 가 이미 걸렀으므로 정상 경로에서는 오지 않는다.
   * 그래도 통장을 주인 없이 남기지는 않는다 — `NOT NULL` 이 그걸 약속한다.
   */
  if (!next) {
    throw badRequest(
      '모임통장 주인입니다. 다른 멤버를 총무로 지정한 뒤 나갈 수 있습니다.',
    );
  }

  await reassignPotOwner(ctx.tripId, next.user_id);

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'pot.owner_handover',
    targetType: 'pot',
    diff: { from: leavingUserId, to: next.user_id, reason: 'member_left' },
  });

  return next.user_id;
}

async function assertNotLastOwner(tripId: string, excludeUserId: string): Promise<void> {
  const [row] = await db.execute<{ n: string }>(raw`
    SELECT count(*)::text AS n FROM trip_members
     WHERE trip_id = ${tripId} AND role = 'owner'
       AND left_at IS NULL AND user_id <> ${excludeUserId}
  `);
  if (Number(row?.n ?? 0) === 0) {
    throw badRequest('마지막 관리자는 나갈 수 없습니다. 다른 멤버를 관리자로 지정해 주세요.');
  }
}

export interface LeftMemberInfo {
  userId: string;
  displayName: string;
  /**
   * **문자열이다 (Date 아님).** `db.execute()` 는 drizzle 의 컬럼 매핑을 거치지 않아
   * timestamptz 가 문자열로 돌아온다. Date 로 잘못 적어두면 `.toISOString()` 에서 터진다.
   * SQL 에서 `::text` 로 명시해 의도를 분명히 한다.
   */
  leftAt: string;
  /** 이 여행에서 이 사람이 남긴 재무 흔적 — 하나라도 있으면 행을 지울 수 없다 */
  paidCount: number;
  shareCount: number;
  settlementCount: number;
  roundCount: number;
  purgeable: boolean;
}

/**
 * 나간 멤버 목록 + 정리 가능 여부.
 *
 * 왜 조건이 붙는가: 지출·정산 화면은 `trip_members` 에서 표시명을 가져온다.
 * 과거 지출의 결제자·분담자로 이름이 붙어 있는 사람의 행을 지우면 그 목록이 `?` 로 깨진다.
 * 그래서 **살아있는 재무 기록이 없는 사람만** 정리한다
 * (초대 링크로 들어왔다가 아무것도 안 하고 나간 경우 — 이게 대부분이다).
 */
export async function leftMembers(ctx: TripContext): Promise<LeftMemberInfo[]> {
  const rows = await db.execute<{
    user_id: string;
    display_name: string;
    left_at: string;
    paid: string;
    shares: string;
    settlements: string;
    rounds: string;
  }>(raw`
    SELECT
      m.user_id, m.display_name, m.left_at::text AS left_at,
      /*
        expenses.payer_user_id 가 아니라 expense_payers 를 본다.
        0011 부터 결제자가 여럿일 수 있고, 대표 결제자가 아닌 공동 결제자도 지출 상세의
        "나눠 결제" 목록에 이름으로 들어간다. payer_user_id 만 보면 그 사람이 정리 가능으로
        잡히고, 정리하면 그 목록이 ? 로 깨진다 -- 이 함수가 막으려던 바로 그 실패다.
        (트리거가 payer_user_id ∈ expense_payers 를 보장하므로 이쪽이 상위집합이다)
      */
      (SELECT count(*) FROM expense_payers p
         JOIN expenses e ON e.id = p.expense_id
        WHERE e.trip_id = ${ctx.tripId} AND e.deleted_at IS NULL
          AND p.user_id = m.user_id)::text AS paid,
      (SELECT count(*) FROM expense_shares s
         JOIN expenses e2 ON e2.id = s.expense_id
        WHERE e2.trip_id = ${ctx.tripId} AND e2.deleted_at IS NULL
          AND s.user_id = m.user_id)::text AS shares,
      (SELECT count(*) FROM settlements st
        WHERE st.trip_id = ${ctx.tripId} AND st.status <> 'canceled'
          AND (st.from_user = m.user_id OR st.to_user = m.user_id))::text AS settlements,
      (SELECT count(*) FROM drink_rounds r
         JOIN drink_sessions ds ON ds.id = r.session_id
        WHERE ds.trip_id = ${ctx.tripId}
          AND (r.payer_user_id = m.user_id OR m.user_id = ANY (r.attendees)))::text AS rounds
    FROM trip_members m
    WHERE m.trip_id = ${ctx.tripId} AND m.left_at IS NOT NULL
    ORDER BY m.left_at DESC
  `);

  return rows.map((r) => {
    const paidCount = Number(r.paid);
    const shareCount = Number(r.shares);
    const settlementCount = Number(r.settlements);
    const roundCount = Number(r.rounds);
    return {
      userId: r.user_id,
      displayName: r.display_name,
      leftAt: r.left_at,
      paidCount,
      shareCount,
      settlementCount,
      roundCount,
      purgeable: paidCount + shareCount + settlementCount + roundCount === 0,
    };
  });
}

/**
 * 나간 멤버 행을 완전히 정리한다 (총무 전용).
 *
 * 되돌리려면 초대 링크로 다시 참여하면 된다 — 그때 표시명을 새로 입력한다.
 * 표시명은 감사 기록에 남기므로 "누가 있었는지"의 흔적은 사라지지 않는다.
 */
export async function purgeMember(ctx: TripContext, targetUserId: string): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('여행 만든 사람만 정리할 수 있습니다');
  if (ctx.userId === targetUserId) throw badRequest('자기 자신은 정리할 수 없습니다');

  const info = (await leftMembers(ctx)).find((m) => m.userId === targetUserId);
  if (!info) throw notFound('나간 멤버가 아닙니다');

  if (!info.purgeable) {
    throw badRequest(
      `${info.displayName} 님은 기록이 남아 있어 정리할 수 없습니다 ` +
        `(결제 ${info.paidCount}건 · 분담 ${info.shareCount}건 · 정산 ${info.settlementCount}건 · 차수 ${info.roundCount}건). ` +
        '지출·정산 화면에서 이름이 필요합니다.',
    );
  }

  await db.transaction(async (tx) => {
    // 준비물의 담당자·확인자 표시만 비운다 (재무 기록이 아니라 화면 표시용이다)
    await tx.execute(raw`
      UPDATE packing_items SET assignee = NULL
       WHERE trip_id = ${ctx.tripId} AND assignee = ${targetUserId}
    `);
    await tx.execute(raw`
      UPDATE packing_items SET checked_at = NULL, checked_by = NULL
       WHERE trip_id = ${ctx.tripId} AND checked_by = ${targetUserId}
    `);
    await tx
      .delete(tripMembers)
      .where(
        and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, targetUserId)),
      );
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'member.purge',
    targetType: 'member',
    targetId: targetUserId,
    // 표시명을 남긴다 — 행을 지워도 누가 있었는지는 추적할 수 있어야 한다
    diff: { displayName: info.displayName, leftAt: info.leftAt },
  });
}

export async function isMember(tripId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .where(
      and(
        eq(tripMembers.tripId, tripId),
        eq(tripMembers.userId, userId),
        isNull(tripMembers.leftAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Sign in with Apple 로 들어온 사람 (0020).
 *
 * **닉네임은 처음 만들 때만 정한다.** 애플은 이름을 첫 로그인에만 주고 그 뒤로는 빈 값을
 * 보내므로, 매번 덮어쓰면 두 번째 로그인부터 전부 `Apple 사용자` 가 된다.
 * refresh token 은 새로 받았을 때만 바꾼다 — 교환이 실패한 로그인이 멀쩡한 토큰을 지우면
 * 탈퇴할 때 revoke 를 못 한다.
 */
export async function upsertUserByApple(profile: {
  appleSub: string;
  nickname: string;
  refreshToken: string | null;
}): Promise<{ id: string; nickname: string; tokenVersion: number }> {
  const [row] = await db
    .insert(users)
    .values({
      appleSub: profile.appleSub,
      appleRefreshToken: profile.refreshToken,
      nickname: profile.nickname,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.appleSub,
      set: {
        lastSeenAt: new Date(),
        ...(profile.refreshToken ? { appleRefreshToken: profile.refreshToken } : {}),
      },
    })
    .returning({ id: users.id, nickname: users.nickname, tokenVersion: users.tokenVersion });

  if (!row) throw new Error('사용자 저장 실패');
  return row;
}
