import http2 from 'node:http2';
import { importPKCS8, SignJWT } from 'jose';
import { env } from './env';

/**
 * 애플 푸시(APNs) 발송 — iOS 앱의 알림.
 *
 * **토큰 인증(.p8)** 을 쓴다. 인증서 방식(.p12)은 해마다 갱신해야 하고 앱마다 따로 만들지만,
 * 키는 만료가 없고 한 개로 끝난다.
 *
 * ## 연결
 * APNs 는 **HTTP/2 전용**이다 (`fetch` 로는 못 보낸다 — Node 18 의 fetch 는 HTTP/1.1).
 * 서버마다 세션을 하나 열어 두고 재사용한다 — 애플이 알림마다 새 연결을 맺는 것을
 * 서비스 거부로 보고 막을 수 있다고 문서에 적어 두었다.
 *
 * ## sandbox / production
 * 개발 빌드 토큰은 sandbox 서버에서만 통한다. 앱이 어느 쪽인지 알려주지 않으므로
 * 모르는 토큰은 production 에 먼저 보내고 `BadDeviceToken` 이면 sandbox 로 다시 보낸다.
 * 통한 쪽을 호출자가 기록한다 (`apns_devices.environment`).
 */

const HOSTS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
} as const;

export type ApnsEnvironment = keyof typeof HOSTS;

export interface ApnsMessage {
  title: string;
  body: string;
  /** 알림을 눌렀을 때 웹뷰가 열 경로 */
  url: string;
  /** 같은 값의 알림은 서로를 대체한다 (웹 푸시의 `tag` 와 같은 역할) */
  tag?: string;
}

/** APNs 요청 본문. `url` 은 `aps` 밖에 둔다 — 앱이 눌림 이벤트의 `data` 로 받는다 */
export function apnsBody(msg: ApnsMessage): string {
  return JSON.stringify({
    aps: {
      alert: { title: msg.title, body: msg.body },
      sound: 'default',
      ...(msg.tag ? { 'thread-id': msg.tag } : {}),
    },
    url: msg.url,
  });
}

/** `apns-collapse-id` 는 64바이트까지다. 넘으면 400 이므로 잘라서 보낸다 */
export function collapseId(tag: string | undefined): string | undefined {
  if (!tag) return undefined;
  const bytes = Buffer.from(tag, 'utf8');
  return bytes.length <= 64 ? tag : bytes.subarray(0, 64).toString('utf8').replace(/�+$/, '');
}

export type ApnsOutcome =
  | { kind: 'sent'; environment: ApnsEnvironment }
  /** 토큰이 더 이상 유효하지 않다 → 행을 지운다 */
  | { kind: 'gone' }
  /**
   * **우리 키·설정이 틀렸다. 기기는 멀쩡하다.**
   *
   * 실패 횟수를 올리지 않는다 — 올리면 키 하나 잘못 넣은 동안 **모든 사용자의 등록이
   * 8회 만에 지워진다** (`push.ts` 의 `fail_count >= 8` 정리). 실제로 Sandbox 전용 키를
   * 넣었을 때 멀쩡한 기기가 5/8 까지 깎였다.
   */
  | { kind: 'misconfigured'; status: number; reason?: string }
  /** 일시적인 실패 → 실패 횟수를 올린다 */
  | { kind: 'failed'; status: number; reason?: string };

/**
 * 기기가 아니라 **우리 쪽 설정**이 틀렸을 때 오는 403 들.
 * 기기 탓이 아니므로 그 기기의 실패 예산을 쓰면 안 된다.
 */
const CONFIG_REASONS = new Set([
  // 키가 Sandbox 전용인데 production 으로 보냈다(또는 그 반대). 포털에서 키를 만들 때
  // Environment 를 "Sandbox & Production" 이 아니라 "Sandbox" 로 고르면 이것이 온다.
  'BadEnvironmentKeyInToken',
  'InvalidProviderToken',
  'MissingProviderToken',
  'ExpiredProviderToken',
  'Forbidden',
]);

/** 응답 해석 (테스트용으로 분리) */
export function classify(
  status: number,
  reason: string | undefined,
): 'sent' | 'gone' | 'wrong-env' | 'config' | 'failed' {
  if (status === 200) return 'sent';
  // 410 = 앱을 지웠거나 알림을 껐다. Unregistered 는 400 으로 오기도 한다
  if (status === 410 || reason === 'Unregistered') return 'gone';
  // 다른 환경의 토큰이면 BadDeviceToken 이다 (형식이 틀린 토큰도 같다 — 양쪽에서 다 틀리면 gone)
  if (status === 400 && reason === 'BadDeviceToken') return 'wrong-env';
  if (status === 403 && reason !== undefined && CONFIG_REASONS.has(reason)) return 'config';
  return 'failed';
}

/* ─────────────────────────── 인증 토큰 ─────────────────────────── */

/**
 * 애플은 인증 JWT 를 **20분~60분마다** 새로 만들라고 한다. 더 자주 만들면 `TooManyProviderTokenUpdates`,
 * 한 시간을 넘기면 `ExpiredProviderToken` 이다. 40분마다 갱신한다.
 */
let cached: { jwt: string; at: number } | null = null;
const JWT_TTL_MS = 40 * 60_000;

async function providerToken(conf: { teamId: string; keyId: string; privateKey: string }) {
  if (cached && Date.now() - cached.at < JWT_TTL_MS) return cached.jwt;
  const key = await importPKCS8(conf.privateKey, 'ES256');
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: conf.keyId })
    .setIssuer(conf.teamId)
    .setIssuedAt()
    .sign(key);
  cached = { jwt, at: Date.now() };
  return jwt;
}

/* ─────────────────────────── HTTP/2 세션 ─────────────────────────── */

const sessions = new Map<ApnsEnvironment, http2.ClientHttp2Session>();

function session(environment: ApnsEnvironment): http2.ClientHttp2Session {
  const existing = sessions.get(environment);
  if (existing && !existing.closed && !existing.destroyed) return existing;

  const s = http2.connect(HOSTS[environment]);
  // 연결 오류로 프로세스가 죽지 않게 한다. 다음 발송 때 새로 연다
  s.on('error', (err) => {
    console.warn('[apns] 세션 오류', environment, err.message);
    sessions.delete(environment);
  });
  s.on('close', () => sessions.delete(environment));
  // 알림이 없을 때 연결이 이벤트 루프를 붙잡지 않게 한다
  s.unref();
  sessions.set(environment, s);
  return s;
}

function post(
  environment: ApnsEnvironment,
  token: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ status: number; reason?: string }> {
  return new Promise((resolve) => {
    let req: http2.ClientHttp2Stream;
    try {
      req = session(environment).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        ...headers,
      });
    } catch (err) {
      resolve({ status: 0, reason: (err as Error).message });
      return;
    }
    let status = 0;
    let data = '';
    req.setEncoding('utf8');
    req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on('response', (h) => {
      status = Number(h[':status'] ?? 0);
    });
    req.on('data', (chunk: string) => {
      data += chunk;
    });
    req.on('end', () => {
      let reason: string | undefined;
      try {
        reason = data ? (JSON.parse(data) as { reason?: string }).reason : undefined;
      } catch {
        /* 본문이 JSON 이 아니면 이유 없이 상태만 본다 */
      }
      resolve({ status, ...(reason ? { reason } : {}) });
    });
    req.on('error', (err) => resolve({ status: 0, reason: err.message }));
    req.end(body);
  });
}

/* ─────────────────────────── 발송 ─────────────────────────── */

export function apnsConfigured(): boolean {
  return env.apnsKey !== null;
}

/**
 * 기기 하나에 보낸다. `known` 이 없으면 production → sandbox 순서로 시도한다.
 * **예외를 던지지 않는다** — 알림 실패가 본 작업을 막으면 안 된다 (`push.ts` 원칙 1).
 */
export async function sendApns(
  token: string,
  msg: ApnsMessage,
  known: ApnsEnvironment | null,
): Promise<ApnsOutcome> {
  const conf = env.apnsKey;
  if (!conf) return { kind: 'failed', status: 0, reason: 'APNS 키 없음' };

  let jwt: string;
  try {
    jwt = await providerToken(conf);
  } catch (err) {
    console.error('[apns] 키를 읽지 못했다 — APNS_PRIVATE_KEY 형식 확인', (err as Error).message);
    return { kind: 'failed', status: 0, reason: 'bad key' };
  }

  const collapse = collapseId(msg.tag);
  const headers: Record<string, string> = {
    authorization: `bearer ${jwt}`,
    'apns-topic': env.appleBundleId,
    'apns-push-type': 'alert',
    'apns-priority': '10',
    // 하루 안에 못 전하면 버린다 (웹 푸시 TTL 과 같다)
    'apns-expiration': String(Math.floor(Date.now() / 1000) + 24 * 60 * 60),
    ...(collapse ? { 'apns-collapse-id': collapse } : {}),
  };
  const body = apnsBody(msg);

  const order: ApnsEnvironment[] = known ? [known] : ['production', 'sandbox'];
  let last: { status: number; reason?: string } = { status: 0 };
  let badConfig: { status: number; reason?: string } | null = null;

  for (const environment of order) {
    last = await post(environment, token, headers, body);
    const verdict = classify(last.status, last.reason);
    if (verdict === 'sent') return { kind: 'sent', environment };
    if (verdict === 'gone') return { kind: 'gone' };
    if (verdict === 'config') {
      badConfig = last;
      if (last.reason === 'InvalidProviderToken' || last.reason === 'ExpiredProviderToken') {
        cached = null; // 다음 발송 때 새로 만든다
      }
      // **키의 환경만 안 맞는 것이면 반대쪽 호스트는 받아줄 수 있다.** 여기서 멈추면
      // 개발 빌드(sandbox 토큰) + Sandbox 키 조합에서 맞는 경로를 한 번도 못 밟는다.
      if (last.reason === 'BadEnvironmentKeyInToken') continue;
      break;
    }
    if (verdict === 'failed') break;
    // wrong-env → 다음 환경으로
  }

  /*
    **설정 오류를 한 번이라도 봤으면 `gone` 으로 내려가지 않는다.**

    Sandbox 전용 키로 production 기기에 보내면 production 은 403 BadEnvironmentKeyInToken,
    이어서 sandbox 는 400 BadDeviceToken 이 된다. 마지막 응답만 보면 "양쪽 다 틀린 토큰"
    으로 읽혀 **멀쩡한 기기 등록이 지워진다.** 틀린 것은 토큰이 아니라 우리 키다.
  */
  if (badConfig) {
    return {
      kind: 'misconfigured',
      status: badConfig.status,
      ...(badConfig.reason ? { reason: badConfig.reason } : {}),
    };
  }
  // 알고 있던 환경에서도 BadDeviceToken 이면 토큰이 망가진 것이다
  if (classify(last.status, last.reason) === 'wrong-env') return { kind: 'gone' };
  return { kind: 'failed', status: last.status, ...(last.reason ? { reason: last.reason } : {}) };
}
