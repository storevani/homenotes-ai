// Spawn one disposable API instance per destructive regression script.
// The nonce handshake prevents accidental writes to an unrelated local server.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { acquireFreeLoopbackPort, stopTestChild, spawnTestServer } from './test-isolation.mjs';

const scripts = {
  smoke: 'scripts/smoke.mjs',
  hardening: 'scripts/test-hardening.mjs',
  features: 'scripts/test-features.mjs',
  browser: 'scripts/test-browser.mjs',
  speed: 'scripts/test-speed.mjs',
};
const name = process.argv[2];
if (!Object.hasOwn(scripts, name) || process.argv.length !== 3) {
  console.error('Usage: node scripts/run-isolated-test.mjs smoke|hardening|features|browser|speed');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-isolated-' + name + '-'));
const nonce = randomBytes(24).toString('hex');
let server;
let testProcess;
let serverLog = '';
let startupError;
let interrupted = false;

function appendServerLog(chunk) {
  serverLog = (serverLog + String(chunk)).slice(-5000);
}


function interrupt() {
  interrupted = true;
  if (testProcess?.pid) testProcess.kill('SIGTERM');
  if (server?.pid) server.kill('SIGTERM');
}
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

async function run() {
  const port = await acquireFreeLoopbackPort();
  const base = 'http://127.0.0.1:' + port;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATA_DIR: path.join(testRoot, 'data'),
    HOMENOTES_TEST_NONCE: nonce,
    HOMENOTES_SERVER_KEY: randomBytes(32).toString('hex'),
    HOMENOTES_PUBLIC_URL: '',
    TRUST_PROXY: '',
    COOKIE_SECURE: '0',
    BASE: base,
  };
  server = spawnTestServer({
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.on('error', error => { startupError = error; });
  server.stdout.on('data', appendServerLog);
  server.stderr.on('data', appendServerLog);

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (startupError || server.exitCode !== null || server.signalCode !== null || interrupted) break;
    try {
      const response = await fetch(base + '/api/health', {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok && response.headers.get('x-homenotes-test-instance') === nonce) {
        const setup = await fetch(base + '/api/setup-status', { signal: AbortSignal.timeout(1000) });
        ready = setup.ok && (await setup.json()).needsSetup === true;
        if (ready) break;
        throw new Error('Isolated DB is not empty');
      }
    } catch (error) {
      if (error.message === 'Isolated DB is not empty') throw error;
    }
    await delay(150);
  }
  if (!ready || interrupted) {
    throw new Error('Could not start a fresh isolated test server: ' + String(startupError || serverLog));
  }

  console.log('Running ' + name + ' against an isolated localhost instance and disposable SQLite database');
  testProcess = spawn(process.execPath, [scripts[name]], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  const timeout = setTimeout(() => testProcess.kill('SIGKILL'), 180000);
  try {
    const result = await new Promise((resolve, reject) => {
      testProcess.once('error', reject);
      testProcess.once('exit', (code, signal) => resolve({ code, signal }));
    });
    if (result.code !== 0) throw new Error(name + ' failed (exit=' + result.code + ', signal=' + result.signal + ')');
  } finally {
    clearTimeout(timeout);
  }
}

try {
  await run();
  console.log('ISOLATED ' + name.toUpperCase() + ' PASS');
} catch (error) {
  console.error('ISOLATED TEST FAILED:', error);
  process.exitCode = 1;
} finally {
  try {
    await stopTestChild(testProcess);
  } finally {
    try {
      await stopTestChild(server);
    } finally {
      // Only remove the directory created by mkdtempSync.
      fs.rmSync(testRoot, { recursive: true, force: true });
    }
  }
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
  if (interrupted) process.exitCode = 130;
}
