# Phase 2A — Draft durability, isolated verification

Date: 2026-11-19
Branch: feat/phase2a-draft-durability
Stacked base: chore/phase1-ci-isolated-tests (Draft PR #1)

## Scope
- Confirm browser storage writes with read-after-write and return a failure instead of swallowing QuotaExceededError, access denial or silent no-ops.
- Give each queued draft a unique mutation identity. A successful asynchronous request can only clear the exact draft snapshot it sent, not a newer edit.
- Separate save UI states: server confirmed, locally queued, backup only (no queue), and unsafe/error.
- Block note switching and logout if neither a successful server save nor a durable local backup is available.
- Preserve unsynced local draft backups on logout instead of clearing them with disposable synced caches.
- Preserve legacy unscoped drafts if migration cannot be verified.
- Add deterministic, network-free unit tests for storage errors, stale completion, quota fallback and cleanup.
- Keep existing 409 conflict resolution; full IndexedDB/encryption and multi-tab transaction locking belong to Phase 2B/2C.

## Verification
The GitHub Actions workflow on this stacked Draft PR runs:
- npm ci, npm run typecheck, npm run build
- npm run test:draft-durability
- npm run test:pwa-offline and existing editor, API/security, ownership, TOTP, backup, Phase C regressions
- npm audit --omit=dev --audit-level=high

Do not claim passing until the latest head SHA's CI run has completed successfully.

## Safety
No production runtime, SQLite data, Docker images, GHCR publishing or deployments touched. No changes to the PR #1 branch.
