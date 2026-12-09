/**
 * 이미 로그인한 계정에 **Apple 을 연결**한다 (0020).
 *
 * 카카오로 쓰던 사람이 iPhone 에서 Apple 로도 들어오게 하려는 것이다. 규칙은
 * `link-kakao.ts` 와 같다 — **계정을 합치지 않는다.** 그 Apple ID 가 다른 계정에 있으면
 * `taken` 을 돌려주고 아무것도 바꾸지 않는다. 닉네임도 덮어쓰지 않는다.
 */
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { conflict, isUniqueViolation, notFound } from '@/lib/errors';
import type { LinkResult } from './link-kakao';

export async function linkAppleToUser(
  userId: string,
  appleSub: string,
  refreshToken: string | null,
): Promise<LinkResult> {
  const [me] = await db
    .select({ appleSub: users.appleSub, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');
  if (me.appleSub === appleSub) {
    // 같은 Apple 로 다시 눌렀다 — 새 refresh token 이 있으면 바꿔 둔다 (탈퇴 시 revoke 용)
    if (refreshToken) {
      await db.update(users).set({ appleRefreshToken: refreshToken }).where(eq(users.id, userId));
    }
    return { kind: 'already' };
  }
  if (me.appleSub !== null) {
    throw conflict('이 계정에는 이미 다른 Apple 계정이 연결돼 있습니다');
  }

  try {
    await db
      .update(users)
      .set({ appleSub, appleRefreshToken: refreshToken })
      .where(eq(users.id, userId));
    return { kind: 'linked' };
  } catch (err) {
    // `users_apple_sub_unique` — 그 Apple ID 는 다른 계정이 쓰고 있다
    if (isUniqueViolation(err)) return { kind: 'taken' };
    throw err;
  }
}
