import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  challengeOf,
  type HandoffIdentity,
  isValidChallenge,
  redeemHandoff,
  signHandoff,
} from './app-handoff';

const secret = new TextEncoder().encode('test-secret-for-app-handoff-0123456789');

const identity: HandoffIdentity = {
  provider: 'kakao',
  sub: '4242',
  nickname: '지훈',
  avatarUrl: null,
};

/** 앱(`SocialAuthPlugin.swift`)과 같은 방식: 32바이트 → base64url 43자 */
const newVerifier = () => randomBytes(32).toString('base64url');

describe('app-handoff (iOS 소셜 로그인 일회용 코드)', () => {
  it('S256 = SHA-256 의 base64url (패딩 없음) — 앱의 CryptoKit 계산과 같아야 한다', () => {
    // SHA-256("abc") = ba7816bf…f20015ad (FIPS 180-2 예시)
    expect(challengeOf('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  });

  it('challenge 형식을 검사한다', () => {
    expect(isValidChallenge(challengeOf(newVerifier()))).toBe(true);
    expect(isValidChallenge('short')).toBe(false);
    expect(isValidChallenge(null)).toBe(false);
    expect(isValidChallenge(`${'a'.repeat(42)}=`)).toBe(false);
  });

  it('맞는 verifier 로 한 번 교환된다', async () => {
    const verifier = newVerifier();
    const code = await signHandoff(
      { identity, returnTo: '/i/abc', challenge: challengeOf(verifier) },
      secret,
    );
    const result = await redeemHandoff(code, verifier, secret);
    expect(result).toEqual({ ok: true, value: { identity, returnTo: '/i/abc' } });
  });

  it('**두 번째 교환은 거절한다** (재사용 차단)', async () => {
    const verifier = newVerifier();
    const code = await signHandoff({ identity, challenge: challengeOf(verifier) }, secret);
    expect((await redeemHandoff(code, verifier, secret)).ok).toBe(true);
    expect(await redeemHandoff(code, verifier, secret)).toEqual({ ok: false, reason: 'replayed' });
  });

  it('**다른 verifier 로는 못 쓴다** — 코드만 가로채서는 로그인되지 않는다', async () => {
    const code = await signHandoff({ identity, challenge: challengeOf(newVerifier()) }, secret);
    expect(await redeemHandoff(code, newVerifier(), secret)).toEqual({
      ok: false,
      reason: 'pkce_mismatch',
    });
  });

  it('틀린 verifier 시도가 코드를 태우지 않는다 — 진짜 앱은 그 뒤에도 교환된다', async () => {
    const verifier = newVerifier();
    const code = await signHandoff({ identity, challenge: challengeOf(verifier) }, secret);
    await redeemHandoff(code, newVerifier(), secret);
    expect((await redeemHandoff(code, verifier, secret)).ok).toBe(true);
  });

  it('다른 키로 서명된 코드는 거절한다', async () => {
    const verifier = newVerifier();
    const other = new TextEncoder().encode('another-secret-another-secret-0000');
    const code = await signHandoff({ identity, challenge: challengeOf(verifier) }, other);
    expect(await redeemHandoff(code, verifier, secret)).toEqual({ ok: false, reason: 'bad_code' });
  });

  it('형식이 틀린 verifier 는 서명 검사 전에 거절한다', async () => {
    expect(await redeemHandoff('x', 'short', secret)).toEqual({ ok: false, reason: 'bad_verifier' });
  });

  /**
   * **프로바이더가 섞이지 않는다** (0024). 교환 라우트는 자기 프로바이더를 알고 있으므로
   * 늘 `expect` 를 넘긴다 — 네이버 코드를 구글 교환구에 넣으면 거절돼야 한다.
   */
  it('다른 프로바이더의 코드는 거절한다', async () => {
    const verifier = newVerifier();
    const naver: HandoffIdentity = {
      provider: 'naver',
      sub: 'abc-123',
      nickname: '나은',
      avatarUrl: null,
    };
    const code = await signHandoff({ identity: naver, challenge: challengeOf(verifier) }, secret);
    expect(await redeemHandoff(code, verifier, secret, 'google')).toEqual({
      ok: false,
      reason: 'wrong_provider',
    });
  });

  it('맞는 프로바이더를 지정하면 통과한다', async () => {
    const verifier = newVerifier();
    const google: HandoffIdentity = {
      provider: 'google',
      // 구글 `sub` 는 21자리 숫자 문자열이다 — 숫자로 다루면 정밀도를 잃는다
      sub: '110248495921238986420',
      nickname: 'Gaeul',
      avatarUrl: 'https://lh3.googleusercontent.com/a/x=s96-c',
    };
    const code = await signHandoff({ identity: google, challenge: challengeOf(verifier) }, secret);
    expect(await redeemHandoff(code, verifier, secret, 'google')).toEqual({
      ok: true,
      value: { identity: google, returnTo: undefined },
    });
  });
});
