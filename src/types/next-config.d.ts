/**
 * `next.config.mjs` 의 타입 선언.
 *
 * 왜 필요한가: `src/lib/security-headers.test.ts` 가 보안 헤더 설정을 **실제로 불러서**
 * 검사한다(R4). 설정 파일이 `.mjs` 라 선언이 없고, `tsc` 는 암시적 `any` import 를 막는다.
 *
 * 설정 파일 자체를 `.ts` 로 바꾸지 않는 이유: Next 가 `next.config.ts` 를 읽으려면
 * 로더가 한 겹 더 붙는데, 이 저장소는 NAS node 18 + standalone 빌드라 빌드 경로에
 * 변수를 더 늘릴 이유가 없다. 테스트가 쓰는 **한 함수**만 여기 적는다.
 */
declare module '*/next.config.mjs' {
  interface HeaderRule {
    source: string;
    headers: { key: string; value: string }[];
  }
  const config: { headers: () => Promise<HeaderRule[]> };
  export default config;
}
