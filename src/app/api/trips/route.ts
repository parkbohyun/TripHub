import { todayInSeoul } from '@/lib/dates';
import { handler, json } from '@/lib/errors';
import { createTripSchema, parseBody } from '@/lib/validators';
import { requireMember, requireUser, requireVerifiedUser } from '@/server/auth';
import { createSession } from '@/server/repo/drinks';
import { createTrip, listMyTrips } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const user = await requireUser();
  return json({ trips: await listMyTrips(user.id) });
});

export const POST = handler(async (req: Request) => {
  /**
   * **이메일 확인 전에는 여행을 만들 수 없다** (운영자 결정 — `assertEmailVerified`).
   * 카카오로만 쓰는 계정은 이메일이 없어서 이 검사를 그냥 지난다.
   */
  const user = await requireVerifiedUser();
  const body = await parseBody(req, createTripSchema);
  const kind = body.kind ?? 'trip';

  const { id } = await createTrip({
    userId: user.id,
    displayName: body.displayName ?? user.nickname,
    kind,
    name: body.name,
    destination: body.destination ?? null,
    startDate: body.startDate ?? null,
    endDate: body.endDate ?? null,
    coverEmoji: body.coverEmoji,
    baseCurrency: body.baseCurrency,
    roundingUnit: body.roundingUnit,
    /**
     * 모임에는 계획 탭이 애초에 없다(차수·지출·정산뿐). 그래서 모임에 이 값을 저장하면
     * 아무 효과도 없는 설정이 DB 에 남고, 나중에 모임 화면을 고칠 때 혼란만 준다.
     */
    ...(kind === 'drink' ? {} : { enabledTabs: body.enabledTabs }),
  });

  /**
   * 모임는 **1차를 바로 적을 수 있는 상태**로 열어준다.
   *
   * 만들자마자 "회식을 먼저 만드세요"가 뜨면 같은 것을 두 번 만드는 셈이다
   * (여행 안의 회식은 "2일차 회식"처럼 여러 개가 생기지만, 독립 모임는 그 자체가 하나다).
   * 실패해도 생성 자체는 성공으로 둔다 — 차수는 화면에서 직접 추가할 수 있다.
   */
  if (kind === 'drink') {
    try {
      const ctx = await requireMember(id, 'editor');
      await createSession(ctx, {
        label: body.name,
        sessionDate: body.startDate ?? todayInSeoul(),
      });
    } catch {
      // 무시 — 모임 화면에서 [+ 회식 만들기] 로 추가할 수 있다
    }
  }

  return json({ id }, { status: 201 });
});
