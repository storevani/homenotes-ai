# Test Report — HomeNotes AI v0.8.6

Date: 2026-11-09  
Branch: `hardening/v0.8.6-data-safety`  
Database schema: `user_version=7` (no destructive migration)

## Scope

- Encrypt active and pending TOTP secrets at rest with AES-256-GCM server-key envelopes.
- Migrate legacy plaintext TOTP secrets transactionally during startup.
- Scope offline note/draft caches per user; purge synced cache on logout while preserving unsynced queue.
- Add explicit offline conflict resolution: keep server, duplicate offline draft, or overwrite latest server revision.
- Remove Homelab UI, API and SSH collector; retain legacy tables only for backup compatibility.
- Add multi-user ownership/IDOR regression coverage.
- Ensure removed/unknown API routes return JSON 404 instead of SPA HTML.

## Results

| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npm run test:features` | PASS — 70 checks |
| `npm run test:hardening` | PASS |
| `npm run test:ownership` | PASS |
| `npm run test:totp-encryption` | PASS |
| `npm run test:backup-portability` | PASS |
| Phase C full 2FA lifecycle (`HN_PHASE=a`) | PASS |
| `npm run test:pwa-offline` | PASS |
| `npx tsx scripts/roundtrip-test.ts` | PASS — 24/24 manager, 24/24 editor |
| `git diff --check` | PASS |
| Changed-file secret pattern scan | PASS — no matches |

## Backup/restore rehearsal

`scripts/test-features.mjs` created an encrypted `.hnbak` from a disposable live server, verified it, downloaded it, mutated notes, restored the backup, confirmed session revocation, confirmed rollback of post-backup data, and confirmed attachment content plus cover references survived. No production data or production volume was used.

## Security evidence

- Fresh 2FA setup stores both pending and active secrets as `sk1:*`, never plaintext.
- A simulated legacy plaintext TOTP row is encrypted on next startup; the original authenticator code still completes login.
- Encrypted backup restores through CLI onto a destination using a different `HOMENOTES_SERVER_KEY`; destination startup re-encrypts TOTP and login still succeeds.
- Second user receives 404 for foreign note, ancestors, versions, backlinks, attachment list/download, export, update, move, trash, restore and permanent delete.
- Foreign notebook update/delete is hidden; moving into foreign notebook and creating a child under foreign note are rejected.
- Non-admin backup access returns 403.
- Removed `/api/homelab/*` routes return JSON 404.

## Operational notes

- Existing `hl_*` tables and backup fields remain untouched. This prevents destructive migration and preserves restoration of older backups, but no runtime code exposes or collects Homelab data.
- Production deployment and Git push were not performed in this workspace because repository instructions prohibit production SSH/deploy and require separate authorization before pushing.
