import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { loadEnv } from '@/lib/load-env';
import * as schema from './schema';

loadEnv();

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error(
    'DATABASE_URL 이 없습니다. .env.local 을 만들고 SSH 터널을 띄웠는지 확인하세요 (README 참조).',
  );
}

/**
 * NAS Postgres 는 max_connections=20 이다. 넉넉하게 잡으면 다른 서비스가 아니라
 * 우리 자신이 먼저 커넥션을 말려버린다. 개발 중 HMR로 인스턴스가 여러 번
 * 만들어지는 것도 막는다.
 */
const globalForDb = globalThis as unknown as { __triphubSql?: ReturnType<typeof postgres> };

const client =
  globalForDb.__triphubSql ??
  postgres(url, {
    max: process.env.NODE_ENV === 'production' ? 8 : 3,
    idle_timeout: 20,
    connect_timeout: 10,
    /**
     * **서버측 준비 구문을 쓴다** (성능 검토 P9).
     *
     * 전에는 `prepare: false` 였고 **이유가 적혀 있지 않았다.** 이 플래그를 끄는 이유는
     * 보통 하나뿐이다: 연결 경로에 PgBouncer 같은 **트랜잭션 풀러**가 있는 경우.
     * 준비 구문은 세션에 묶이는데 풀러가 세션을 갈아끼우면 깨진다.
     *
     * 배포 설정을 확인했더니 **그런 것이 없다.** `deploy/nas/docker-compose.yml` 의
     * 서비스는 `db` 하나뿐이고, 경로는 양쪽 다 TCP 포워딩일 뿐이다:
     *   운영  node(NAS 호스트) → 127.0.0.1:5433 → Docker 포트 공개 → postgres:17
     *   개발  node(로컬)       → SSH 터널        → 같은 컨테이너
     * 둘 다 세션을 갈아끼우지 않는다.
     *
     * **운영이 루프백이라 오히려 더 중요하다.** 준비 구문이 아끼는 것은 왕복이 아니라
     * 파싱·플래닝(서버 CPU)이다. 왕복 지연이 0 에 가까울수록 전체 시간에서 플래닝
     * 비중이 커진다. 이 앱은 같은 쿼리 몇십 개를 영원히 반복하고, 그중 `changeStamp`
     * 는 서브쿼리 여덟 개짜리인데 **5초마다 사용자마다** 새로 플래닝되고 있었다.
     *
     * **깨지면 여기부터 의심하라.** 앞으로 연결 경로에 풀러를 넣게 되면
     * (PgBouncer·Supabase pooler·RDS Proxy 등) 이 값을 `false` 로 되돌려야 한다.
     * 증상은 `prepared statement "s1" does not exist` 류의 오류다.
     */
    prepare: true,
  });

if (process.env.NODE_ENV !== 'production') globalForDb.__triphubSql = client;

export const db = drizzle(client, { schema });
export { client as sql };
export * as schema from './schema';
