// Homelab collector (Phase E) — READ-ONLY, never fakes metrics.
//
// Design:
// - One server = one SSH target configured by the admin (host, port, user,
//   optional identity file, optional validated ProxyJump target). The
//   collector runs ONLY read-only commands (`uptime`, `free -m`, `df -h`,
//   `docker ps`, `systemctl is-active …`). It never writes, never sudo,
//   never installs anything.
// - The server's own private key is NEVER stored in the container or the
//   DB: only the *path* to an identity file on the host is configured, and
//   the SSH client runs as the app user. If the key is missing or the
//   account lacks permission (e.g. `docker ps` without the docker group),
//   that metric is reported `unavailable` with the reason — never invented.
// - Results are cached in `hl_status` with a timestamp. The UI shows the
//   age; anything older than 5 minutes is labelled "số liệu cũ".
// - `ssh` runs via execFile (no shell), BatchMode (never prompts for a
//   password), StrictHostKeyChecking=yes (unknown hosts fail loudly instead
//   of silently trusting), ConnectTimeout 10s, overall timeout 20s.
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

// The known_hosts file is resolved explicitly: ssh's default lookup can
// differ from $HOME when the app runs as another user (e.g. root in a
// container with HOME=/home/hatch). Env override wins for deployments.
function knownHostsFile(): string {
  return process.env.HOMENOTES_SSH_KNOWN_HOSTS || path.join(os.homedir(), '.ssh', 'known_hosts');
}

export interface HLServer {
  id: number;
  name: string;
  role: string;
  host: string;
  port: number;
  ssh_user: string;
  identity_file: string | null;
  proxy_command: string | null;
  services: string;
  notes: string;
}

export interface HLMetrics {
  uptime?: string;
  loadAvg?: string;
  memTotalMb?: number;
  memUsedMb?: number;
  memPct?: number;
  diskPct?: number;
  diskMount?: string;
  dockerAvailable?: boolean;
  dockerError?: string;
  containers?: { name: string; image: string; status: string }[];
  services?: { name: string; active: boolean }[];
}
export interface HLCollectResult {
  ok: boolean;
  metrics: HLMetrics;
  error?: string;
  collectedAt: string;
}

export function normalizeProxyJump(value: unknown): string | null {
  const jump = String(value ?? '').trim();
  if (!jump) return null;
  if (jump.length > 255 || !/^(?:[a-zA-Z0-9._-]+@)?[a-zA-Z0-9.-]+(?::[1-9]\d{0,4})?$/.test(jump)) {
    throw new Error('ProxyJump phải có dạng user@host hoặc user@host:port');
  }
  const port = jump.match(/:(\d+)$/)?.[1];
  if (port && Number(port) > 65535) throw new Error('ProxyJump port phải là 1..65535');
  return jump;
}

function sshErrorMessage(err: any, stderr: string): string {
  // execFile's own error message embeds the FULL ssh command line
  // (identity file path, ProxyJump target, known_hosts path). Never surface
  // that to the UI — map to a short, user-actionable message instead.
  const raw = String(stderr || '').trim();
  const first = raw.split('\n')[0]?.slice(0, 200) || '';
  const msg = String(err?.message || '');
  if (/timed out/i.test(msg)) return 'SSH timeout (20s) — server không phản hồi';
  if (/Host key verification failed/i.test(raw) || /No .* host key is known/i.test(raw))
    return 'Host key chưa được xác thực — thêm host key vào known_hosts trước khi thu thập';
  if (/Connection refused/i.test(raw)) return 'Kết nối bị từ chối — kiểm tra host/port và SSH đang chạy';
  if (/Connection timed out|Network is unreachable|Temporary failure in name resolution/i.test(raw))
    return 'Không kết nối được tới host — kiểm tra mạng/host';
  if (/Permission denied \(publickey/i.test(raw)) return 'SSH từ chối xác thực — kiểm tra user và identity file';
  if (/No such file or directory/i.test(raw)) return 'Không tìm thấy identity file hoặc ssh binary';
  if (first) return first;
  return 'Lỗi SSH (không rõ nguyên nhân)';
}

function runSsh(s: HLServer, remoteCmd: string, timeoutMs = 20000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,63}$/.test(s.ssh_user) || !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,199}$/.test(s.host)) {
      reject(new Error('SSH target không hợp lệ'));
      return;
    }
    const args: string[] = [
      '-o', 'BatchMode=yes',
      '-o', 'StrictHostKeyChecking=yes',
      '-o', `UserKnownHostsFile=${knownHostsFile()}`,
      '-o', 'ConnectTimeout=10',
      '-o', 'LogLevel=ERROR',
      '-p', String(s.port || 22),
    ];
    if (s.identity_file) args.push('-i', s.identity_file);
    if (s.proxy_command) args.push('-J', normalizeProxyJump(s.proxy_command)!);
    args.push(`${s.ssh_user}@${s.host}`, remoteCmd);
    const child = execFile('ssh', args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(sshErrorMessage(err, String(stderr || ''))));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
    child.on('error', (e) => reject(new Error('không chạy được lệnh ssh: ' + String((e as any)?.message || e))));
  });
}

function parseUptime(out: string): { uptime?: string; loadAvg?: string } {
  // " 06:10:00 up 3 days, 10:57,  1 user,  load average: 0.12, 0.08, 0.05"
  const m = out.match(/up\s+(.+?),\s+\d+\s+user/i);
  const l = out.match(/load average:\s*([0-9., ]+)/i);
  return {
    uptime: m ? m[1].trim() : undefined,
    loadAvg: l ? l[1].trim() : undefined,
  };
}
function parseFree(out: string): { memTotalMb?: number; memUsedMb?: number; memPct?: number } {
  // "Mem:  6196  1288  874  32  4065  4907"
  const m = out.match(/^Mem:\s+(\d+)\s+(\d+)/m);
  if (!m) return {};
  const total = Number(m[1]);
  const used = Number(m[2]);
  return { memTotalMb: total, memUsedMb: used, memPct: total ? Math.round((used / total) * 100) : undefined };
}
function parseDf(out: string): { diskPct?: number; diskMount?: string } {
  // "/dev/mapper/...  40G  26G  12G  69% /"
  const lines = out.trim().split('\n');
  for (const line of lines.slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 6 && parts[5] === '/') {
      const pct = parseInt(parts[4].replace('%', ''), 10);
      return { diskPct: Number.isFinite(pct) ? pct : undefined, diskMount: '/' };
    }
  }
  const m = out.match(/(\d+)%\s+\/$/m);
  return m ? { diskPct: Number(m[1]), diskMount: '/' } : {};
}
function parseDockerPs(out: string): { name: string; image: string; status: string }[] {
  return out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name = '', image = '', status = ''] = line.split('\t');
      return { name: name.trim(), image: image.trim(), status: status.trim() };
    })
    .filter((c) => c.name);
}

// One combined remote command per collection keeps SSH round-trips low.
// Each section is delimited so a failing section never corrupts the others.
// The script MUST exit 0 even when a section fails (e.g. `docker ps`
// exits 1 for accounts without the docker group) — otherwise the whole
// collection would be discarded along with the good sections.
const COLLECT_SCRIPT = [
  'echo "==UPTIME=="; uptime 2>&1',
  'echo "==FREE=="; free -m 2>&1',
  'echo "==DF=="; df -h / 2>&1',
  'echo "==DOCKER=="; docker ps --format "{{.Names}}\\t{{.Image}}\\t{{.Status}}" 2>&1 || true',
].join('; ') + '; true';

export async function collectServer(s: HLServer): Promise<HLCollectResult> {
  const collectedAt = new Date().toISOString();
  let out: string;
  try {
    const r = await runSsh(s, COLLECT_SCRIPT);
    out = r.stdout;
  } catch (e: any) {
    return { ok: false, metrics: {}, error: String(e?.message || e), collectedAt };
  }
  const sections: Record<string, string> = {};
  const parts = out.split(/^==([A-Z]+)==$/m);
  for (let i = 1; i < parts.length; i += 2) sections[parts[i]] = parts[i + 1] || '';
  const metrics: HLMetrics = {};
  if (sections.UPTIME) Object.assign(metrics, parseUptime(sections.UPTIME));
  if (sections.FREE) Object.assign(metrics, parseFree(sections.FREE));
  if (sections.DF) Object.assign(metrics, parseDf(sections.DF));
  if (sections.DOCKER) {
    const d = sections.DOCKER.trim();
    if (/permission denied|cannot connect to the Docker daemon|command not found/i.test(d)) {
      metrics.dockerAvailable = false;
      metrics.dockerError = d.split('\n')[0].slice(0, 200);
    } else {
      metrics.dockerAvailable = true;
      metrics.containers = parseDockerPs(d);
    }
  }
  // Optional per-server services (comma-separated, e.g. "traefik,crowdsec"):
  // checked one by one; a missing service is reported inactive, not an error.
  const services = String(s.services || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (services.length > 0) {
    metrics.services = [];
    for (const svc of services.slice(0, 8)) {
      try {
        // systemctl prints the state itself; suppress it and echo exactly
        // one word so the first stdout line is the answer. A service can
        // also be a Docker container name — check that as a fallback.
        const safe = svc.replace(/[^a-zA-Z0-9@_.-]/g, '');
        const r = await runSsh(s, `systemctl is-active ${safe} >/dev/null 2>&1 && echo active || (docker ps --format '{{.Names}}' 2>/dev/null | grep -qx ${safe} && echo active || echo inactive)`);
        const txt = r.stdout.trim().split('\n')[0].trim();
        metrics.services.push({ name: svc, active: txt === 'active' });
      } catch {
        metrics.services.push({ name: svc, active: false });
      }
    }
  }
  const ok = metrics.uptime !== undefined || metrics.memTotalMb !== undefined;
  return {
    ok,
    metrics,
    error: ok ? undefined : 'Không lấy được số liệu cơ bản (uptime/free) từ server — kiểm tra SSH và quyền đọc.',
    collectedAt,
  };
}
