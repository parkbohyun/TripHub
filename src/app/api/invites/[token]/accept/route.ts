import { acceptInviteSchema, parseBody } from '@/lib/validators';
import { handler, json } from '@/lib/errors';
import { requireVerifiedUser } from '@/server/auth';
import { acceptInvite } from '@/server/repo/invites';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
    const { token } = await params;
    /**
     * **참여도 쓰기다** — 멤버 행이 생기고 그 이름이 남의 정산표에 들어간다.
     * 그래서 이메일 확인을 요구한다. 카카오로 들어온 사람은 이메일이 없어 그냥 지난다
     * (초대로 들어오는 사람 대부분이 그쪽이다).
     */
    const user = await requireVerifiedUser();
    const body = await parseBody(req, acceptInviteSchema);

    const result = await acceptInvite({
      token,
      userId: user.id,
      displayName: body.displayName,
    });

    return json(result);
  },
);
