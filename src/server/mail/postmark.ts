/**
 * 메일 발송 — Postmark.
 *
 * ## 왜 SDK 를 쓰지 않는가
 *
 * Postmark 의 발송 API 는 **헤더 하나와 JSON 하나**다. `postmark` 패키지를 넣으면
 * 의존성과 그 전이 의존성이 따라오는데 우리가 쓰는 것은 그 한 호출이다. 이 저장소는
 * 같은 판단을 이미 여러 번 했다 (카카오 OAuth 직접 구현, `qrcode-generator` 외
 * 무의존 QR). `fetch` 하나로 끝난다.
 *
 * ## 이 모듈이 지키는 것
 *
 * 1. **절대 던지지 않는다.** 메일 발송 실패로 가입이 실패하면 안 된다 — 사용자는
 *    계정이 만들어졌는지도 모르는 상태가 된다. 결과를 값으로 돌려주고, 호출부가
 *    "보냈다 / 못 보냈다" 를 화면에 적는다.
 * 2. **토큰도, 본문도 로그에 남기지 않는다.** 본문에는 확인 링크(= 토큰)가 들어 있다.
 *    로그로 새면 그 링크를 아무나 쓸 수 있다. 남기는 것은 수신 도메인과 결과 코드뿐이다.
 * 3. **보내면 반송될 주소로는 보내지 않는다** (`lib/mail-address.ts`). 반송이 쌓이면
 *    발송 평판이 깎여 **진짜 사용자 메일이 스팸함으로 간다.**
 * 4. **설정이 없으면 조용히 비활성**이다. 로컬 개발에 Postmark 토큰을 요구하지 않는다 —
 *    토큰 없이도 가입·로그인이 전부 동작해야 한다 (`reason: 'disabled'`).
 *
 * ## 운영 메모
 *
 * 이 Postmark 서버(`dhub server`)는 **TripHub 전용이 아니다** — 다른 D-HUB 서비스의
 * 알림도 같은 서버로 나간다. 그래서 모든 발송에 `Tag` 를 붙인다. 대시보드에서
 * TripHub 메일만 걸러 보고, 반송·스팸 신고가 어느 쪽에서 났는지 구분하기 위해서다.
 */
import { deliverability, domainOf } from '@/lib/mail-address';
import { env } from '@/server/env';

/** Postmark 발송 엔드포인트 */
const ENDPOINT = 'https://api.postmarkapp.com/email';

/**
 * 10초. 메일 발송은 **가입 응답 경로에 들어 있다** — 여기서 오래 끌면 사용자가
 * 가입이 멈춘 것으로 보고 새로고침한다. Postmark 는 보통 1초 안에 답한다.
 */
const TIMEOUT_MS = 10_000;

export interface MailMessage {
  to: string;
  subject: string;
  /** 본문 — 둘 다 보낸다 (텍스트만 보는 클라이언트가 아직 있다) */
  text: string;
  html: string;
  /** Postmark 대시보드 분류용 (예: `triphub-verify`) */
  tag: string;
}

export type MailResult =
  | { ok: true; messageId: string }
  | {
      ok: false;
      reason:
        /** 토큰이 없다 — 로컬 개발 기본 상태 */
        | 'disabled'
        /** 보내면 확실히 반송되는 주소 (테스트용 예약 도메인 등) */
        | 'undeliverable'
        /** Postmark 가 거절했다 (비활성 수신자·잘못된 주소·계정 문제) */
        | 'rejected'
        /** 네트워크·시간 초과 — 다시 시도하면 될 수 있다 */
        | 'network';
      /** 로그·디버그용. **사용자 화면에 그대로 쓰지 않는다.** */
      detail: string;
    };

/** 발송이 설정돼 있는가. 화면이 "메일을 보낼 수 없습니다" 를 미리 안내하는 데 쓴다. */
export function mailerEnabled(): boolean {
  return env.postmarkToken !== null;
}

/**
 * 한 통 보낸다.
 *
 * 성공·실패를 **값으로** 돌려준다. 던지지 않는 이유는 이 파일 맨 위 주석에 있다.
 */
export async function sendMail(msg: MailMessage): Promise<MailResult> {
  const token = env.postmarkToken;
  if (!token) {
    return { ok: false, reason: 'disabled', detail: 'POSTMARK_SERVER_TOKEN 없음' };
  }

  /**
   * **보내기 전에 막는다.** 스모크 테스트는 `...@triphub.invalid` 로 가입하는데,
   * 그 주소로 보내면 매 실행마다 하드 반송이 한 건씩 쌓인다 (`lib/mail-address.ts`).
   */
  const can = deliverability(msg.to);
  if (!can.deliverable) {
    return { ok: false, reason: 'undeliverable', detail: can.reason };
  }

  /** 로그에 쓸 수 있는 수신자 표현 — 로컬파트는 남기지 않는다 */
  const domain = domainOf(msg.to) ?? '?';

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Postmark-Server-Token': token,
      },
      body: JSON.stringify({
        From: env.mailFrom,
        To: msg.to,
        Subject: msg.subject,
        TextBody: msg.text,
        HtmlBody: msg.html,
        Tag: msg.tag,
        MessageStream: 'outbound',
        /**
         * **열람·클릭 추적을 끈다.** 개인정보처리방침에 추적한다고 적지 않았고,
         * 확인 메일은 추적해서 얻을 것이 없다. 켜면 링크가 Postmark 도메인으로
         * 바뀌어 사용자가 보는 주소도 우리 것이 아니게 된다.
         */
        TrackOpens: false,
        TrackLinks: 'None',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });

    /**
     * Postmark 는 실패도 200 이 아닌 코드 + `ErrorCode` 로 답한다.
     * 본문을 그대로 로그에 넣지 않는다 — 요청 본문이 되돌아오는 경우가 있다.
     */
    const data = (await res.json().catch(() => null)) as {
      MessageID?: string;
      ErrorCode?: number;
      Message?: string;
    } | null;

    if (res.ok && data?.MessageID) {
      return { ok: true, messageId: data.MessageID };
    }

    const code = data?.ErrorCode ?? res.status;
    /**
     * 되돌릴 수 없는 거절과 일시적 실패를 나눈다 — 호출부가 "다시 보내기" 를
     * 보여줄지 결정한다.
     *
     * - `300` 잘못된 요청/주소, `406` 비활성 수신자(이전에 하드 반송·스팸 신고),
     *   `401`·`402` 토큰·계정 문제 → 다시 눌러도 같다.
     * - 5xx·네트워크 → 다시 시도하면 될 수 있다.
     */
    const permanent = code === 300 || code === 406 || code === 401 || code === 402 || res.status === 422;
    console.error('[mail] 발송 실패', { domain, tag: msg.tag, status: res.status, code });
    return {
      ok: false,
      reason: permanent ? 'rejected' : 'network',
      detail: `postmark ${res.status}/${code}`,
    };
  } catch (err) {
    // 시간 초과(AbortError)·DNS·TLS — 메시지 첫 줄만 남긴다
    const detail = err instanceof Error ? `${err.name}: ${err.message.split('\n')[0]}` : 'unknown';
    console.error('[mail] 발송 오류', { domain, tag: msg.tag, detail });
    return { ok: false, reason: 'network', detail };
  }
}
