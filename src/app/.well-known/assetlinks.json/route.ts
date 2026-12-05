export const dynamic = 'force-dynamic';

/**
 * Digital Asset Links — 안드로이드 앱(TWA)이 이 도메인의 주인임을 증명하는 파일.
 *
 * 이게 없으면 TWA 가 **주소창이 보이는 커스텀 탭**으로 열린다(전체화면 앱처럼 안 된다).
 * 크롬은 앱 실행 시 `https://<도메인>/.well-known/assetlinks.json` 을 확인한다.
 *
 * **정적 파일(`public/`)로 두지 않는 이유**: 지문은 서명 키에 딸린 값이라 배포 환경마다 다르고,
 * 플레이 앱 서명(Play App Signing)을 쓰면 업로드 키가 아니라 **구글이 재서명한 키의 지문**이
 * 들어가야 한다. 그 값을 소스에 박으면 키를 바꿀 때마다 재빌드가 필요하다 —
 * VAPID 공개키·카카오 JS 키와 같은 이유로 런타임에 환경변수로 받는다.
 *
 * 지문은 **비밀이 아니다**(공개 검증용). 키스토어와 그 비밀번호는 이 저장소에 두지 않는다.
 *
 * 설정: `TWA_PACKAGE_NAME`, `TWA_SHA256_FINGERPRINTS` (콤마로 여러 개 — 업로드 키와
 * 플레이 재서명 키를 함께 넣는 경우가 많다). 둘 중 하나라도 없으면 **404** 를 준다 —
 * 빈 배열을 주면 크롬이 "검증했고 결과가 없음" 으로 캐시할 수 있다.
 */
export function GET(): Response {
  const pkg = process.env.TWA_PACKAGE_NAME?.trim();
  const fingerprints = (process.env.TWA_SHA256_FINGERPRINTS ?? '')
    .split(',')
    .map((f) => f.trim().toUpperCase())
    // SHA-256 지문은 콜론으로 구분된 32바이트 16진수다. 형식이 틀린 값은 넣지 않는다.
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));

  if (!pkg || fingerprints.length === 0) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const body = [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];

  return Response.json(body, {
    headers: {
      'Content-Type': 'application/json',
      // 크롬이 앱 실행마다 읽는다. 키 교체가 바로 반영돼야 하므로 짧게 둔다.
      'Cache-Control': 'public, max-age=300',
    },
  });
}
