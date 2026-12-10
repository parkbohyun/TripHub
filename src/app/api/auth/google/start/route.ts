import { startOAuth } from '@/server/oauth-login';

export const dynamic = 'force-dynamic';

/** 본체는 `server/oauth-login.ts` — 네이버와 **같은 구현**을 쓴다 (규칙이 갈라지지 않게) */
export const GET = (req: Request) => startOAuth('google', req);
