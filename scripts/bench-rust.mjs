// Local-only comparison of the same synthetic SQLite workload. No existing
// origins, server secrets, production databases, benchmarks or HARs are read.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireFreeLoopbackPort, requireIsolatedTestTarget, stopTestChild } from './test-isolation.mjs';

const profile = process.argv[2] || 'release';
assert.ok(['debug', 'release'].includes(profile));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'homenotes-bench-'));
const nonce = randomBytes(32).toString('hex');
const env = { NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce };
Object.assign(process.env, env);
const credentials = { username: 'timing', password: randomBytes(32).toString('hex') };
const seed = path.join(data, 'seed.db');

function seedNotes(dir) {
  const db = new DatabaseSync(path.join(dir, 'homenotes.db'));
  try {
    db.exec('BEGIN IMMEDIATE');
    const ins = db.prepare('INSERT INTO notes(user_id, title, content) VALUES(1, ?, ?)');
    for (let i = 1; i <= 1000; i++) {
      ins.run('Kiem tra ' + i, (i % 8 === 0 ? '- [ ] task\n' : '') + 'Nội dung tìm kiếm. '.repeat(40));
    }
    db.exec('COMMIT');
  } finally { db.close(); }
}

async function run(runtime, initialize = false) {
  const dir = path.join(data, runtime);
  fs.mkdirSync(dir, { recursive: true });
  const dbFile = path.join(dir, 'homenotes.db');
  if (!initialize) fs.copyFileSync(seed, dbFile);
  const port = await acquireFreeLoopbackPort();
  const base = 'http://127.0.0.1:' + port;
  const opts = {
    env: { ...env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'ignore', 'inherit'],
  };
  const child = runtime === 'node'
    ? spawn(process.execPath, ['dist-server/src/index.js'], opts)
    : spawn('server-rust/target/' + profile + '/homenotes-server', [], opts);
  try {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error(runtime + ' exited');
      if (await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)) break;
      await delay(100);
    }
    await requireIsolatedTestTarget(base, { requireEmpty: initialize });
    const response = await fetch(base + (initialize ? '/api/setup' : '/api/login'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    });
    assert.equal(response.status, 200);
    await response.json();
    if (initialize) { seedNotes(dir); return; }
    const headers = { Cookie: response.headers.get('set-cookie').split(';')[0] };
    for (const route of ['health', 'notes', 'notes?q=ki', 'tasks']) {
      const times = [];
      for (let i = 0; i < 35; i++) {
        const start = performance.now();
        const response = await fetch(base + '/api/' + route, { headers, signal: AbortSignal.timeout(10000) });
        const body = await response.json();
        const elapsed = performance.now() - start;
        assert.equal(response.status, 200);
        if (route === 'health') assert.equal(body.ok, true);
        else assert.equal(body.length, { notes: 200, 'notes?q=ki': 100, tasks: 125 }[route]);
        if (i >= 5) times.push(elapsed);
      }
      times.sort((a, b) => a - b);
      console.log(runtime, runtime === 'node' ? process.version : profile, route,
        'n=30 p50=' + times[14].toFixed(2) + 'ms p95=' + times[28].toFixed(2) + 'ms');
    }
  } finally {
    await stopTestChild(child);
    if (initialize && fs.existsSync(dbFile)) fs.copyFileSync(dbFile, seed);
  }
}
try {
  await run('node', true);
  await run('node');
  await run('rust');
} finally { fs.rmSync(data, { recursive: true, force: true }); }
