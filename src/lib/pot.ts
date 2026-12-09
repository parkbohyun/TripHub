import type { MemberSummary, Transfer, UserId } from './settlement';
import type { Minor } from './money';

/**
 * 모임통장을 **장부의 참여자**로 다룰 때의 읽기 규칙 (0019).
 *
 * 정산 엔진(`settlement.ts`)은 통장을 모른다 — 통장도 그냥 잔액을 가진 참여자 하나다.
 * 그래서 엔진은 한 줄도 고치지 않았고, "이 줄이 통장이다" 는 해석만 여기 모아 둔다.
 * 화면과 서버가 같은 함수를 쓰므로 둘이 다른 말을 할 수 없다.
 *
 * 왜 `settlement.ts` 에 넣지 않았나: 그 파일의 계약은 "참여자와 금액" 뿐이다.
 * 통장 개념을 그 안에 넣으면 `0016`·`0018` 이 두 번 피한 "사람 또는 통장" 분기가
 * 엔진 안으로 들어온다 — 금액 불변식이 그 위에 서 있다.
 */

/** 통장이 끼어 있는 송금과 사람끼리의 송금을 가른다 */
export interface PotTransfers {
  /**
   * **통장 → 멤버.** 걷은 돈 중 남은 몫을 돌려주는 송금이다.
   *
   * 정산을 확정하기 전에는 이것이 **예상 환급액**이다 — 지출이 하나 더 들어오면
   * 금액이 바뀐다. 확정하는 순간 `settlements` 스냅샷이 되어 실제 송금 경로가 된다.
   */
  refunds: Transfer[];
  /**
   * **멤버 → 통장.** 통장 잔액이 지출을 못 덮을 때 생긴다 (회비를 덜 걷은 경우).
   * 환급과 방향이 반대라 한 목록에 섞으면 읽는 사람이 방향을 잘못 본다.
   */
  topUps: Transfer[];
  /** 통장과 무관한 사람끼리의 송금 (개인카드 대납 정산 등) */
  between: Transfer[];
}

export function splitPotTransfers(
  transfers: Transfer[],
  potUserId: UserId | undefined,
): PotTransfers {
  if (!potUserId) return { refunds: [], topUps: [], between: transfers };
  return {
    refunds: transfers.filter((t) => t.from === potUserId),
    topUps: transfers.filter((t) => t.to === potUserId),
    between: transfers.filter((t) => t.from !== potUserId && t.to !== potUserId),
  };
}

/**
 * **통장에 남아 있는 돈.**
 *
 * 통장의 순잔액은 음수다 — 걷은 돈(받음)이 쓴 돈(낸 돈)보다 많으면 "돌려줘야 할 돈" 이고,
 * 장부에서 그건 음수 잔액이다. 사람에게 보여줄 때는 **부호를 뒤집는다**: 통장 화면이
 * 답해야 하는 질문은 "지금 통장에 얼마가 남아 있나" 이고 그건 양수로 읽혀야 한다.
 *
 * 음수가 되는 경우(= 통장이 받을 돈이 있다)도 있다. 회비보다 많이 쓴 모임이고,
 * 그때는 멤버가 통장에 더 넣어야 한다 (`topUps`).
 */
export function potBalance(
  members: Pick<MemberSummary, 'userId' | 'net'>[],
  potUserId: UserId | undefined,
): Minor {
  if (!potUserId) return 0;
  const row = members.find((m) => m.userId === potUserId);
  return row ? -row.net : 0;
}
