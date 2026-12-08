import { handler, json } from '@/lib/errors';
import { applyDuesSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { applyDuesToSettlement } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; did: string }> };

/**
 * 회비를 **지출 정산에 반영한다** (0017). 총무만.
 *
 * 받는 사람(`toUserId`)을 본문으로 받는다 — 수령 계좌가 모임통장이면 받는 쪽이
 * 사람이 아니고, 그 돈을 실제로 들고 있는 사람을 앱이 알 수 없다. 자세한 이유는
 * `applyDuesToSettlement` 주석에 있다.
 *
 * **여러 번 불러도 안전하다.** 중복은 DB 의 부분 유니크 인덱스가 막는다.
 */
export const POST = handler(async (req: Request, { params }: Params) => {
  const { id, did } = await params;
  const ctx = await requireMember(id, 'owner');
  const body = await parseBody(req, applyDuesSchema);
  return json(await applyDuesToSettlement(ctx, did, body.toUserId));
});
