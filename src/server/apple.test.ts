import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { APPLE_ISSUER, appleNickname, nonceHash, verifyIdentityToken } from './apple';

const AUD = 'kr.dhub.triphub';
const RAW = 'raw-nonce-value';

let getKey: ReturnType<typeof createLocalJWKSet>;
let privateKey: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };
  getKey = createLocalJWKSet({ keys: [jwk] });
});

function token(claims: Record<string, unknown>, opts: { key?: CryptoKey; iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? APPLE_ISSUER)
    .setAudience(opts.aud ?? AUD)
    .setSubject('001234.abcdef.0001')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '5m')
    .sign(opts.key ?? privateKey);
}

describe('nonceHash', () => {
  it('SHA-256 소문자 hex — Swift CryptoKit 쪽과 같은 모양', () => {
    expect(nonceHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('verifyIdentityToken', () => {
  it('정상 토큰이면 sub 를 돌려준다', async () => {
    const t = await token({ nonce: nonceHash(RAW) });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).resolves.toEqual({
      sub: '001234.abcdef.0001',
    });
  });

  it('nonce 가 다르면 거부한다 (가로챈 토큰 재사용)', async () => {
    const t = await token({ nonce: nonceHash('other') });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('nonce');
  });

  it('nonce 가 없으면 거부한다', async () => {
    const t = await token({});
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('nonce');
  });

  it('원본 nonce 를 그대로 실은 토큰도 거부한다 (해시를 비교한다)', async () => {
    const t = await token({ nonce: RAW });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('nonce');
  });

  it('다른 앱(aud) 용 토큰은 거부한다', async () => {
    const t = await token({ nonce: nonceHash(RAW) }, { aud: 'com.other.app' });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('검증 실패');
  });

  it('발급자가 애플이 아니면 거부한다', async () => {
    const t = await token({ nonce: nonceHash(RAW) }, { iss: 'https://evil.example' });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('검증 실패');
  });

  it('다른 키로 서명한 토큰은 거부한다', async () => {
    const t = await token({ nonce: nonceHash(RAW) }, { key: otherKey });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('검증 실패');
  });

  it('만료된 토큰은 거부한다', async () => {
    const t = await token({ nonce: nonceHash(RAW) }, { exp: '-1m' });
    await expect(verifyIdentityToken(t, RAW, { audience: AUD, getKey })).rejects.toThrow('검증 실패');
  });
});

describe('appleNickname', () => {
  it('한글 이름은 성+이름', () => {
    expect(appleNickname('길동', '홍')).toBe('홍길동');
  });
  it('영문 이름은 이름 성', () => {
    expect(appleNickname('Jane', 'Doe')).toBe('Jane Doe');
  });
  it('이름이 없으면 (두 번째 로그인부터) 기본값', () => {
    expect(appleNickname(null, undefined)).toBe('Apple 사용자');
    expect(appleNickname('  ', '')).toBe('Apple 사용자');
  });
});
