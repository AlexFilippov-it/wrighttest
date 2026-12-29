# Installation Guide

## Requirements

- Node.js 20 for local development and CI.
- Docker Engine with Docker Compose V2 for the full container stack.
- PostgreSQL 16 and Redis 7 for local development outside Docker.
- 8 GB RAM recommended for browser workers; Docker builds may require several GB of temporary disk space.

## Docker Compose

1. Clone the repository and copy `.env.example` to `.env`.
2. Generate unique secrets. Use `openssl rand -hex 32` for `JWT_SECRET`, `DATABASE_CREDENTIALS_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`, and (if using webhooks) `WEBHOOK_SECRET`. `DATABASE_CREDENTIALS_ENCRYPTION_KEY` must be exactly 32 bytes encoded as 64 hex characters; use at least 32 random bytes for the other secrets.
3. Set `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`, `JWT_SECRET`, and `DATABASE_CREDENTIALS_ENCRYPTION_KEY` in `.env`. Never commit `.env`.
4. Set the public frontend/API/noVNC URLs appropriate to the deployment. Behind a reverse proxy, configure it to route the frontend, `/api` backend paths, and `/vnc/` to noVNC; use `VITE_NOVNC_URL=/vnc`.
5. Start with `docker compose up --build -d --wait` and inspect `docker compose ps` and service logs.
6. Verify `http://localhost:${BACKEND_HOST_PORT}/health` and `/health/db`, then sign in with the configured `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

The source Compose file builds the backend, frontend and noVNC images from the checked-out source. It uses PostgreSQL 16 and Redis 7 upstream images. The default app ports come from `.env.example`; update the `*_HOST_PORT` values in `.env` when those host ports are already in use.

### Docker Hub images

`docker-compose.hub.yml` pulls the three ordinary WrightTest application images instead of building them (the optional isolated Browser profile adds two images). Use the same `.env` setup, then run:

```bash
docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d --wait
```

Set `WRIGHTTEST_IMAGE_NAMESPACE` and `WRIGHTTEST_IMAGE_TAG` in `.env` to pin the images. v0.5.0 is the latest verified published release in this document; use the matching `0.5.0` tag for all five images and version-matched Compose/seccomp files. The v0.4.0 and v0.3.0 images remain historical rollback targets. v0.6.0, v0.7.0, v0.8.0 and v0.9.0 are unpublished local candidates and must currently be built from source. Back up PostgreSQL and preserve encryption keys before upgrading; do not start a new release on the only copy of production data. See the [0.6.0 acceptance and restore evidence](release/v0.6.0/acceptance.md).

### Windows checkout and shell scripts

The repository includes `.gitattributes` rule `*.sh text eol=lf`. Git therefore checks container shell scripts out with LF line endings even when Windows Git is configured with `core.autocrlf=true`; this prevents `/bin/sh^M` and similar startup errors in Linux containers. This fix is included in PR #8 by contributor `hendricktlv`. If an existing clone already contains CRLF copies, make a backup and re-clone or re-check out the affected scripts after updating the repository before rebuilding.

Database, Redis and VNC/noVNC host ports bind to loopback by default. Keep them off public interfaces; expose only frontend/reverse-proxy entry points. Containers still communicate over the private Compose network. The VNC server is not independently authenticated by default. Do not expose port 5900 or 6080 publicly, or publish an unauthenticated VNC/noVNC reverse-proxy route; TLS alone does not provide access control. Use a trusted access layer or tunnel for recording.

The backend runs Prisma migrations and seed initialization as part of startup. Do not point a first-time install at an existing database without a verified backup and migration plan.

<a id="optional-isolated-browser-profile-v050-candidate"></a>
## Optional isolated Browser profile

**Release requirement:** the exact release revision must pass native Compose/hosted CI and the consolidated hosted client CI gate before publication. v0.6.0 was locally accepted on the native ARM64 isolated Browser/gateway runtime with emulated AMD64 ordinary components, and separately on a native Linux amd64 clean Compose test host: five images built, seven services healthy, private Browser → HTTP → SQL Suite 3/3 passed with CLI and real reports. The native amd64 test did not substitute for hosted GitHub/GitLab pipelines. Full native ARM64 support is not claimed for the ordinary published application images. The earlier v0.5.0 emulated AMD64 Chromium probe refused readiness when effective seccomp could not be established; do not disable sandboxing or relax security settings.

1. Install the ordinary stack using the matching candidate checkout. Preserve existing `.env` values and backup state. Use the supplied `backend/isolated-browser/compose-seccomp.json`; the Compose file references that exact relative path. Docker must support the supplied Linux seccomp/namespace sandbox requirements. No host-side browser build script, Node installation, Docker socket mount, privileged container or additional Linux capabilities is required by this profile.
2. Generate a separate secret with `openssl rand -hex 32`, then set the following values in `.env` (replace the placeholder with the generated 64 hexadecimal characters):

```dotenv
WRIGHTTEST_ISOLATED_BROWSER_ENABLED=1
WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET=<unique 64-character hexadecimal secret>
```

3. From the repository directory, build and start the opt-in profile:

```bash
docker compose --profile isolated-browser up -d --build
docker compose --profile isolated-browser ps
```

4. Verify backend health and confirm the isolated runtime is ready without disabling security. Sign in, configure an AI provider and approve an explicit Browser Isolation scope in the target project's Security settings as Owner. Use only a permitted primary origin plus necessary read-only dependencies, policy lifetime, request budget and explicit operation approval. See [AI Workspace](ai-workspace.md#3-browser-exploration-and-execution). A running service by itself is not proof of effective Chromium sandboxing; unavailable runtime or invalid approval must fail closed.

For the verified published v0.5.0 release, Docker Hub installs must use **its matching Compose file and seccomp file**, `WRIGHTTEST_IMAGE_TAG=0.5.0`, and all five matching tags. The two runtime images `sacha1bu/wrighttest-isolated-browser` and `sacha1bu/wrighttest-isolated-gateway` were published for amd64/arm64; the three base application images are amd64. Do not select the unpublished 0.6.0, 0.7.0, 0.8.0 or 0.9.0 tags. Each candidate remains subject to its own release gates. Use the same `.env` settings, then:

```bash
docker compose -f docker-compose.hub.yml --profile isolated-browser pull
docker compose -f docker-compose.hub.yml --profile isolated-browser up -d
docker compose -f docker-compose.hub.yml --profile isolated-browser ps
```

To disable the optional runtime, first revoke active scopes and confirm no isolated run is in progress. Stop the optional services using `docker compose --profile isolated-browser stop isolated-browser isolated-gateway` (use the same `-f docker-compose.hub.yml` if applicable). Set `WRIGHTTEST_ISOLATED_BROWSER_ENABLED=0` and start the ordinary stack again to apply the environment change. Keep volumes and application data. Missing isolated runtime must not grant an unisolated external execution path.

The browser container uses `network_mode: none` and private Unix sockets. The separate gateway has dedicated egress only and no database/backend network attachment. The browser does not receive the gateway management socket, provider/database credentials or host Docker socket. Encrypted TLS traffic is not intercepted; the gateway enforces exact approved CONNECT authority, pinned IPv4, SNI and bounded connections, while the application's separate per-request guard enforces actual HTTP scopes. This topology does not sandbox a compromised trusted gateway or protect against a compromised Docker daemon/kernel. Keep the approved origin policy narrow; no active scanning or arbitrary external authentication is implied.

## Private staging and CI commissioning

The optional isolated Browser profile is separate from target approval. For v0.6.0, explicitly pin permitted private addresses at operator level and approve each target and expiry as Owner. See [private environments](private-environments.md). CI clients need only the API base and a scoped token, not database or saved-auth credentials. See [CI/CLI](ci-execution.md) and [recurring execution](recurring-execution.md).

## Local development

Run PostgreSQL 16 and Redis 7 locally, configure root `.env` with `DATABASE_URL`, `REDIS_HOST`, and `REDIS_PORT`, then run `npm ci`, `npm run prisma:generate -w backend`, `npm run dev`. The backend and Vite frontend default to ports 3000 and 5173. Local development does not run the production secret validator.

## Updates and backup

Back up PostgreSQL and the Compose volumes for screenshots, traces and authentication state before upgrades. Pull the intended source/image version, review its release notes, apply migrations, then start services and verify health before routing user traffic. Restore into an isolated environment first when validating backups. No automatic rollback of schema migrations is promised.

For source-based upgrades, update the Git checkout and run `docker compose up --build -d --wait`. For Docker Hub upgrades, set the intended already-published `WRIGHTTEST_IMAGE_TAG`, then run `docker compose -f docker-compose.hub.yml pull` and `docker compose -f docker-compose.hub.yml up -d --wait`. A merged Git version does not imply that its Docker images have been published.

For the v0.7.0 Intelligent API Testing candidate, see [API migration limitations](api-migration-limitations.md) for bounded imports and the separate restored-database acceptance requirement. Existing checks and data must not be silently overwritten; publication is not inferred from a local source change.

## MCP

The local MCP server uses stdio and an API token. Follow [MCP Server](mcp-server.md); keep the token in the client secret store/environment, never in Git.

## Troubleshooting

- Missing-secret startup error: set unique production secrets; placeholders are rejected.
- Webhook returns 503: configure a unique `WEBHOOK_SECRET` and send an HMAC SHA-256 signature.
- noVNC connection failure: verify `VITE_NOVNC_URL`, proxy `/vnc/` and websocket forwarding.
- Browser worker failure: verify backend, Redis, noVNC health and available shared memory.
- Disk pressure: inspect `docker system df -v` and host disk usage first. Do not run prune commands against a shared Docker host without reviewing ownership.

For the v0.8.0 candidate preserve the approved baseline/artifact store and database together; review [runner capabilities](visual-quality.md). No host Playwright or separate image/axe service is required. Existing private/runtime protections stay enabled. Upgrade acceptance and exact release revision are recorded separately.

The v0.9.0 candidate keeps the existing native runtime, queue and scheduler. Preserve the existing PostgreSQL/approved visual storage and secrets when rehearsing an upgrade. Configure [monitoring](synthetic-monitoring.md) and [integration egress](quality-integrations.md) independently of Browser target approvals. Do not copy real connector/provider credentials to the disposable fixtures. See the [candidate matrix](continuous-quality.md).
