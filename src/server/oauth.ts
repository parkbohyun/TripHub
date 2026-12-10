import { badRequest } from '@/lib/errors';
import { env } from './env';
/**
 * 범용 헬퍼인데 **카카오에서 문제가 터졌기 때문에** 거기에 산다 (`kakao.ts` 주석).
 * 네이버·구글도 같은 함정에 빠질 수 있어 같은 자리를 지나가게 둔다 — 두 벌로 만들면
 * 둘 중 하나만 고쳐진다 (`kakao-avatar.test.ts` 가 이 함수를 지킨다).
 */
import { httpsAvatar } from './kakao';

/**
 * 네이버 · 구글 로그인 (0024) — **두 프로바이더가 한 구현을 쓴다.**
 *
 * ## 카카오를 여기로 끌어오지 않은 이유
 *
 * 카카오도 같은 Authorization Code 흐름이다. 그래도 `kakao.ts` 를 그대로 두었다:
 *  - `kakao_id` 는 **bigint** 다. 다른 둘은 `text` 다 (`0024` 주석).
 *  - 카카오는 `scope` 를 **일부러 비운다** — 콘솔에 없는 동의항목을 적으면 KOE205 로
 *    막히고, 그 앱은 kakao-skill/notify-api 와 공용이라 동의항목이 우리 것이 아니다.
 *  - 돌고 있는 로그인이다. 네 번째·다섯 번째를 붙이려고 첫 번째를 건드리는 것은
 *    **얻는 것 없이 가장 비싼 것을 거는 일**이다.
 *
 * 공통으로 뽑은 것은 iOS 앱 핸드오프(`app-handoff.ts`)와 계정 연결·생성 규칙
 * (`oauth-login.ts`)이다 — 그 둘이 어긋나면 앱과 웹에서 같은 계정이 다르게 처리된다.
 *
 * ## access token 을 저장하지 않는다
 *
 * 프로필을 한 번 읽고 버린다 (`kakao.ts` 와 같은 판단). 다시 필요하면 재로그인시키는
 * 편이 토큰 보관 위험보다 낫다. 애플만 refresh token 을 두는데, 그건 **탈퇴 시 연결
 * 해제(revoke)** 가 지침상 필수라서다 — 네이버·구글은 그런 요구가 없다.
 */

export type OAuthProviderId = 'naver' | 'google';

export interface OAuthProfile {
  provider: OAuthProviderId;
  /** 프로바이더가 이 애플리케이션에 주는 고정 식별자. `users.naver_sub` / `users.google_sub` */
  sub: string;
  nickname: string;
  avatarUrl: string | null;
}

interface ProviderSpec {
  id: OAuthProviderId;
  /** 화면과 오류 문구에 쓰는 이름 */
  label: string;
  authorizeEndpoint: string;
  tokenEndpoint: string;
  profileEndpoint: string;
  /** 인가 URL 에 더 붙일 값 (프로바이더별 요구) */
  extraAuthParams?: Record<string, string>;
  credentials(): { clientId: string; clientSecret: string } | null;
  /** 프로필 응답(JSON)에서 식별자·닉네임·사진을 꺼낸다. 식별자가 없으면 던진다. */
  parseProfile(data: unknown): Omit<OAuthProfile, 'provider'>;
}

/** 어떤 프로바이더든 닉네임을 못 받으면 쓰는 기본값 (`kakao.ts` 의 '여행자' 와 같은 이유) */
const FALLBACK_NICKNAME = '여행자';

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const SPECS: Record<OAuthProviderId, ProviderSpec> = {
  naver: {
    id: 'naver',
    label: '네이버',
    authorizeEndpoint: 'https://nid.naver.com/oauth2.0/authorize',
    tokenEndpoint: 'https://nid.naver.com/oauth2.0/token',
    profileEndpoint: 'https://openapi.naver.com/v1/nid/me',
    /**
     * 네이버는 인가 URL 에 `scope` 를 받지 않는다 — 제공받을 항목은 **콘솔의
     * "네이버 로그인 > 제공 정보"** 에서 정하고, 서버가 적은 값은 무시된다.
     * 그래서 여기에 적을 것이 없다. 우리가 반드시 필요한 값은 `response.id` 하나다.
     */
    credentials: () => env.naverOAuth,
    parseProfile: (data) => {
      const body = data as {
        resultcode?: string;
        message?: string;
        response?: { id?: string; nickname?: string; name?: string; profile_image?: string };
      };
      /**
       * 네이버는 **실패도 HTTP 200 으로 준다** (`resultcode` 가 `00` 이 아니다).
       * 상태 코드만 보면 빈 프로필로 로그인이 진행된다.
       */
      if (body.resultcode !== '00') {
        throw badRequest('네이버 프로필을 가져오지 못했습니다.', {
          resultcode: body.resultcode,
          message: body.message,
        });
      }
      const sub = str(body.response?.id);
      if (!sub) throw badRequest('네이버 계정 정보를 확인할 수 없습니다.');
      return {
        sub,
        // 닉네임·이름·사진은 콘솔 설정에 따라 **안 올 수 있다**. 없으면 기본값으로 넘어간다.
        nickname: str(body.response?.nickname) ?? str(body.response?.name) ?? FALLBACK_NICKNAME,
        avatarUrl: httpsAvatar(str(body.response?.profile_image)),
      };
    },
  },
  google: {
    id: 'google',
    label: '구글',
    authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    profileEndpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
    extraAuthParams: {
      /**
       * `email` 을 **요청하지 않는다.** `users.email` 은 비밀번호 로그인의 아이디이고
       * (`0013`), 소셜에서 받은 주소를 거기 넣으면 같은 사람의 이메일 가입과 충돌한다
       * (`0024` 주석). 받아서 버릴 값을 동의 화면에 띄우지 않는다.
       */
      scope: 'openid profile',
      /**
       * 기기에 구글 계정이 여러 개인 경우가 흔하다. 이것이 없으면 구글이 마지막 계정으로
       * **묻지 않고 통과시킨다** — 다른 계정으로 들어오려는 사람에게 빠져나갈 길이 없다.
       */
      prompt: 'select_account',
    },
    credentials: () => env.googleOAuth,
    parseProfile: (data) => {
      const body = data as { sub?: string; name?: string; given_name?: string; picture?: string };
      const sub = str(body.sub);
      if (!sub) throw badRequest('구글 계정 정보를 확인할 수 없습니다.');
      return {
        sub,
        nickname: str(body.name) ?? str(body.given_name) ?? FALLBACK_NICKNAME,
        avatarUrl: httpsAvatar(str(body.picture)),
      };
    },
  },
};

export function isOAuthProviderId(value: string): value is OAuthProviderId {
  return value === 'naver' || value === 'google';
}

export function providerLabel(id: OAuthProviderId): string {
  return SPECS[id].label;
}

/**
 * **키가 설정된 프로바이더만** 돌려준다. 로그인 화면이 이걸로 버튼을 그리므로,
 * 키 없는 환경에서는 버튼이 아예 나타나지 않는다 (`env.ts` 주석).
 */
export function configuredProviders(): OAuthProviderId[] {
  return (Object.keys(SPECS) as OAuthProviderId[]).filter((id) => SPECS[id].credentials() !== null);
}

export function isConfigured(id: OAuthProviderId): boolean {
  return SPECS[id].credentials() !== null;
}

/** 콘솔에 등록해야 하는 Callback URL — 프로바이더 설정과 **글자까지 같아야 한다** */
export function redirectUri(id: OAuthProviderId): string {
  return `${env.appOrigin}/api/auth/${id}/callback`;
}

function requireCredentials(id: OAuthProviderId): { clientId: string; clientSecret: string } {
  const creds = SPECS[id].credentials();
  if (!creds) throw badRequest(`${SPECS[id].label} 로그인이 설정되지 않았습니다.`);
  return creds;
}

export function authorizeUrl(id: OAuthProviderId, state: string): string {
  const spec = SPECS[id];
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requireCredentials(id).clientId,
    redirect_uri: redirectUri(id),
    state,
    ...(spec.extraAuthParams ?? {}),
  });
  return `${spec.authorizeEndpoint}?${params.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeCodeForToken(id: OAuthProviderId, code: string): Promise<string> {
  const spec = SPECS[id];
  const { clientId, clientSecret } = requireCredentials(id);

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri(id),
    code,
  });

  const res = await fetch(spec.tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      Accept: 'application/json',
    },
    body,
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token) {
    /**
     * 여기서 실패하는 원인은 거의 전부 **콘솔 설정**이다 — Callback URL 미등록이나
     * Client Secret 불일치. 그래서 `redirectUri` 를 로그에 같이 남긴다: 등록한 값과
     * 한 글자라도 다르면 그 한 줄만 보고 바로 안다.
     */
    throw badRequest(`${spec.label} 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.`, {
      provider: id,
      status: res.status,
      error: data.error,
      description: data.error_description,
      redirectUri: redirectUri(id),
    });
  }
  return data.access_token;
}

export async function fetchProfile(
  id: OAuthProviderId,
  accessToken: string,
): Promise<OAuthProfile> {
  const spec = SPECS[id];
  const res = await fetch(spec.profileEndpoint, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw badRequest(`${spec.label} 프로필을 가져오지 못했습니다.`, {
      provider: id,
      status: res.status,
    });
  }
  const data = await res.json().catch(() => ({}));
  return { provider: id, ...spec.parseProfile(data) };
}
