import { and, eq, isNull } from 'drizzle-orm';
// Next 의 `notFound` 는 우리 `notFound`(HttpError 생성기)와 이름이 겹친다 → 별칭을 쓴다
import { notFound as renderNotFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { db } from '@/db';
import { tripMembers, users } from '@/db/schema';
import { forbidden, HttpError, notFound, unauthorized } from '@/lib/errors';
import { getSessionCookie, needsRenewal, readSession, trySetSessionCookie } from './session';

export interface CurrentUser {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  /** 이메일 로그인을 쓰는 계정만 값이 있다 (카카오 전용이면 null) */
  email: string | null;
  /**
   * 그 주소가 **확인된** 주소인가 (0014).
   *
   * 여기까지 올리는 이유: 미확인 안내 배너를 **필요한 사람에게만** 띄워야 하는데,
   * 그 판단을 화면에서 하면 모든 방문에 상태 조회 요청이 한 번씩 더 붙는다
   * (카카오만 쓰는 사람에게도). 이 쿼리는 어차피 매 요청에 한 번 돌고
   * `cache()` 로 감싸져 있어서 컬럼 두 개는 공짜다.
   */
  emailVerified: boolean;
}

/**
 * 로그인 안 되어 있으면 null. 페이지에서 분기용.
 *
 * `cache()` 로 감싼 이유: layout 과 page 가 각각 호출하면 같은 요청에서 쿼리가 두 번 난다.
 * NAS Postgres 는 `max_connections=20` 이라 요청당 쿼리 수를 줄이는 게 그대로 이득이다.
 * 쿠키 롤링 갱신도 요청당 한 번만 일어난다.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = await getSessionCookie();
  if (!token) return null;

  const session = await readSession(token);
  if (!session) return null;

  const [row] = await db
    .select({
      id: users.id,
      nickname: users.nickname,
      avatarUrl: users.avatarUrl,
      email: users.email,
      emailVerifiedAt: users.emailVerifiedAt,
      tokenVersion: users.tokenVersion,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, session.sub))
    .limit(1);

  if (!row) return null;
  /**
   * 삭제된 계정은 로그인 상태로 보지 않는다.
   * 삭제 시 `token_version` 도 올리므로 아래 검사에서 대개 걸리지만, 이건 **의미로** 막는 것이다 —
   * 나중에 누가 token_version 을 건드리는 코드를 넣어도 탈퇴 계정이 되살아나지 않는다.
   */
  if (row.deletedAt) return null;
  // 전체 로그아웃/키 교체 시 token_version 을 올려 기존 세션을 한 번에 끊는다.
  if (row.tokenVersion !== session.ver) return null;

  if (needsRenewal(session.expSec)) {
    await trySetSessionCookie({ sub: row.id, ver: row.tokenVersion });
  }

  return {
    id: row.id,
    nickname: row.nickname,
    avatarUrl: row.avatarUrl,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
  };
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw unauthorized();
  return user;
}

/**
 * 403 응답의 **문구를 한 곳에 둔다.** 화면이 이 문구로 "확인 화면으로 보내기" 를
 * 판단하므로(`fetch` 응답의 `error`), 라우트마다 다르게 쓰면 어떤 곳에서는 안내가
 * 안 뜬다.
 */
export const EMAIL_VERIFY_REQUIRED = '이메일 확인이 필요합니다';

/**
 * **이메일 확인을 끝낸 계정인가** — 끝내지 않았으면 쓰기 동작을 막는다 (0014/0015).
 *
 * ## 왜 막는 쪽으로 바꿨나
 *
 * `0014` 는 "확인은 로그인 조건이 아니다" 였다(부드러운 게이트). 배너로만 알리고
 * 전부 쓸 수 있게 뒀는데, **사용자가 직접 써 보고 "인증 전에는 여행 만들기 같은
 * 기능을 못 쓰게 해 달라" 고 요청**했다. 운영자의 결정이므로 막는다.
 *
 * ## 다만 **막는 범위를 좁힌다** — 아래 셋은 그대로 둔다
 *
 * 1. **읽기.** 초대받아 들어온 사람이 여행 내용을 볼 수는 있어야 한다. 아무것도
 *    안 보이면 무엇을 확인하라는 건지 알 수 없다.
 * 2. **카카오로만 쓰는 계정.** 이메일이 **없다** — 확인할 주소가 없으므로 영원히
 *    막히게 된다. `user.email` 이 있을 때만 검사한다.
 * 3. **계정 관리 경로.** 확인 메일 재발송·비밀번호·로그아웃·탈퇴는 막지 않는다 —
 *    막으면 잠긴 상태에서 빠져나올 방법이 사라진다.
 */
export function assertEmailVerified(user: CurrentUser): void {
  if (user.email && !user.emailVerified) {
    throw forbidden(EMAIL_VERIFY_REQUIRED);
  }
}

/** 로그인 + 이메일 확인까지 요구한다. 쓰기 경로의 입구에서 쓴다. */
export async function requireVerifiedUser(): Promise<CurrentUser> {
  const user = await requireUser();
  assertEmailVerified(user);
  return user;
}

/* ────────────────────────── 여행 권한 ────────────────────────── */

export type Role = 'owner' | 'editor' | 'viewer';

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

export interface TripContext {
  tripId: string;
  userId: string;
  role: Role;
  displayName: string;
}

/**
 * 여행 접근 권한 확인. **모든 여행 스코프 API 는 이 함수를 먼저 호출한다.**
 *
 * 리포지토리 함수는 첫 인자로 TripContext 를 받도록 통일했다. tripId 없는 조회 함수를
 * 만들지 않는 것이 이 앱의 권한 모델 전부다 (Postgres RLS 미사용 — 계획서 7-2).
 */
export const requireMember = cache(async function requireMember(
  tripId: string,
  min: Role = 'viewer',
): Promise<TripContext> {
  const user = await requireUser();

  /**
   * **쓰기 권한을 요구하는 호출에서만 이메일 확인을 본다.**
   *
   * `min` 이 `viewer` 면 조회다 — 거기서 막으면 초대받은 사람이 여행을 열지도 못한다.
   * `editor`·`owner` 를 요구하는 호출은 전부 변경 작업이고, 이 한 곳을 지나므로
   * 라우트 51개를 각각 손대지 않아도 된다.
   *
   * 예외 둘은 `viewer` 로도 쓰기를 한다 — 정산 "보냈다/받았다" 표시
   * (`api/settlements/[sid]/*`). 그쪽은 라우트에서 직접 `requireVerifiedUser()` 를
   * 부른다. 여기서 메서드를 볼 수 없어서(요청 객체가 없다) 그게 유일한 방법이다.
   */
  if (min !== 'viewer') assertEmailVerified(user);

  const [row] = await db
    .select({ role: tripMembers.role, displayName: tripMembers.displayName })
    .from(tripMembers)
    .where(
      and(
        eq(tripMembers.tripId, tripId),
        eq(tripMembers.userId, user.id),
        isNull(tripMembers.leftAt),
      ),
    )
    .limit(1);

  // 멤버가 아니면 여행의 존재 자체를 알려주지 않는다 (tripId 대입 탐색 방지)
  if (!row) throw notFound('여행을 찾을 수 없습니다');

  if (RANK[row.role] < RANK[min]) {
    throw forbidden(
      min === 'owner' ? '여행 만든 사람만 할 수 있습니다' : '보기 권한만 있습니다',
    );
  }

  return { tripId, userId: user.id, role: row.role, displayName: row.displayName };
});

export function canEditOwn(ctx: TripContext, createdBy: string): boolean {
  return ctx.role === 'owner' || ctx.userId === createdBy;
}

/**
 * **화면(page/layout) 에서 쓰는 권한 확인.** API 라우트는 `requireMember` 를 그대로 쓴다.
 *
 * 왜 따로 필요한가: `requireMember` 는 `HttpError` 를 **던진다**. Route Handler 는
 * `handler()` 가 그걸 잡아 401/404 JSON 으로 바꾸지만, **페이지 렌더에는 그 래퍼가 없다.**
 * 그래서 던진 예외가 그대로 올라가 Next 의 `Application error: a server-side exception…`
 * 화면이 됐다.
 *
 * 실제로 이렇게 터졌다: **정산 링크를 공유받은 사람이 로그인 없이 열면 500.**
 * 공유 링크는 로그인 안 된 사람이 여는 게 정상 경로인데 거기서 깨지고 있었다.
 * (`/settings` 는 처음부터 `getCurrentUser()` + `redirect` 로 처리하고 있었다 — 여행 화면만 빠졌다)
 *
 * 화면에서 올바른 응답은 예외가 아니라 **이동**이다.
 *  - 세션 없음 → 로그인으로 보내고, 로그인 후 **원래 보려던 곳으로 되돌린다**
 *  - 로그인했지만 멤버 아님 → Next 의 404 (여행의 존재 자체를 알려주지 않는다)
 */
export async function requireMemberPage(
  tripId: string,
  options: { next?: string; min?: Role } = {},
): Promise<TripContext> {
  const { next, min } = options;

  // redirect() 는 특수 예외를 던지므로 try 밖에서 부른다 (아래 catch 가 삼키면 안 된다)
  const user = await getCurrentUser();
  if (!user) {
    /**
     * `next` 는 **여행 홈이 될 때가 많다.** 레이아웃과 페이지가 함께 렌더되는데
     * 레이아웃이 먼저 리다이렉트하고, 레이아웃은 자식 경로(`/settle` 등)를 알 수 없기 때문이다.
     * 미들웨어를 쓰면 정확한 경로를 넘길 수 있지만 그러면 Edge 런타임이 켜지고,
     * `instrumentation.ts` 의 `web-push`(node `https`)가 Edge 로 빌드되지 않는다
     * (NAS 는 node 18 고정이라 실험 플래그를 운영에 넣을 이득이 없다).
     * → 홈으로 보내는 것까지 감수한다. 탭바가 바로 있어 한 번 더 누르면 된다.
     */
    const target = next && next.startsWith('/') ? next : `/t/${tripId}`;
    redirect(`/login?next=${encodeURIComponent(target)}`);
  }

  try {
    return await requireMember(tripId, min);
  } catch (err) {
    // 멤버가 아니면(또는 없는 여행이면) 404. 권한 부족(403)도 화면에서는 404 로 덮는다 —
    // "권한이 없다" 는 그 여행이 있다는 뜻이라 tripId 대입 탐색의 단서가 된다.
    if (err instanceof HttpError && (err.status === 404 || err.status === 403)) renderNotFound();
    throw err;
  }
}
