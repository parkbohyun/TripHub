import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * .env.local → .env 순으로 읽어 process.env 에 채운다.
 *
 * Node 20의 `--env-file` 을 쓰지 않는 이유: NAS 런타임이 v18.18.2 라서
 * 로컬(v22)과 NAS 양쪽에서 같은 코드가 동작해야 한다.
 * 이미 설정된 환경변수는 덮어쓰지 않는다 (실제 환경 > 파일).
 */
export function loadEnv(cwd: string = process.cwd()): void {
  for (const file of ['.env.local', '.env']) {
    const path = resolve(cwd, file);
    if (!existsSync(path)) continue;

    for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const eq = line.indexOf('=');
      if (eq <= 0) continue;

      const key = line.slice(0, eq).trim();
      if (process.env[key] !== undefined) continue;

      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
        (value.startsWith("'") && value.endsWith("'") && value.length > 1)
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}
