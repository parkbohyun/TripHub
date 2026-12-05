import { db } from '@/db';
import { auditLog } from '@/db/schema';

/**
 * 변경 이력. 정산 서비스에서 "왜 금액이 바뀌었지?"에 답하지 못하면 신뢰를 잃는다.
 * 실패해도 본 작업을 막지 않는다 (기록 실패 < 기능 실패).
 */
export async function audit(entry: {
  tripId: string;
  actor: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  diff?: unknown;
}): Promise<void> {
  try {
    await db.insert(auditLog).values({
      tripId: entry.tripId,
      actor: entry.actor,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      diff: entry.diff === undefined ? null : (entry.diff as object),
    });
  } catch (err) {
    console.error('[audit] 기록 실패', entry.action, err);
  }
}

/** 두 객체의 차이만 뽑아 기록 크기를 줄인다. */
export function diffOf<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    const from = before[key];
    const to = after[key];
    if (JSON.stringify(from) !== JSON.stringify(to)) out[key] = { from, to };
  }
  return out;
}
