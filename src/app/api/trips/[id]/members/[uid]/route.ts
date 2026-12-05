import { handler, json } from '@/lib/errors';
import { parseBody, updateMemberSchema } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { leaveMember, updateMember } from '@/server/repo/members';
import { getTrip } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; uid: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, uid } = await params;
  const ctx = await requireMember(id);
  const patch = await parseBody(req, updateMemberSchema);
  await updateMember(ctx, uid, patch);
  return json(await getTrip(ctx));
});

/** 내보내기(owner) 또는 나가기(본인) */
export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, uid } = await params;
  const ctx = await requireMember(id);
  await leaveMember(ctx, uid);
  return json({ ok: true });
});
