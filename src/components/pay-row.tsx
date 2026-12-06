'use client';

import { useState } from 'react';
import { formatAmount } from '@/lib/money';
import { copy } from '@/lib/share';
import { accountLabel, isTossSupported, type PayoutAccount, tossSendUrl } from '@/lib/toss';
import { Button } from './ui';

/**
 * 돈 보내기 한 줄 — **토스 링크 + 계좌 복사 + 돌아왔을 때 확인.**
 *
 * 정산 화면(`settle-board.tsx`)에 있던 것을 그대로 옮겼다. 회비 모으기도 같은 동작이
 * 필요한데, 복사하면 아래 두 판단이 두 벌이 되고 한쪽만 고치게 된다.
 *
 * ## 1. 토스 링크는 **항상 실패할 수 있다**
 *
 * 스킴(`supertoss://`)은 토스가 공개한 API 가 아니고, PC 에서는 아무 일도 일어나지
 * 않으며, 앱이 없으면 열리지 않는다. 게다가 브라우저는 스킴 실패를 알려주지 않으므로
 * **감지할 방법이 없다.** → 그래서 계좌 복사를 늘 같이 노출한다. 링크가 죽어도 송금은
 * 굴러간다.
 *
 * ## 2. 자동으로 "보냈어요" 로 바꾸지 않는다
 *
 * 토스는 이체 완료를 우리에게 알려주지 않는다. 앱만 열고 취소했는데 장부에 "보냄" 이
 * 남으면 그건 우리가 만들어낸 거짓 기록이다. 돌아왔을 때 **물어보고**, 사용자가 누를
 * 때만 바꾼다.
 */
export function PayRow({
  toName,
  account,
  holderName,
  amount,
  currency,
  onMarkSent,
  missingHint,
  askLabel,
}: {
  /** 받는 쪽 표시 이름 (사람 이름 또는 모임통장 이름) */
  toName: string;
  account: PayoutAccount | undefined;
  /**
   * 예금주. **모임통장에서 특히 중요하다** — 통장 이름이 사람 이름과 다를 수 있고
   * (`○○산악회`), 토스에서 보이는 이름과 화면이 다르면 보내는 사람이 거기서 멈춘다.
   * 받는 쪽 이름과 같으면 줄이 중복되므로 넘기지 않아도 된다.
   */
  holderName?: string;
  amount: number;
  currency: string;
  /** 확정된 송금·회비에만 있다. 미확정 계산에는 바꿀 상태가 없다. */
  onMarkSent?: () => void;
  /** 계좌가 없을 때 보여줄 안내. 화면마다 다음 할 일이 달라서 주입받는다. */
  missingHint?: string;
  /**
   * 확인 질문의 앞부분 (예: `철수님에게`, `모임통장으로`).
   *
   * 왜 문구를 통째로 받는가: 한국어 조사가 받는 쪽에 따라 달라진다 —
   * 사람은 "철수님에게", 통장은 "모임통장으로" 다. `toName` 에 조사를 붙이는
   * 방식으로는 둘을 같이 맞출 수 없다. 기본값은 사람 기준이라 정산 화면은
   * 넘기지 않아도 지금과 같은 문장이 나온다.
   */
  askLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(false);
  const url = tossSendUrl({ account, amountMinor: amount, currency });

  if (!account) {
    return (
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        {missingHint ??
          `${toName}님이 계좌를 등록하지 않았습니다. 설정 → 송금받을 계좌에 등록하면 여기에 [토스로 보내기] 가 생깁니다.`}
      </p>
    );
  }

  async function onCopy(digits: string) {
    const result = await copy(digits);
    if (result === 'copied') {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  /**
   * 앱으로 넘어갔다가 **돌아왔을 때만** 물어본다.
   * PC 처럼 아무 일도 안 일어난 경우에는 화면이 숨겨지지 않으므로 질문도 뜨지 않는다.
   */
  function watchReturn() {
    if (!onMarkSent) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      setAsked(true);
    };
    document.addEventListener('visibilitychange', onVisible);
  }

  return (
    <div className="space-y-2">
      <p className="text-caption break-all text-(--color-ink-soft)">
        {accountLabel(account)}
        {holderName && holderName !== toName && (
          <>
            {' · 예금주 '}
            <strong className="font-medium">{holderName}</strong>
          </>
        )}
      </p>

      <div className="flex gap-2">
        {url ? (
          // 자바스크립트 이동이 아니라 진짜 링크를 쓴다 — PWA·사파리에서 제스처가 유지된다
          <a
            href={url}
            onClick={watchReturn}
            className="flex-1 rounded-(--radius-control) bg-[#3182F6] px-3 py-2.5 text-center text-meta font-semibold text-white"
          >
            토스로 {formatAmount(amount, currency)}원 보내기
          </a>
        ) : null}
        <Button
          onClick={() => void onCopy(account.accountNo)}
          // 복사됐다는 신호를 버튼 자리에서 준다 — 토스를 쓰지 않는 사람의 주 경로다
          state={copied ? 'success' : 'idle'}
          className={`py-2.5 text-meta ${url ? '' : 'flex-1'}`}
        >
          {copied ? '복사됨 ✓' : '계좌 복사'}
        </Button>
      </div>

      {!isTossSupported(currency) && (
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          토스 송금 링크는 원화만 지원합니다. 계좌를 복사해 은행 앱에서 보내 주세요.
        </p>
      )}

      {asked && onMarkSent && (
        <div className="rounded-(--radius-control) bg-(--color-muted) px-3 py-2.5">
          <p className="pb-2 text-caption">
            {askLabel ?? `${toName}님에게`} {formatAmount(amount, currency)}원을 보내셨어요?
          </p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setAsked(false);
                onMarkSent();
              }}
              className="flex-1 text-caption"
            >
              보냈어요로 표시
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAsked(false)} className="text-caption">
              아직요
            </Button>
          </div>
          <p className="pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
            토스는 이체 결과를 알려주지 않아서 직접 확인해야 합니다.
          </p>
        </div>
      )}
    </div>
  );
}
