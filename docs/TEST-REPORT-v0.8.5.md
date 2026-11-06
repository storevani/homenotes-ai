# Test Report — HomeNotes AI v0.8.5

Date: 2026-11-06

## Scope

- Responsive layout and visible interaction audit on a disposable Docker instance.
- No production data was used during browser testing.
- Viewports: 1440x900, 1024x768, 768x1024, 390x844 and 320x700.

## Issues reproduced

- Mobile drawer version badge overlapped the application name at 320px.
- Long notebook and page labels kept an internal width near 500px inside the 280px drawer.
- Mobile editor actions left too little width for the note title.
- At 1024px, the sidebar, note list and split editor were visible together, leaving editor panes about 220px wide.

## Fixes verified

- Sidebar header and tree labels now shrink and truncate within the drawer.
- Secondary mobile editor actions remain available from the action menu.
- Selected notes hide the note list below the `xl` breakpoint and retain a visible back button.
- Command Palette, drawer and action menu render with opaque surfaces after their entrance animation.
- Markdown toolbar keeps intentional internal horizontal scrolling without document-level overflow.

## Results

| Check | Result |
| --- | --- |
| Docker TypeScript and Vite build | PASS |
| Desktop 1440x900 | PASS |
| Laptop 1024x768 | PASS |
| Tablet 768x1024 | PASS |
| Mobile 390x844 | PASS |
| Mobile 320x700 | PASS |
| Mobile action menu accessibility | PASS |
| Document-level horizontal overflow | PASS — none detected |
| `git diff --check` | PASS |

The only repeated browser console response was the expected initial `401` from the unauthenticated session check before login.
