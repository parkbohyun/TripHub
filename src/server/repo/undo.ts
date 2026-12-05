import { conflict, notFound } from '@/lib/errors';

/**
 * 되돌리기(삭제 취소)의 공통 규칙.
 *
 * 삭제는 전부 soft delete(`deleted_at`)라서 기술적으로는 **언제든** 되살릴 수 있다.
 * 그런데 그렇게 열어두면 "되돌리기" 가 아니라 **무제한 복원** 이라는 다른 기능이 된다 —
 * 몇 달 전에 지운 지출이 확정된 정산에 다시 끼어드는 일을 허용하는 셈이다.
 *
 * 이 경로를 부르는 UI 는 **4초 스낵바 하나뿐**이다. 그래서 창을 그만큼으로 좁힌다.
 * 4초가 아니라 넉넉히 10분인 이유: 스낵바를 누른 순간 네트워크가 끊기거나 앱이
 * 백그라운드로 내려갔다가 돌아오는 경우가 있고, 그건 사용자의 실수가 아니다.
 */
export const UNDO_WINDOW_MS = 10 * 60 * 1000;

/**
 * 되돌릴 수 있는 상태인지 확인한다.
 *
 * - 애초에 삭제되지 않았으면 **404** 다. "되돌릴 것이 없다" 는 사실을 그대로 전한다
 *   (성공으로 처리하면 스낵바가 되돌렸다고 거짓말을 한다).
 * - 창이 지났으면 **409** 다. 요청은 올바른데 지금은 할 수 없다는 뜻이고,
 *   화면은 이 구분을 보고 "되돌릴 수 있는 시간이 지났습니다" 로 안내한다.
 */
export function assertUndoable(
  deletedAt: Date | null,
  label: string,
  /** 시각을 인자로 받는다 — 테스트가 실제 시계에 의존하지 않게 (`attempt-limit.ts` 와 같은 방식) */
  now = Date.now(),
): void {
  if (deletedAt == null) throw notFound(`${label}을 찾을 수 없습니다`);
  if (now - deletedAt.getTime() > UNDO_WINDOW_MS) {
    throw conflict('되돌릴 수 있는 시간이 지났습니다');
  }
}
