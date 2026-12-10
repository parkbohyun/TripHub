'use client';

import { useId, useState } from 'react';
import {
  MAX_LENGTH,
  passwordStrength,
  STRENGTH_LABEL,
  type StrengthLevel,
} from '@/lib/password-strength';
import { Button, FOCUS_RING, INPUT_CLASS, INPUT_CLASS_ERROR } from './ui';

/**
 * 비밀번호 입력칸 + 강도 표시기.
 *
 * ## 강도는 **클라이언트에서만** 계산한다
 *
 * 입력 중인 비밀번호를 서버로 보내 점수를 받아오는 구조는 만들지 않는다 —
 * 아직 쓰지도 않은 비밀번호가 네트워크와 서버 로그를 지나간다.
 *
 * ## 막대와 문구를 **함께** 보여준다
 *
 * 막대만 두면 "왜 약한지" 를 알 수 없고, 사용자는 기호를 하나 붙여 색이 바뀌는지
 * 보면서 찍는다. 그래서 늘 한 줄 설명을 붙인다 (`passwordStrength().hint`).
 * 색만으로 상태를 전달하지도 않는다 — 글자로도 등급을 적는다(색각 이상 대응).
 */
export function PasswordField({
  value,
  onChange,
  /** 이메일을 알면 "이메일과 비슷함" 을 잡을 수 있다 (아이디를 아는 사람에겐 알려진 값) */
  email,
  label,
  /**
   * 레이블을 **보조기기에만** 남긴다 (`sr-only`) — 대신 같은 문구가 placeholder 로 들어간다.
   *
   * 로그인 화면 하나를 **스크롤 없이** 담기 위한 선택이다 (사용자 요청). 칸이 둘뿐이고
   * (이메일·비밀번호) 둘 다 자동완성이 붙는 자리라, 레이블 두 줄이 차지하는 46px 보다
   * 화면에 다 보이는 쪽이 낫다. 가입·설정처럼 칸이 여럿이고 강도 표시기가 함께 뜨는
   * 화면에서는 **켜지 않는다** — 거기서는 무엇을 치는 칸인지가 실제로 헷갈린다.
   *
   * `display:none` 이 아니라 `sr-only` 인 이유: 숨기면 스크린리더에서도 사라져
   * 이름 없는 입력칸이 된다. placeholder 는 글자를 치는 순간 없어지므로 레이블을
   * 대신할 수 없다.
   */
  labelHidden = false,
  hint,
  autoComplete,
  /** 강도 표시기를 띄울지. 로그인에서는 **띄우지 않는다** (기존 비밀번호를 평가할 이유가 없다) */
  showStrength = true,
  /** 서버가 돌려준 오류 — 테두리와 문구를 같이 바꾼다 */
  error,
  required = false,
  /** 칸을 벗어날 때 — 확인 칸이 "다 친 뒤에만" 일치 여부를 보려고 쓴다 */
  onBlur,
}: {
  value: string;
  onChange: (v: string) => void;
  email?: string;
  label: string;
  labelHidden?: boolean;
  hint?: string;
  autoComplete: 'new-password' | 'current-password';
  showStrength?: boolean;
  error?: string | null;
  required?: boolean;
  onBlur?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  const describedBy = useId();

  const strength = showStrength && value.length > 0 ? passwordStrength(value, email) : null;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={inputId}
        className={
          labelHidden
            ? 'sr-only'
            : 'block text-caption font-medium text-(--color-ink-soft)'
        }
      >
        {label}
        {required && <span className="pl-1 text-(--color-minus)">*</span>}
        {!required && <span className="pl-1 text-(--color-ink-soft)">(선택)</span>}
      </label>

      <div className="relative">
        <input
          id={inputId}
          // 보기 전환 시 `type` 만 바꾼다 — 입력칸을 교체하면 커서와 입력값이 날아간다
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...(onBlur ? { onBlur } : {})}
          /**
           * `maxLength` 를 두는 이유: scrypt 는 입력 길이에 비례해 느려진다. 브라우저에서
           * 먼저 막아도 서버가 다시 보지만(`assertUsablePassword`), 여기서 막으면
           * 사용자가 긴 값을 다 치고 나서 거절당하지 않는다.
           */
          maxLength={MAX_LENGTH}
          autoComplete={autoComplete}
          required={required}
          {...(labelHidden ? { placeholder: label } : {})}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className={`${error ? INPUT_CLASS_ERROR : INPUT_CLASS} pr-16`}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setVisible((v) => !v)}
          // 비밀번호 관리자가 이 버튼을 입력칸으로 오인하지 않게 탭 순서에서 뺀다
          tabIndex={-1}
          aria-label={visible ? '비밀번호 숨기기' : '비밀번호 보기'}
          className={`absolute top-1/2 right-1.5 -translate-y-1/2 px-2 py-1 text-caption ${FOCUS_RING}`}
        >
          {visible ? '숨기기' : '보기'}
        </Button>
      </div>

      <div id={describedBy} className="space-y-1">
        {/* 서버 오류가 있으면 그걸 먼저 보여준다 — 강도보다 먼저 고쳐야 하는 것이다 */}
        {error ? (
          <p className="px-1 text-caption text-(--color-minus)">{error}</p>
        ) : (
          <>
            {strength && (
              <>
                <div className="flex gap-1" aria-hidden>
                  {[1, 2, 3, 4].map((n) => (
                    <span
                      key={n}
                      className={`h-1 flex-1 rounded-full ${
                        n <= strength.score ? BAR_COLOR[strength.level] : 'bg-(--color-muted)'
                      }`}
                    />
                  ))}
                </div>
                {/* 색만으로 전달하지 않는다 — 글자로도 등급을 적는다 */}
                <p className={`px-1 text-caption ${TEXT_COLOR[strength.level]}`}>
                  {STRENGTH_LABEL[strength.level]} · {strength.hint}
                </p>
              </>
            )}
            {!strength && hint && (
              <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">{hint}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const BAR_COLOR: Record<StrengthLevel, string> = {
  blocked: 'bg-(--color-minus)',
  weak: 'bg-(--color-minus)',
  fair: 'bg-(--color-ink-soft)',
  good: 'bg-(--color-brand)',
  strong: 'bg-(--color-plus)',
};

const TEXT_COLOR: Record<StrengthLevel, string> = {
  blocked: 'text-(--color-minus)',
  weak: 'text-(--color-minus)',
  fair: 'text-(--color-ink-soft)',
  good: 'text-(--color-brand-ink)',
  strong: 'text-(--color-plus)',
};
