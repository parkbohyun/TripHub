import type { MetadataRoute } from 'next';
import { env } from '@/server/env';

/**
 * `robots.txt` — 하는 일은 사실상 **사이트맵을 가리키는 것 하나**다.
 *
 * ## `Disallow` 목록을 두지 않는 이유
 *
 * `/t/*`·`/settings` 는 검색에 떠서는 안 되지만, 그걸 여기서 막는 것은 **역효과**다.
 * `Disallow` 는 "가져가지 말라" 이지 "색인하지 말라" 가 아니다. 크롤러가 페이지를 못
 * 읽으면 그 안의 `noindex` 도 못 읽으므로, 다른 곳에 링크가 있으면 내용 없이 주소만
 * 결과에 남을 수 있다. 색인 통제는 `noindex` 메타가 한다 — 그게 루트 레이아웃의 기본값이고
 * (`layout.tsx`), 애초에 그 주소들은 로그인 없이는 내용이 내려가지도 않는다.
 *
 * 그래서 여기서는 전부 `Allow` 하고, 무엇을 결과에 넣을지는 페이지가 각자 말한다.
 * 신호를 한 곳에서만 보내면 두 곳이 서로 반대되는 말을 할 일이 없다.
 *
 * ## 클라우드플레어가 덧붙이는 부분
 *
 * 이 도메인은 클라우드플레어의 관리형 `robots.txt` 가 켜져 있어서, AI 학습 크롤러를
 * 막는 긴 목록(`GPTBot`, `CCBot`, …)이 **`# BEGIN Cloudflare Managed content` 표시와 함께
 * 응답에 붙는다.** 그 블록은 원본 파일에 *덧붙는* 것이라 이 파일을 둬도 사라지지 않아야
 * 하지만, 배포 후 `curl https://trip.d-hub.kr/robots.txt` 로 그 표시가 남아 있는지
 * 확인해야 한다 — 사라졌다면 이 파일이 관리형 내용을 대체한 것이므로 그 목록을 여기로
 * 옮기거나 이 파일을 지운다.
 */
/**
 * **빌드 시각이 아니라 요청 시각에 만든다.** 메타데이터 라우트는 기본이 정적인데, 이
 * 프로젝트는 **윈도우에서 빌드해 NAS 로 옮긴다** — 그 빌드 환경에는 `APP_ORIGIN` 이 없어서
 * `env.appOrigin` 이 `http://localhost:3000` 이 된다. 정적으로 구우면 운영 사이트가
 * `Sitemap: http://localhost:3000/sitemap.xml` 을 내보낸다.
 */
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    sitemap: `${env.appOrigin}/sitemap.xml`,
  };
}
