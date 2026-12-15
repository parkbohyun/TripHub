import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * `app-complete` 라우트 **세 개가 모두** 교차 출처 검사를 지나는지 (보안 검토 G-01).
 *
 * ## 왜 요청을 보내 보지 않고 소스를 읽는가 — 정직하게 적는다
 *
 * 이상적인 회귀 테스트는 `Sec-Fetch-Site: cross-site` 와 세션 쿠키를 함께 붙인 요청을
 * 세 라우트에 실제로 보내 403 을 확인하는 것이다. 지금 그럴 수 없다: 라우트 모듈을
 * import 하면 `@/db` 가 따라 들어오고, 그 모듈은 **import 시점에** `DATABASE_URL` 을
 * 요구하며 커넥션 풀을 만든다(`db/index.ts`). `getCurrentUser` 는 React 의 `cache()` 로
 * 감싸여 있어 렌더 밖에서 부르는 것도 자연스럽지 않다. 라우트 테스트 하네스를 만드는
 * 것은 이 수정(“작고 되돌리기 쉽다”)보다 크고, 그 결정을 이 커밋에 끼워 넣지 않는다.
 *
 * 그래서 **판정 자체는 `lib/origin-guard.test.ts` 가 동작으로 검증하고**, 이 파일은
 * "그 판정이 세 라우트에 실제로 **연결돼 있는가**" 만 본다. 이 테스트가 막는 것은
 * G-01 이 생긴 경로 그대로다 — **새 프로바이더 라우트가 검사를 빼먹고 추가되는 것.**
 */

const AUTH_DIR = fileURLToPath(new URL('../app/api/auth', import.meta.url));
const read = (p: string) => readFileSync(p, 'utf8');

/** `api/auth/<프로바이더>/app-complete/route.ts` 가 있는 프로바이더들 */
function appCompleteProviders(): string[] {
  return readdirSync(AUTH_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .filter((e) => {
      try {
        return readdirSync(`${AUTH_DIR}/${e.name}`).includes('app-complete');
      } catch {
        return false;
      }
    })
    .map((e) => e.name)
    .sort();
}

describe('app-complete 라우트의 교차 출처 검사', () => {
  /**
   * 이 목록이 늘면 테스트가 깨진다. **깨지는 것이 목적이다** — 새 프로바이더를 붙이는
   * 사람이 아래 두 테스트를 보고 자기 라우트도 검사를 지나는지 확인하게 된다.
   */
  it('app-complete 를 가진 프로바이더는 카카오·구글·네이버 셋뿐이다', () => {
    expect(appCompleteProviders()).toEqual(['google', 'kakao', 'naver']);
  });

  it('세 라우트 모두 검사를 지난다 (직접 부르거나, 부르는 함수에 위임한다)', () => {
    for (const provider of appCompleteProviders()) {
      const src = read(`${AUTH_DIR}/${provider}/app-complete/route.ts`);
      const guarded =
        src.includes('rejectCrossOriginNavigation') || src.includes('completeOAuthInApp');
      expect(guarded, `${provider}/app-complete 가 교차 출처 검사를 지나지 않는다`).toBe(true);
    }
  });

  it('구글·네이버가 위임하는 completeOAuthInApp 이 코드를 소비하기 전에 검사한다', () => {
    const src = read(fileURLToPath(new URL('./oauth-login.ts', import.meta.url)));
    const guard = src.indexOf('rejectCrossOriginNavigation(req)');
    const redeem = src.indexOf('redeemHandoff(code');

    expect(guard).toBeGreaterThan(-1);
    expect(redeem).toBeGreaterThan(-1);
    /**
     * 순서가 중요하다. 막힌 요청이 1회용 코드를 태워버리면, **막는 동작 자체가
     * 정상 로그인을 방해하는 수단**이 된다 (공격자가 피해자의 로그인을 무한히 깰 수 있다).
     */
    expect(guard, '검사가 redeemHandoff 뒤에 있다 — 막힌 요청이 1회용 코드를 태운다').toBeLessThan(
      redeem,
    );
  });

  it('카카오도 코드를 소비하기 전에 검사한다', () => {
    const src = read(`${AUTH_DIR}/kakao/app-complete/route.ts`);
    expect(src.indexOf('rejectCrossOriginNavigation(req)')).toBeLessThan(
      src.indexOf('redeemHandoff(code'),
    );
  });
});
