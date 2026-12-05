import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { env } from '@/server/env';
import { shareText, type ShareKind } from '@/server/share-text';

export const dynamic = 'force-dynamic';

/** `?kind=plan|settle|pack|booking|drink|all` — 카톡 붙여넣기용 텍스트 */
export const GET = handler(
  async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const ctx = await requireMember(id);

    const kindParam = new URL(req.url).searchParams.get('kind');
    const ALLOWED = ['plan', 'settle', 'pack', 'booking', 'drink', 'all'] as const;
    const kind: ShareKind = (ALLOWED as readonly string[]).includes(kindParam ?? '')
      ? (kindParam as ShareKind)
      : 'settle';

    const text = await shareText(ctx, kind, env.appOrigin);
    return json({ text });
  },
);
