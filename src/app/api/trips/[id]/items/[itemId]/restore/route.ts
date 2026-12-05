import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restoreItem } from '@/server/repo/itinerary';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; itemId: string }> };

/**
 * 삭제 되돌리기. `POST` 인 이유 — 멱등이 아니다(되돌릴 창이 지나면 409).
 * 되돌릴 수 있는 조건은 `server/repo/undo.ts` 에 모아 뒀다.
 */
export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  return json(await restoreItem(ctx, itemId));
});
