# Test Report — HomeNotes AI v0.8.5 Functional Audit

Date: 2026-11-06

## Scope

- Full API regression on disposable Docker containers and volumes.
- No production credentials, database, backup, OAuth account or external AI service used.
- AI checks use the built-in fake provider.
- Google Drive checks stop at local OAuth configuration/state validation; no live Google call.
- Homelab checks use inventory CRUD only; no SSH collection against real hosts.

## Bug found and fixed

Encrypted backup verification and download worked, but restoring a valid backup failed with:

```text
restore failed: FOREIGN KEY constraint failed
```

The restore transaction deletes and inserts interdependent tables. Immediate foreign-key checks rejected valid temporary states, including a note restored before its referenced cover attachment. `restorePayloadIntoDb()` now enables `PRAGMA defer_foreign_keys=ON` inside the transaction, so constraints are checked against the complete restored dataset at commit. Invalid final datasets still fail and roll back.

Regression coverage verifies that restore:

- succeeds after post-backup mutations;
- revokes all sessions;
- removes data created after the snapshot;
- preserves note cover attachment references;
- preserves attachment file bytes;
- preserves Homelab inventory data.

## Results

| Check | Result |
| --- | --- |
| Docker production build | PASS |
| TypeScript strict typecheck | PASS |
| Feature API suite | PASS — 68 checks |
| Existing smoke suite | PASS |
| Existing hardening suite | PASS |
| Markdown round-trip, 3 cycles | PASS — manager 24/24, editor 24/24 |
| `git diff --check` | PASS |

Feature suite covers setup/login/session/logout, notebooks, nested pages, ancestors/tree, backlinks, optimistic revisions, version restore, FTS search, tags, pin/favorite filters, cycle prevention, subtree notebook moves, templates, attachments, Markdown/JSON/ZIP import-export, fake AI action/chat history, Homelab inventory/incidents/checklists, trash/restore/permanent delete, encrypted backup create/verify/download/restore.

## Remaining limits

- TOTP/2FA suite was already validated before this backup-only change; it was not rerun because the local workspace has no installed dependencies and its legacy migration test requires Git history outside the Docker build context.
- Live Google Drive OAuth/upload was not tested.
- Real Ollama/OpenAI-compatible providers were not called.
- Homelab SSH collection against production hosts was not run.
- Browser UI responsive audit remains documented in `docs/TEST-REPORT-v0.8.5.md`; this audit focuses on functional API behavior.
- Client build still reports large Mermaid/application chunks; this is a performance warning, not a functional failure.
