import { badRequest, handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { countSubscriptions, pushToUsers } from '@/server/push';

export const dynamic = 'force-dynamic';

/**
 * 나에게 테스트 알림 보내기.
 *
 * 웹 푸시는 "권한 허용 → 구독 → 서비스 워커 수신" 중 어디서든 조용히 실패할 수 있다.
 * 사용자가 직접 눌러 확인할 수 있는 경로가 없으면 문제를 진단할 방법이 없다.
 */
export const POST = handler(async () => {
  const user = await requireUser();

  if ((await countSubscriptions(user.id)) === 0) {
    throw badRequest('이 계정에 등록된 기기가 없습니다. 먼저 알림을 켜 주세요.');
  }

  const result = await pushToUsers([user.id], {
    title: 'TripHub 알림 테스트',
    body: '이 알림이 보이면 설정이 정상입니다.',
    url: '/',
    tag: 'test',
  });

  return json(result);
});
