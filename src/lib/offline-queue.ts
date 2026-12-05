/**
 * 오프라인 지출 입력 큐.
 *
 * 여행 중에는 지하 상가·해외 로밍·기내처럼 네트워크가 끊기는 순간이 많다.
 * 그때 "저장 실패"만 띄우면 그 지출은 아무도 다시 안 적는다 → 정산이 틀어진다.
 * 그래서 실패한 입력을 IndexedDB 에 쌓아두고 연결되면 자동으로 보낸다.
 *
 * 이중 저장 방지: 항목마다 `clientRequestId`(UUID)를 붙이고 서버가 그 키로 멱등 처리한다.
 * 응답을 못 받고 재시도하거나 여러 탭이 동시에 동기화해도 지출이 두 배가 되지 않는다.
 *
 * localStorage 대신 IndexedDB 를 쓰는 이유: 사파리에서 localStorage 는 용량 압박 시
 * 먼저 정리되는 대상이고, 쓰기가 동기라 큐가 커지면 입력이 버벅인다.
 */

const DB_NAME = 'triphub';
const DB_VERSION = 1;
const STORE = 'pending_expenses';

export interface PendingExpense {
  /** = clientRequestId. 키이자 멱등키 */
  id: string;
  tripId: string;
  /** POST /api/trips/:id/expenses 본문 그대로 */
  payload: unknown;
  /** 화면에 보여줄 요약 */
  label: string;
  amount: number;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('tripId', 'tripId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = fn(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
  });
}

export const supported = () => typeof indexedDB !== 'undefined';

export async function enqueue(item: Omit<PendingExpense, 'attempts' | 'createdAt'>): Promise<void> {
  await tx('readwrite', (store) =>
    store.put({ ...item, attempts: 0, createdAt: Date.now() } satisfies PendingExpense),
  );
}

export async function listPending(tripId?: string): Promise<PendingExpense[]> {
  const all = await tx<PendingExpense[]>('readonly', (store) => store.getAll());
  const rows = tripId ? all.filter((r) => r.tripId === tripId) : all;
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function remove(id: string): Promise<void> {
  await tx('readwrite', (store) => store.delete(id) as unknown as IDBRequest<undefined>);
}

async function markFailed(item: PendingExpense, error: string): Promise<void> {
  await tx('readwrite', (store) =>
    store.put({ ...item, attempts: item.attempts + 1, lastError: error }),
  );
}

export interface FlushResult {
  sent: number;
  /** 서버가 거부한 항목 (금액 오류 등) — 큐에서 빼고 사용자에게 알린다 */
  rejected: { label: string; error: string }[];
  /** 아직 못 보낸 개수 */
  remaining: number;
}

/**
 * 큐를 비운다. 오프라인이면 아무것도 하지 않는다.
 *
 * 실패 처리 원칙
 *  - 네트워크 오류 → 큐에 남긴다 (다음 기회에 재시도)
 *  - 4xx (검증 실패) → **큐에서 뺀다.** 같은 요청을 무한 재시도하면 큐가 영구히 막힌다
 *  - 5xx → 큐에 남긴다 (서버 문제는 곧 복구될 수 있다)
 */
export async function flush(): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, rejected: [], remaining: 0 };
  if (!supported() || typeof navigator !== 'undefined' && navigator.onLine === false) {
    result.remaining = (await listPending()).length;
    return result;
  }

  for (const item of await listPending()) {
    try {
      const res = await fetch(`/api/trips/${item.tripId}/expenses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.payload),
      });

      if (res.ok) {
        await remove(item.id);
        result.sent += 1;
        continue;
      }

      if (res.status >= 400 && res.status < 500) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        // 401 은 세션이 끊긴 것 — 재로그인하면 보낼 수 있으니 남긴다
        if (res.status === 401) {
          await markFailed(item, '로그인이 필요합니다');
          continue;
        }
        await remove(item.id);
        result.rejected.push({ label: item.label, error: data.error ?? '저장할 수 없는 입력' });
        continue;
      }

      await markFailed(item, `서버 오류 (${res.status})`);
    } catch {
      await markFailed(item, '네트워크 연결 없음');
    }
  }

  result.remaining = (await listPending()).length;
  return result;
}

/** 서버에 붙일 수 있는지 가볍게 확인 (navigator.onLine 은 거짓 양성이 많다) */
export async function reachable(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // 구형 사파리 폴백
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4000-8000-${Math.random()
    .toString(16)
    .slice(2, 14)}`;
}
