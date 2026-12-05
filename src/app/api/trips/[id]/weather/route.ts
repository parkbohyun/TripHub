import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { tripWeather } from '@/server/weather';

export const dynamic = 'force-dynamic';

/**
 * 여행지 날씨. 실패해도 200 으로 `reason` 을 돌려준다 —
 * 날씨는 부가 정보이므로 화면 전체를 오류로 만들 이유가 없다.
 */
export const GET = handler(
  async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const ctx = await requireMember(id);
    return json(await tripWeather(ctx));
  },
);
