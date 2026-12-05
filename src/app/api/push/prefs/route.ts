import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { getPrefs, savePrefs } from '@/server/push';

export const dynamic = 'force-dynamic';

const prefsSchema = z.object({
  settle: z.boolean().optional(),
  expense: z.boolean().optional(),
  plan: z.boolean().optional(),
  member: z.boolean().optional(),
  packing: z.boolean().optional(),
  booking: z.boolean().optional(),
  /** 일정 시작 몇 분 전에 알릴지 — DB CHECK 와 같은 집합만 허용 */
  planLeadMinutes: z
    .union([z.literal(0), z.literal(10), z.literal(30), z.literal(60), z.literal(120)])
    .optional(),
});

export const GET = handler(async () => {
  const user = await requireUser();
  return json(await getPrefs(user.id));
});

export const PATCH = handler(async (req: Request) => {
  const user = await requireUser();
  const patch = await parseBody(req, prefsSchema);
  return json(await savePrefs(user.id, patch));
});
