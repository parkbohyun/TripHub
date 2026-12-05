#!/bin/sh
# TripHub 웹 프로세스 관리 (npm/pm2 없이 동작 — NAS 에는 npm 이 없다).
# stock-api/run.sh 패턴을 따른다.
#
#   ./run.sh start | stop | restart | status | log [lines] | migrate [tag]
#
# DSM 작업 스케줄러(트리거: 부팅-업, 사용자: parkbohyun)에 등록할 명령:
#   /volume1/docker/triphub/run.sh start

set -e

DIR=$(cd "$(dirname "$0")" && pwd)
NODE=/var/packages/Node.js_v18/target/usr/local/bin/node
PIDFILE="$DIR/triphub.pid"
LOGFILE="$DIR/triphub.log"
ENVFILE="$DIR/.env"
CURRENT="$DIR/current"

# .env 를 **읽어서** 내보낸다. `. "$ENVFILE"` 로 source 하지 않는다.
#
# 왜: source 하면 셸이 값을 파라미터 확장한다. 값 안의 `$32768` 같은 부분이 변수로
# 해석돼 **조용히 사라진다** — 파일에는 114자가 멀쩡히 있는데 앱이 받는 값은 104자가 된다.
# 실제로 심사용 로그인 해시가 이렇게 잘려서 "비밀번호가 맞는데 401" 이 났고,
# 파일을 봐도 멀쩡해 보여서 원인을 찾기 어려웠다.
# 아래 방식은 `$`·백틱·따옴표가 들어간 값도 글자 그대로 넘긴다
# (`export "$key=$value"` 는 확장을 한 번만 하므로 값이 다시 해석되지 않는다).
load_env() {
  [ -f "$ENVFILE" ] || { echo ".env 가 없습니다: $ENVFILE"; exit 1; }

  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|'#'*) continue ;;
      *'='*) ;;
      *) continue ;;
    esac

    key=${line%%=*}
    value=${line#*=}

    # 키 형식 검사 — 잘못된 줄에서 export 가 실패해 set -e 로 죽는 것을 막는다
    case "$key" in
      *[!A-Za-z0-9_]*|'') continue ;;
      [0-9]*) continue ;;
    esac

    # 앱의 loadEnv() 와 같은 규칙으로 감싼 따옴표만 벗긴다
    case "$value" in
      \"*\") value=${value#\"}; value=${value%\"} ;;
      \'*\') value=${value#\'}; value=${value%\'} ;;
    esac

    export "$key=$value"
  done < "$ENVFILE"

  # 리버스 프록시 전용 — 외부에 직접 노출하지 않는다
  HOSTNAME=127.0.0.1
  PORT="${PORT:-3040}"
  NODE_ENV=production
  export HOSTNAME PORT NODE_ENV
}

is_running() {
  [ -f "$PIDFILE" ] || return 1
  pid=$(cat "$PIDFILE" 2>/dev/null) || return 1
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null
}

health() {
  load_env
  curl -s --max-time 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT}/api/health"
}

case "$1" in
  start)
    if is_running; then
      echo "already running (pid $(cat "$PIDFILE"))"
      exit 0
    fi
    [ -x "$NODE" ] || { echo "node 를 찾을 수 없습니다: $NODE"; exit 1; }
    [ -e "$CURRENT/server.js" ] || { echo "릴리스가 없습니다: $CURRENT/server.js"; exit 1; }
    load_env
    cd "$CURRENT"
    # NAS 전체 RAM 이 3.7GB 다. 힙 상한을 명시해 OOM 으로 다른 서비스를 끌고 가지 않게 한다.
    nohup "$NODE" --max-old-space-size=320 "$CURRENT/server.js" >>"$LOGFILE" 2>&1 &
    echo $! >"$PIDFILE"
    sleep 2
    if is_running; then
      echo "started (pid $(cat "$PIDFILE"), port ${PORT})"
    else
      echo "start 실패 — 로그 확인: $LOGFILE"
      tail -30 "$LOGFILE" 2>/dev/null || true
      exit 1
    fi
    ;;

  stop)
    if is_running; then
      pid=$(cat "$PIDFILE")
      kill "$pid" 2>/dev/null || true
      i=0
      while [ $i -lt 30 ] && kill -0 "$pid" 2>/dev/null; do
        sleep 0.2
        i=$((i + 1))
      done
      kill -9 "$pid" 2>/dev/null || true
      echo "stopped (pid $pid)"
    else
      echo "not running"
    fi
    rm -f "$PIDFILE"
    ;;

  restart)
    "$0" stop
    "$0" start
    ;;

  status)
    if is_running; then
      echo "running (pid $(cat "$PIDFILE"))"
      printf "  release : "
      readlink "$CURRENT" 2>/dev/null || echo "(심볼릭 링크 없음)"
      printf "  health  : "
      health
      echo
      printf "  rss     : "
      ps -o rss= -p "$(cat "$PIDFILE")" 2>/dev/null | awk '{printf "%.0f MB\n", $1/1024}' || echo "?"
    else
      echo "not running"
      exit 1
    fi
    ;;

  log)
    tail -n "${2:-50}" "$LOGFILE" 2>/dev/null || echo "로그 없음"
    ;;

  migrate)
    # 특정 릴리스로 마이그레이션 (기본: current)
    TARGET="${2:-}"
    if [ -n "$TARGET" ]; then
      REL="$DIR/releases/$TARGET"
    else
      REL="$CURRENT"
    fi
    [ -f "$REL/scripts/migrate.mjs" ] || { echo "migrate.mjs 없음: $REL"; exit 1; }
    load_env
    cd "$REL"
    "$NODE" "$REL/scripts/migrate.mjs"
    ;;

  *)
    echo "usage: $0 {start|stop|restart|status|log [lines]|migrate [tag]}"
    exit 1
    ;;
esac
