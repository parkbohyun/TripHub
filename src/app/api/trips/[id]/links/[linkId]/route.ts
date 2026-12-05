import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { deleteLink } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

export const DELETE = handler(
  async (_req: Request, { params }: { params: Promise<{ id: string; linkId: string }> }) => {
    const { id, linkId } = await params;
    const ctx = await requireMember(id, 'editor');
    await deleteLink(ctx, linkId);
    return json({ ok: true });
  },
);
