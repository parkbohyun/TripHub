import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { getCurrentUser, requireUser } from '@/server/auth';
import { deleteAccount } from '@/server/repo/account';
import { listMyTrips } from '@/server/repo/trips';
import { clearSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const user = await getCurrentUser();
  if (!user) return json({ user: null, trips: [] });

  const trips = await listMyTrips(user.id);
  return json({ user, trips });
});

/**
 * 계정 삭제. **되돌릴 수 없다.**
 *
 * 닉네임을 그대로 입력해야 실행된다 — 여행 삭제와 같은 방식이다.
 * 되돌릴 수 없는 동작을 한 번의 탭으로 실행되게 두지 않는다.
 *
 * 무엇이 지워지고 무엇이 남는지는 `GET /api/me/deletion` 이 미리 보여준다.
 */
const deleteSchema = z.object({
  confirmName: z.string().min(1, '닉네임을 입력해 주세요'),
});

export const DELETE = handler(async (req: Request) => {
  const user = await requireUser();
  const { confirmName } = await parseBody(req, deleteSchema);

  if (confirmName.trim() !== user.nickname.trim()) {
    return json({ error: '닉네임이 일치하지 않습니다' }, { status: 400 });
  }

  const result = await deleteAccount(user.id);
  // token_version 을 올려 이미 무효지만, 쿠키를 남겨둘 이유가 없다
  await clearSessionCookie();
  return json({ ok: true, ...result });
});
