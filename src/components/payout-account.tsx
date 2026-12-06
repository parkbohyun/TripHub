'use client';

import { useEffect, useState } from 'react';
import { isValidAccountNo, normalizeAccountNo, TOSS_BANKS } from '@/lib/toss';
import { Button } from './ui';

interface Account {
  bankName: string;
  accountNo: string;
}

/** 목록에 없는 은행을 쓰는 사람이 반드시 있다 — 직접 입력을 막으면 그 사람은 기능을 못 쓴다 */
const CUSTOM = '__custom__';

/**
 * 송금받을 계좌 등록.
 *
 * 왜 계정 설정에 있나: 계좌는 사람에게 딸린 값이다. 여행마다 다시 입력하게 하면 아무도 안 채운다.
 * 대신 **참여하는 모든 여행에서 보일 수 있다**는 사실을 화면에 적어둔다 — 개인 금융정보를
 * 어디까지 노출하는지는 사용자가 알고 결정해야 한다.
 *
 * 은행명은 토스 딥링크에 **그대로** 실린다. 그런데 토스가 받는 은행명 목록은 공표된 게 없어서
 * 우리가 확신할 수 없다. 그래서 ① 목록 + 직접 입력을 함께 두고, ② 저장 후 어떤 값이 링크에
 * 들어가는지 그대로 보여준다. 안 열리면 사용자가 은행명을 바꿔볼 수 있어야 한다.
 */
export function PayoutAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [bankChoice, setBankChoice] = useState<string>('');
  const [customBank, setCustomBank] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/me/payout', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { account: Account | null };
          if (data.account) {
            setAccount(data.account);
            const known = (TOSS_BANKS as readonly string[]).includes(data.account.bankName);
            setBankChoice(known ? data.account.bankName : CUSTOM);
            if (!known) setCustomBank(data.account.bankName);
            setAccountNo(data.account.accountNo);
          }
        } else {
          setError('계좌 정보를 불러오지 못했습니다');
        }
      } catch {
        setError('네트워크 상태를 확인해 주세요');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const bankName = bankChoice === CUSTOM ? customBank.trim() : bankChoice;
  const digits = normalizeAccountNo(accountNo);
  const ready = bankName.length > 0 && isValidAccountNo(digits);
  const dirty = bankName !== (account?.bankName ?? '') || digits !== (account?.accountNo ?? '');

  async function save(next: Account | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/me/payout', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          next === null
            ? { bankName: null, accountNo: null }
            : { bankName: next.bankName, accountNo: next.accountNo },
        ),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      const data = (await res.json()) as { account: Account | null };
      setAccount(data.account);
      if (data.account === null) {
        setBankChoice('');
        setCustomBank('');
        setAccountNo('');
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="text-caption text-(--color-ink-soft)">계좌 정보를 불러오는 중…</p>;
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">은행</span>
        <select
          value={bankChoice}
          onChange={(e) => setBankChoice(e.target.value)}
          className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-brand)"
        >
          <option value="">선택해 주세요</option>
          {TOSS_BANKS.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
          <option value={CUSTOM}>목록에 없음 (직접 입력)</option>
        </select>
      </label>

      {bankChoice === CUSTOM && (
        <label className="block space-y-1.5">
          <span className="text-caption font-medium text-(--color-ink-soft)">은행명 직접 입력</span>
          <input
            value={customBank}
            onChange={(e) => setCustomBank(e.target.value)}
            maxLength={20}
            placeholder="예) 광주은행"
            className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-brand)"
          />
          <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
            토스 앱에서 계좌를 고를 때 보이는 이름과 같게 적어 주세요.
          </span>
        </label>
      )}

      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">계좌번호</span>
        <input
          value={accountNo}
          onChange={(e) => setAccountNo(e.target.value)}
          inputMode="numeric"
          autoComplete="off"
          maxLength={40}
          placeholder="3333-01-1234567"
          className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input tabular-nums outline-none focus:border-(--color-brand)"
        />
        <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
          하이픈은 넣어도 됩니다 — 저장할 때 숫자만 남깁니다
          {digits.length > 0 && ` (지금 ${digits.length}자리)`}.
        </span>
      </label>

      {/* 무엇이 링크에 들어가는지 그대로 보여준다 — 안 열리면 여기를 보고 은행명을 고칠 수 있다 */}
      {ready && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed break-all text-(--color-ink-soft)">
          송금 링크에 이렇게 들어갑니다
          <br />
          <span className="font-medium">
            bank={bankName} · accountNo={digits}
          </span>
        </p>
      )}

      {error && <p className="text-meta text-(--color-minus)">{error}</p>}

      <div className="flex gap-2">
        <Button
          variant="primary"
          state={busy ? 'loading' : saved ? 'success' : 'idle'}
          loadingLabel="저장 중…"
          disabled={!ready || !dirty}
          onClick={() => save({ bankName, accountNo: digits })}
          className="flex-1"
        >
          {saved ? '저장됨 ✓' : account ? '변경' : '등록'}
        </Button>
        {account && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (confirm('등록한 계좌를 지울까요? 멤버에게 더 이상 보이지 않습니다.')) {
                void save(null);
              }
            }}
          >
            삭제
          </Button>
        )}
      </div>

      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        등록하면 <strong>같은 여행 멤버 중 나에게 돈을 보낼 사람</strong>에게 계좌가 보이고,
        그 사람 화면에 [토스로 보내기] 버튼이 생깁니다. 정산 요약 공유 텍스트나 카카오톡
        메시지에는 <strong>들어가지 않습니다.</strong> 비워두면 이 기능만 꺼지고 정산은 그대로
        됩니다.
      </p>
    </div>
  );
}
