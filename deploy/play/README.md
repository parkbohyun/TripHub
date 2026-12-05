# 플레이 스토어 등록정보 자료

업로드할 이미지와, 그걸 다시 만들 때 쓰는 도구.

| 파일 | 무엇 |
|---|---|
| `feature-graphic.png` | 그래픽 이미지 1024×500 (알파 없음). 생성: `node scripts/gen-store-assets.mjs` |
| `screenshots/*.png` | 휴대전화 스크린샷 6장, 1080×1920 (9:16), 알파 없음 |
| `screenshots-tablet/*.png` | 태블릿 스크린샷 4장 — **7인치·10인치 칸에 같은 파일을 올린다** |
| `app-access.md` | 앱 액세스 권한 (심사자 로그인 안내, 영어) |
| `release-notes.md` | 출시 노트 (트랙별) |
| `shoot.mjs` | 에뮬레이터 화면을 딥링크로 옮겨가며 캡처 |
| `demo-prefix.mjs` | 캡처 동안 `[데모] ` 접두어를 떼고 되붙인다 (**id 기준**) |
| `pg-proxy.mjs` | NAS Postgres 로 붙는 임시 TCP 프록시 (`ssh -L` 가 막혀 있어 필요) |

스크린샷에 담긴 것은 **전부 `scripts/seed-demo.mjs` 로 만든 가상 데이터**다.
사람 이름(지훈·가람·나은·다온), 금액, 계좌번호(`3333012345678`) 모두 실재하지 않는다.
실제 이용자의 여행 목록 화면은 **의도적으로 넣지 않았다** — 실제 여행 이름이 보인다.

전체 절차와 함정은 [`../../docs/play-twa.md`](../../docs/play-twa.md) 5-1번 참고.

## pg-proxy 를 왜 두는가

이 NAS 는 sshd 의 TCP 포워딩(`ssh -L`)이 막혀 있고 `nc`·`socat` 도 없다.
대신 `python3` 이 있어서 접속마다 ssh 로 파이썬 중계기를 띄워 소켓을 이어 붙인다.
그래야 `seed-demo.mjs` 같은 기존 스크립트를 고치지 않고 `DATABASE_URL` 포트만 바꿔 쓸 수 있다.

```bash
node deploy/play/pg-proxy.mjs 15434     # 별도 셸에서 띄워 둔다
# DATABASE_URL 의 127.0.0.1:5433 → 127.0.0.1:15434 로 바꿔 실행
```

접속 문자열은 NAS `.env` 에서 읽어 쓴다 — 이 저장소에 두지 않는다.
