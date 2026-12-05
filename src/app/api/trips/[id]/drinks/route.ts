import { handler, json } from '@/lib/errors';
import { drinkSessionSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createSession, drinkStats, listSessions } from '@/server/repo/drinks';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  const [sessions, stats] = await Promise.all([listSessions(ctx), drinkStats(ctx)]);
  return json({ sessions, stats });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, drinkSessionSchema);
  return json(await createSession(ctx, body), { status: 201 });
});
