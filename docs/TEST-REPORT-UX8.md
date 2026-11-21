# UX-8 — writing navigation
- Desktop split divider supports pointer drag, keyboard arrows/Home/End and double-click reset. Bounded, persistent ratio; mobile remains single pane.
- Markdown-parser-derived top-level heading outline (ATX/setext), source line jump in both visible panes and active heading on scrolling either side.
- Literal case-insensitive search in the source, previous/next/count and source decorations; visible preview text highlighted where present, jump by source line. No content mutations.
- Bounded per-device font-size preference shared by editor and preview.
- Unit tests and stacked Chromium CI. No DB or AI changes; no deployment.

Review: parse outline only while visible, support Ctrl+F when the document body has focus, and keep keyboard focus on the dragged divider. Combined test covers long-note outline and visible scroll ports in addition to resize, font size and search.
