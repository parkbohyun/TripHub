import { z } from 'zod';
import { badRequest, handler, HttpError } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import {
  AppleTokenError,
  appleNickname,
  exchangeAppleCode,
  verifyIdentityToken,
} from '@/server/apple';
import { getCurrentUser } from '@/server/auth';
import { safeReturnTo } from '@/server/kakao-login';
import { linkAppleToUser } from '@/server/repo/link-apple';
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
 * **이미 로그인한 상태면 새 계정을 만들지 않고 연결한다** — 카카오와 같은 규칙
 * (`kakao-login.ts` 의 `finishKakaoLogin`). 설정의 로그인 수단에서 "연결" 을 누른 경우다.
 * 연결 결과는 `/settings?apple=linked|already|taken` 으로 돌려준다.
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

  const current = await getCurrentUser();
  if (current) {
    const result = await linkAppleToUser(current.id, sub, refreshToken);
    return Response.json(
      { ok: true, linked: result.kind, next: `/settings?apple=${result.kind}` },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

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
