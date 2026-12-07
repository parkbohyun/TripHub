'use client';

import { useEffect, useState } from 'react';
import { formatAmount } from '@/lib/money';
import { Button } from './ui';

interface Preview {
  tripsToDelete: { id: string; name: string }[];
  tripsToLeave: { id: string; name: string; keepsName: boolean }[];
  blockedTrips: { id: string; name: string }[];
  unsettledTrips: { id: string; name: string; net: number; baseCurrency: string }[];
  hasPayoutAccount: boolean;
  devices: number;
}

/**
 * 계정 삭제.
 *
 * **무엇이 사라지는지 먼저 보여준다.** "정말 삭제할까요?" 만 묻고 지우면 사용자는
 * 무엇을 잃는지 모른 채 확인을 누른다. 이 앱에서는 특히 두 가지가 직관과 다르다.
 *  - 나 혼자인 여행은 **통째로** 사라진다.
 *  - 남의 정산표에는 **여행 내 표시명이 남는다** — 지우면 그 사람의 계산 근거가 깨진다.
 *
 * 총무가 나뿐인 여행이 있으면 **막는다.** 자동으로 넘기지 않는 이유: 여행 삭제·정산 확정
 * 권한을 동의 없이 남에게 지우는 일이다.
 */
export function DeleteAccount({ nickname }: { nickname: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || preview) return;
    void (async () => {
      try {
        const res = await fetch('/api/me/deletion', { cache: 'no-store' });
        if (res.ok) setPreview((await res.json()) as Preview);
        else setError('삭제 대상을 불러오지 못했습니다');
      } catch {
        setError('네트워크 상태를 확인해 주세요');
      }
    })();
  }, [open, preview]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/me', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: typed }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '삭제하지 못했습니다');
        return;
      }
      // 세션이 끊겼다. 새로고침이 아니라 완전히 다시 로드해 캐시된 화면까지 버린다.
      window.location.href = '/';
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button
        variant="danger"
        block
        onClick={() => setOpen(true)}
        // 무게가 필요한 자리라 테두리를 더한다 (`danger` 는 테두리가 기본이 아니다)
        className="border border-(--color-minus)/40"
      >
        계정 삭제
      </Button>
    );
  }

  const blocked = (preview?.blockedTrips.length ?? 0) > 0;

  return (
    <div className="space-y-3">
      <p className="text-meta leading-relaxed">
        계정을 삭제하면 <strong>카카오 연결이 끊기고</strong> 닉네임·프로필 사진·송금받을 계좌·알림
        설정이 지워집니다. <strong>되돌릴 수 없습니다.</strong>
      </p>

      {!preview ? (
        <p className="text-caption text-(--color-ink-soft)">삭제 대상을 확인하는 중…</p>
      ) : (
        <div className="space-y-2">
          {blocked && (
            <Box tone="warn">
              <p className="font-medium">먼저 총무를 넘겨주세요</p>
              <p className="pt-0.5 leading-relaxed">
                아래 여행은 다른 멤버가 있는데 총무가 나뿐입니다. 그대로 지우면 정산 확정·여행
                삭제를 할 사람이 없어집니다.
              </p>
              <ul className="pt-1.5">
                {preview.blockedTrips.map((t) => (
                  <li key={t.id}>· {t.name}</li>
                ))}
              </ul>
              <p className="pt-1.5 leading-relaxed text-(--color-ink-soft)">
                각 여행 → 관리 → 멤버에서 <strong>총무 넘기기</strong>
              </p>
            </Box>
          )}

          {preview.tripsToDelete.length > 0 && (
            <Box tone="danger">
              <p className="font-medium">
                통째로 사라지는 여행 {preview.tripsToDelete.length}건
              </p>
              <p className="pt-0.5 leading-relaxed">
                나 혼자인 여행입니다. 일정·지출·정산이 함께 지워집니다.
              </p>
              <ul className="pt-1.5">
                {preview.tripsToDelete.map((t) => (
                  <li key={t.id}>· {t.name}</li>
                ))}
              </ul>
            </Box>
          )}

          {preview.tripsToLeave.length > 0 && (
            <Box>
              <p className="font-medium">남는 여행 {preview.tripsToLeave.length}건</p>
              <p className="pt-0.5 leading-relaxed">
                다른 멤버가 있어 여행은 그대로 남습니다. 내가 입력한 지출과 정산 금액도{' '}
                <strong>남습니다</strong> — 지우면 다른 멤버의 정산 계산이 깨집니다.
              </p>
              <ul className="pt-1.5">
                {preview.tripsToLeave.map((t) => (
                  <li key={t.id}>
                    · {t.name}
                    {t.keepsName && (
                      <span className="text-(--color-ink-soft)"> — 표시명이 남습니다</span>
                    )}
                  </li>
                ))}
              </ul>
            </Box>
          )}

          {preview.unsettledTrips.length > 0 && (
            <Box tone="warn">
              <p className="font-medium">아직 오가야 할 돈이 있습니다</p>
              <ul className="pt-1">
                {preview.unsettledTrips.map((t) => (
                  <li key={t.id}>
                    · {t.name} — {t.net > 0 ? '받을 돈 ' : '보낼 돈 '}
                    {formatAmount(Math.abs(t.net), t.baseCurrency)}
                  </li>
                ))}
              </ul>
              <p className="pt-1.5 leading-relaxed">
                계정을 지워도 이 기록은 남습니다. 삭제를 막지는 않지만, 정산을 먼저 마무리하는
                편이 서로에게 낫습니다.
              </p>
            </Box>
          )}

          <p className="text-caption leading-relaxed text-(--color-ink-soft)">
            {[
              preview.hasPayoutAccount ? '등록한 계좌 삭제' : null,
              preview.devices > 0 ? `알림 기기 ${preview.devices}대 해제` : null,
              '모든 기기 로그아웃',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      )}

      {!blocked && preview && (
        <label className="block space-y-1.5">
          <span className="text-caption text-(--color-ink-soft)">
            확인을 위해 닉네임 <strong>{nickname}</strong> 을 그대로 입력해 주세요
          </span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={nickname}
            autoComplete="off"
            className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-minus)"
          />
        </label>
      )}

      {error && <p className="text-meta text-(--color-minus)">{error}</p>}

      <div className="flex gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setTyped('');
            setError(null);
          }}
        >
          취소
        </Button>
        <Button
          variant="danger-solid"
          state={busy ? 'loading' : 'idle'}
          loadingLabel="삭제 중…"
          disabled={blocked || !preview || typed.trim() !== nickname.trim()}
          onClick={() => void submit()}
          className="flex-1"
        >
          계정 영구 삭제
        </Button>
      </div>
    </div>
  );
}

function Box({
  children,
  tone = 'plain',
}: {
  children: React.ReactNode;
  tone?: 'plain' | 'warn' | 'danger';
}) {
  const cls =
    tone === 'danger'
      ? 'border-(--color-minus)/40 bg-(--color-minus)/5'
      : tone === 'warn'
        ? 'border-(--color-line) bg-(--color-brand-soft)'
        : 'border-(--color-line) bg-(--color-muted)';
  return (
    <div className={`rounded-(--radius-control) border px-3.5 py-2.5 text-caption leading-relaxed ${cls}`}>
      {children}
    </div>
  );
}
