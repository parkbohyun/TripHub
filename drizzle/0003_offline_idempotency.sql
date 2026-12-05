-- 오프라인 입력 큐용 멱등키 (Phase 7)
--
-- 지하철·해외에서 지출을 입력하면 클라이언트가 IndexedDB 에 쌓아두고 나중에 보낸다.
-- 이때 같은 요청이 두 번 도착할 수 있다 (응답을 못 받고 재시도 / 여러 탭이 동시 동기화).
-- 서버가 두 번 저장하면 정산 금액이 두 배가 된다 — 이 앱에서 가장 나쁜 실패다.
--
-- 그래서 클라이언트가 만든 UUID 를 함께 받고, 여행 단위로 유일하게 묶는다.
-- 두 번째 요청은 새로 만들지 않고 이미 만든 지출을 그대로 돌려준다.
--
-- NULL 은 허용한다 (온라인에서 바로 입력한 건은 키가 없다). 부분 유니크 인덱스라
-- NULL 끼리는 충돌하지 않는다.

ALTER TABLE "expenses" ADD COLUMN "client_request_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_client_request_uq"
  ON "expenses" ("trip_id", "client_request_id")
  WHERE "client_request_id" IS NOT NULL;
