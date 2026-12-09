'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button, FOCUS_RING, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';
import { passwordStrength } from '@/lib/password-strength';

/**
 * 이메일 가입 폼.
 *
 * ## 오류를 **인라인으로** 보여준다
 *
 * 모달·알림창을 쓰지 않는다. 어느 칸이 문제인지 그 칸 아래에 적는다 — 모달은 닫으면
 * 사라져서, 사용자가 내용을 기억해 다시 찾아야 한다.
 *
 * 서버 오류도 칸에 붙인다. 이메일 중복은 이메일 칸, 약한 비밀번호는 비밀번호 칸이다.
 * 어디에 붙일지 모르는 오류만 폼 아래에 둔다.
 *
 * ## 검증 시점
 *
 * 입력 중에는 **빨간 글씨를 띄우지 않는다.** 두 글자 쳤을 때 "이메일 형식이 아닙니다" 가
 * 뜨면 아직 치는 중인데 틀렸다고 말하는 셈이다. 칸을 벗어날 때(`blur`)와 제출할 때 본다.
 */
export function SignupForm({ next }: { next?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [nickname, setNickname] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 칸을 벗어난 적이 있는 항목만 오류를 보여준다 */
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  /** 서버가 돌려준 칸별 오류 */
  const [serverError, setServerError] = useState<{ field?: string; message: string } | null>(null);

  const emailId = useId();
  const nicknameId = useId();
  const termsId = useId();

  const emailShape = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const strength = passwordStrength(password, email.trim());

  const emailError =
    serverError?.field === 'email'
      ? serverError.message
      : touched.email && !emailShape
        ? '이메일 형식이 올바르지 않습니다'
        : null;
  const nicknameError =
    touched.nickname && nickname.trim().length === 0 ? '이름을 입력해 주세요' : null;
  const passwordError = serverError?.field === 'password' ? serverError.message : null;
  /**
   * 확인 칸은 **다 친 뒤에만** 본다 — 칸을 벗어났거나 제출했을 때. 한 글자 칠 때마다
   * "일치하지 않습니다" 가 뜨면 아직 치는 중인데 틀렸다고 말하는 셈이다.
   * 비밀번호 칸을 나중에 고쳐도 다시 계산된다 (값에서 바로 구한다).
   */
  const passwordsMatch = password === passwordConfirm;
  const confirmError =
    touched.passwordConfirm && !passwordsMatch ? '비밀번호가 일치하지 않습니다' : null;

  const canSubmit =
    emailShape &&
    nickname.trim().length > 0 &&
    !strength.blocked &&
    passwordConfirm.length > 0 &&
    passwordsMatch &&
    agreed &&
    !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched({ email: true, nickname: true, passwordConfirm: true });
    setServerError(null);
    if (!canSubmit) return;

    setBusy(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          nickname: nickname.trim(),
          agreedToTerms: true,
        }),
      });
      const data = (await res.json()) as { error?: string; next?: string; mailed?: boolean };

      if (!res.ok) {
        /**
         * 서버는 **이메일 중복을 알려주지 않는다** (계정 열거 방지). 그래서 문구가
         * "가입할 수 없는 이메일입니다" 로 온다 — 그걸 이메일 칸에 붙여, 사용자가
         * 어디를 고쳐야 하는지는 알 수 있게 한다.
         */
        const message = data.error ?? '가입하지 못했습니다';
        const field = /이메일/.test(message)
          ? 'email'
          : /비밀번호/.test(message)
            ? 'password'
            : undefined;
        setServerError({ ...(field ? { field } : {}), message });
        return;
      }

      /**
       * 가입 직후 온보딩으로 — 서버가 알려준 경로를 쓴다.
       *
       * **확인 메일이 나갔는지를 함께 넘긴다** (`?mail=sent|failed`). 다음 화면이
       * "확인 메일을 보냈습니다" 와 "보내지 못했습니다 · 다시 보내기" 를 구분해
       * 띄운다 — 안 넘기면 보내지 못한 경우에도 보냈다고 적게 된다.
       */
      const base = next && next.startsWith('/') ? next : (data.next ?? '/welcome');
      /**
       * 온보딩으로 갈 때만 붙인다. `next` 는 초대 링크(`/i/…`)처럼 **남이 만든
       * 주소**일 수 있어서, 거기에 우리 쿼리를 끼워 넣지 않는다.
       */
      const dest = base === '/welcome' ? `/welcome?mail=${data.mailed ? 'sent' : 'failed'}` : base;
      router.replace(dest);
    } catch {
      setServerError({ message: '네트워크 상태를 확인해 주세요' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="space-y-1.5">
        <label htmlFor={emailId} className="block text-caption font-medium text-(--color-ink-soft)">
          이메일<span className="pl-1 text-(--color-minus)">*</span>
        </label>
        <input
          id={emailId}
          type="email"
          inputMode="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (serverError?.field === 'email') setServerError(null);
          }}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          maxLength={254}
          autoComplete="email"
          aria-invalid={emailError ? true : undefined}
          className={emailError ? INPUT_CLASS_ERROR : INPUT_CLASS}
          placeholder="you@example.com"
        />
        {emailError ? (
          <p className="px-1 text-caption text-(--color-minus)">{emailError}</p>
        ) : (
          /*
            **확인 메일이 간다는 사실을 미리 적는다** (0014). 받을 수 있는 주소를
            적어야 하는 이유가 생겼으므로, 입력 전에 알려야 한다 — 가입 후에
            "메일을 확인하세요" 를 처음 보면 아무 주소나 적은 사람이 막힌다.
          */
          <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
            로그인에 쓰는 아이디입니다. 이 주소로 <strong>확인 메일</strong>이 갑니다.
          </p>
        )}
      </div>

      <PasswordField
        value={password}
        onChange={(v) => {
          setPassword(v);
          if (serverError?.field === 'password') setServerError(null);
        }}
        email={email.trim()}
        label="비밀번호"
        autoComplete="new-password"
        required
        {...(passwordError ? { error: passwordError } : {})}
        hint="10자 이상. 기호를 섞는 것보다 길게 쓰는 것이 더 안전합니다."
      />

      {/*
        **확인 칸** — 서버로 보내지 않는다. 같은 값을 두 번 받아 오타를 거르는 일은 화면의
        몫이고, API 를 직접 부르는 쪽에는 의미가 없다 (`signupSchema` 는 그대로다).
      */}
      <PasswordField
        value={passwordConfirm}
        onChange={setPasswordConfirm}
        onBlur={() => setTouched((t) => ({ ...t, passwordConfirm: true }))}
        label="비밀번호 확인"
        autoComplete="new-password"
        showStrength={false}
        required
        {...(confirmError ? { error: confirmError } : {})}
        hint="같은 비밀번호를 한 번 더 입력해 주세요."
      />

      <div className="space-y-1.5">
        <label
          htmlFor={nicknameId}
          className="block text-caption font-medium text-(--color-ink-soft)"
        >
          이름<span className="pl-1 text-(--color-minus)">*</span>
        </label>
        {/*
          예시 이름은 **가상의 이름**만 쓴다. 가입 화면은 처음 오는 사람이 마주하는
          첫 예시 데이터라, 거기에 실제 사람 이름이 박혀 있으면 공개 저장소·스토어
          스크린샷·심사 자료에 그 이름이 그대로 따라다닌다 (보안 검토 R2).
        */}
        <input
          id={nicknameId}
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, nickname: true }))}
          maxLength={20}
          autoComplete="name"
          aria-invalid={nicknameError ? true : undefined}
          className={nicknameError ? INPUT_CLASS_ERROR : INPUT_CLASS}
          placeholder="예) 홍길동"
        />
        {nicknameError ? (
          <p className="px-1 text-caption text-(--color-minus)">{nicknameError}</p>
        ) : (
          <p className="px-1 text-caption text-(--color-ink-soft)">
            여행 멤버에게 보이는 이름입니다. 여행마다 따로 정할 수도 있습니다. ({nickname.length}
            /20)
          </p>
        )}
      </div>

      {/*
        약관 동의는 **기본값을 두지 않는다.** 미리 체크해 두면 동의를 받은 것이 아니라
        동의한 것으로 처리한 것이다. 서버 스키마도 `true` 만 받는다(`signupSchema`).
      */}
      <label htmlFor={termsId} className="flex items-start gap-2.5">
        <input
          id={termsId}
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className={`mt-0.5 size-4 shrink-0 accent-(--color-brand) ${FOCUS_RING}`}
        />
        <span className="text-meta leading-relaxed">
          <Link href="/privacy" className="text-(--color-brand-ink) underline" target="_blank">
            개인정보처리방침
          </Link>
          에 동의합니다<span className="pl-1 text-(--color-minus)">*</span>
        </span>
      </label>

      {serverError && !serverError.field && (
        <p className="text-meta text-(--color-minus)">{serverError.message}</p>
      )}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        state={busy ? 'loading' : 'idle'}
        loadingLabel="가입 중…"
        disabled={!canSubmit}
      >
        가입하고 시작하기
      </Button>

      {/*
        **확인 메일을 꼭 열어야 하는 이유를 가입 화면에서 말한다** (0015).

        재설정이 생겼으니 "잊으면 끝" 경고는 더 이상 사실이 아니다. 대신 조건이
        생겼다: **확인된 주소에만** 재설정 링크를 보낸다. 그 조건을 여기서 적지
        않으면, 확인 메일을 미뤄 둔 사람이 비밀번호를 잊은 뒤에야 알게 된다 —
        그때는 늦는다.
      */}
      <div className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-3 text-caption leading-relaxed text-(--color-ink-soft)">
        <p>
          가입하면 보내 드리는 <strong>확인 메일을 꼭 열어 주세요.</strong> 비밀번호 재설정은
          <strong> 확인된 주소에만</strong> 보낼 수 있습니다. 설정에서{' '}
          <strong>카카오 연결</strong>을 해 두시면 그걸로도 다시 들어올 수 있습니다.
        </p>
      </div>

      <p className="text-center text-meta text-(--color-ink-soft)">
        이미 계정이 있나요?{' '}
        <Link
          href={next ? `/login/email?next=${encodeURIComponent(next)}` : '/login/email'}
          className="text-(--color-brand-ink) underline">
          로그인
        </Link>
      </p>
    </form>
  );
}
