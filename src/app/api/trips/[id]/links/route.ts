import { handler, json } from '@/lib/errors';
import { linkSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createLink, listLinks } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ links: await listLinks(ctx) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, linkSchema);
  return json(await createLink(ctx, body), { status: 201 });
});
