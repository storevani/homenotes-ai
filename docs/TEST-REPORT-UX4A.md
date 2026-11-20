# UX-4A — recovery, modal, loading/error
- Diff shows title/tags/timestamps and line changes against last opened note, explicitly not a live server read.
- Exact recovery snapshot check, timestamp-aware deletion, separate queue protection, explicit copy action; editor read-only while recovery needs resolution.
- Request generations and session/edit checks reject obsolete list, open-note and metadata responses. Retry UI for failed loads; offline cached list labeled. Modal focus stack and Escape handling.
- Validation: test:ux4a (snapshot guards, offline queue preservation, diff, request gate, JSDOM keyboard focus) plus full stacked CI.
- Limits: no browser/device E2E or atomic cross-tab storage transaction; no AI streaming or Tiptap removal. No deployment/schema migration.

Final review: cached fallback cannot be mistaken for a verified server load; reselecting current note does not reset its revision; redundant backup cleanup requires a confirmed server copy; failed backup deletion stays visible; permanent-delete confirmation is bound to note ID and refuses unresolved drafts. Global shortcuts do not act beneath open dialogs.
