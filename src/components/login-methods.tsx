'use client';

import { useEffect, useId, useState } from 'react';
import { passwordStrength } from '@/lib/password-strength';
import { PasswordField } from './password-field';
import { Button, Card, INPUT_CLASS, INPUT_CLASS_ERROR } from './ui';

interface Methods {
  kakao: boolean;
  password: boolean;
  email: string | null;
  passwordUpdatedAt: string | null;
}

/**
 * 로그인 수단 관리 — **무엇이 연결돼 있고 무엇이 없는지**를 먼저 보여준다.
 *
 * 왜 이 화면이 필요한가: 비밀번호를 잊었을 때 복구 경로가 **카카오 연결뿐**이다
 * (메일 발송 수단이 없어 재설정 메일이 없다 — `0013`). 그 사실을 "지금 내 계정이
 * 어떤 상태인지" 와 함께 보여주지 않으면 알 수가 없고, 알게 되는 시점은 보통
 * 이미 들어올 수 없게 된 뒤다.
 */
export function LoginMethods({ kakaoLinkResult }: { kakaoLinkResult?: string }) {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [open, setOpen] = useState(false);

  const load = () =>
    fetch('/api/me/password', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Methods | null) => setMethods(d))
      .catch(() => setMethods(null));

  useEffect(() => {
    void load();
  }, []);

  /** 카카오 연결 결과는 콜백이 쿼리로 돌려준다 (`?kakao=linked|already|taken`) */
  const linkNotice =
    kakaoLinkResult === 'linked'
      ? { tone: 'ok' as const, text: '카카오를 연결했습니다. 이제 카카오로도 로그인할 수 있습니다.' }
      : kakaoLinkResult === 'already'
        ? { tone: 'ok' as const, text: '이미 연결된 카카오 계정입니다.' }
        : kakaoLinkResult === 'taken'
          ? {
              tone: 'error' as const,
              text:
                '그 카카오 계정은 이미 다른 TripHub 계정에 연결돼 있습니다. ' +
                '두 계정을 합치지는 않습니다 — 지출·정산 기록이 섞이면 남의 정산 근거가 바뀝니다.',
            }
          : null;

  return (
    <Card className="space-y-3">
      {linkNotice && (
        <p
          className={`rounded-(--radius-control) px-3.5 py-2.5 text-[13px] leading-relaxed ${
            linkNotice.tone === 'ok'
              ? 'bg-(--color-brand-soft)'
              : 'bg-(--color-minus)/10 text-(--color-minus)'
          }`}
        >
          {linkNotice.text}
        </p>
      )}

      {methods === null ? (
        <p className="py-2 text-[13px] text-(--color-ink-soft)">불러오는 중…</p>
      ) : (
        <>
          <Row
            icon="💬"
            title="카카오"
            value={methods.kakao ? '연결됨' : '연결 안 됨'}
            on={methods.kakao}
            action={
              methods.kakao ? null : (
                /*
                  이미 로그인한 상태로 카카오를 누르면 콜백이 **새 계정을 만들지 않고
                  연결한다** (`api/auth/kakao/callback`). 돌아올 곳을 설정으로 지정한다.
                */
                <a
                  href={`/api/auth/kakao/start?next=${encodeURIComponent('/settings')}`}
                  className="shrink-0 rounded-(--radius-control) bg-[#FEE500] px-3 py-2 text-[12px] font-semibold text-[#191600]"
                >
                  연결
                </a>
              )
            }
          />
          <Row
            icon="🔑"
            title="비밀번호"
            value={
              methods.password
                ? `${methods.email ?? ''}${
                    methods.passwordUpdatedAt
                      ? ` · ${methods.passwordUpdatedAt.slice(0, 10)} 변경`
                      : ''
                  }`
                : '설정 안 됨'
            }
            on={methods.password}
            action={
              <Button size="sm" onClick={() => setOpen((v) => !v)} className="text-[12px]">
                {open ? '닫기' : methods.password ? '변경' : '설정'}
              </Button>
            }
          />

          {/*
            **복구 경로가 하나뿐일 때 경고한다.** 비밀번호만 있고 카카오가 없으면
            잊는 순간 들어올 방법이 없다. 반대로 카카오만 있으면 아무 문제가 없다
            (카카오가 계정 복구를 해 준다) — 그때는 조용히 둔다.
          */}
          {methods.password && !methods.kakao && (
            <p className="rounded-(--radius-control) bg-(--color-minus)/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-(--color-minus)">
              지금은 <strong>비밀번호만</strong> 로그인 수단입니다. 재설정 메일이 아직 없어
              잊으면 들어올 방법이 없습니다 — <strong>카카오를 연결</strong>해 두시면 그걸로
              다시 들어올 수 있습니다.
            </p>
          )}

          {open && (
            <PasswordForm
              hasPassword={methods.password}
              currentEmail={methods.email}
              onDone={() => {
                setOpen(false);
                void load();
              }}
            />
          )}
        </>
      )}
    </Card>
  );
}

function Row({
  icon,
  title,
  value,
  on,
  action,
}: {
  icon: string;
  title: string;
  value: string;
  on: boolean;
  action: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className="text-lg">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium">
          {title}
          {/* 색만으로 전달하지 않는다 — 글자로도 상태를 적는다 */}
          <span className={`pl-1.5 text-[11px] ${on ? 'text-(--color-plus)' : 'text-(--color-ink-soft)'}`}>
            {on ? '●' : '○'}
          </span>
        </p>
        <p className="truncate text-[12px] text-(--color-ink-soft)">{value}</p>
      </div>
      {action}
    </div>
  );
}

function PasswordForm({
  hasPassword,
  currentEmail,
  onDone,
}: {
  hasPassword: boolean;
  currentEmail: string | null;
  onDone: () => void;
}) {
  const [email, setEmail] = useState(currentEmail ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const emailId = useId();

  const needsEmail = !currentEmail;
  const emailOk = !needsEmail || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const strength = passwordStrength(next, email.trim() || currentEmail || undefined);
  const canSubmit =
    emailOk && !strength.blocked && (!hasPassword || current.length > 0) && !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/me/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(needsEmail ? { email: email.trim() } : {}),
          password: next,
          ...(hasPassword ? { currentPassword: current } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      setDone(true);
      setCurrent('');
      setNext('');
      setTimeout(onDone, 1600);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p className="rounded-(--radius-control) bg-(--color-plus)/10 px-3.5 py-3 text-[13px] leading-relaxed text-(--color-plus)">
        비밀번호를 저장했습니다. <strong>다른 기기의 로그인은 끊겼습니다</strong> — 이 기기는
        그대로 쓸 수 있습니다.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-(--color-line) pt-3" noValidate>
      {needsEmail && (
        <div className="space-y-1.5">
          <label
            htmlFor={emailId}
            className="block text-[12px] font-medium text-(--color-ink-soft)"
          >
            이메일<span className="pl-1 text-(--color-minus)">*</span>
          </label>
          <input
            id={emailId}
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            autoComplete="email"
            className={error && /이메일/.test(error) ? INPUT_CLASS_ERROR : INPUT_CLASS}
            placeholder="you@example.com"
          />
          <p className="px-1 text-[11px] leading-relaxed text-(--color-ink-soft)">
            로그인에 쓰는 아이디입니다. 확인 메일은 보내지 않습니다.
          </p>
        </div>
      )}

      {hasPassword && (
        <PasswordField
          value={current}
          onChange={setCurrent}
          label="현재 비밀번호"
          autoComplete="current-password"
          showStrength={false}
          required
          {...(error && /현재 비밀번호/.test(error) ? { error } : {})}
        />
      )}

      <PasswordField
        value={next}
        onChange={setNext}
        email={email.trim() || currentEmail || undefined}
        label={hasPassword ? '새 비밀번호' : '비밀번호'}
        autoComplete="new-password"
        required
        hint="10자 이상. 기호를 섞는 것보다 길게 쓰는 것이 더 안전합니다."
      />

      {error && !/현재 비밀번호/.test(error) && (
        <p className="text-[13px] text-(--color-minus)">{error}</p>
      )}

      {/* 저장하면 다른 기기가 끊긴다 — 누르기 전에 알려준다 */}
      <p className="text-[11px] leading-relaxed text-(--color-ink-soft)">
        저장하면 <strong>다른 기기의 로그인이 끊깁니다</strong>. 이 기기는 그대로 유지됩니다.
      </p>

      <Button
        type="submit"
        variant="primary"
        block
        state={busy ? 'loading' : 'idle'}
        loadingLabel="저장 중…"
        disabled={!canSubmit}
      >
        저장
      </Button>
    </form>
  );
}
