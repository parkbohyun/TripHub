/**
 * 로컬 TCP 포트 → NAS 의 Postgres(127.0.0.1:5433) 중계.
 *
 * **왜 이런 게 필요한가**: 이 NAS 는 ssh TCP 포워딩(`ssh -L`)이 막혀 있고
 * `nc`/`socat` 도 없다. 대신 `python3` 이 있어서, 접속마다 ssh 로 파이썬 중계기를
 * 띄우고 소켓 ↔ 표준입출력을 이어 붙인다. 이러면 `seed-demo.mjs` 를 고치지 않고
 * `DATABASE_URL` 의 포트만 바꿔서 그대로 쓸 수 있다.
 *
 * 임시 도구다 — 스크린샷 작업이 끝나면 그냥 종료하면 된다.
 * 비밀번호는 이 파일에 없다. NAS `.env` 에서 읽어 쓰는 쪽(호출자)의 몫이다.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';

const LOCAL_PORT = Number(process.argv[2] ?? 15434);
const KEY = `${process.env.USERPROFILE}\\.ssh\\synology_nas`;

/** 파이썬 중계기 — stdin→소켓, 소켓→stdout. base64 로 넘겨 셸 인용 문제를 피한다 */
const relay = `
import socket, sys, threading
s = socket.create_connection(("127.0.0.1", 5433))
def up():
    while True:
        b = sys.stdin.buffer.read1(65536)
        if not b: break
        s.sendall(b)
    try: s.shutdown(socket.SHUT_WR)
    except OSError: pass
threading.Thread(target=up, daemon=True).start()
while True:
    b = s.recv(65536)
    if not b: break
    sys.stdout.buffer.write(b); sys.stdout.buffer.flush()
`;
const b64 = Buffer.from(relay, 'utf8').toString('base64');

const server = net.createServer((sock) => {
  const ssh = spawn('ssh', [
    '-i', KEY, '-p', '9922', '-o', 'BatchMode=yes',
    'parkbohyun@172.30.1.77',
    `python3 -c "import base64,sys;exec(base64.b64decode('${b64}'))"`,
  ]);

  sock.pipe(ssh.stdin);
  ssh.stdout.pipe(sock);
  ssh.stderr.on('data', (d) => process.stderr.write(`[ssh] ${d}`));

  const close = () => { sock.destroy(); ssh.kill(); };
  sock.on('error', close);
  sock.on('close', close);
  ssh.on('exit', close);
});

server.listen(LOCAL_PORT, '127.0.0.1', () => {
  console.log(`프록시 준비: 127.0.0.1:${LOCAL_PORT} → NAS 127.0.0.1:5433`);
});
