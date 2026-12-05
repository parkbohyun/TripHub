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
 * 환경변수는 여기서만 읽는다. 빌드 시점에 평가되면 안 되므로 게터로 감싼다
 * (next build 는 .env 가 없는 환경에서도 통과해야 한다).
 */
export const env = {
  get sessionSecret(): Uint8Array {
    return new TextEncoder().encode(required('SESSION_SECRET'));
  },
  get kakaoRestApiKey(): string {
    return required('KAKAO_REST_API_KEY');
  },
  get kakaoClientSecret(): string | undefined {
    return process.env.KAKAO_CLIENT_SECRET || undefined;
  },
  get appOrigin(): string {
    return (process.env.APP_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
  },
  get uploadDir(): string {
    return process.env.UPLOAD_DIR ?? './.uploads';
  },
  get isProd(): boolean {
    return process.env.NODE_ENV === 'production';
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
