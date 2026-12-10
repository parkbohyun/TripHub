import { oauthCallback } from '@/server/oauth-login';

export const dynamic = 'force-dynamic';

/**
 * 네이버 개발자 센터 > 내 애플리케이션 > API 설정 > **Callback URL** 에 이 주소를 등록한다:
 *   https://trip.d-hub.kr/api/auth/naver/callback
 * 한 글자라도 다르면 교환이 `invalid_request` 로 실패한다 (`server/oauth.ts` 주석).
 */
export const GET = (req: Request) => oauthCallback('naver', req);
