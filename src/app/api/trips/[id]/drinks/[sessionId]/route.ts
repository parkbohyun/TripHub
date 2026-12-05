import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { deleteSession } from '@/server/repo/drinks';

export const dynamic = 'force-dynamic';

/** 회식 삭제 — 딸린 차수의 지출도 함께 정리한다 */
export const DELETE = handler(
  async (_req: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) => {
    const { id, sessionId } = await params;
    const ctx = await requireMember(id, 'editor');
    await deleteSession(ctx, sessionId);
    return json({ ok: true });
  },
);
