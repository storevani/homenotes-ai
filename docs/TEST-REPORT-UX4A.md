# UX-4A — recovery, modal, loading/error
- Diff shows title/tags/timestamps and line changes against last opened note, explicitly not a live server read.
- Exact recovery snapshot check, timestamp-aware deletion, separate queue protection, explicit copy action; editor read-only while recovery needs resolution.
- Request generations and session/edit checks reject obsolete list, open-note and metadata responses. Retry UI for failed loads; offline cached list labeled. Modal focus stack and Escape handling.
- Validation: test:ux4a (snapshot guards, offline queue preservation, diff, request gate, JSDOM keyboard focus) plus full stacked CI.
- Limits: no browser/device E2E or atomic cross-tab storage transaction; no AI streaming or Tiptap removal. No deployment/schema migration.
