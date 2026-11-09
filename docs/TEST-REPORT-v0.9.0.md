# Test Report — HomeNotes AI v0.9.0 UX

Date: 2026-11-09

Branch: `feature/v0.9.0-ux`

Version: `0.9.0`

Service worker cache: `homenotes-shell-v4`

## Scope

1. **Task Center**
   - Added `GET /api/tasks` returning live checklist items (`- [ ]`, `- [x]`, `1. [ ]`) with note metadata and 1-based source line.
   - Ignores checklist lines inside fenced code blocks.
   - Enforces user ownership (`notes.user_id = caller`).
   - Frontend `TaskCenter` lazy-loaded with status filter (`open` / `done` / `all`), notebook filter, and search.
   - Clicking a task selects the note and navigates/highlights task text via existing search navigation.

2. **Quick Capture**
   - Added `Ctrl+Shift+N` shortcut and Command Palette action.
   - Modal captures title, Markdown content and target notebook without interfering with active draft.
   - Clear network warning when offline; preserves unsaved local draft state safely.

3. **Version Diff**
   - Added `VersionDiffModal` lazy-loaded from version history footer.
   - Line-by-line diff between selected historical snapshot and current note title/content.
   - One-click restore keeping existing atomic revision semantics.

4. **Frontend Bundle Optimization**
   - Heavy Markdown renderer (`marked`, `dompurify`, `highlight.js`, `katex`) moved to lazy-loaded preview/render boundary.
   - Added Vite `manualChunks` splitting React, editor, Tiptap, Markdown, and Mermaid into dedicated chunks.
   - Main client chunk reduced from `~2.15 MB` (`696 KB` gzip) to `125.5 KB` (`37.5 KB` gzip).

## Test Results

| Suite / Check | Result | Evidence |
| --- | --- | --- |
| `npm run typecheck` | PASS | Clean server & client types |
| `npm run build` | PASS | Server build + Vite split chunks |
| `npm run test:v090` | PASS | Unit tests for Markdown task parser & line diff |
| `npm run test:features` | PASS | 73 checks on isolated runtime port `3131` |
| `npm run test:hardening` | PASS | Security headers, CSP, export, import validation |
| `npm run test:ownership` | PASS | Foreign note hiding + Task Center ownership verification |
| `npm run test:totp-encryption` | PASS | AES-256-GCM envelope and migration |
| `npm run test:backup-portability` | PASS | Portable restore across different server keys |
| `npm run test:pwa-offline` | PASS | Isolated user cache + conflict modal logic |
| `npx tsx scripts/roundtrip-test.ts` | PASS | 24/24 manager, 24/24 editor |
| `git diff --check` | PASS | No whitespace/syntax anomalies |
| Secret scan | PASS | No live tokens, private keys or real credentials committed |

## Bundle Breakdown

- `index-DeNwy9Lp.js`: `125.46 kB` (gzip `37.53 kB`)
- `vendor-react-BWpV7nhi.js`: `221.88 kB` (gzip `69.05 kB`)
- `vendor-editor-CHMZs6V3.js`: `477.90 kB` (gzip `167.35 kB`)
- `vendor-tiptap-CNAp8haK.js`: `540.32 kB` (gzip `169.82 kB`)
- `vendor-markdown-DiZdD8Te.js`: `1,312.41 kB` (gzip `416.84 kB`, lazy-loaded)
- `vendor-mermaid-B_pR9mtI.js`: `3,084.25 kB` (gzip `839.14 kB`, lazy-loaded)
