// Negative tests must not issue real network requests or modify app data.
import assert from 'node:assert/strict';
import { assertLoopbackTestUrl, requireIsolatedTestTarget } from './test-isolation.mjs';

const previousFetch = globalThis.fetch;
const previousNonce = process.env.HOMENOTES_TEST_NONCE;
const previousEnv = process.env.NODE_ENV;
const nonce = 'a'.repeat(48);
const base = 'http://127.0.0.1:31337';
const ok = (body, headers = {}) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json', ...headers },
});
let calls = [];
try {
  process.env.NODE_ENV = 'test';
  process.env.HOMENOTES_TEST_NONCE = nonce;
  for (const bad of ['https://127.0.0.1:31337', 'http://localhost:31337',
    'http://192.168.1.1:31337', 'http://127.0.0.1:31337/foo',
    'http://127.0.0.1:31337?x=1', 'http://127.0.0.1']) {
    assert.throws(() => assertLoopbackTestUrl(bad), /Refusing|Invalid/);
  }
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/api/health')) return ok({ ok: true }, { 'X-HomeNotes-Test-Instance': nonce });
    if (url.endsWith('/api/setup-status')) return ok({ needsSetup: true });
    throw new Error('unexpected URL');
  };
  assert.equal(await requireIsolatedTestTarget(base), base);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(x => x.options?.signal), 'guard requests must have timeouts');

  calls = [];
  process.env.HOMENOTES_TEST_NONCE = '';
  await assert.rejects(requireIsolatedTestTarget(base), /Refusing/);
  assert.equal(calls.length, 0, 'missing nonce must not fetch');
  process.env.HOMENOTES_TEST_NONCE = nonce;
  process.env.NODE_ENV = 'production';
  await assert.rejects(requireIsolatedTestTarget(base), /Refusing/);
  assert.equal(calls.length, 0, 'production mode must refuse tests');

  process.env.NODE_ENV = 'test';
  globalThis.fetch = async (url) =>
    url.endsWith('/api/health') ? ok({ ok: true }, { 'X-HomeNotes-Test-Instance': 'wrong' }) : ok({ needsSetup: true });
  await assert.rejects(requireIsolatedTestTarget(base), /not the isolated test instance/);

  globalThis.fetch = async (url) =>
    url.endsWith('/api/health') ? ok({ ok: true }, { 'X-HomeNotes-Test-Instance': nonce }) : ok({ needsSetup: false });
  await assert.rejects(requireIsolatedTestTarget(base), /database is not empty/);
  assert.equal(await requireIsolatedTestTarget(base, { requireEmpty: false }), base);
  console.log('ISOLATION NEGATIVE GUARDS PASS');
} finally {
  globalThis.fetch = previousFetch;
  if (previousNonce === undefined) delete process.env.HOMENOTES_TEST_NONCE;
  else process.env.HOMENOTES_TEST_NONCE = previousNonce;
  if (previousEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousEnv;
}
