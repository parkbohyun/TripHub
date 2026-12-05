import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { transferOwnership } from '@/server/repo/members';
import { getTrip } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; uid: string }> };

/**
 * 총무 위임. `PATCH /members/:uid { role: 'owner' }` 로 하지 않는 이유:
 * 그건 "총무를 한 명 더 만든다"는 뜻이고, 위임은 **넘기고 내려온다**는 뜻이다.
 * 두 동작을 같은 엔드포인트에 섞으면 클라이언트가 실수로 총무를 늘릴 수 있다.
 */
export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, uid } = await params;
  const ctx = await requireMember(id, 'owner');
  await transferOwnership(ctx, uid);
  /**
   * 위임으로 내 역할은 editor 로 내려갔다. `requireMember` 는 요청 단위 `cache()` 라서
   * 다시 불러도 방금 읽은 role('owner')이 그대로 나온다 → 컨텍스트를 직접 만든다.
   * `getTrip` 은 (tripId, role) 로 캐시되므로 이 호출은 새로 읽는다.
   */
  return json(await getTrip({ ...ctx, role: 'editor' }));
});
