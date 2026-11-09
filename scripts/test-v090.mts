import assert from 'node:assert/strict';
import { parseMarkdownTasks } from '../server/src/tasks.ts';
import { diffLines } from '../client/src/lib/diff.ts';

const tasks = parseMarkdownTasks([
  '- [ ] Open task',
  '1. [x] Ordered task',
  '```md',
  '- [ ] Example only',
  '```',
  '* [X] Uppercase checked',
].join('\n'));
assert.deepEqual(tasks, [
  { line: 1, checked: false, text: 'Open task' },
  { line: 2, checked: true, text: 'Ordered task' },
  { line: 6, checked: true, text: 'Uppercase checked' },
]);

assert.deepEqual(diffLines('same\nold', 'same\nnew'), [
  { kind: 'same', text: 'same' },
  { kind: 'remove', text: 'old' },
  { kind: 'add', text: 'new' },
]);
assert.deepEqual(diffLines('', ''), [{ kind: 'same', text: '' }]);

console.log('V0.9.0 UX UNIT PASS');
