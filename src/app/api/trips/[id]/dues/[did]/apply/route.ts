import { handler, json } from '@/lib/errors';
import { applyDuesSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { applyDuesToSettlement } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; did: string }> };

/**
 * 회비를 **지출 정산에 반영한다** (0017). 총무만.
 *
 * 받는 사람(`toUserId`)은 **선택**이다 (0019). 모임통장으로 걷은 회비는 받는 쪽이
 * 통장 자신이라서 서버가 정한다 — 고를 것이 없고 잘못 고를 수도 없다. 멤버 개인
 * 계좌·전용 계좌로 걷었으면 필요하다. 자세한 이유는 `applyDuesToSettlement` 주석에 있다.
 *
 * **여러 번 불러도 안전하다.** 중복은 DB 의 부분 유니크 인덱스가 막는다.
 */
export const POST = handler(async (req: Request, { params }: Params) => {
  const { id, did } = await params;
  const ctx = await requireMember(id, 'owner');
  const body = await parseBody(req, applyDuesSchema);
  return json(await applyDuesToSettlement(ctx, did, body.toUserId ?? null));
});
