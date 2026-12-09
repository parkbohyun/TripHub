import type { Minor } from './money';

/**
 * 정산 엔진 — 이 파일이 이 프로젝트에서 가장 틀리면 안 되는 코드다.
 *
 * 원칙
 *  1. 모든 금액은 최소 화폐 단위 정수(Minor). 부동소수점 금액 없음.
 *  2. 같은 입력 → 항상 같은 출력 (잔여 배분 순서까지 결정론적).
 *  3. 분담액 합계 = 지출 총액. 예외 없음.
 *  4. 계산 근거를 사람이 읽을 수 있게 함께 돌려준다 (화면에 그대로 노출).
 */

export type UserId = string;
export type SplitMethod = 'equal' | 'weight' | 'exact' | 'percent';

export class SettlementError extends Error {
  readonly code = 'SETTLEMENT';
}

export interface Participant {
  userId: UserId;
  /** weight / percent 방식에서 사용. equal 방식은 무시(전원 1). */
  weight?: number;
  /** exact 방식에서 사용. 최소 단위 정수. */
  exact?: Minor;
}

export interface ShareResult {
  shares: Map<UserId, Minor>;
  /** 화면에 그대로 띄우는 계산 근거 */
  explain: string;
}

/* ────────────────────────────── 분담액 계산 ───────────────────────────── */

/**
 * 지출 1건의 분담액을 확정한다. 반환된 shares 의 합계는 반드시 amountBase 와 같다.
 *
 * 잔여(나누어 떨어지지 않는 1~n-1 단위)는 **결제자 우선 → userId 사전순** 으로
 * 1단위씩 배분한다. 결제자가 조금 더 부담하는 쪽이 분쟁이 적고, 순서가 고정이라
 * 같은 지출을 몇 번 다시 계산해도 결과가 흔들리지 않는다.
 */
export function computeShares(input: {
  amountBase: Minor;
  method: SplitMethod;
  participants: Participant[];
  payerUserId: UserId;
}): ShareResult {
  const { amountBase, method, participants, payerUserId } = input;

  if (!Number.isInteger(amountBase)) {
    throw new SettlementError('금액은 최소 화폐 단위의 정수여야 합니다');
  }
  if (amountBase <= 0) {
    throw new SettlementError('금액은 0보다 커야 합니다');
  }
  if (participants.length === 0) {
    throw new SettlementError('분담 대상이 없습니다');
  }
  const ids = new Set(participants.map((p) => p.userId));
  if (ids.size !== participants.length) {
    throw new SettlementError('분담 대상에 중복이 있습니다');
  }

  if (method === 'exact') {
    return computeExact(amountBase, participants);
  }

  const weights = participants.map((p) => ({
    userId: p.userId,
    weight: method === 'equal' ? 1 : (p.weight ?? 0),
  }));

  for (const w of weights) {
    if (!Number.isFinite(w.weight) || w.weight < 0) {
      throw new SettlementError('분담 비율이 올바르지 않습니다');
    }
  }

  const included = weights.filter((w) => w.weight > 0);
  if (included.length === 0) {
    throw new SettlementError('분담 대상이 없습니다');
  }

  if (method === 'percent') {
    const sum = included.reduce((a, w) => a + w.weight, 0);
    // 소수 입력 허용 오차 0.01%
    if (Math.abs(sum - 100) > 0.01) {
      throw new SettlementError(`비율 합계가 100%가 아닙니다 (${sum}%)`);
    }
  }

  const totalWeight = included.reduce((a, w) => a + w.weight, 0);

  // 1) 내림 배분
  const draft = included.map((w) => ({
    userId: w.userId,
    weight: w.weight,
    value: Math.floor((amountBase * w.weight) / totalWeight),
  }));

  // 2) 잔여를 결정론적 순서로 1단위씩
  let remainder = amountBase - draft.reduce((a, d) => a + d.value, 0);
  if (remainder < 0) {
    // 이론상 불가. 방어적으로 막는다.
    throw new SettlementError('분담액 계산 오류(잔여 음수)');
  }
  const bonusOrder = [...draft].sort(byPayerThenId(payerUserId));
  const bonusReceivers: UserId[] = [];
  for (let i = 0; remainder > 0; i = (i + 1) % bonusOrder.length, remainder -= 1) {
    const target = bonusOrder[i];
    if (!target) break;
    target.value += 1;
    bonusReceivers.push(target.userId);
  }

  const shares = new Map<UserId, Minor>(draft.map((d) => [d.userId, d.value]));
  assertSum(shares, amountBase);

  return {
    shares,
    explain: buildExplain({
      method,
      amountBase,
      count: included.length,
      shares,
      bonusReceivers,
      payerUserId,
    }),
  };
}

function computeExact(amountBase: Minor, participants: Participant[]): ShareResult {
  const shares = new Map<UserId, Minor>();
  let sum = 0;
  for (const p of participants) {
    const v = p.exact ?? 0;
    if (!Number.isInteger(v) || v < 0) {
      throw new SettlementError('직접 입력 금액이 올바르지 않습니다');
    }
    if (v > 0) shares.set(p.userId, v);
    sum += v;
  }
  if (sum !== amountBase) {
    throw new SettlementError(
      `직접 입력 합계가 총액과 다릅니다 (입력 ${sum} / 총액 ${amountBase})`,
    );
  }
  if (shares.size === 0) throw new SettlementError('분담 대상이 없습니다');
  return { shares, explain: `직접 입력 · ${shares.size}명` };
}

/** 결제자 우선 → userId 사전순 */
function byPayerThenId(payerUserId: UserId) {
  return (a: { userId: UserId }, b: { userId: UserId }): number => {
    if (a.userId === payerUserId && b.userId !== payerUserId) return -1;
    if (b.userId === payerUserId && a.userId !== payerUserId) return 1;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  };
}

function buildExplain(a: {
  method: SplitMethod;
  amountBase: Minor;
  count: number;
  shares: Map<UserId, Minor>;
  bonusReceivers: UserId[];
  payerUserId: UserId;
}): string {
  if (a.method === 'equal') {
    const base = Math.floor(a.amountBase / a.count);
    const rest = a.amountBase - base * a.count;
    const head = `${a.count}명 균등 · 1인 ${base}`;
    if (rest === 0) return head;
    const payerGotBonus = a.bonusReceivers.includes(a.payerUserId);
    return `${head} · 잔여 ${rest}은 ${payerGotBonus ? '결제자 우선' : '순서대로'} ${a.bonusReceivers.length}명이 1씩 추가 부담`;
  }
  if (a.method === 'percent') return `비율 분담 · ${a.count}명`;
  return `가중 분담 · ${a.count}명`;
}

function assertSum(shares: Map<UserId, Minor>, expected: Minor): void {
  let sum = 0;
  for (const v of shares.values()) sum += v;
  if (sum !== expected) {
    throw new SettlementError(`분담액 합계 불일치 (${sum} ≠ ${expected})`);
  }
}

/* ────────────────────────────── 순잔액 ───────────────────────────── */

export interface ExpenseInput {
  /**
   * 대표 결제자. 분담 잔여 배분의 기준점이고 목록·알림에 이름으로 나간다.
   * 결제자가 여럿이면 **가장 많이 낸 사람**(동액이면 userId 사전순)이다.
   */
  payerUserId: UserId;
  amountBase: Minor;
  /**
   * 실제로 돈을 낸 사람들. 합계는 `amountBase` 와 같아야 한다.
   *
   * 비어 있으면 `payerUserId` 가 전액을 낸 것으로 본다 — 결제자 한 명인 지출이
   * 압도적으로 많고, 그때마다 한 줄짜리 배열을 만들게 하면 호출부가 지저분해진다.
   */
  payers?: PayerInput[];
}

export interface PayerInput {
  userId: UserId;
  /** 이 사람이 낸 금액 (최소 단위 정수, 0보다 커야 한다) */
  paidAmount: Minor;
}

/**
 * 결제자 목록을 확정한다. 여럿이 나눠 결제한 경우를 **단일 결제자와 같은 모양**으로 바꿔
 * 뒤쪽 계산이 한 가지 경우만 다루게 한다.
 *
 * 합계 검증을 여기서 하는 이유: DB 트리거(`assert_expense_payer_sum`)가 마지막 방어선이지만,
 * 그건 커밋 시점에만 돈다. 정산 요약은 저장 없이도 계산되므로(확정 전 미리보기)
 * 엔진에서도 같은 불변식을 확인해야 "조용히 틀린 합계"가 화면에 나오지 않는다.
 */
export function resolvePayers(e: ExpenseInput): PayerInput[] {
  if (!e.payers || e.payers.length === 0) {
    return [{ userId: e.payerUserId, paidAmount: e.amountBase }];
  }

  const ids = new Set(e.payers.map((p) => p.userId));
  if (ids.size !== e.payers.length) {
    throw new SettlementError('결제자에 중복이 있습니다');
  }
  let sum = 0;
  for (const p of e.payers) {
    if (!Number.isInteger(p.paidAmount) || p.paidAmount <= 0) {
      throw new SettlementError('결제 금액은 0보다 큰 정수여야 합니다');
    }
    sum += p.paidAmount;
  }
  if (sum !== e.amountBase) {
    throw new SettlementError(
      `결제 금액 합계가 총액과 다릅니다 (입력 ${sum} / 총액 ${e.amountBase})`,
    );
  }
  return e.payers;
}

/**
 * 대표 결제자를 고른다 — **가장 많이 낸 사람, 동액이면 userId 사전순.**
 *
 * 왜 필요한가: 잔여 1원 배분이 "결제자 우선" 이고(`computeShares`), 목록·알림에는 이름이
 * 한 명만 들어간다. 여럿이 낸 지출에서 아무나 고르면 같은 입력이 다른 결과를 낸다.
 * 가장 많이 낸 사람을 쓰는 이유는 사람이 보기에도 그게 "그 지출을 낸 사람"이기 때문이다.
 */
/**
 * 고른 사람들이 **총액을 똑같이 나눠 냈다**고 볼 때의 결제 금액.
 *
 * 왜 필요한가: "누가 얼마 냈는지" 를 적는 입력은 정확하지만, 실제로 흔한 상황은
 * **"이 둘이 같이 냈어"** 다 — 더치페이로 각자 카드를 긁거나, 한 명이 내고 다른
 * 한 명이 그 자리에서 절반을 건넨 경우다. 그때 금액 칸을 두 번 채우게 하면
 * 사용자가 나눗셈을 **대신 해야 한다.** 이름만 고르면 되게 한다.
 *
 * 잔여 배분은 `computeShares` 와 **같은 방식**이다 — 내림 배분 후 1단위씩 더한다.
 * 다른 점은 순서 기준뿐이다: 분담에는 "결제자 우선" 이라는 근거가 있지만, 결제
 * 자체에는 누가 1원 더 낸 것으로 볼 이유가 없어서 **`userId` 사전순**으로 고정한다.
 * 임의로 보이더라도 **같은 입력이 늘 같은 결과**를 내는 것이 중요하다 — 안 그러면
 * 지출을 열었다 저장만 해도 숫자가 바뀐다.
 *
 * 선택한 사람 수보다 총액이 작으면(3명이 2원) 1원씩 받는 사람이 생기고 나머지는
 * 0원이 되는데, **0원 결제자는 결제자가 아니다** — `resolvePayers` 가 0 이하를
 * 거부하므로 여기서 미리 걸러 던진다. 그 입력은 사용자가 고칠 수밖에 없다.
 */
export function splitPaymentEvenly(amountBase: Minor, userIds: UserId[]): PayerInput[] {
  if (!Number.isInteger(amountBase) || amountBase <= 0) {
    throw new SettlementError('금액은 0보다 큰 정수여야 합니다');
  }
  if (userIds.length === 0) throw new SettlementError('결제자가 없습니다');
  if (new Set(userIds).size !== userIds.length) {
    throw new SettlementError('결제자에 중복이 있습니다');
  }
  if (amountBase < userIds.length) {
    throw new SettlementError(
      `총액이 결제자 수보다 작아 나눌 수 없습니다 (총액 ${amountBase} / ${userIds.length}명)`,
    );
  }

  const base = Math.floor(amountBase / userIds.length);
  let remainder = amountBase - base * userIds.length;

  // 사전순으로 1원씩 — 호출 순서(= 사용자가 누른 순서)에 결과가 좌우되지 않게 한다
  const order = [...userIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const extra = new Set<UserId>();
  for (const id of order) {
    if (remainder <= 0) break;
    extra.add(id);
    remainder -= 1;
  }

  // 돌려주는 순서는 **입력 순서를 지킨다** — 화면에 고른 순서대로 보여줄 수 있어야 한다
  return userIds.map((userId) => ({
    userId,
    paidAmount: base + (extra.has(userId) ? 1 : 0),
  }));
}

/**
 * 이 결제 내역이 **"똑같이 나눠 낸 것"으로 설명되는가.**
 *
 * 저장된 지출을 다시 열 때 어느 입력 방식으로 보여줄지 정하는 데 쓴다.
 * 방식을 DB 에 따로 저장하지 않는 이유: **금액만 보면 알 수 있고**, 컬럼을 하나
 * 더 두면 금액과 어긋날 수 있는 값이 하나 더 생긴다 (어긋나면 어느 쪽이 참인가?).
 *
 * 판정이 틀려도 **손해가 없다**: 균등으로 보고 이름 선택으로 열어도 저장 결과는
 * 같은 금액이다 (`splitPaymentEvenly` 가 같은 수를 만든다). 직접 5,000/5,000 을
 * 적은 경우가 이름 선택으로 열리는 것이 유일한 차이이고, 그건 사용자에게
 * 구분되지 않는다.
 */
export function isEvenPayment(payers: PayerInput[], amountBase: Minor): boolean {
  if (payers.length === 0) return false;
  const sum = payers.reduce((a, p) => a + p.paidAmount, 0);
  if (sum !== amountBase) return false;
  try {
    const even = splitPaymentEvenly(
      amountBase,
      payers.map((p) => p.userId),
    );
    const expected = new Map(even.map((p) => [p.userId, p.paidAmount]));
    return payers.every((p) => expected.get(p.userId) === p.paidAmount);
  } catch {
    return false;
  }
}

export function primaryPayer(payers: PayerInput[]): UserId {
  if (payers.length === 0) throw new SettlementError('결제자가 없습니다');
  return [...payers].sort(
    (a, b) =>
      b.paidAmount - a.paidAmount ||
      (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  )[0]!.userId;
}

export interface ShareInput {
  userId: UserId;
  shareAmount: Minor;
}

export interface TransferInput {
  fromUser: UserId;
  toUser: UserId;
  amount: Minor;
}

/**
 * 멤버별 순잔액. 양수 = 받을 돈, 음수 = 보낼 돈.
 *
 * `confirmedTransfers` 는 이미 **확인 완료된** 송금만 넣는다.
 * (보냈다고만 표시된 건은 반영하지 않는다 — 받은 쪽 확인이 진실의 기준)
 */
export function netBalances(input: {
  members: UserId[];
  expenses: ExpenseInput[];
  shares: ShareInput[];
  confirmedTransfers?: TransferInput[];
}): Map<UserId, Minor> {
  const net = new Map<UserId, Minor>();
  for (const m of input.members) net.set(m, 0);

  const add = (u: UserId, v: Minor) => net.set(u, (net.get(u) ?? 0) + v);

  for (const e of input.expenses) {
    // 낸 사람에게 낸 만큼 — 결제자가 한 명이면 전액이 그 사람에게 간다
    for (const p of resolvePayers(e)) add(p.userId, p.paidAmount);
  }
  for (const s of input.shares) add(s.userId, -s.shareAmount);
  for (const t of input.confirmedTransfers ?? []) {
    add(t.fromUser, t.amount);
    add(t.toUser, -t.amount);
  }
  return net;
}

/* ────────────────────────────── 송금 경로 ───────────────────────────── */

export interface Transfer {
  from: UserId;
  to: UserId;
  amount: Minor;
}

/**
 * 순잔액 → 송금 목록. 큰 채무자와 큰 채권자를 계속 맞물리는 그리디.
 *
 * 송금 건수는 `멤버수 - 1` 이하가 보장된다. 최소 건수 문제 자체는 NP-hard 이므로
 * 항상 최적은 아니지만, 5~10인 규모에서는 최적과 거의 차이가 없고
 * 무엇보다 결과가 사람에게 직관적이다.
 *
 * @param unit 반올림 단위 (1=원단위 그대로, 100=백원단위, 1000=천원단위)
 */
export function minimalTransfers(net: Map<UserId, Minor>, unit = 1): Transfer[] {
  if (!Number.isInteger(unit) || unit < 1) {
    throw new SettlementError('반올림 단위가 올바르지 않습니다');
  }

  const roundTo = (v: Minor) => Math.round(v / unit) * unit;

  const creditors = [...net]
    .filter(([, v]) => v > 0)
    .map(([userId, v]) => ({ userId, amount: roundTo(v) }))
    .filter((c) => c.amount > 0);

  const debtors = [...net]
    .filter(([, v]) => v < 0)
    .map(([userId, v]) => ({ userId, amount: roundTo(-v) }))
    .filter((d) => d.amount > 0);

  if (creditors.length === 0 || debtors.length === 0) return [];

  // 반올림으로 생긴 총합 오차는 가장 큰 채권자(보통 총무)가 흡수한다.
  const bySizeThenId = (
    a: { userId: UserId; amount: number },
    b: { userId: UserId; amount: number },
  ) => b.amount - a.amount || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);

  creditors.sort(bySizeThenId);
  const credSum = creditors.reduce((a, c) => a + c.amount, 0);
  const debtSum = debtors.reduce((a, d) => a + d.amount, 0);
  const gap = credSum - debtSum;
  if (gap !== 0) {
    const top = creditors[0]!;
    top.amount -= gap;
    if (top.amount <= 0) creditors.shift();
    creditors.sort(bySizeThenId);
  }
  if (creditors.length === 0) return [];

  debtors.sort(bySizeThenId);

  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i]!;
    const c = creditors[j]!;
    const amount = Math.min(d.amount, c.amount);
    if (amount > 0) out.push({ from: d.userId, to: c.userId, amount });
    d.amount -= amount;
    c.amount -= amount;
    if (d.amount === 0) i += 1;
    if (c.amount === 0) j += 1;
  }
  return out;
}

/**
 * 한 사람(허브)을 거쳐 정산한다 — **보낼 사람은 전원 허브에게, 허브가 받을 사람에게 보낸다.**
 *
 * 왜 필요한가: 그리디(`minimalTransfers`)는 송금 건수가 최소지만 **누가 누구에게 보내는지를
 * 엔진이 정한다.** 실제로 가장 흔한 방식은 "일단 총무에게 다 보내고 총무가 정리" 이고,
 * 그때 사용자가 원하는 것은 건수가 아니라 **상대를 고르는 것**이다. 서로 계좌를 모르는
 * 사람끼리 보내게 되는 일도 이 방식이 막아준다.
 *
 * 건수는 그리디보다 많을 수 있다(최대 `멤버수 - 1` 이 보장되지 않는다). 그건 손해가 아니라
 * 거래 상대를 한 명으로 모은 대가다 — 화면에서 둘을 나란히 비교해 고르게 한다.
 *
 * 허브 자신의 잔액은 **두 번 세지 않는다.** 허브가 보낼 돈이 있으면 받을 사람들에게 보내는
 * 금액에 이미 포함되고, 받을 돈이 있으면 보낼 사람들이 보내는 금액에 포함된다.
 */
export function transfersVia(net: Map<UserId, Minor>, hub: UserId, unit = 1): Transfer[] {
  if (!Number.isInteger(unit) || unit < 1) {
    throw new SettlementError('반올림 단위가 올바르지 않습니다');
  }
  if (!net.has(hub)) throw new SettlementError('정산을 모아줄 멤버가 이 여행에 없습니다');

  const roundTo = (v: Minor) => Math.round(v / unit) * unit;
  const byId = (a: Transfer, b: Transfer) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0;

  const out: Transfer[] = [];
  for (const [userId, raw] of net) {
    if (userId === hub) continue;
    const amount = roundTo(raw);
    if (amount === 0) continue;
    // 음수 = 보낼 돈 → 허브에게. 양수 = 받을 돈 → 허브가 보낸다.
    out.push(
      amount < 0 ? { from: userId, to: hub, amount: -amount } : { from: hub, to: userId, amount },
    );
  }

  /**
   * 반올림 보정을 **하지 않는다.** 허브의 줄은 따로 만들지 않고 남들의 금액으로만 구성되므로,
   * 단위 반올림으로 생긴 차액은 자연히 허브 쪽에 남는다 — 그리디에서 "가장 큰 채권자가 흡수"
   * 하던 것과 같은 처리이고, 여기서는 그 대상이 허브로 고정된다.
   * (단위가 1원이면 순잔액 합이 0이라 차액 자체가 생기지 않는다)
   */
  return out.sort(byId);
}

/* ────────────────────────────── 대상 선별 ───────────────────────────── */

/**
 * soft delete 된 행을 정산 대상에서 제외한다.
 *
 * 정산 입력을 만드는 모든 경로가 이 함수를 통과해야 한다. 리포지토리에서
 * `WHERE deleted_at IS NULL` 을 한 번 빠뜨리면 삭제한 지출이 정산에 되살아난다.
 */
export function activeOnly<T extends { deletedAt?: Date | string | null }>(rows: T[]): T[] {
  return rows.filter((r) => r.deletedAt == null);
}

/* ────────────────────────────── 종합 요약 ───────────────────────────── */

export interface MemberSummary {
  userId: UserId;
  /** 이 사람이 실제로 결제한 총액 */
  paid: Minor;
  /** 이 사람이 부담해야 하는 총액 */
  owed: Minor;
  /**
   * 이미 보낸 돈 (회비 선입금·개별 송금 등 확정된 송금의 합).
   * `paid` 와 **따로** 둔다 — 지출을 결제한 것과 사람에게 돈을 보낸 것은 다른 사건이고,
   * 섞으면 "왜 이 숫자인지" 를 설명할 수 없다.
   */
  sent: Minor;
  /** 이미 받은 돈 */
  received: Minor;
  /** paid − owed + sent − received = 받을 돈(+) / 보낼 돈(−) */
  net: Minor;
}

export interface SettlementSummary {
  total: Minor;
  /** **사람 수.** 모임통장은 세지 않는다 (`potUserId` 참고) */
  memberCount: number;
  /** 총액 ÷ 사람 수 (표시용 참고값) */
  average: Minor;
  members: MemberSummary[];
  transfers: Transfer[];
  /** 전원 정산 완료 여부 */
  settled: boolean;
  /** 이 송금 목록을 만든 방식 — 화면에 어느 방식인지 적는다 */
  transferMode: 'minimal' | 'via';
  /** `via` 일 때 모아주는 사람 */
  payeeUserId?: UserId;
  /**
   * 모임통장의 장부상 계정 (0019). 등록된 통장이 없으면 없다.
   *
   * `members` 에는 **들어 있다** — 통장도 잔액을 가지므로 그 줄이 있어야
   * `sum(순잔액) == 0` 을 사람이 눈으로 확인할 수 있다. 다만 사람이 아니므로
   * `memberCount`·`average` 에서는 빠지고, 화면은 이 id 로 그 줄을 통장으로 그린다.
   */
  potUserId?: UserId;
}

export function summarize(input: {
  members: UserId[];
  expenses: ExpenseInput[];
  shares: ShareInput[];
  confirmedTransfers?: TransferInput[];
  roundingUnit?: number;
  /**
   * 정산을 한 사람에게 모을 때 그 사람. 지정하면 `transfersVia` 를 쓴다.
   * 멤버가 아니면 `minimalTransfers` 로 조용히 돌아가지 않고 **예외**다 —
   * 지정한 사람이 아닌 다른 경로로 돈이 흐르면 그건 사용자가 고른 것이 아니다.
   */
  payeeUserId?: UserId;
  /**
   * 모임통장의 장부상 계정 (0019). **`members` 에 포함해서 넘긴다** —
   * 통장은 장부의 참여자이고 잔액을 가진다.
   *
   * 이 값이 하는 일은 하나다: **인원수에서 통장을 뺀다.** 안 빼면 6명 모임의
   * 1인 평균이 7로 나뉘어, 화면의 모든 평균이 조용히 틀어진다
   * (`docs/settle-pot-ledger-plan-2026-12-09.md` §7 의 검증 기준).
   */
  potUserId?: UserId;
}): SettlementSummary {
  const paid = new Map<UserId, Minor>();
  const owed = new Map<UserId, Minor>();
  const sent = new Map<UserId, Minor>();
  const received = new Map<UserId, Minor>();
  for (const m of input.members) {
    paid.set(m, 0);
    owed.set(m, 0);
    sent.set(m, 0);
    received.set(m, 0);
  }
  for (const e of input.expenses) {
    for (const p of resolvePayers(e)) {
      paid.set(p.userId, (paid.get(p.userId) ?? 0) + p.paidAmount);
    }
  }
  for (const s of input.shares) {
    owed.set(s.userId, (owed.get(s.userId) ?? 0) + s.shareAmount);
  }
  for (const t of input.confirmedTransfers ?? []) {
    sent.set(t.fromUser, (sent.get(t.fromUser) ?? 0) + t.amount);
    received.set(t.toUser, (received.get(t.toUser) ?? 0) + t.amount);
  }

  const net = netBalances(input);
  const unit = input.roundingUnit ?? 1;
  const transfers = input.payeeUserId
    ? transfersVia(net, input.payeeUserId, unit)
    : minimalTransfers(net, unit);
  const total = input.expenses.reduce((a, e) => a + e.amountBase, 0);
  /**
   * **통장은 인원수에 들어가지 않는다** (0019). 통장은 돈을 보관하는 자리이고
   * 비용을 나눠 가지는 주체가 아니다 — 세면 1인 평균이 한 명분만큼 작아진다.
   */
  const memberCount = input.members.filter((m) => m !== input.potUserId).length;

  const members: MemberSummary[] = [
    ...new Set([...input.members, ...paid.keys(), ...owed.keys(), ...sent.keys(), ...received.keys()]),
  ]
    .sort()
    .map((userId) => ({
      userId,
      paid: paid.get(userId) ?? 0,
      owed: owed.get(userId) ?? 0,
      sent: sent.get(userId) ?? 0,
      received: received.get(userId) ?? 0,
      net: net.get(userId) ?? 0,
    }));

  return {
    total,
    memberCount,
    average: memberCount > 0 ? Math.round(total / memberCount) : 0,
    members,
    transfers,
    settled: transfers.length === 0,
    transferMode: input.payeeUserId ? 'via' : 'minimal',
    ...(input.payeeUserId ? { payeeUserId: input.payeeUserId } : {}),
    ...(input.potUserId ? { potUserId: input.potUserId } : {}),
  };
}
