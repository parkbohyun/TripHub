import { z } from 'zod';
import { badRequest, handler, HttpError } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import {
  AppleTokenError,
  appleNickname,
  exchangeAppleCode,
  verifyIdentityToken,
} from '@/server/apple';
import { safeReturnTo } from '@/server/kakao-login';
import { upsertUserByApple } from '@/server/repo/members';
import { setSessionCookie, takeAppleNonce } from '@/server/session';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  identityToken: z.string().min(20).max(8000),
  authorizationCode: z.string().max(2000).optional(),
  givenName: z.string().max(100).nullish(),
  familyName: z.string().max(100).nullish(),
  next: z.string().max(500).optional(),
});

/**
 * iOS 앱의 Sign in with Apple 마무리 — 신원 토큰을 검증하고 세션 쿠키를 심는다.
 *
 * 앱 웹뷰가 **같은 출처로 fetch** 하므로 쿠키는 웹뷰 저장소에 바로 들어간다
 * (카카오처럼 시스템 창과 웹뷰 사이를 잇는 핸드오프가 필요 없다).
 *
 * **이미 로그인한 상태의 "연결" 은 하지 않는다.** 애플 버튼은 로그인 화면에만 있다.
 */
export const POST = handler(async (req: Request) => {
  const body = await parseBody(req, bodySchema);

  const rawNonce = await takeAppleNonce();
  if (!rawNonce) throw badRequest('로그인 시간이 지났습니다. 다시 시도해 주세요');

  let sub: string;
  try {
    ({ sub } = await verifyIdentityToken(body.identityToken, rawNonce));
  } catch (e) {
    if (e instanceof AppleTokenError) {
      console.warn('[apple] 토큰 거부', e.message);
      throw new HttpError(401, 'Apple 로그인을 확인하지 못했습니다. 다시 시도해 주세요');
    }
    throw e;
  }

  const refreshToken = body.authorizationCode
    ? await exchangeAppleCode(body.authorizationCode)
    : null;

  const user = await upsertUserByApple({
    appleSub: sub,
    nickname: appleNickname(body.givenName, body.familyName),
    refreshToken,
  });
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });

  return Response.json(
    { ok: true, next: safeReturnTo(body.next) ?? '/' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
