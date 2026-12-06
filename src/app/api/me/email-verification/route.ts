import { handler, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { sendVerificationMail, verificationStatus } from '@/server/repo/email-verification';

export const dynamic = 'force-dynamic';

/**
 * 내 메일 확인 상태 — 배너·설정 화면이 "확인됨 / 미확인 · 다시 보내기" 를 그리는 데 쓴다.
 *
 * `canSend` 를 서버가 계산해 내려주는 이유: 쿨다운과 하루 한도의 **기준은 서버에만
 * 있다.** 화면이 따로 계산하면 두 벌이 되고, 기준이 어긋나면 눌렀는데 429 가 나는
 * 버튼이 생긴다.
 */
export const GET = handler(async () => {
  const user = await requireUser();
  return json(await verificationStatus(user.id));
});

/**
 * 확인 메일 보내기 (처음 발송 · 재발송 같은 경로).
 *
 * **발송 실패를 오류로 만들지 않는다** — 200 에 `sent: false` 와 이유를 담는다.
 * 토큰은 이미 만들어졌고(= 한도를 썼고), 사용자가 할 일은 "다시 눌러보기" 또는
 * "스팸함 확인" 이라서 둘을 구분해 안내해야 한다. 500 으로 던지면 그 구분이 사라진다.
 *
 * 반대로 **보낼 수 없는 상태**(이미 확인됨 · 한도 초과 · 이메일 없음)는 던진다.
 * 그건 사용자가 알아야 하는 상태이고 문구가 그대로 화면에 뜬다.
 */
export const POST = handler(async () => {
  const user = await requireUser();
  const outcome = await sendVerificationMail(user.id);

  if (outcome.sent) return json({ ok: true, sent: true });

  /**
   * 왜 못 보냈는지를 **사용자 말로** 바꿔서 내려준다. `reason` 코드도 함께 보내
   * 화면이 "다시 보내기" 를 띄울지 결정하게 한다 (`rejected` 는 다시 눌러도 같다).
   */
  const message =
    outcome.reason === 'disabled'
      ? '지금은 메일을 보낼 수 없습니다. 잠시 후 다시 시도해 주세요.'
      : outcome.reason === 'undeliverable'
        ? '그 주소로는 메일을 보낼 수 없습니다. 주소를 다시 확인해 주세요.'
        : outcome.reason === 'rejected'
          ? '메일 서버가 이 주소를 거부했습니다. 다른 주소를 쓰거나 스팸 설정을 확인해 주세요.'
          : '메일 발송이 실패했습니다. 잠시 후 다시 시도해 주세요.';

  return json({ ok: true, sent: false, reason: outcome.reason, message });
});
