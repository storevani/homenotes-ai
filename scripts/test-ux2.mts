import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync('client/src/App.tsx', 'utf8');
const pane = readFileSync('client/src/components/EditorPane.tsx', 'utf8');
const blockCode = readFileSync('client/src/components/BlockEditor.tsx', 'utf8');
assert.doesNotMatch(app, /setNoteEditorMode|noteEditorMode|setBlockKey|markdownToDoc/,
  'legacy editor preferences and conversion are not used by the active app');
assert.doesNotMatch(app, /localStorage\.(getItem|setItem)\(['"]hn-editor-mode/,
  'stored legacy preferences must remain untouched and must not affect the UI');
assert.doesNotMatch(pane, /BlockEditor|Soạn khối|Mã nguồn|editorMode/,
  'only one active Markdown editor is exposed');
assert.match(pane, /<Editor ref=\{editorRef\}/, 'CodeMirror remains the editor');
assert.match(pane, /<MarkdownPreview markdown=\{draft.content\}/, 'Preview remains available');
assert.match(pane, /label: 'Chia đôi'/, 'desktop split preview remains available');
assert.match(app, /await doImportMd\(file\)/, 'Markdown imports use the original file without Tiptap conversion');
assert.match(blockCode, /markdown: string/, 'old block code remains for optional rollback');
assert.match(app, /<QuickCapture open/, 'UX-1 functionality is still composed');
console.log('UX-2 MARKDOWN-FIRST PASS');
