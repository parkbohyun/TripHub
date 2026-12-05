import { sql } from '@/db';

export const dynamic = 'force-dynamic';

/**
 * 헬스체크. 배포 스크립트와 DSM 작업 스케줄러가 이 응답으로 판단한다.
 * DB 왕복까지 확인해야 "프로세스는 살아있는데 DB가 죽은" 상태를 잡을 수 있다.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    await sql`SELECT 1`;
    return Response.json(
      { ok: true, db: 'up', ms: Date.now() - startedAt },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        db: 'down',
        ms: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
