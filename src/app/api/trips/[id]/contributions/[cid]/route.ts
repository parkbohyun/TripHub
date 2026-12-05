import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { deleteContribution } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; cid: string }> };

/**
 * 수정 경로(PATCH)를 두지 않는다 — 지우고 다시 적게 한다.
 * 금액 수정을 허용하면 상대의 잔액이 조용히 바뀌고 "내가 봤을 때는 달랐는데" 가 된다.
 */
export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, cid } = await params;
  const ctx = await requireMember(id, 'editor');
  await deleteContribution(ctx, cid);
  return json({ ok: true });
});
