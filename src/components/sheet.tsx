'use client';

import { Button } from './ui';

/** 하단에서 올라오는 바텀시트. 모바일에서 폼을 띄우는 기본 수단이다. */
export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40">
      <button type="button" className="absolute inset-0" aria-label="닫기" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-t-3xl bg-(--color-card) p-5 pb-8">
        <div className="flex items-center justify-between pb-4">
          <h2 className="font-semibold">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} className="text-[13px]">
            닫기
          </Button>
        </div>
        <div className="max-h-[70dvh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
