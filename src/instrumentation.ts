/**
 * Next 서버 시작 시 한 번 실행된다.
 * 일정 도래 알림 루프를 여기서 띄운다 — 라우트가 호출될 때까지 기다리지 않는다.
 */
export async function register(): Promise<void> {
  // 엣지 런타임에서는 타이머·DB 를 쓸 수 없다
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { startReminderLoop } = await import('./server/reminders');
  startReminderLoop();
}
