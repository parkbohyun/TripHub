import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { leftMembers, purgeMember } from '@/server/repo/members';

export const dynamic = 'force-dynamic';

/**
 * 나간 멤버 행을 완전히 정리 (총무 전용).
 * 살아있는 재무 기록이 있으면 400 으로 거부하고 이유를 돌려준다.
 */
export const DELETE = handler(
  async (_req: Request, { params }: { params: Promise<{ id: string; uid: string }> }) => {
    const { id, uid } = await params;
    const ctx = await requireMember(id, 'owner');
    await purgeMember(ctx, uid);
    return json({ ok: true, left: await leftMembers(ctx) });
  },
);
