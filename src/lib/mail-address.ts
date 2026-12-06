/**
 * 보내도 되는 주소인가 — **발송 전 마지막 관문.**
 *
 * ## 왜 필요한가
 *
 * Postmark 같은 발송 서비스는 **반송률(bounce rate)로 계정을 평가**한다. 존재하지 않는
 * 도메인으로 보내면 즉시 하드 반송이고, 그게 쌓이면 서버가 정지되거나 평판이 떨어져
 * **진짜 사용자의 메일이 스팸함으로 간다.** 한 번 떨어진 평판은 되돌리는 데 오래 걸린다.
 *
 * 그래서 테스트용 주소는 아예 **발송 경로에 들어가지 못하게** 한다. 스모크 테스트는
 * `smoke-...@triphub.invalid` 로 가입하는데, 그 주소로 메일을 보내면 매 실행마다
 * 하드 반송이 한 건씩 생긴다. 테스트가 운영 발송 평판을 깎는 구조는 만들지 않는다.
 *
 * ## 막는 기준 — 추측하지 않는다
 *
 * "이상해 보이는 주소" 를 거르려 하지 않는다. 그건 반드시 실제로 쓰는 주소를 막는다.
 * 여기서 막는 것은 **표준이 "절대 실재하지 않는다" 고 규정한 도메인**뿐이다:
 *
 * - RFC 2606 — `.test` `.example` `.invalid` `.localhost` 최상위 도메인,
 *   그리고 `example.com` / `example.net` / `example.org`
 * - RFC 6761 — `.localhost` (위와 겹친다)
 *
 * 이 목록은 자랄 수 있는 성질이 아니다 — 표준이 정한 고정 목록이라 유지보수가 없다.
 */

/** 절대 배달되지 않는 최상위 도메인 (RFC 2606 §2, RFC 6761) */
const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost'] as const;

/** 문서·예시 전용으로 예약된 2단 도메인 (RFC 2606 §3) */
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'] as const;

export type Deliverability =
  | { deliverable: true }
  /** `reason` 은 로그용이다 — 사용자 화면에 그대로 쓰지 않는다 */
  | { deliverable: false; reason: string };

/** `a@b.c` 에서 `b.c`. `@` 가 없거나 뒤가 비면 null. */
export function domainOf(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return domain.length > 0 ? domain : null;
}

/**
 * 이 주소로 메일을 보내도 되는가.
 *
 * **"받을 수 있다" 는 보장이 아니다** — 그건 보내 봐야 안다. 여기서 거짓이면
 * **보내면 확실히 반송된다**는 뜻이고, 그때는 보내지 않는 것이 맞다.
 */
export function deliverability(email: string): Deliverability {
  const domain = domainOf(email);
  if (!domain) return { deliverable: false, reason: 'no-domain' };

  // 점이 없는 도메인(`user@localhost`)은 외부로 나갈 수 없다
  if (!domain.includes('.')) return { deliverable: false, reason: 'bare-domain' };

  if (RESERVED_DOMAINS.includes(domain as (typeof RESERVED_DOMAINS)[number])) {
    return { deliverable: false, reason: `reserved-domain:${domain}` };
  }

  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (RESERVED_TLDS.includes(tld as (typeof RESERVED_TLDS)[number])) {
    return { deliverable: false, reason: `reserved-tld:${tld}` };
  }

  return { deliverable: true };
}
