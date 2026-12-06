'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui';

type Phase =
  | { kind: 'ready' }
  | { kind: 'done'; email: string }
  /** 실패 — `retry` 가 참이면 "다시 받기" 가 할 일로 남는다 */
  | { kind: 'failed'; message: string; retry: boolean };

/**
 * 확인 버튼.
 *
 * 토큰 소비는 **눌렀을 때만** 일어난다 (이유는 `page.tsx` 주석 — 메일 보안 검사기가
 * 링크를 먼저 열어 본다).
 *
 * 실패를 두 종류로 나눠 보여준다:
 * - **다시 받으면 되는 것** (만료 · 더 최근 메일이 있음 · 주소 변경) → 다음 할 일을 링크로 준다
 * - **할 일이 없는 것** (이미 확인됨) → 아무것도 재촉하지 않는다
 *
 * 이 구분이 없으면 "이미 확인이 끝났습니다" 를 본 사람에게도 "다시 보내기" 를
 * 권하게 되고, 그 사람은 끝난 일을 또 하게 된다.
 */
export function VerifyEmailForm({ token, loggedIn }: { token: string; loggedIn: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as { email?: string; error?: string };

      if (res.ok && data.email) {
        setPhase({ kind: 'done', email: data.email });
        return;
      }

      /**
       * 상태 코드로 "다시 받아야 하는가" 를 판단한다.
       *
       * - **410** 있었지만 죽었다 → 새로 받아야 한다. 단 **이미 확인된 경우**는
       *   410 이면서도 할 일이 없다 — 서버 문구로 구분한다.
       * - **404** 그런 토큰이 없다 → 주소가 잘렸을 가능성이 크다. 다시 받기보다
       *   메일의 링크를 전체 복사하는 것이 먼저다.
       * - **429** 너무 많이 눌렀다 → 기다리는 것 외에 할 일이 없다.
       */
      const message = data.error ?? '확인하지 못했습니다';
      const alreadyDone = /이미 확인/.test(message);
      setPhase({
        kind: 'failed',
        message,
        retry: res.status === 410 && !alreadyDone,
      });
    } catch {
      setPhase({ kind: 'failed', message: '네트워크 상태를 확인해 주세요', retry: false });
    } finally {
      setBusy(false);
    }
  }

  if (phase.kind === 'done') {
    return (
      <div className="space-y-5">
        <div className="rounded-(--radius-card) bg-(--color-plus)/10 px-4 py-3.5 text-[14px] leading-relaxed text-(--color-plus)">
          <strong className="font-semibold">{phase.email}</strong> 확인이 끝났습니다.
        </div>
        {/*
          끝낸 뒤 보낼 곳이 로그인 여부에 따라 다르다. 다른 기기에서 열었다면
          여기서 홈으로 보내도 로그인 화면이 나와 혼란스럽다 — 그래서 바로 로그인으로 보낸다.
        */}
        <Button
          variant="primary"
          size="lg"
          block
          onClick={() => {
            window.location.href = loggedIn ? '/' : '/login';
          }}
        >
          {loggedIn ? 'TripHub 로 돌아가기' : '로그인하기'}
        </Button>
        {!loggedIn && (
          <p className="text-[13px] leading-relaxed text-(--color-ink-soft)">
            이 기기에서는 로그인되어 있지 않습니다. 가입한 기기에서는 그대로 쓰실 수 있습니다.
          </p>
        )}
      </div>
    );
  }

  if (phase.kind === 'failed') {
    return (
      <div className="space-y-5">
        <div className="rounded-(--radius-card) bg-(--color-minus)/10 px-4 py-3.5 text-[14px] leading-relaxed text-(--color-minus)">
          {phase.message}
        </div>

        {phase.retry ? (
          <p className="text-[14px] leading-relaxed">
            {loggedIn ? (
              <>
                <Link href="/settings" className="text-(--color-brand-ink) underline">
                  설정
                </Link>
                에서 확인 메일을 다시 보낼 수 있습니다.
              </>
            ) : (
              <>
                <Link href="/login" className="text-(--color-brand-ink) underline">
                  로그인
                </Link>
                하면 확인 메일을 다시 보낼 수 있습니다.
              </>
            )}
          </p>
        ) : (
          <p className="text-[14px]">
            <Link href={loggedIn ? '/' : '/login'} className="text-(--color-brand-ink) underline">
              {loggedIn ? 'TripHub 로 돌아가기' : '로그인하기'}
            </Link>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-[15px] leading-relaxed text-(--color-ink-soft)">
        아래 버튼을 누르면 이메일 확인이 끝납니다.
      </p>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={confirm}
        state={busy ? 'loading' : 'idle'}
        loadingLabel="확인 중…"
      >
        이메일 확인하기
      </Button>
      {/*
        버튼을 한 번 더 누르게 하는 이유를 적지 않는다 — 사용자에게는 설명이 필요한
        동작이 아니고(링크를 열면 버튼이 있는 화면이 나오는 것은 흔하다),
        이유는 코드 주석에 남긴다 (`page.tsx`).
      */}
    </div>
  );
}
