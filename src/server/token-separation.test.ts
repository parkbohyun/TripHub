import { randomBytes } from 'node:crypto';
import { decodeJwt, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { challengeOf, type HandoffIdentity, redeemHandoff, signHandoff } from './app-handoff';
import { readSession, signSession } from './session';

/**
 * 세션 토큰과 핸드오프 코드는 **같은 비밀·같은 `issuer`** 로 서명된다 (보안 검토 G-05).
 *
 * 지금 둘을 가르는 것은 사실상 클레임 이름 하나다 — 핸드오프는 `sub` 대신 `sb` 를 쓰고,
 * `readSession` 은 `sub` 와 숫자 `ver` 를 요구한다. **뚫리지는 않지만, 뚫리지 않는
 * 이유가 우연에 가깝다.** 설계로 가르는 방법(세션에 `audience` 부여)은 전원 로그아웃이
 * 따라와 별도 작업으로 남았다. 그때까지 이 파일이 그 자리를 지킨다.
 */

/** HS512 서명에 쓸 수 있으려면 64바이트 이상이어야 한다 (RFC 7518: 키 ≥ 해시 길이) */
const SECRET_TEXT = 'test-secret-for-token-separation'.padEnd(64, '0');
const secret = new TextEncoder().encode(SECRET_TEXT);

const identity: HandoffIdentity = {
  provider: 'google',
  sub: '109876543210987654321',
  nickname: '지훈',
  avatarUrl: null,
};

const newVerifier = () => randomBytes(32).toString('base64url');

const newHandoff = () =>
  signHandoff({ identity, challenge: challengeOf('x'.repeat(43)) }, secret);

beforeAll(() => {
  // `readSession` 은 `env.sessionSecret` 을 쓴다 — 양쪽이 같은 비밀이어야 이 검사가 의미 있다
  process.env.SESSION_SECRET = SECRET_TEXT;
});

describe('세션 토큰 ↔ 핸드오프 코드는 서로의 자리에서 거절된다', () => {
  it('핸드오프 코드를 세션 쿠키 자리에 넣으면 통과하지 않는다', async () => {
    expect(await readSession(await newHandoff())).toBeNull();
  });

  it('세션 쿠키를 핸드오프 코드 자리에 넣으면 통과하지 않는다', async () => {
    const session = await signSession({ sub: 'c0ffee', ver: 1 });
    const result = await redeemHandoff(session, newVerifier(), secret);
    // `audience` 검사에서 떨어진다 (세션에는 `aud` 가 없다)
    expect(result).toEqual({ ok: false, reason: 'bad_code' });
  });

  /**
   * **이 테스트가 깨지면 위 두 개는 더 이상 보증이 아니다.**
   *
   * 핸드오프 페이로드에 `sub`(`setSubject`)와 숫자 `ver` 가 더해지는 순간 — 예를 들어
   * "코드에 세션 정보를 싣자" 고 결정하는 날 — 핸드오프 코드가 **그대로 세션 쿠키가
   * 된다.** 같은 비밀로 서명돼 있고 `readSession` 은 `audience` 를 보지 않기 때문이다.
   * 그래서 "거절되는가" 가 아니라 **"그 두 클레임이 애초에 없는가"** 를 본다.
   */
  it('핸드오프 코드에는 sub 도 ver 도 없다 — 이 둘이 생기면 세션 쿠키가 된다', async () => {
    const claims = decodeJwt(await newHandoff());

    expect(claims.sub).toBeUndefined();
    expect(claims.ver).toBeUndefined();
    // 가려 주는 것이 `aud` 하나뿐이라는 사실도 함께 고정해 둔다
    expect(claims.aud).toBe('triphub:app-handoff');
    expect(claims.iss).toBe('triphub');
  });
});

/**
 * `algorithms` 고정 (보안 검토 G-05 의 2번).
 *
 * 고치기 전에는 두 검증 모두 알고리즘을 고정하지 않았다. **그때도 `alg: none` 은
 * 거부됐다** — 비밀이 `Uint8Array` 라 jose 가 HMAC 계열만 받아들인다. 즉 이 테스트는
 * "오늘 뚫리던 것을 막았다" 가 아니라, 비밀의 형이 바뀌는 날 조용히 열리는 자리를
 * 지금 닫아 두었다는 기록이다.
 */
describe('HS256 이 아닌 서명은 거절한다', () => {
  const base = (payload: Record<string, unknown>, alg: string) =>
    new SignJWT(payload).setProtectedHeader({ alg }).setIssuer('triphub').setIssuedAt();

  it('세션: HS512 로 서명한 토큰은 통과하지 않는다', async () => {
    const forged = await base({ ver: 1 }, 'HS512')
      .setSubject('c0ffee')
      .setExpirationTime('30d')
      .sign(secret);

    // 대조: 같은 내용을 HS256 으로 서명하면 통과한다 (거절 사유가 알고리즘임을 보인다)
    expect(await readSession(forged)).toBeNull();
    expect(await readSession(await signSession({ sub: 'c0ffee', ver: 1 }))).toMatchObject({
      sub: 'c0ffee',
      ver: 1,
    });
  });

  it('핸드오프: HS512 로 서명한 코드는 통과하지 않는다', async () => {
    const verifier = newVerifier();
    const forged = await base(
      { pv: 'google', sb: identity.sub, nn: identity.nickname, av: null, rt: null, ch: challengeOf(verifier) },
      'HS512',
    )
      .setAudience('triphub:app-handoff')
      .setJti('forged-jti')
      .setExpirationTime('120s')
      .sign(secret);

    expect(await redeemHandoff(forged, verifier, secret)).toEqual({
      ok: false,
      reason: 'bad_code',
    });
  });
});
