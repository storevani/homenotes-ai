# Test Report — Security and Performance Hardening

Date: 2026-11-05
Scope: local repository and disposable Docker containers only. Production `docker220` was not accessed or modified.

## Changes covered

- OAuth Drive state validation and callback output escaping.
- Optimistic note revisions and serialized autosave queue.
- Attachment magic-byte validation and isolated Markdown import.
- ProxyJump validation replacing arbitrary ProxyCommand execution.
- Per-user tag query fix, auth cleanup, rate-limit reset and DB indexes.
- Archiver 8, Multer 2, KaTeX 0.19.1 and patched dependency overrides.
- Docker reproducibility, build-context exclusions, log rotation and graceful stop.
- Optional panel and Mermaid lazy loading.

## Results

| Check | Result |
| --- | --- |
| Server TypeScript build | PASS |
| Client TypeScript/Vite build | PASS |
| `scripts/smoke.mjs` | PASS |
| `scripts/test-hardening.mjs` | PASS |
| Production `npm audit` | PASS — 0 vulnerabilities |
| Full lockfile `npm audit` | PASS — 0 vulnerabilities |
| `docker compose config` | PASS |
| `git diff --check` | PASS |
| Tracked secret/data filename scan | PASS |

## Hardening regression assertions

- New note starts at revision 1.
- Matching revision updates; stale revision returns HTTP 409.
- Stale save cannot overwrite current content.
- ZIP export works with Archiver 8.
- Import rejects non-Markdown extension.
- Attachment rejects spoofed image MIME.
- Drive auth URL includes a random state; callback escapes HTML and state is single-use.
- Arbitrary ProxyCommand is rejected.

## Build metrics

- Runtime image: 287,651,450 bytes; previous audit image: 414,825,460 bytes.
- Main frontend chunk: about 2.13 MB / 692 KB gzip; previous: about 2.80 MB / 848 KB gzip.
- Mermaid moved to a lazy chunk: about 593 KB / 139 KB gzip.

## Remaining limits

- Backup creation/restore still performs synchronous SQLite/filesystem/crypto work. Large datasets can pause request handling; moving backup jobs to a worker process remains a future scalability task.
- Note list remains capped at 200 rows per filter. Payload and query count are reduced, but full pagination remains future work.
