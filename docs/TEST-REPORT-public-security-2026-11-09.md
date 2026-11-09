# Public security audit — 2026-11-09

## Scope

- HomeNotes AI application at commit `44a1bb5` plus public hardening changes.
- Production container on `docker220` (`192.168.99.220:3020`).
- Traefik and CrowdSec/AppSec on `proxy210` (`192.168.99.210`).
- Target hostname: `notes.storevani.com`.

## Verified controls

- User `hunter` has TOTP enabled and global `require_2fa` is enabled.
- Production SQLite `PRAGMA quick_check` returns `ok`.
- Docker publishes only on `192.168.99.220:3020`, not all interfaces.
- Container runs as non-root user and has healthcheck/log rotation.
- Authentication uses Argon2id, HttpOnly/SameSite cookies, CSRF tokens,
  short-lived single-use 2FA challenges and failed-login rate limiting.
- SQL calls use bound parameters; Markdown output is sanitized with DOMPurify.
- Uploads use size limits, extension/magic-byte checks and ownership checks.
- Traefik trusts Cloudflare ranges; CrowdSec LAPI and three AppSec listeners are
  active and processing Traefik access logs.
- Production dependency audit reports zero known vulnerabilities.
- Repository secret scan found no tracked private keys or common API key forms.

## Hardening added

- Content Security Policy restricting scripts, connections, frames, objects,
  forms, workers, images, fonts and other resources.
- `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`.
- `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`,
  `X-Content-Type-Options` and `X-Robots-Tag`.
- `Cache-Control: no-store` on every `/api/` response.
- Exact reverse-proxy IP support for `TRUST_PROXY`.
- Secure attribute retained when deleting production session cookies.
- Missing dotfile/file-like probes return `404` instead of a misleading SPA
  shell response.

## Test evidence

- `npm audit --omit=dev --audit-level=low`: 0 vulnerabilities.
- `npm run typecheck`: pass.
- `npm run build`: pass.
- `npm run test:features`: pass, 79 checks.
- `npm run test:hardening`: pass, including security-header assertions.
- `npm run test:pwa-offline`: pass.

## Residual risk

No review can guarantee absence of every vulnerability. Remaining known limits:

- Login/2FA and AI rate-limit counters are in memory and reset after restart.
- TOTP secrets are protected by host/filesystem access, but are not encrypted
  inside the live SQLite database.
- Manual JSON/ZIP exports are not encrypted; encrypted `.hnbak` files should be
  used for off-host backups.
- This review is source/configuration testing, not an independent external
  penetration test.
