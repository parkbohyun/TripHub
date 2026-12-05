import { Skeleton, SkeletonList } from '@/components/ui';

/**
 * 여행 탭들의 로딩 화면. 각 탭의 `loading.tsx` 가 이걸 그대로 재수출한다.
 *
 * ⚠️ **`loading.tsx` 를 둘 수 있는 자리가 정해져 있다.** 두 번 틀렸다.
 *
 * `loading.tsx` 는 그 자리에 Suspense 경계를 만들고, 경계가 생기면 Next 는 **응답을
 * 스트리밍으로 먼저 시작**한다 — 그 시점에 HTTP 상태가 200 으로 확정된다. 그래서 경계
 * **아래**에서 `redirect()` 나 `notFound()` 를 호출하면 307/404 가 아니라
 * **200 + 클라이언트 이동**이 된다.
 *
 *  - `app/loading.tsx` (루트)  → 비로그인 사용자의 여행 화면 리다이렉트가 전부 200 이 됐다.
 *    공유 링크를 로그인 없이 여는 건 이 앱의 정상 경로다(README 9번). **두면 안 된다.**
 *  - `app/t/[id]/loading.tsx` → `page.tsx` 와 `map/page.tsx` 가 모임일 때 `/drink` 로
 *    리다이렉트하는데 그게 가려졌다. **두면 안 된다.**
 *  - 각 탭 디렉터리(`plan/`, `expense/`, …) → 안전하다. 인증은 위쪽 `layout.tsx` 가 하고,
 *    이 페이지들은 리다이렉트하지 않는다.
 *
 * 스모크 테스트가 이 두 실수를 각각 12개·1개 실패로 잡아냈다.
 */
export default function TabLoading() {
  return (
    <>
      <div className="space-y-2 pb-5">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-3.5 w-48" />
      </div>
      <SkeletonList rows={4} />
    </>
  );
}
