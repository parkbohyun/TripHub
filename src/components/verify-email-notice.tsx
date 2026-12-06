'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui';

interface Status {
  email: string | null;
  verified: boolean;
  lastSentAt: string | null;
  canSend: boolean;
  retryAt: string | null;
  mailerEnabled: boolean;
}

/**
 * 미확인 이메일 안내 — **막지 않고 알린다.**
 *
 * 확인을 로그인 조건으로 걸지 않기로 했으므로(`0014`), 남은 수단은 이 배너다.
 * 그래서 두 가지를 동시에 지켜야 한다:
 *
 * 1. **눈에 보여야 한다.** 안 보이면 아무도 확인하지 않고, 확인을 전제로 하는
 *    기능(비밀번호 재설정)을 나중에 붙일 수 없다.
 * 2. **길을 막아서는 안 된다.** 홈 화면 맨 위에 닫을 수 없는 경고를 띄우면 앱을
 *    쓸 때마다 밀어내야 하는 장애물이 된다.
 *
 * 그래서 **접을 수 있게** 두되 접은 상태를 저장하지 않는다. 다음에 들어오면 다시
 * 보인다 — 영구히 숨길 수 있게 하면 1번이 무너지고, 못 숨기게 하면 2번이 무너진다.
 *
 * ## 왜 클라이언트에서 상태를 가져오는가
 *
 * 쿨다운(60초)·하루 한도(5회)의 기준은 **서버에만** 있다. 화면이 따로 계산하면
 * 두 벌이 되고, 어긋나면 눌렀는데 429 가 나는 버튼이 생긴다. 서버가 `canSend` 를
 * 직접 내려준다.
 */
export function VerifyEmailNotice({
  /** 가입 직후 넘어온 발송 결과 (`?mail=sent|failed`) — 첫 문구를 정한다 */
  initialMail,
}: {
  initialMail?: 'sent' | 'failed';
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 이번 화면에서 버튼으로 보낸 결과 — 서버 상태와 구분해서 보여준다 */
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () =>
    fetch('/api/me/email-verification', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Status | null) => setStatus(d))
      .catch(() => setStatus(null));

  useEffect(() => {
    void load();
  }, []);

  /**
   * 확인이 끝났거나, 이메일이 없거나(카카오 전용 계정), 아직 못 불러왔으면
   * **아무것도 그리지 않는다.** 카카오만 쓰는 사람에게 이메일 확인을 재촉하는 것은
   * 할 일이 아니라 소음이다.
   */
  if (!status || status.verified || !status.email || hidden) return null;

  async function resend() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/me/email-verification', { method: 'POST' });
      const data = (await res.json()) as { sent?: boolean; message?: string; error?: string };
      if (!res.ok) {
        // 한도·쿨다운(429)·이미 확인됨(409) — 서버 문구를 그대로 쓴다
        setResult({ ok: false, text: data.error ?? '보내지 못했습니다' });
      } else if (data.sent) {
        setResult({ ok: true, text: '확인 메일을 다시 보냈습니다. 메일함을 확인해 주세요.' });
      } else {
        setResult({ ok: false, text: data.message ?? '보내지 못했습니다' });
      }
    } catch {
      setResult({ ok: false, text: '네트워크 상태를 확인해 주세요' });
    } finally {
      setBusy(false);
      // 쿨다운이 걸렸으므로 버튼 상태를 다시 받아 온다
      void load();
    }
  }

  /** 첫 문구 — 가입 직후에는 발송 결과를 그대로 말한다 */
  const headline =
    initialMail === 'failed'
      ? '확인 메일을 보내지 못했습니다'
      : initialMail === 'sent'
        ? '확인 메일을 보냈습니다'
        : '이메일 확인이 남아 있습니다';

  return (
    <section
      /**
       * `aria-live` 를 쓰지 않는다 — 페이지에 처음부터 있는 내용이라 알림이 아니다.
       * 재발송 결과만 아래에서 `role="status"` 로 알린다.
       */
      className="mb-5 rounded-(--radius-card) border border-(--color-brand)/30 bg-(--color-brand-soft) px-4 py-3.5"
    >
      <div className="flex items-start gap-2.5">
        <span aria-hidden className="pt-0.5 text-[15px]">
          ✉️
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">{headline}</p>
          <p className="pt-1 text-[13px] leading-relaxed text-(--color-ink-soft)">
            <strong className="font-medium">{status.email}</strong> 로 보낸 링크를 열면 끝납니다.
            {/*
              **스팸함을 먼저 말한다.** 메일이 안 왔다는 문의의 대부분이 스팸함이고,
              그 사실을 모르면 "다시 보내기" 만 반복한다.
            */}
            <br />
            메일이 보이지 않으면 <strong className="font-medium">스팸함</strong>을 확인해 주세요.
          </p>

          {result && (
            <p
              role="status"
              className={`pt-2 text-[13px] leading-relaxed ${
                result.ok ? 'text-(--color-plus)' : 'text-(--color-minus)'
              }`}
            >
              {result.text}
            </p>
          )}

          <div className="flex items-center gap-1.5 pt-2.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={resend}
              state={busy ? 'loading' : 'idle'}
              loadingLabel="보내는 중…"
              disabled={!status.canSend}
            >
              {status.canSend ? '다시 보내기' : '잠시 후 가능'}
            </Button>
            {/*
              접은 상태를 **저장하지 않는다.** 영구히 숨길 수 있으면 아무도 확인하지
              않게 되고, 못 숨기게 하면 매번 밀어내야 하는 장애물이 된다.
            */}
            <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
              나중에
            </Button>
          </div>

          {!status.mailerEnabled && (
            <p className="pt-2 text-[12px] text-(--color-ink-soft)">
              지금은 메일 발송이 설정되지 않아 보낼 수 없습니다.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
