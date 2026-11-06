# Triển khai HomeNotes AI

Production Docker target: `docker220` (`192.168.99.220`). Public HTTPS traffic must pass through Traefik/CrowdSec on `proxy210` (`192.168.99.210`). This document describes deployment; this hardening change does not SSH or modify production.

## Files and data

- Project directory: `/root/homenotes-ai/`
- Compose file: `/root/homenotes-ai/docker-compose.yml`
- Secrets: `/root/homenotes-ai/.env`, never commit
- Container data: `/app/data`
- Existing deployment uses named volume `homenotes-data`; do not replace or delete it without a verified backup and migration plan.

## Network binding

Compose defaults to `BIND_ADDRESS=127.0.0.1`, suitable only for access on the Docker host or an SSH tunnel. Traefik on `proxy210` cannot connect to loopback on `docker220`.

For remote Traefik routing, set:

```env
BIND_ADDRESS=192.168.99.220
HOST_PORT=3020
PORT=3000
TRUST_PROXY=1
COOKIE_SECURE=1
HOMENOTES_PUBLIC_URL=https://notes.example.com
```

Firewall port `3000` so only `192.168.99.210` and explicitly approved LAN clients can reach it. Do not expose the port directly to the Internet.

## Pre-deploy checks

1. Back up `homenotes-data` and verify one encrypted `.hnbak` restore path.
2. Run `docker compose config`.
3. Check port conflicts, free disk, current containers and volume ownership.
4. Run `npm run typecheck`, `npm run build`, `npm run test:smoke`, and `npm run test:hardening` against a disposable instance.
5. Inspect image audit results; do not use `npm audit fix --force` without regression tests.

## Deploy

```bash
cd /root/homenotes-ai
docker compose build --pull
docker compose up -d
docker compose ps
docker compose logs --tail=100 homenotes
```

The service uses `init: true`, a 20-second graceful-stop window, health checking, and Docker JSON log rotation.

## Reverse proxy

Configure router, TLS, service and CrowdSec middleware on `proxy210`. Point the Traefik service to `http://192.168.99.220:3000`. Preserve existing dynamic configuration and validate before reload.

## Verification

- `/api/health` returns HTTP 200 and confirms SQLite is readable.
- Login cookie contains `HttpOnly`, `SameSite=Lax`, and `Secure` under HTTPS.
- Create/edit/search/export a disposable note.
- Confirm stale note revision returns HTTP 409 instead of overwriting content.
- Confirm backup creation, download and verification.
- Inspect application, Traefik and CrowdSec logs.
