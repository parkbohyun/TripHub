import { handler, json } from '@/lib/errors';
import { createInviteSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { env } from '@/server/env';
import { createInvite, listInvites } from '@/server/repo/invites';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const withUrl = <T extends { token: string }>(row: T) => ({
  ...row,
  url: `${env.appOrigin}/i/${row.token}`,
});

/**
 * 초대 링크는 **편집 권한부터** 만들고 볼 수 있다.
 *
 * 총무 전용이었을 때의 문제: 사람을 부르는 건 여행 중 누구에게나 생기는 일인데
 * 총무 한 명이 항상 붙어 있어야 했다. 반대로 `viewer` 는 안 된다 —
 * 링크 자체가 자격증명이라 보기 전용인 사람이 멤버를 늘릴 수 있으면 안 된다.
 * (`requireMember(id, 'editor')` 가 viewer 를 걸러낸다)
 */
export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  return json({ invites: (await listInvites(ctx)).map(withUrl) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, createInviteSchema);
  // 편집자가 총무 초대 링크를 만들면 권한을 스스로 올리는 우회로가 된다
  if (body.role === 'owner') await requireMember(id, 'owner');
  const invite = await createInvite(ctx, body);
  return json(withUrl(invite), { status: 201 });
});
