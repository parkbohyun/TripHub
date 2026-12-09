import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import {
  expensePayers,
  expenses,
  expenseShares,
  tripMembers,
  tripPots,
  trips,
  users,
} from '@/db/schema';
import { badRequest, forbidden, isUniqueViolation, notFound } from '@/lib/errors';
import { formatAmount, toBase } from '@/lib/money';
import {
  computeShares,
  primaryPayer,
  resolvePayers,
  type SplitMethod,
} from '@/lib/settlement';
import { type TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit, diffOf } from './audit';
import { assertUndoable } from './undo';

export interface ExpenseInput {
  title: string;
  amount: number;
  currency?: string;
  fxRate?: number;
  category?: 'food' | 'drink' | 'stay' | 'move' | 'ticket' | 'shop' | 'etc';
  occurredAt?: string;
  /**
   * 결제자 한 명. `payers` 를 보내면 무시된다(그쪽에서 대표 결제자를 계산한다).
   * 결제자가 한 명인 지출이 대부분이고 오프라인 큐도 이 형태로 보내므로 남겨둔다.
   *
   * **`paidFromPot` 이면 생략할 수 있다** (0019) — 결제자는 통장의 장부상 계정이고
   * 서버가 정한다. 전에는 스키마가 필수로 요구해서 화면이 **의미 없는 자리채우기**로
   * 자기 id 를 보냈고, 그 값이 무시된다는 것을 주석으로만 알 수 있었다.
   */
  payerUserId?: string;
  /**
   * 여러 사람이 나눠 결제한 경우. 합계는 기준통화 환산액과 같아야 한다.
   * **입력 통화가 아니라 기준 통화 금액**이다 — 환산 오차가 사람별로 쪼개지면
   * 합계가 총액과 1원씩 어긋난다.
   */
  payers?: { userId: string; paidAmount: number }[];
  splitMethod?: SplitMethod;
  participants: { userId: string; weight?: number; exact?: number }[];
  memo?: string | null;
  /**
   * 오프라인 큐가 보내는 멱등키. 같은 키로 두 번 오면 새로 만들지 않고
   * 이미 만든 지출을 그대로 돌려준다 (금액이 두 배가 되는 것이 이 앱 최악의 실패다).
   */
  clientRequestId?: string | null;
  /**
   * **모임통장에서 나간 지출인가** (0018).
   *
   * `true` 면 결제자를 통장의 장부상 담당자로 **덮어쓴다** — 클라이언트가 보낸
   * `payerUserId`·`payers` 는 무시한다. 통장은 사람이 아니라서 결제자 자리에
   * 넣을 수 없고, 넣으면 `sum(순잔액) == 0` 이 깨진다 (`0018` 주석).
   */
  paidFromPot?: boolean;
}

export interface ExpenseRow {
  id: string;
  occurredAt: Date;
  title: string;
  category: string;
  amount: number;
  currency: string;
  fxRate: number;
  amountBase: number;
  /** 대표 결제자 — 목록·알림에 이름으로 나가는 한 명 */
  payerUserId: string;
  /** 실제로 낸 사람들. 결제자가 한 명이면 한 줄이다. */
  payers: { userId: string; paidAmount: number }[];
  splitMethod: string;
  /** 모임통장에서 나간 지출인가 (0018) — 화면이 결제자 이름 대신 통장을 보여준다 */
  paidFromPot: boolean;
  memo: string | null;
  receiptPath: string | null;
  createdBy: string;
  updatedAt: Date;
  shares: { userId: string; shareAmount: number; weight: number }[];
  /** 계산 근거 — 화면에 그대로 노출한다 */
  explain: string;
}

export async function listExpenses(ctx: TripContext): Promise<ExpenseRow[]> {
  const rows = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt)))
    .orderBy(desc(expenses.occurredAt));

  if (rows.length === 0) return [];

  const shareRows = await db
    .select({
      expenseId: expenseShares.expenseId,
      userId: expenseShares.userId,
      shareAmount: expenseShares.shareAmount,
      weight: expenseShares.weight,
    })
    .from(expenseShares)
    .innerJoin(expenses, eq(expenses.id, expenseShares.expenseId))
    .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt)));

  const payerRows = await db
    .select({
      expenseId: expensePayers.expenseId,
      userId: expensePayers.userId,
      paidAmount: expensePayers.paidAmount,
    })
    .from(expensePayers)
    .innerJoin(expenses, eq(expenses.id, expensePayers.expenseId))
    .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt)));

  const byExpense = new Map<string, ExpenseRow['shares']>();
  for (const s of shareRows) {
    const list = byExpense.get(s.expenseId) ?? [];
    list.push({ userId: s.userId, shareAmount: s.shareAmount, weight: s.weight });
    byExpense.set(s.expenseId, list);
  }

  const payersOf = new Map<string, ExpenseRow['payers']>();
  for (const p of payerRows) {
    const list = payersOf.get(p.expenseId) ?? [];
    list.push({ userId: p.userId, paidAmount: p.paidAmount });
    payersOf.set(p.expenseId, list);
  }

  return rows.map((r) => {
    const shares = byExpense.get(r.id) ?? [];
    /**
     * 결제자 행이 없으면 대표 결제자가 전액 낸 것으로 **보여준다.**
     * 마이그레이션 `0011` 이 기존 지출을 전부 채웠으므로 정상 경로에서는 일어나지 않지만,
     * 화면이 "결제자 없음" 으로 보이는 것보다 낫다 — 금액 정보는 지출 행에 이미 있다.
     */
    const payers = payersOf.get(r.id) ?? [
      { userId: r.payerUserId, paidAmount: r.amountBase },
    ];
    return {
      id: r.id,
      occurredAt: r.occurredAt,
      title: r.title,
      category: r.category,
      amount: r.amount,
      currency: r.currency,
      fxRate: r.fxRate,
      amountBase: r.amountBase,
      payerUserId: r.payerUserId,
      payers,
      splitMethod: r.splitMethod,
      paidFromPot: r.paidFromPot,
      memo: r.memo,
      receiptPath: r.receiptPath,
      createdBy: r.createdBy,
      updatedAt: r.updatedAt,
      shares,
      explain: explainOf(r.splitMethod, r.amountBase, shares, r.payerUserId),
    };
  });
}

/** 저장된 분담액으로부터 근거 문구를 만든다 (재계산하지 않는다 — 저장값이 진실) */
function explainOf(
  method: string,
  amountBase: number,
  shares: { userId: string; shareAmount: number }[],
  payerUserId: string,
): string {
  if (shares.length === 0) return '';
  const n = shares.length;
  if (method !== 'equal') {
    return `${method === 'exact' ? '직접 입력' : method === 'percent' ? '비율 분담' : '가중 분담'} · ${n}명`;
  }
  const min = Math.min(...shares.map((s) => s.shareAmount));
  const extra = shares.filter((s) => s.shareAmount > min);
  const head = `${n}명 균등 · 1인 ${min}`;
  if (extra.length === 0) return head;
  const payerIncluded = extra.some((s) => s.userId === payerUserId);
  return `${head} · 잔여 ${amountBase - min * n}은 ${payerIncluded ? '결제자 우선 ' : ''}${extra.length}명이 1씩 추가 부담`;
}

/**
 * 지출 1건 + 분담 N건을 한 트랜잭션에 저장한다.
 * 분담액은 반드시 정산 엔진이 계산한 값을 쓴다 (클라이언트가 보낸 금액을 믿지 않는다).
 */
/**
 * **모임통장 결제의 결제자를 정한다** (0019 에서 뜻이 바뀌었다).
 *
 * `0018` 은 통장의 **담당자(사람)** 를 결제자로 박았다. 통장을 FK 에 넣을 수 없다고
 * 봤기 때문인데, 그 결과 담당자의 개인 잔액에 "내 몫" 과 "내가 들고 있는 공금" 이
 * 섞였다 — 운영 데이터에서 6명 중 담당자 한 명만 숫자가 터진 원인이다. 게다가
 * 담당자를 바꿔도 **이미 입력한 통장 지출의 결제자는 따라오지 않아서** 통장 돈이
 * 두 사람에게 쪼개졌다.
 *
 * `0019` 는 통장에 **사람이 아닌 장부상 계정**을 준다(`users.kind='pot'`). 그래서
 * 결제자 자리에 통장을 그대로 넣을 수 있고, 통장이 장부의 참여자이므로
 * `sum(순잔액) == 0` 도 그대로 성립한다 — 엔진은 한 줄도 바뀌지 않았다.
 *
 * **주인(`ownerUserId`)은 보지 않는다.** 주인이 바뀌어도 이 값이 바뀌지 않는 것이
 * "주인 변경 시 기존 거래 기록 유지" 의 전부다.
 */
async function potPayer(tripId: string): Promise<string> {
  const [pot] = await db
    .select({ ledgerUserId: tripPots.ledgerUserId })
    .from(tripPots)
    .where(eq(tripPots.tripId, tripId))
    .limit(1);

  if (!pot) {
    throw badRequest('이 여행에는 모임통장이 등록되어 있지 않습니다');
  }
  return pot.ledgerUserId;
}

export async function createExpense(
  ctx: TripContext,
  input: ExpenseInput,
): Promise<{ id: string; explain: string; duplicate?: true }> {
  // 멱등 처리: 같은 키가 이미 있으면 아무것도 만들지 않는다.
  // (INSERT 단계의 유니크 인덱스가 최후 방어선이고, 이건 정상 경로의 빠른 길이다)
  if (input.clientRequestId) {
    const [existing] = await db
      .select({ id: expenses.id, splitMethod: expenses.splitMethod })
      .from(expenses)
      .where(
        and(
          eq(expenses.tripId, ctx.tripId),
          eq(expenses.clientRequestId, input.clientRequestId),
        ),
      )
      .limit(1);

    if (existing) {
      return { id: existing.id, explain: '이미 저장된 지출입니다', duplicate: true };
    }
  }

  const trip = await getTripCurrency(ctx.tripId);
  const paidFromPot = input.paidFromPot === true;

  if (!paidFromPot && !input.payerUserId) {
    throw badRequest('결제한 사람을 선택해 주세요');
  }

  /**
   * 통장 결제면 결제자 입력을 보지 않는다 — 아래에서 통째로 덮어쓴다. 분담자는
   * 어느 경우든 **사람**이어야 한다 (`assertMembers` 가 통장을 거부한다).
   */
  await assertMembers(ctx.tripId, [
    ...(paidFromPot
      ? []
      : [input.payerUserId!, ...(input.payers ?? []).map((p) => p.userId)]),
    ...input.participants.map((p) => p.userId),
  ]);

  const currency = (input.currency ?? trip.baseCurrency).toUpperCase();
  const fxRate = input.fxRate ?? 1;
  const amountBase = toBase(input.amount, currency, trip.baseCurrency, fxRate);

  /**
   * 결제자 목록이 **단일 진실**이다. 한 명만 받았으면 전액 한 줄로 만들고,
   * 대표 결제자는 거기서 다시 계산한다 — 클라이언트가 보낸 `payerUserId` 와 `payers` 가
   * 어긋나도 저장된 결과는 한 가지로 정해진다.
   */
  /**
   * 모임통장 결제는 **결제자 입력을 통째로 덮어쓴다.** 통장이 전액 낸 것으로
   * 기록한다 — 통장에서 나간 돈을 여러 사람이 나눠 낸 것으로 적을 수는 없다.
   */
  const payers = paidFromPot
    ? [{ userId: await potPayer(ctx.tripId), paidAmount: amountBase }]
    : resolvePayers({
        payerUserId: input.payerUserId!,
        amountBase,
        ...(input.payers ? { payers: input.payers } : {}),
      });
  const payerUserId = primaryPayer(payers);

  const { shares, explain } = computeShares({
    amountBase,
    method: input.splitMethod ?? 'equal',
    participants: input.participants,
    payerUserId,
  });

  const id = await insertWithShares();

  async function insertWithShares(): Promise<string> {
    try {
      return await runInsert();
    } catch (err) {
      // 두 탭이 동시에 같은 큐 항목을 보내면 위의 사전 조회를 둘 다 통과할 수 있다.
      // 그때는 유니크 인덱스가 막아주고, 여기서 이미 저장된 건을 찾아 돌려준다.
      /**
       * **`isUniqueViolation` 을 쓴다.** 전에는 `err.code === '23505'` 였는데
       * Drizzle 이 드라이버 오류를 감싸서 그 비교가 **늘 거짓**이었다 — 이 복구 경로가
       * 한 번도 동작하지 않고 있었다(사전 조회가 평소에 막아주니 드러나지 않았다).
       */
      if (isUniqueViolation(err) && input.clientRequestId) {
        const [existing] = await db
          .select({ id: expenses.id })
          .from(expenses)
          .where(
            and(
              eq(expenses.tripId, ctx.tripId),
              eq(expenses.clientRequestId, input.clientRequestId),
            ),
          )
          .limit(1);
        if (existing) return existing.id;
      }
      throw err;
    }
  }

  async function runInsert(): Promise<string> {
    return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(expenses)
      .values({
        tripId: ctx.tripId,
        occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
        title: input.title,
        category: input.category ?? 'etc',
        amount: input.amount,
        currency,
        fxRate,
        amountBase,
        payerUserId,
        splitMethod: input.splitMethod ?? 'equal',
        paidFromPot,
        memo: input.memo ?? null,
        clientRequestId: input.clientRequestId ?? null,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .returning({ id: expenses.id });

    if (!row) throw new Error('지출 생성 실패');

    // 결제자 행을 같은 트랜잭션에 넣는다 — 지연 제약 트리거가 커밋 시점에 합계를 본다
    await tx.insert(expensePayers).values(
      payers.map((p) => ({ expenseId: row.id, userId: p.userId, paidAmount: p.paidAmount })),
    );

    await tx.insert(expenseShares).values(
      [...shares].map(([userId, shareAmount]) => ({
        expenseId: row.id,
        userId,
        shareAmount,
        weight: input.participants.find((p) => p.userId === userId)?.weight ?? 1,
      })),
    );

    return row.id;
    });
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'expense.create',
    targetType: 'expense',
    targetId: id,
    diff: {
      title: input.title,
      amountBase,
      payerUserId,
      ...(payers.length > 1 ? { payers } : {}),
      // 낸 사람에 내가 없으면 남의 결제를 대신 입력한 것이다 — 기록에 남는다
      onBehalf: !payers.some((p) => p.userId === ctx.userId),
    },
  });

  notifyTrip({
    tripId: ctx.tripId,
    category: 'expense',
    actorId: ctx.userId,
    title: '지출이 등록됐어요',
    body: `${input.title} · ${formatAmount(amountBase, trip.baseCurrency)}원 (${
      shares.size
    }명 분담)`,
  });

  return { id, explain };
}

/**
 * **지출은 편집 권한이 있으면 남이 적은 것도 손댈 수 있다.**
 *
 * ## 왜 `canEditOwn`(만든 사람 또는 총무) 이 아닌가
 *
 * `updateExpense` 는 처음부터 편집자에게 전부 열려 있었다 — 금액·결제자·분담을
 * 고치는 것은 허용인데 **지우는 것만** 막혀 있었다. 그 조합은 말이 안 된다:
 * 편집자는 남이 적은 지출의 금액과 제목을 바꿔 **사실상 다른 지출로 덮어쓸 수**
 * 있었는데, 정작 올바른 방법(삭제 — 되돌릴 수 있고 이력이 남는다)은 막혀 있었다.
 *
 * 그리고 영수증을 모아 정리하는 사람이 총무 한 명이 아닌 모임이 많다. 잘못 올라온
 * 지출을 치우려면 올린 사람이 앱을 열 때까지 기다려야 했다.
 *
 * ## 열어도 되는 근거
 *
 * 삭제는 soft delete 이고 `restoreExpense` 로 되돌릴 수 있다. 누가 지웠는지
 * 감사 로그(`expense.delete`)에 남고, 여행 전체에 알림도 간다. 되돌릴 수 없거나
 * 조용히 사라지는 삭제라면 이 권한을 열지 않았다.
 *
 * **보기 권한(viewer)은 그대로 막는다.** 자기가 적은 것은 예외로 둔다 — 편집자였다가
 * 보기로 내려간 사람의 기록이 본인 손을 떠나 버리면 그게 더 이상하다.
 *
 * 예약·일정·준비물은 `canEditOwn` 을 그대로 쓴다. 그쪽은 "내가 추가한 것" 이라는
 * 규칙이 맞는 자리다 — 지출만 **장부**라서 다르다 (남의 줄을 치워야 합이 맞는다).
 */
function canEditExpense(ctx: TripContext, createdBy: string): boolean {
  return ctx.role !== 'viewer' || ctx.userId === createdBy;
}

/**
 * 수정. 금액·분담이 바뀌면 분담 행을 전부 교체한다.
 * 부분 갱신이 아니라 교체인 이유: 합계 불변식을 중간 상태로 깨뜨리지 않기 위해서다.
 */
export async function updateExpense(
  ctx: TripContext,
  expenseId: string,
  patch: Partial<ExpenseInput>,
): Promise<{ explain: string }> {
  const [before] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.tripId, ctx.tripId)))
    .limit(1);

  if (!before || before.deletedAt) throw notFound('지출을 찾을 수 없습니다');
  // 규칙은 `canEditExpense` 주석 — 수정·삭제·되돌리기가 **같은 규칙**을 쓴다
  if (!canEditExpense(ctx, before.createdBy)) throw forbidden('보기 권한만 있습니다');

  const trip = await getTripCurrency(ctx.tripId);
  const currency = (patch.currency ?? before.currency).toUpperCase();
  const fxRate = patch.fxRate ?? before.fxRate;
  const amount = patch.amount ?? before.amount;
  const amountBase = toBase(amount, currency, trip.baseCurrency, fxRate);
  const method = patch.splitMethod ?? (before.splitMethod as SplitMethod);

  // 참가자를 안 보냈으면 기존 분담자를 그대로 쓴다
  const participants =
    patch.participants ??
    (
      await db
        .select({ userId: expenseShares.userId, weight: expenseShares.weight })
        .from(expenseShares)
        .where(eq(expenseShares.expenseId, expenseId))
    ).map((s) => ({ userId: s.userId, weight: s.weight }));

  /**
   * 결제자를 어떻게 정하는가 — 세 경우를 구분한다.
   *
   *  1. `payers` 를 보냄        → 그대로 쓴다
   *  2. `payerUserId` 만 보냄   → 그 사람이 전액 낸 것으로 **바꾼다**
   *     (결제자를 한 명으로 고쳤다는 뜻이다. 기존 분할을 남겨두면 화면에서 바꾼 사람과
   *      저장된 내역이 달라진다)
   *  3. 둘 다 안 보냄           → 기존 결제자 내역을 유지한다. **단 금액이 바뀌면 유지할 수
   *     없다** — 합계가 총액과 어긋나 트리거가 거부한다. 그때는 대표 결제자 전액으로
   *     접는다(금액만 고치는 흔한 수정이 실패하지 않게).
   */
  const existingPayers = (
    await db
      .select({ userId: expensePayers.userId, paidAmount: expensePayers.paidAmount })
      .from(expensePayers)
      .where(eq(expensePayers.expenseId, expenseId))
  ).map((p) => ({ userId: p.userId, paidAmount: p.paidAmount }));

  const keptPayers =
    existingPayers.length > 0 &&
    existingPayers.reduce((s, p) => s + p.paidAmount, 0) === amountBase
      ? existingPayers
      : undefined;

  /**
   * 모임통장 결제 여부 (0018). 안 보내면 **기존 값을 유지한다** — 금액만 고치는
   * 흔한 수정이 통장 표시를 지워 버리면 안 된다.
   */
  const paidFromPot = patch.paidFromPot ?? before.paidFromPot;

  /**
   * **통장 결제를 끄면 결제자를 반드시 새로 받아야 한다** (0019).
   *
   * 기존 결제자는 통장의 장부상 계정이다. 그걸 그대로 유지하면 "통장이 낸 지출인데
   * 통장 결제가 아니다" 가 되고, DB 트리거(`trg_expense_payers_pot`)가 커밋 시점에
   * 거부한다 — 사용자는 이유를 알 수 없는 500 을 본다. 여기서 먼저 말해준다.
   */
  if (!paidFromPot && before.paidFromPot && !patch.payerUserId && !patch.payers) {
    throw badRequest('모임통장 결제를 해제하려면 결제한 사람을 선택해 주세요');
  }

  const payers = paidFromPot
    ? [{ userId: await potPayer(ctx.tripId), paidAmount: amountBase }]
    : patch.payers
      ? resolvePayers({
          payerUserId: patch.payerUserId ?? before.payerUserId,
          amountBase,
          payers: patch.payers,
        })
      : patch.payerUserId
        ? [{ userId: patch.payerUserId, paidAmount: amountBase }]
        : (keptPayers ?? [{ userId: before.payerUserId, paidAmount: amountBase }]);

  const payerUserId = primaryPayer(payers);

  /** 통장 결제면 결제자가 통장이므로 사람 검사에서 뺀다 (분담자는 늘 사람이다) */
  await assertMembers(ctx.tripId, [
    ...(paidFromPot ? [] : [payerUserId, ...payers.map((p) => p.userId)]),
    ...participants.map((p) => p.userId),
  ]);

  const { shares, explain } = computeShares({
    amountBase,
    method,
    participants,
    payerUserId,
  });

  await db.transaction(async (tx) => {
    await tx
      .update(expenses)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.occurredAt !== undefined ? { occurredAt: new Date(patch.occurredAt) } : {}),
        ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
        amount,
        currency,
        fxRate,
        amountBase,
        payerUserId,
        splitMethod: method,
        paidFromPot,
        updatedBy: ctx.userId,
      })
      .where(eq(expenses.id, expenseId));

    // 분담과 같은 이유로 **교체**다 — 부분 갱신은 중간 상태에서 합계를 깨뜨린다
    await tx.delete(expensePayers).where(eq(expensePayers.expenseId, expenseId));
    await tx.insert(expensePayers).values(
      payers.map((p) => ({ expenseId, userId: p.userId, paidAmount: p.paidAmount })),
    );

    await tx.delete(expenseShares).where(eq(expenseShares.expenseId, expenseId));
    await tx.insert(expenseShares).values(
      [...shares].map(([userId, shareAmount]) => ({
        expenseId,
        userId,
        shareAmount,
        weight: participants.find((p) => p.userId === userId)?.weight ?? 1,
      })),
    );
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'expense.update',
    targetType: 'expense',
    targetId: expenseId,
    diff: diffOf(before as unknown as Record<string, unknown>, {
      title: patch.title,
      amount,
      amountBase,
      payerUserId,
      splitMethod: method,
    }),
  });

  if (before.amountBase !== amountBase) {
    // 금액이 바뀌면 각자 부담액이 달라진다 — 이건 반드시 알아야 한다
    notifyTrip({
      tripId: ctx.tripId,
      category: 'expense',
      actorId: ctx.userId,
      title: '지출 금액이 변경됐어요',
      body: `${patch.title ?? before.title} · ${formatAmount(
        before.amountBase,
        trip.baseCurrency,
      )} → ${formatAmount(amountBase, trip.baseCurrency)}원`,
    });
  }

  return { explain };
}

export async function deleteExpense(ctx: TripContext, expenseId: string): Promise<void> {
  const [before] = await db
    .select({
      createdBy: expenses.createdBy,
      title: expenses.title,
      amountBase: expenses.amountBase,
      deletedAt: expenses.deletedAt,
    })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.tripId, ctx.tripId)))
    .limit(1);

  if (!before || before.deletedAt) throw notFound('지출을 찾을 수 없습니다');
  if (!canEditExpense(ctx, before.createdBy)) throw forbidden('보기 권한만 있습니다');

  // soft delete — 분담 행은 남긴다. 트리거는 삭제된 지출을 검증 대상에서 뺀다.
  await db
    .update(expenses)
    .set({ deletedAt: new Date(), updatedBy: ctx.userId })
    .where(eq(expenses.id, expenseId));

  notifyTrip({
    tripId: ctx.tripId,
    category: 'expense',
    actorId: ctx.userId,
    title: '지출이 삭제됐어요',
    body: `${before.title} · ${before.amountBase.toLocaleString('ko-KR')}원 삭제`,
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'expense.delete',
    targetType: 'expense',
    targetId: expenseId,
    diff: { title: before.title, amountBase: before.amountBase },
  });
}

/**
 * 삭제 되돌리기 — 규칙은 `./undo` 참고.
 *
 * **분담 행을 다시 만들지 않는다.** `deleteExpense` 가 분담을 남겨뒀으므로 `deleted_at` 만
 * 비우면 `sum(shares) = amount_base` 불변식은 그대로 성립한다. 분담을 다시 계산하면
 * 그 사이 멤버가 바뀌었을 때 **삭제 전과 다른 금액**이 되살아난다 — 되돌리기는 지웠던 것을
 * 그대로 돌려놓는 것이어야 한다.
 *
 * 정산 확정과의 관계는 삭제와 **같게** 둔다. 확정 이후의 삭제를 막지 않으므로 복구도 막지
 * 않는다. 한쪽만 막으면 "지울 수는 있는데 되돌릴 수는 없다" 가 되어 더 나쁘다.
 */
export async function restoreExpense(ctx: TripContext, expenseId: string): Promise<void> {
  const [before] = await db
    .select({
      createdBy: expenses.createdBy,
      title: expenses.title,
      amountBase: expenses.amountBase,
      deletedAt: expenses.deletedAt,
    })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.tripId, ctx.tripId)))
    .limit(1);

  if (!before) throw notFound('지출을 찾을 수 없습니다');
  /**
   * **삭제와 같은 규칙이다.** 한쪽만 넓히면 "편집자가 남의 지출을 지울 수는 있는데
   * 되돌릴 수는 없다" 가 되어, 실수로 지운 순간 올린 사람을 기다려야 한다 —
   * 스낵바 되돌리기가 4초 안에 꺼지는 것을 생각하면 그게 가장 나쁜 조합이다.
   */
  if (!canEditExpense(ctx, before.createdBy)) throw forbidden('보기 권한만 있습니다');
  assertUndoable(before.deletedAt, '삭제된 지출');

  await db
    .update(expenses)
    .set({ deletedAt: null, updatedBy: ctx.userId })
    .where(eq(expenses.id, expenseId));

  notifyTrip({
    tripId: ctx.tripId,
    category: 'expense',
    actorId: ctx.userId,
    title: '삭제한 지출이 되돌려졌어요',
    body: `${before.title} · ${before.amountBase.toLocaleString('ko-KR')}원`,
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'expense.restore',
    targetType: 'expense',
    targetId: expenseId,
    diff: { title: before.title, amountBase: before.amountBase },
  });
}

async function getTripCurrency(tripId: string): Promise<{ baseCurrency: string }> {
  const [trip] = await db
    .select({ baseCurrency: trips.baseCurrency })
    .from(trips)
    .where(eq(trips.id, tripId))
    .limit(1);
  if (!trip) throw notFound('여행을 찾을 수 없습니다');
  return trip;
}

/**
 * 결제자·분담자가 실제로 이 여행의 **사람** 멤버인지 확인한다.
 * 탈퇴 멤버(left_at)는 과거 지출에 남아 있을 수 있으므로 여기서는 허용한다.
 *
 * 모임통장의 장부상 계정은 거부한다 (0019). 통장이 결제자로 들어가는 경로는
 * `paidFromPot` 하나뿐이고, 그때는 호출부가 통장을 이 목록에서 뺀다 — 그래서
 * **클라이언트가 통장 id 를 결제자나 분담자로 보내도 통하지 않는다.**
 * 통장에 분담액이 붙으면 통장 잔액에 "통장 자신의 몫" 이 섞여, 이 변경이 없애려던
 * 바로 그 증상이 되돌아온다.
 */
async function assertMembers(tripId: string, userIds: string[]): Promise<void> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return;

  const rows = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(and(eq(tripMembers.tripId, tripId), eq(users.kind, 'person')));

  const known = new Set(rows.map((r) => r.userId));
  const unknown = unique.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw badRequest('이 여행의 멤버가 아닌 사람이 포함되어 있습니다');
  }
}
