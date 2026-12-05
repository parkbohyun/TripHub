import { describe, expect, it } from 'vitest';
import { HttpError } from '@/lib/errors';
import { assertUndoable, UNDO_WINDOW_MS } from './undo';

const NOW = 1_700_000_000_000; // 임의의 고정 시각 — 실제 시계에 의존하지 않는다
const at = (msAgo: number) => new Date(NOW - msAgo);

/** 던져진 HttpError 의 status 를 꺼낸다 (아니면 테스트를 실패시킨다) */
function statusOf(fn: () => void): number {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.status;
    throw err;
  }
  throw new Error('예외가 던져지지 않았습니다');
}

describe('assertUndoable', () => {
  it('방금 삭제한 것은 되돌릴 수 있다', () => {
    expect(() => assertUndoable(at(0), '삭제된 일정', NOW)).not.toThrow();
  });

  it('창 안이면 되돌릴 수 있다', () => {
    expect(() => assertUndoable(at(UNDO_WINDOW_MS - 1), '삭제된 일정', NOW)).not.toThrow();
  });

  it('창 경계는 포함한다 — 정확히 창 끝이면 아직 된다', () => {
    expect(() => assertUndoable(at(UNDO_WINDOW_MS), '삭제된 일정', NOW)).not.toThrow();
  });

  it('창을 넘기면 409 다 (요청은 옳지만 지금은 할 수 없다)', () => {
    expect(statusOf(() => assertUndoable(at(UNDO_WINDOW_MS + 1), '삭제된 일정', NOW))).toBe(409);
  });

  /**
   * 삭제되지 않은 것을 404 로 두는 게 중요하다. 성공으로 처리하면 스낵바가 되돌렸다고
   * 거짓말을 하고, 400 으로 두면 "요청이 잘못됐다" 는 다른 뜻이 된다.
   */
  it('애초에 삭제되지 않았으면 404 다', () => {
    expect(statusOf(() => assertUndoable(null, '삭제된 일정', NOW))).toBe(404);
  });

  it('404 문구에 무엇을 못 찾았는지 적는다', () => {
    try {
      assertUndoable(null, '삭제된 지출', NOW);
    } catch (err) {
      expect((err as Error).message).toContain('삭제된 지출');
    }
  });

  /** 시계가 뒤로 간 경우(NTP 보정 등) 되돌리기를 막지 않는다 — 음수 경과는 창 안이다 */
  it('삭제 시각이 미래로 기록돼 있어도 막지 않는다', () => {
    expect(() => assertUndoable(new Date(NOW + 5_000), '삭제된 일정', NOW)).not.toThrow();
  });
});
