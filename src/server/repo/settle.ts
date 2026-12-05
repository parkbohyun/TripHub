import { and, desc, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { contributions, settlements, tripMembers } from '@/db/schema';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { summarize, type SettlementSummary } from '@/lib/settlement';
import type { TripContext } from '../auth';
import { formatAmount } from '@/lib/money';
import { pushFireAndForget } from '../push';
import { audit } from './audit';
import { displayNames, settlementInputs } from './trips';
import { assertUndoable } from './undo';

export interface SettlementView extends SettlementSummary {
  /** owner 가 [정산 확정] 을 눌러 스냅샷한 송금 목록 */
  snapshot: {
    id: string;
    fromUser: string;
    toUser: string;
    amount: number;
    status: string;
    memo: string | null;
    sentAt: Date | null;
    confirmedAt: Date | null;
  }[];
  /** 확정 이후에 추가된 지출 건수 — 화면에 별도 섹션으로 알린다 */
  addedAfterFinalize: number;
  /** 보낸 돈(회비·선입금) 목록 — 순잔액에 이미 반영된 상태로 함께 보여준다 */
  contributions: ContributionRow[];
}

export interface ContributionRow {
  id: string;
  fromUser: string;
  toUser: string;
  amount: number;
  memo: string | null;
  createdBy: string;
  createdAt: Date;
}

export async function getSettlement(
  ctx: TripContext,
  /**
   * 송금 경로를 한 사람에게 모아서 미리 볼 때 그 사람. **저장하지 않는다** —
   * 확정 전 미리보기용이고, 확정하면 그 결과가 `settlements` 스냅샷으로 남는다.
   */
  payeeUserId?: string,
): Promise<SettlementView> {
  const inputs = await settlementInputs(ctx);
  const summary = summarize({ ...inputs, ...(payeeUserId ? { payeeUserId } : {}) });

  const snapshot = await db
    .select()
    .from(settlements)
    .where(eq(settlements.tripId, ctx.tripId))
    .orderBy(settlements.createdAt);

  const active = snapshot.filter((s) => s.status !== 'canceled');

  const [addedRow] = active.length
    ? await db.execute<{ n: string }>(raw`
        SELECT count(*)::text AS n FROM expenses
         WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
           AND created_at > (SELECT max(created_at) FROM settlements
                              WHERE trip_id = ${ctx.tripId} AND status <> 'canceled')
      `)
    : [{ n: '0' }];

  return {
    ...summary,
    snapshot: active.map((s) => ({
      id: s.id,
      fromUser: s.fromUser,
      toUser: s.toUser,
      amount: s.amount,
      status: s.status,
      memo: s.memo,
      sentAt: s.sentAt,
      confirmedAt: s.confirmedAt,
    })),
    addedAfterFinalize: Number(addedRow?.n ?? 0),
    contributions: await listContributions(ctx),
  };
}

/* ────────────────────────── 보낸 돈 (회비·선입금) ────────────────────────── */

export async function listContributions(ctx: TripContext): Promise<ContributionRow[]> {
  return db
    .select({
      id: contributions.id,
      fromUser: contributions.fromUser,
      toUser: contributions.toUser,
      amount: contributions.amount,
      memo: contributions.memo,
      createdBy: contributions.createdBy,
      createdAt: contributions.createdAt,
    })
    .from(contributions)
    .where(and(eq(contributions.tripId, ctx.tripId), isNull(contributions.deletedAt)))
    .orderBy(desc(contributions.createdAt));
}

/**
 * 보낸 돈 기록. 회비 선입금과 개별 송금이 **같은 것**이다 — 둘 다 "이미 오간 돈" 이다.
 *
 * **적는 순간 확정이다.** `settlements` 와 달리 받는 쪽 확인 단계를 두지 않는다:
 *  - 정산 송금은 앱이 "이 금액을 보내라" 고 지시한 것이라 실제로 보냈는지 확인이 필요하다.
 *  - 보낸 돈은 **이미 벌어진 일을 사람이 적는 것**이다. 여기에 확인 단계를 또 두면
 *    회비를 걷는 동안 아무것도 반영되지 않아 "모자란 돈만 정산" 이 동작하지 않는다.
 *
 * 그래서 **누가 적을 수 있는지**로 대신 막는다 — 당사자(보낸 사람·받은 사람) 또는 총무.
 * 제3자가 남의 송금을 적으면 그건 근거 없는 기록이다.
 */
export async function addContribution(
  ctx: TripContext,
  input: { fromUser: string; toUser: string; amount: number; memo?: string | null },
): Promise<ContributionRow> {
  if (ctx.role === 'viewer') throw forbidden('보기 권한만 있습니다');
  if (input.fromUser === input.toUser) throw badRequest('보낸 사람과 받은 사람이 같습니다');
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw badRequest('금액은 0보다 큰 정수여야 합니다');
  }

  const involved = ctx.userId === input.fromUser || ctx.userId === input.toUser;
  if (!involved && ctx.role !== 'owner') {
    throw forbidden('내가 주고받은 돈이거나 총무일 때만 적을 수 있습니다');
  }

  await assertTripMembers(ctx.tripId, [input.fromUser, input.toUser]);

  const [row] = await db
    .insert(contributions)
    .values({
      tripId: ctx.tripId,
      fromUser: input.fromUser,
      toUser: input.toUser,
      amount: input.amount,
      memo: input.memo ?? null,
      createdBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('보낸 돈 기록 실패');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'contribution.create',
    targetType: 'contribution',
    targetId: row.id,
    diff: { from: input.fromUser, to: input.toUser, amount: input.amount },
  });

  const names = await displayNames(ctx.tripId);
  const { baseCurrency } = await settlementInputs(ctx);
  const money = `${formatAmount(input.amount, baseCurrency)}원`;

  /**
   * 받은 사람에게 알린다 — 내 잔액이 바뀌는 사건이다.
   * 내가 적은 것이면 나에게 보내지 않는다(`pushFireAndForget` 대상에서 제외).
   */
  pushFireAndForget(
    [input.fromUser, input.toUser].filter((u) => u !== ctx.userId),
    {
      title: '보낸 돈이 기록됐어요',
      body: `${names.get(input.fromUser) ?? '상대'} → ${names.get(input.toUser) ?? '상대'} ${money}`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    },
  );

  return {
    id: row.id,
    fromUser: row.fromUser,
    toUser: row.toUser,
    amount: row.amount,
    memo: row.memo,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

/**
 * 보낸 돈 삭제 (soft delete).
 *
 * 금액을 고치는 경로를 두지 않는다 — 지우고 다시 적게 한다. 수정을 허용하면
 * "내가 확인했을 때는 3만원이었는데" 가 되고, 상대의 잔액이 조용히 바뀐다.
 * 지우고 새로 적으면 두 줄이 이력에 남아 무슨 일이 있었는지 읽을 수 있다.
 */
export async function deleteContribution(ctx: TripContext, id: string): Promise<void> {
  const [row] = await db
    .select()
    .from(contributions)
    .where(and(eq(contributions.id, id), eq(contributions.tripId, ctx.tripId)))
    .limit(1);

  if (!row || row.deletedAt) throw notFound('보낸 돈 기록을 찾을 수 없습니다');

  const involved = ctx.userId === row.fromUser || ctx.userId === row.toUser;
  if (!involved && ctx.role !== 'owner') {
    throw forbidden('내가 주고받은 돈이거나 총무일 때만 지울 수 있습니다');
  }

  await db.update(contributions).set({ deletedAt: new Date() }).where(eq(contributions.id, id));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'contribution.delete',
    targetType: 'contribution',
    targetId: id,
    diff: { from: row.fromUser, to: row.toUser, amount: row.amount },
  });
}

/** 보낸 돈 되돌리기 — 규칙은 `./undo` 참고 */
export async function restoreContribution(ctx: TripContext, id: string): Promise<void> {
  const [row] = await db
    .select()
    .from(contributions)
    .where(and(eq(contributions.id, id), eq(contributions.tripId, ctx.tripId)))
    .limit(1);

  if (!row) throw notFound('보낸 돈 기록을 찾을 수 없습니다');

  const involved = ctx.userId === row.fromUser || ctx.userId === row.toUser;
  if (!involved && ctx.role !== 'owner') {
    throw forbidden('내가 주고받은 돈이거나 총무일 때만 되돌릴 수 있습니다');
  }
  assertUndoable(row.deletedAt, '삭제된 보낸 돈 기록');

  await db.update(contributions).set({ deletedAt: null }).where(eq(contributions.id, id));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'contribution.restore',
    targetType: 'contribution',
    targetId: id,
    diff: { from: row.fromUser, to: row.toUser, amount: row.amount },
  });
}

/** 두 사람이 이 여행의 멤버인지 — 나간 멤버도 허용한다(과거 송금이 남아 있다) */
async function assertTripMembers(tripId: string, userIds: string[]): Promise<void> {
  const rows = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .where(eq(tripMembers.tripId, tripId));
  const known = new Set(rows.map((r) => r.userId));
  if (userIds.some((id) => !known.has(id))) {
    throw badRequest('이 여행의 멤버가 아닌 사람이 포함되어 있습니다');
  }
}

/**
 * 정산 확정. 현재 계산된 송금 경로를 불변 스냅샷으로 남긴다.
 * 확정 전에는 지출이 바뀔 때마다 경로가 계속 재계산되지만(저장 안 함),
 * 확정 후에는 이 행들이 "합의된 결과"가 된다.
 */
export async function finalizeSettlement(
  ctx: TripContext,
  /**
   * 정산을 받을(모아줄) 사람. 지정하면 **보낼 사람 전원이 이 사람에게** 보내고 이 사람이
   * 받을 사람들에게 보낸다. 지정하지 않으면 송금 건수가 최소인 경로를 엔진이 고른다.
   *
   * 실무에서 가장 흔한 요구가 "총무에게 다 보내고 총무가 정리" 다. 그때 사용자가 원하는
   * 것은 건수 최소화가 아니라 **거래 상대를 한 명으로 고정하는 것**이다 — 서로 계좌를
   * 모르는 사람끼리 보내게 되는 일도 이 방식이 막아준다.
   */
  payeeUserId?: string,
): Promise<SettlementView> {
  if (ctx.role !== 'owner') throw forbidden('여행 만든 사람만 정산을 확정할 수 있습니다');

  const inputs = await settlementInputs(ctx);
  if (payeeUserId && !inputs.members.includes(payeeUserId)) {
    throw badRequest('정산을 모아줄 사람이 이 여행의 멤버가 아닙니다');
  }
  const summary = summarize({ ...inputs, ...(payeeUserId ? { payeeUserId } : {}) });

  if (summary.transfers.length === 0) {
    throw badRequest('정산할 금액이 없습니다');
  }

  const pending = await db
    .select({ id: settlements.id, status: settlements.status })
    .from(settlements)
    .where(eq(settlements.tripId, ctx.tripId));

  if (pending.some((s) => s.status === 'pending' || s.status === 'sent')) {
    throw conflict('이미 진행 중인 정산이 있습니다. 취소한 뒤 다시 확정해 주세요.');
  }

  await db.insert(settlements).values(
    summary.transfers.map((t) => ({
      tripId: ctx.tripId,
      fromUser: t.from,
      toUser: t.to,
      amount: t.amount,
    })),
  );

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'settlement.finalize',
    targetType: 'settlement',
    diff: { transfers: summary.transfers.length, total: summary.total },
  });

  // 보낼 돈이 있는 사람에게만 알린다. 받을 사람은 상대가 "보냈어요" 할 때 알림을 받는다.
  const names = await displayNames(ctx.tripId);
  const currency = inputs.baseCurrency;
  for (const t of summary.transfers) {
    if (t.from === ctx.userId) continue; // 확정을 누른 본인에게는 보내지 않는다
    pushFireAndForget([t.from], {
      title: '정산이 확정됐어요',
      body: `${names.get(t.to) ?? '상대'}님에게 ${formatAmount(t.amount, currency)}원 보내기`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  }

  return getSettlement(ctx);
}

/** 확정 취소 — 스냅샷은 지우지 않고 canceled 로 남긴다 (이력 보존) */
export async function cancelSettlement(ctx: TripContext): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('여행 만든 사람만 취소할 수 있습니다');

  const rows = await db
    .update(settlements)
    .set({ status: 'canceled' })
    .where(
      and(
        eq(settlements.tripId, ctx.tripId),
        raw`${settlements.status} IN ('pending','sent')`,
      ),
    )
    .returning({ id: settlements.id });

  if (rows.length === 0) throw badRequest('취소할 정산이 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'settlement.cancel',
    targetType: 'settlement',
    diff: { canceled: rows.length },
  });
}

/**
 * "보냈어요" 표시. **보낸 사람과 받는 사람 둘 다 할 수 있다.**
 *
 * 왜 받는 사람도 되는가: 보낸 사람이 표시를 잊는 일이 흔하다. 현금을 직접 건넸거나
 * 이미 입금된 것을 받는 사람이 확인했는데, 장부가 "보내기 대기" 로 멈춰 있으면
 * 정산이 며칠씩 안 끝난다. **받는 사람은 돈이 왔다는 것을 실제로 알 수 있는 사람**이다.
 *
 * 그래도 `sent` 는 여전히 **잔액에 영향을 주지 않는다.** 순잔액이 지워지는 것은
 * `confirmed`(받는 사람의 확인)뿐이다 — 그 원칙은 그대로다.
 * 받는 사람이라면 보통 `보냈어요` 를 거치지 않고 바로 `받았어요` 를 누르는 게 맞고,
 * 화면도 그쪽을 기본으로 보여준다.
 */
export async function markSent(ctx: TripContext, id: string, memo?: string): Promise<void> {
  const row = await getOwned(ctx, id);
  const isSender = row.fromUser === ctx.userId;
  const isReceiver = row.toUser === ctx.userId;
  if (!isSender && !isReceiver) {
    throw forbidden('이 송금의 당사자만 표시할 수 있습니다');
  }
  if (row.status === 'confirmed') throw conflict('이미 완료된 송금입니다');
  if (row.status === 'canceled') throw conflict('취소된 정산입니다');

  await db
    .update(settlements)
    .set({ status: 'sent', sentAt: new Date(), ...(memo !== undefined ? { memo } : {}) })
    .where(eq(settlements.id, id));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'settlement.sent',
    targetType: 'settlement',
    targetId: id,
    // 누가 표시했는지 남긴다 — 나중에 "내가 안 눌렀는데" 를 가릴 수 있어야 한다
    diff: { amount: row.amount, to: row.toUser, by: isSender ? 'sender' : 'receiver' },
  });

  const names = await displayNames(ctx.tripId);
  const { baseCurrency } = await settlementInputs(ctx);
  const money = `${formatAmount(row.amount, baseCurrency)}원`;

  /**
   * **내가 한 일은 나에게 알리지 않는다.** 누가 눌렀는지에 따라 상대가 달라진다.
   *  - 보낸 사람이 표시 → 받는 사람에게 "확인해 주세요" (이 알림이 없으면 며칠씩 멈춘다)
   *  - 받는 사람이 표시 → 보낸 사람에게 "상대가 확인 중" (내 표시를 잊고 또 보내는 일을 막는다)
   */
  if (isSender) {
    pushFireAndForget([row.toUser], {
      title: '입금 확인이 필요해요',
      body: `${names.get(row.fromUser) ?? '상대'}님이 ${money}을 보냈다고 표시했습니다`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  } else {
    pushFireAndForget([row.fromUser], {
      title: '보냄으로 표시됐어요',
      body: `${names.get(row.toUser) ?? '상대'}님이 ${money} 보낸 것으로 표시했습니다`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  }
}

/**
 * 받은 사람이 "확인". **이 시점에만** 순잔액 계산에 반영된다.
 * 보냈다는 표시만으로 잔액을 지우면 착오·분쟁이 생긴다 — 받은 쪽 확인이 진실의 기준이다.
 */
export async function confirmReceived(ctx: TripContext, id: string): Promise<void> {
  const row = await getOwned(ctx, id);
  if (row.toUser !== ctx.userId) throw forbidden('받는 사람만 확인할 수 있습니다');
  if (row.status === 'confirmed') throw conflict('이미 확인했습니다');
  if (row.status === 'canceled') throw conflict('취소된 정산입니다');

  await db
    .update(settlements)
    .set({ status: 'confirmed', confirmedAt: new Date() })
    .where(eq(settlements.id, id));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'settlement.confirm',
    targetType: 'settlement',
    targetId: id,
    diff: { amount: row.amount, from: row.fromUser },
  });

  const names = await displayNames(ctx.tripId);
  const { baseCurrency } = await settlementInputs(ctx);
  pushFireAndForget([row.fromUser], {
    title: '입금이 확인됐어요',
    body: `${names.get(row.toUser) ?? '상대'}님이 ${formatAmount(row.amount, baseCurrency)}원 수령을 확인했습니다`,
    url: `/t/${ctx.tripId}/settle`,
    tag: `settle-${ctx.tripId}`,
  });
}

/**
 * 라우트가 `/api/settlements/[id]` 라서 tripId 를 먼저 알아내야 requireMember 를 걸 수 있다.
 * 존재 여부만 확인하고 내용은 돌려주지 않는다.
 */
export async function tripIdOfSettlement(id: string): Promise<string> {
  const [row] = await db
    .select({ tripId: settlements.tripId })
    .from(settlements)
    .where(eq(settlements.id, id))
    .limit(1);
  if (!row) throw notFound('정산 항목을 찾을 수 없습니다');
  return row.tripId;
}

async function getOwned(ctx: TripContext, id: string) {
  const [row] = await db
    .select()
    .from(settlements)
    .where(and(eq(settlements.id, id), eq(settlements.tripId, ctx.tripId)))
    .limit(1);
  if (!row) throw notFound('정산 항목을 찾을 수 없습니다');
  return row;
}
