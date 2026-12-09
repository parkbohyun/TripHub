import { afterEach, describe, expect, it } from 'vitest';
import { clientIp, createLoginGuard } from './login-guard';

/**
 * 회귀 테스트 — `R9` 수정의 재현 조건을 코드로 둔다.
 *
 * 고치기 전에는 `X-Forwarded-For` 의 **첫 값**을 썼다. 프록시가 덧붙이는 헤더라
 * 첫 값은 공격자가 고른다 — 즉 **IP 별 한도(8회)를 매 요청마다 리셋**할 수 있었다.
 * 아래 `카운터를 분산시킬 수 없다` 가 그 재현이다.
 */
const EVIL = '1.2.3.4';
const REAL = '203.0.113.9';
const CLOUDFLARE = '198.51.100.7';

function req(headers: Record<string, string>): Request {
  return new Request('https://trip.d-hub.kr/api/auth/login', { method: 'POST', headers });
}

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HOPS;
});

describe('clientIp', () => {
  it('CF-Connecting-IP 가 가장 우선이다 (Cloudflare 가 덮어쓰는 값)', () => {
    const r = req({
      'cf-connecting-ip': REAL,
      'x-forwarded-for': `${EVIL}, ${REAL}, ${CLOUDFLARE}`,
      'x-real-ip': CLOUDFLARE,
    });
    expect(clientIp(r)).toBe(REAL);
  });

  it('기본(홉 1)은 X-Forwarded-For 의 **오른쪽 끝** — 위조할 수 없는 값', () => {
    expect(clientIp(req({ 'x-forwarded-for': `${EVIL}, ${REAL}, ${CLOUDFLARE}` }))).toBe(
      CLOUDFLARE,
    );
  });

  it('홉 2 면 끝에서 두 번째 — Cloudflare + nginx 구성의 실제 사용자', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    expect(clientIp(req({ 'x-forwarded-for': `${EVIL}, ${REAL}, ${CLOUDFLARE}` }))).toBe(REAL);
  });

  it('공격자가 목록을 길게 붙여도 읽는 위치는 끝에서부터라 바뀌지 않는다', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    const padded = [...Array(50).fill(EVIL), REAL, CLOUDFLARE].join(', ');
    expect(clientIp(req({ 'x-forwarded-for': padded }))).toBe(REAL);
  });

  it('목록이 홉 수보다 짧으면 가장 왼쪽에서 멈춘다', () => {
    process.env.TRUSTED_PROXY_HOPS = '5';
    expect(clientIp(req({ 'x-forwarded-for': `${REAL}, ${CLOUDFLARE}` }))).toBe(REAL);
  });

  it('잘못된 TRUSTED_PROXY_HOPS 는 기본값(1)으로 되돌린다', () => {
    for (const bad of ['0', '-3', 'abc', '']) {
      process.env.TRUSTED_PROXY_HOPS = bad;
      expect(clientIp(req({ 'x-forwarded-for': `${EVIL}, ${CLOUDFLARE}` }))).toBe(CLOUDFLARE);
    }
  });

  it('XFF 가 없으면 X-Real-IP, 그것도 없으면 unknown', () => {
    expect(clientIp(req({ 'x-real-ip': CLOUDFLARE }))).toBe(CLOUDFLARE);
    expect(clientIp(req({}))).toBe('unknown');
  });

  it('공백·빈 항목이 섞여도 위치가 밀리지 않는다', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    expect(clientIp(req({ 'x-forwarded-for': ` ${REAL} , , ${CLOUDFLARE} ` }))).toBe(REAL);
  });
});

describe('로그인 횟수 제한', () => {
  it('IP 별 카운터를 분산시킬 수 없다 — R9 의 재현', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    const guard = createLoginGuard();

    // 공격자가 매 시도마다 **첫 값**을 바꿔 가며 9번 실패한다
    for (let i = 0; i < 9; i += 1) {
      const r = req({ 'x-forwarded-for': `10.0.0.${i}, ${REAL}, ${CLOUDFLARE}` });
      guard.fail(r);
    }

    // 고치기 전: 각 시도가 서로 다른 칸에 들어가 전부 통과했다.
    // 지금: 끝에서 두 번째(= 진짜 공격자)로 모여 8회에서 잠긴다.
    expect(() => guard.assertAllowed(req({ 'x-forwarded-for': `9.9.9.9, ${REAL}, ${CLOUDFLARE}` })))
      .toThrowError(/시도가 너무 많습니다/);
  });

  it('성공하면 그 IP 의 카운터가 비워진다', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    const guard = createLoginGuard();
    const r = req({ 'x-forwarded-for': `${EVIL}, ${REAL}, ${CLOUDFLARE}` });

    for (let i = 0; i < 7; i += 1) guard.fail(r);
    guard.ok(r);
    expect(() => guard.assertAllowed(r)).not.toThrow();
  });
});
