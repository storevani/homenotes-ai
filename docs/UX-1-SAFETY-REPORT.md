# UX-1 — safe writing flows
- Quick Capture only closes after a successful API creation, not when a pending note fails to flush. Cancel/overlay/Escape warn before discarding entered text.
- Version restore requires explicit confirmation, safe draft flush and checks for unresolved local backups and queued edits; server failures keep the comparison modal open.
- Sync conflict has a defer action; queue remains untouched and the conflict can be reopened from the header.
- Discarding a recovery backup asks for confirmation.
- Existing per-note save status is already scoped to selected note in `App.tsx`; retained rather than rewriting.
- Tests: `npm run test:ux1`, full CI. No production/deployment changes.
