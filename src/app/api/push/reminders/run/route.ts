import { handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { runOnce } from '@/server/reminders';

export const dynamic = 'force-dynamic';

/**
 * 일정 도래 스캔을 지금 한 번 돌린다.
 *
 * 평소에는 서버 안의 60초 루프가 알아서 돈다. 이 엔드포인트는 두 가지 용도다.
 *  1. 검증 — 루프를 기다리지 않고 동작을 확인한다 (스모크 테스트)
 *  2. 진단 — "알림이 안 와요" 일 때 스캔 결과를 즉시 확인한다
 *
 * 여러 번 눌러도 안전하다: 이미 보낸 일정은 `reminded_at` 때문에 다시 보내지 않는다.
 * 로그인만 요구한다 — 남의 데이터를 읽거나 바꾸지 않고, 예정된 알림을 조금 앞당길 뿐이다.
 */
export const POST = handler(async () => {
  await requireUser();
  return json(await runOnce());
});
