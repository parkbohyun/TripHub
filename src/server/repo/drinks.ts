import { and, asc, eq, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { drinkRounds, drinkSessions, expenses } from '@/db/schema';
import { badRequest, forbidden, notFound } from '@/lib/errors';
import type { TripContext } from '../auth';
import { audit } from './audit';
import { createExpense, deleteExpense, updateExpense } from './expenses';

/**
 * 모임 차수.
 *
 * 이 기능의 본질은 **차수마다 참석자가 다르다**는 점이다. 1차는 6명, 2차는 지현이 집에 가서
 * 5명, 3차는 3명 — 이걸 지출 하나로 뭉치면 계산이 틀린다. 그래서 차수를 1급 개념으로 두고
 * 각 차수를 지출 1건으로 승격한다(분담자 = 그 차수 참석자).
 *
 * 정산 계산은 별도로 만들지 않는다. 차수 → 지출로 올려서 **기존 정산 엔진을 그대로 태운다.**
 * 술값만 다른 규칙으로 계산되면 그게 바로 분쟁거리다.
 */

export interface RoundRow {
  id: string;
  roundNo: number;
  placeName: string | null;
  drinkKind: string | null;
  amount: number | null;
  payerUserId: string | null;
  attendees: string[];
  expenseId: string | null;
  memo: string | null;
}

export interface SessionRow {
  id: string;
  label: string;
  sessionDate: string;
  createdBy: string;
  rounds: RoundRow[];
}

export interface DrinkStat {
  userId: string;
  roundsAttended: number;
  deepestRound: number | null;
  payCount: number;
  paidTotal: number;
}

export async function listSessions(ctx: TripContext): Promise<SessionRow[]> {
  const sessions = await db
    .select()
    .from(drinkSessions)
    .where(eq(drinkSessions.tripId, ctx.tripId))
    .orderBy(asc(drinkSessions.sessionDate));

  if (sessions.length === 0) return [];

  const rounds = await db
    .select()
    .from(drinkRounds)
    .innerJoin(drinkSessions, eq(drinkSessions.id, drinkRounds.sessionId))
    .where(eq(drinkSessions.tripId, ctx.tripId))
    .orderBy(asc(drinkRounds.roundNo));

  const bySession = new Map<string, RoundRow[]>();
  for (const { drink_rounds: r } of rounds) {
    const list = bySession.get(r.sessionId) ?? [];
    list.push({
      id: r.id,
      roundNo: r.roundNo,
      placeName: r.placeName,
      drinkKind: r.drinkKind,
      amount: r.amount,
      payerUserId: r.payerUserId,
      attendees: r.attendees,
      expenseId: r.expenseId,
      memo: r.memo,
    });
    bySession.set(r.sessionId, list);
  }

  return sessions.map((s) => ({
    id: s.id,
    label: s.label,
    sessionDate: s.sessionDate,
    createdBy: s.createdBy,
    rounds: bySession.get(s.id) ?? [],
  }));
}

/** 누적 랭킹. 정산과 같은 데이터를 쓴다 (재미 요소지만 숫자는 진짜여야 한다). */
export async function drinkStats(ctx: TripContext): Promise<DrinkStat[]> {
  const rows = await db.execute<{
    user_id: string;
    rounds_attended: string;
    deepest_round: number | null;
    pay_count: string;
    paid_total: string;
  }>(raw`
    SELECT user_id, rounds_attended::text, deepest_round, pay_count::text, paid_total::text
      FROM drink_stats
     WHERE trip_id = ${ctx.tripId}
     ORDER BY rounds_attended DESC, paid_total DESC
  `);

  return rows.map((r) => ({
    userId: r.user_id,
    roundsAttended: Number(r.rounds_attended),
    deepestRound: r.deepest_round,
    payCount: Number(r.pay_count),
    paidTotal: Number(r.paid_total),
  }));
}

export async function createSession(
  ctx: TripContext,
  input: { label: string; sessionDate: string },
): Promise<SessionRow> {
  const [row] = await db
    .insert(drinkSessions)
    .values({
      tripId: ctx.tripId,
      label: input.label,
      sessionDate: input.sessionDate,
      createdBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('회식 생성 실패');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'drink.session.create',
    targetType: 'drink_session',
    targetId: row.id,
    diff: { label: input.label, date: input.sessionDate },
  });

  return { ...row, rounds: [] };
}

export async function deleteSession(ctx: TripContext, sessionId: string): Promise<void> {
  const session = await ownedSession(ctx, sessionId);
  if (ctx.role !== 'owner' && session.createdBy !== ctx.userId) {
    throw forbidden('내가 만든 회식만 삭제할 수 있습니다');
  }

  // 차수에 딸린 지출을 먼저 정리한다. 회식만 지우고 지출을 남기면
  // 정산에는 잡히는데 근거를 못 찾는 상태가 된다.
  const rounds = await db
    .select({ id: drinkRounds.id, expenseId: drinkRounds.expenseId })
    .from(drinkRounds)
    .where(eq(drinkRounds.sessionId, sessionId));

  for (const r of rounds) {
    if (r.expenseId) await deleteExpense(ctx, r.expenseId);
  }

  await db.delete(drinkSessions).where(eq(drinkSessions.id, sessionId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'drink.session.delete',
    targetType: 'drink_session',
    targetId: sessionId,
    diff: { label: session.label, rounds: rounds.length },
  });
}

export interface RoundInput {
  placeName?: string | null;
  drinkKind?: string | null;
  amount?: number | null;
  payerUserId?: string | null;
  attendees: string[];
  memo?: string | null;
}

export async function createRound(
  ctx: TripContext,
  sessionId: string,
  input: RoundInput,
): Promise<RoundRow> {
  const session = await ownedSession(ctx, sessionId);

  const [maxRow] = await db.execute<{ max: number | null }>(raw`
    SELECT max(round_no) AS max FROM drink_rounds WHERE session_id = ${sessionId}
  `);
  const roundNo = (maxRow?.max ?? 0) + 1;

  const [row] = await db
    .insert(drinkRounds)
    .values({
      sessionId,
      roundNo,
      placeName: input.placeName ?? null,
      drinkKind: input.drinkKind ?? null,
      amount: input.amount ?? null,
      payerUserId: input.payerUserId ?? null,
      attendees: input.attendees,
      memo: input.memo ?? null,
    })
    .returning();

  if (!row) throw new Error('차수 생성 실패');

  const expenseId = await syncExpense(ctx, {
    session,
    roundId: row.id,
    roundNo,
    placeName: input.placeName ?? null,
    amount: input.amount ?? null,
    payerUserId: input.payerUserId ?? null,
    attendees: input.attendees,
    existingExpenseId: null,
  });

  if (expenseId) {
    await db.update(drinkRounds).set({ expenseId }).where(eq(drinkRounds.id, row.id));
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'drink.round.create',
    targetType: 'drink_round',
    targetId: row.id,
    diff: { roundNo, amount: input.amount, attendees: input.attendees.length },
  });

  return { ...toRoundRow(row), expenseId: expenseId ?? null };
}

export async function updateRound(
  ctx: TripContext,
  roundId: string,
  patch: Partial<RoundInput>,
): Promise<RoundRow> {
  const { round, session } = await ownedRound(ctx, roundId);

  const next = {
    placeName: patch.placeName !== undefined ? patch.placeName : round.placeName,
    drinkKind: patch.drinkKind !== undefined ? patch.drinkKind : round.drinkKind,
    amount: patch.amount !== undefined ? patch.amount : round.amount,
    payerUserId: patch.payerUserId !== undefined ? patch.payerUserId : round.payerUserId,
    attendees: patch.attendees !== undefined ? patch.attendees : round.attendees,
    memo: patch.memo !== undefined ? patch.memo : round.memo,
  };

  if (next.attendees.length === 0) throw badRequest('참석자를 한 명 이상 선택해 주세요');

  const expenseId = await syncExpense(ctx, {
    session,
    roundId,
    roundNo: round.roundNo,
    placeName: next.placeName,
    amount: next.amount,
    payerUserId: next.payerUserId,
    attendees: next.attendees,
    existingExpenseId: round.expenseId,
  });

  const [row] = await db
    .update(drinkRounds)
    .set({ ...next, expenseId })
    .where(eq(drinkRounds.id, roundId))
    .returning();

  if (!row) throw notFound('차수를 찾을 수 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'drink.round.update',
    targetType: 'drink_round',
    targetId: roundId,
    diff: patch,
  });

  return toRoundRow(row);
}

export async function deleteRound(ctx: TripContext, roundId: string): Promise<void> {
  const { round } = await ownedRound(ctx, roundId);

  if (round.expenseId) await deleteExpense(ctx, round.expenseId);
  await db.delete(drinkRounds).where(eq(drinkRounds.id, roundId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'drink.round.delete',
    targetType: 'drink_round',
    targetId: roundId,
    diff: { roundNo: round.roundNo, amount: round.amount },
  });
}

/* ────────────────────────── 내부 ────────────────────────── */

/**
 * 차수 ↔ 지출 동기화. 금액과 결제자가 모두 있으면 지출이 있어야 하고, 하나라도 없으면 없어야 한다.
 * 분담자는 **그 차수 참석자**다 — 이게 이 기능의 존재 이유다.
 */
async function syncExpense(
  ctx: TripContext,
  a: {
    session: { label: string; sessionDate: string };
    roundId: string;
    roundNo: number;
    placeName: string | null;
    amount: number | null;
    payerUserId: string | null;
    attendees: string[];
    existingExpenseId: string | null;
  },
): Promise<string | null> {
  const shouldExist = Boolean(a.amount && a.amount > 0 && a.payerUserId);

  if (!shouldExist) {
    if (a.existingExpenseId) await deleteExpense(ctx, a.existingExpenseId);
    return null;
  }

  const title = [`${a.session.label} ${a.roundNo}차`, a.placeName].filter(Boolean).join(' · ');
  const participants = a.attendees.map((userId) => ({ userId }));

  if (a.existingExpenseId) {
    await updateExpense(ctx, a.existingExpenseId, {
      title,
      amount: a.amount!,
      payerUserId: a.payerUserId!,
      splitMethod: 'equal',
      participants,
    });
    return a.existingExpenseId;
  }

  const created = await createExpense(ctx, {
    title,
    amount: a.amount!,
    category: 'drink',
    occurredAt: new Date(`${a.session.sessionDate}T21:00:00+09:00`).toISOString(),
    payerUserId: a.payerUserId!,
    splitMethod: 'equal',
    participants,
  });

  // 지출 → 차수 역참조 (모임에서 자동 생성된 지출임을 지출 쪽에서도 알 수 있게)
  await db.update(expenses).set({ roundId: a.roundId }).where(eq(expenses.id, created.id));

  return created.id;
}

async function ownedSession(ctx: TripContext, sessionId: string) {
  const [row] = await db
    .select()
    .from(drinkSessions)
    .where(and(eq(drinkSessions.id, sessionId), eq(drinkSessions.tripId, ctx.tripId)))
    .limit(1);
  if (!row) throw notFound('회식을 찾을 수 없습니다');
  return row;
}

async function ownedRound(ctx: TripContext, roundId: string) {
  const [joined] = await db
    .select()
    .from(drinkRounds)
    .innerJoin(drinkSessions, eq(drinkSessions.id, drinkRounds.sessionId))
    .where(and(eq(drinkRounds.id, roundId), eq(drinkSessions.tripId, ctx.tripId)))
    .limit(1);
  if (!joined) throw notFound('차수를 찾을 수 없습니다');
  return { round: joined.drink_rounds, session: joined.drink_sessions };
}

function toRoundRow(row: typeof drinkRounds.$inferSelect): RoundRow {
  return {
    id: row.id,
    roundNo: row.roundNo,
    placeName: row.placeName,
    drinkKind: row.drinkKind,
    amount: row.amount,
    payerUserId: row.payerUserId,
    attendees: row.attendees,
    expenseId: row.expenseId,
    memo: row.memo,
  };
}
