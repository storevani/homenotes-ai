# HomeNotes AI — Phase 1: CI and isolated regression tests

Date: 2026-11-19
Branch: `chore/phase1-ci-isolated-tests`
Base: `main` (v1.0.0)

## Scope

- Add a read-only GitHub Actions workflow for pull requests and main branch pushes.
- Run locked `npm ci`, strict typechecks, production build, unit/editor/PWA regressions, isolated API tests, security/ownership, TOTP and portable backup tests, then production dependency audit.
- Isolate write-heavy smoke, hardening, and feature API tests: fresh temporary SQLite database, ephemeral localhost port, throwaway encryption key, test-only nonce header on the health endpoint, and mandatory nonce/empty-DB checks before any test request can mutate data.
- Make self-hosted ownership, TOTP and backup portability tests use disposable directories and ephemeral loopback ports. No test should connect to production.
- `test:smoke`, `test:hardening`, and `test:features` are now intentionally guarded; use their npm scripts rather than invoking the underlying .mjs files directly.

## Verification

The CI workflow is the authoritative place to verify installation, build and all suites on a clean Node.js 24 runner. Do not treat this document as proof that the workflow already passed.

To run locally after `npm ci`:

```sh
npm run typecheck
npm run build
npm run test:v090
npm run test:pwa-offline
npx --no-install tsx scripts/roundtrip-test.ts
npm run test:smoke
npm run test:hardening
npm run test:features
npm run test:ownership
npm run test:totp-encryption
npm run test:backup-portability
npm run test:phase-c
node scripts/test-isolation-guards.mjs
npm audit --omit=dev --audit-level=high
```

## Safety / constraints

- All API integration tests use temporary databases. The direct destructive tests reject any endpoint without their own server nonce. The standalone suites also verify the nonce before proceeding.
- CI grants only `contents: read`; no write packages permissions, deployment environment, Docker build/push, GHCR publishing, or merge.
- Existing app data, Docker Compose, deployment credentials and production instances are untouched.
- Final review replaced legacy Phase C fixed-path deletion with a unique temporary root, nonce-authenticated loopback servers, bounded shutdown and isolated migration. Phase C is now part of CI.
