import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { changeStamp } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

/**
 * 폴링용 변경 감지. 응답은 200바이트 안쪽으로 유지한다.
 * 클라이언트는 이 값이 바뀔 때만 실제 데이터를 다시 가져온다 (계획서 8-2).
 */
export const GET = handler(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json(await changeStamp(ctx));
});
