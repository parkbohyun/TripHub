import { completeOAuthInApp } from '@/server/oauth-login';

export const dynamic = 'force-dynamic';

/** iOS 앱 웹뷰가 연다 — 일회용 코드를 세션 쿠키로 바꾼다 (`server/app-handoff.ts`) */
export const GET = (req: Request) => completeOAuthInApp('google', req);
