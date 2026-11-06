# Test report — Joplin folder import (v0.8.5)

Date: 2026-11-06

## Scope

- Select a browser directory and upload every Markdown file with its relative path.
- Create a unique root notebook and preserve nested folder hierarchy.
- Insert every `.md` file into the matching notebook in one SQLite transaction.
- Validate UTF-8, extension, file count, per-file size, total request size, and relative paths.
- Reject path traversal and roll back the complete import on server errors.
- Ignore Joplin `_resources` and non-Markdown files for this phase.

## Validation

- `NODE_DISABLE_COMPILE_CACHE=1 npm run typecheck` — PASS.
- `NODE_DISABLE_COMPILE_CACHE=1 npm run build` — PASS.
- `NODE_DISABLE_COMPILE_CACHE=1 npm run test:features` against isolated `DATA_DIR` — PASS, 75 checks.
- Folder fixture preserved `Joplin Export/Work/Archive/Old.md` as three notebook levels with the note in `Archive`.
- `Joplin Export/../bad.md` returned HTTP 400.
- `git diff --check` — PASS.

Production data and Docker services were not modified during these tests.
