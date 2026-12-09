# App Store Creative Assets (헤더 / 검색 결과)

`node scripts/make-store-banners.mjs` 로 만든다. **손으로 고치지 않는다** — 다시 돌리면 덮인다.
`--check` 를 붙이면 safe area 를 그린 점검본이 `_check/` 에 생긴다 (업로드용 아님 · 커밋 안 함).

| 올릴 곳 | 파일 | 해상도 |
|---|---|---|
| **헤더 + 검색 결과 (공용)** | `universal-5244x2950.png` | 5244×2950 (16:9) |
| 제품 페이지 헤더 전용 | `header-3840x1646.png` | 3840×1646 (21:9) |
| 검색 결과 전용 | `search-3840x2560.png` | 3840×2560 (3:2) |
| 검색 결과 전용 (최소) | `search-1920x1280.png` | 1920×1280 (3:2) |

**Universal 한 장이면 두 칸이 다 된다** — 애플이 칸마다 잘라 쓴다. 칸별로 다르게 보이길
원할 때만 전용 파일을 쓴다.

## 지키고 있는 것

- 문구는 애플이 고시한 **art safe area** 안에 둔다 (스크립트가 넘으면 멈춘다).
  폰은 그 바깥까지 크게 둔다 — 애플이 말하는 *auxiliary art* 다.
- 알파 채널 없음 (애플: "Images can't include alpha channels or transparencies").
- 가격·할인·URL·저작권 기호·타 플랫폼 로고·Editors' Choice 류를 넣지 않는다.
- 스크린샷을 확대하지 않는다 (원본 1320px 폭을 넘으면 멈춘다).

재료는 `deploy/ios/screenshots/` 다. 그 화면을 다시 찍으면 이 스크립트도 다시 돌린다.
