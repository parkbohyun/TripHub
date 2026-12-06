import { duesPaymentSchema, parseBody } from '@/lib/validators';
import { handler, json } from '@/lib/errors';
import { requireMember, requireVerifiedUser } from '@/server/auth';
import { setPaymentStatus } from '@/server/repo/dues';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; did: string; uid: string }> };

/**
 * 납부 상태 변경.
 *
 * ## 라우트를 `viewer` 로 열어 두고 저장소가 좁힌다
 *
 * `editor` 를 요구하면 **보기 권한만 있는 납부 대상자가 자기 납부를 표시할 수 없다.**
 * 그 사람에게도 "보냈어요" 는 필요하다. 그래서 정산의 "보냈어요/받았어요"
 * (`api/settlements/[sid]/*`)와 같은 모양으로 둔다 — 라우트는 멤버인지만 보고,
 * **누가 무엇을 바꿀 수 있는지는 `canTransition` 이 정한다.**
 *
 * 그래서 이메일 확인 검사를 **여기서 직접** 부른다. `requireMember(id, 'viewer')` 는
 * 조회로 보고 검사를 건너뛰므로(`server/auth.ts` 주석), 이 쓰기가 그 틈으로 지나간다.
 */
export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, did, uid } = await params;
  await requireVerifiedUser();
  const ctx = await requireMember(id);
  const body = await parseBody(req, duesPaymentSchema);

  return json(
    await setPaymentStatus(
      ctx,
      did,
      uid,
      body.status,
      body.note === undefined ? undefined : body.note,
    ),
  );
});
