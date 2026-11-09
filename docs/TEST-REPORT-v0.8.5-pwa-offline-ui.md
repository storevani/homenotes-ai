# Test report — PWA, offline sync, sidebar/UI cleanup

Date: 2026-11-06

## Scope

- Installable PWA shell, manifest, icons and service worker.
- Offline cache for previously opened notes and persistent per-user sync queue.
- Automatic sync with optimistic revision conflict protection.
- Notebook-only sidebar, `Chưa phân loại` filter for notes without a notebook.
- Lighter visual tokens, less sidebar clutter, collapsible tags/tools and cleaner note list.

## Automated checks

- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run test:pwa-offline`: PASS.
  - User-scoped note cache.
  - Latest draft replaces previous draft.
  - Earliest base revision remains intact.
  - PWA artifacts exist in `dist-client`.
  - Service worker bypasses `/api/*`.
- `BASE=http://127.0.0.1:3011 npm run test:features`: PASS, 77 checks.
  - Includes create/list `unfiled=1` notes.
  - Uses isolated temporary `DATA_DIR`.
- `BASE=http://127.0.0.1:3012 npm run test:smoke`: PASS.
  - Uses separate isolated temporary `DATA_DIR`.
- HTTP checks for manifest and service-worker API bypass: PASS.
- `git diff --check`: PASS.

## UI review

- Source/responsive review: PASS.
  - Mobile drawer remains intact.
  - Note list/editor breakpoints remain intact.
  - Sidebar no longer renders page trees below notebooks.
  - Notes without notebook appear under `Chưa phân loại` with count.
  - Middle note list exposes a notebook selector for use while the sidebar is hidden.
  - Tags and advanced tools are collapsed by default.
- Pixel/screenshot interaction test: NOT AVAILABLE on this workstation session.
  - Orca computer-use returned `permission_denied` because no active Linux desktop session (`XDG_RUNTIME_DIR` and DBus unavailable).
  - No Chromium/Firefox headless binary is installed.

## Operational note

Service workers and PWA installation require HTTPS or localhost. The current direct URL `http://192.168.99.220:3020` cannot provide normal PWA installation/offline shell behavior. Configure an HTTPS hostname through Traefik before production acceptance testing.

## Follow-up — 2026-11-09

- Removed the preserved-syntax warning banner from Block Editor. Frontmatter,
  inline KaTeX and raw HTML preservation behavior remains unchanged.
- Added `safe-area-inset-*` spacing to the app header so standalone mobile PWA
  status bars/notches do not cover the top action icons.
- Bumped the service-worker shell cache to `homenotes-shell-v2` so installed
  PWAs receive the corrected layout.
- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `npm run test:pwa-offline`: PASS.
- `npx tsx scripts/roundtrip-test.ts`: PASS, manager 24/24 and editor 24/24.
- `git diff --check`: PASS.
