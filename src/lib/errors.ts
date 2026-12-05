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
export const tooLarge = (msg = '파일이 너무 큽니다') => new HttpError(413, msg);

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

  console.error('[unhandled]', err);
  return Response.json(
    { error: '처리 중 오류가 발생했습니다' },
    { status: 500, headers: NO_STORE },
  );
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

/** Route Handler 공통 래퍼 */
export function handler<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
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
