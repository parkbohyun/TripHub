import { createHash, randomBytes } from 'node:crypto';
import {
  createRemoteJWKSet,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JWTVerifyGetKey,
} from 'jose';
import { env } from './env';

/**
 * Sign in with Apple — **iOS 앱 전용** (웹에는 없다).
 *
 * ## 흐름
 * 1. 앱 웹뷰가 `POST /api/auth/apple/nonce` → 서버가 원본 nonce 를 httpOnly 쿠키에 두고 그 값을 준다.
 * 2. 네이티브 플러그인(`AppleAuthPlugin.swift`)이 **SHA-256(nonce)** 를 실어 애플 로그인 창을 띄운다.
 * 3. 받은 신원 토큰·인증 코드를 `POST /api/auth/apple/native` 로 보낸다.
 * 4. 서버가 토큰을 검증하고(서명·iss·aud·exp·**nonce**), 코드를 refresh token 으로 바꿔 둔다.
 *
 * **nonce 를 서버가 정하는 이유**: 클라이언트가 정하면 신원 토큰 하나를 가로챈 사람이 그 nonce 와
 * 함께 다시 보내 로그인할 수 있다. 원본은 요청한 기기의 쿠키에만 있고 한 번 쓰면 지운다.
 *
 * **refresh token 을 받는 이유**: 탈퇴할 때 애플에 연결 해제(revoke)를 요청해야 한다
 * (지침 5.1.1(v)). 인증 코드는 5분 뒤 쓸 수 없으므로 로그인하는 순간 바꿔 둬야 한다.
 */

export const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = new URL('https://appleid.apple.com/auth/keys');
const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';

/** 애플 공개키 — jose 가 캐시하고 `kid` 가 바뀌면 다시 받는다 */
let appleKeys: JWTVerifyGetKey | null = null;
function keys(): JWTVerifyGetKey {
  appleKeys ??= createRemoteJWKSet(APPLE_KEYS_URL);
  return appleKeys;
}

export function newNonce(): string {
  return randomBytes(32).toString('base64url');
}

/** 애플 요청에 싣는 값. 네이티브 쪽(`CryptoKit SHA256` → 소문자 hex)과 같아야 한다 */
export function nonceHash(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export class AppleTokenError extends Error {}

/**
 * 신원 토큰 검증. **서명·발급자·대상·만료·nonce** 를 전부 본다.
 * `getKey` 는 테스트에서 로컬 키를 넣으려고 열어 둔다.
 */
export async function verifyIdentityToken(
  token: string,
  rawNonce: string,
  options: { audience?: string; getKey?: JWTVerifyGetKey } = {},
): Promise<{ sub: string }> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, options.getKey ?? keys(), {
      issuer: APPLE_ISSUER,
      audience: options.audience ?? env.appleBundleId,
      algorithms: ['RS256'],
    }));
  } catch (e) {
    throw new AppleTokenError(`신원 토큰 검증 실패: ${(e as Error).message}`);
  }
  if (typeof payload.nonce !== 'string' || payload.nonce !== nonceHash(rawNonce)) {
    throw new AppleTokenError('nonce 불일치');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new AppleTokenError('sub 없음');
  }
  return { sub: payload.sub };
}

/**
 * 닉네임. 애플은 이름을 **처음 로그인할 때 한 번만** 준다 (그 뒤로는 빈 값).
 * 한국식으로 성+이름을 붙이고, 영문은 이름 성 순서로 띄운다.
 */
export function appleNickname(givenName?: string | null, familyName?: string | null): string {
  const given = givenName?.trim() ?? '';
  const family = familyName?.trim() ?? '';
  const hangul = /[가-힣]/;
  const name = hangul.test(given + family)
    ? `${family}${given}`
    : [given, family].filter(Boolean).join(' ');
  return name.slice(0, 30) || 'Apple 사용자';
}

/* ─────────────────────── 서버 키(.p8)가 필요한 부분 ─────────────────────── */

/** 애플 토큰 API 에 보내는 client_secret (ES256 JWT). 매번 새로 만든다 — 5분이면 충분하다 */
async function clientSecret(conf: { teamId: string; keyId: string; privateKey: string }) {
  const key = await importPKCS8(conf.privateKey, 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: conf.keyId })
    .setIssuer(conf.teamId)
    .setSubject(env.appleBundleId)
    .setAudience(APPLE_ISSUER)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

/**
 * 인증 코드 → refresh token. **실패해도 로그인은 막지 않는다** — 신원은 이미 확인됐다.
 * 대신 null 을 돌려주고, 탈퇴 때 revoke 를 못 한다는 사실을 로그에 남긴다.
 */
export async function exchangeAppleCode(code: string): Promise<string | null> {
  const conf = env.appleSiwaKey;
  if (!conf) {
    console.warn('[apple] APPLE_SIWA_KEY_ID/PRIVATE_KEY 없음 — refresh token 을 받지 않는다');
    return null;
  }
  try {
    const res = await fetch(APPLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.appleBundleId,
        client_secret: await clientSecret(conf),
        code,
        grant_type: 'authorization_code',
      }),
    });
    const data = (await res.json().catch(() => null)) as { refresh_token?: string; error?: string } | null;
    if (!res.ok || !data?.refresh_token) {
      console.warn('[apple] 코드 교환 실패', { status: res.status, error: data?.error });
      return null;
    }
    return data.refresh_token;
  } catch (e) {
    console.warn('[apple] 코드 교환 오류', (e as Error).message);
    return null;
  }
}

/** 탈퇴 시 연결 해제. 실패해도 탈퇴는 이미 끝났다 — 로그만 남긴다 */
export async function revokeAppleToken(refreshToken: string): Promise<boolean> {
  const conf = env.appleSiwaKey;
  if (!conf) {
    console.warn('[apple] 서버 키 없음 — revoke 를 건너뛴다');
    return false;
  }
  try {
    const res = await fetch(APPLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.appleBundleId,
        client_secret: await clientSecret(conf),
        token: refreshToken,
        token_type_hint: 'refresh_token',
      }),
    });
    if (!res.ok) console.warn('[apple] revoke 실패', { status: res.status });
    return res.ok;
  } catch (e) {
    console.warn('[apple] revoke 오류', (e as Error).message);
    return false;
  }
}
