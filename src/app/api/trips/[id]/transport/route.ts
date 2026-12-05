import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { getTrip, updateTrip } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

/**
 * 여행의 기본 이동수단.
 *
 * `PATCH /api/trips/:id` (총무 전용) 와 따로 두는 이유: 이동수단은 **기획 보조값**이다.
 * 기준 통화나 정산 반올림 단위처럼 저장된 금액의 의미를 바꾸는 값이 아니라,
 * 지도에서 구간 시간을 어떻게 계산할지를 정하는 것뿐이다.
 * 일정을 짜는 사람이 편집자인데 이동수단을 총무만 바꿀 수 있으면 매번 총무를 불러야 한다.
 * → **편집 권한부터** 허용한다 (viewer 는 제외).
 */
const schema = z.object({
  transportMode: z.enum(['walk', 'bike', 'transit', 'car'], {
    message: '이동수단은 도보·자전거·대중교통·자동차 중 하나여야 합니다',
  }),
});

export const PATCH = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const { transportMode } = await parseBody(req, schema);
  await updateTrip(ctx, { transportMode });
  return json(await getTrip(ctx));
});
