# UX-7 — editor integrity
- Scope attachment and metadata operations to the originating session and note; serialize metadata writes with autosave and use revision checks.
- CodeMirror native history, separate editor instances by account/note; history retained across view switches, reset when leaving a note.
- Parsed checklist items map to source lines; ambiguous matches are disabled rather than guessed. Preview changes are checked against the original source snapshot.
- Dev-only pinned Chromium runner; isolated loopback server, disposable DB, nonce handshake, network blocked outside test origin. CI must verify both unit and browser suites.
- No schema migration, production access, Tiptap removal or AI changes.

Review: guard new/create/import and trash/restore responses with note and edit snapshots; browser suite delays a real upload response and switches notes while it is pending.

Follow-up review: autosave/flush and history restoration are also bound to the selection generation (including A→B→A). Browser tests cover delayed attachment and pin metadata responses.
