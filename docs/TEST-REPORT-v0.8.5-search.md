# Test report — Search navigation (v0.8.5)

Date: 2026-11-06

## Scope

- Prefix full-text search for partially typed words.
- Safe punctuation-only queries.
- FTS result context in Command Palette.
- Open a search result and reveal its first matching occurrence in Block Editor, Markdown source, or Preview.
- Preview match highlighting and removable search-result banner.

## Validation

- `NODE_DISABLE_COMPILE_CACHE=1 npm run typecheck` — PASS.
- `NODE_DISABLE_COMPILE_CACHE=1 npm run build` — PASS.
- `NODE_DISABLE_COMPILE_CACHE=1 npm run test:features` against isolated `DATA_DIR` — PASS, 70 checks.
- `git diff --check` — PASS.

Production data and Docker services were not modified during these tests.
