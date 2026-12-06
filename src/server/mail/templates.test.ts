import { describe, expect, it } from 'vitest';
import { escapeHtml, verificationMail } from './templates';

describe('escapeHtml', () => {
  it('태그를 무력화한다', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
  });

  it('속성을 깨고 나올 수 있는 따옴표도 바꾼다', () => {
    expect(escapeHtml(`" onmouseover='x'`)).toBe('&quot; onmouseover=&#39;x&#39;');
  });

  /** `&` 를 먼저 바꾸지 않으면 이미 이스케이프된 값이 두 번 풀린다 */
  it('& 를 먼저 처리한다', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('평범한 한글은 그대로', () => {
    expect(escapeHtml('박보현')).toBe('박보현');
  });
});

describe('verificationMail', () => {
  const url = 'https://trip.d-hub.kr/verify-email?token=abc_123-XYZ';

  it('텍스트와 HTML 을 모두 만든다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.text.length).toBeGreaterThan(50);
    expect(mail.html.length).toBeGreaterThan(200);
  });

  /** 받는 사람이 열기 전에 무엇인지 알아야 한다 — 발신 주소는 다른 서비스와 공유한다 */
  it('제목에 [TripHub] 가 붙는다', () => {
    expect(verificationMail({ nickname: '보현', url }).subject).toContain('[TripHub]');
  });

  it('Postmark 분류용 태그가 붙는다', () => {
    expect(verificationMail({ nickname: '보현', url }).tag).toBe('triphub-verify');
  });

  /** `to` 가 타입에 없다 — 호출부가 채운다 (빈 주소 발송을 컴파일에서 막는다) */
  it('수신자를 담지 않는다', () => {
    expect('to' in verificationMail({ nickname: '보현', url })).toBe(false);
  });

  it('링크를 텍스트·HTML 양쪽에 넣는다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.text).toContain(url);
    expect(mail.html).toContain('href="https://trip.d-hub.kr/verify-email?token=abc_123-XYZ"');
  });

  /** 버튼이 안 눌리는 환경이 있고, 어디로 가는 링크인지 눈으로 봐야 한다 */
  it('HTML 에도 링크 원문을 적는다 (복사용)', () => {
    const mail = verificationMail({ nickname: '보현', url });
    // href 말고 본문에도 한 번 더 — 2회 이상 등장
    const count = mail.html.split('verify-email?token=abc_123-XYZ').length - 1;
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it('유효기간을 적는다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.text).toContain('24시간');
    expect(mail.html).toContain('24시간');
  });

  /** 남의 주소로 누가 가입을 시도했을 때, 그 주인이 무엇을 해야 하는지 알려 준다 */
  it('본인이 가입하지 않은 경우를 안내한다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.text).toContain('본인이 가입하지 않았다면');
    expect(mail.html).toContain('본인이 가입하지 않았다면');
  });

  /* ── 닉네임은 사용자 입력이다 ── */

  it('닉네임의 HTML 을 이스케이프한다', () => {
    const mail = verificationMail({ nickname: '<img src=x onerror=alert(1)>', url });
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img');
  });

  it('빈 닉네임은 "회원" 으로 대체한다 — "님," 만 남지 않게', () => {
    const mail = verificationMail({ nickname: '   ', url });
    expect(mail.text).toContain('회원님');
    expect(mail.html).toContain('회원님');
  });

  /**
   * 링크 자체가 비밀이다. 그 외의 계정 정보를 본문에 넣지 않는다 —
   * 메일은 전달·백업되고 우리가 통제할 수 없는 곳에 남는다.
   */
  it('비밀번호·해시 같은 단어가 본문에 없다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.text).not.toMatch(/비밀번호|scrypt/);
    expect(mail.html).not.toMatch(/비밀번호|scrypt/);
  });

  /** 원격 이미지는 대부분 차단된다 — 깨진 틀이 남으면 피싱처럼 보인다 */
  it('외부 자원을 참조하지 않는다', () => {
    const mail = verificationMail({ nickname: '보현', url });
    expect(mail.html).not.toContain('<img');
    expect(mail.html).not.toContain('@import');
    expect(mail.html).not.toContain('<link');
    expect(mail.html).not.toContain('<script');
  });

  /** URL 안의 `&` 가 이스케이프되지 않으면 메일 클라이언트가 링크를 깬다 */
  it('링크의 & 를 HTML 에서 이스케이프한다', () => {
    const mail = verificationMail({
      nickname: '보현',
      url: 'https://trip.d-hub.kr/verify-email?token=a&next=/welcome',
    });
    expect(mail.html).toContain('token=a&amp;next=/welcome');
  });
});
