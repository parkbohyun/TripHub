import { and, eq, inArray, isNull, sql as raw } from 'drizzle-orm';
import webpush from 'web-push';
import { db } from '@/db';
import { apnsDevices, notificationPrefs, pushSubscriptions, tripMembers, users } from '@/db/schema';
import { apnsConfigured, sendApns } from './apns';
import { env } from './env';

/**
 * 웹 푸시 발송.
 *
 * 원칙
 *  1. **알림 실패가 본 작업을 막지 않는다.** 정산 확정은 성공했는데 푸시가 실패해서
 *     500 이 나가면 그게 더 나쁘다. 전부 잡아서 로그만 남긴다.
 *  2. 만료된 구독(404/410)은 **즉시 지운다.** 안 지우면 매번 실패하며 발송이 느려진다.
 *  3. 알림 문구에 금액과 상대 이름을 담는다 — 열지 않고도 무슨 일인지 알아야 의미가 있다.
 *  4. 저빈도 사건만 보낸다 (정산 확정 / 송금 표시 / 입금 확인 / 멤버 참여).
 *     지출 입력마다 보내면 하루에 수십 번 울려서 아무도 안 본다.
 */

let configured = false;

function configure(): boolean {
  if (configured) return true;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || `mailto:noreply@${new URL(env.appOrigin).host}`,
    publicKey,
    privateKey,
  );
  configured = true;
  return true;
}

export function pushPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

export interface PushPayload {
  title: string;
  body: string;
  /** 알림을 눌렀을 때 열 경로 (앱 내부 경로) */
  url: string;
  /**
   * 같은 tag 의 알림은 서로를 대체한다.
   * 정산 알림이 5개 쌓여 있으면 오히려 안 읽는다 — 최신 것만 남긴다.
   */
  tag?: string;
}

export interface PushResult {
  sent: number;
  pruned: number;
  failed: number;
}

/** 여러 사용자에게 보낸다. 자기 자신을 제외하려면 호출부에서 빼고 넘긴다. */
export async function pushToUsers(
  userIds: string[],
  payload: PushPayload,
): Promise<PushResult> {
  const result: PushResult = { sent: 0, pruned: 0, failed: 0 };
  const targets = [...new Set(userIds)];
  if (targets.length === 0) return result;

  // iOS 앱(APNs)과 웹 푸시는 서로 독립이다 — 한쪽 키가 없어도 다른 쪽은 나간다
  const [web, ios] = await Promise.all([pushWeb(targets, payload), pushApns(targets, payload)]);
  return {
    sent: web.sent + ios.sent,
    pruned: web.pruned + ios.pruned,
    failed: web.failed + ios.failed,
  };
}

async function pushWeb(targets: string[], payload: PushPayload): Promise<PushResult> {
  const result: PushResult = { sent: 0, pruned: 0, failed: 0 };
  if (!configure()) {
    console.warn('[push] VAPID 키가 없어 웹 푸시를 건너뜁니다');
    return result;
  }

  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, targets));

  if (subs.length === 0) return result;

  const body = JSON.stringify(payload);

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          body,
          { TTL: 60 * 60 * 24, urgency: 'normal' },
        );
        result.sent += 1;
        await db
          .update(pushSubscriptions)
          .set({ lastSentAt: new Date(), failCount: 0 })
          .where(eq(pushSubscriptions.id, sub.id));
      } catch (err) {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        // 404 Not Found / 410 Gone = 구독이 더 이상 존재하지 않는다
        if (status === 404 || status === 410) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          result.pruned += 1;
          return;
        }
        result.failed += 1;
        await db
          .update(pushSubscriptions)
          .set({ failCount: sub.failCount + 1 })
          .where(eq(pushSubscriptions.id, sub.id));
        console.error('[push] 발송 실패', status ?? '', (err as Error)?.message);
      }
    }),
  );

  // 계속 실패하는 구독은 정리한다 (기기 폐기·브라우저 초기화 등)
  await db
    .delete(pushSubscriptions)
    .where(raw`${pushSubscriptions.failCount} >= 8`);

  return result;
}

/** iOS 앱 기기로 보낸다 (`server/apns.ts`). 규칙은 웹 푸시와 같다 — 만료는 지우고 실패는 센다 */
async function pushApns(targets: string[], payload: PushPayload): Promise<PushResult> {
  const result: PushResult = { sent: 0, pruned: 0, failed: 0 };
  const devices = await db.select().from(apnsDevices).where(inArray(apnsDevices.userId, targets));
  if (devices.length === 0) return result;
  if (!apnsConfigured()) {
    console.warn('[push] APNS 키가 없어 iOS 앱 알림을 건너뜁니다');
    return result;
  }

  /*
    설정 오류는 **기기마다 한 줄씩 찍지 않는다.** 원인이 하나(우리 키)인데 등록된 기기 수만큼
    같은 줄이 쌓이면 로그에서 진짜 신호가 묻힌다. 모아서 끝에 한 번 남긴다.
  */
  let badConfig: { status: number; reason?: string } | null = null;

  await Promise.all(
    devices.map(async (d) => {
      const outcome = await sendApns(d.token, payload, d.environment);
      if (outcome.kind === 'sent') {
        result.sent += 1;
        await db
          .update(apnsDevices)
          .set({ lastSentAt: new Date(), failCount: 0, environment: outcome.environment })
          .where(eq(apnsDevices.id, d.id));
        return;
      }
      if (outcome.kind === 'gone') {
        await db.delete(apnsDevices).where(eq(apnsDevices.id, d.id));
        result.pruned += 1;
        return;
      }
      /*
        **우리 키가 틀린 것은 기기 탓이 아니다 — 실패 횟수를 올리지 않는다.**

        올리면 키를 잘못 넣어 둔 동안 발송이 돌 때마다 모든 기기가 깎이고, 8회에서
        등록이 통째로 지워진다. 그러면 키를 고쳐도 사용자가 앱에서 알림을 다시 켜야 한다 —
        서버 설정 실수의 대가를 사용자가 치르는 꼴이다.
      */
      if (outcome.kind === 'misconfigured') {
        result.failed += 1;
        badConfig = { status: outcome.status, ...(outcome.reason ? { reason: outcome.reason } : {}) };
        return;
      }
      result.failed += 1;
      await db
        .update(apnsDevices)
        .set({ failCount: d.failCount + 1 })
        .where(eq(apnsDevices.id, d.id));
      console.error('[push] APNs 실패', outcome.status, outcome.reason ?? '');
    }),
  );

  if (badConfig !== null) {
    const { status, reason } = badConfig as { status: number; reason?: string };
    console.error(
      `[push] APNs 설정 오류 ${status} ${reason ?? ''} — 기기 ${devices.length}대의 실패 횟수는 ` +
        '올리지 않았다. APNS_KEY_ID·APNS_PRIVATE_KEY 와 키의 Environment 를 확인하라',
    );
  }

  await db.delete(apnsDevices).where(raw`${apnsDevices.failCount} >= 8`);
  return result;
}

/** 알림 발송은 본 작업을 절대 막지 않는다 — 감사 기록과 같은 원칙 */
export function pushFireAndForget(userIds: string[], payload: PushPayload): void {
  void pushToUsers(userIds, payload).catch((err) => {
    console.error('[push] 예외', err);
  });
}

/* ────────────────────────── 카테고리 · 수신 대상 ────────────────────────── */

export type NotifyCategory = 'settle' | 'expense' | 'plan' | 'member' | 'packing' | 'booking';

export const CATEGORY_LABEL: Record<NotifyCategory, string> = {
  settle: '정산',
  expense: '지출',
  plan: '일정',
  member: '멤버',
  packing: '준비물',
  booking: '예약',
};

export interface Prefs {
  settle: boolean;
  expense: boolean;
  plan: boolean;
  member: boolean;
  packing: boolean;
  booking: boolean;
  planLeadMinutes: number;
}

export const DEFAULT_PREFS: Prefs = {
  settle: true,
  expense: true,
  plan: true,
  member: true,
  packing: true,
  booking: true,
  planLeadMinutes: 30,
};

/** 행 하나를 `Prefs` 로. 행이 없으면 전부 켜진 것으로 본다 — 두 조회가 같은 규칙을 쓴다. */
function toPrefs(row: typeof notificationPrefs.$inferSelect | undefined): Prefs {
  if (!row) return DEFAULT_PREFS;
  return {
    settle: row.settle,
    expense: row.expense,
    plan: row.plan,
    member: row.member,
    packing: row.packing,
    booking: row.booking,
    planLeadMinutes: row.planLeadMinutes,
  };
}

/**
 * **여러 사람의 설정을 한 번에** 읽는다 (성능 검토 P4).
 *
 * 전에는 알림 보낼 때마다 `for (const userId of targets) await getPrefs(userId)` 였다.
 * 멤버 6명이면 쿼리 6개가 순차로 나갔고, 그게 지출·정산·회비 등 **거의 모든 쓰기 뒤에**
 * 붙었다. `pushFireAndForget` 이라 응답을 막지는 않았지만 커넥션은 똑같이 썼다 —
 * 풀이 8개인 환경에서 그건 사용자가 다음 화면을 여는 순간의 보이지 않는 경합이다.
 *
 * 없는 사람은 Map 에 안 들어간다. 읽는 쪽에서 `?? DEFAULT_PREFS` 하지 말고
 * `prefsOf(map, id)` 를 쓴다 — 기본값 규칙이 세 군데로 흩어지면 반드시 어긋난다.
 */
export async function getPrefsFor(userIds: string[]): Promise<Map<string, Prefs>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(notificationPrefs)
    .where(inArray(notificationPrefs.userId, userIds));
  return new Map(rows.map((r) => [r.userId, toPrefs(r)]));
}

/** `getPrefsFor` 결과에서 한 명을 꺼낸다. 행이 없으면 기본값(전부 켜짐). */
export function prefsOf(map: Map<string, Prefs>, userId: string): Prefs {
  return map.get(userId) ?? DEFAULT_PREFS;
}

export async function getPrefs(userId: string): Promise<Prefs> {
  const [row] = await db
    .select()
    .from(notificationPrefs)
    .where(eq(notificationPrefs.userId, userId))
    .limit(1);
  // 행이 없으면 전부 켜진 것으로 본다 (`toPrefs` 가 그 규칙을 쥔다)
  return toPrefs(row);
}

export async function savePrefs(userId: string, patch: Partial<Prefs>): Promise<Prefs> {
  const current = await getPrefs(userId);
  const next = { ...current, ...patch };
  await db
    .insert(notificationPrefs)
    .values({ userId, ...next, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: notificationPrefs.userId,
      set: { ...next, updatedAt: new Date() },
    });
  return next;
}

/**
 * 여행 멤버에게 카테고리 알림을 보낸다.
 *
 * 규칙
 *  1. **행동한 사람에게는 보내지 않는다.** 내가 지출을 넣었는데 내 폰이 울리면 그건 버그다.
 *  2. 나간 멤버(`left_at`)는 제외한다.
 *  3. 카테고리를 끈 사용자는 제외한다 (설정 없으면 켜진 것으로 본다).
 *  4. `tag` 는 여행+카테고리로 묶어 최신 것만 남긴다 — 지출 알림 20개가 쌓이면 아무도 안 본다.
 */
export function notifyTrip(input: {
  tripId: string;
  category: NotifyCategory;
  actorId: string | null;
  title: string;
  body: string;
  /** 기본값: 해당 카테고리의 기본 화면 */
  url?: string;
  /** 특정 인원에게만 (예: 담당자 지정) */
  onlyUserIds?: string[];
}): void {
  void (async () => {
    try {
      /**
       * **모임통장은 대상이 아니다** (0019). 통장은 사람이 아니라서 구독이 없고,
       * 그냥 보내도 조용히 사라진다 — 그래서 빼지 않아도 동작은 같다. 그런데
       * 사람 수를 세는 코드가 여기서 통장을 세면 "N명에게 보냄" 로그가 틀어지고,
       * 무엇보다 **통장이 사람으로 취급되는 자리가 하나 남는다.** 명시적으로 뺀다.
       */
      const rows = await db
        .select({ userId: tripMembers.userId })
        .from(tripMembers)
        .innerJoin(users, eq(users.id, tripMembers.userId))
        .where(
          and(
            eq(tripMembers.tripId, input.tripId),
            isNull(tripMembers.leftAt),
            eq(users.kind, 'person'),
          ),
        );

      let targets = rows
        .map((r) => r.userId)
        .filter((id) => id !== input.actorId);

      if (input.onlyUserIds) {
        const allow = new Set(input.onlyUserIds);
        targets = targets.filter((id) => allow.has(id));
      }
      if (targets.length === 0) return;

      // 한 번에 읽는다 — 전에는 사람 수만큼 순차 조회였다 (성능 검토 P4)
      const prefs = await getPrefsFor(targets);
      const allowed = targets.filter((id) => prefsOf(prefs, id)[input.category]);
      if (allowed.length === 0) return;

      await pushToUsers(allowed, {
        title: input.title,
        body: input.body,
        url: input.url ?? defaultUrl(input.tripId, input.category),
        tag: `${input.category}-${input.tripId}`,
      });
    } catch (err) {
      console.error('[push] notifyTrip 실패', input.category, err);
    }
  })();
}

function defaultUrl(tripId: string, category: NotifyCategory): string {
  switch (category) {
    case 'settle':
      return `/t/${tripId}/settle`;
    case 'expense':
      return `/t/${tripId}/expense`;
    case 'plan':
      return `/t/${tripId}/plan`;
    case 'member':
      return `/t/${tripId}/members`;
    case 'packing':
      return `/t/${tripId}/pack`;
    case 'booking':
      return `/t/${tripId}/booking`;
  }
}

/* ────────────────────────── 구독 관리 ────────────────────────── */

export async function saveSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<void> {
  await db
    .insert(pushSubscriptions)
    .values({
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent ?? null,
    })
    // 같은 기기에서 다시 구독하면(브라우저가 키를 갱신할 수 있다) 갱신한다.
    // 계정이 바뀐 경우도 여기서 소유자가 넘어간다.
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId: input.userId,
        p256dh: input.p256dh,
        auth: input.auth,
        userAgent: input.userAgent ?? null,
        failCount: 0,
      },
    });
}

export async function removeSubscription(userId: string, endpoint: string): Promise<void> {
  await db
    .delete(pushSubscriptions)
    .where(raw`${pushSubscriptions.endpoint} = ${endpoint} AND ${pushSubscriptions.userId} = ${userId}`);
}

/** 웹 푸시 구독 + iOS 앱 기기를 함께 센다 — 설정 화면의 "등록된 기기 N대" 와 테스트 발송 조건 */
export async function countSubscriptions(userId: string): Promise<number> {
  const [row] = await db.execute<{ n: string }>(raw`
    SELECT ((SELECT count(*) FROM push_subscriptions WHERE user_id = ${userId})
          + (SELECT count(*) FROM apns_devices WHERE user_id = ${userId}))::text AS n
  `);
  return Number(row?.n ?? 0);
}

/* ────────────────────────── iOS 앱 기기 (0021) ────────────────────────── */

/** 이 기기의 APNs 토큰을 담는 httpOnly 쿠키 — 로그아웃 때 서버가 기기를 알아본다 */
export const APNS_COOKIE = 'th_apns';

/**
 * 기기 토큰 등록. **같은 기기에서 다른 계정으로 로그인하면 소유자가 넘어간다** —
 * 안 넘기면 앞 사람의 정산 알림(금액·이름)이 다음 사람 폰에 뜬다.
 * 환경은 다시 알아낸다 — 같은 토큰이 개발 빌드에서 스토어 빌드로 바뀌는 일은 없지만,
 * 소유자가 바뀌는 순간 지난 기록을 믿을 이유도 없다.
 */
export async function saveApnsDevice(userId: string, token: string): Promise<void> {
  await db
    .insert(apnsDevices)
    .values({ userId, token })
    .onConflictDoUpdate({
      target: apnsDevices.token,
      set: { userId, failCount: 0 },
    });
}

/**
 * 기기 토큰 해제. **로그인 없이도 부른다** — 로그아웃한 기기가 앞 계정의 알림을 계속 받지
 * 않게 하려면, 세션이 이미 없는 상태에서 지울 수 있어야 한다. 토큰은 그 기기만 아는 값이다.
 */
export async function removeApnsDevice(token: string): Promise<void> {
  await db.delete(apnsDevices).where(eq(apnsDevices.token, token));
}
