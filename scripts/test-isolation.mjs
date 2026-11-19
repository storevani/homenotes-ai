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

export async function requireIsolatedTestTarget(base) {
  const nonce = process.env.HOMENOTES_TEST_NONCE;
  if (!nonce || nonce.length < 32 || !base) {
    throw new Error('Refusing destructive tests: use npm run test:smoke, test:hardening or test:features to launch an isolated server.');
  }
  let url;
  try { url = new URL(base); } catch { throw new Error('Invalid isolated test BASE URL'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('Refusing test target outside an explicit localhost port');
  }

  const response = await fetch(url.origin + '/api/health', {
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  });
  if (!response.ok || response.headers.get('x-homenotes-test-instance') !== nonce) {
    throw new Error('Refusing writes: server is not the isolated test instance');
  }
  const health = await response.json();
  if (health.ok !== true) throw new Error('Isolated test server is not healthy');
  const setup = await fetch(url.origin + '/api/setup-status', { signal: AbortSignal.timeout(5000) });
  if (!setup.ok || (await setup.json()).needsSetup !== true) {
    throw new Error('Refusing writes: the test database is not empty');
  }
  return url.origin;
}
