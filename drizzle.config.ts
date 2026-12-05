import { defineConfig } from 'drizzle-kit';
import { loadEnv } from './src/lib/load-env';

loadEnv();

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  // 정산 정합성 트리거는 손으로 관리한다 (drizzle가 생성하지 못하는 영역)
  verbose: true,
  strict: true,
});
