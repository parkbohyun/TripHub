#!/bin/bash
# TripHub 백업 — backup_docmost.sh 패턴을 따른다.
#
# DSM 작업 스케줄러 등록 (실행 사용자 root):
#   매일 04:00   /volume1/docker/triphub/backup_triphub.sh
#   (docmost 백업이 03:00 이므로 시간을 겹치지 않게 둔다)
#
# 주 1회는 uploads 도 함께 받는다 (일요일).

set -uo pipefail

DIR=/volume1/docker/triphub
BACKUP_ROOT=/volume1/docker/backups/triphub
STAMP=$(date +%Y-%m-%d_%H%M%S)
DEST="$BACKUP_ROOT/$STAMP"
LOG="$BACKUP_ROOT/backup.log"
MAIL_NOTIFY=/volume1/docker/scripts/mail_notify.sh
PG_CONTAINER=triphub-db
PG_USER=triphub
PG_DB=triphub
KEEP_DAILY=14
KEEP_WEEKLY=8

mkdir -p "$DEST"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S')  $*" >>"$LOG"; }

fail() {
  log "❌ 실패: $1"
  [ -x "$MAIL_NOTIFY" ] && "$MAIL_NOTIFY" "[DHUB] ❌ TripHub 백업 실패: $1"
  rm -rf "$DEST"
  exit 1
}

# ── 1. DB 덤프 ──────────────────────────────────────────────
if ! docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -F c "$PG_DB" >"$DEST/triphub.dump" 2>>"$LOG"; then
  fail "pg_dump"
fi
DUMP_SIZE=$(du -h "$DEST/triphub.dump" | cut -f1)

# 덤프가 비정상적으로 작으면(헤더만) 실패로 본다
DUMP_BYTES=$(stat -c%s "$DEST/triphub.dump")
if [ "$DUMP_BYTES" -lt 1024 ]; then
  fail "덤프 크기 이상 (${DUMP_BYTES} bytes)"
fi

# ── 2. 업로드 파일 (일요일만) ────────────────────────────────
UPLOAD_NOTE=""
if [ "$(date +%u)" = "7" ] && [ -d "$DIR/uploads" ]; then
  if tar -czf "$DEST/uploads.tar.gz" -C "$DIR" uploads 2>>"$LOG"; then
    UPLOAD_NOTE=" + uploads $(du -h "$DEST/uploads.tar.gz" | cut -f1)"
  else
    log "⚠ uploads tar 실패 (DB 덤프는 정상)"
    UPLOAD_NOTE=" (uploads 실패)"
  fi
fi

# ── 3. 설정 파일 스냅샷 (시크릿 제외) ────────────────────────
cp -a "$DIR/docker-compose.yml" "$DEST/" 2>/dev/null || true
readlink "$DIR/current" >"$DEST/release.txt" 2>/dev/null || true

# ── 4. 회전 ────────────────────────────────────────────────
# 일 단위 보관: 최근 KEEP_DAILY 개
ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | tail -n +$((KEEP_DAILY + 1)) | while read -r old; do
  # 일요일(주간) 백업은 KEEP_WEEKLY 개까지 남긴다
  if [ -f "$old/uploads.tar.gz" ]; then
    continue
  fi
  rm -rf "$old"
done
ls -1dt "$BACKUP_ROOT"/*/uploads.tar.gz 2>/dev/null | tail -n +$((KEEP_WEEKLY + 1)) | while read -r old; do
  rm -rf "$(dirname "$old")"
done

log "✅ 완료: $STAMP (db $DUMP_SIZE$UPLOAD_NOTE)"
exit 0
