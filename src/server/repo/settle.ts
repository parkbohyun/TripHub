import { and, desc, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { contributions, settlements, tripMembers, tripPots } from '@/db/schema';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { summarize, type SettlementSummary } from '@/lib/settlement';
import type { TripContext } from '../auth';
import { formatAmount } from '@/lib/money';
import { pushFireAndForget } from '../push';
import { audit } from './audit';
import { displayNames, settlementInputs, tripCurrency } from './trips';
import { assertUndoable } from './undo';

/**
 * 모임통장을 **대신 조작할 수 있는가** (0019).
 *
 * 통장은 로그인할 수 없으므로 "보냈어요"·"받았어요" 를 누를 수 없다. 그 일은
 * **주인(`ownerUserId`)** 이 한다 — 실제 계좌에 접근하는 사람이기 때문이다.
 * 총무도 허용한다: 주인이 앱을 안 보는 모임에서 정산이 영원히 멈추는 것보다,
 * 총무가 대신 표시하고 감사 로그에 누가 눌렀는지 남는 편이 낫다.
 */
async function potActor(
  ctx: TripContext,
): Promise<{ ledgerUserId: string; canAct: boolean } | null> {
  const [pot] = await db
    .select({ ledgerUserId: tripPots.ledgerUserId, ownerUserId: tripPots.ownerUserId })
    .from(tripPots)
    .where(eq(tripPots.tripId, ctx.tripId))
    .limit(1);

  if (!pot) return null;
  return {
    ledgerUserId: pot.ledgerUserId,
    canAct: pot.ownerUserId === ctx.userId || ctx.role === 'owner',
  };
}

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
  /**
   * 셋을 한꺼번에 띄운다 (성능 검토 P2). 서로를 기다릴 이유가 없다 —
   * 전에는 `settlementInputs` → 스냅샷 → 보낸 돈을 하나씩 `await` 했다.
   */
  const [inputs, snapshot, contributionRows] = await Promise.all([
    settlementInputs(ctx),
    db.select().from(settlements).where(eq(settlements.tripId, ctx.tripId)).orderBy(settlements.createdAt),
    listContributions(ctx),
  ]);

  const summary = summarize({ ...inputs, ...(payeeUserId ? { payeeUserId } : {}) });
  const active = snapshot.filter((s) => s.status !== 'canceled');

  /**
   * 이것만 앞의 결과를 본다 — 살아있는 정산이 없으면 셀 것도 없고,
   * 그때 쿼리를 아예 내지 않는 편이 낫다 (대부분의 여행이 여기에 해당한다).
   */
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
    contributions: contributionRows,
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

  /**
   * **모임통장이 한쪽이면 주인(또는 총무)만 적을 수 있다** (0019).
   *
   * 통장은 로그인하지 않으므로 "당사자" 가 누를 수 없다. 그 돈을 실제로 움직이는
   * 사람이 주인이고, 그 사람이 적는 것이 근거 있는 기록이다. 이 경로가 필요한
   * 이유: 여행 중에 통장에서 누군가에게 미리 돌려주는 일이 실제로 있다 — 그걸
   * 적을 자리가 없으면 정산 확정 때 금액이 겹친다.
   */
  const pot = await potActor(ctx);
  const potIsParty =
    pot !== null && (pot.ledgerUserId === input.fromUser || pot.ledgerUserId === input.toUser);

  if (potIsParty && !pot!.canAct) {
    throw forbidden('모임통장이 주고받은 돈은 통장 주인이나 총무만 적을 수 있습니다');
  }

  const involved = ctx.userId === input.fromUser || ctx.userId === input.toUser;
  if (!involved && !potIsParty && ctx.role !== 'owner') {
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
  const baseCurrency = await tripCurrency(ctx.tripId);
  const money = `${formatAmount(input.amount, baseCurrency)}원`;

  /**
   * 받은 사람에게 알린다 — 내 잔액이 바뀌는 사건이다.
   * 내가 적은 것이면 나에게 보내지 않는다(`pushFireAndForget` 대상에서 제외).
   *
   * **통장은 대상이 아니다** (0019) — 구독이 없어 조용히 실패하겠지만, 사람이 아닌
   * 계정에 알림을 보내려 하는 코드는 읽는 사람을 헷갈리게 한다. 통장 쪽 소식이
   * 필요한 사람은 주인이고, 그 사람은 보통 이 기록을 적는 당사자다.
   */
  pushFireAndForget(
    [input.fromUser, input.toUser].filter(
      (u) => u !== ctx.userId && u !== pot?.ledgerUserId,
    ),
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

  /** 통장이 한쪽이면 주인(또는 총무)만 — `addContribution` 과 같은 규칙 (0019) */
  const pot = await potActor(ctx);
  const potIsParty =
    pot !== null && (pot.ledgerUserId === row.fromUser || pot.ledgerUserId === row.toUser);
  if (potIsParty && !pot!.canAct) {
    throw forbidden('모임통장이 주고받은 돈은 통장 주인이나 총무만 지울 수 있습니다');
  }

  const involved = ctx.userId === row.fromUser || ctx.userId === row.toUser;
  if (!involved && !potIsParty && ctx.role !== 'owner') {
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

  /** 통장이 한쪽이면 주인(또는 총무)만 — `addContribution` 과 같은 규칙 (0019) */
  const pot = await potActor(ctx);
  const potIsParty =
    pot !== null && (pot.ledgerUserId === row.fromUser || pot.ledgerUserId === row.toUser);
  if (potIsParty && !pot!.canAct) {
    throw forbidden('모임통장이 주고받은 돈은 통장 주인이나 총무만 되돌릴 수 있습니다');
  }

  const involved = ctx.userId === row.fromUser || ctx.userId === row.toUser;
  if (!involved && !potIsParty && ctx.role !== 'owner') {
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

/**
 * 두 쪽이 이 여행의 멤버인지 — 나간 멤버도 허용한다(과거 송금이 남아 있다).
 *
 * **모임통장도 통과한다** (0019). 통장은 `trip_members` 에 행이 있고, 오간 돈의
 * 한쪽이 될 수 있다 (회비 반영·여행 중 선환급). 누가 적을 수 있는지는
 * 위에서 이미 걸렀다 (`potActor`).
 */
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
  /**
   * **통장에게 모아줄 수는 없다** (0019). `transfersVia` 는 "전원이 이 사람에게
   * 보내고 이 사람이 다시 보낸다" 인데, 통장은 받은 돈을 다시 보내는 주체가 아니라
   * 이미 그 돈을 들고 있는 자리다. 지정하면 통장이 자기 돈을 자기에게 보내는
   * 경로가 생긴다.
   */
  if (payeeUserId && payeeUserId === inputs.potUserId) {
    throw badRequest('모임통장은 정산을 모아주는 대상이 될 수 없습니다');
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

  /**
   * 보낼 돈이 있는 사람에게만 알린다. 받을 사람은 상대가 "보냈어요" 할 때 알림을 받는다.
   *
   * **통장이 보내는 줄은 주인에게 보낸다** (0019). 통장은 알림을 받을 수 없고,
   * 그 송금을 실제로 실행하는 사람이 주인이다 — 그 사람이 모르면 환급이 멈춘다.
   */
  const names = await displayNames(ctx.tripId);
  const currency = inputs.baseCurrency;
  const pot = await potActor(ctx);
  const [potOwner] = pot
    ? await db
        .select({ ownerUserId: tripPots.ownerUserId })
        .from(tripPots)
        .where(eq(tripPots.tripId, ctx.tripId))
        .limit(1)
    : [];

  for (const t of summary.transfers) {
    const isPot = pot !== null && t.from === pot.ledgerUserId;
    const notifyTo = isPot ? potOwner?.ownerUserId : t.from;
    if (!notifyTo || notifyTo === ctx.userId) continue; // 확정을 누른 본인에게는 보내지 않는다
    pushFireAndForget([notifyTo], {
      title: '정산이 확정됐어요',
      body: isPot
        ? `${names.get(t.from) ?? '모임통장'}에서 ${names.get(t.to) ?? '상대'}님에게 ${formatAmount(t.amount, currency)}원 보내기`
        : `${names.get(t.to) ?? '상대'}님에게 ${formatAmount(t.amount, currency)}원 보내기`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  }

  return getSettlement(ctx);
}

/**
 * 확정 취소 — 스냅샷은 지우지 않고 canceled 로 남긴다 (이력 보존)
 *
 * ## 완료된 뒤에도 취소할 수 있다
 *
 * 전에는 `pending`·`sent` 만 취소했다. 그래서 **전원이 `받았어요` 를 누른 뒤에는
 * 취소할 방법이 없었다** — 취소할 행이 없으니 `취소할 정산이 없습니다` 가 떴고,
 * 화면에서도 버튼이 사라졌다. 그런데 정산을 다시 해야 하는 상황은 보통 그 **다음에**
 * 온다: 늦게 올라온 영수증, 빠진 지출, 잘못 넣은 분담자. 그때 총무가 할 수 있는 일이
 * 없으면 여행 하나가 통째로 막힌다.
 *
 * ## 완료된 송금은 **`contributions` 로 옮긴다** (이게 핵심이다)
 *
 * `confirmed` 를 그냥 `canceled` 로 바꾸면 그 돈이 `confirmedTransfers` 에서
 * 빠진다 (`settlementInputs`) — **이미 실제로 오간 돈이 장부에서 사라지고 갚은
 * 빚이 되살아난다.** 받은 사람이 돈을 토해내야 하는 계산이 조용히 만들어지는 셈이다.
 *
 * 그래서 같은 트랜잭션에서 `contributions` 에 한 줄씩 옮겨 적는다. 그쪽은 정의가
 * **"이미 오간 돈"** 이고 (`addContribution` 주석) 같은 `confirmedTransfers` 에
 * 합쳐지므로, **취소 전후로 전원의 순잔액이 한 푼도 달라지지 않는다.** 바뀌는 것은
 * "합의된 결과" 라는 지위뿐이다 — 그걸 내려놓는 것이 확정 취소의 뜻이다.
 *
 * 부분 취소(일부만 완료된 상태)도 같은 규칙을 쓴다. 규칙이 두 벌이면 완료된 송금이
 * `확정된 송금` 섹션에 남아 **취소 버튼 없는 상태로 굳는다** — 위에 적은 그 막힘이다.
 */
export async function cancelSettlement(ctx: TripContext): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('여행 만든 사람만 취소할 수 있습니다');

  const rows = await db
    .select()
    .from(settlements)
    .where(
      and(eq(settlements.tripId, ctx.tripId), raw`${settlements.status} <> 'canceled'`),
    );

  if (rows.length === 0) throw badRequest('취소할 정산이 없습니다');

  /** 실제로 돈이 오간 줄. 이 줄들은 잔액에 반영돼 있으므로 **잃어버리면 안 된다** */
  const moved = rows.filter((r) => r.status === 'confirmed');

  await db.transaction(async (tx) => {
    await tx
      .update(settlements)
      .set({ status: 'canceled' })
      .where(
        and(eq(settlements.tripId, ctx.tripId), raw`${settlements.status} <> 'canceled'`),
      );

    if (moved.length > 0) {
      await tx.insert(contributions).values(
        moved.map((r) => ({
          tripId: ctx.tripId,
          fromUser: r.fromUser,
          toUser: r.toUser,
          amount: r.amount,
          /**
           * 왜 이 줄이 생겼는지 적는다 — 금액만 남으면 나중에 아무도 설명할 수 없다
           * (`contributions.memo` 주석). 보낸 사람이 남긴 메모가 있으면 함께 보존한다.
           */
          memo: r.memo?.trim()
            ? `확정 취소로 이관된 정산 송금 · ${r.memo.trim()}`
            : '확정 취소로 이관된 정산 송금',
          createdBy: ctx.userId,
        })),
      );
    }
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'settlement.cancel',
    targetType: 'settlement',
    // 완료분을 몇 줄 옮겼는지 남긴다 — "잔액이 왜 그대로인가" 의 답이 여기 있다
    diff: { canceled: rows.length, movedToContributions: moved.length },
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
  /**
   * **통장 쪽은 주인이 대신 누른다** (0019). 통장은 로그인할 수 없으므로 당사자
   * 판정에 걸리지 않는다 — 그러면 "모임통장 → 나" 환급이 영원히 보내기 대기로
   * 남는다. 실제로 그 이체를 하는 사람이 주인이고, 그 사람이 당사자다.
   */
  const pot = await potActor(ctx);
  const potSide = pot !== null && pot.canAct;
  const isSender = row.fromUser === ctx.userId || (potSide && row.fromUser === pot!.ledgerUserId);
  const isReceiver = row.toUser === ctx.userId || (potSide && row.toUser === pot!.ledgerUserId);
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
  const baseCurrency = await tripCurrency(ctx.tripId);
  const money = `${formatAmount(row.amount, baseCurrency)}원`;

  /**
   * **내가 한 일은 나에게 알리지 않는다.** 누가 눌렀는지에 따라 상대가 달라진다.
   *  - 보낸 사람이 표시 → 받는 사람에게 "확인해 주세요" (이 알림이 없으면 며칠씩 멈춘다)
   *  - 받는 사람이 표시 → 보낸 사람에게 "상대가 확인 중" (내 표시를 잊고 또 보내는 일을 막는다)
   */
  /** 통장 쪽으로 가야 하는 알림은 **주인에게** 보낸다 (0019) */
  const reroute = await potNotifyTarget(ctx);

  if (isSender) {
    pushFireAndForget(reroute(row.toUser), {
      title: '입금 확인이 필요해요',
      body: `${names.get(row.fromUser) ?? '상대'}님이 ${money}을 보냈다고 표시했습니다`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  } else {
    pushFireAndForget(reroute(row.fromUser), {
      title: '보냄으로 표시됐어요',
      body: `${names.get(row.toUser) ?? '상대'}님이 ${money} 보낸 것으로 표시했습니다`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `settle-${ctx.tripId}`,
    });
  }
}

/**
 * 알림 대상이 모임통장이면 **주인으로 바꿔 준다** (0019).
 *
 * 통장은 구독이 없으니 그냥 보내도 조용히 사라진다 — 그게 문제다. "입금 확인이
 * 필요해요" 가 아무에게도 가지 않으면 정산이 며칠씩 멈춘다. 행동해야 하는 사람은
 * 통장 주인이다. 자기가 누른 일은 자기에게 보내지 않는 규칙도 함께 지킨다.
 */
async function potNotifyTarget(ctx: TripContext): Promise<(userId: string) => string[]> {
  const [pot] = await db
    .select({ ledgerUserId: tripPots.ledgerUserId, ownerUserId: tripPots.ownerUserId })
    .from(tripPots)
    .where(eq(tripPots.tripId, ctx.tripId))
    .limit(1);

  return (userId: string) => {
    const target = pot && userId === pot.ledgerUserId ? pot.ownerUserId : userId;
    return target === ctx.userId ? [] : [target];
  };
}

/**
 * 받은 사람이 "확인". **이 시점에만** 순잔액 계산에 반영된다.
 * 보냈다는 표시만으로 잔액을 지우면 착오·분쟁이 생긴다 — 받은 쪽 확인이 진실의 기준이다.
 */
export async function confirmReceived(ctx: TripContext, id: string): Promise<void> {
  const row = await getOwned(ctx, id);
  /** 받는 쪽이 통장이면 주인이 확인한다 — 통장에 돈이 들어온 것을 아는 사람이다 (0019) */
  const pot = await potActor(ctx);
  const mine =
    row.toUser === ctx.userId ||
    (pot !== null && pot.canAct && row.toUser === pot.ledgerUserId);
  if (!mine) throw forbidden('받는 사람만 확인할 수 있습니다');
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
  const baseCurrency = await tripCurrency(ctx.tripId);
  const reroute = await potNotifyTarget(ctx);
  pushFireAndForget(reroute(row.fromUser), {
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
