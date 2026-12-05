#!/bin/sh
# 릴리스 tar 전개 → 마이그레이션 → 심볼릭 링크 원자적 교체 → 헬스체크 → 실패 시 롤백.
# sudo 불필요 (parkbohyun 권한으로 동작).
#
#   ./deploy.sh <tag>          배포
#   ./deploy.sh --rollback     직전 릴리스로 되돌리기
#   ./deploy.sh --list         보관된 릴리스 목록

set -e

DIR=$(cd "$(dirname "$0")" && pwd)
RELEASES="$DIR/releases"
CURRENT="$DIR/current"
MAIL_NOTIFY=/volume1/docker/scripts/mail_notify.sh

notify_fail() {
  [ -x "$MAIL_NOTIFY" ] && "$MAIL_NOTIFY" "[DHUB] ❌ TripHub 배포 실패: $1" || true
}

health_ok() {
  PORT=$(grep -E '^PORT=' "$DIR/.env" 2>/dev/null | cut -d= -f2)
  PORT="${PORT:-3040}"
  code=$(curl -s --max-time 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT}/api/health" || echo "000")
  [ "$code" = "200" ]
}

case "$1" in
  --list)
    echo "current -> $(readlink "$CURRENT" 2>/dev/null || echo '(없음)')"
    ls -1dt "$RELEASES"/* 2>/dev/null || echo "(릴리스 없음)"
    exit 0
    ;;

  --rollback)
    PREV=$(ls -1dt "$RELEASES"/* 2>/dev/null | sed -n 2p)
    [ -n "$PREV" ] || { echo "되돌릴 이전 릴리스가 없습니다"; exit 1; }
    echo "롤백: $PREV"
    ln -sfn "$PREV" "$CURRENT.new"
    mv -Tf "$CURRENT.new" "$CURRENT"
    "$DIR/run.sh" restart
    sleep 5
    health_ok && echo "롤백 완료" || { echo "롤백 후에도 헬스체크 실패"; exit 1; }
    exit 0
    ;;
esac

TAG="$1"
[ -n "$TAG" ] || { echo "usage: $0 <tag> | --rollback | --list"; exit 1; }

TARBALL="$DIR/incoming/triphub-$TAG.tar.gz"
[ -f "$TARBALL" ] || { echo "릴리스 파일이 없습니다: $TARBALL"; exit 1; }

PREV=$(readlink "$CURRENT" 2>/dev/null || echo "")
TARGET="$RELEASES/$TAG"

echo "── 1/5 전개: $TARGET"
rm -rf "$TARGET"
mkdir -p "$TARGET"
tar -xzf "$TARBALL" -C "$TARGET"
[ -f "$TARGET/server.js" ] || { echo "server.js 가 없습니다 — 릴리스가 손상되었습니다"; rm -rf "$TARGET"; exit 1; }

# 시크릿은 릴리스에 포함하지 않고 링크로 주입한다.
ln -sfn "$DIR/.env" "$TARGET/.env"

echo "── 2/5 마이그레이션"
if ! "$DIR/run.sh" migrate "$TAG"; then
  echo "마이그레이션 실패 — 현재 릴리스를 그대로 둡니다 (교체하지 않음)"
  notify_fail "migration ($TAG)"
  exit 1
fi

echo "── 3/5 심볼릭 링크 교체"
ln -sfn "$TARGET" "$CURRENT.new"
mv -Tf "$CURRENT.new" "$CURRENT"

echo "── 4/5 재시작"
"$DIR/run.sh" restart

echo "── 5/5 헬스체크"
sleep 5
i=0
while [ $i -lt 6 ]; do
  if health_ok; then
    echo "정상"
    # 최근 3개만 보관
    ls -1dt "$RELEASES"/* 2>/dev/null | tail -n +4 | xargs -r rm -rf
    rm -f "$TARBALL"
    echo "배포 완료: $TAG"
    exit 0
  fi
  sleep 3
  i=$((i + 1))
done

echo "헬스체크 실패 → 롤백: ${PREV:-(이전 릴리스 없음)}"
"$DIR/run.sh" log 40 || true
if [ -n "$PREV" ]; then
  ln -sfn "$PREV" "$CURRENT.new"
  mv -Tf "$CURRENT.new" "$CURRENT"
  "$DIR/run.sh" restart
fi
notify_fail "healthcheck ($TAG)"
exit 1
