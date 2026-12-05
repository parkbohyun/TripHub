import { handler, json } from '@/lib/errors';
import { contributionSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { addContribution, listContributions } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json(await listContributions(ctx));
});

/**
 * 보낸 돈 기록. 권한은 repo 가 더 좁게 본다 — **당사자 또는 총무**만 적을 수 있다
 * (`editor` 면 통과시키고 끝내면 남의 송금을 아무나 적을 수 있다).
 */
export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const input = await parseBody(req, contributionSchema);
  return json(await addContribution(ctx, input), { status: 201 });
});
