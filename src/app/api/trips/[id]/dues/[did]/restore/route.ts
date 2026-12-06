import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restoreDues } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; did: string }> };

/** 삭제 되돌리기 — 시간 제한은 `repo/undo.ts` 가 정한다 (스낵바의 [되돌리기]) */
export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, did } = await params;
  const ctx = await requireMember(id, 'owner');
  await restoreDues(ctx, did);
  return json({ ok: true });
});
