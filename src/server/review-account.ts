/**
 * 심사용 계정 조회/생성.
 *
 * **왜 계정을 하나로 고정하나**: 구글 플레이 심사자는 카카오 계정이 없다. 카카오 로그인만
 * 두면 심사자가 어떤 화면도 볼 수 없어 "기능 확인 불가" 로 거부된다.
 * 그래서 아이디·비밀번호로 들어오는 **계정 하나**를 둔다 — 가입 경로는 만들지 않는다.
 *
 * **`kakao_id` 에 예약 음수를 쓰는 이유**: `users_active_needs_kakao_chk` 가 활성 사용자에게
 * `kakao_id` NOT NULL 을 요구한다(탈퇴 처리가 이 컬럼을 NULL 로 만들기 때문). 음수는 카카오가
 * 절대 발급하지 않으므로 실제 사용자와 충돌하지 않고, 스크립트들이 이미 같은 방식을 쓴다.
 *
 * 이미 쓰이는 음수 대역 — 겹치면 서로의 데이터를 지운다:
 *   -1001~ verify-db · -5001 이 파일 · -7001~ seed-demo · -9001~ smoke-e2e
 */
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';

/** 이 대역은 다른 스크립트와 겹치지 않게 예약해 둔 값이다 */
export const REVIEW_KAKAO_ID = -5001;
const REVIEW_NICKNAME = '심사용 계정';

/**
 * 심사 계정을 가져오거나 만든다.
 *
 * 탈퇴 처리와의 관계: 심사 계정으로 "계정 삭제" 를 누르면 `kakao_id` 가 NULL 이 되고
 * `deleted_at` 이 찍힌다. 그러면 아래 조회가 실패하고 **새 행이 만들어진다** —
 * 심사자가 삭제 기능을 실제로 눌러 확인해도 다음 로그인이 막히지 않는다.
 * (그게 이 함수가 upsert 가 아니라 "조회 후 없으면 생성" 인 이유다.)
 */
export async function getOrCreateReviewUser(): Promise<{ id: string; tokenVersion: number }> {
  const [existing] = await db
    .select({ id: users.id, tokenVersion: users.tokenVersion })
    .from(users)
    .where(eq(users.kakaoId, REVIEW_KAKAO_ID))
    .limit(1);

  if (existing) {
    await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, existing.id));
    return existing;
  }

  const [created] = await db
    .insert(users)
    .values({ kakaoId: REVIEW_KAKAO_ID, nickname: REVIEW_NICKNAME, lastSeenAt: new Date() })
    .returning({ id: users.id, tokenVersion: users.tokenVersion });

  if (!created) throw new Error('심사용 계정 생성 실패');
  return created;
}
