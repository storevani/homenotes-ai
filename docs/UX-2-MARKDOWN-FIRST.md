# UX-2 — Markdown-first editor
- All notes, including older notes whose `properties_json.editor_mode` is `block`, open through CodeMirror Markdown. The legacy field and browser preference are **ignored, not modified**.
- Removed Block Editor from active application code path and removed editor-mode selector. Preview and desktop split view remain; mobile only offers Write/Preview.
- Import .md directly without a Tiptap round-trip conversion prompt; API stores the original Markdown.
- Kept `BlockEditor.tsx`, `blockEditor.ts` and Tiptap dependencies untouched for potential rollback. No SQLite migration.
- Validation: `test:ux2`, `test:pwa-offline`, Markdown roundtrip regressions and CI.
