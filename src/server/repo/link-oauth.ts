/**
 * 이미 로그인한 계정에 **네이버 · 구글을 연결**한다 (0024).
 *
 * 규칙은 `link-kakao.ts`·`link-apple.ts` 와 **글자 하나까지 같다** — 카카오로 쓰던 사람이
 * 구글로도 들어오게 하려는 것이고, **계정을 합치지는 않는다.** 그 계정이 다른 TripHub
 * 계정에 붙어 있으면 `taken` 을 돌려주고 아무것도 바꾸지 않는다. 자동 병합은 이 앱에서
 * 특히 위험하다: 두 계정이 같은 여행의 멤버일 수도 있고, 그러면 한 사람이 두 몫을
 * 분담한 기록을 합치는 셈이 된다.
 *
 * 닉네임·사진도 **덮어쓰지 않는다.** 여행 멤버들이 이미 그 이름으로 알고 있다.
 */
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { conflict, isUniqueViolation, notFound } from '@/lib/errors';
import { type OAuthProviderId, providerLabel } from '../oauth';
import type { LinkResult } from './link-kakao';

export async function linkOAuthToUser(
  userId: string,
  provider: OAuthProviderId,
  sub: string,
): Promise<LinkResult> {
  /**
   * 컬럼을 동적으로 고르지 않고 **갈래를 적어 둔다.** 문자열로 컬럼 이름을 만들면
   * 타입 검사가 사라지고, `naver_sub` 자리에 구글 식별자가 들어가도 컴파일은 통과한다 —
   * 그 사고의 결과는 "남의 계정으로 로그인됨" 이다.
   */
  const [me] = await db
    .select({
      sub: provider === 'naver' ? users.naverSub : users.googleSub,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');
  if (me.sub === sub) return { kind: 'already' };
  if (me.sub !== null) {
    // 이미 다른 계정이 붙어 있다 — 바꾸기는 지원하지 않는다(연결 해제 경로가 없다)
    throw conflict(`이 계정에는 이미 다른 ${providerLabel(provider)} 계정이 연결돼 있습니다`);
  }

  try {
    await db
      .update(users)
      .set(provider === 'naver' ? { naverSub: sub } : { googleSub: sub })
      .where(eq(users.id, userId));
    return { kind: 'linked' };
  } catch (err) {
    // `users_naver_sub_unique` / `users_google_sub_unique` — 다른 계정이 쓰고 있다
    if (isUniqueViolation(err)) return { kind: 'taken' };
    throw err;
  }
}
