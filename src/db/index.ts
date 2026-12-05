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
    prepare: false,
  });

if (process.env.NODE_ENV !== 'production') globalForDb.__triphubSql = client;

export const db = drizzle(client, { schema });
export { client as sql };
export * as schema from './schema';
