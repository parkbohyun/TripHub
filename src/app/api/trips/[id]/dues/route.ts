import { createDuesSchema, parseBody } from '@/lib/validators';
import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { createDues, listDues } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * 회비 목록.
 *
 * `viewer` 도 읽을 수 있다 — 자기가 낼 회비를 봐야 한다. 다만 **계좌번호는
 * 납부 대상자와 총무에게만** 들어 있다 (`listDues` 의 `visibleAccount`).
 */
export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ dues: await listDues(ctx) });
});

/**
 * 회비 모으기 생성. **총무만** 한다.
 *
 * 라우트에서 `owner` 를 요구하고 저장소가 한 번 더 본다 — 라우트만 믿으면 다른
 * 경로가 생겼을 때 그쪽이 조용히 열린다. (`requireMember(id, 'owner')` 는 이메일
 * 확인까지 함께 보므로 미확인 계정은 여기서 막힌다 — `assertEmailVerified`)
 */
export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'owner');
  const body = await parseBody(req, createDuesSchema);

  return json(
    await createDues(ctx, {
      title: body.title,
      amount: body.amount,
      ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      ...(body.memo !== undefined ? { memo: body.memo } : {}),
      targetUserIds: body.targetUserIds,
      account: body.account,
    }),
    { status: 201 },
  );
});
