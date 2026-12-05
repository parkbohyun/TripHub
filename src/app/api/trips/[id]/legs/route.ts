import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { legsFor } from '@/server/directions';

export const dynamic = 'force-dynamic';

/**
 * 연속 구간의 거리·예상 시간.
 *
 * **왜 서버인가**: 카카오모빌리티는 REST 키를 쓴다 — 브라우저에 내려보내지 않는다.
 * 장소 검색과 같은 이유로 호출 대상도 고정한다(SSRF 를 만들지 않는다).
 *
 * **왜 좌표를 클라이언트가 보내는가**: 지도에서 **지금 보고 있는 날짜의 순서** 그대로 계산해야
 * 화면의 번호(1→2→3)와 구간이 일치한다. 서버가 다시 정렬하면 두 곳에서 순서를 관리하게 되고
 * 그 둘이 어긋나면 "2번 다음이 3번인데 시간은 다른 구간 것" 이 된다.
 * 좌표는 어차피 이 여행 멤버에게 이미 내려간 값이고, 멤버 검사는 그대로 한다.
 *
 * POST 인 이유: 좌표 배열이라 쿼리스트링에 담기 어렵고, 캐시되면 안 된다.
 */
const schema = z.object({
  mode: z.enum(['walk', 'bike', 'transit', 'car']),
  points: z
    .array(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      }),
    )
    // 상한을 둔다 — 한 요청으로 외부 API 를 수십 번 때리게 하지 않는다
    .max(30, '한 번에 계산할 수 있는 지점은 30곳까지입니다'),
});

export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  await requireMember(id);
  const { mode, points } = await parseBody(req, schema);
  return json({ legs: await legsFor(points, mode) });
});
