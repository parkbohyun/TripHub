import { handler, json } from '@/lib/errors';
import { parseBody, tripPotSchema } from '@/lib/validators';
import { requireMember, requireVerifiedUser } from '@/server/auth';
import { deleteTripPot, getTripPot, saveTripPot } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * 모임통장 조회.
 *
 * **계좌번호를 멤버 전원에게 내려보낸다.** 개인 계좌(`payout.ts`)와 다른 판단인데,
 * 모임통장은 **그 모임의 공동 계좌**라서 멤버가 아는 것이 정상이다 — 회비를 내려면
 * 알아야 하고, 총무가 매번 알려주는 것을 대신하는 게 이 기능이다.
 * (멤버가 아닌 사람은 `requireMember` 가 막는다)
 */
export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  await requireMember(id);
  return json({ pot: await getTripPot(id) });
});

/**
 * 모임통장 등록·수정. **총무만** 한다 (저장소가 다시 본다).
 *
 * `PUT` 인 이유: 여행당 하나이므로 "만들기/고치기" 가 아니라 **그 자리의 값을
 * 정하는 것**이다. 화면은 분기 없이 저장만 하면 된다.
 */
export const PUT = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  await requireVerifiedUser();
  const ctx = await requireMember(id, 'owner');
  const body = await parseBody(req, tripPotSchema);
  return json({ pot: await saveTripPot(ctx, body) });
});

/**
 * 모임통장 삭제.
 *
 * 이미 만든 회비는 영향을 받지 않는다 — 수령 계좌가 그 회비 행에 복사돼 있다(스냅샷).
 *
 * 다만 **거래 기록이 있으면 거부한다** (0019). 통장의 장부상 계정이 잔액을 가지므로,
 * 등록을 지우면 정산 화면에 이름도 뜻도 없는 잔액 한 줄이 남는다. 계좌·주인·이름은
 * `PUT` 으로 전부 고칠 수 있으니 고치는 쪽으로 보낸다 (`deleteTripPot` 주석).
 */
export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  await requireVerifiedUser();
  const ctx = await requireMember(id, 'owner');
  await deleteTripPot(ctx);
  return json({ ok: true, pot: null });
});
