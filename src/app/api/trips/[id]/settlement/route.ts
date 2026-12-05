import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { cancelSettlement, getSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  /**
   * `?payee=<uuid>` 로 "이 사람에게 모으면 어떻게 되는지" 를 미리 본다. 저장하지 않는다 —
   * 확정을 눌러야 `settlements` 스냅샷이 생긴다. 확정 전에 두 방식을 나란히 비교하려면
   * 계산만 해주는 경로가 필요하다.
   */
  const payee = new URL(req.url).searchParams.get('payee');
  return json(await getSettlement(ctx, payee ?? undefined));
});

/** 확정 취소 (owner) */
export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'owner');
  await cancelSettlement(ctx);
  return json(await getSettlement(ctx));
});
