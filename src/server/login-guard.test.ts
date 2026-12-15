import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

/**
 * 심사용 로그인(5/100)이 자기 사본 대신 이 함수를 쓰게 되면서 생긴 인자 (보안 검토 G-02).
 * **숫자를 조용히 8/300 으로 바꾸지 않았는지** 를 본다 — 그게 공용 함수로 옮길 때
 * 가장 흔히 생기는 사고다.
 */
describe('한도를 인자로 받는다', () => {
  const from = (ip: string) => req({ 'cf-connecting-ip': ip });

  it('perIpMax 를 주면 그 횟수에서 잠근다 (심사용 로그인은 5)', () => {
    const guard = createLoginGuard({ perIpMax: 5 });
    const r = from(REAL);

    for (let i = 0; i < 4; i += 1) guard.fail(r);
    expect(() => guard.assertAllowed(r)).not.toThrow();

    guard.fail(r);
    expect(() => guard.assertAllowed(r)).toThrowError(/시도가 너무 많습니다/);
  });

  it('인자가 없으면 기본값(8)이다 — 일반 로그인은 그대로다', () => {
    const guard = createLoginGuard();
    const r = from(REAL);

    for (let i = 0; i < 7; i += 1) guard.fail(r);
    expect(() => guard.assertAllowed(r)).not.toThrow();

    guard.fail(r);
    expect(() => guard.assertAllowed(r)).toThrowError(/시도가 너무 많습니다/);
  });

  it('globalMax 는 IP 를 바꿔도 함께 찬다', () => {
    const guard = createLoginGuard({ perIpMax: 5, globalMax: 10 });

    // IP 를 매번 바꾸므로 IP별 한도에는 걸리지 않는다. 전역만 찬다.
    for (let i = 0; i < 10; i += 1) guard.fail(from(`203.0.113.${i}`));

    expect(() => guard.assertAllowed(from('198.51.100.200'))).toThrowError(
      /시도가 너무 많습니다/,
    );
  });

  it('전역 한도는 경로마다 독립이다 — 한쪽을 채워도 다른 쪽은 멀쩡하다', () => {
    /**
     * 심사용 로그인은 아이디가 하나로 고정돼 성질이 다르다. 거기서 누군가 전역 한도를
     * 채우면 일반 로그인까지 잠기는데, 그건 공격자에게 공짜로 주는 지렛대다
     * (`createLoginGuard` 주석).
     */
    const review = createLoginGuard({ perIpMax: 5, globalMax: 10 });
    const login = createLoginGuard();

    for (let i = 0; i < 10; i += 1) review.fail(from(`203.0.113.${i}`));

    expect(() => review.assertAllowed(from(REAL))).toThrowError(/시도가 너무 많습니다/);
    expect(() => login.assertAllowed(from(REAL))).not.toThrow();
  });
});

/**
 * **네 번째 사본이 생기는 것을 막는다** (보안 검토 G-02·G-03).
 *
 * 위 테스트들은 `login-guard` 의 `clientIp` 가 옳다는 것만 보증한다. G-02·G-03 은
 * 그게 틀려서 생긴 일이 아니라 **다른 파일이 자기 것을 따로 만들어서** 생긴 일이다
 * (세 벌이었고, 그중 둘이 옛 규칙을 쓰고 있었다). 그 모양을 테스트로 고정한다.
 *
 * 소스를 읽는 방식인 이유는 `app-complete-guard.test.ts` 주석과 같다 — 라우트 모듈을
 * import 하면 `@/db` 가 따라 들어온다. 막으려는 것이 "동작" 이 아니라 "중복" 이므로
 * 소스를 보는 것이 오히려 직접적이기도 하다.
 */
describe('clientIp 는 한 곳에만 정의한다', () => {
  /** 윈도우에서도 같은 문자열이 나오게 끝의 구분자를 떼고 비교는 `/` 로 맞춘다 */
  const SRC = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');

  function tsFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) return tsFiles(path);
      return /\.tsx?$/.test(e.name) ? [path] : [];
    });
  }

  it('src 전체에서 clientIp 를 정의하는 파일은 login-guard.ts 뿐이다', () => {
    const DEFINITION = /(?:function|const|let)\s+clientIp\b/;
    const definers = tsFiles(SRC)
      .filter((p) => DEFINITION.test(readFileSync(p, 'utf8')))
      .map((p) => p.slice(SRC.length + 1).replace(/\\/g, '/'));

    expect(definers).toEqual(['server/login-guard.ts']);
  });
});
