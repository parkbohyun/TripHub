-- 프로필 사진 주소를 https 로 올린다
--
-- 카카오는 `/v2/user/me` 에서 프로필 사진을 **`http://`** 로 준다
-- (`http://img1.kakaocdn.net/thumb/...`, `http://k.kakaocdn.net/dn/...`). 지금까지 그걸
-- 그대로 저장해 왔다.
--
-- 사진은 잘 보인다 — 문서에 `upgrade-insecure-requests` 가 걸려 있어 브라우저가 요청 직전에
-- https 로 올려 받는다. 문제는 **CSP 가 올리기 전 주소로 검사한다**는 것이다. 그래서 멤버
-- 아바타가 보이는 화면마다 콘솔에 Report-Only 위반이 한 줄씩 찍혔다 (2026-12-10 운영에서
-- 직접 확인). 허용 목록에 `http://` 를 더하는 것으로도 조용해지지만, 그건 **평문 주소를
-- 정책에 적어 두는 것**이라 방향이 반대다. 데이터를 고친다.
--
-- 앞으로 들어오는 값은 `server/kakao.ts` 의 `httpsAvatar()` 가 막는다. 이 마이그레이션은
-- **이미 들어와 있는 행**만 치운다.
--
-- 호스트와 경로는 건드리지 않고 스킴만 바꾼다. 카카오 CDN 은 같은 경로를 https 로 그대로
-- 서빙한다 — 지금 화면에 보이는 사진이 그 증거다(브라우저가 올려서 받고 있다).
-- `http://` 로 시작하는 행만 고르므로 이미 https 인 행과 NULL 은 그대로다.

UPDATE "users"
   SET "avatar_url" = 'https://' || substring("avatar_url" from 8)
 WHERE "avatar_url" LIKE 'http://%';
