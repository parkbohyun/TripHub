import { CROSS_ORIGIN_BLOCKED, isCrossOriginMutation } from './origin-guard';

/**
 * API 오류는 전부 이 타입으로 던진다. Route Handler 는 `toResponse` 하나만 호출한다.
 * 사용자에게 보이는 문구(`message`)와 로그용 상세(`detail`)를 분리한다.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (msg = '요청이 올바르지 않습니다', detail?: unknown) =>
  new HttpError(400, msg, detail);
export const unauthorized = (msg = '로그인이 필요합니다') => new HttpError(401, msg);
export const forbidden = (msg = '권한이 없습니다') => new HttpError(403, msg);
export const notFound = (msg = '찾을 수 없습니다') => new HttpError(404, msg);
export const conflict = (msg = '이미 처리되었습니다') => new HttpError(409, msg);
/**
 * **있었지만 지금은 없다** (410). 404 와 구분하는 이유: 메일 확인 링크처럼
 * "유효했다가 만료·사용되어 죽은 것" 은 사용자가 할 일이 다르다 —
 * 404 는 "주소가 틀렸다"(다시 확인), 410 은 "다시 받아라"(재발송)다.
 */
export const gone = (msg = '만료되었습니다') => new HttpError(410, msg);
export const tooLarge = (msg = '파일이 너무 큽니다') => new HttpError(413, msg);
/** 횟수 제한 (429). 재시도 시점을 알 수 있으면 `detail` 에 담는다. */
export const tooMany = (msg = '잠시 후 다시 시도해 주세요', detail?: unknown) =>
  new HttpError(429, msg, detail);

/**
 * **UNIQUE 제약 위반인가 (Postgres `23505`).**
 *
 * 왜 함수로 두는가: **Drizzle 이 드라이버 오류를 감싼다.** 실제 오류는
 * `DrizzleQueryError("Failed query: …")` 이고 Postgres 오류는 `cause` 에 들어 있다.
 * 그래서 `err.code === '23505'` 로만 보면 **영원히 거짓**이다.
 *
 * 이걸로 실제 버그가 두 개 있었다.
 *  - 이메일 중복 가입이 409 가 아니라 **500** 이 됐다 (스모크가 잡았다).
 *  - 오프라인 큐의 멱등 복구 경로(`createExpense` 의 23505 처리)가 한 번도 동작하지
 *    않고 있었다 — 사전 조회가 평소에 막아주니 드러나지 않았을 뿐이다.
 *
 * 두 겹만 보면 충분하지만(현재 Drizzle 구조), 혹시 더 감싸도 따라가게 재귀로 둔다.
 */
export function isUniqueViolation(err: unknown, depth = 3): boolean {
  if (depth <= 0 || err === null || typeof err !== 'object') return false;
  if ((err as { code?: unknown }).code === '23505') return true;
  return isUniqueViolation((err as { cause?: unknown }).cause, depth - 1);
}

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** 어떤 예외든 안전한 JSON 응답으로 바꾼다. 내부 오류 메시지는 밖으로 내보내지 않는다. */
export function toResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
  }

  // 입력 검증 실패 (zod) — 첫 번째 문제를 사용자 문구로 그대로 쓴다.
  if (err instanceof Error && (err.name === 'ValidationError' || err instanceof SyntaxError)) {
    return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
  }

  // 정산/금액 계산 오류는 사용자가 고칠 수 있는 입력 문제다 → 문구를 그대로 보여준다.
  if (err instanceof Error && (err as { code?: string }).code === 'SETTLEMENT') {
    return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
  }
  if (err instanceof Error && (err as { code?: string }).code === 'AMOUNT') {
    return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
  }

  /**
   * **쿼리 파라미터를 로그에 남기지 않는다.**
   *
   * Drizzle 의 오류 객체는 `query` 와 `params` 를 함께 들고 있어서, 그대로 찍으면
   * INSERT 문의 **모든 값**이 로그로 간다 — 실제로 `users` INSERT 가 실패했을 때
   * **비밀번호 해시가 로그 파일에 남았다.** 원문은 아니지만 오프라인 공격의 재료이고,
   * 로그는 백업으로도 복사된다.
   *
   * 원인 파악에 필요한 것은 메시지 첫 줄과 오류 코드다. 쿼리 자체는 코드에 있다.
   */
  console.error('[unhandled]', safeErrorLog(err));
  return Response.json(
    { error: '처리 중 오류가 발생했습니다' },
    { status: 500, headers: NO_STORE },
  );
}

/**
 * 로그에 남겨도 되는 모양으로 줄인다 — 메시지 첫 줄 + 오류 코드 + 원인 체인.
 * `query`·`params` 는 **담지 않는다** (위 주석 참고).
 */
export function safeErrorLog(err: unknown): Record<string, unknown> {
  const chain: string[] = [];
  let code: unknown;
  let cursor: unknown = err;
  for (let i = 0; i < 3 && cursor !== null && typeof cursor === 'object'; i += 1) {
    const e = cursor as { message?: unknown; code?: unknown; cause?: unknown };
    if (typeof e.message === 'string') chain.push(e.message.split('\n')[0]!.slice(0, 200));
    if (code === undefined && e.code !== undefined) code = e.code;
    cursor = e.cause;
  }
  return {
    name: err instanceof Error ? err.name : typeof err,
    ...(code !== undefined ? { code } : {}),
    chain,
  };
}

/**
 * 부분 수정(PATCH)에서 **바꿀 값이 하나도 없으면** 400 으로 끊는다.
 *
 * 왜 필요한가: `db.update().set({})` 는 drizzle 이 `Error: No values to set` 으로 던지고,
 * 그건 잡히지 않아 **500** 이 된다. 운영 로그에 이 예외가 반복해서 쌓이고 있었다.
 *
 * 빈 patch 는 다음 두 경우에 실제로 온다.
 *  1. 클라이언트가 `{}` 를 보낸다.
 *  2. **zod 스키마가 필드를 걷어낸다.** 예: `updateTripSchema` 는 `kind` 를 `omit` 하므로
 *     `{ kind: 'trip' }` 을 보내면 검증을 통과하고 `{}` 가 된다.
 *     이 경우 조용히 200 을 주면 "바꿨는데 안 바뀐다" 가 되므로 400 이 맞다.
 *
 * 조용히 no-op 하지 않는 이유: 사용자가 요청한 변경이 일어나지 않았다는 사실을 알려야 한다.
 */
export function requireChanges<T extends Record<string, unknown>>(fields: T): T {
  if (Object.keys(fields).length === 0) {
    throw badRequest('변경할 내용이 없습니다');
  }
  return fields;
}

/**
 * Route Handler 공통 래퍼.
 *
 * **교차 출처 상태 변경을 여기서 막는다** (보안 검토 R5). 라우트마다 기억해서 부르게 하면
 * 새로 추가되는 라우트가 빠지고, 빠진 것이 보이지 않는 방어는 방어가 아니다. 모든 라우트가
 * 이 래퍼를 지나므로 여기 한 곳이 전수 적용되는 유일한 지점이다.
 *
 * `fn` 이 인자를 선언하지 않은 라우트(`handler(async () => …)`)가 있어서 `args[0]` 을
 * 런타임에 확인한다 — Next 는 선언과 무관하게 항상 `Request` 를 첫 인자로 넘긴다.
 */
export function handler<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      const req = args[0];
      if (req instanceof Request && isCrossOriginMutation(req)) {
        throw forbidden(CROSS_ORIGIN_BLOCKED);
      }
      return await fn(...args);
    } catch (err) {
      return toResponse(err);
    }
  };
}

export function json(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, {
    ...init,
    headers: { ...NO_STORE, ...(init?.headers ?? {}) },
  });
}
