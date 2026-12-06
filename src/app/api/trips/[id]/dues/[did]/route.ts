import { handler, json } from '@/lib/errors';
import { parseValue, updateDuesSchema } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { closeDues, deleteDues, reopenDues, updateDues } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; did: string }> };

/**
 * 회비 수정 · 종료 · 재개. **총무만** 한다.
 *
 * 세 동작을 한 라우트에 둔 이유: 전부 "이 회비의 상태를 바꾼다" 이고 권한도 같다.
 * `action` 을 쿼리로 받으면 라우트가 셋으로 늘고 화면이 주소를 셋 기억해야 한다.
 *
 * - `{ status: 'closed' }` → 종료
 * - `{ status: 'open' }` → 다시 열기
 * - 그 외 필드 → 내용 수정 (금액·대상자는 아무도 보내지 않았을 때만 통과)
 */
export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, did } = await params;
  const ctx = await requireMember(id, 'owner');

  /**
   * 본문을 **한 번만** 읽는다. `req.json()` 은 두 번 호출할 수 없어서, 상태 전환과
   * 내용 수정을 각각 파싱하면 두 번째가 빈 본문을 보게 된다.
   */
  const raw = (await req.json().catch(() => ({}))) as { status?: unknown };

  if (raw.status === 'closed') return json(await closeDues(ctx, did));
  if (raw.status === 'open') return json(await reopenDues(ctx, did));

  /**
   * `parseBody` 대신 `parseValue` 를 쓴다 — 그 헬퍼는 `req.json()` 을 다시 호출해서
   * 이미 읽은 본문에는 쓸 수 없다. `schema.parse()` 를 직접 부르면 `ZodError` 가
   * 그대로 올라가 **입력 오류가 500** 이 된다 (`toResponse` 가 모르는 타입이다).
   */
  const patch = parseValue(raw, updateDuesSchema);
  return json(
    await updateDues(ctx, did, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
      ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
      ...(patch.amount !== undefined ? { amount: patch.amount } : {}),
      ...(patch.targetUserIds !== undefined ? { targetUserIds: patch.targetUserIds } : {}),
    }),
  );
});

/** 회비 삭제 (soft delete) — 되돌리기는 `./restore` */
export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, did } = await params;
  const ctx = await requireMember(id, 'owner');
  await deleteDues(ctx, did);
  return json({ ok: true });
});
