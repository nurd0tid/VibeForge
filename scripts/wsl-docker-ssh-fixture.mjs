// Linux-side Docker Engine fixture for Windows E2E. Docker's remote-engine
// contract is a Unix socket on the server; WSL supplies that real server
// boundary while the Electron client and SSH tunnel still run on Windows.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { freePort } from './ssh-fixture.mjs';

const distro = 'Ubuntu-24.04';
const token = randomBytes(6).toString('hex');

function wsl(command, { allowFailure = false } = {}) {
  const result = spawnSync('wsl.exe', ['-d', distro, '--', 'bash', '-lc', command], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (result.status !== 0 && !allowFailure) throw new Error(`WSL fixture command failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function quote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

const engineServer = String.raw`#!/usr/bin/env python3
import json, os, socket, threading
sock_path = os.environ['VF_ENGINE_SOCKET']
try: os.unlink(sock_path)
except FileNotFoundError: pass
server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
server.bind(sock_path)
os.chmod(sock_path, 0o666)
server.listen(20)
containers = [{"Id":"abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789","Names":["/vf-fixture-shell"],"Image":"fixture/alpine:local","State":"running","Status":"Up 1 minute","Ports":[],"Labels":{"vibeforge.fixture":"wsl"},"Mounts":[],"NetworkSettings":{"Networks":{}},"HostConfig":{"NetworkMode":"bridge"}}]
def reply(conn, status, body, content_type='application/json'):
    if isinstance(body, str): data = body.encode()
    else: data = json.dumps(body).encode()
    conn.sendall((f'HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n').encode() + data)
def handle(conn):
    try:
        request = conn.recv(65536).decode('latin1', 'replace')
        path = request.split(' ', 2)[1].split('?', 1)[0]
        if path.endswith('/_ping'): reply(conn, '200 OK', 'OK', 'text/plain')
        elif path.endswith('/version'): reply(conn, '200 OK', {"Version":"27.0.0-wsl-fixture","ApiVersion":"1.47","MinAPIVersion":"1.24","Os":"linux","Arch":"amd64"})
        elif path.endswith('/info'): reply(conn, '200 OK', {"ID":"wsl-fixture","Containers":1,"Images":1,"ServerVersion":"27.0.0-wsl-fixture","OperatingSystem":"VibeForge WSL fixture","OSType":"linux","Architecture":"x86_64","NCPU":2,"MemTotal":2147483648})
        elif path.endswith('/containers/json'): reply(conn, '200 OK', containers)
        else: reply(conn, '404 Not Found', {"message":"fixture endpoint not implemented"})
    except Exception:
        pass
    finally: conn.close()
while True:
    conn, _ = server.accept()
    threading.Thread(target=handle, args=(conn,), daemon=True).start()
`;

export async function startWslDockerSshFixture() {
  const port = await freePort();
  const root = `/tmp/vibeforge-wsl-docker-${token}`;
  const socket = `${root}/engine.sock`;
  const script = `${root}/engine.py`;
  const config = `${root}/sshd_config`;
  const privateKey = wsl(`mkdir -p ${quote(root)} && ssh-keygen -q -t ed25519 -N '' -C vibeforge-wsl-client -f ${quote(`${root}/client`)} && ssh-keygen -q -t ed25519 -N '' -C vibeforge-wsl-host -f ${quote(`${root}/host`)} && cp ${quote(`${root}/client.pub`)} ${quote(`${root}/authorized_keys`)} && chmod 600 ${quote(`${root}/authorized_keys`)} && cat ${quote(`${root}/client`)}`);
  const pubScript = Buffer.from(engineServer).toString('base64');
  wsl(`echo ${pubScript} | base64 -d > ${quote(script)} && chmod 700 ${quote(script)} && mkdir -p /run/sshd && cat > ${quote(config)} <<'EOF'
Port ${port}
ListenAddress 0.0.0.0
HostKey ${root}/host
AuthorizedKeysFile ${root}/authorized_keys
PidFile ${root}/sshd.pid
UsePAM no
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin yes
AllowTcpForwarding local
StreamLocalBindUnlink yes
X11Forwarding no
Subsystem sftp internal-sftp
LogLevel VERBOSE
EOF
`);
  // Keep the WSL children attached to the hidden test host. `detached: true`
  // can make wsl.exe create its own console window on Windows even when
  // `windowsHide` is set, which causes a visible popup during E2E runs.
  const engineProcess = spawn('wsl.exe', ['-d', distro, '--', 'env', `VF_ENGINE_SOCKET=${socket}`, 'python3', script], { stdio: 'ignore', windowsHide: true });
  wsl(`/usr/sbin/sshd -t -f ${quote(config)}`);
  const sshdProcess = spawn('wsl.exe', ['-d', distro, '--', '/usr/sbin/sshd', '-D', '-e', '-E', `${root}/sshd.log`, '-f', config], { stdio: 'ignore', windowsHide: true });
  for (let attempt = 0; attempt < 50; attempt++) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Test-NetConnection 127.0.0.1 -Port ${port} -WarningAction SilentlyContinue).TcpTestSucceeded`], { encoding: 'utf8', windowsHide: true });
    if (/True/i.test(result.stdout)) break;
    await delay(200);
  }
  const fingerprint = wsl(`ssh-keygen -l -E sha256 -f ${quote(`${root}/host.pub`)}`).split(/\s+/)[1];
  return {
    port, username: 'root', privateKey, hostFingerprint: fingerprint, remoteSocket: socket,
    get log() { return wsl(`cat ${quote(`${root}/sshd.log`)}`, { allowFailure: true }); },
    async stop() {
      try { engineProcess.kill(); } catch {}
      try { sshdProcess.kill(); } catch {}
      wsl(`pkill -f ${quote(root)} || true; rm -rf ${quote(root)}`, { allowFailure: true });
    },
  };
}
