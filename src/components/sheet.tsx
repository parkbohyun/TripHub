'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon } from './icons';
import { Button } from './ui';

/** 들어올 때보다 나갈 때가 빠르다 — 사용자는 이미 결정을 내렸고, 그 결과를 기다리게 하지 않는다. */
const ENTER_MS = 320;
const EXIT_MS = 240;

/**
 * 하단에서 올라오는 바텀시트. 모바일에서 폼을 띄우는 기본 수단이다.
 *
 * **전에는 올라오지 않았다.** 주석에는 "하단에서 올라오는" 이라고 적혀 있었는데
 * 애니메이션이 한 줄도 없어서 그냥 나타났다. 화면 절반을 덮는 것이 예고 없이 나타나면
 * 어디서 왔는지 알 수 없고, 닫을 때도 사라진 건지 다른 화면으로 넘어간 건지 알 수 없다.
 *
 * 모션 말고도 모달의 기본이 빠져 있었다:
 *  - `role="dialog"`/`aria-modal` 이 없어 스크린리더에는 그냥 또 하나의 div 였다
 *  - `Escape` 로 닫히지 않았다
 *  - 포커스가 시트 밖으로 샜다 (탭이 뒤쪽 화면의 버튼으로 넘어갔다)
 *  - 뒤 화면이 같이 스크롤됐다
 *
 * ## 닫히는 모션을 위해 상태를 안에 둔다
 *
 * 호출부는 전부 `{open && <Sheet onClose={…} />}` 모양이다. 그대로 두면 `open` 이
 * false 가 되는 순간 DOM 에서 빠져 나가는 모션을 보여줄 수 없다. 그래서 **닫기 요청을
 * 가로채** 애니메이션을 먼저 돌리고 끝난 뒤에 `onClose` 를 부른다. 호출부는 바뀌지 않는다.
 */
export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const closingRef = useRef(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  /** 닫기 요청. 두 번 눌러도 한 번만 닫힌다. */
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setOpen(false);
    setTimeout(onClose, EXIT_MS);
  }, [onClose]);

  /**
   * 들어오는 모션. 마운트 직후 **한 프레임을 건너뛰고** 상태를 바꾼다 —
   * 같은 프레임에 바꾸면 브라우저가 시작값을 그린 적이 없어 전환이 통째로 생략된다.
   */
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  /** 뒤 화면이 같이 스크롤되지 않게 잠근다 */
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  /** 열리면 시트로 포커스를 옮긴다 — 안 그러면 스크린리더는 뒤 화면을 계속 읽는다 */
  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  /**
   * `Escape` 로 닫고, `Tab` 은 시트 안에서만 돌게 가둔다.
   *
   * 가두지 않으면 탭이 뒤쪽 화면의 버튼으로 넘어간다 — 보이지 않는 곳에 포커스가
   * 가 있으면 키보드·스위치 사용자는 자기가 어디 있는지 알 수 없다.
   */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [requestClose]);

  return (
    <div
      className={`fixed inset-0 z-30 flex items-end justify-center bg-(--color-scrim) transition-opacity duration-200 ease-(--ease-out) ${
        open ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* 바깥을 눌러도 닫힌다 */}
      <button type="button" className="absolute inset-0" aria-label="닫기" onClick={requestClose} />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ transitionDuration: `${open ? ENTER_MS : EXIT_MS}ms` }}
        /**
         * `translate-y-full` 은 **자기 높이만큼** 내린다 — 시트 높이가 내용에 따라
         * 달라져도 항상 화면 밖에서 시작한다. 픽셀로 적으면 긴 시트에서 어긋난다.
         *
         * 움직이는 것은 `transform` 과 `opacity` 뿐이다. 둘은 합성 단계에서만 처리돼
         * 레이아웃을 다시 계산하지 않는다.
         *
         * `motion-reduce:` — 모션 줄이기를 켠 사람에게는 **위치 이동을 없애고 투명도만**
         * 남긴다. 0 으로 만들지 않는 이유: 그러면 시트가 다시 "예고 없이 나타나는 것" 이
         * 되고, 그게 이 변경이 고치려던 문제다.
         */
        className={`relative w-full max-w-md rounded-t-3xl bg-(--color-card) p-5 pb-8 shadow-(--shadow-pop) outline-none transition-transform ease-(--ease-drawer) motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full motion-reduce:translate-y-0'
        }`}
      >
        <div className="flex items-center justify-between pb-4">
          <h2 id={titleId} className="text-title font-semibold">
            {title}
          </h2>
          <Button variant="ghost" size="sm" onClick={requestClose} aria-label="닫기">
            <Icon name="close" size={18} />
          </Button>
        </div>
        <div className="max-h-[70dvh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
