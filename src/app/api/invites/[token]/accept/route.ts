import { acceptInviteSchema, parseBody } from '@/lib/validators';
import { handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { acceptInvite } from '@/server/repo/invites';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
    const { token } = await params;
    const user = await requireUser();
    const body = await parseBody(req, acceptInviteSchema);

    const result = await acceptInvite({
      token,
      userId: user.id,
      displayName: body.displayName,
    });

    return json(result);
  },
);
