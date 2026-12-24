// Live Markdown rendering must only decorate: never touch the text, and always
// show the source of the line being edited.
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { liveDecorations } from '../client/src/lib/livePreview.ts';

function render(doc: string, cursor?: number) {
  const state = EditorState.create({ doc, selection: { anchor: cursor ?? 0 }, extensions: [markdown({ base: markdownLanguage })] });
  ensureSyntaxTree(state, doc.length, 5000);
  const hidden: [number, number][] = [], widgets: string[] = [], classes: string[] = [];
  liveDecorations(state, [{ from: 0, to: state.doc.length }], cursor !== undefined).between(0, state.doc.length, (from, to, value) => {
    if (value.spec.class) classes.push(value.spec.class);
    else { hidden.push([from, to]); if (value.spec.widget) widgets.push(value.spec.widget.constructor.name); }
  });
  let text = '', at = 0;
  for (const [from, to] of hidden) {
    assert.ok(from >= at, 'hidden ranges never overlap');
    assert.ok(!state.doc.sliceString(from, to).includes('\n'), 'line breaks are never hidden');
    text += state.doc.sliceString(at, from); at = to;
  }
  assert.equal(state.doc.toString(), doc);
  return { text: text + state.doc.sliceString(at), widgets, classes };
}

assert.equal(render('## Tiêu đề ##').text, 'Tiêu đề ');
assert.equal(render('**đậm** và *nghiêng* ~~bỏ~~ `mã`').text, 'đậm và nghiêng bỏ mã');
assert.equal(render('[Trang](https://example.com "chú thích")').text, 'Trang');
assert.equal(render('[chưa có link] và [ ] không phải việc').text, '[chưa có link] và [ ] không phải việc');
assert.equal(render('snake_case_name * 2').text, 'snake_case_name * 2');
const tasks = render('- [ ] một\n- [x] hai\n- ba\n1. bốn');
assert.equal(tasks.text, ' một\n hai\n ba\n1. bốn');
assert.deepEqual(tasks.widgets, ['Checkbox', 'Checkbox', 'Bullet']);
const fence = '```js\nconst a = "**x**"; // - [ ] y\n```';
assert.equal(render(fence).text, fence);
assert.equal(render('| a | **b** |\n| --- | --- |\n| 1 | 2 |').text, '| a | **b** |\n| --- | --- |\n| 1 | 2 |');
assert.equal(render('> trích **dẫn**\n> tiếp').text, 'trích dẫn\ntiếp');
assert.deepEqual(render('![ảnh](/api/attachments/7/download)').widgets, ['Picture']);
assert.equal(render('![ngoài](https://example.com/a.png)').widgets.length, 0, 'remote images are not fetched');
assert.equal(render('![x](/api/attachments/7/download?x=1)').widgets.length, 0);
// The line with the cursor stays raw; the others are rendered.
assert.equal(render('**một**\n\n**hai**', 0).text, '**một**\n\nhai');
assert.equal(render('một **hai\nba** bốn').text, 'một hai\nba bốn');
assert.equal(render('').text, '');
console.log('LIVE PREVIEW PASS');
