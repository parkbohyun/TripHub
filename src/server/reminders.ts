import { and, eq, inArray, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { itineraryItems, tripMembers, users } from '@/db/schema';
import { getPrefsFor, prefsOf, pushToUsers } from './push';

/**
 * 일정 도래 알림.
 *
 * **왜 앱 안에서 도는가**: 외부 크론(DSM 작업 스케줄러)을 하나 더 붙이면 등록·권한·시간대까지
 * 사람이 관리해야 한다. 웹 프로세스는 어차피 한 개만 돌고 부팅 시 자동 기동되므로,
 * 그 안에서 1분마다 훑는 편이 운영 부담이 훨씬 적다.
 *
 * 중복 발송 방지: 보낸 항목에 `reminded_at` 을 찍는다. 시각을 수정하면 앱이 이 값을
 * NULL 로 되돌려 다시 알린다(itinerary.updateItem).
 *
 * 시각이 없는 일정(`start_time IS NULL`)은 보내지 않는다 — 언제 알려야 할지 알 수 없고,
 * 아침에 몰아서 보내면 "날짜 미정" 보관함 항목까지 울린다.
 *
 * 리드 타임은 사람마다 다르므로(0·10·30·60·120분) **사용자별 설정을 각각 본다.**
 * 그래서 스캔 범위는 가장 긴 리드 타임(120분)까지 넉넉히 잡고, 발송 시점에 사람별로 판단한다.
 */

const TICK_MS = 60_000;
const MAX_LEAD_MINUTES = 120;

let timer: ReturnType<typeof setInterval> | null = null;

export function startReminderLoop(): void {
  if (timer) return; // 개발 중 HMR 로 두 번 등록되는 것을 막는다
  timer = setInterval(() => {
    void runOnce().catch((err) => console.error('[reminder] 스캔 실패', err));
  }, TICK_MS);
  // 프로세스 종료를 막지 않는다
  timer.unref?.();
  console.log('[reminder] 일정 도래 알림 루프 시작 (60초 간격)');
}

/** `db.execute<T>` 는 T 가 인덱스 시그니처를 갖도록 요구한다 */
type DueRow = {
  id: string;
  trip_id: string;
  title: string;
  place_name: string | null;
  start_at: string;
  minutes_until: string;
} & Record<string, unknown>;

export async function runOnce(): Promise<{ scanned: number; notified: number }> {
  // 일정의 날짜·시각은 한국 기준으로 입력된다 → 서울 타임존으로 절대시각을 만든다.
  // (컨테이너 TZ 에 의존하지 않도록 SQL 에서 명시한다)
  const rows = await db.execute<DueRow>(raw`
    SELECT id, trip_id, title, place_name,
           ((day_date + start_time) AT TIME ZONE 'Asia/Seoul')::text AS start_at,
           round(
             EXTRACT(EPOCH FROM ((day_date + start_time) AT TIME ZONE 'Asia/Seoul') - now()) / 60
           )::text AS minutes_until
      FROM itinerary_items
     WHERE deleted_at IS NULL
       AND reminded_at IS NULL
       AND day_date IS NOT NULL
       AND start_time IS NOT NULL
       AND ((day_date + start_time) AT TIME ZONE 'Asia/Seoul')
             BETWEEN now() AND now() + ${`${MAX_LEAD_MINUTES} minutes`}::interval
     ORDER BY day_date, start_time
     LIMIT 50
  `);

  if (rows.length === 0) return { scanned: 0, notified: 0 };

  /**
   * **멤버와 설정을 루프 밖에서 각각 한 번씩 읽는다** (성능 검토 P4).
   *
   * 전에는 일정마다 `trip_members` 를 조회하고 **그 안에서 다시** 사람마다
   * `getPrefs` 를 불렀다. 한 날에 일정이 3개 몰린 여행이면 같은 멤버 목록을 3번,
   * 같은 사람의 설정을 3번 읽었다. 최악의 틱에서 쿼리가 `50 + Σ(멤버 수) × 2` 개였고
   * 전부 순차였다 — 60초 안에 안 끝나면 다음 틱이 겹쳐 들어온다(`setInterval`).
   *
   * 이제 스캔 1 + 멤버 1 + 설정 1 = **3개**다.
   */
  const tripIds = [...new Set(rows.map((r) => r.trip_id))];

  /*
   * 모임통장은 사람이 아니다 — 알림 대상에서 뺀다 (0019).
   * `raw` 대신 쿼리 빌더를 쓴다: `inArray` 는 이 저장소에서 이미 쓰는 방식이고
   * (`repo/dues.ts:416`), 배열 바인딩을 손으로 적지 않아도 된다.
   */
  const memberRows = await db
    .select({ tripId: tripMembers.tripId, userId: tripMembers.userId })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(
      and(
        inArray(tripMembers.tripId, tripIds),
        isNull(tripMembers.leftAt),
        eq(users.kind, 'person'),
      ),
    );

  const membersOf = new Map<string, string[]>();
  for (const m of memberRows) {
    const list = membersOf.get(m.tripId) ?? [];
    list.push(m.userId);
    membersOf.set(m.tripId, list);
  }

  const prefs = await getPrefsFor([...new Set(memberRows.map((m) => m.userId))]);

  let notified = 0;

  for (const row of rows) {
    const minutes = Number(row.minutes_until);

    // 이 여행 멤버 중 "지금이 자기 리드 타임"인 사람만 고른다 — 여기서는 쿼리가 없다
    const targets = (membersOf.get(row.trip_id) ?? []).filter((userId) => {
      const p = prefsOf(prefs, userId);
      return p.plan && minutes <= p.planLeadMinutes;
    });

    if (targets.length === 0) continue;

    const when =
      minutes <= 0 ? '지금' : minutes < 60 ? `${minutes}분 후` : `${Math.round(minutes / 60)}시간 후`;

    const result = await pushToUsers(targets, {
      title: `${when} 일정이 시작돼요`,
      body: [row.title, row.place_name].filter(Boolean).join(' · '),
      url: `/t/${row.trip_id}/plan`,
      tag: `plan-due-${row.id}`,
    });

    // 한 명이라도 대상이 있었으면 발송 시도한 것으로 보고 표시한다.
    // (구독이 없어 0건이어도 다시 시도하면 매 분 같은 스캔을 반복한다)
    await db
      .update(itineraryItems)
      .set({ remindedAt: new Date() })
      .where(eq(itineraryItems.id, row.id));

    notified += result.sent;
  }

  return { scanned: rows.length, notified };
}
