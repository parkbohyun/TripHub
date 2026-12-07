/**
 * 토스 송금 딥링크 조립.
 *
 * 형식은 토스 앱이 **스스로 송금 QR 을 만들 때** 쓰는 것과 같다:
 *   `supertoss://send?amount=12000&bank=카카오뱅크&accountNo=3333011234567&origin=qr`
 *
 * 그러나 **토스가 공개한 API 가 아니다.** 문서도 없고 은행명 목록도 공표된 게 없다.
 * 그래서 이 파일은 두 가지를 전제로 쓴다.
 *
 *  1. **언젠가 조용히 깨진다.** 스킴이 실패해도 브라우저는 아무 신호를 주지 않으므로
 *     (감지가 불가능하다) 화면은 항상 계좌 복사를 같이 노출한다. 링크가 죽어도 정산은 굴러간다.
 *  2. **은행명은 우리가 확신할 수 없다.** `TOSS_BANKS` 는 토스 은행 선택 화면에 보이는
 *     표기를 옮긴 것이고 검증된 목록이 아니다. 그래서 직접 입력을 허용하고,
 *     사용자가 "무엇이 링크에 들어가는지" 화면에서 볼 수 있게 한다.
 *
 * `origin` 은 넣지 않는다. 토스가 QR 전용 화면을 띄울 수 있는데 그걸 확인할 방법이 없다.
 */

/** 은행 선택 목록. **검증된 목록이 아니다** — 안 맞으면 직접 입력으로 넘어간다. */
export const TOSS_BANKS = [
  '국민',
  '신한',
  '우리',
  '하나',
  '농협',
  '기업',
  '카카오뱅크',
  '토스뱅크',
  '케이뱅크',
  'SC제일',
  '한국씨티',
  '새마을금고',
  '신협',
  '우체국',
  '산업',
  '수협',
  '부산',
  '경남',
  '대구',
  '광주',
  '전북',
  '제주',
  '미래에셋증권',
  '삼성증권',
  'NH투자증권',
  '한국투자증권',
  '키움증권',
  'KB증권',
  '신한투자증권',
  '토스증권',
] as const;

/**
 * 화면에서 고를 때의 묶음.
 *
 * **평면 목록(`TOSS_BANKS`)을 깨지 않고 더한다.** 딥링크는 평면 목록만 알면 되고
 * (`toss.test.ts` 가 "목록의 모든 은행명으로 링크가 만들어진다" 를 검사한다),
 * 그룹은 **화면의 사정**이다. 둘을 한 자료구조로 묶으면 그룹을 고칠 때마다 링크 테스트가
 * 깨지고, 반대로 은행을 더할 때 그룹에서 빠뜨려 **고를 수 없는 은행**이 생긴다.
 * 후자는 `toss.test.ts` 가 합집합으로 막는다.
 *
 * 30개를 평면으로 늘어놓으면 '광주' 하나를 찾는 유일한 방법이 전부 읽는 것이다.
 */
export const TOSS_BANK_GROUPS = [
  { label: '시중은행', banks: ['국민', '신한', '우리', '하나', '농협', '기업', 'SC제일', '한국씨티'] },
  { label: '인터넷은행', banks: ['카카오뱅크', '토스뱅크', '케이뱅크'] },
  {
    label: '지방·특수',
    banks: ['새마을금고', '신협', '우체국', '산업', '수협', '부산', '경남', '대구', '광주', '전북', '제주'],
  },
  {
    label: '증권사',
    banks: [
      '미래에셋증권',
      '삼성증권',
      'NH투자증권',
      '한국투자증권',
      '키움증권',
      'KB증권',
      '신한투자증권',
      '토스증권',
    ],
  },
] as const satisfies readonly { label: string; banks: readonly string[] }[];

export interface PayoutAccount {
  bankName: string;
  accountNo: string;
}

/**
 * 계좌번호에서 숫자만 남긴다.
 *
 * 사람은 `3333-01-1234567`, `3333 01 1234567` 처럼 적는다. 토스에 넘길 때는 숫자만이어야
 * 하므로 **저장 시점에** 정규화한다 — 화면마다 다르게 다듬으면 어딘가는 반드시 빠뜨린다.
 */
export function normalizeAccountNo(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * 국내 계좌번호 길이 범위. 은행마다 10~14자리가 대부분이지만 증권·조합은 더 짧거나 길다.
 * 정확한 검증은 불가능하므로 **오타를 걸러낼 만큼만** 느슨하게 본다.
 */
export function isValidAccountNo(digits: string): boolean {
  return /^\d{6,20}$/.test(digits);
}

export function isValidBankName(name: string): boolean {
  const v = name.trim();
  return v.length > 0 && v.length <= 20;
}

/**
 * 토스 앱으로 열 수 있는지. `tossSendUrl` 이 null 을 주는 이유를 화면이 구분해야 해서
 * 조건을 따로 노출한다.
 *
 * 원화만 되는 이유: 딥링크의 `amount` 는 **원 단위 정수**다. 이 앱은 기준 통화가
 * JPY/USD 일 수 있고 그때 `amountMinor` 는 엔/센트라서, 그대로 넘기면 엉뚱한 금액이 뜬다.
 * 환산해서 넘길 수도 없다 — 토스는 원화 계좌로만 보낸다.
 */
export function isTossSupported(currency: string): boolean {
  return currency === 'KRW';
}

/**
 * 송금 딥링크. 넘길 수 없는 조건이면 **null** — 호출부가 버튼을 숨긴다.
 *
 * 파라미터 순서는 토스가 자기 QR 에 쓰는 순서(`amount` → `bank` → `accountNo`)를 따른다.
 * 파싱에 영향은 없겠지만, 확인된 형태에서 벗어나지 않는 쪽이 안전하다.
 */
export function tossSendUrl(input: {
  account: PayoutAccount | null | undefined;
  /** 기준 통화의 최소 단위 정수. KRW 에서는 곧 원. */
  amountMinor: number;
  currency: string;
}): string | null {
  const { account, amountMinor, currency } = input;
  if (!account) return null;
  if (!isTossSupported(currency)) return null;
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return null;

  const bank = account.bankName.trim();
  const accountNo = normalizeAccountNo(account.accountNo);
  if (!isValidBankName(bank) || !isValidAccountNo(accountNo)) return null;

  // 은행명이 한글이므로 인코딩이 필수다. URLSearchParams 는 공백을 `+` 로 바꾸므로 쓰지 않는다.
  const q = [
    `amount=${amountMinor}`,
    `bank=${encodeURIComponent(bank)}`,
    `accountNo=${accountNo}`,
  ].join('&');
  return `supertoss://send?${q}`;
}

/** 화면 표시용 — `카카오뱅크 3333011234567` */
export function accountLabel(account: PayoutAccount): string {
  return `${account.bankName.trim()} ${normalizeAccountNo(account.accountNo)}`;
}

/**
 * 뒤 4자리만 남기고 가린다. 정산 화면에서 **내가 보낼 상대**의 계좌는 전체를 보여주지만
 * (복사해서 은행 앱에 붙여야 한다), 그 외 자리에서는 이걸 쓴다.
 */
export function maskAccountNo(accountNo: string): string {
  const d = normalizeAccountNo(accountNo);
  if (d.length <= 4) return d;
  return `${'•'.repeat(Math.min(d.length - 4, 8))}${d.slice(-4)}`;
}
