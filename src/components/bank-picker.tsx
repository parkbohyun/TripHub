'use client';

import { useEffect, useRef, useState } from 'react';
import { TOSS_BANK_GROUPS, TOSS_BANKS } from '@/lib/toss';
import { Icon } from './icons';
import { Sheet } from './sheet';
import { Avatar, Button, FOCUS_RING, INPUT_CLASS } from './ui';

/**
 * 은행 선택 — **트리거 한 줄 + 검색 시트.**
 *
 * ## 전에 무엇이 문제였나
 *
 * 모임통장 쪽은 30개 은행을 전부 칩으로 펼쳐 놓았다. `Button size="sm"` 은 터치 타깃
 * 때문에 44px 이라, 390px 폭에서 **7~8줄 · 350px 이상의 회색 벽**이 됐다. 문제가 다섯 겹이다:
 *
 *  1. 검색이 없다 — 30개 중 하나를 찾는 유일한 방법이 눈으로 훑는 것이다
 *  2. 순서에 규칙이 없다 — '광주' 를 찾으려면 전부 읽어야 한다
 *  3. 묶음이 없다 — 시중은행 6개와 증권사 8개가 같은 평면에 섞여 있다
 *  4. 고른 것이 안 보인다 — 7줄 중 어딘가 하나가 선택 상태다
 *  5. **폼의 위계를 뒤집는다** — 통장 이름·계좌번호·예금주가 각각 한 줄인데
 *     은행 하나가 폼 전체보다 컸다. 가장 덜 중요한 항목이 가장 컸다
 *
 * 그리고 같은 일을 하는 UI 가 두 벌이었다: 개인 계좌(`payout-account.tsx`)는 네이티브
 * `<select>` 였다. 같은 데이터로 같은 일을 하는데 패턴이 완전히 달랐다. **이제 둘 다 이걸 쓴다.**
 *
 * ## 결정들
 *
 * - **트리거는 다른 입력칸과 같은 높이·같은 테두리**(`INPUT_CLASS`)다. 은행이 계좌번호와
 *   같은 무게가 되면서 위계 역전이 풀린다.
 * - **시트는 이미 있는 `Sheet` 를 쓴다.** 두 번째 모달 패턴을 들이면 이 앱의 시트가 가진
 *   하나의 느낌이 깨진다. 진입 모션도 그대로 쓴다 — 새 타이밍을 만들지 않는다.
 * - **검색 결과에 stagger 를 넣지 않는다.** 타이핑할 때마다 다시 재생되면 목록이
 *   깜빡이는 것으로 읽힌다.
 * - **은행 로고를 쓰지 않는다.** 30개 타사 상표를 번들에 넣는 것은 라이선스 문제이고
 *   (`DESIGN.md` §1 "타사 브랜드 가이드가 값을 정한다"), 오프라인 캐시도 커진다.
 *   대신 이름 첫 글자 모노그램을 쓴다 — `Avatar` 를 그대로 가져다 쓰는 이유는 그게 이미
 *   "이름 → 첫 글자 + 고정 색" 을 하는 **하나뿐인 구현**이고, 명도를 고정해 둔 덕에
 *   어떤 글자가 와도 흰 글자가 같은 무게로 읽히는 것을 `contrast.test.ts` 가 360색 전부에서
 *   확인해 두었기 때문이다. 같은 일을 하는 두 번째 구현을 만들 이유가 없다.
 * - **직접 입력은 목록 맨 아래**, 구분선 뒤에 둔다. `toss.ts` 가 "검증된 목록이 아니다" 라고
 *   적고 있으니 탈출구는 반드시 남기되, **찾다 실패한 다음 자리**에 있어야 한다.
 */
export function BankPicker({
  value,
  onChange,
  /** 글자 없이 트리거만 있는 자리에서 스크린리더가 읽을 이름 */
  label = '은행',
}: {
  value: string;
  onChange: (next: string) => void;
  label?: string;
}) {
  const known = (TOSS_BANKS as readonly string[]).includes(value);
  const [manual, setManual] = useState(value.length > 0 && !known);
  const [open, setOpen] = useState(false);

  if (manual) {
    return (
      <div className="space-y-1.5">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.slice(0, 20))}
          placeholder="은행명 직접 입력"
          className={INPUT_CLASS}
          aria-label={`${label}명`}
          autoFocus
        />
        <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
          토스 앱에서 계좌를 고를 때 보이는 이름과 같게 적어 주세요.
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setManual(false);
            onChange('');
          }}
          className="text-caption"
        >
          목록에서 고르기
        </Button>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${label} 선택`}
        // 입력칸과 **같은 클래스**를 쓴다. 비슷하게 흉내 내면 한쪽 토큰이 바뀔 때 어긋난다.
        className={`${INPUT_CLASS} flex items-center gap-2.5 text-left ${FOCUS_RING}`}
      >
        {value ? (
          <>
            <Avatar name={value} size={24} />
            <span className="min-w-0 flex-1 truncate">{value}</span>
          </>
        ) : (
          <span className="min-w-0 flex-1 text-(--color-ink-soft)">{label} 선택</span>
        )}
        <Icon name="chevronDown" size={18} className="text-(--color-ink-soft)" />
      </button>

      {open && (
        <BankSheet
          value={value}
          onPick={(bank) => {
            onChange(bank);
            setOpen(false);
          }}
          onManual={() => {
            setOpen(false);
            setManual(true);
            onChange('');
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** 공백은 무시하고 비교한다 — '한국 씨티' 처럼 치는 사람이 있다 */
const normalize = (text: string) => text.replace(/\s+/g, '').toLowerCase();

function BankSheet({
  value,
  onPick,
  onManual,
  onClose,
}: {
  value: string;
  onPick: (bank: string) => void;
  onManual: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);

  /**
   * 열리면 검색칸에 바로 포커스. **한 프레임 미룬다** — `Sheet` 가 마운트 직후 패널로
   * 포커스를 옮기는데(스크린리더가 뒤 화면을 계속 읽지 않게), 자식의 effect 가 먼저 돌아서
   * 그냥 호출하면 패널이 포커스를 도로 가져간다.
   */
  useEffect(() => {
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const q = normalize(query);
  const groups = TOSS_BANK_GROUPS.map((group) => ({
    label: group.label,
    banks: (group.banks as readonly string[]).filter((bank) => normalize(bank).includes(q)),
  })).filter((group) => group.banks.length > 0);

  return (
    <Sheet title="은행 선택" onClose={onClose}>
      <div className="space-y-3">
        <div className="relative">
          <Icon
            name="search"
            size={18}
            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-(--color-ink-soft)"
          />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="은행 이름"
            aria-label="은행 이름으로 찾기"
            className={`${INPUT_CLASS} pl-10`}
          />
        </div>

        {/*
          목록만 스크롤한다. 시트 전체를 스크롤하면 검색칸이 위로 밀려 올라가는데,
          검색은 **치면서 결과를 보는** 것이라 입력칸이 보이는 자리에 있어야 한다.
        */}
        <div className="max-h-[44dvh] overflow-y-auto">
          {groups.length === 0 ? (
            <p className="px-1 py-6 text-center text-caption text-(--color-ink-soft)">
              &lsquo;{query}&rsquo; 와 맞는 은행이 없습니다
            </p>
          ) : (
            groups.map((group) => (
              <section key={group.label}>
                <h3 className="px-1 pt-3 pb-1 text-caption font-medium text-(--color-ink-soft)">
                  {group.label}
                </h3>
                <ul>
                  {group.banks.map((bank) => {
                    const selected = bank === value;
                    return (
                      <li key={bank}>
                        <button
                          type="button"
                          onClick={() => onPick(bank)}
                          aria-pressed={selected}
                          className={`flex min-h-11 w-full items-center gap-2.5 rounded-(--radius-control) px-1 py-2 text-left ${FOCUS_RING} ${
                            selected ? 'font-semibold text-(--color-brand-ink)' : ''
                          }`}
                        >
                          <Avatar name={bank} size={28} />
                          <span className="min-w-0 flex-1 truncate text-body">{bank}</span>
                          {selected && <Icon name="check" size={18} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>

        {/*
          탈출구는 **찾다 실패한 다음 자리**에 둔다. `TOSS_BANKS` 는 토스 화면에서 옮겨적은
          것이지 검증된 목록이 아니다 (`lib/toss.ts`) — 없는 은행을 쓰는 사람이 반드시 있다.
        */}
        <div className="border-t border-(--color-line) pt-2">
          <Button variant="ghost" size="sm" block onClick={onManual} className="text-caption">
            목록에 없어요 (직접 입력)
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
