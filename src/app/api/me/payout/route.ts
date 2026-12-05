import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { getMyPayout, saveMyPayout } from '@/server/repo/payout';

export const dynamic = 'force-dynamic';

/**
 * 내 송금받을 계좌. **계정 단위**라 여행 경로 밖에 둔다 (`/api/trips/…` 아님).
 *
 * 남의 계좌를 여기서 읽을 수는 없다. 정산에 필요한 상대 계좌는 정산 화면이
 * 서버에서 직접 붙여 내려준다 (`payoutAccountsFor`).
 */

const payoutSchema = z
  .object({
    /** 둘 다 null = 등록 해제 */
    bankName: z.string().trim().max(20).nullable(),
    accountNo: z.string().trim().max(40).nullable(),
  })
  .refine((v) => (v.bankName === null) === (v.accountNo === null), {
    message: '은행과 계좌번호를 함께 입력해 주세요',
    path: ['accountNo'],
  });

export const GET = handler(async () => {
  const user = await requireUser();
  return json({ account: await getMyPayout(user.id) });
});

export const PATCH = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, payoutSchema);
  const account =
    body.bankName === null || body.accountNo === null
      ? await saveMyPayout(user.id, null)
      : await saveMyPayout(user.id, { bankName: body.bankName, accountNo: body.accountNo });
  return json({ account });
});
