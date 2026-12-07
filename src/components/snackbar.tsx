'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui';

/**
 * 하단 스낵바 — 되돌리기 전용이 아니라 "방금 무슨 일이 있었는지" 를 알리는 공통 자리.
 *
 * **왜 `confirm()` 대신 이것인가**: 삭제할 때마다 "정말 삭제할까요?" 를 띄우면 사용자는
 * 내용을 읽지 않고 확인을 누르는 습관이 든다. 그러면 대화상자는 실수를 막지 못하면서
 * 모든 정상 삭제를 한 번씩 더 느리게 만든다. 삭제를 **바로 실행하고 되돌릴 기회를 주는**
 * 쪽이 실수에도 강하고 평소에도 빠르다.
 *
 * 4초인 이유: 글을 읽고(약 2초) 손을 움직여 누를 시간(약 1.5초)의 합이다. 더 짧으면
 * 되돌리기를 보기만 하고 놓치고, 더 길면 화면 하단을 계속 가린다.
 */
const DURATION_MS = 4000;

/**
 * 들어오고 나가는 시간.
 *
 * **keyframes 가 아니라 transition 으로** 움직인다. 스낵바는 빠르게 연달아 뜰 수 있는데
 * (목록에서 세 개를 연속으로 지우는 식), keyframes 는 다시 트리거되면 **처음부터** 다시
 * 시작해서 화면이 튄다. transition 은 지금 위치에서 새 목표로 이어 간다.
 */
const ENTER_MS = 260;
const EXIT_MS = 200;

interface Snack {
  id: number;
  message: string;
  /** 되돌리기 동작. 없으면 알림만 띄운다. */
  undo?: () => Promise<void> | void;
  tone: 'info' | 'error';
}

interface SnackbarApi {
  /** 알림만 */
  notify: (message: string, tone?: 'info' | 'error') => void;
  /** 되돌리기 버튼이 붙은 알림 */
  notifyUndo: (message: string, undo: () => Promise<void> | void) => void;
}

const Ctx = createContext<SnackbarApi | null>(null);

/**
 * 스낵바를 쓰려면 이 훅을 부른다. Provider 밖에서 부르면 **조용히 아무 일도 하지 않는다** —
 * 예외를 던지면 스낵바 하나 때문에 화면 전체가 죽는다. 알림은 보조 기능이다.
 */
export function useSnackbar(): SnackbarApi {
  return useContext(Ctx) ?? NOOP;
}

const NOOP: SnackbarApi = { notify: () => {}, notifyUndo: () => {} };

/**
 * "지우고 되돌릴 기회를 준다" 를 한 곳에 모아둔 훅.
 *
 * 화면마다 손으로 적으면 어디선가 `router.refresh()` 를 빼먹거나 실패를 `alert` 로 띄우게
 * 된다(실제로 그랬다). 삭제 경로는 전부 모양이 같으므로 — DELETE → 새로고침 → 되돌리기 —
 * 여기서 한 번만 맞춘다.
 *
 * 되돌리기가 서버에서 거절되면(창이 지났거나 권한이 없으면) 스낵바가 **실패를 알린다.**
 * 조용히 닫으면 사용자는 되돌려진 줄 알고 화면을 떠난다.
 */
export function useUndoableDelete(): (opts: {
  /** DELETE 를 보낼 주소 */
  deleteUrl: string;
  /** 되돌리기가 POST 할 주소 */
  restoreUrl: string;
  /** 스낵바에 적을 문구 (예: `"저녁" 일정을 삭제했습니다`) */
  message: string;
}) => Promise<boolean> {
  const router = useRouter();
  const { notify, notifyUndo } = useSnackbar();

  return useCallback(
    async ({ deleteUrl, restoreUrl, message }) => {
      let res: Response;
      try {
        res = await fetch(deleteUrl, { method: 'DELETE' });
      } catch {
        notify('네트워크 상태를 확인해 주세요', 'error');
        return false;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        notify(data.error ?? '삭제하지 못했습니다', 'error');
        return false;
      }

      router.refresh();
      notifyUndo(message, async () => {
        const undo = await fetch(restoreUrl, { method: 'POST' });
        if (!undo.ok) {
          const data = (await undo.json().catch(() => ({}))) as { error?: string };
          // 던지면 Provider 가 "되돌리지 못했습니다" 로 바꿔 띄운다
          throw new Error(data.error ?? '되돌리지 못했습니다');
        }
        router.refresh();
      });
      return true;
    },
    [notify, notifyUndo, router],
  );
}

export function SnackbarProvider({ children }: { children: React.ReactNode }) {
  /**
   * 한 번에 **하나만** 띄운다. 여러 개를 쌓으면 하단 탭바까지 올라와 화면을 가리고,
   * 어느 되돌리기가 무엇에 대한 것인지 알 수 없게 된다. 새 알림이 오면 이전 것을 밀어낸다
   * (밀려난 삭제는 그대로 확정된다 — 되돌릴 기회를 못 본 셈이지만, 사용자가 그 사이에
   * 다른 동작을 했다는 뜻이므로 되돌릴 의사가 없었다고 보는 편이 맞다).
   */
  const [snack, setSnack] = useState<Snack | null>(null);
  /**
   * 화면에 떠 있는 상태인가. `snack` 과 **따로** 둔다 — 내용이 사라진 뒤에도 나가는
   * 모션이 끝날 때까지는 그려져 있어야 하기 때문이다.
   */
  const [shown, setShown] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  /** 내려보낸다. 모션이 끝난 뒤에 내용을 비운다 — 글자가 먼저 사라지면 빈 상자가 내려간다. */
  const hide = useCallback((id: number) => {
    setShown((wasShown) => {
      if (!wasShown) return wasShown;
      if (exitTimer.current) clearTimeout(exitTimer.current);
      exitTimer.current = setTimeout(() => {
        // 그 사이 새 스낵바가 떴다면 이건 이미 밀려난 것이다 — 남의 것을 지우지 않는다
        setSnack((cur) => (cur?.id === id ? null : cur));
      }, EXIT_MS);
      return false;
    });
  }, []);

  const show = useCallback(
    (next: Omit<Snack, 'id'>) => {
      clearTimer();
      if (exitTimer.current) clearTimeout(exitTimer.current);
      const id = (seq.current += 1);
      setUndoing(false);
      setSnack({ ...next, id });
      /**
       * 이미 떠 있으면 **다시 올리지 않는다.** 내용만 바뀌고 자리는 그대로다 —
       * 연속 삭제에서 매번 내려갔다 올라오면 읽을 수가 없다.
       */
      setShown(true);
      timer.current = setTimeout(() => hide(id), DURATION_MS);
    },
    [hide],
  );

  // 화면을 떠날 때 타이머를 남기지 않는다
  useEffect(
    () => () => {
      clearTimer();
      if (exitTimer.current) clearTimeout(exitTimer.current);
    },
    [],
  );

  /**
   * **context 값을 반드시 메모한다.**
   *
   * 이 Provider 는 루트에서 앱 전체를 감싼다. 객체 리터럴을 그대로 내려보내면 스낵바가
   * 뜨고 질 때마다(= 이 컴포넌트가 리렌더될 때마다) context 값이 새 객체가 되고,
   * `useSnackbar()` 를 쓰는 **모든 화면이 함께 리렌더**된다. 삭제 한 번에 지도·목록이
   * 전부 다시 그려지는 셈이다. `show` 가 안정적이므로 값도 안정적으로 둘 수 있다.
   */
  const api = useMemo<SnackbarApi>(
    () => ({
      notify: (message, tone = 'info') => show({ message, tone }),
      notifyUndo: (message, undo) => show({ message, undo, tone: 'info' }),
    }),
    [show],
  );

  async function runUndo() {
    if (!snack?.undo || undoing) return;
    setUndoing(true);
    clearTimer();
    try {
      await snack.undo();
      hide(snack.id);
    } catch (err) {
      // 되돌리기가 실패하면 **조용히 닫지 않는다.** 지워진 채로 남았다는 사실을 알려야 한다.
      // 서버가 이유를 줬으면 그걸 그대로 보여준다 ("되돌릴 수 있는 시간이 지났습니다" 등) —
      // 뭉개서 "되돌리지 못했습니다" 만 띄우면 다시 눌러야 하는지 알 수 없다.
      const reason = err instanceof Error && err.message ? err.message : '되돌리지 못했습니다';
      show({ message: reason, tone: 'error' });
    }
  }

  return (
    <Ctx.Provider value={api}>
      {children}
      {/*
        **항상 그려 둔다.** 두 가지 이유가 있다.

        ① 모션: 조건부로 그리면 마운트되는 순간 이미 최종 위치라 들어오는 전환이 생략된다.
        ② 접근성: `aria-live` 영역은 **내용이 들어오기 전부터 DOM 에 있어야** 보조기기가
           변화를 안정적으로 읽는다. 알림과 함께 영역이 생기면 놓치는 경우가 있다.
      */}
      <div
        // `polite` — 되돌리기는 급하지만 스크린리더 사용자의 현재 읽기를 끊을 정도는 아니다
        role="status"
        aria-live="polite"
        /**
         * 하단 탭바(`h-[env(safe-area-inset-bottom)]` + 약 56px) 위에 띄운다.
         * 탭바와 겹치면 되돌리기를 누르려다 탭을 눌러 화면이 바뀐다.
         *
         * `translate-y-full` 은 **자기 높이만큼** 내린다 — 문구가 두 줄이 되어 높이가
         * 달라져도 항상 화면 밖에서 시작한다.
         *
         * `motion-reduce:` — 모션 줄이기를 켠 사람에게는 위치 이동 없이 투명도만 쓴다.
         */
        style={{ transitionDuration: `${shown ? ENTER_MS : EXIT_MS}ms` }}
        className={`fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-30 flex justify-center px-3 transition-[transform,opacity] ease-(--ease-out) ${
          shown
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-full opacity-0 motion-reduce:translate-y-0'
        }`}
      >
        {/*
          배경을 **반전시키지 않는다**(Material 식 검은 스낵바). 반전하면 다크 모드에서
          바탕이 거의 흰색이 되는데, 되돌리기 글자는 밝은 브랜드색이라 대비가 무너진다.
          앱의 다른 표면과 같은 토큰을 쓰고 떠 있다는 느낌은 그림자로만 준다.
        */}
        {snack && (
          <div className="flex w-full max-w-md items-center gap-3 rounded-(--radius-control) border border-(--color-line) bg-(--color-card) px-4 py-3 shadow-(--shadow-pop)">
            <p
              className={`flex-1 text-meta leading-snug ${
                snack.tone === 'error' ? 'text-(--color-minus)' : ''
              }`}
            >
              {snack.message}
            </p>
            {snack.undo && (
              <Button
                variant="primary"
                size="sm"
                state={undoing ? 'loading' : 'idle'}
                loadingLabel="되돌리는 중…"
                onClick={runUndo}
              >
                되돌리기
              </Button>
            )}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
