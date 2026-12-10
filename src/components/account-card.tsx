'use client';

import { useId, useState } from 'react';
import { DevModeTap } from './dev-mode-tap';
import { Icon } from './icons';
import { SOCIAL_LABEL, SocialMark, type SocialProvider } from './social-mark';
import { FOCUS_RING } from './ui';

/**
 * 설정 → 계정 카드. **이름을 누르면 계정 정보가 펼쳐진다** (사용자 요청).
 *
 * ## 왜 접어 두는가
 *
 * 이메일 주소는 어깨너머로 보이면 곤란한 값이다. 설정 화면은 카페에서도 열고 화면 공유
 * 중에도 연다. 평소에는 이름만 보이고, **본인이 누를 때만** 주소가 나온다. 누른 사람은
 * 자기 화면을 알고 누른 것이다.
 *
 * 숨긴 기능이 되지 않게 `이름 · 이메일 보기` 라고 **적어 둔다.** 눌러야 보이는 것을
 * 눌러야 안다고 두면 아무도 못 찾는다.
 *
 * ## 개발자 모드 제스처와 겹치지 않게
 *
 * 전에는 **줄 전체**가 `DevModeTap` 의 버튼이었다 — 5번 연속 누르면 개발자 모드가 켜지는
 * 숨은 제스처다(`dev-mode-tap.tsx`). 여기에 펼치기를 얹으면 이메일을 보려고 폈다 접었다
 * 세 번만 해도 개발자 모드가 켜진다. 그래서 **제스처는 프로필 사진에만** 남기고, 펼치기는
 * 이름 쪽 버튼이 맡는다. 둘은 이제 서로 다른 영역이라 겹칠 일이 없다.
 *
 * ## `카카오 계정` 이 박혀 있던 자리
 *
 * 이 줄은 로그인 수단과 무관하게 `카카오 계정` 이라고 적혀 있었다. 카카오뿐이던 시절의
 * 잔재인데, 그 뒤로 애플·네이버·구글·이메일이 생겼으므로 **네 사람 중 셋에게 거짓말**을
 * 하고 있었다. 지금은 실제로 연결된 것을 센다.
 */
export function AccountCard({
  nickname,
  avatarUrl,
  email,
  emailVerified,
  /** 실제로 연결된 소셜만 — 서버에서 `loginMethods` 로 센다 */
  providers,
  hasPassword,
  tripCount,
}: {
  nickname: string;
  avatarUrl: string | null;
  email: string | null;
  emailVerified: boolean;
  providers: SocialProvider[];
  hasPassword: boolean;
  tripCount: number;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  /**
   * 요약 줄. 수단이 여럿이면 전부 적는다 — "카카오 계정" 한 줄은 애플·네이버를 함께
   * 연결한 사람에게 틀린 설명이다. 하나도 없을 수는 없다(DB 가 막는다 —
   * `users_active_needs_login_chk`).
   */
  const labels = [
    ...providers.map((p) => SOCIAL_LABEL[p]),
    ...(hasPassword ? ['이메일'] : []),
  ];

  return (
    <div>
      <div className="flex items-center gap-3">
        {/*
          5탭 제스처는 **사진에만** 둔다 (위 주석). 사진이 없는 계정도 자리가 같으므로
          제스처가 사라지지 않는다.
        */}
        <DevModeTap>
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              width={44}
              height={44}
              className="size-11 shrink-0 rounded-full object-cover"
            />
          ) : (
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-(--color-muted) text-(--color-ink-soft)">
              <Icon name="user" size={22} />
            </span>
          )}
        </DevModeTap>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={panelId}
          className={`-m-1 min-w-0 flex-1 rounded-(--radius-control) p-1 text-left ${FOCUS_RING}`}
        >
          <p className="truncate text-body font-medium">{nickname}</p>
          <p className="flex items-center gap-1 text-caption text-(--color-ink-soft)">
            <span className="truncate">
              {labels.join(' · ')} 로그인 · 여행 {tripCount}개
            </span>
            <span aria-hidden className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}>
              ›
            </span>
          </p>
        </button>
      </div>

      {/*
        **`hidden` 이 아니라 조건부 렌더다.** 숨겨만 두면 주소가 DOM 에 남아, 접힌 상태로
        화면을 공유해도 개발자 도구나 페이지 번역 확장에는 그대로 보인다. 접었을 때는
        정말 없는 쪽이 맞다.
      */}
      {open && (
        <dl id={panelId} className="mt-3 space-y-2 border-t border-(--color-line) pt-3">
          <Field label="이름" value={nickname} />
          {email ? (
            <Field
              label="이메일"
              value={email}
              note={emailVerified ? '확인됨' : '미확인'}
              noteTone={emailVerified ? 'ok' : 'warn'}
            />
          ) : (
            /*
              주소가 없는 계정이 있다 — 소셜로만 들어온 사람이다. 카카오·네이버·구글
              어디에도 **이메일을 요청하지 않기 때문에**(`server/oauth.ts` 의 scope,
              `/privacy` 1·3절) 받아 둔 주소 자체가 없다. 빈칸으로 두면 "왜 안 보이지" 가
              되므로 없는 이유를 적는다.
            */
            <Field label="이메일" value="없음" note="소셜 로그인만 쓰는 계정" />
          )}
          <Field label="로그인 수단" value={labels.join(' · ')} marks={providers} />
        </dl>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  note,
  noteTone,
  marks,
}: {
  label: string;
  value: string;
  note?: string;
  noteTone?: 'ok' | 'warn';
  marks?: SocialProvider[];
}) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="w-16 shrink-0 text-caption text-(--color-ink-soft)">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1.5">
        {marks?.map((p) => (
          <span key={p} className="shrink-0">
            <SocialMark provider={p} size={13} />
          </span>
        ))}
        {/* `break-all` — 긴 주소가 카드를 밀어 가로 스크롤을 만들지 않게 */}
        <span className="min-w-0 break-all text-meta">{value}</span>
        {note && (
          <span
            className={`shrink-0 text-caption ${
              noteTone === 'ok'
                ? 'text-(--color-plus)'
                : noteTone === 'warn'
                  ? 'text-(--color-minus)'
                  : 'text-(--color-ink-soft)'
            }`}
          >
            {note}
          </span>
        )}
      </dd>
    </div>
  );
}
