import { handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';

export const dynamic = 'force-dynamic';

/**
 * 카카오 JavaScript 키.
 *
 * 빌드 시점에 `NEXT_PUBLIC_` 으로 박지 않고 런타임에 내려주는 이유:
 * 이 앱은 로컬에서 빌드해 NAS 로 실행본만 올린다. 키를 바꿀 때 재빌드가 필요하면
 * 운영이 번거로워진다 — VAPID 공개키와 같은 방식으로 통일한다.
 *
 * JS 키는 어차피 브라우저에 노출되는 값이다(카카오도 그렇게 설계했다). 보호 장치는
 * **콘솔에 등록된 도메인에서만 동작**하는 것이고, 그래서 로그인 사용자에게만 준다 —
 * 우리 도메인 밖에서 긁어가도 쓸 수 없지만 굳이 공개할 이유도 없다.
 */
export const GET = handler(async () => {
  await requireUser();
  return json({ jsKey: process.env.KAKAO_JS_KEY ?? null });
});
