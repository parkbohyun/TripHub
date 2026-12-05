import { handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { deletionPreview } from '@/server/repo/account';

export const dynamic = 'force-dynamic';

/**
 * 삭제하면 **무엇이 사라지고 무엇이 남는지** 미리 보여준다.
 *
 * "정말 삭제할까요?" 만 묻고 지우면 사용자는 무엇을 잃는지 모른 채 확인을 누른다.
 * 이 앱에서는 특히 두 가지를 미리 알아야 한다.
 *  - 나 혼자인 여행은 **통째로** 사라진다.
 *  - 남의 정산표에는 **여행 내 표시명이 남는다** (지우면 그 사람 계산 근거가 깨진다).
 */
export const GET = handler(async () => {
  const user = await requireUser();
  return json(await deletionPreview(user.id));
});
