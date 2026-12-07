'use client';

import { Icon, type IconName } from '@/components/icons';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { canUseShareSheet, RESULT_TEXT, shareOrCopy } from '@/lib/share';

/**
 * 요약 공유. 기기 공유 시트가 있으면 그걸 쓰고(카카오톡이 목록에 뜬다),
 * 없으면 클립보드로 복사한다.
 *
 * 앱을 안 쓰는 사람도 있고, 앱을 열지 않고 확인하고 싶은 순간이 훨씬 많다.
 * 그래서 요약은 **읽어서 이해되는 텍스트**로 만들어 보낸다 (링크만 던지지 않는다).
 */
export function ShareButton({
  tripId,
  kind,
  label,
}: {
  tripId: string;
  kind: 'plan' | 'settle' | 'pack' | 'booking' | 'drink' | 'all';
  label: string;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [notice, setNotice] = useState<string | null>(null);

  async function run() {
    setState('busy');
    setNotice(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/summary?kind=${kind}`, { cache: 'no-store' });
      const data = (await res.json()) as { text?: string };
      if (!res.ok || !data.text) throw new Error('failed');

      // 텍스트를 받아온 뒤에 공유를 호출한다.
      // (fetch 를 먼저 하면 사파리가 사용자 제스처를 잃은 것으로 보고 공유 시트를 막는다 —
      //  그래도 클립보드 폴백이 있어 사용자는 결국 붙여넣을 수 있다)
      const result = await shareOrCopy({ title: 'TripHub', text: data.text });
      if (result === 'canceled') {
        setState('idle');
        return;
      }
      setNotice(RESULT_TEXT[result]);
      setState('done');
      setTimeout(() => {
        setState('idle');
        setNotice(null);
      }, 2600);
    } catch {
      setNotice('공유하지 못했습니다');
      setState('idle');
      setTimeout(() => setNotice(null), 2600);
    }
  }

  return (
    <div className="flex-1">
      <Button
        block
        onClick={run}
        state={state === 'busy' ? 'loading' : state === 'done' ? 'success' : 'idle'}
        loadingLabel="준비 중…"
        className="text-meta"
      >
        {state === 'done' ? ( '완료' ) : ( <><Icon name={canUseShareSheet() ? 'share' : 'copy'} size={14} /> {label}</> )}
      </Button>
      {notice && (
        <p className="pt-1 text-center text-caption leading-relaxed text-(--color-ink-soft)">
          {notice}
        </p>
      )}
    </div>
  );
}
