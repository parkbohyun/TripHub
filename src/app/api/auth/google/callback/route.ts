import { oauthCallback } from '@/server/oauth-login';

export const dynamic = 'force-dynamic';

/**
 * Google Cloud Console > API 및 서비스 > 사용자 인증 정보 > OAuth 2.0 클라이언트 ID
 * (**웹 애플리케이션**) 의 **승인된 리디렉션 URI** 에 이 주소를 등록한다:
 *   https://trip.d-hub.kr/api/auth/google/callback
 * 한 글자라도 다르면 구글이 `redirect_uri_mismatch` 로 거절한다.
 */
export const GET = (req: Request) => oauthCallback('google', req);
