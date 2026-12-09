export const dynamic = 'force-dynamic';

/**
 * Apple App Site Association — iOS 앱이 이 도메인의 링크를 열어도 된다는 증명 (Universal Links).
 *
 * 안드로이드 `assetlinks.json` 과 같은 구조의 일이다 (`docs/appstore-identifiers.md` 2-1).
 * 이게 맞아야 카카오톡에서 받은 초대 링크(`/i/*`)가 사파리가 아니라 **앱으로** 열린다.
 *
 * - **확장자가 없는 경로**이고 `application/json` 으로 응답해야 한다 (`.json` 을 붙이지 않는다).
 * - `paths` 를 초대 링크와 여행 화면으로 **좁힌다.** `*` 로 열면 `/privacy` · `/delete-account` ·
 *   `/support` 까지 앱으로 끌려가, 앱을 지운 사람에게 보여줄 페이지가 앱 안으로 사라진다.
 * - 애플은 이 파일을 **자기 CDN 으로 캐시**한다. 고쳐도 바로 반영되지 않는다 —
 *   개발 중에는 앱 엔타이틀먼트에 `applinks:trip.d-hub.kr?mode=developer` 를 쓴다.
 *
 * **환경변수로 받는 이유**: Team ID 는 개발자 계정에 딸린 값이다. 계정을 개인→조직으로
 * 옮기면 바뀌므로 소스에 박지 않는다 (`assetlinks` 의 지문과 같은 이유). 비밀이 아니다.
 *
 * 설정: `APPLE_TEAM_ID` (포털 Membership 의 10자 영숫자). 없거나 형식이 틀리면 **404** —
 * 빈 `details` 를 주면 애플 CDN 이 "연결 없음" 으로 캐시해 고친 뒤에도 한동안 안 풀린다.
 */

/** 번들 ID 는 한 번 등록하면 바꿀 수 없다 — 플레이 패키지명과 같은 확정값이다 */
const IOS_BUNDLE_ID = 'kr.dhub.triphub';

/** Universal Link 로 앱이 가로챌 경로. 바꾸면 위 주석의 이유를 다시 본다 */
const AASA_PATHS = ['/i/*', '/t/*'] as const;

export function GET(): Response {
  const teamId = process.env.APPLE_TEAM_ID?.trim().toUpperCase();

  if (!teamId || !/^[A-Z0-9]{10}$/.test(teamId)) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  /**
   * `appIDs` + `components` 형식(iOS 13+). 최소 지원이 iOS 16 이라 옛 `appID` + `paths`
   * 형식은 두지 않는다 — 두 형식을 섞으면 어느 쪽이 적용되는지 읽는 사람이 헷갈린다.
   */
  const body = {
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${IOS_BUNDLE_ID}`],
          components: AASA_PATHS.map((path) => ({ '/': path })),
        },
      ],
    },
  };

  return Response.json(body, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
