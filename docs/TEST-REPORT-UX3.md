# UX-3 — split scroll & responsive UI

Source-line anchors are derived from actual Markdown tokens, not scroll percentages; transformed Mermaid, KaTeX and alert spans retain original source offsets. Interpolation is block-granular. Sync follows either pane, coalesces events, suppresses feedback, and invalidates geometry on preview resize/load/mutation. Stored preference defaults on for desktop split. No data/schema change.

Grouped application/note actions, mobile metadata collapse, larger toolbar targets, focus exit, scoped editor shortcuts and grouped/retryable search. Existing rendering sanitization retained. Legacy Tiptap retained.

Validation: new pure math/controller + JSDOM rendered fixture test and existing CI. Browser layout and long-note real-device QA remain necessary.
