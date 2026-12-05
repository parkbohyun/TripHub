import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { countSubscriptions, pushPublicKey, removeSubscription, saveSubscription } from '@/server/push';

export const dynamic = 'force-dynamic';

const subscribeSchema = z.object({
  /** 푸시 서비스가 발급한 URL. https 만 허용한다. */
  endpoint: z.string().url().max(1000).refine((v) => v.startsWith('https://'), {
    message: 'endpoint 가 올바르지 않습니다',
  }),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(200),
  }),
});

const unsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });

/** 현재 로그인 사용자의 이 기기 구독을 등록 */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, subscribeSchema);

  await saveSubscription({
    userId: user.id,
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    userAgent: req.headers.get('user-agent')?.slice(0, 200) ?? null,
  });

  return json({ ok: true, devices: await countSubscriptions(user.id) });
});

/** 이 기기 구독 해제 */
export const DELETE = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, unsubscribeSchema);
  await removeSubscription(user.id, body.endpoint);
  return json({ ok: true, devices: await countSubscriptions(user.id) });
});

/** 이 기기의 구독 상태 + 공개키 (클라이언트가 구독을 만들 때 필요) */
export const GET = handler(async () => {
  const user = await requireUser();
  return json({
    publicKey: pushPublicKey(),
    devices: await countSubscriptions(user.id),
  });
});
