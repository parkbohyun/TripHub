import { and, asc, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { packingItems } from '@/db/schema';
import { forbidden, notFound, requireChanges } from '@/lib/errors';
import { canEditOwn, type TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit } from './audit';
import { assertUndoable } from './undo';

/**
 * 준비물.
 *
 * 개인/공용을 나누는 이유: "여권"은 각자 챙기는 것이고 "보드게임"은 누구 하나만
 * 챙기면 된다. 이걸 구분하지 않으면 체크박스의 의미가 사람마다 달라진다.
 *   - 공용(is_shared): 담당자를 지정하고, 한 번 체크되면 끝
 *   - 개인: 각자 알아서 — 체크는 "이 항목을 목록에서 지웠다" 정도의 의미
 */

export interface PackingRow {
  id: string;
  name: string;
  qty: number;
  category: string | null;
  isShared: boolean;
  assignee: string | null;
  sortKey: number;
  checkedAt: Date | null;
  checkedBy: string | null;
  createdBy: string;
}

export async function listPacking(ctx: TripContext): Promise<PackingRow[]> {
  return db
    .select({
      id: packingItems.id,
      name: packingItems.name,
      qty: packingItems.qty,
      category: packingItems.category,
      isShared: packingItems.isShared,
      assignee: packingItems.assignee,
      sortKey: packingItems.sortKey,
      checkedAt: packingItems.checkedAt,
      checkedBy: packingItems.checkedBy,
      createdBy: packingItems.createdBy,
    })
    .from(packingItems)
    .where(and(eq(packingItems.tripId, ctx.tripId), isNull(packingItems.deletedAt)))
    .orderBy(asc(packingItems.sortKey));
}

export async function createPacking(
  ctx: TripContext,
  input: {
    name: string;
    qty?: number;
    category?: string | null;
    isShared?: boolean;
    assignee?: string | null;
  },
): Promise<PackingRow> {
  const [maxRow] = await db.execute<{ max: number | null }>(raw`
    SELECT max(sort_key) AS max FROM packing_items
     WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
  `);

  const [row] = await db
    .insert(packingItems)
    .values({
      tripId: ctx.tripId,
      name: input.name,
      qty: input.qty ?? 1,
      category: input.category ?? null,
      isShared: input.isShared ?? false,
      assignee: input.assignee ?? null,
      sortKey: (maxRow?.max ?? 0) + 1024,
      createdBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('준비물 생성 실패');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'packing.create',
    targetType: 'packing',
    targetId: row.id,
    diff: { name: input.name, isShared: row.isShared },
  });

  notifyTrip({
    tripId: ctx.tripId,
    category: 'packing',
    actorId: ctx.userId,
    title: row.isShared ? '공용 준비물이 추가됐어요' : '준비물이 추가됐어요',
    body: input.name + (row.isShared ? ' (담당자를 정해 주세요)' : ''),
  });

  return toRow(row);
}

export async function updatePacking(
  ctx: TripContext,
  itemId: string,
  patch: {
    name?: string;
    qty?: number;
    category?: string | null;
    isShared?: boolean;
    assignee?: string | null;
    checked?: boolean;
  },
): Promise<PackingRow> {
  const [before] = await db
    .select()
    .from(packingItems)
    .where(and(eq(packingItems.id, itemId), eq(packingItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before || before.deletedAt) throw notFound('준비물을 찾을 수 없습니다');

  // 빈 patch 를 그대로 넘기면 drizzle 이 `No values to set` 으로 던지고 500 이 된다
  const fields = requireChanges({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.qty !== undefined ? { qty: patch.qty } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.isShared !== undefined ? { isShared: patch.isShared } : {}),
      ...(patch.assignee !== undefined ? { assignee: patch.assignee } : {}),
      // 체크는 "누가 언제" 를 같이 남긴다 — 공용 준비물에서 이게 없으면 서로 미룬다
      ...(patch.checked !== undefined
        ? patch.checked
          ? { checkedAt: new Date(), checkedBy: ctx.userId }
          : { checkedAt: null, checkedBy: null }
        : {}),
  });

  const [row] = await db
    .update(packingItems)
    .set(fields)
    .where(eq(packingItems.id, itemId))
    .returning();

  if (!row) throw notFound('준비물을 찾을 수 없습니다');

  // 담당자로 지정된 사람은 알아야 한다 (본인이 스스로 지정한 경우는 제외)
  if (patch.assignee && patch.assignee !== before.assignee) {
    notifyTrip({
      tripId: ctx.tripId,
      category: 'packing',
      actorId: ctx.userId,
      title: '준비물 담당이 지정됐어요',
      body: `${row.name} — 챙겨 주세요`,
      onlyUserIds: [patch.assignee],
    });
  }

  // 마지막 항목까지 체크되면 알린다. 중간 진행률까지 알리면 소음이 된다.
  if (patch.checked === true) {
    const [progress] = await db.execute<{ total: string; done: string }>(raw`
      SELECT count(*)::text AS total,
             count(checked_at)::text AS done
        FROM packing_items
       WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
    `);
    if (progress && progress.total !== '0' && progress.total === progress.done) {
      notifyTrip({
        tripId: ctx.tripId,
        category: 'packing',
        actorId: null, // 마지막으로 체크한 사람도 알 만한 소식이다
        title: '준비물 준비 완료 🎒',
        body: `${progress.total}개 전부 체크됐습니다`,
      });
    }
  }

  // 체크 토글은 감사 기록을 남기지 않는다 (하루에도 수십 번 오간다)
  if (Object.keys(patch).some((k) => k !== 'checked')) {
    await audit({
      tripId: ctx.tripId,
      actor: ctx.userId,
      action: 'packing.update',
      targetType: 'packing',
      targetId: itemId,
      diff: patch,
    });
  }

  return toRow(row);
}

export async function deletePacking(ctx: TripContext, itemId: string): Promise<void> {
  const [before] = await db
    .select({ createdBy: packingItems.createdBy, name: packingItems.name })
    .from(packingItems)
    .where(and(eq(packingItems.id, itemId), eq(packingItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before) throw notFound('준비물을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 준비물만 삭제할 수 있습니다');
  }

  await db
    .update(packingItems)
    .set({ deletedAt: new Date() })
    .where(eq(packingItems.id, itemId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'packing.delete',
    targetType: 'packing',
    targetId: itemId,
    diff: { name: before.name },
  });
}

/** 삭제 되돌리기 — 규칙은 `./undo` 참고 */
export async function restorePacking(ctx: TripContext, itemId: string): Promise<PackingRow> {
  const [before] = await db
    .select({
      createdBy: packingItems.createdBy,
      name: packingItems.name,
      deletedAt: packingItems.deletedAt,
    })
    .from(packingItems)
    .where(and(eq(packingItems.id, itemId), eq(packingItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before) throw notFound('준비물을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 준비물만 되돌릴 수 있습니다');
  }
  assertUndoable(before.deletedAt, '삭제된 준비물');

  const [row] = await db
    .update(packingItems)
    .set({ deletedAt: null })
    .where(eq(packingItems.id, itemId))
    .returning();

  if (!row) throw notFound('준비물을 찾을 수 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'packing.restore',
    targetType: 'packing',
    targetId: itemId,
    diff: { name: before.name },
  });

  return toRow(row);
}

function toRow(row: typeof packingItems.$inferSelect): PackingRow {
  return {
    id: row.id,
    name: row.name,
    qty: row.qty,
    category: row.category,
    isShared: row.isShared,
    assignee: row.assignee,
    sortKey: row.sortKey,
    checkedAt: row.checkedAt,
    checkedBy: row.checkedBy,
    createdBy: row.createdBy,
  };
}
