import { handler, json, tooMany } from '@/lib/errors';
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
 *
 * ## 쿨다운을 왜 두는가 (보안 검토 R12)
 *
 * 발송 **중복**은 `reminded_at` 이 막지만, **스캔 비용**은 막지 않는다. 호출 한 번이
 * `itinerary_items` 전체 스캔 + 대상자별 `notification_prefs` 조회를 돌린다. 로그인한
 * 사람이면 누구나 부를 수 있으므로, 반복 호출하면 **NAS Postgres 의 커넥션 20개를
 * 소진**시킬 수 있다. 알림이 틀려지는 문제는 아니지만 다른 사용자의 화면이 느려진다.
 *
 * 전역 한 칸으로 세는 이유: 이 스캔은 **전체를 한 번 훑는 작업**이라 누가 불렀든 결과가
 * 같다. 사용자별로 세면 N 명이 동시에 N 배를 돌릴 수 있어 막는 의미가 없다.
 * 쿨다운 안에 다시 부르면 **429 + 남은 시간**을 준다 — 이미 돌아간 결과를 거짓으로
 * 돌려주면 "돌렸는데 아무 일도 없다" 는 진단이 되므로, 아직 못 돌았다고 분명히 말한다.
 *
 * 10초인 이유: 정규 루프가 60초 간격이다. 진단할 때 "지금 한 번"을 여러 번 눌러도
 * 답답하지 않고, 자동 반복으로는 부하를 못 만드는 간격이다.
 */
const COOLDOWN_MS = 10_000;

/**
 * 프로세스 메모리에 둔다 — `login-guard.ts` 와 같은 전제다. 이 앱은 NAS 에서 **단일 노드
 * 프로세스**로 돈다(`deploy/nas/run.sh` 가 `nohup node server.js` 하나만 띄운다).
 * 다중 인스턴스가 되면 인스턴스 수만큼 느슨해지므로 그때 DB 로 옮겨야 한다.
 */
let lastRunMs = 0;

export const POST = handler(async () => {
  const user = await requireUser();

  const now = Date.now();
  const remain = lastRunMs + COOLDOWN_MS - now;
  if (remain > 0) {
    throw tooMany(`방금 실행했습니다. ${Math.ceil(remain / 1000)}초 후 다시 시도해 주세요`, {
      retryAfterMs: remain,
    });
  }
  // 스캔을 시작하기 **전에** 찍는다. 끝나고 찍으면 동시 요청 둘이 같이 들어간다.
  lastRunMs = now;

  const result = await runOnce();
  // 누가 수동으로 돌렸는지 남긴다 — 발송량이 튀었을 때 원인을 찾는 단서다.
  // IP 는 남기지 않는다: 진단에 필요한 것은 "누가" 이고, 로그는 백업으로도 복사된다.
  console.log(`[reminder] 수동 실행 user=${user.id}`, result);
  return json(result);
});
