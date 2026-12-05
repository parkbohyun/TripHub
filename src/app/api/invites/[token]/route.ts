import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { previewInvite, revokeInvite } from '@/server/repo/invites';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ token: string }> };

/** 비로그인 허용 — 여행 이름·기간·인원수까지만 노출한다 */
export const GET = handler(async (_req: Request, { params }: Params) => {
  const { token } = await params;
  return json(await previewInvite(token));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { token } = await params;
  const preview = await previewInvite(token);
  // 만들 수 있는 사람은 끌 수도 있어야 한다 — 잘못 만든 링크를 총무를 기다려야 끄는 건 위험하다
  const ctx = await requireMember(preview.tripId, 'editor');
  await revokeInvite(ctx, token);
  return json({ ok: true });
});
