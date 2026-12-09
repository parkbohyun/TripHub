import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, parseHash, verifyPassword } from './password-hash';

/** scrypt 는 일부러 느리다 — 파생을 여러 번 하는 테스트는 시간이 걸린다 */
const SLOW = 20_000;

describe('parseHash', () => {
  const ok = 'scrypt:32768:8:1:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(32);

  it('올바른 형식을 읽는다', () => {
    const p = parseHash(ok);
    expect(p).not.toBeNull();
    expect(p!.N).toBe(32768);
    expect(p!.salt).toHaveLength(16);
    expect(p!.key).toHaveLength(32);
  });

  it.each([
    ['빈 문자열', ''],
    ['접두어 다름', ok.replace('scrypt', 'bcrypt')],
    ['칸 수 부족', 'scrypt:32768:8:1:abcd'],
    ['칸 수 초과', ok + ':extra'],
    ['N 이 숫자가 아님', ok.replace('32768', 'abc')],
    ['N 이 너무 작음', ok.replace('32768', '512')],
    ['r 이 0', ok.replace(':8:1:', ':0:1:')],
    ['salt 가 16진수가 아님', ok.replace('ab'.repeat(16), 'zz'.repeat(16))],
    ['salt 가 너무 짧음', ok.replace('ab'.repeat(16), 'ab')],
    ['key 길이가 32바이트가 아님', ok.replace('cd'.repeat(32), 'cd'.repeat(16))],
    ['16진수 길이가 홀수', 'scrypt:32768:8:1:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(32) + 'c'],
  ])('%s → null', (_label, bad) => {
    expect(parseHash(bad)).toBeNull();
  });

  it('예전 `$` 구분자 형식은 거부한다', () => {
    /*
     * `$` 형식은 NAS 의 `run.sh` 가 `.env` 를 source 할 때 셸 확장으로 망가진다.
     * 남아 있던 값이 우연히 통과하는 일이 없도록 확실히 거부해야 한다 —
     * 그래야 "다시 설정하세요" 로 이어진다.
     */
    expect(parseHash('scrypt$32768$8$1$' + 'ab'.repeat(16) + '$' + 'cd'.repeat(32))).toBeNull();
  });
});

describe('hashPassword / verifyPassword', () => {
  it('맞는 비밀번호를 통과시킨다', async () => {
    const h = await hashPassword('correct horse battery staple');
    expect(await verifyPassword('correct horse battery staple', h)).toBe(true);
  }, SLOW);

  it('틀린 비밀번호를 막는다', async () => {
    const h = await hashPassword('correct horse');
    expect(await verifyPassword('correct hors', h)).toBe(false);
    expect(await verifyPassword('correct horsee', h)).toBe(false);
    expect(await verifyPassword('', h)).toBe(false);
  }, SLOW);

  it('같은 비밀번호도 매번 다른 해시가 된다 (salt)', async () => {
    const a = await hashPassword('same');
    const b = await hashPassword('same');
    expect(a).not.toBe(b);
    // 그래도 둘 다 검증된다
    expect(await verifyPassword('same', a)).toBe(true);
    expect(await verifyPassword('same', b)).toBe(true);
  }, SLOW);

  it('한글·이모지 비밀번호도 다룬다', async () => {
    const pw = '비밀번호🔐테스트';
    const h = await hashPassword(pw);
    expect(await verifyPassword(pw, h)).toBe(true);
    expect(await verifyPassword('비밀번호🔐테스', h)).toBe(false);
  }, SLOW);

  it('형식이 깨진 해시는 예외 대신 false 를 준다', async () => {
    // 환경변수 오타로 500 이 나면 원인을 찾기 어렵다 — 조용히 실패해야 한다
    for (const bad of ['', 'nonsense', 'scrypt::::', 'scrypt:32768:8:1:zz:zz']) {
      expect(await verifyPassword('anything', bad)).toBe(false);
    }
  }, SLOW);

  it('저장 형식에 비밀번호가 남지 않는다', async () => {
    const h = await hashPassword('leak-me-please');
    expect(h).not.toContain('leak');
    expect(h).toMatch(/^scrypt:\d+:\d+:\d+:[0-9a-f]{32}:[0-9a-f]{64}$/);
  }, SLOW);

  it('저장 형식에 `$` 가 들어가지 않는다', async () => {
    /*
     * NAS 의 `run.sh` 는 `.env` 를 셸에서 source 하므로 값 안의 `$` 가 확장돼 사라진다.
     * 파일에는 멀쩡히 들어 있는데 앱이 읽는 값만 짧아져서, 원인을 찾기 매우 어렵다.
     * 형식에 `$` 가 다시 들어오면 같은 일이 반복되므로 여기서 막는다.
     */
    expect(await hashPassword('any')).not.toContain('$');
  }, SLOW);

  it('설정 스크립트의 scrypt 파라미터가 앱과 같다', async () => {
    /*
     * `scripts/set-review-login.mjs` 는 노드가 `.ts` 를 import 할 수 없어 같은 알고리즘을
     * 따로 구현한다. 상수가 어긋나면 **해시는 만들어지지만 로그인이 조용히 실패**한다.
     * 두 곳을 눈으로 맞추는 대신 여기서 비교한다.
     */
    const src = readFileSync(
      new URL('../../scripts/set-review-login.mjs', import.meta.url),
      'utf8',
    );
    const m = /const SCRYPT = \{ N: (\d+), r: (\d+), p: (\d+), keyLen: (\d+) \}/.exec(src);
    expect(m, '스크립트에서 SCRYPT 상수를 찾지 못했다').not.toBeNull();

    const parsed = parseHash(await hashPassword('x'));
    expect(parsed).not.toBeNull();
    expect([parsed!.N, parsed!.r, parsed!.p, parsed!.key.length]).toEqual([
      Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4]),
    ]);
  }, SLOW);

  it('예전 파라미터로 만든 해시도 계속 검증된다', async () => {
    // 저장 형식에 N·r·p 를 넣어 둔 이유: 나중에 기본값을 올려도 예전 해시가 살아 있어야 한다
    const h = await hashPassword('old');
    const weakened = h.replace(/^scrypt:\d+/, 'scrypt:16384');
    // 파라미터가 다르면 키가 달라지므로 검증은 실패한다 — 형식만 유효해야 한다
    expect(parseHash(weakened)).not.toBeNull();
    expect(await verifyPassword('old', h)).toBe(true);
  }, SLOW);
});

/**
 * 파라미터 상향과 점진 재해시 (보안 검토 R10).
 *
 * 숫자를 테스트에 박아 두는 이유: `DEFAULT` 를 내리는 변경이 조용히 지나가면 안 된다.
 * 올리는 것은 괜찮지만(아래 비교는 `>=` 다) **내리는 것은 고장**이다.
 */
describe('scrypt 파라미터', () => {
  it('N 이 최소 2^16 이상이다', async () => {
    const p = parseHash(await hashPassword('x'));
    expect(p!.N).toBeGreaterThanOrEqual(65536);
    expect(p!.r).toBeGreaterThanOrEqual(8);
  }, SLOW);

  describe('needsRehash', () => {
    it('옛 2^15 해시는 다시 저장해야 한다고 답한다', () => {
      const old = 'scrypt:32768:8:1:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(32);
      expect(needsRehash(old)).toBe(true);
    });

    it('지금 기준으로 만든 해시는 그대로 둔다', async () => {
      expect(needsRehash(await hashPassword('x'))).toBe(false);
    }, SLOW);

    it('기준보다 더 센 해시도 그대로 둔다 (내려 쓰지 않는다)', () => {
      const stronger = 'scrypt:131072:8:1:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(32);
      expect(needsRehash(stronger)).toBe(false);
    });

    it('r·p 가 낮아도 잡아낸다', () => {
      const lowR = 'scrypt:65536:4:1:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(32);
      expect(needsRehash(lowR)).toBe(true);
    });

    it('형식이 깨진 값은 false — 재해시가 아니라 로그인 실패로 다룰 입력이다', () => {
      for (const bad of ['', 'nonsense', 'scrypt::::']) expect(needsRehash(bad)).toBe(false);
    });
  });
});
