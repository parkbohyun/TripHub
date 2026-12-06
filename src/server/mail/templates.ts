/**
 * 메일 본문.
 *
 * ## 규칙
 *
 * 1. **텍스트와 HTML 을 둘 다 만든다.** 텍스트만 보는 클라이언트가 아직 있고,
 *    HTML 을 막아 둔 환경에서 빈 메일이 도착하면 사용자는 피싱으로 받아들인다.
 * 2. **외부 자원을 넣지 않는다.** 이미지도 글꼴도 없다 — 대부분의 메일 앱이 원격
 *    이미지를 막고(그게 맞다), 막힌 자리에 깨진 틀이 남으면 오히려 수상해 보인다.
 *    로고 자리는 이모지로 대신한다.
 * 3. **링크 원문을 본문에 적는다.** 버튼이 동작하지 않는 환경이 있고, 무엇보다
 *    사용자가 **어디로 가는 링크인지 눈으로 확인**할 수 있어야 한다.
 * 4. **사용자 입력은 반드시 이스케이프한다.** 닉네임은 사용자가 쓴 값이고 그대로
 *    HTML 에 넣으면 메일 안에서 태그가 살아난다.
 * 5. **본문에 비밀을 쓰지 않는다.** 확인 링크 자체가 비밀이라 그 외에는 아무것도
 *    넣지 않는다 — 비밀번호·계정 상태·다른 주소를 적지 않는다.
 */
import { expiryLabel, RESET_TTL_MS } from '@/lib/email-token';
import type { MailMessage } from './postmark';

/** HTML 에 넣기 전에 반드시 통과시킨다 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 메일 틀. 가로폭을 좁게 고정하고(560px) 색은 밝은 쪽 하나만 쓴다 —
 * 메일 클라이언트의 다크 모드 처리가 서로 다르고, `prefers-color-scheme` 를
 * 지원하지 않는 곳에서 어두운 배경에 어두운 글자가 되는 사고가 흔하다.
 */
function shell(inner: string): string {
  return [
    '<div style="margin:0;padding:24px 12px;background:#f5f5f4;">',
    '<div style="max-width:560px;margin:0 auto;padding:28px 24px;background:#ffffff;',
    'border:1px solid #e7e5e4;border-radius:16px;',
    'font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'Apple SD Gothic Neo\',',
    "'Malgun Gothic',sans-serif;color:#1c1917;font-size:15px;line-height:1.7;\">",
    inner,
    '</div>',
    '<p style="max-width:560px;margin:14px auto 0;padding:0 4px;color:#78716c;font-size:12px;',
    'font-family:-apple-system,BlinkMacSystemFont,sans-serif;text-align:center;">',
    'TripHub · 같이 일정 짜고 지출은 자동으로 N분의 1',
    '</p>',
    '</div>',
  ].join('');
}

/** 본문 안의 버튼. 메일에서는 `<a>` 에 패딩을 주는 방식이 가장 넓게 동작한다. */
function button(url: string, label: string): string {
  return [
    `<a href="${escapeHtml(url)}" `,
    'style="display:inline-block;padding:13px 22px;background:#1c1917;color:#ffffff;',
    'text-decoration:none;border-radius:12px;font-weight:600;font-size:15px;">',
    escapeHtml(label),
    '</a>',
  ].join('');
}

export interface VerificationMailInput {
  nickname: string;
  /** 확인 페이지 전체 주소 (토큰 포함) */
  url: string;
}

/**
 * 메일 확인 요청.
 *
 * 제목에 `[TripHub]` 를 붙이는 이유: 받은 사람이 **무엇에 관한 메일인지 열기 전에**
 * 알아야 한다. 발신 주소가 `dhub@d-hub.kr`(다른 서비스와 공유)라서 발신자만으로는
 * 알 수 없다.
 *
 * "본인이 요청하지 않았다면" 문단을 반드시 넣는다 — 누군가 남의 주소로 가입을
 * 시도했을 때 그 주소의 주인이 **무엇을 해야 하는지(아무것도)** 를 알려 준다.
 * 여기서 "링크를 누르지 마세요" 라고만 적으면 불안만 남긴다.
 */
export function verificationMail(input: VerificationMailInput): Omit<MailMessage, 'to'> {
  const name = input.nickname.trim() || '회원';
  const ttl = expiryLabel();

  const text = [
    `${name}님, TripHub 가입을 확인해 주세요.`,
    '',
    '아래 주소를 열면 이메일 확인이 끝납니다.',
    input.url,
    '',
    `이 링크는 ${ttl} 동안만 유효하고 한 번만 쓸 수 있습니다.`,
    '',
    '본인이 가입하지 않았다면 이 메일을 지우셔도 됩니다 —',
    '링크를 누르지 않으면 이 주소로는 아무것도 진행되지 않습니다.',
    '',
    '— TripHub',
  ].join('\n');

  const html = shell(
    [
      '<p style="margin:0 0 6px;font-size:28px;">🧳</p>',
      `<p style="margin:0 0 18px;font-size:17px;font-weight:700;">${escapeHtml(name)}님, 이메일을 확인해 주세요</p>`,
      '<p style="margin:0 0 22px;color:#44403c;">',
      'TripHub 가입에 이 주소를 쓰셨습니다. 아래 버튼을 누르면 확인이 끝납니다.',
      '</p>',
      `<p style="margin:0 0 22px;">${button(input.url, '이메일 확인하기')}</p>`,
      '<p style="margin:0 0 6px;color:#78716c;font-size:13px;">버튼이 눌리지 않으면 이 주소를 복사해 주세요</p>',
      '<p style="margin:0 0 22px;padding:10px 12px;background:#f5f5f4;border-radius:10px;',
      'word-break:break-all;font-size:12px;color:#44403c;">',
      escapeHtml(input.url),
      '</p>',
      '<p style="margin:0 0 18px;padding-top:18px;border-top:1px solid #e7e5e4;color:#78716c;font-size:13px;">',
      `이 링크는 <strong>${escapeHtml(ttl)}</strong> 동안만 유효하고 한 번만 쓸 수 있습니다.`,
      '</p>',
      '<p style="margin:0;color:#78716c;font-size:13px;">',
      '본인이 가입하지 않았다면 이 메일을 지우셔도 됩니다 — 링크를 누르지 않으면 이 주소로는 아무것도 진행되지 않습니다.',
      '</p>',
    ].join(''),
  );

  /**
   * `to` 는 **담지 않는다** — 주소를 아는 쪽은 저장소다. 빈 문자열을 넣어 두면
   * 호출부가 덮어쓰기를 빠뜨렸을 때 빈 주소로 발송을 시도한다. 타입에서 빼서
   * 컴파일 단계에 막는다.
   */
  return {
    subject: '[TripHub] 이메일 확인',
    text,
    html,
    tag: 'triphub-verify',
  };
}

export interface ResetMailInput {
  nickname: string;
  /** 재설정 페이지 전체 주소 (토큰 포함) */
  url: string;
}

/**
 * 비밀번호 재설정.
 *
 * ## 확인 메일과 **다르게** 써야 하는 것
 *
 * 이 메일은 받는 사람이 **요청하지 않았을 수도 있다.** 누군가 그 주소를 넣고
 * "비밀번호 찾기" 를 눌렀을 수 있고, 그때 이 메일은 불안을 만든다. 그래서:
 *
 * 1. **무엇이 아직 일어나지 않았는지 먼저 말한다** — "링크를 누르지 않으면
 *    비밀번호는 그대로입니다". 이게 가장 중요한 한 줄이다. 대부분의 재설정 메일이
 *    "요청하지 않았다면 무시하세요" 로 끝내는데, 그건 **지금 안전한지**를 말해주지 않는다.
 * 2. **결과를 미리 알린다** — 바꾸면 모든 기기에서 로그아웃된다. 누른 뒤에 알게 되면
 *    "왜 다 로그아웃됐지" 가 된다.
 * 3. 유효기간을 적는다 (1시간). 확인 메일보다 짧은 이유가 사용자에게는 보이지
 *    않으므로 숫자만 분명히 적는다.
 */
export function passwordResetMail(input: ResetMailInput): Omit<MailMessage, 'to'> {
  const name = input.nickname.trim() || '회원';
  const ttl = expiryLabel(RESET_TTL_MS / 3600000);

  const text = [
    `${name}님, 비밀번호를 다시 정하실 수 있습니다.`,
    '',
    '아래 주소를 열면 새 비밀번호를 정하는 화면이 나옵니다.',
    input.url,
    '',
    `이 링크는 ${ttl} 동안만 유효하고 한 번만 쓸 수 있습니다.`,
    '비밀번호를 바꾸면 로그인된 모든 기기에서 로그아웃됩니다.',
    '',
    '본인이 요청하지 않았다면 이 메일을 지우셔도 됩니다 —',
    '링크를 누르지 않으면 비밀번호는 그대로이고, 아무것도 바뀌지 않습니다.',
    '',
    '— TripHub',
  ].join('\n');

  const html = shell(
    [
      '<p style="margin:0 0 6px;font-size:28px;">🔑</p>',
      `<p style="margin:0 0 18px;font-size:17px;font-weight:700;">${escapeHtml(name)}님, 비밀번호를 다시 정하세요</p>`,
      '<p style="margin:0 0 22px;color:#44403c;">',
      '아래 버튼을 누르면 새 비밀번호를 정하는 화면이 나옵니다.',
      '</p>',
      `<p style="margin:0 0 22px;">${button(input.url, '비밀번호 다시 정하기')}</p>`,
      '<p style="margin:0 0 6px;color:#78716c;font-size:13px;">버튼이 눌리지 않으면 이 주소를 복사해 주세요</p>',
      '<p style="margin:0 0 22px;padding:10px 12px;background:#f5f5f4;border-radius:10px;',
      'word-break:break-all;font-size:12px;color:#44403c;">',
      escapeHtml(input.url),
      '</p>',
      '<p style="margin:0 0 10px;padding-top:18px;border-top:1px solid #e7e5e4;color:#78716c;font-size:13px;">',
      `이 링크는 <strong>${escapeHtml(ttl)}</strong> 동안만 유효하고 한 번만 쓸 수 있습니다.`,
      '</p>',
      '<p style="margin:0 0 18px;color:#78716c;font-size:13px;">',
      '비밀번호를 바꾸면 <strong>로그인된 모든 기기에서 로그아웃</strong>됩니다.',
      '</p>',
      /*
        요청하지 않은 사람이 읽을 가능성이 높은 문단이다. "무시하세요" 로 끝내지 않고
        **지금 안전하다**는 사실을 적는다.
      */
      '<p style="margin:0;padding:12px 14px;background:#f5f5f4;border-radius:10px;color:#44403c;font-size:13px;">',
      '본인이 요청하지 않으셨다면 이 메일을 지우셔도 됩니다. ',
      '<strong>링크를 누르지 않으면 비밀번호는 그대로이고, 아무것도 바뀌지 않습니다.</strong>',
      '</p>',
    ].join(''),
  );

  return {
    subject: '[TripHub] 비밀번호 재설정',
    text,
    html,
    tag: 'triphub-password-reset',
  };
}
