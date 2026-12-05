import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { tripMembers, users } from '@/db/schema';
import { badRequest } from '@/lib/errors';
import { isValidAccountNo, isValidBankName, normalizeAccountNo, type PayoutAccount } from '@/lib/toss';

/**
 * 송금받을 계좌. 개인 금융정보이므로 **필요한 자리에만** 실어 보낸다.
 *
 * 규칙
 *  - 저장할 때 계좌번호를 숫자만으로 정규화한다 (읽는 쪽에서 다듬지 않는다).
 *  - 은행명·계좌번호는 둘 다 채우거나 둘 다 비운다 (DB CHECK 와 같은 규칙).
 *  - 읽을 때는 `payoutAccountsFor` 로 **같은 여행 멤버 + 호출부가 지정한 id** 만 가져온다.
 *    `getTrip` 에 얹지 않은 이유: 그러면 레이아웃·멤버 화면까지 전원의 계좌를 들고 다닌다.
 *  - 감사 로그(audit)에 계좌번호를 남기지 않는다. audit 은 여행 단위이고 계좌는 계정 값이라
 *    애초에 대상이 아니지만, 실수로 diff 에 섞이지 않게 이 파일 밖으로 값을 넘기지 않는다.
 */

export async function getMyPayout(userId: string): Promise<PayoutAccount | null> {
  const [row] = await db
    .select({ bankName: users.bankName, accountNo: users.accountNo })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row?.bankName || !row.accountNo) return null;
  return { bankName: row.bankName, accountNo: row.accountNo };
}

/** `null` 을 넘기면 등록 해제 (두 컬럼을 함께 비운다) */
export async function saveMyPayout(
  userId: string,
  input: { bankName: string; accountNo: string } | null,
): Promise<PayoutAccount | null> {
  if (input === null) {
    await db.update(users).set({ bankName: null, accountNo: null }).where(eq(users.id, userId));
    return null;
  }

  const bankName = input.bankName.trim();
  const accountNo = normalizeAccountNo(input.accountNo);

  if (!isValidBankName(bankName)) throw badRequest('은행을 선택해 주세요');
  if (!isValidAccountNo(accountNo)) {
    throw badRequest('계좌번호는 숫자 6~20자리여야 합니다');
  }

  await db.update(users).set({ bankName, accountNo }).where(eq(users.id, userId));
  return { bankName, accountNo };
}

/**
 * 특정 멤버들의 계좌. **여행 멤버인지 서버가 다시 확인한다** —
 * 호출부가 넘긴 id 를 그대로 믿으면 남의 여행 사람 계좌를 읽을 수 있다.
 *
 * 계좌가 없는 사람은 Map 에 들어가지 않는다 (화면이 "계좌 미등록"으로 분기한다).
 */
export async function payoutAccountsFor(
  tripId: string,
  userIds: string[],
): Promise<Map<string, PayoutAccount>> {
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return new Map();

  const rows = await db
    .select({
      userId: users.id,
      bankName: users.bankName,
      accountNo: users.accountNo,
    })
    .from(users)
    .innerJoin(tripMembers, eq(tripMembers.userId, users.id))
    .where(and(eq(tripMembers.tripId, tripId), inArray(users.id, wanted)));

  const out = new Map<string, PayoutAccount>();
  for (const r of rows) {
    if (!r.bankName || !r.accountNo) continue;
    out.set(r.userId, { bankName: r.bankName, accountNo: r.accountNo });
  }
  return out;
}
