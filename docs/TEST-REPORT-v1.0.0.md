# Test Report — HomeNotes AI v1.0.0 Stable

Date: 2026-11-09

Branch: `release/v1.0.0-stable`

Version: `1.0.0`

Service worker cache: `homenotes-shell-v5`

## Scope

HomeNotes AI v1.0.0 brings the platform to a hardened, feature-complete stable milestone.

1. **Safety & Encryption**
   - Active and pending TOTP secrets encrypted with AES-256-GCM server-key envelopes.
   - Encrypted backups are portable across differing server keys.
   - Offline note drafts and synced caches are strictly partitioned per authenticated user.
   - Explicit 3-way offline conflict resolution modal on revision divergence.
   - Unknown and removed routes return JSON 404 before SPA fallback.

2. **UX & Core Notes**
   - Markdown default with lossless round-trip protection for block editing.
   - Task Center: real-time checklist aggregation across all notes with notebook filtering and search navigation.
   - Quick Capture: `Ctrl+Shift+N` and Command Palette action with notebook selection.
   - Version Diff: visual line-by-line comparison against historical snapshots with one-click restore.
   - Safe-area inset spacing for top header and bottom elements on mobile / standalone PWA.

3. **Frontend Bundle Optimization**
   - Rollup code-splitting separating React, CodeMirror editor, Tiptap block editor, Markdown renderer, and Mermaid diagrams.
   - Main client chunk reduced to 125.5 KB (37.6 KB gzip).

## Verification Results

| Test Suite | Result | Details |
| --- | --- | --- |
| `npm run typecheck` | PASS | Strict TypeScript passes for client and server |
| `npm run build` | PASS | Server build + Vite split production assets |
| `npm run test:v090` | PASS | Task parser and diff line unit tests |
| `npm run test:features` | PASS | 73 API checks on isolated port `3133` |
| `npm run test:hardening` | PASS | CSP, cache-control, clickjacking, MIME validation |
| `npm run test:ownership` | PASS | Multi-user IDOR rejection & Task Center isolation |
| `npm run test:totp-encryption` | PASS | AES-256-GCM envelope migration & authentication |
| `npm run test:backup-portability` | PASS | Cross-server restore with differing encryption keys |
| `npm run test:pwa-offline` | PASS | Scoped offline caches & conflict handling |
| `npx tsx scripts/roundtrip-test.ts` | PASS | 24/24 roundtrip fixtures (manager & editor) |
| `git diff --check` | PASS | Clean diff with no trailing spaces |
