/**
 * 회비 모으기 — 계산과 판정. **DB 를 모른다.**
 *
 * 왜 떼어 뒀는가: 모인 금액·미납 금액·납부 인원은 **총무 화면과 참여자 화면이 같은
 * 값을 봐야 한다.** 각 화면이 따로 더하면 둘이 어긋나고, 어긋난 쪽이 어디인지
 * 찾기 어렵다. 한 함수로 모으고 테스트를 붙인다.
 *
 * ## 이 파일이 지키는 규칙
 *
 * 1. **`sent` 는 모인 돈이 아니다.** 토스는 이체 결과를 우리에게 알려주지 않으므로
 *    참여자가 "보냈어요" 를 누른 것만으로 납부로 세면 그건 우리가 만들어낸 기록이다.
 *    모인 금액은 **총무가 확인한 것(`paid`)만** 더한다.
 * 2. **상태 전이를 여기서 판정한다.** 누가 무엇을 바꿀 수 있는지가 화면과 서버 양쪽에
 *    흩어지면 한쪽만 고치게 된다.
 */

/** 회비 모으기 상태 */
export type DuesStatus = 'open' | 'closed';

/** 납부 상태 — `settlements` 의 pending/sent/confirmed 와 같은 성질 */
export type DuesPaymentStatus = 'unpaid' | 'sent' | 'paid';

/** 수령 계좌의 출처 */
export type DuesAccountSource =
  /** 여행의 모임통장 */
  | 'pot'
  /** 멤버 개인 계좌 (보통 총무) */
  | 'member'
  /** 이 회비 전용으로 직접 입력 */
  | 'custom';

export const DUES_TITLE_MAX = 60;
export const DUES_MEMO_MAX = 200;
/** 한 번에 배정할 수 있는 최대 인원 — 여행 멤버 수를 넘을 일이 없다 */
export const DUES_MAX_TARGETS = 100;

export interface DuesMemberState {
  userId: string;
  amount: number;
  status: DuesPaymentStatus;
}

export interface DuesProgress {
  /** 목표 금액 — 배정된 금액의 합 */
  target: number;
  /** 모인 금액 — **확인된 납부만** */
  collected: number;
  /** 아직 들어오지 않은 금액 (목표 − 모임). 음수가 되지 않게 0 에서 멈춘다 */
  outstanding: number;
  /** 확인 대기 금액 — 참여자는 보냈다고 했고 총무가 아직 확인하지 않은 것 */
  pending: number;
  /** 전체 인원 */
  total: number;
  /** 납부 확인된 인원 */
  paidCount: number;
  /** 확인 대기 인원 */
  sentCount: number;
  /** 미납 인원 */
  unpaidCount: number;
  /** 전원 확인 완료 */
  done: boolean;
}

/**
 * 납부 현황 집계.
 *
 * `outstanding` 을 `target - collected` 로 그대로 쓰지 않고 0 에서 멈추는 이유:
 * 금액 수정과 납부가 엇갈리면(배정 금액을 줄인 뒤 더 많이 받은 경우) 음수가 될 수
 * 있는데, 화면에 "미납 −5,000원" 이 뜨면 읽는 사람이 해석할 수 없다. 넘친 돈은
 * 회비가 아니라 정산에서 다룰 일이다.
 */
export function duesProgress(members: DuesMemberState[]): DuesProgress {
  let target = 0;
  let collected = 0;
  let pending = 0;
  let paidCount = 0;
  let sentCount = 0;

  for (const m of members) {
    target += m.amount;
    if (m.status === 'paid') {
      collected += m.amount;
      paidCount += 1;
    } else if (m.status === 'sent') {
      pending += m.amount;
      sentCount += 1;
    }
  }

  return {
    target,
    collected,
    outstanding: Math.max(0, target - collected),
    pending,
    total: members.length,
    paidCount,
    sentCount,
    unpaidCount: members.length - paidCount - sentCount,
    done: members.length > 0 && paidCount === members.length,
  };
}

/* ────────────────────────── 상태 전이 ────────────────────────── */

/** 상태를 바꾸려는 사람의 입장 */
export interface DuesActor {
  /** 총무인가 (`owner`) */
  isOwner: boolean;
  /** 바꾸려는 대상이 자기 자신인가 */
  isSelf: boolean;
}

export type TransitionResult =
  | { allowed: true }
  /** `reason` 은 사용자에게 그대로 보여줄 수 있는 문장이다 */
  | { allowed: false; reason: string };

/**
 * 납부 상태를 이 사람이 이렇게 바꿀 수 있는가.
 *
 * ## 누가 무엇을 할 수 있나
 *
 * | | `unpaid` 로 | `sent` 로 | `paid` 로 |
 * |---|---|---|---|
 * | 본인 | ✅ 내 "보냈어요" 취소 | ✅ 내가 보냈다 | ❌ **내 입금을 내가 확인할 수는 없다** |
 * | 총무 | ✅ 잘못 확인한 것 되돌리기 | ✅ 대신 표시 | ✅ 입금 확인 |
 *
 * **본인이 `paid` 로 못 가는 것이 이 표의 핵심이다.** 그걸 허용하면 납부 확인이
 * 자기 신고가 되고, 총무의 장부가 아무것도 보증하지 못한다. 토스가 이체 결과를
 * 알려주지 않으므로 **사람이 확인하는 단계**가 유일한 근거다.
 *
 * 총무가 `sent` 로도 바꿀 수 있게 둔 이유: 현금을 받았는데 아직 세보지 않았거나,
 * 멤버가 표시를 잊은 경우에 총무가 대신 적을 수 있어야 한다 (정산의 `markSent` 가
 * 받는 사람에게도 열려 있는 것과 같은 판단).
 */
export function canTransition(
  from: DuesPaymentStatus,
  to: DuesPaymentStatus,
  actor: DuesActor,
  duesStatus: DuesStatus,
): TransitionResult {
  if (duesStatus === 'closed') {
    return { allowed: false, reason: '종료된 회비는 상태를 바꿀 수 없습니다' };
  }
  if (from === to) {
    return { allowed: false, reason: '이미 그 상태입니다' };
  }
  if (!actor.isOwner && !actor.isSelf) {
    return { allowed: false, reason: '내 납부 상태 또는 총무만 바꿀 수 있습니다' };
  }
  if (to === 'paid' && !actor.isOwner) {
    return { allowed: false, reason: '입금 확인은 총무만 할 수 있습니다' };
  }
  /**
   * 총무가 확인한 납부를 본인이 되돌리지 못하게 한다. 확인을 받은 뒤 "안 냈다" 로
   * 바꿀 수 있으면 확인 단계가 의미를 잃는다.
   */
  if (from === 'paid' && !actor.isOwner) {
    return { allowed: false, reason: '확인된 납부는 총무만 되돌릴 수 있습니다' };
  }
  return { allowed: true };
}

/**
 * 회비 내용을 **고칠 수 있는가.**
 *
 * 금액·대상자·수령 계좌는 **아무도 보내지 않았을 때만** 고칠 수 있다.
 *  - 금액을 고치면 이미 낸 사람의 납부 금액과 어긋난다.
 *  - 계좌를 고치면 이미 보낸 사람은 **옛 계좌로 보낸 것**이 되고, 화면은 새 계좌를
 *    가리킨다 — 그 상태에서는 무엇이 맞는지 아무도 모른다.
 *
 * 제목·마감일·메모는 언제든 고칠 수 있다 — 돈의 흐름을 바꾸지 않는다.
 */
export function canEditMoney(members: DuesMemberState[]): TransitionResult {
  const moved = members.some((m) => m.status !== 'unpaid');
  if (moved) {
    return {
      allowed: false,
      reason: '이미 납부한 사람이 있어 금액·대상자·계좌는 바꿀 수 없습니다. 새 회비를 만들어 주세요.',
    };
  }
  return { allowed: true };
}

/* ────────────────────────── 정산 반영 (0017) ────────────────────────── */

/**
 * 회비를 지출 정산에 **반영할 때 적을 줄들**을 고른다.
 *
 * ## 왜 이 함수가 따로 있는가
 *
 * 회비와 지출 정산은 다른 장부다(`repo/dues.ts` 주석). 그 결정의 대가는, 회비로 걷은
 * 돈으로 지출을 결제하면 **결제자에게 받을 돈이 또 생긴다**는 것이다 — 이미 회비로
 * 받았는데도. 그 구멍을 메우는 다리가 `contributions` 이고, 여기서 **누가 누구에게
 * 얼마를** 적을지를 정한다. 엔진은 건드리지 않는다.
 *
 * ## 규칙
 *
 * 1. **`paid` 만 반영한다.** `sent` 는 본인이 "보냈다" 고 말한 것일 뿐 총무가 확인하지
 *    않았다. 토스는 이체 결과를 알려주지 않으므로 확인은 사람만 할 수 있고, 확인
 *    안 된 돈을 잔액에서 빼면 받지도 않은 돈을 받은 것으로 적는 꼴이 된다.
 *    (`duesProgress` 가 `collected` 에 `sent` 를 더하지 않는 것과 같은 이유)
 * 2. **받는 사람 자신의 몫은 건너뛴다.** `from === to` 인 기록은 뜻이 없고
 *    `addContribution` 도 거부한다. 총무가 자기 계좌로 걷으면서 본인도 대상인
 *    경우가 흔하다.
 * 3. **0원 이하는 건너뛴다.** 대상자별 금액은 회비 생성 시 고정되지만, 방어적으로 둔다.
 *
 * 이미 반영된 줄을 거르는 일은 여기서 하지 않는다 — **DB 의 유니크 인덱스가 막는다**
 * (`0017`). 서버 코드로 거르면 동시 요청 두 개를 통과시킨다.
 */
export function duesContributionTargets(
  members: DuesMemberState[],
  toUserId: string,
): { fromUser: string; amount: number }[] {
  return members
    .filter((m) => m.status === 'paid' && m.userId !== toUserId && m.amount > 0)
    .map((m) => ({ fromUser: m.userId, amount: m.amount }));
}

/* ────────────────────────── 표시 ────────────────────────── */

export const PAYMENT_LABEL: Record<DuesPaymentStatus, string> = {
  unpaid: '미납',
  sent: '확인 대기',
  paid: '납부 완료',
};

/**
 * 마감일 안내. **오늘 기준 상대 표현**으로 적는다 — "2026-12-20" 만 적으면
 * 읽는 사람이 며칠 남았는지 세야 한다.
 *
 * `today` 를 인자로 받는 이유: 서버와 화면이 같은 값을 보여줘야 하고, 테스트가
 * 날짜에 흔들리면 안 된다. KST 기준 날짜 문자열(`YYYY-MM-DD`)을 넘긴다.
 */
export function dueLabel(dueDate: string | null, today: string): string | null {
  if (!dueDate) return null;
  if (dueDate === today) return '오늘까지';

  const days = diffDays(today, dueDate);
  if (days === null) return null;
  if (days > 0) return days === 1 ? '내일까지' : `${days}일 남음`;
  const over = -days;
  return over === 1 ? '1일 지남' : `${over}일 지남`;
}

/** `YYYY-MM-DD` 두 개의 날짜 차이 (b − a). 모양이 틀리면 null. */
function diffDays(a: string, b: string): number | null {
  const pa = Date.parse(`${a}T00:00:00Z`);
  const pb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(pa) || Number.isNaN(pb)) return null;
  return Math.round((pb - pa) / 86_400_000);
}

/** 마감이 지났는가 (종료와는 다르다 — 지나도 계속 걷을 수 있다) */
export function isOverdue(dueDate: string | null, today: string): boolean {
  if (!dueDate) return false;
  const days = diffDays(today, dueDate);
  return days !== null && days < 0;
}
