import { spawn } from 'node:child_process';
// Safety guard for tests that mutate API state. Never send test writes to an
// existing server, even when that server is bound to localhost.
import { createServer } from 'node:net';

export async function acquireFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      probe.close(error => {
        if (error) reject(error);
        else if (!addr || typeof addr === 'string') reject(new Error('Cannot allocate a loopback port'));
        else resolve(addr.port);
      });
    });
  });
}

export function assertLoopbackTestUrl(base) {
  let url;
  try { url = new URL(base); } catch { throw new Error('Invalid isolated test BASE URL'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('Refusing test target outside an explicit localhost port');
  }
  return url.origin;
}

export async function stopTestChild(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const waitForExit = ms => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
    let timer;
    const onExit = () => { clearTimeout(timer); child.off('exit', onExit); resolve(true); };
    child.once('exit', onExit);
    timer = setTimeout(() => { child.off('exit', onExit); resolve(false); }, ms);
  });
  child.kill('SIGTERM');
  if (await waitForExit(3000)) return;
  child.kill('SIGKILL');
  if (!(await waitForExit(3000))) throw new Error('Test server did not exit after SIGKILL');
}

export async function requireIsolatedTestTarget(base, { requireEmpty = true } = {}) {
  const nonce = process.env.HOMENOTES_TEST_NONCE;
  if (process.env.NODE_ENV !== 'test' || !nonce || nonce.length < 32 || !base) {
    throw new Error('Refusing destructive tests: use npm run test:smoke, test:hardening or test:features to launch an isolated server.');
  }
  const origin = assertLoopbackTestUrl(base);
  const response = await fetch(origin + '/api/health', {
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  });
  if (!response.ok || response.headers.get('x-homenotes-test-instance') !== nonce) {
    throw new Error('Refusing writes: server is not the isolated test instance');
  }
  const health = await response.json();
  if (health.ok !== true) throw new Error('Isolated test server is not healthy');
  const setup = await fetch(origin + '/api/setup-status', { signal: AbortSignal.timeout(5000) });
  if (!setup.ok || (requireEmpty && (await setup.json()).needsSetup !== true)) {
    throw new Error('Refusing writes: the test database is not empty');
  }
  return origin;
}

// Both backends use the same nonce and empty-database checks. Never inherit
// an explicit DB_PATH: the disposable DATA_DIR alone selects this test DB.
export function spawnTestServer(options) {
  const { DB_PATH, ...env } = options.env;
  const backend = process.env.HOMENOTES_TEST_BACKEND || 'node';
  if (backend === 'rust') {
    return spawn('server-rust/target/debug/homenotes-server', [], { ...options, env });
  }
  if (backend !== 'node') throw new Error('Unknown HOMENOTES_TEST_BACKEND');
  return spawn(process.execPath, ['dist-server/src/index.js'], { ...options, env });
}
