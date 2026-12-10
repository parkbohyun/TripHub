import type { MetadataRoute } from 'next';
import { env } from '@/server/env';

/**
 * 사이트맵 — **공개 페이지 네 개만** 적는다.
 *
 * 목록을 손으로 적는다. 라우트를 훑어 자동 생성하면 `/t/<id>`·`/i/<토큰>`·`/settings` 가
 * 섞여 들어가는데, 그건 남의 여행이거나 자격증명이다. 사이트맵은 "여기를 가져가라" 는
 * 적극적인 신호라서, 틀렸을 때 비용이 `robots` 보다 크다 — 그래서 자동화하지 않는다.
 *
 * 여기 적는 주소는 **각 페이지가 자기 파일에서 `robots: index:true` 를 선언한 것과 같아야
 * 한다** (`layout.tsx` 의 `robots` 주석). 사이트맵에만 있고 페이지는 `noindex` 면 서로
 * 반대되는 말을 하게 되고, 그때 크롤러는 페이지 쪽을 따른다.
 *
 * ## 왜 생겼나
 *
 * 구글 OAuth 브랜드 심사가 방침 페이지를 못 읽겠다고 반려했다(2026-12-11). 직접 원인은
 * 전면 `nofollow` 였지만, 이 사이트에는 사이트맵도 없어서 크롤러가 공개 문서 네 개를
 * **추측으로만** 찾아야 했다. `robots.txt` 에 `Sitemap:` 줄을 넣어 가리킨다
 * (`app/robots.ts`).
 *
 * `lastModified` 는 빌드 시각이다. 문서가 안 바뀐 배포에서도 날짜가 갱신되므로 정확하진
 * 않지만, 크롤러는 이 값을 힌트로만 쓴다. 문서별로 손으로 날짜를 적는 방법은 **고치는 걸
 * 잊어서 틀린 날짜가 남는** 쪽이 더 흔하다.
 */
/** 요청 시각에 만든다 — 이유는 `app/robots.ts` 의 같은 선언에 적혀 있다 */
export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: `${env.appOrigin}/`, lastModified: now, priority: 1 },
    { url: `${env.appOrigin}/privacy`, lastModified: now, priority: 0.8 },
    { url: `${env.appOrigin}/support`, lastModified: now, priority: 0.5 },
    { url: `${env.appOrigin}/delete-account`, lastModified: now, priority: 0.5 },
  ];
}
