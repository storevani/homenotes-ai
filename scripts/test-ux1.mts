import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { submitQuickCaptureSafely } from '../client/src/lib/uxSafety.ts';

let submitted = 0;
assert.equal(await submitQuickCaptureSafely(async () => false, async () => { submitted++; }), false);
assert.equal(submitted, 0, 'Quick Capture must not post when current draft cannot be protected');
assert.equal(await submitQuickCaptureSafely(async () => true, async () => { submitted++; }), true);
assert.equal(submitted, 1);
await assert.rejects(
  submitQuickCaptureSafely(async () => true, async () => { throw new Error('API failed'); }),
  /API failed/,
);
assert.equal(submitted, 1, 'a failed API write never appears successful');

// The source-level assertions cover UI wiring; the existing API suites cover
// actual version restore endpoints and concurrent optimistic revisions.
const quick = readFileSync('client/src/components/QuickCapture.tsx','utf8');
const app = readFileSync('client/src/App.tsx','utf8');
assert.match(quick, /if \(saved\)/);
assert.match(quick, /onClose=\{requestClose\}/);
assert.match(app, /conflictDeferred &&/);
assert.match(app, /Để sau · giữ cả hai bản/);
assert.match(app, /getOfflineDrafts\(userId\)\.some\(d => d.noteId === noteId\)/);
assert.match(app, /getLocalDraft\(userId, noteId\)/);
console.log('UX-1 SAFETY PASS');
