import { z } from 'zod';
import { DUES_MAX_TARGETS, DUES_MEMO_MAX, DUES_TITLE_MAX } from './dues';
import { MAX_LENGTH as PASSWORD_MAX, MIN_LENGTH as PASSWORD_MIN } from './password-strength';
import { OPTIONAL_TAB_KEYS } from './trip-tabs';

/** 서버·클라이언트가 같은 스키마를 쓴다. 금액 파싱 실수는 여기서 한 번에 막는다. */

/**
 * zod 의 `enum()` 은 **최소 1개 이상인 튜플**을 요구한다. 탭 목록은 `trip-tabs.ts` 가
 * 단일 진실이므로 거기서 가져와 모양만 맞춘다 — 여기에 다시 적으면 탭을 추가할 때
 * 한쪽만 고치고 끝낼 수 있다.
 */
const TAB_KEYS_TUPLE = OPTIONAL_TAB_KEYS as unknown as [string, ...string[]];

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식이어야 합니다')
  .nullable();

const emoji = z.string().min(1).max(8);
const currency = z
  .string()
  .length(3)
  .regex(/^[A-Za-z]{3}$/, '통화 코드가 올바르지 않습니다');

/** 여행 / 모임 — 같은 테이블을 쓰고 화면만 다르다 (schema.ts 의 `trips.kind` 주석 참고) */
export const tripKind = z.enum(['trip', 'drink']);

export const createTripSchema = z.object({
  kind: tripKind.optional(),
  name: z.string().trim().min(1, '여행 이름을 입력해 주세요').max(60),
  destination: z.string().trim().max(60).nullable().optional(),
  startDate: dateStr.optional(),
  endDate: dateStr.optional(),
  coverEmoji: emoji.optional(),
  baseCurrency: currency.optional(),
  roundingUnit: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(1000)]).optional(),
  /** 지도 탭의 구간 예상 시간 계산에 쓰는 이동수단 */
  transportMode: z.enum(['walk', 'bike', 'transit', 'car']).optional(),
  /**
   * 켤 계획 탭. 생략하면 전부 켜짐.
   * 값 검증은 여기서 하고, 중복 제거·정렬은 `normalizeTabs` 가 한다
   * (DB CHECK 로는 중복을 막을 수 없다 — `0012` 주석 참고).
   */
  enabledTabs: z.array(z.enum(TAB_KEYS_TUPLE)).max(OPTIONAL_TAB_KEYS.length).optional(),
  /** 여행 내 내 표시명. 없으면 카카오 닉네임을 쓴다. */
  displayName: z.string().trim().min(1).max(20).optional(),
});

/** `kind` 는 만들 때만 정한다 — 나중에 바꾸면 탭 구성이 통째로 달라져 사용자가 길을 잃는다 */
export const updateTripSchema = createTripSchema
  .partial()
  .omit({ displayName: true, kind: true })
  .extend({
    archived: z.boolean().optional(),
    /**
     * 수정에서는 `null` 을 허용한다 — **전부 켜짐으로 되돌리기**다.
     * 빈 배열 `[]`("전부 끔")과 다른 뜻이라 둘을 구분해서 받는다.
     */
    enabledTabs: z
      .array(z.enum(TAB_KEYS_TUPLE))
      .max(OPTIONAL_TAB_KEYS.length)
      .nullable()
      .optional(),
  });

/** 여행 삭제는 되돌릴 수 없다 — 이름을 정확히 입력해야 실행된다 */
export const deleteTripSchema = z.object({
  confirmName: z.string().min(1, '여행 이름을 입력해 주세요'),
});

export const createInviteSchema = z.object({
  role: z.enum(['owner', 'editor', 'viewer']).optional(),
  /** null = 무기한 */
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  /** null = 무제한 */
  maxUses: z.number().int().min(1).max(100).nullable().optional(),
});

export const acceptInviteSchema = z.object({
  displayName: z.string().trim().min(1, '표시할 이름을 입력해 주세요').max(20),
});

export const updateMemberSchema = z.object({
  role: z.enum(['owner', 'editor', 'viewer']).optional(),
  displayName: z.string().trim().min(1).max(20).optional(),
});

export const itineraryItemSchema = z.object({
  dayDate: dateStr.optional(),
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM 형식이어야 합니다')
    .nullable()
    .optional(),
  endTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM 형식이어야 합니다')
    .nullable()
    .optional(),
  title: z.string().trim().min(1, '무엇을 할지 입력해 주세요').max(120),
  kind: z.enum(['move', 'stay', 'eat', 'see', 'play', 'etc']).optional(),
  placeName: z.string().trim().max(120).nullable().optional(),
  placeUrl: z.string().url('링크 형식이 올바르지 않습니다').max(2000).nullable().optional(),
  /**
   * 장소 좌표. 지도 탭이 이걸로 마커를 찍는다.
   *
   * 범위는 **전 세계**로 둔다 — 이 앱은 해외 여행에도 쓴다(기준 통화가 JPY/USD 일 수 있다).
   * 국내로 좁히면 오사카 일정이 저장되지 않는다.
   */
  lat: z
    .number()
    .min(-90, '위도가 올바르지 않습니다')
    .max(90, '위도가 올바르지 않습니다')
    .nullable()
    .optional(),
  lng: z
    .number()
    .min(-180, '경도가 올바르지 않습니다')
    .max(180, '경도가 올바르지 않습니다')
    .nullable()
    .optional(),
  memo: z.string().max(2000).nullable().optional(),
  costEstimate: z.number().int().min(0).nullable().optional(),
  /** 재배열: 이 두 항목 사이로 옮긴다 */
  afterSortKey: z.number().nullable().optional(),
  beforeSortKey: z.number().nullable().optional(),
  /**
   * 이 일정의 예약 정보 (0022) — `bookings` 에 저장되고 예약 탭에도 나온다.
   *
   * `null` 과 **생략**을 구분해야 한다: `null` 은 "예약 칸을 껐다"(지운다),
   * 생략은 "건드리지 말라" 다. `▲▼` 순서 변경 PATCH 가 생략으로 오므로,
   * 둘을 같게 다루면 순서 한 칸이 숙소 예약을 지운다 (`updateItem` 주석).
   *
   * 금액·결제자는 **여기 없다.** 그쪽은 분담까지 걸려 있어서 예약 탭에서 다룬다.
   */
  booking: z
    .object({
      kind: z.enum(['stay', 'flight', 'train', 'bus', 'car', 'ticket', 'etc']),
      checkIn: z.string().datetime().nullable().optional(),
      checkOut: z.string().datetime().nullable().optional(),
      address: z.string().trim().max(200).nullable().optional(),
      confirmNo: z.string().trim().max(80).nullable().optional(),
      url: z.string().url('링크 형식이 올바르지 않습니다').max(2000).nullable().optional(),
    })
    .nullable()
    .optional(),
});

const expenseBase = z.object({
  title: z.string().trim().min(1, '무엇에 쓴 돈인지 입력해 주세요').max(120),
  /** 입력 통화의 최소 단위 정수 (KRW=원, USD=센트) */
  amount: z.number().int().positive('금액을 입력해 주세요'),
  currency: currency.optional(),
  fxRate: z.number().positive().optional(),
  category: z.enum(['food', 'drink', 'stay', 'move', 'ticket', 'shop', 'etc']).optional(),
  occurredAt: z.string().datetime().optional(),
  /**
   * 결제자 한 명. **`paidFromPot` 이면 생략할 수 있다** (0019) — 결제자는 통장의
   * 장부상 계정이고 서버가 정한다. 필수로 두었을 때는 화면이 뜻 없는 자리채우기로
   * 자기 id 를 보냈고, 그게 무시된다는 사실이 주석에만 있었다.
   * (사람 결제인데 비어 있으면 서버가 거부한다 — `createExpense`)
   */
  payerUserId: z.string().uuid().optional(),
  /**
   * 여러 사람이 나눠 결제한 경우. **기준 통화** 금액이다(입력 통화가 아니다).
   * 합계가 총액과 같은지는 정산 엔진(`resolvePayers`)과 DB 트리거가 각각 한 번 더 본다 —
   * 여기서는 모양만 본다. 금액 검증을 스키마에 넣으면 환산 로직을 두 곳에 두게 된다.
   */
  payers: z
    .array(
      z.object({
        userId: z.string().uuid(),
        paidAmount: z.number().int().positive(),
      }),
    )
    .min(1)
    .optional(),
  splitMethod: z.enum(['equal', 'weight', 'exact', 'percent']).optional(),
  participants: z
    .array(
      z.object({
        userId: z.string().uuid(),
        weight: z.number().min(0).optional(),
        exact: z.number().int().min(0).optional(),
      }),
    )
    .min(1, '분담할 사람을 한 명 이상 선택해 주세요'),
  memo: z.string().max(2000).nullable().optional(),
  /**
   * 모임통장에서 나간 지출인가 (0018 · 0019 에서 뜻이 바뀌었다).
   *
   * `true` 면 서버가 결제자를 **통장의 장부상 계정으로 덮어쓴다** — 위의
   * `payerUserId`·`payers` 는 무시된다. `0018` 에서는 통장 담당자(사람)로 덮어썼고,
   * 그래서 그 사람의 개인 잔액에 공금이 섞였다 (`repo/expenses.ts` 의 `potPayer` 주석).
   */
  paidFromPot: z.boolean().optional(),
  /** 오프라인 큐 멱등키 — 같은 키로 두 번 오면 서버가 중복 저장을 막는다 */
  clientRequestId: z.string().uuid().nullable().optional(),
});

/** 직접 입력 방식은 참가자 전원의 금액이 있어야 한다 (합계 검증은 정산 엔진이 한 번 더 한다) */
const exactNeedsAmounts = {
  check: (v: { splitMethod?: string; participants: { exact?: number }[] }) =>
    v.splitMethod !== 'exact' || v.participants.every((p) => p.exact !== undefined),
  message: '직접 입력 방식은 각자 금액을 모두 입력해야 합니다',
} as const;

export const createExpenseSchema = expenseBase.refine(exactNeedsAmounts.check, {
  message: exactNeedsAmounts.message,
  path: ['participants'],
});

export const updateExpenseSchema = expenseBase.partial();

export const settlementActionSchema = z.object({
  memo: z.string().max(200).optional(),
});

/**
 * 정산 확정 — 받을(모아줄) 사람을 고를 수 있다.
 * 비우면 송금 건수가 최소인 경로를 엔진이 고른다.
 */
export const finalizeSettlementSchema = z.object({
  payeeUserId: z.string().uuid().nullable().optional(),
});

/** 보낸 돈(회비 선입금·개별 송금) 기록 */
export const contributionSchema = z.object({
  fromUser: z.string().uuid(),
  toUser: z.string().uuid(),
  /** 기준 통화의 최소 단위 정수 */
  amount: z.number().int().positive('금액을 입력해 주세요'),
  /** "8/1 회비" 처럼 왜 보냈는지. 금액만 남으면 나중에 그 줄을 설명할 수 없다. */
  memo: z.string().trim().max(200).nullable().optional(),
});

/* ── 이메일·비밀번호 로그인 (0013) ── */

/**
 * 이메일. **저장은 소문자**이고 DB CHECK 가 그걸 강제한다 — 여기서 미리 맞춰 둔다.
 *
 * 정규식을 느슨하게 두는 이유: 이메일의 정확한 문법(RFC 5322)은 괄호 주석까지 허용하고,
 * 엄격하게 막으면 **실제로 쓰는 주소를 거부**한다. 여기서 막아야 하는 것은 공백·`@` 누락
 * 처럼 분명히 잘못된 값이다. (마이그레이션 `0013` 의 CHECK 와 같은 모양)
 */
const email = z
  .string()
  .trim()
  .toLowerCase()
  .min(6, '이메일을 입력해 주세요')
  .max(254, '이메일이 너무 깁니다')
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, '이메일 형식이 올바르지 않습니다');

/**
 * 비밀번호는 **길이만** 본다. 대문자·숫자·특수문자를 요구하지 않는다 —
 * 그런 규칙은 `Password1!` 을 통과시키고 `말을타고달리는기분이좋다` 를 막는다.
 * 약한 값 판정은 `lib/password-strength.ts` 가 하고, 서버가 저장 전에 다시 본다.
 */
const password = z
  .string()
  .min(PASSWORD_MIN, `비밀번호는 ${PASSWORD_MIN}자 이상이어야 합니다`)
  .max(PASSWORD_MAX, `비밀번호는 ${PASSWORD_MAX}자까지 쓸 수 있습니다`);

export const signupSchema = z.object({
  email,
  password,
  nickname: z.string().trim().min(1, '이름을 입력해 주세요').max(20),
  /**
   * 약관·개인정보처리방침 동의. **`true` 만 받는다** — 선택이 아니라 전제다.
   * 기본값을 두지 않는 이유: 빠뜨린 요청이 조용히 동의한 것으로 처리되면 안 된다.
   */
  agreedToTerms: z.literal(true, { message: '약관에 동의해야 가입할 수 있습니다' }),
});

export const loginSchema = z.object({
  email,
  /** 로그인에서는 길이 제한을 두지 않는다 — 기존 비밀번호 규칙이 달랐을 수 있다 */
  password: z.string().min(1, '비밀번호를 입력해 주세요').max(512),
});

export const setPasswordSchema = z.object({
  /** 카카오로만 쓰던 사람이 비밀번호를 추가할 때 함께 받는다 (이메일이 곧 아이디다) */
  email: email.optional(),
  password,
  /** 이미 비밀번호가 있으면 필수 — 세션 탈취만으로 계정을 가져가지 못하게 한다 */
  currentPassword: z.string().max(512).optional(),
});

/**
 * 메일 확인 토큰 (0014).
 *
 * `base64url` 43자가 정상이지만 **길이를 딱 맞추지 않는다** — 메일 클라이언트가
 * 링크 끝에 문자를 붙이는 경우가 있고, 그때 맞는 응답은 400(형식 오류)이 아니라
 * 404(그런 토큰 없음)다. 거부는 `looksLikeToken` 이 하고, 여기서는 **길이 폭주만**
 * 막는다 (긴 값으로 해시 계산을 반복시키지 않는다).
 */
export const verifyEmailSchema = z.object({
  token: z.string().trim().min(1, '확인 링크가 올바르지 않습니다').max(256),
});

/**
 * 비밀번호 재설정 **요청** (0015).
 *
 * 이메일 모양만 본다. **"가입된 주소인가" 는 보지 않는다** — 그 판단이 응답에
 * 드러나면 계정 열거가 된다(`repo/password-reset.ts`). 모양이 틀린 값에만 400 을
 * 주는 것은 안전하다: 모양 검사는 가입 화면에서도 같은 규칙으로 하므로 새로 새는
 * 정보가 없다.
 */
export const passwordResetRequestSchema = z.object({ email });

/**
 * 비밀번호 재설정 **확정** (0015).
 *
 * 길이 제한은 `password` 와 같다 — 재설정도 결국 비밀번호를 정하는 일이고,
 * 여기만 규칙이 다르면 "가입은 통과하는데 재설정은 거부되는" 값이 생긴다.
 */
export const passwordResetConfirmSchema = z.object({
  token: z.string().trim().min(1, '재설정 링크가 올바르지 않습니다').max(256),
  password,
});

/* ── 모임통장 · 회비 모으기 (0016) ── */

/** 계좌번호는 **숫자만** 저장한다. 사람은 하이픈을 넣으므로 받을 때 걷어낸다. */
const accountNo = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => /^\d{6,20}$/.test(v), '계좌번호는 숫자 6~20자리여야 합니다');

const bankName = z.string().trim().min(1, '은행을 선택해 주세요').max(20);
const holderName = z.string().trim().min(1, '예금주를 입력해 주세요').max(30);

/**
 * 모임통장 등록. `label` 은 비워도 된다 — 서버가 "모임통장" 으로 채운다.
 *
 * 예금주를 **따로 받는 이유**: 모임통장은 통장 이름이 사람 이름과 다를 수 있다
 * ("○○산악회"). 보내는 사람이 토스에서 보는 이름과 화면이 다르면 거기서 멈춘다.
 */
export const tripPotSchema = z.object({
  label: z.string().trim().max(30).optional(),
  bankName,
  accountNo,
  holderName,
  /**
   * **통장의 주인** (0019) — 예금주 이름(`holderName`)과 다른 것이다.
   *
   * 실제 계좌에서 송금을 실행하고 통장 알림을 받는 **멤버**이고, 참여 중인 사람인지는
   * 서버가 검사한다. 안 보내면 등록하는 사람(총무)이 주인이 된다 — 그래서
   * `nullable` 을 **빼 두었다**: `null` 은 "주인 없음" 으로 읽히는데 그 상태는
   * 존재할 수 없다 (`trip_pots.owner_user_id` 는 NOT NULL).
   *
   * **장부상 계정(`ledgerUserId`)은 받지 않는다.** 서버가 처음 등록할 때 만들고,
   * 그 뒤로는 바뀌지 않는다 — 클라이언트가 보낼 수 있게 두면 주인을 바꾸면서
   * 장부를 갈아끼울 수 있고, 그러면 과거 거래가 떠돌게 된다.
   */
  ownerUserId: z.string().uuid().optional(),
});

/** `YYYY-MM-DD` (KST 날짜). 시각은 의미가 없어 받지 않는다. */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '날짜 형식이 올바르지 않습니다');

/**
 * 회비 수령 계좌 — 세 경로를 **구분 유니온**으로 받는다.
 *
 * `source` 없이 선택적 필드로 받으면 "모임통장을 고르면서 계좌번호도 보낸" 요청을
 * 막을 수 없고, 서버가 무엇을 믿어야 할지 알 수 없다.
 */
const duesAccountSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('pot') }),
  z.object({ source: z.literal('member'), userId: z.string().uuid() }),
  z.object({ source: z.literal('custom'), bankName, accountNo, holderName }),
]);

export const createDuesSchema = z.object({
  title: z.string().trim().min(1, '회비 제목을 입력해 주세요').max(DUES_TITLE_MAX),
  /** 1인당 금액 — 최소 화폐 단위 정수 */
  amount: z.number().int().positive('회비 금액을 입력해 주세요'),
  dueDate: isoDay.nullable().optional(),
  memo: z.string().trim().max(DUES_MEMO_MAX).nullable().optional(),
  targetUserIds: z
    .array(z.string().uuid())
    .min(1, '납부 대상자를 한 명 이상 고르세요')
    .max(DUES_MAX_TARGETS),
  account: duesAccountSchema,
});

/**
 * 회비 수정. **계좌는 바꿀 수 없다** — 이미 보낸 사람은 옛 계좌로 보냈고, 화면만
 * 새 계좌를 가리키면 무엇이 맞는지 아무도 모른다. 바꿔야 하면 새로 만든다.
 * 금액·대상자는 아무도 보내지 않았을 때만 통과한다 (서버가 `canEditMoney` 로 본다).
 */
export const updateDuesSchema = z.object({
  title: z.string().trim().min(1).max(DUES_TITLE_MAX).optional(),
  dueDate: isoDay.nullable().optional(),
  memo: z.string().trim().max(DUES_MEMO_MAX).nullable().optional(),
  amount: z.number().int().positive().optional(),
  targetUserIds: z.array(z.string().uuid()).min(1).max(DUES_MAX_TARGETS).optional(),
});

/**
 * 납부 상태 변경.
 *
 * `paid` 는 **총무만** 보낼 수 있다 — 서버가 `canTransition` 으로 막는다. 여기서
 * 값 자체를 제한하지 않는 이유: 누가 보냈는지는 스키마가 알 수 없고, 권한 판정을
 * 두 곳에 두면 한쪽만 고치게 된다.
 */
export const duesPaymentSchema = z.object({
  status: z.enum(['unpaid', 'sent', 'paid']),
  note: z.string().trim().max(100).nullable().optional(),
});

/**
 * 회비를 지출 정산에 반영 (0017 · 0019).
 *
 * `toUserId` 는 **선택**이다. 모임통장으로 걷은 회비는 받는 쪽이 통장 자신이므로
 * 서버가 정하고 이 값을 무시한다 (0019) — 전에는 사람을 고르게 했고, 고른 사람의
 * 개인 잔액에 공금이 들어갔다. 멤버 개인 계좌·전용 계좌로 걷었으면 여전히
 * 필요하다(그 돈은 실제로 그 사람 통장에 있다). 멤버인지는 서버가 검사한다.
 */
export const applyDuesSchema = z.object({
  toUserId: z.string().uuid().nullable().optional(),
});

/* ── 준비물 (Phase 5) ── */

export const packingItemSchema = z.object({
  name: z.string().trim().min(1, '준비물 이름을 입력해 주세요').max(60),
  qty: z.number().int().min(1).max(999).optional(),
  category: z.string().trim().max(30).nullable().optional(),
  /** 공용 준비물(누가 하나만 챙기면 되는 것) vs 개인 준비물 */
  isShared: z.boolean().optional(),
  assignee: z.string().uuid().nullable().optional(),
});

export const packingPatchSchema = packingItemSchema.partial().extend({
  /** 체크 토글 */
  checked: z.boolean().optional(),
});

/* ── 예약 / 링크 (Phase 5) ── */

export const bookingSchema = z.object({
  kind: z.enum(['stay', 'flight', 'train', 'bus', 'car', 'ticket', 'etc']),
  name: z.string().trim().min(1, '이름을 입력해 주세요').max(120),
  checkIn: z.string().datetime().nullable().optional(),
  checkOut: z.string().datetime().nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
  confirmNo: z.string().trim().max(80).nullable().optional(),
  url: z.string().url('링크 형식이 올바르지 않습니다').max(2000).nullable().optional(),
  amount: z.number().int().min(0).nullable().optional(),
  currency: currency.nullable().optional(),
  payerUserId: z.string().uuid().nullable().optional(),
  memo: z.string().max(2000).nullable().optional(),
});

export const bookingPatchSchema = bookingSchema.partial();

/*
  `itemId` 는 **스키마에 두지 않는다** (0022). 일정 ↔ 예약 연결은 일정 저장
  (`itineraryItemSchema.booking`)으로만 만들어진다. 예약 탭의 요청으로 임의의 일정에
  붙일 수 있게 하면, 한 일정에 예약 하나라는 규칙(`bookings_item_uniq`)을 사용자가
  이해할 수 없는 위치에서 깨뜨리게 된다.
*/

export const linkSchema = z.object({
  url: z.string().url('링크 형식이 올바르지 않습니다').max(2000),
  title: z.string().trim().max(120).nullable().optional(),
  kind: z.enum(['booking', 'ref', 'map', 'other']).optional(),
  itemId: z.string().uuid().nullable().optional(),
});

/* ── 모임 차수 (Phase 6) ── */

export const drinkSessionSchema = z.object({
  label: z.string().trim().min(1, '회식 이름을 입력해 주세요').max(60),
  sessionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식이어야 합니다'),
});

export const drinkRoundSchema = z.object({
  placeName: z.string().trim().max(120).nullable().optional(),
  drinkKind: z.string().trim().max(30).nullable().optional(),
  /** 금액을 아직 모르면 비워둔다 — 차수만 먼저 기록할 수 있다 */
  amount: z.number().int().positive().nullable().optional(),
  payerUserId: z.string().uuid().nullable().optional(),
  /** 이 차수 참석자 = 정산 대상 */
  attendees: z.array(z.string().uuid()).min(1, '참석자를 한 명 이상 선택해 주세요'),
  memo: z.string().max(500).nullable().optional(),
});

export const drinkRoundPatchSchema = drinkRoundSchema.partial();

/** 요청 본문 파싱 + 검증. 실패 메시지는 사용자에게 그대로 보여줄 수 있는 문장이다. */
export async function parseBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new SyntaxError('요청 본문이 올바른 JSON이 아닙니다');
  }
  return parseValue(raw, schema);
}

/**
 * **이미 읽은 값**을 검증한다. `req.json()` 은 두 번 호출할 수 없어서, 본문을 먼저
 * 읽어 분기해야 하는 라우트(`dues/[did]` 의 PATCH)는 `parseBody` 를 쓸 수 없다.
 *
 * `schema.parse()` 를 직접 부르면 안 된다 — 그건 `ZodError` 를 던지고 `toResponse`
 * 는 그 타입을 모른다(`ValidationError`·`SyntaxError` 만 400 으로 바꾼다). 그대로
 * 두면 **입력 오류가 500** 이 된다. 그래서 변환을 한 군데로 모았다.
 */
export function parseValue<T extends z.ZodTypeAny>(raw: unknown, schema: T): z.infer<T> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new ValidationError(first?.message ?? '입력값을 확인해 주세요', result.error.issues);
  }
  return result.data;
}

export class ValidationError extends Error {
  constructor(
    message: string,
    readonly issues: unknown,
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}
