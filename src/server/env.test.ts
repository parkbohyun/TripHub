import { afterEach, describe, expect, it } from 'vitest';
import { env } from './env';

/**
 * `SESSION_SECRET` 길이 검사 (보안 검토 G-05 의 3번).
 *
 * 고치기 전에는 `required()` 가 **비어 있지만 않으면** 통과시켰다 — `SESSION_SECRET=x` 도
 * 받았고, 그 값으로 서명한 세션 쿠키는 아무나 위조할 수 있다. `.env.example` 은 처음부터
 * `randomBytes(48)`(= 64자)을 안내하고 있었으니 **문서는 맞았고 코드만 그 말을 하지
 * 않고 있었다.** 이제 둘이 같은 말을 한다.
 */

/** `loadEnv()` 가 이미 채웠을 수 있으므로 원래 값을 되돌려 놓는다 */
const ORIGINAL = process.env.SESSION_SECRET;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = ORIGINAL;
});

describe('env.sessionSecret', () => {
  it('없으면 어디를 봐야 하는지 알려주며 던진다', () => {
    delete process.env.SESSION_SECRET;
    expect(() => env.sessionSecret).toThrowError(/SESSION_SECRET 가 없습니다/);
  });

  it('32자 미만이면 던진다 — 경고만 남기고 계속하지 않는다', () => {
    process.env.SESSION_SECRET = 'x';
    // 길이를 함께 보여준다. "짧다" 만 적으면 얼마나 짧은지 확인하러 .env 를 열어야 한다
    expect(() => env.sessionSecret).toThrowError(/너무 짧습니다 \(1자, 최소 32자\)/);

    process.env.SESSION_SECRET = 'a'.repeat(31);
    expect(() => env.sessionSecret).toThrowError(/너무 짧습니다 \(31자/);
  });

  it('32자면 통과한다 (.env.example 의 randomBytes(48) 은 64자다)', () => {
    process.env.SESSION_SECRET = 'a'.repeat(32);
    expect(env.sessionSecret).toEqual(new TextEncoder().encode('a'.repeat(32)));
  });

  it('길이는 다듬어 재지만 **값은 그대로** 쓴다 — 바꾸면 전원이 로그아웃된다', () => {
    const padded = ` ${'a'.repeat(32)} `;
    process.env.SESSION_SECRET = padded;
    // 통과하되(= trim 해서 32자), 서명 키는 공백까지 포함한 원래 값이다
    expect(env.sessionSecret).toEqual(new TextEncoder().encode(padded));
  });
});
