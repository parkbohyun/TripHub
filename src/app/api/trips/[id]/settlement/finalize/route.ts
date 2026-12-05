import { handler, json } from '@/lib/errors';
import { finalizeSettlementSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { finalizeSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const ctx = await requireMember(id, 'owner');

    /**
     * 본문이 **없어도** 동작해야 한다 — 기존 클라이언트는 본문 없이 POST 한다.
     * 그때는 받을 사람 지정 없이(=송금 건수 최소 경로) 확정한다.
     *
     * 빈 본문만 허용하고 **내용이 있으면 검증을 건너뛰지 않는다.** `parseBody` 를
     * `.catch(() => ({}))` 로 감싸면 잘못된 `payeeUserId` 가 조용히 무시되고, 사용자가
     * 고른 사람이 아닌 다른 경로로 돈이 흐른다 — 이 앱에서 가장 하면 안 되는 종류의 실패다.
     */
    const raw = await req.text();
    const payeeUserId = raw.trim()
      ? (await parseBody(new Request(req.url, { method: 'POST', body: raw }), finalizeSettlementSchema))
          .payeeUserId
      : null;

    return json(await finalizeSettlement(ctx, payeeUserId ?? undefined));
  },
);
