/**
 * 교차 출처 상태 변경 판정 — **CSRF 방어의 명시적 장치** (보안 검토 R5).
 *
 * ## 왜 필요한가 — `SameSite=Lax` 만으로는 부족하다
 *
 * 세션 쿠키는 `SameSite=Lax` 다(`server/session.ts`). 초대 링크를 카톡에서 열면 최초
 * 진입이 top-level 이동이라 `Strict` 를 쓸 수 없다. 그런데 Lax 를 **방어선으로** 삼기에는
 * 구멍이 두 개 있다.
 *
 *  1. 크롬의 `Lax+POST` 2분 예외: 쿠키가 **막 발급된 직후 2분 안**이면 교차 사이트
 *     top-level `POST` 에도 쿠키가 실린다. 로그인 직후가 정확히 그 구간이다.
 *  2. 브라우저마다 기본값·예외가 다르고, 임베디드 웹뷰(카톡·인앱 브라우저)는 더 제각각이다.
 *     이 앱 사용자의 상당수가 그 웹뷰로 들어온다.
 *
 * 그래서 쿠키 속성에 기대지 않고 **서버가 직접** 요청의 출처를 본다.
 * 검토 전에는 `Origin`·`Sec-Fetch-Site`·CSRF 토큰 중 아무것도 검사하지 않고 있었다.
 *
 * ## 무엇을 보는가 (토큰을 쓰지 않는 이유)
 *
 * CSRF 토큰은 폼·`fetch` 양쪽에 토큰을 실어 보내는 배선이 화면 전체에 퍼진다.
 * 이 앱의 상태 변경은 **전부 같은 출처의 `fetch`** 라서, 브라우저가 스스로 붙이고
 * **스크립트가 위조할 수 없는** 두 헤더만 보면 같은 결론에 도달한다.
 *
 *  - `Sec-Fetch-Site` — 브라우저가 붙이는 금지 헤더. 값이 있으면 이것만 본다.
 *  - `Origin` — 위 헤더가 없는 구형 브라우저용 폴백. 상태 변경 요청에는 반드시 붙는다.
 *
 * ## 헤더가 **둘 다 없으면** 통과시킨다
 *
 * CSRF 는 브라우저가 쿠키를 자동으로 붙이기 때문에 성립하는 공격이다. 브라우저가 아닌
 * 클라이언트(`curl`, `scripts/smoke-e2e.mjs`, 모니터링)는 쿠키를 자동으로 붙이지 않으므로
 * 애초에 공격 경로가 아니다. 반대로 **브라우저는 상태 변경 요청에 이 헤더를 반드시 붙인다** —
 * 그래서 "헤더 없음 = 브라우저 아님 = 통과" 가 구멍이 되지 않는다.
 *
 * ## 이 파일이 `lib/` 에 있고 아무것도 import 하지 않는 이유
 *
 * 호출자는 `lib/errors.ts` 의 `handler()` 다. 여기서 `forbidden()` 을 import 하면
 * `errors ↔ origin-guard` 순환 참조가 된다. 그래서 **판정만** 하고 던지는 것은
 * 호출자에게 맡긴다 (순수 함수라 테스트도 쉽다).
 */

/** 상태를 바꾸는 메서드만 검사한다. `GET`·`HEAD`·`OPTIONS` 는 읽기다. */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const CROSS_ORIGIN_BLOCKED = '교차 출처 요청은 허용되지 않습니다';

/**
 * 이 요청이 가리키는 **우리 자신의 출처** 후보.
 *
 * `Host`(또는 프록시가 붙인 `X-Forwarded-Host`)를 비교 기준으로 쓰는 것이 안전한 이유:
 * 교차 출처 공격자는 피해자 브라우저가 보내는 `Host` 를 바꿀 수 없다 — 그 값은
 * **공격자가 노린 주소**(즉 우리 주소)로 고정된다.
 *
 * `APP_ORIGIN` 하나만 쓰지 않는 이유: 로컬 개발(`localhost:3000`) · NAS 직접 접속
 * (`127.0.0.1:3040`) · 운영 도메인이 모두 정상 경로다. 셋을 환경변수 하나로 맞추게 하면
 * 어느 한 곳에서 조용히 전부 403 이 된다.
 */
function selfOrigins(req: Request): string[] {
  const out: string[] = [];

  const configured = process.env.APP_ORIGIN?.trim().replace(/\/$/, '');
  if (configured) out.push(configured.toLowerCase());

  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.trim();
  if (host) {
    // 프록시가 프로토콜을 안 넘기는 구성이 있어 둘 다 후보로 둔다 — 핵심은 호스트다
    out.push(`http://${host}`.toLowerCase(), `https://${host}`.toLowerCase());
  }

  return out;
}

/**
 * **남의 사이트가 보낸 상태 변경 요청인가.**
 *
 * `true` 면 호출자가 403 으로 끊는다. 읽기 요청과 브라우저가 아닌 요청은 항상 `false`.
 */
export function isCrossOriginMutation(req: Request): boolean {
  if (!MUTATING.has(req.method.toUpperCase())) return false;

  /**
   * `Sec-Fetch-Site` 는 브라우저만 붙일 수 있다(스크립트가 설정하면 무시된다).
   *  - `same-origin` 우리 화면에서 보낸 요청
   *  - `same-site`   같은 등록 도메인의 다른 서브도메인 (`*.d-hub.kr` 의 내 다른 앱)
   *  - `none`        사용자가 직접 띄운 요청 (주소창·북마크). 남의 페이지가 만들 수 없다
   *  - `cross-site`  **남의 사이트가 보냈다** → 막는다
   */
  const site = req.headers.get('sec-fetch-site');
  if (site) return site === 'cross-site';

  // 폴백: `Origin` 비교. 역시 스크립트가 위조할 수 없는 헤더다.
  const origin = req.headers.get('origin');
  if (!origin) return false; // 브라우저가 아니다 — 위 주석 참고
  if (origin === 'null') return true; // sandbox iframe · data: 문서

  return !selfOrigins(req).includes(origin.toLowerCase());
}
