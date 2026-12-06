import { Icon } from '@/components/icons';

export const metadata = { title: '오프라인 — TripHub' };

/**
 * 서비스 워커가 캐시에도 없는 화면을 요청받았을 때 보여주는 페이지.
 * 정적으로 만들어져 있어야 오프라인에서 뜬다 (동적 렌더링을 걸지 않는다).
 */
export default function Offline() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-16 text-center">
      <Icon name="wifiOff" size={36} className="text-(--color-ink-soft) opacity-60" />
      <div className="space-y-2">
        <h1 className="text-heading font-bold tracking-tight">연결이 끊겼습니다</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          한 번이라도 열어본 화면은 오프라인에서도 볼 수 있습니다.
          <br />
          이 화면은 아직 받아둔 내용이 없습니다.
        </p>
      </div>
      <p className="rounded-(--radius-control) bg-(--color-muted) px-4 py-3 text-meta leading-relaxed text-(--color-ink-soft)">
        지출 입력은 <strong>오프라인에서도 됩니다.</strong> 대기열에 저장해 두고 연결되면 자동으로
        전송합니다.
      </p>
      <a
        href="/"
        className="rounded-(--radius-card) bg-(--color-brand) px-5 py-4 text-body font-semibold text-(--color-on-brand)"
      >
        다시 시도
      </a>
    </main>
  );
}
