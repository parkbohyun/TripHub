import { badRequest } from '@/lib/errors';
import { env, KAKAO_REDIRECT_PATH } from './env';

/**
 * 카카오 로그인 (OAuth2 Authorization Code).
 * 카카오 access_token 은 저장하지 않는다 — 프로필을 한 번 읽고 버린다.
 * 다시 필요하면 재로그인시키는 편이 토큰 보관 위험보다 낫다.
 */

export function redirectUri(): string {
  return `${env.appOrigin}${KAKAO_REDIRECT_PATH}`;
}

export function authorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.kakaoRestApiKey,
    redirect_uri: redirectUri(),
    response_type: 'code',
    state,
  });
  // `scope` 를 명시하지 않는다.
  //   scope 에 넣은 동의항목이 콘솔에서 활성화돼 있지 않으면 동의 화면 단계에서
  //   **KOE205** 로 막힌다. 이 앱은 kakao-skill/notify-api 와 공용이라 동의항목 구성이
  //   우리 마음대로가 아니다. 생략하면 카카오가 콘솔에 설정된 항목만 적용한다.
  //   우리가 반드시 필요한 값은 카카오 회원번호(id) 하나뿐이고, 닉네임·사진이 없어도
  //   fetchProfile 이 기본값으로 넘어간다 (여행 내 표시명은 참여 시 따로 입력받는다).
  return `https://kauth.kakao.com/oauth/authorize?${params.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeCodeForToken(code: string): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: env.kakaoRestApiKey,
    redirect_uri: redirectUri(),
    code,
  });
  if (env.kakaoClientSecret) body.set('client_secret', env.kakaoClientSecret);

  const res = await fetch('https://kauth.kakao.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token) {
    // 여기서 실패하는 원인은 대부분 콘솔 설정이다 (Redirect URI 미등록 / Client Secret 불일치).
    throw badRequest('카카오 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.', {
      status: res.status,
      error: data.error,
      description: data.error_description,
      redirectUri: redirectUri(),
    });
  }
  return data.access_token;
}

export interface KakaoProfile {
  kakaoId: number;
  nickname: string;
  avatarUrl: string | null;
}

/**
 * 카카오가 주는 프로필 사진 주소는 **`http://`** 다 (`http://img1.kakaocdn.net/thumb/...`).
 * 그대로 저장하면 브라우저가 `upgrade-insecure-requests` 로 https 로 올려 받기 때문에
 * 사진은 **잘 보인다** — 대신 CSP 는 올리기 **전** 주소로 검사해서, 멤버 아바타가 있는 화면마다
 * 콘솔에 `Refused to load the image 'http://...'` 가 찍힌다 (2026-12-10 운영 확인).
 *
 * 그래서 들어오는 자리에서 한 번 바꿔 둔다. 호스트는 그대로 두고 **스킴만** 올린다 —
 * 카카오 CDN 은 같은 경로를 https 로 그대로 서빙한다(지금도 그렇게 받아지고 있다).
 * 애초에 https 이거나 주소가 아니면 손대지 않는다.
 */
export function httpsAvatar(url: string | null): string | null {
  if (url === null) return null;
  return url.startsWith('http://') ? `https://${url.slice('http://'.length)}` : url;
}

export async function fetchProfile(accessToken: string): Promise<KakaoProfile> {
  const res = await fetch('https://kapi.kakao.com/v2/user/me', {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw badRequest('카카오 프로필을 가져오지 못했습니다.', { status: res.status });
  }

  const data = (await res.json()) as {
    id?: number;
    kakao_account?: { profile?: { nickname?: string; profile_image_url?: string } };
    properties?: { nickname?: string; profile_image?: string };
  };

  if (typeof data.id !== 'number') {
    throw badRequest('카카오 계정 정보를 확인할 수 없습니다.');
  }

  const profile = data.kakao_account?.profile;
  return {
    kakaoId: data.id,
    nickname: profile?.nickname ?? data.properties?.nickname ?? '여행자',
    avatarUrl: httpsAvatar(profile?.profile_image_url ?? data.properties?.profile_image ?? null),
  };
}
