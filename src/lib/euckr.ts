import {
  EUCKR_LEAD_MAX,
  EUCKR_LEAD_MIN,
  EUCKR_TABLE,
  EUCKR_TRAIL_MAX,
  EUCKR_TRAIL_MIN,
  EUCKR_TRAIL_SPAN,
} from './euckr-table';

/**
 * EUC-KR(CP949) 디코더.
 *
 * 기상청 특보 API 는 EUC-KR 로만 응답하는데(`charset=utf-8` 무시), NAS 의 Node 18 은
 * **small-icu** 라 `new TextDecoder('euc-kr')` 가 `RangeError` 를 던진다.
 * 그래서 표(생성물)를 들고 직접 읽는다 — 의존성 없이, 런타임 ICU 와 무관하게 동작한다.
 *
 * 실행 환경이 euc-kr 을 지원하면 그쪽을 먼저 쓴다(같은 결과, 더 빠르다).
 */

let native: TextDecoder | null | undefined;

function nativeDecoder(): TextDecoder | null {
  if (native === undefined) {
    try {
      native = new TextDecoder('euc-kr');
    } catch {
      native = null; // small-icu — 표로 읽는다
    }
  }
  return native;
}

/** EUC-KR 바이트 → 문자열. 매핑이 없는 바이트는 `?` 로 둔다(전체를 버리지 않는다). */
export function decodeEucKr(bytes: Uint8Array): string {
  const builtin = nativeDecoder();
  if (builtin) return builtin.decode(bytes);
  return decodeWithTable(bytes);
}

/**
 * 표만 써서 읽는다 (NAS 와 동일한 경로).
 *
 * 테스트에서 이 함수를 직접 쓴다 — 개발 머신에는 full-icu 가 있어서 `decodeEucKr` 은
 * 내장 디코더로 빠져버리고, **운영에서 실제로 도는 코드가 검증되지 않기 때문이다.**
 */
export function decodeWithTable(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;

    // ASCII 는 그대로 (특보 응답의 숫자·구분자·지역코드가 여기에 해당한다)
    if (b < 0x80) {
      out += String.fromCharCode(b);
      continue;
    }

    const trail = bytes[i + 1];
    if (
      b >= EUCKR_LEAD_MIN &&
      b <= EUCKR_LEAD_MAX &&
      trail !== undefined &&
      trail >= EUCKR_TRAIL_MIN &&
      trail <= EUCKR_TRAIL_MAX
    ) {
      const index = (b - EUCKR_LEAD_MIN) * EUCKR_TRAIL_SPAN + (trail - EUCKR_TRAIL_MIN);
      const ch = EUCKR_TABLE[index];
      out += ch && ch !== '�' ? ch : '?';
      i += 1; // 후행 바이트 소비
      continue;
    }

    out += '?';
  }
  return out;
}

/**
 * 문자열 → EUC-KR 바이트. **테스트·진단용**이다(실행 경로에서는 쓰지 않는다).
 *
 * 손으로 적은 16진수로 디코더를 검증하려다 `b1 ba` 를 '보'로 착각해 테스트가 틀렸다.
 * 표에서 거꾸로 찾으면 그런 실수가 원천적으로 안 생긴다.
 */
export function encodeEucKr(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code < 0x80) {
      out.push(code);
      continue;
    }
    const index = EUCKR_TABLE.indexOf(ch);
    if (index < 0) throw new Error(`EUC-KR 로 표현할 수 없는 문자: ${ch}`);
    out.push(
      EUCKR_LEAD_MIN + Math.floor(index / EUCKR_TRAIL_SPAN),
      EUCKR_TRAIL_MIN + (index % EUCKR_TRAIL_SPAN),
    );
  }
  return new Uint8Array(out);
}
