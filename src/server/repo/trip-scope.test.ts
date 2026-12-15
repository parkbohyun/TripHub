import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 여행 스코프 검증이 **세 호출자에 모두 연결돼 있는가** (보안 검토 G-04).
 *
 * ## 왜 동작이 아니라 소스를 보는가
 *
 * `assertTripMembers`·`assertTripItem` 은 DB 질의다. 이 저장소의 테스트는 전부 순수
 * 로직이고(`repo/undo.test.ts` 가 유일한 repo 테스트인 것도 그래서다), CI 에도 Postgres 가
 * 없다. DB 를 띄우는 결정을 이 수정에 끼워 넣지 않는다.
 *
 * 그리고 G-04 는 **질의가 틀려서** 생긴 일이 아니다. 질의는 `expenses.ts`·`dues.ts` 에서
 * 잘 돌고 있었고, **`bookings.ts` 가 그걸 한 번도 부르지 않아서** 생겼다 — 공유되지 않은
 * 불변식은 새로 생긴 세 번째 호출자에게 전달되지 않는다. 막으려는 것이 "연결됐는가" 이므로
 * 연결을 보는 것이 직접적이다.
 */

const REPO = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]+$/, '');
const read = (name: string) => readFileSync(`${REPO}/${name}`, 'utf8');

describe('예약도 여행 스코프를 검증한다', () => {
  const src = read('bookings.ts');

  it('생성과 수정 두 곳에서 부른다', () => {
    expect(src.split('assertBookingScope(ctx,').length - 1).toBe(2);
  });

  it('쓰기 **전에** 부른다 — 뒤에 있으면 이미 들어간 값을 확인하는 꼴이다', () => {
    const [, afterCreateGuard = '', afterUpdateGuard = ''] = src.split('assertBookingScope(ctx,');

    expect(afterCreateGuard).toContain('.insert(bookings)');
    expect(afterUpdateGuard).toContain('.update(bookings)');
    // 첫 호출이 insert 보다, 둘째 호출이 update 보다 앞이라는 뜻이다
    expect(src.indexOf('assertBookingScope(ctx,')).toBeLessThan(src.indexOf('.insert(bookings)'));
  });

  it('결제자와 연결 일정을 둘 다 본다', () => {
    expect(src).toContain('assertTripMembers(ctx.tripId, [input.payerUserId]');
    expect(src).toContain('assertTripItem(ctx.tripId, input.itemId)');
  });
});

/**
 * **"사람만" 은 공용 규칙이 아니다.**
 *
 * 두 사본 모두 `users.kind = 'person'` 으로 모임통장을 거부하고 있었다. 그런데 예약은
 * 모임통장을 결제자로 고르는 것이 **정상 경로다** — 그 제약을 공용으로 승격시킨 채
 * 예약에 가져다 쓰면 멀쩡한 기능이 400 이 된다. 그래서 인자로 내렸고, 이 테스트가
 * 그 결정을 고정한다. 나중에 "인자가 거추장스럽다" 며 통일하려는 사람이 여기서 멈춘다.
 */
describe('모임통장 허용 여부는 호출자가 정한다', () => {
  it('예약만 통장을 허용한다', () => {
    expect(read('bookings.ts')).toContain('allowPot: true');
  });

  it.each(['expenses.ts', 'dues.ts'])('%s 는 통장을 허용하지 않는다 (사람만)', (file) => {
    // 넘기려면 `allowPot:` 이 있어야 한다. 주석에서 이름을 언급하는 것은 세지 않는다
    expect(read(file)).not.toMatch(/allowPot\s*:/);
  });
});

/**
 * 네 번째 사본이 생기는 것을 막는다 — `clientIp` 와 같은 장치
 * (`server/login-guard.test.ts` 의 마지막 describe).
 */
describe('멤버 스코프 검사는 한 곳에만 정의한다', () => {
  it.each(['expenses.ts', 'dues.ts', 'bookings.ts'])('%s 는 자기 사본을 두지 않는다', (file) => {
    expect(read(file)).not.toMatch(/(?:function|const)\s+assertMembers\b/);
  });

  it('trip-scope.ts 가 두 검사를 모두 내보낸다', () => {
    const src = read('trip-scope.ts');
    expect(src).toMatch(/export async function assertTripMembers\b/);
    expect(src).toMatch(/export async function assertTripItem\b/);
  });
});
