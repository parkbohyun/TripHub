/**
 * 이미 로그인한 계정에 **카카오를 연결**한다.
 *
 * 왜 필요한가: 이메일·비밀번호로 가입한 사람에게 **비밀번호 재설정이 없다.**
 * 확인 메일은 보내지만(`0014`) 재설정은 아직 없다 — 둘은 다른 기능이다. 그래서
 * 복구 경로가 카카오 연결뿐이고, 그걸 붙일 방법이 없으면 "잊으면 끝" 인 계정만 늘어난다.
 */
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { conflict, isUniqueViolation, notFound } from '@/lib/errors';

export type LinkResult =
  /** 이 계정에 연결했다 */
  | { kind: 'linked' }
  /** 이미 이 계정에 연결돼 있었다 (같은 카카오로 다시 눌렀을 때) */
  | { kind: 'already' }
  /**
   * 그 카카오가 **다른 계정**에 붙어 있다. 두 계정을 합치지 않는다 —
   * 합치려면 지출·분담·정산을 옮겨야 하고, 그건 남의 정산 근거를 건드리는 일이다.
   */
  | { kind: 'taken' };

/**
 * 카카오를 지금 로그인한 계정에 붙인다.
 *
 * **계정을 합치지 않는다.** 그 카카오가 다른 계정에 있으면 `taken` 을 돌려주고
 * 아무것도 바꾸지 않는다. 자동 병합은 이 앱에서 특히 위험하다 — 두 계정이 같은
 * 여행의 멤버일 수도 있고, 그러면 한 사람이 두 몫을 분담한 기록을 합치는 셈이 된다.
 *
 * 닉네임·사진은 **덮어쓰지 않는다.** 이미 쓰던 이름이 있고, 여행 멤버들이 그 이름으로
 * 알고 있다. 카카오 프로필로 바꾸고 싶으면 설정에서 직접 바꾸는 것이 맞다.
 */
export async function linkKakaoToUser(
  userId: string,
  kakaoId: number,
): Promise<LinkResult> {
  const [me] = await db
    .select({ kakaoId: users.kakaoId, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');
  if (me.kakaoId === kakaoId) return { kind: 'already' };
  if (me.kakaoId !== null) {
    // 이미 다른 카카오가 붙어 있다 — 바꾸기는 지원하지 않는다(연결 해제 경로가 없다)
    throw conflict('이 계정에는 이미 다른 카카오 계정이 연결돼 있습니다');
  }

  try {
    await db.update(users).set({ kakaoId }).where(eq(users.id, userId));
    return { kind: 'linked' };
  } catch (err) {
    // `users_kakao_id_unique` — 그 카카오는 다른 계정이 쓰고 있다
    if (isUniqueViolation(err)) return { kind: 'taken' };
    throw err;
  }
}
