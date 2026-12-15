import { loadEnv } from '@/lib/load-env';

loadEnv();

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`환경변수 ${name} 가 없습니다. .env.local / .env 를 확인하세요.`);
  }
  return v;
}

/**
 * HMAC 서명에 쓰는 비밀 — **길이까지 본다** (보안 검토 G-05).
 *
 * `required()` 는 비어 있지만 않으면 통과시킨다. `SESSION_SECRET=x` 도 받는다는 뜻이고,
 * 그 값으로 서명한 세션 쿠키는 **아무나 위조할 수 있다**. `.env.example` 은 처음부터
 * `randomBytes(48)`(= 64자)을 안내하고 있었으니 문서는 맞았고, 코드만 그 말을 하지
 * 않고 있었다.
 *
 * 32자(= HMAC-SHA256 의 블록 키 길이)를 최소로 둔다. 통과하지 못하면 **던진다** —
 * 약한 세션 비밀은 "경고를 남기고 계속" 할 성질이 아니다. 로그 경고는 아무도 안 본다.
 *
 * **값은 `trim()` 하지 않고 그대로 돌려준다.** 길이만 다듬어서 재고, 돌려주는 값을
 * 바꾸면 서명 키가 달라져 **전원이 로그아웃된다** — 이 검사는 그런 일을 하는 자리가 아니다.
 *
 * `export` 하는 이유: `scripts/deploy.mjs` 가 **배포 전에** 운영 `.env` 의 길이를 같은
 * 기준으로 확인한다. 그쪽은 `.mjs` 라 이 상수를 import 할 수 없어 숫자를 또 적는데,
 * 두 숫자가 어긋나는 것은 `env.test.ts` 가 막는다 — 이 저장소가 `clientIp` 로 세 번
 * 겪은 "두 벌이 되면 한쪽만 고치게 된다" 를 숫자에서까지 반복하지 않는다.
 */
export const MIN_SECRET_CHARS = 32;

function requiredSecret(name: string): string {
  const v = required(name);
  const len = v.trim().length;
  if (len < MIN_SECRET_CHARS) {
    throw new Error(
      `환경변수 ${name} 가 너무 짧습니다 (${len}자, 최소 ${MIN_SECRET_CHARS}자). ` +
        '다음으로 만드세요: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"',
    );
  }
  return v;
}

/**
 * 환경변수는 여기서만 읽는다. 빌드 시점에 평가되면 안 되므로 게터로 감싼다
 * (next build 는 .env 가 없는 환경에서도 통과해야 한다).
 */
export const env = {
  get sessionSecret(): Uint8Array {
    return new TextEncoder().encode(requiredSecret('SESSION_SECRET'));
  },
  get kakaoRestApiKey(): string {
    return required('KAKAO_REST_API_KEY');
  },
  get kakaoClientSecret(): string | undefined {
    return process.env.KAKAO_CLIENT_SECRET || undefined;
  },
  /**
   * 네이버 · 구글 로그인 (0024) — **둘 다 있어야 켜진다.**
   *
   * `required()` 를 쓰지 않는 이유: 키가 없는 환경(로컬·심사용 빌드)에서 로그인 화면 전체가
   * 500 이 되면 안 된다. 없으면 **그 버튼이 아예 그려지지 않고** 라우트는 404 다
   * (`server/oauth.ts` 의 `configuredProviders`) — 눌리는데 실패하는 버튼을 두지 않는다.
   *
   * 한쪽만 설정한 상태를 "켜짐" 으로 보지 않는다. secret 없이 code 교환을 시도하면
   * 프로바이더가 `invalid_client` 로 거절하고, 그 실패는 사용자가 버튼을 누른 뒤에야 보인다.
   */
  get naverOAuth(): { clientId: string; clientSecret: string } | null {
    const clientId = process.env.NAVER_CLIENT_ID?.trim();
    const clientSecret = process.env.NAVER_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  },
  get googleOAuth(): { clientId: string; clientSecret: string } | null {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  },
  get appOrigin(): string {
    return (process.env.APP_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
  },
  get isProd(): boolean {
    return process.env.NODE_ENV === 'production';
  },
  /**
   * 메일 발송 (Postmark) — **없으면 꺼진 것으로 다룬다.**
   *
   * `required()` 를 쓰지 않는 이유: 로컬 개발에 Postmark 토큰을 요구하면 안 된다.
   * 토큰이 없어도 가입·로그인은 전부 동작해야 하고, 확인 메일만 "보내지 못했습니다"
   * 로 끝난다 (`server/mail/postmark.ts` 의 `reason: 'disabled'`).
   */
  get postmarkToken(): string | null {
    return process.env.POSTMARK_SERVER_TOKEN?.trim() || null;
  },
  /**
   * 발신 주소. **기본값이 실제로 동작하는 주소**여야 한다 — 틀리면 Postmark 가
   * 서명되지 않은 발신자로 거절하고, 그 사실은 발송 시점에야 드러난다.
   * `dhub@d-hub.kr` 는 이 Postmark 서버에 서명·DKIM 이 이미 설정된 주소다.
   */
  get mailFrom(): string {
    return process.env.MAIL_FROM?.trim() || 'TripHub <dhub@d-hub.kr>';
  },
  /** iOS 앱의 번들 ID — Sign in with Apple 토큰의 `aud` 가 이 값이어야 한다 */
  get appleBundleId(): string {
    return process.env.APPLE_BUNDLE_ID?.trim() || 'kr.dhub.triphub';
  },
  /**
   * Sign in with Apple 의 **서버 키** (`.p8`). 코드 교환과 탈퇴 시 연결 해제(revoke)에 쓴다.
   *
   * **없어도 로그인은 된다** — 신원 토큰 검증은 애플 공개키만 있으면 된다. 대신 refresh token
   * 을 못 받아 탈퇴 때 revoke 를 못 한다. 셋 중 하나라도 비면 꺼진 것으로 다룬다.
   *
   * `APPLE_SIWA_PRIVATE_KEY` 는 `.p8` 내용 그대로 넣되, 한 줄 `.env` 에서는 줄바꿈을 `\n` 으로 쓴다.
   */
  get appleSiwaKey(): { teamId: string; keyId: string; privateKey: string } | null {
    const teamId = process.env.APPLE_TEAM_ID?.trim();
    const keyId = process.env.APPLE_SIWA_KEY_ID?.trim();
    const privateKey = process.env.APPLE_SIWA_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
    if (!teamId || !keyId || !privateKey) return null;
    return { teamId, keyId, privateKey };
  },
  /**
   * iOS 앱 알림(APNs) 키 — 포털 Keys 에서 **APNs 로 만든 키** (`.p8`).
   * 셋 중 하나라도 비면 꺼진 것으로 다룬다 — 웹 푸시는 그대로 나간다.
   * 줄바꿈은 `APPLE_SIWA_PRIVATE_KEY` 와 같이 `\n` 으로 쓴다.
   */
  get apnsKey(): { teamId: string; keyId: string; privateKey: string } | null {
    const teamId = process.env.APPLE_TEAM_ID?.trim();
    const keyId = process.env.APNS_KEY_ID?.trim();
    const privateKey = process.env.APNS_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
    if (!teamId || !keyId || !privateKey) return null;
    return { teamId, keyId, privateKey };
  },
  /**
   * 심사용 로그인 (구글 플레이 심사자 전용).
   *
   * **둘 다 있어야 켜진다.** 하나만 설정하면 꺼진 것으로 다룬다 — 반쪽 설정으로
   * "아이디는 맞는데 비밀번호는 무엇이든 통과" 같은 상태가 생기면 안 된다.
   * 값이 없으면 라우트와 로그인 화면의 입구가 **아예 존재하지 않는다.**
   */
  get reviewLogin(): { id: string; hash: string } | null {
    const id = process.env.REVIEW_LOGIN_ID;
    const hash = process.env.REVIEW_LOGIN_HASH;
    if (!id || !hash) return null;
    return { id, hash };
  },
};

export const KAKAO_REDIRECT_PATH = '/api/auth/kakao/callback';
