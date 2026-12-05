import { eq, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { pushSubscriptions, users } from '@/db/schema';
import { handler } from '@/lib/errors';
import { getCurrentUser } from '@/server/auth';
import { env } from '@/server/env';
import { clearSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 모든 기기에서 로그아웃.
 *
 * `users.token_version` 을 올리면 그 값이 박힌 기존 세션 쿠키가 전부 무효해진다
 * (`getCurrentUser` 가 버전을 대조한다). 기기를 잃어버렸을 때 쓰는 수단이다.
 *
 * 푸시 구독도 함께 지운다 — 남겨두면 넘긴 기기로 알림이 계속 간다.
 *
 * **세션이 이미 없어도 성공으로 끝낸다** (`requireUser` 를 쓰지 않는다).
 * 이건 평범한 `<form method="post">` 라서 401 을 주면 브라우저가
 * `{"error":"로그인이 필요합니다"}` 를 **화면에 그대로 띄운다** — 운영 로그에 이 예외가
 * 16번 쌓여 있었다. 게다가 로그아웃은 실패할 이유가 없는 동작이다:
 * 원하는 결과(로그아웃 상태)가 이미 이뤄져 있으면 그냥 정리하고 보내주면 된다.
 */
export const POST = handler(async () => {
  const user = await getCurrentUser();

  // 세션이 유효할 때만 서버 쪽 무효화를 한다 (누구의 것을 올릴지 알 수 없으면 건너뛴다)
  if (user) {
    await db
      .update(users)
      .set({ tokenVersion: raw`${users.tokenVersion} + 1` })
      .where(eq(users.id, user.id));

    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
  }

  await clearSessionCookie();

  return new Response(null, {
    status: 303,
    headers: { Location: `${env.appOrigin}/`, 'Cache-Control': 'no-store' },
  });
});
