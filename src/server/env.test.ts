import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { env, MIN_SECRET_CHARS } from './env';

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

/**
 * 배포 스크립트가 **같은 기준**으로 검사하는지.
 *
 * `scripts/deploy.mjs` 는 올리기 전에 운영 `.env` 의 `SESSION_SECRET` 길이를 확인한다.
 * 그 게터는 요청 때 평가되므로, 없으면 **배포는 성공하고 첫 인증 요청에서 터진다**
 * (`/api/health` 는 세션을 읽지 않아 헬스체크도 통과한다).
 *
 * 그 스크립트는 `.mjs` 라 이 상수를 import 할 수 없어 숫자를 또 적는다. 두 벌이 되면
 * 한쪽만 고치게 된다 — 이 저장소가 `clientIp` 로 세 번 겪은 일이다. 그래서 여기서 맞춘다.
 */
describe('scripts/deploy.mjs 의 배포 전 점검', () => {
  const src = readFileSync(
    fileURLToPath(new URL('../../scripts/deploy.mjs', import.meta.url)),
    'utf8',
  );

  it('최소 길이가 env.ts 와 같은 숫자다', () => {
    const literal = /const MIN_SECRET_CHARS = (\d+);/.exec(src)?.[1];
    expect(literal, 'deploy.mjs 에 MIN_SECRET_CHARS 선언이 없다').toBeDefined();
    expect(Number(literal)).toBe(MIN_SECRET_CHARS);
  });

  it('빌드보다 **먼저** 점검한다 — 막을 거면 2분짜리 빌드를 돌리고 막을 이유가 없다', () => {
    expect(src.indexOf('preflight();')).toBeLessThan(src.indexOf("sh('npm run build')"));
  });

  it('비밀 **값**을 가져오지 않는다 — 길이만 받는다', () => {
    /**
     * 값을 로컬로 끌어오면 콘솔·CI 로그·셸 히스토리에 남을 길이 생긴다. 그건 이 점검이
     * 막으려는 것보다 큰 위험이다. `smoke-remote.mjs` 가 값을 가져오는 것은 세션 쿠키를
     * 직접 서명해야 하기 때문이고, 여기는 그럴 이유가 없다.
     */
    expect(src).toMatch(/print "len=" length\(s\)/);
    // `length(s)` 가 아니라 `s` 자체를 출력하면 값이 로컬로 넘어온다
    expect(src).not.toMatch(/print[^\n]*"val=/);
  });

  /**
   * **셸에 따라 꺼지지 않는지.**
   *
   * PowerShell 5.1 은 네이티브 명령에 넘기는 `--` 를 지워버린다. 그래서
   * `npm run deploy -- --dry-run` 이 `npm run deploy --dry-run` 이 되고 npm 이 그것을
   * 자기 설정으로 먹어 `process.argv` 가 빈다 — 측정값:
   *
   *     PowerShell : argv=[]  npm_config_check="true"  npm_config_build=""
   *     Git Bash   : argv=["--check","--no-build"]
   *
   * 즉 `args.includes('--dry-run')` 만 보면 **`--dry-run` 이라고 쳤는데 진짜 배포가 돈다.**
   * 이 저장소의 주 셸이 PowerShell 이라 그냥 두면 안 된다.
   */
  it('모드 플래그를 argv 에서만 읽지 않는다 (PowerShell 이 `--` 를 지운다)', () => {
    for (const name of ['dry-run', 'check', 'sync-scripts', 'no-build']) {
      expect(src, `--${name} 를 args.includes 로만 읽으면 PowerShell 에서 무시된다`).not.toMatch(
        new RegExp(`=\\s*args\\.includes\\('--${name}'\\)`),
      );
    }
    // npm 이 삼킨 플래그는 `npm_config_<이름>` 으로 남는다 — 그걸 함께 봐야 한다
    expect(src).toMatch(/npm_config_/);
  });
});
