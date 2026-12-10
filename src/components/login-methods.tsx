'use client';

import { Icon } from '@/components/icons';
import { useEffect, useId, useState } from 'react';
import { isIOSApp } from '@/lib/native-app';
import { runAppleSignIn } from './apple-sign-in';
import {
  SOCIAL_LABEL,
  SOCIAL_OBJECT_PARTICLE,
  SOCIAL_SKIN,
  SocialMark,
  type SocialProvider,
} from './social-mark';
import { passwordStrength } from '@/lib/password-strength';
import { PasswordField } from './password-field';
import { Button, Card, INPUT_CLASS, INPUT_CLASS_ERROR } from './ui';

interface Methods {
  kakao: boolean;
  apple: boolean;
  naver: boolean;
  google: boolean;
  password: boolean;
  email: string | null;
  emailVerified: boolean;
  passwordUpdatedAt: string | null;
}

/** 연결 결과 — 콜백이 `?<프로바이더>=linked|already|taken` 으로 돌려준다 */
export interface LinkResultNotice {
  provider: SocialProvider;
  kind: string;
}

/**
 * 로그인 수단 관리 — **무엇이 연결돼 있고 무엇이 없는지**를 먼저 보여준다.
 *
 * 왜 이 화면이 필요한가: 비밀번호를 잊었을 때 복구 경로가 **카카오 연결뿐**이다
 * (메일 발송 수단이 없어 재설정 메일이 없다 — `0013`). 그 사실을 "지금 내 계정이
 * 어떤 상태인지" 와 함께 보여주지 않으면 알 수가 없고, 알게 되는 시점은 보통
 * 이미 들어올 수 없게 된 뒤다.
 */
export function LoginMethods({
  linkResult,
  /**
   * **키가 설정된** 네이버·구글만 넘어온다 (`server/oauth.ts` 의 `configuredProviders`).
   * 연결돼 있지도, 켜져 있지도 않은 프로바이더는 줄 자체가 없다 — 누를 수 없는 "연결"
   * 버튼을 띄우면 "왜 안 되지" 를 묻게 만든다.
   */
  available = [],
}: {
  linkResult?: LinkResultNotice;
  available?: ('naver' | 'google')[];
}) {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [open, setOpen] = useState(false);
  /** Apple 연결은 iOS 앱에서만 된다 — 마운트 뒤에 판단한다 (서버 렌더와 어긋나지 않게) */
  const [inApp, setInApp] = useState(false);
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleError, setAppleError] = useState<string | null>(null);

  async function linkApple() {
    setAppleBusy(true);
    setAppleError(null);
    setAppleError(await runAppleSignIn('/settings'));
    setAppleBusy(false);
  }

  const load = () =>
    fetch('/api/me/password', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Methods | null) => setMethods(d))
      .catch(() => setMethods(null));

  useEffect(() => {
    void load();
    setInApp(isIOSApp());
  }, []);

  /**
   * 연결 결과 안내.
   *
   * 전에는 프로바이더마다 문장이 따로 적혀 **삼항 연산자가 다섯 겹**이었고, 프로바이더를
   * 더할 때마다 거기에 세 갈래를 더 끼워야 했다. 이름과 조사를 변수로 뽑아 사유 세 개만
   * 남긴다 (조사 표는 `social-mark.tsx` — `구글를` 가 나오지 않게 한다).
   */
  const linkNotice = (() => {
    if (!linkResult) return null;
    const name = SOCIAL_LABEL[linkResult.provider];
    const obj = `${name}${SOCIAL_OBJECT_PARTICLE[linkResult.provider]}`;
    if (linkResult.kind === 'linked') {
      return { tone: 'ok' as const, text: `${obj} 연결했습니다. 이제 ${name}로도 로그인할 수 있습니다.` };
    }
    if (linkResult.kind === 'already') {
      return { tone: 'ok' as const, text: `이미 연결된 ${name} 계정입니다.` };
    }
    if (linkResult.kind === 'taken') {
      return {
        tone: 'error' as const,
        text:
          `그 ${name} 계정은 이미 다른 TripHub 계정에 연결돼 있습니다. ` +
          '두 계정을 합치지는 않습니다 — 지출·정산 기록이 섞이면 남의 정산 근거가 바뀝니다.',
      };
    }
    return null;
  })();

  return (
    <Card className="space-y-3">
      {linkNotice && (
        <p
          className={`rounded-(--radius-control) px-3.5 py-2.5 text-meta leading-relaxed ${
            linkNotice.tone === 'ok'
              ? 'bg-(--color-brand-soft)'
              : 'bg-(--color-minus)/10 text-(--color-minus)'
          }`}
        >
          {linkNotice.text}
        </p>
      )}

      {methods === null ? (
        <p className="py-2 text-meta text-(--color-ink-soft)">불러오는 중…</p>
      ) : (
        <>
          {/*
            이미 로그인한 상태로 누르면 콜백이 **새 계정을 만들지 않고 연결한다**
            (`server/kakao-login.ts` · `server/oauth-login.ts`). 돌아올 곳을 설정으로 지정한다.
          */}
          <SocialRow provider="kakao" connected={methods.kakao} />

          {/*
            네이버·구글은 **키가 설정돼 있을 때만** 연결 줄을 보인다. 이미 연결된 사람에게는
            키 설정과 무관하게 보여줘야 한다 — 연결된 사실을 숨기면 안 된다.
          */}
          {(methods.naver || available.includes('naver')) && (
            <SocialRow provider="naver" connected={methods.naver} />
          )}
          {(methods.google || available.includes('google')) && (
            <SocialRow provider="google" connected={methods.google} />
          )}

          {/*
            Apple 은 **iOS 앱에서만** 연결할 수 있다 (웹에는 애플 로그인이 없다). 그래서 앱 밖에서는
            연결돼 있을 때만 줄을 보이고, 앱 안에서는 "연결" 버튼을 둔다 — 누르면 애플 창이 뜨고
            서버가 지금 계정에 붙인다 (`api/auth/apple/native`, `repo/link-apple.ts`).
          */}
          {(methods.apple || inApp) && (
            <Row
              leading={<MarkBadge provider="apple" />}
              title={SOCIAL_LABEL.apple}
              value={methods.apple ? '연결됨' : '연결 안 됨'}
              on={methods.apple}
              action={
                methods.apple ? null : (
                  <button
                    type="button"
                    onClick={linkApple}
                    disabled={appleBusy}
                    className="shrink-0 rounded-(--radius-control) bg-black px-3 py-2 text-caption font-semibold text-white disabled:opacity-60"
                  >
                    {appleBusy ? '확인 중…' : '연결'}
                  </button>
                )
              }
            />
          )}
          {appleError && <p className="text-caption text-(--color-minus)">{appleError}</p>}
          <Row
            leading={<Icon name="key" size={20} className="text-(--color-ink-soft)" />}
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
              <Button size="sm" onClick={() => setOpen((v) => !v)} className="text-caption">
                {open ? '닫기' : methods.password ? '변경' : '설정'}
              </Button>
            }
          />

          {/*
            **이메일 확인은 별도 줄로 둔다.** 비밀번호 줄에 "확인됨" 을 끼워 넣으면
            무엇이 확인된 것인지(비밀번호? 주소?) 모호해진다. 여기서 확인하는 것은
            **주소의 소유**다.

            주소가 없는 계정(카카오 전용)에는 이 줄이 아예 없다 — 확인할 것이 없다.
          */}
          {methods.email && (
            <VerifyRow
              email={methods.email}
              verified={methods.emailVerified}
              onVerified={() => void load()}
            />
          )}

          {/*
            **복구 경로가 하나뿐일 때 경고한다.** 비밀번호만 있고 소셜이 하나도 없으면
            잊는 순간 들어올 방법이 없다. 반대로 소셜이 있으면 아무 문제가 없다
            (그쪽이 계정 복구를 해 준다) — 그때는 조용히 둔다.

            **경고의 조건이 바뀌었다** (0015). 전에는 "비밀번호만 있으면 잊으면 끝"
            이었지만 이제 재설정이 있다 — 단 **확인된 주소**에만 보낸다. 그래서
            위험한 조합은 "비밀번호만 + 주소 미확인" 하나로 좁아졌다.
            확인까지 끝낸 사람에게 같은 경고를 계속 띄우면 그건 거짓이 된다.

            **세는 대상도 바뀌었다** (0024). 전에는 `kakao` 하나만 봤다 — 애플이
            추가된 뒤로는 "비밀번호 + 애플" 인 사람에게도 이 경고가 떴고, 그건 거짓이었다
            (애플로 들어올 수 있다). 이제 넷을 모두 센다.
          */}
          {methods.password &&
            !(methods.kakao || methods.apple || methods.naver || methods.google) &&
            !methods.emailVerified && (
              <p className="rounded-(--radius-control) bg-(--color-minus)/10 px-3.5 py-2.5 text-caption leading-relaxed text-(--color-minus)">
                지금은 <strong>비밀번호만</strong> 로그인 수단이고 <strong>이메일이 미확인</strong>
                입니다. 이 상태에서는 비밀번호를 잊으면 들어올 방법이 없습니다 — 위에서{' '}
                <strong>이메일을 확인</strong>하거나 <strong>소셜 계정을 연결</strong>해 두세요.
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

/**
 * 이메일 확인 줄.
 *
 * 쿨다운·하루 한도는 **서버가 판단한다** (`/api/me/email-verification` 의 `canSend`).
 * 화면이 따로 세면 기준이 두 벌이 되고, 어긋나면 눌렀는데 429 가 나는 버튼이 생긴다.
 *
 * 확인된 상태에서는 버튼이 없다 — 더 할 일이 없는 자리에 누를 것을 두지 않는다.
 */
function VerifyRow({
  email,
  verified,
  onVerified,
}: {
  email: string;
  verified: boolean;
  onVerified: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [canSend, setCanSend] = useState(true);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  /** 보낼 수 있는 상태인지 먼저 받아 온다 (쿨다운 중이면 버튼이 꺼진 채로 보인다) */
  useEffect(() => {
    if (verified) return;
    fetch('/api/me/email-verification', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { canSend?: boolean } | null) => setCanSend(d?.canSend ?? false))
      .catch(() => setCanSend(true));
  }, [verified]);

  async function send() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/me/email-verification', { method: 'POST' });
      const data = (await res.json()) as { sent?: boolean; message?: string; error?: string };
      if (!res.ok) {
        setResult({ ok: false, text: data.error ?? '보내지 못했습니다' });
      } else if (data.sent) {
        setResult({ ok: true, text: '확인 메일을 보냈습니다. 메일함(스팸함도) 확인해 주세요.' });
      } else {
        setResult({ ok: false, text: data.message ?? '보내지 못했습니다' });
      }
    } catch {
      setResult({ ok: false, text: '네트워크 상태를 확인해 주세요' });
    } finally {
      setBusy(false);
      setCanSend(false);
      onVerified();
    }
  }

  return (
    <>
      <Row
        leading={<Icon name="mail" size={20} className="text-(--color-ink-soft)" />}
        title="이메일 확인"
        value={verified ? `${email} 확인됨` : `${email} · 미확인`}
        on={verified}
        action={
          verified ? null : (
            <Button
              size="sm"
              onClick={send}
              state={busy ? 'loading' : 'idle'}
              loadingLabel="보내는 중…"
              disabled={!canSend}
              className="text-caption"
            >
              {canSend ? '확인 메일' : '잠시 후'}
            </Button>
          )
        }
      />
      {result && (
        <p
          role="status"
          className={`rounded-(--radius-control) px-3.5 py-2.5 text-caption leading-relaxed ${
            result.ok ? 'bg-(--color-plus)/10 text-(--color-plus)' : 'bg-(--color-minus)/10 text-(--color-minus)'
          }`}
        >
          {result.text}
        </p>
      )}
      {!verified && !result && (
        <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
          확인하지 않아도 지금처럼 쓸 수 있습니다. 다만 <strong>비밀번호 재설정</strong>은
          확인된 주소에만 보낼 수 있습니다.
        </p>
      )}
    </>
  );
}

/**
 * 줄 앞의 브랜드 마크 — **원형 바탕째로** 그린다.
 *
 * 마크만 두면 구글(흰 G)과 애플(흰 사과)이 밝은 배경에서 사라진다. 로그인 버튼이
 * 원형인 것과 같은 이유다 (`social-mark.tsx` 의 바탕색 표).
 */
function MarkBadge({ provider }: { provider: SocialProvider }) {
  return (
    <span
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${SOCIAL_SKIN[provider]}`}
    >
      <SocialMark provider={provider} size={provider === 'naver' ? 11 : 14} />
    </span>
  );
}

/**
 * 카카오 · 네이버 · 구글 줄.
 *
 * 셋이 **완전히 같은 흐름**이다 — `<a>` 로 `/api/auth/<프로바이더>/start` 를 열면, 로그인한
 * 상태라는 것을 콜백이 보고 새 계정 대신 연결한다. `next/link` 로 바꾸지 않는 이유는
 * `sign-in-buttons.tsx` 와 같다(iOS 앱이 **실제 네비게이션**을 가로챈다).
 *
 * 애플만 빠진다 — 네이티브 창을 자바스크립트로 열어야 해서 흐름이 다르다.
 */
function SocialRow({
  provider,
  connected,
}: {
  provider: 'kakao' | 'naver' | 'google';
  connected: boolean;
}) {
  return (
    <Row
      leading={<MarkBadge provider={provider} />}
      title={SOCIAL_LABEL[provider]}
      value={connected ? '연결됨' : '연결 안 됨'}
      on={connected}
      action={
        connected ? null : (
          <a
            href={`/api/auth/${provider}/start?next=${encodeURIComponent('/settings')}`}
            aria-label={`${SOCIAL_LABEL[provider]} 연결`}
            className="shrink-0 rounded-(--radius-control) border border-(--color-line) px-3 py-2 text-caption font-semibold"
          >
            연결
          </a>
        )
      }
    />
  );
}

function Row({
  leading,
  title,
  value,
  on,
  action,
}: {
  /**
   * 줄 앞에 올 것. `IconName` 을 받다가 노드로 바꿨다 — 소셜 줄은 **우리 아이콘이 아니라
   * 브랜드 마크**를 쓰고(`MarkBadge`), 그 둘은 색도 크기 규칙도 다르다. 이름만 받으면
   * 두 종류를 구분하려고 플래그가 하나 더 생긴다.
   */
  leading: React.ReactNode;
  title: string;
  value: string;
  on: boolean;
  action: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      {leading}
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium">
          {title}
          {/* 색만으로 전달하지 않는다 — 글자로도 상태를 적는다 */}
          <span className={`pl-1.5 text-caption ${on ? 'text-(--color-plus)' : 'text-(--color-ink-soft)'}`}>
            {on ? '●' : '○'}
          </span>
        </p>
        <p className="truncate text-caption text-(--color-ink-soft)">{value}</p>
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
      <p className="rounded-(--radius-control) bg-(--color-plus)/10 px-3.5 py-3 text-meta leading-relaxed text-(--color-plus)">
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
            className="block text-caption font-medium text-(--color-ink-soft)"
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
          <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
            로그인에 쓰는 아이디입니다. 저장하면 이 주소로 <strong>확인 메일</strong>이 갑니다.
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
        <p className="text-meta text-(--color-minus)">{error}</p>
      )}

      {/* 저장하면 다른 기기가 끊긴다 — 누르기 전에 알려준다 */}
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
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
