import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { users } from '@/db/schema';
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
 * 내 이름(닉네임) 변경.
 *
 * **여행 내 표시명은 바뀌지 않는다.** 그건 `trip_members.display_name` 이고 여행마다
 * 따로 정한다 — 멤버들이 그 이름으로 알고 있으므로 계정 이름을 바꿨다고 과거 정산표의
 * 이름이 조용히 달라져서는 안 된다.
 *
 * 카카오로 로그인하면 카카오 닉네임이 덮어쓴다(`upsertUserByKakao`). 그게 싫으면
 * 여행 내 표시명을 쓰는 것이 맞다 — 이 값은 "계정의 기본 이름" 이다.
 */
const patchSchema = z.object({
  nickname: z.string().trim().min(1, '이름을 입력해 주세요').max(20),
});

export const PATCH = handler(async (req: Request) => {
  const user = await requireUser();
  const { nickname } = await parseBody(req, patchSchema);
  await db.update(users).set({ nickname }).where(eq(users.id, user.id));
  return json({ ok: true, nickname });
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
