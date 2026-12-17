import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * 금액 컬럼은 전부 **최소 화폐 단위 정수**(bigint)다. numeric(14,2)를 쓰지 않는다.
 * 이유: 정산 엔진(src/lib/settlement.ts)이 정수만 다루는데 DB가 소수를 허용하면
 * 경계에서 반드시 어긋난다. KRW=원, JPY=엔, USD=센트.
 */
const money = (name: string) => bigint(name, { mode: 'number' });

/* ────────────────────────────── enum ───────────────────────────── */

export const memberRole = pgEnum('member_role', ['owner', 'editor', 'viewer']);
export const itemKind = pgEnum('item_kind', ['move', 'stay', 'eat', 'see', 'play', 'etc']);
export const expenseCategory = pgEnum('expense_category', [
  'food',
  'drink',
  'stay',
  'move',
  'ticket',
  'shop',
  'etc',
]);
export const splitMethod = pgEnum('split_method', ['equal', 'weight', 'exact', 'percent']);
export const settleStatus = pgEnum('settle_status', ['pending', 'sent', 'confirmed', 'canceled']);
export const bookingKind = pgEnum('booking_kind', [
  'stay',
  'flight',
  'train',
  'bus',
  'car',
  'ticket',
  'etc',
]);

/* ────────────────────────────── 사용자 / 여행 ───────────────────────────── */

export const users = pgTable('users', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  /**
   * `person` 사람 · `pot` 모임통장의 장부상 계정 (0019).
   *
   * **`pot` 은 사람이 아니다.** 로그인 수단이 전부 NULL 이고 DB CHECK 가 그걸
   * 강제하므로 영원히 로그인할 수 없다. 멤버 수·1인 평균·초대·권한·알림·분담자·
   * 회비 대상자에서 전부 빠진다 (앱은 `getTrip` 한 곳에서 걸러내고, DB 는 분담·회비
   * 대상에 통장이 들어오면 트리거로 거부한다).
   *
   * 왜 별도 테이블이 아닌가: **19개 컬럼이 `users.id` 를 참조한다.** 통장을 다른
   * 테이블에 두면 지출의 결제자·보낸 돈의 수령자가 "사람 또는 통장" 이 되고, 그게
   * `0016`·`0018` 이 두 번 피한 수정이다 — 금액 불변식이 그 위에 서 있다.
   */
  kind: text('kind').notNull().default('person'),
  /**
   * **탈퇴하면 NULL 이 된다.** 로그인은 `WHERE kakao_id = $1` 로 찾으므로 NULL 은 영원히
   * 매칭되지 않고, UNIQUE 는 NULL 을 여러 개 허용한다. 같은 카카오로 다시 로그인하면
   * 새 계정이 만들어진다 — 지운 계정이 되살아나지 않는다 (마이그레이션 `0010` 주석 참고).
   */
  kakaoId: bigint('kakao_id', { mode: 'number' }).unique(),
  nickname: text('nickname').notNull(),
  avatarUrl: text('avatar_url'),

  /* ── 이메일·비밀번호 로그인 (0013) ── 카카오 외 두 번째 경로 ── */
  /**
   * **항상 소문자로 저장한다** (DB CHECK 가 강제). 대소문자만 다른 두 계정이 생기면
   * 사용자는 `A@x.com` 으로 가입하고 `a@x.com` 으로 로그인을 시도한다.
   *
   * **검증 여부는 `email_verified_at` 가 말한다** (0014). 이 컬럼만 있을 때는
   * "이메일처럼 보이는 아이디" 였고, 지금은 확인 메일을 보낸다 — 다만 확인은
   * 로그인 조건이 아니라서 **미확인 주소도 여기 들어온다.** 주소를 신뢰해야 하는
   * 코드는 반드시 `email_verified_at` 를 함께 봐야 한다.
   *
   * 비밀번호 재설정은 **확인된 주소에만** 보낸다 (0015). 그래서 미확인 주소를
   * 가진 계정의 복구 경로는 카카오 연결뿐이고, 가입 화면이 그 조건을 먼저 알린다.
   *
   * 탈퇴 시 **비운다** — 안 비우면 비밀번호 경로로 탈퇴 계정에 계속 들어올 수 있다.
   */
  email: text('email'),
  /**
   * 이 주소가 본인 것임을 **확인한 시각** (0014). NULL = 아직 확인 안 됨.
   *
   * 확인은 **로그인 조건이 아니다** — 메일이 스팸함에 들어간 사람이 자기 계정에서
   * 잠기면 안 된다. 다만 **쓰기는 막는다**: 여행 만들기·일정·지출 입력·정산 표시는
   * 확인 후에만 된다 (`server/auth.ts` 의 `assertEmailVerified` — 운영자 결정).
   * 읽기와 계정 관리(재발송·비밀번호·탈퇴)는 막지 않는다 — 막으면 잠긴 상태에서
   * 빠져나올 방법이 사라진다.
   *
   * **비밀번호 재설정의 전제 조건**이기도 하다 (0015) — 확인되지 않은 주소로
   * 재설정 링크를 보내면 그 주소를 쥔 사람에게 계정을 넘기는 셈이 된다.
   *
   * 탈퇴 시 `email` 과 함께 **비운다** — 주소가 없는데 확인됨은 있을 수 없는 상태이고
   * DB CHECK(`users_verified_needs_email_chk`)가 그걸 막는다.
   */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /** `scrypt:<N>:<r>:<p>:<salt>:<key>` — 형식 근거는 `lib/password-hash.ts` 주석 */
  passwordHash: text('password_hash'),
  /** 마지막 변경 시각. 변경 시 `token_version` 을 올려 다른 기기를 끊은 근거가 된다. */
  passwordUpdatedAt: timestamp('password_updated_at', { withTimezone: true }),
  /** 약관·개인정보처리방침 동의 시각 (이메일 가입 경로에서만 채운다) */
  termsAgreedAt: timestamp('terms_agreed_at', { withTimezone: true }),
  /* ── Sign in with Apple (0020) ── iOS 앱 전용 ── */
  /** 애플이 이 앱에 주는 고정 사용자 ID. **탈퇴하면 NULL** (`kakao_id` 와 같은 규칙) */
  appleSub: text('apple_sub').unique(),
  /**
   * 탈퇴 시 애플에 연결 해제(revoke)를 요청할 때 쓴다 (지침 5.1.1(v)).
   * 키(`.p8`)가 설정되지 않았으면 NULL 로 남는다 — 그때는 revoke 를 못 한다.
   */
  appleRefreshToken: text('apple_refresh_token'),

  /* ── 네이버 · 구글 로그인 (0024) ── */
  /**
   * 네이버가 애플리케이션마다 주는 고정 식별자(`response.id`)와 구글 ID 토큰의 `sub`.
   * **둘 다 `text` 다** — `kakao_id` 만 bigint 인 것은 카카오 회원번호가 정수라서고,
   * 구글 `sub` 는 21자리 숫자 문자열이라 숫자로 다루면 정밀도를 잃는다.
   *
   * **탈퇴하면 NULL** (`kakao_id`·`apple_sub` 와 같은 규칙 — 다시 들어오면 새 계정이다).
   */
  naverSub: text('naver_sub').unique(),
  googleSub: text('google_sub').unique(),
  /** 세션 일괄 무효화용. 로그아웃-전체 / 키 유출 시 증가시킨다. */
  tokenVersion: integer('token_version').notNull().default(1),

  /* ── 송금받을 계좌 ── 정산 화면의 [토스로 보내기] · 계좌 복사에 쓴다 ── */
  /** 토스 딥링크의 `bank` 값으로 그대로 들어간다 (예: 카카오뱅크) */
  bankName: text('bank_name'),
  /** **숫자만** 저장한다. 하이픈은 저장 시점에 제거하고 DB CHECK 가 한 번 더 막는다. */
  accountNo: text('account_no'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  /**
   * 탈퇴 시각. 행 자체는 남는다 — 19개 컬럼이 `users.id` 를 참조하고, 그중 지출·분담·정산은
   * **다른 사람의 정산 근거**다. 내 계정을 지웠다고 남의 정산표가 깨져서는 안 된다.
   */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const trips = pgTable('trips', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  /**
   * `trip` = 여행, `drink` = 모임.
   *
   * 모임도 멤버·지출·정산이 전부 필요해서 **같은 테이블을 쓴다** — 테이블을 나누면
   * 정산 엔진이 두 벌이 되고 그 둘이 어긋나는 게 이 프로젝트에서 가장 위험하다.
   * 다른 것은 화면뿐이다(생성 폼·탭 구성).
   */
  kind: text('kind').notNull().default('trip'),
  name: text('name').notNull(),
  destination: text('destination'),
  startDate: date('start_date'),
  endDate: date('end_date'),
  coverEmoji: text('cover_emoji').notNull().default('🧳'), // allow-emoji: 사용자가 고르는 표지의 기본값
  baseCurrency: char('base_currency', { length: 3 }).notNull().default('KRW'),
  /** 정산 반올림 단위 (1 / 100 / 1000) — 최소 화폐 단위 기준 */
  roundingUnit: integer('rounding_unit').notNull().default(1),
  /**
   * 이 여행의 기본 이동수단 (`walk` | `bike` | `transit` | `car`).
   * 지도 탭의 구간 예상 시간을 이걸로 계산한다. 일정마다 두지 않는 이유는 `0009` 주석 참고.
   */
  transportMode: text('transport_mode').notNull().default('transit'),
  /**
   * 이 여행에서 **켜둔 계획 탭**들 (`plan` | `map` | `pack` | `booking`).
   *
   * **NULL = 전부 켜짐.** 배열 리터럴을 기본값으로 두지 않은 이유(마이그레이션 `0012`):
   *  - 기존 여행을 백필할 필요가 없다
   *  - 나중에 탭을 새로 만들면 기존 여행에 **자동으로 나타난다.** 당시 목록을 박아뒀으면
   *    새 탭이 아무에게도 안 보이고 그 이유를 찾는 데 한참 걸린다.
   *
   * 홈·지출·정산은 여기에 없다 — 끌 수 없다. 지출과 정산은 이 앱의 존재 이유다.
   */
  enabledTabs: text('enabled_tabs').array(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),

  /* ── 여행지 좌표 캐시 (날씨) ── destination 이 바뀌면 앱이 NULL 로 되돌린다 ── */
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  /** IANA 타임존 (예: Asia/Tokyo) — 예보 날짜를 현지 기준으로 맞춘다 */
  geoTimezone: text('geo_timezone'),
  /** 지오코딩이 실제로 찾은 지명 — 엉뚱한 곳이면 사용자가 알아차려야 한다 */
  geoName: text('geo_name'),
  /** 조회 시각. 실패해도 채워서 매 요청마다 재시도하지 않게 한다 */
  geocodedAt: timestamp('geocoded_at', { withTimezone: true }),
});

export const tripMembers = pgTable(
  'trip_members',
  {
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: memberRole('role').notNull().default('editor'),
    /** 여행 안에서 쓰는 표시명 (동명이인 대응) */
    displayName: text('display_name').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    /** 탈퇴해도 과거 정산 이력이 깨지지 않도록 행은 남긴다 */
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.userId] }), index('trip_members_user_idx').on(t.userId)],
);

export const invites = pgTable(
  'invites',
  {
    token: text('token').primaryKey(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    role: memberRole('role').notNull().default('editor'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // 조건·이름을 마이그레이션 `0025` 와 똑같이 둔다.
  // PK(`token`)는 수락 경로용이고, 멤버 화면의 "이 여행의 초대 목록" 은 이쪽을 쓴다.
  (t) => [index('invites_trip_live_idx').on(t.tripId).where(sql`${t.revokedAt} IS NULL`)],
);

/* ────────────────────────────── 일정 ───────────────────────────── */

export const itineraryItems = pgTable(
  'itinerary_items',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    /** NULL = '날짜 미정' 보관함 */
    dayDate: date('day_date'),
    /** fractional index — 재배열 시 인접 두 값의 중간값만 쓰면 다른 행 UPDATE가 없다 */
    sortKey: doublePrecision('sort_key').notNull(),
    startTime: time('start_time'),
    endTime: time('end_time'),
    title: text('title').notNull(),
    kind: itemKind('kind').notNull().default('etc'),
    placeName: text('place_name'),
    placeUrl: text('place_url'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    memo: text('memo'),
    costEstimate: money('cost_estimate'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** 도래 알림을 이미 보냈다는 표시. 시각이 바뀌면 NULL 로 되돌려 다시 알린다. */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
  },
  (t) => [index('itinerary_trip_day_idx').on(t.tripId, t.dayDate, t.sortKey)],
);

/* ────────────────────────────── 지출 / 정산 ───────────────────────────── */

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    title: text('title').notNull(),
    category: expenseCategory('category').notNull().default('etc'),
    /** 입력 통화 기준 금액 (최소 단위 정수) */
    amount: money('amount').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('KRW'),
    /** 외화 1단위 = 기준통화 몇 단위. 지출 시점 값으로 고정한다. */
    fxRate: doublePrecision('fx_rate').notNull().default(1),
    /** 기준 통화로 환산된 금액 — 정산은 항상 이 값으로 한다 */
    amountBase: money('amount_base').notNull(),
    payerUserId: uuid('payer_user_id')
      .notNull()
      .references(() => users.id),
    splitMethod: splitMethod('split_method').notNull().default('equal'),
    /**
     * 모임통장에서 나간 지출인가 (0018 · 뜻이 0019 에서 강해졌다).
     *
     * `true` 면 `payerUserId` 는 **그 여행 통장의 장부상 계정**(`trip_pots.ledgerUserId`)
     * 이다 — 사람이 아니다. DB 트리거(`trg_expense_payers_pot`)가 그 짝을 강제한다:
     * 통장이 결제자인 지출은 반드시 `paid_from_pot = true` 이고 **그 여행의** 통장이어야
     * 한다. 0018 에서는 이 칸이 표시용이었고 결제자는 사람(담당자)이었다.
     */
    paidFromPot: boolean('paid_from_pot').notNull().default(false),
    memo: text('memo'),
    receiptPath: text('receipt_path'),
    /** 모임 차수에서 자동 생성된 지출이면 해당 차수 */
    roundId: uuid('round_id'),
    /**
     * 오프라인 입력 큐의 멱등키. 클라이언트가 만든 UUID.
     * (trip_id, client_request_id) 부분 유니크 인덱스로 이중 저장을 막는다.
     */
    clientRequestId: text('client_request_id'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('expenses_trip_time_idx').on(t.tripId, t.occurredAt)],
);

export const expenseShares = pgTable(
  'expense_shares',
  {
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** weight / percent 방식의 입력값 보존 (재계산·표시용) */
    weight: doublePrecision('weight').notNull().default(1),
    /** 확정 분담액 (기준 통화, 최소 단위 정수). 합계 = expenses.amount_base */
    shareAmount: money('share_amount').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.expenseId, t.userId] }),
    /**
     * 홈 목록의 "내 잔액" 이 이 테이블을 `user_id` 로 건다 (`repo/trips.ts:listMyTrips`).
     * `expense_payers_user_idx` 와 **대칭**이어야 한다 — 한쪽만 있으면 플래너가 낸 돈과
     * 쓴 돈 서브쿼리를 다르게 푼다 (성능 검토 P3, 마이그레이션 `0025`).
     */
    index('expense_shares_user_idx').on(t.userId),
  ],
);

/**
 * 지출 1건을 **여러 사람이 나눠 결제한** 경우의 내역.
 *
 * `expenses.payer_user_id` 는 남아 있고 뜻이 바뀌었다 — **대표 결제자**(가장 많이 낸 사람,
 * 동액이면 userId 사전순)다. 잔여 1원 배분의 기준점이고 목록·알림에 들어가는 이름이다.
 * 두 곳이 어긋나지 않게 마이그레이션 `0011` 의 트리거가 두 가지를 검증한다:
 *   sum(paid_amount) = expenses.amount_base  ·  payer_user_id ∈ expense_payers
 *
 * 결제자가 한 명인 지출도 **반드시 한 줄이 있다.** "없으면 단일 결제자" 로 두면
 * 어떤 지출은 행이 있고 어떤 지출은 없는 두 가지 상태가 생기고, 트리거가 그걸 구분할 수 없다.
 */
export const expensePayers = pgTable(
  'expense_payers',
  {
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** 이 사람이 낸 금액 (기준 통화, 최소 단위 정수, 0 초과) */
    paidAmount: money('paid_amount').notNull(),
  },
  (t) => [primaryKey({ columns: [t.expenseId, t.userId] })],
);

/**
 * 이미 주고받은 돈 — 회비 선입금, 개별 송금.
 *
 * **정산 규칙을 추가하지 않는다.** 회비는 "미리 보낸 돈" 이고 엔진은 확정된 송금을 이미
 * 순잔액에 반영한다(`netBalances` 의 `confirmedTransfers`). 그래서 이 테이블 하나로
 * "모자란 돈만 정산 · 남은 돈 환급" 이 계산 변경 없이 따라 나온다.
 *
 * `settlements` 를 재사용하지 않는 이유: 그쪽은 **확정된 정산 스냅샷**("합의된 결과")이다.
 * 선입금을 섞으면 `finalizeSettlement` 의 "진행 중인 정산이 있다" 판정과
 * `addedAfterFinalize` 가 둘 다 뜻을 잃는다.
 */
export const contributions = pgTable(
  'contributions',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    fromUser: uuid('from_user')
      .notNull()
      .references(() => users.id),
    toUser: uuid('to_user')
      .notNull()
      .references(() => users.id),
    amount: money('amount').notNull(),
    /** "8/1 회비" 처럼 **왜 보냈는지**. 금액만 남으면 나중에 그 줄을 아무도 설명할 수 없다. */
    memo: text('memo'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /**
     * 이 줄이 **어느 회비에서 왔는가** (0017). 손으로 적은 기록은 `null` 이다.
     *
     * 추적용이 아니라 **중복 방지용**이다 — 아래 유니크 인덱스가 "한 회비에서 한 사람당
     * 한 줄" 을 DB 수준에서 막는다. 화면이나 서버 코드로 막으면 동시 요청 두 개를
     * 통과시키고, 그러면 아무도 눈치채지 못한 채 전원의 잔액이 틀어진다.
     */
    duesId: uuid('dues_id').references(() => dues.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  // 살아있는 행만 조회한다 — 부분 인덱스 이름·조건을 마이그레이션 `0011` 과 똑같이 둔다
  (t) => [
    index('contributions_alive_idx')
      .on(t.tripId, t.createdAt.desc())
      .where(sql`${t.deletedAt} IS NULL`),
    // 조건·이름을 마이그레이션 `0017` 과 똑같이 둔다
    uniqueIndex('contributions_dues_member_uniq')
      .on(t.duesId, t.fromUser)
      .where(sql`${t.duesId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
  ],
);

export const settlements = pgTable(
  'settlements',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    fromUser: uuid('from_user')
      .notNull()
      .references(() => users.id),
    toUser: uuid('to_user')
      .notNull()
      .references(() => users.id),
    amount: money('amount').notNull(),
    status: settleStatus('status').notNull().default('pending'),
    memo: text('memo'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [index('settlements_trip_status_idx').on(t.tripId, t.status)],
);

/* ────────────────────────────── 준비물 (2차) ───────────────────────────── */

export const packingItems = pgTable('packing_items', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tripId: uuid('trip_id')
    .notNull()
    .references(() => trips.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  qty: integer('qty').notNull().default(1),
  category: text('category'),
  isShared: boolean('is_shared').notNull().default(false),
  assignee: uuid('assignee').references(() => users.id),
  sortKey: doublePrecision('sort_key').notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  checkedBy: uuid('checked_by').references(() => users.id),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/* ────────────────────────────── 예약 / 링크 (2차) ───────────────────────────── */

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    kind: bookingKind('kind').notNull(),
    name: text('name').notNull(),
    checkIn: timestamp('check_in', { withTimezone: true }),
    checkOut: timestamp('check_out', { withTimezone: true }),
    address: text('address'),
    confirmNo: text('confirm_no'),
    url: text('url'),
    amount: money('amount'),
    currency: char('currency', { length: 3 }),
    payerUserId: uuid('payer_user_id').references(() => users.id),
    expenseId: uuid('expense_id').references(() => expenses.id),
    filePath: text('file_path'),
    memo: text('memo'),
  /**
   * 이 예약을 적은 **일정 항목** (0022). 손으로 예약 탭에서 적은 것은 `null`.
   *
   * 일정 추가 화면에서 예약 정보를 적으면 `bookings` 에 행을 만들고 이 칸으로 묶는다.
   * 예약 정보를 `itinerary_items` 에 복사하지 않는 이유는 마이그레이션 `0022` 주석에
   * 적어 두었다 — 요점은 숙소 배너(`lib/stay-days.ts`)와 지출 승격이 `bookings` 를
   * 읽으므로, 저장 위치가 둘로 갈리면 일정에 적은 숙소가 그 둘에서 사라진다는 것이다.
   *
   * 일정이 지워져도 예약은 남는다 (`ON DELETE SET NULL`). 부분 유니크 인덱스
   * `bookings_item_uniq` 가 "한 일정에 살아있는 예약 하나" 를 DB 에서 보장한다.
   */
  itemId: uuid('item_id').references(() => itineraryItems.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  /**
   * 조건·이름을 마이그레이션 `0025` 와 똑같이 둔다.
   * 일정·지출·예약 세 화면이 매 요청 `listBookings` 를 부르는데 `trip_id` 경로가
   * 없었다. 정렬 키까지 넣어 `ORDER BY check_in, name` 도 인덱스로 끝낸다.
   */
  (t) => [
    index('bookings_alive_idx')
      .on(t.tripId, t.checkIn, t.name)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export const links = pgTable(
  'links',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    title: text('title'),
    thumbUrl: text('thumb_url'),
    kind: text('kind'),
    itemId: uuid('item_id').references(() => itineraryItems.id, { onDelete: 'set null' }),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // 이름을 마이그레이션 `0025` 와 똑같이 둔다. 소프트 삭제가 없어 부분 인덱스가 아니다.
  (t) => [index('links_trip_idx').on(t.tripId, t.createdAt.desc())],
);

/* ────────────────────────────── 모임 차수 (2차) ───────────────────────────── */

export const drinkSessions = pgTable(
  'drink_sessions',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    sessionDate: date('session_date').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  /**
   * 이름을 마이그레이션 `0025` 와 똑같이 둔다. `listSessions` 가 `drink_rounds` 를
   * **이 테이블을 거쳐** 조인하므로(`repo/drinks.ts:57`) 차수 조회도 여기에 달려 있다.
   */
  (t) => [index('drink_sessions_trip_idx').on(t.tripId, t.sessionDate)],
);

export const drinkRounds = pgTable(
  'drink_rounds',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => drinkSessions.id, { onDelete: 'cascade' }),
    roundNo: integer('round_no').notNull(),
    placeName: text('place_name'),
    drinkKind: text('drink_kind'),
    amount: money('amount'),
    payerUserId: uuid('payer_user_id').references(() => users.id),
    /** 이 차수 참석자 = 정산 대상. 항상 통째로 읽고 통째로 쓴다. */
    attendees: uuid('attendees').array().notNull().default(sql`'{}'::uuid[]`),
    expenseId: uuid('expense_id').references(() => expenses.id),
    memo: text('memo'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('drink_rounds_session_no_uq').on(t.sessionId, t.roundNo)],
);

/* ────────────────────────────── 웹 푸시 구독 ───────────────────────────── */

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 푸시 서비스가 발급한 URL — 기기·브라우저마다 유일하다 */
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    /** 연속 실패 횟수 — 일시적 오류와 만료된 구독을 구분한다 */
    failCount: integer('fail_count').notNull().default(0),
  },
  (t) => [index('push_subscriptions_user_idx').on(t.userId)],
);

/**
 * iOS 앱 알림 기기 (0021). 웹 푸시(`push_subscriptions`)와 나눈 이유는 마이그레이션 주석.
 * `environment` 는 서버가 처음 보낼 때 알아내 기록한다 (`server/apns.ts`).
 */
export const apnsDevices = pgTable(
  'apns_devices',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    environment: text('environment').$type<'production' | 'sandbox'>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    failCount: integer('fail_count').notNull().default(0),
  },
  (t) => [index('apns_devices_user_idx').on(t.userId)],
);

/* ────────────────────────── 모임통장 · 회비 모으기 (0016) ───────────────────────── */

/**
 * 모임통장 — **여행당 하나.**
 *
 * `trip_id` 가 기본키다. 별도 `id` 를 두면 "이 여행의 모임통장" 을 찾을 때마다
 * 선택 기준이 필요해지고, 두 개가 생길 수 있는 모양이 된다.
 *
 * `users.bankName`/`accountNo`(개인 계좌)와 **따로 둔다** — 그건 계정에 딸린 값이고
 * 이건 여행에 딸린 값이다. 여행이 지워지면 함께 사라진다.
 *
 * ## 역할이 **둘**이다 (0019)
 *
 * | 칸 | 하는 일 | 사람인가 |
 * |---|---|---|
 * | `ownerUserId` | 실제 계좌에서 송금을 실행하고 알림을 받는다. **잔액에 영향 없음** | 사람 (필수) |
 * | `ledgerUserId` | 회비가 들어오고 지출이 나가는 자리. **잔액을 가진다** | 아님 (`kind='pot'`) |
 *
 * 둘을 한 칸에 뭉쳐 두었던 것이 `0018` 의 오류다 — 담당자 한 사람의 잔액에
 * "내 몫" 과 "내가 들고 있는 공금" 이 섞였다. 근거는 `0019` 마이그레이션 주석.
 */
export const tripPots = pgTable('trip_pots', {
  tripId: uuid('trip_id')
    .primaryKey()
    .references(() => trips.id, { onDelete: 'cascade' }),
  /** 화면에 쓰는 이름 (예: "○○산악회 통장") */
  label: text('label').notNull().default('모임통장'),
  bankName: text('bank_name').notNull(),
  /** **숫자만** 저장한다 (`users.accountNo` 와 같은 규칙) */
  accountNo: text('account_no').notNull(),
  /**
   * 예금주. 개인 계좌는 등록한 사람이 곧 예금주지만 모임통장은 통장 이름이 사람
   * 이름과 다를 수 있다 — 보내는 사람이 토스에서 보는 이름과 다르면 거기서 멈춘다.
   */
  holderName: text('holder_name').notNull(),
  /**
   * **통장의 주인(관리자)** — 0018 의 `holderUserId` 를 0019 가 이름과 뜻을 함께 바꿨다.
   *
   * 하는 일은 하나다: **실제 계좌에 접근해 송금을 실행하고 통장 알림을 받는다.**
   * 장부에서 통장을 대신하지 **않는다** — 그건 `ledgerUserId` 가 한다. 그래서
   * **이 사람의 개인 잔액에는 자기 몫만 남는다** (0018 에서는 공금이 섞였다).
   *
   * **필수다** (`NOT NULL`). 공동 계좌에 책임자가 없는 상태가 실제 사고의 출발점이다.
   * 비어도 되게 두었던 `0018` 은 담당자가 곧 장부상 결제자였기 때문인데, 이제 장부는
   * 따로 있으므로 주인이 바뀌어도 **과거 거래 기록이 그대로 유지된다.**
   */
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  /**
   * **통장의 장부상 계정** (0019) — `users.kind = 'pot'` 인 행.
   *
   * 회비가 들어오고 지출이 나가는 자리이며 **잔액을 가진다.** 통장이 장부의 참여자가
   * 되므로 정산 엔진은 통장을 모르고도 `sum(순잔액) == 0` 을 유지한다.
   *
   * **주인이 바뀌어도 이 값은 바뀌지 않는다.** 그게 "주인 변경 시 기존 거래 기록
   * 유지" 의 전부다 — 과거 지출·회비는 이 계정 앞으로 적혀 있다.
   */
  ledgerUserId: uuid('ledger_user_id')
    .notNull()
    .references(() => users.id),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 회비 모으기 (0016).
 *
 * **지출 정산과 다른 장부다.** 지출 정산은 실제 지출에서 금액을 계산하고 받는 쪽이
 * 반드시 사람이다. 회비는 총무가 금액을 정하고 모임통장도 받는 쪽이 될 수 있다.
 * 그래서 `summarize()`·`settlements` 를 건드리지 않는다 (근거는 `0016` 주석).
 *
 * 수령 계좌를 **스냅샷**한다 — 참조로만 두면 총무가 나중에 계좌를 바꿀 때
 * "이미 끝난 회비를 어디로 보냈는지" 가 조용히 달라진다.
 */
export const dues = pgTable(
  'dues',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** 생성 시점의 1인당 금액. 사람별 금액은 `duesMembers.amount` 가 따로 들고 있다 */
    amount: money('amount').notNull(),
    /** 납부 마감일 (선택) — 마감 없이 걷는 회비가 실제로 있다 */
    dueDate: date('due_date'),
    /** `pot` 모임통장 · `member` 멤버 개인 계좌 · `custom` 이 회비 전용 직접 입력 */
    accountSource: text('account_source').notNull(),
    /** `member` 일 때 누구 계좌인지 (표시용). 다른 경우 NULL */
    payeeUserId: uuid('payee_user_id').references(() => users.id),
    bankName: text('bank_name').notNull(),
    accountNo: text('account_no').notNull(),
    holderName: text('holder_name').notNull(),
    memo: text('memo'),
    /** `open` 걷는 중 · `closed` 종료 */
    status: text('status').notNull().default('open'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('dues_alive_idx')
      .on(t.tripId, t.createdAt.desc())
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

/**
 * 납부 대상자별 상태.
 *
 * **금액을 사람별로 들고 있다.** `dues.amount` 하나로 계산하면 총무가 금액을 고치는
 * 순간 이미 낸 사람의 납부 금액까지 바뀐다 — 3만원을 내고 확인까지 받은 사람이
 * "5만원 중 3만원" 으로 보이게 된다.
 *
 * 상태는 `settlements` 와 **같은 규칙**이다: `unpaid` → `sent`(참여자 표시) →
 * `paid`(총무 확인). 토스가 이체 결과를 알려주지 않으므로 **`sent` 는 납부로 세지
 * 않는다** — 모인 금액은 `paid` 만 더한다.
 */
export const duesMembers = pgTable(
  'dues_members',
  {
    duesId: uuid('dues_id')
      .notNull()
      .references(() => dues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** 배정 시점의 금액 */
    amount: money('amount').notNull(),
    status: text('status').notNull().default('unpaid'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    /** 누가 확인했는지 — "내가 안 눌렀는데" 를 가릴 수 있어야 한다 */
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    note: text('note'),
  },
  (t) => [
    primaryKey({ columns: [t.duesId, t.userId] }),
    index('dues_members_user_idx').on(t.userId),
  ],
);

/**
 * 메일 확인 토큰 (0014).
 *
 * **원본 토큰은 없다** — SHA-256 해시만 있다. DB 가 유출되거나 로그에 쿼리가 찍혀도
 * 그걸로 확인 링크를 만들 수 없다 (근거는 `lib/email-token.ts`).
 *
 * 행을 지우지 않고 남기는 이유: 재발송 쿨다운(60초)과 하루 한도(5회)를 세려면
 * **발송 이력**이 필요하다. 지우면 그 계산이 불가능해진다.
 */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /**
     * 발급 **시점의** 주소. `users.email` 을 다시 읽지 않는다 — 확인 중에 이메일을
     * 바꾸면 옛 주소로 간 링크가 새 주소를 확인해 주면 안 된다.
     */
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** 확인에 **사용된** 시각 */
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /** 더 새 토큰에 밀렸거나 이메일이 바뀌어 **죽은** 시각 */
    invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
  },
  (t) => [index('email_verifications_user_created_idx').on(t.userId, t.createdAt)],
);

/**
 * 비밀번호 재설정 토큰 (0015).
 *
 * `email_verifications` 와 **모양이 같지만 다른 테이블**이다. 수명과 권한이 다르다 —
 * 1시간 vs 24시간, **계정 탈취** vs 주소 증명. 한 테이블에 `kind` 컬럼을 두면
 * "재설정 토큰인데 24시간 유효" 같은 상태를 구조적으로 막을 수 없다.
 *
 * 발급은 **확인된 주소**에만 한다 (`users.email_verified_at`). 근거는 `0015` 주석.
 */
export const passwordResets = pgTable(
  'password_resets',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 링크를 보낸 시점의 주소. 주소가 바뀌면 옛 링크는 죽는다. */
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** 실제로 비밀번호를 바꾼 시각 */
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /** 더 새 요청에 밀렸거나 비밀번호가 다른 경로로 바뀌어 죽은 시각 */
    invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
    /** 요청 IP — 사후 확인용. 없으면 NULL (개인정보라 필수로 두지 않는다) */
    requestedIp: text('requested_ip'),
  },
  (t) => [index('password_resets_user_created_idx').on(t.userId, t.createdAt)],
);

/**
 * 알림 종류 선택. **행이 없으면 전부 켜진 것으로 본다** —
 * 새 카테고리를 추가해도 기존 사용자가 조용히 알림을 놓치지 않는다.
 */
export const notificationPrefs = pgTable('notification_prefs', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  settle: boolean('settle').notNull().default(true),
  expense: boolean('expense').notNull().default(true),
  plan: boolean('plan').notNull().default(true),
  member: boolean('member').notNull().default(true),
  packing: boolean('packing').notNull().default(true),
  booking: boolean('booking').notNull().default(true),
  /** 일정 시작 몇 분 전에 알릴지 (0 = 시작 시각에) */
  planLeadMinutes: integer('plan_lead_minutes').notNull().default(30),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ────────────────────────────── 변경 이력 ───────────────────────────── */

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tripId: uuid('trip_id').notNull(),
    actor: uuid('actor').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    diff: jsonb('diff'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_trip_time_idx').on(t.tripId, t.createdAt)],
);
