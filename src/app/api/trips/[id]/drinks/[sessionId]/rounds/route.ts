import { handler, json } from '@/lib/errors';
import { drinkRoundSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createRound } from '@/server/repo/drinks';

export const dynamic = 'force-dynamic';

/** 차수 추가 — 금액과 결제자가 있으면 지출이 자동으로 만들어진다 */
export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) => {
    const { id, sessionId } = await params;
    const ctx = await requireMember(id, 'editor');
    const body = await parseBody(req, drinkRoundSchema);
    return json(await createRound(ctx, sessionId, body), { status: 201 });
  },
);
