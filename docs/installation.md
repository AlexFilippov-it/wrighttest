# Installation Guide

**v1.0.1 release line:** build the verified matching source checkout, or use the released image set only when actual Docker Publish success and all five matching image tags/digests are confirmed. Native Mac ARM64 and Linux AMD64 source installs passed consolidated acceptance on the December runtime baseline. The historical `v1.0.0` Git tag is not this release. Before v1.0.1 image verification, the separately verified public v0.5.0 installation remains available with its matching checkout/files. See [Quick Start](quick-start.md) and [Release Notes](release/v1.0.1/release-notes.md).

## Requirements

- Node.js 20 for local development and CI.
- Docker Engine with Docker Compose V2 for the full container stack.
- PostgreSQL 16 and Redis 7 for local development outside Docker.
- 8 GB RAM recommended for browser workers; Docker builds may require several GB of temporary disk space.

## Docker Compose

1. Select the verified intended source checkout and copy `.env.example` to a new `.env` only for a fresh installation. Never overwrite the working installation's secrets.
2. Generate unique secrets. Use `openssl rand -hex 32` for `JWT_SECRET`, `DATABASE_CREDENTIALS_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`, and (if using webhooks) `WEBHOOK_SECRET`. `DATABASE_CREDENTIALS_ENCRYPTION_KEY` must be exactly 32 bytes encoded as 64 hex characters; use at least 32 random bytes for the other secrets.
3. Set `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`, `JWT_SECRET`, and `DATABASE_CREDENTIALS_ENCRYPTION_KEY` in `.env`. Never commit `.env`.
4. Set the public frontend/API/noVNC URLs appropriate to the deployment. Behind a reverse proxy, configure it to route the frontend, `/api` backend paths, and `/vnc/` to noVNC; use `VITE_NOVNC_URL=/vnc`.
5. For source builds set a deliberate local image tag (for example `WRIGHTTEST_IMAGE_TAG=local-1.0.1`), not the registry's `latest` label. Start with `docker compose up --build -d --wait` and inspect `docker compose ps` and service logs.
6. Verify `http://localhost:${BACKEND_HOST_PORT}/health` and `/health/db`, then sign in with the configured `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

The source Compose file builds the backend, frontend and noVNC images from the checked-out source. It uses PostgreSQL 16 and Redis 7 upstream images. The default app ports come from `.env.example`; update the `*_HOST_PORT` values in `.env` when those host ports are already in use.

### Docker Hub images

`docker-compose.hub.yml` pulls the three ordinary WrightTest application images instead of building them (the optional isolated Browser profile adds two images). For v1.0.1, first confirm the [GitHub Release](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v1.0.1), its successful Docker Publish workflow and all five matching version tags/digests. Check out the matching `v1.0.1` source tag, configure `.env` as above, and pin `WRIGHTTEST_IMAGE_TAG=1.0.1`. Then run:

```bash
docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d --wait
```

Set `WRIGHTTEST_IMAGE_NAMESPACE` and `WRIGHTTEST_IMAGE_TAG` in `.env` to pin the images. Until v1.0.1 publication is confirmed, use the matching verified source-build path or the separate v0.5.0 public image set: check out `v0.5.0` and pin `0.5.0` for all five images, with its matching Compose/seccomp files. Historical releases require their own migration and rollback planning. Never mix image versions or select the historical v1.0.0 Git tag for the December runtime. Back up PostgreSQL and preserve encryption keys before upgrading; do not start a new release on the only copy of production data. See the [0.6.0 acceptance and restore evidence](release/v0.6.0/acceptance.md).

### Windows checkout and shell scripts

The repository includes `.gitattributes` rule `*.sh text eol=lf`. Git therefore checks container shell scripts out with LF line endings even when Windows Git is configured with `core.autocrlf=true`; this prevents `/bin/sh^M` and similar startup errors in Linux containers. This fix is included in PR #8 by contributor `hendricktlv`. If an existing clone already contains CRLF copies, make a backup and re-clone or re-check out the affected scripts after updating the repository before rebuilding.

Database, Redis and VNC/noVNC host ports bind to loopback by default. Keep them off public interfaces; expose only frontend/reverse-proxy entry points. Containers still communicate over the private Compose network. The VNC server is not independently authenticated by default. Do not expose port 5900 or 6080 publicly, or publish an unauthenticated VNC/noVNC reverse-proxy route; TLS alone does not provide access control. Use a trusted access layer or tunnel for recording.

The backend runs Prisma migrations and seed initialization as part of startup. Do not point a first-time install at an existing database without a verified backup and migration plan.

<a id="optional-isolated-browser-profile-v050-candidate"></a>
## Optional isolated Browser profile

**Compatibility evidence:** the five matching images were source-built and the isolated runtime was exercised on native Mac ARM64 and Linux AMD64 test hosts in the consolidated v1.0.0 acceptance. Earlier mixed-platform acceptance is historical. These results cover the tested revisions and hosts, not all host configurations. Never disable Chromium sandboxing, use privileged containers or add an unrestricted ordinary fallback to get a green result. Check the [final release gates](release/v1.0.1/release-notes.md).

1. Install the ordinary stack using the matching candidate checkout. Preserve existing `.env` values and backup state. Use the supplied `backend/isolated-browser/compose-seccomp.json`; the Compose file references that exact relative path. Docker must support the supplied Linux seccomp/namespace sandbox requirements. No host-side browser build script, Node installation, Docker socket mount, privileged container or additional Linux capabilities is required by this profile.
2. Generate a separate secret with `openssl rand -hex 32`, then set the following values in `.env` (replace the placeholder with the generated 64 hexadecimal characters):

```dotenv
WRIGHTTEST_ISOLATED_BROWSER_ENABLED=1
WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET=<unique 64-character hexadecimal secret>
```

3. From the repository directory, build and start the opt-in profile:

```bash
docker compose --profile isolated-browser up -d --build --wait
docker compose --profile isolated-browser ps
```

4. Verify backend health and confirm the isolated runtime is ready without disabling security. Sign in, configure an AI provider and approve an explicit Browser Isolation scope in the target project's Security settings as Owner. Use only a permitted primary origin plus necessary read-only dependencies, policy lifetime, request budget and explicit operation approval. See [AI Workspace](ai-workspace.md#3-browser-exploration-and-execution). A running service by itself is not proof of effective Chromium sandboxing; unavailable runtime or invalid approval must fail closed.

Docker Hub installs must use **the matching Compose file and seccomp file**, one exact verified `WRIGHTTEST_IMAGE_TAG`, and all five matching tags. For v1.0.1 use `WRIGHTTEST_IMAGE_TAG=1.0.1` only after successful image publication and digest confirmation. Check actual manifests for platform availability. The historical published v0.5.0 isolated runtime images were built for amd64/arm64; its three base application images were amd64. Do not select unverified or mixed tags. Use the same `.env` settings, then:

```bash
docker compose -f docker-compose.hub.yml --profile isolated-browser pull
docker compose -f docker-compose.hub.yml --profile isolated-browser up -d
docker compose -f docker-compose.hub.yml --profile isolated-browser ps
```

To disable the optional runtime, first revoke active scopes and confirm no isolated run is in progress. Stop the optional services using `docker compose --profile isolated-browser stop isolated-browser isolated-gateway` (use the same `-f docker-compose.hub.yml` if applicable). Set `WRIGHTTEST_ISOLATED_BROWSER_ENABLED=0` and start the ordinary stack again to apply the environment change. Keep volumes and application data. Missing isolated runtime must not grant an unisolated external execution path.

The browser container uses `network_mode: none` and private Unix sockets. The separate gateway has dedicated egress only and no database/backend network attachment. The browser does not receive the gateway management socket, provider/database credentials or host Docker socket. Encrypted TLS traffic is not intercepted; the gateway enforces exact approved CONNECT authority, pinned IPv4, SNI and bounded connections, while the application's separate per-request guard enforces actual HTTP scopes. This topology does not sandbox a compromised trusted gateway or protect against a compromised Docker daemon/kernel. Keep the approved origin policy narrow; no active scanning or arbitrary external authentication is implied.

## Private staging and CI commissioning

The optional isolated Browser profile is separate from target approval. Explicitly pin permitted private addresses at operator level and approve each target and expiry as Owner. See [private environments](private-environments.md). CI clients need only the API base and a scoped token, not database or saved-auth credentials. See [CI/CLI](ci-execution.md) and [recurring execution](recurring-execution.md).

## Local development

Run PostgreSQL 16 and Redis 7 locally, configure root `.env` with `DATABASE_URL`, `REDIS_HOST`, and `REDIS_PORT`, then run `npm ci`, `npm run prisma:generate -w backend`, `npm run dev`. The backend and Vite frontend default to ports 3000 and 5173. Local development does not run the production secret validator.

## Updates and backup

Back up PostgreSQL and the Compose volumes for screenshots/visual baselines/sidecars, traces and authentication state. Preserve the instance configuration, database and authentication encryption keys, existing credentials and exact installed source/image revision separately in access-controlled backup. Stop or quiesce application/worker activity when necessary to obtain consistent coordinated backups. Rehearse restore/upgrade on an isolated separate database and namespace before touching the only working copy. Verify migrations, project/Check/history/settings counts and representative safe runtime behavior. Restore the corresponding pre-upgrade database and storage snapshot for rollback; do not simply point an old application at a newer migrated DB. No automatic rollback of migrations is promised.

For source-based upgrades, update the Git checkout and run `docker compose up --build -d --wait`. For Docker Hub upgrades, set the intended already-published `WRIGHTTEST_IMAGE_TAG`, then run `docker compose -f docker-compose.hub.yml pull` and `docker compose -f docker-compose.hub.yml up -d --wait`. A merged Git version does not imply that its Docker images have been published.

For the combined GA candidate, the release test rehearsed an upgrade from genuine v0.5.0 to v1.0.0 using a restored separate PostgreSQL database: 44 → 56 migrations and preservation of old-table fingerprints. A subsequent v1.0.0 candidate rehearsal restored a separate database dump and artifact archive into fresh volumes: all 57 table fingerprints and all six artifact/sidecar hashes matched. The historical PASS remained visible, copied files were quarantined by design, and a fresh run produced verified downloadable files. This is not a substitute for your own restore rehearsal or proof that restored historical artifacts are reauthorized by the application. Never regenerate sidecars to bypass that policy. See [API migration limitations](api-migration-limitations.md), [supported features](supported-capabilities.md) and [release notes](release/v1.0.1/release-notes.md).

## MCP

The local MCP server uses stdio and an API token. Follow [MCP Server](mcp-server.md); keep the token in the client secret store/environment, never in Git.

## Troubleshooting

- Missing-secret startup error: set unique production secrets; placeholders are rejected.
- Webhook returns 503: configure a unique `WEBHOOK_SECRET` and send an HMAC SHA-256 signature.
- noVNC connection failure: verify `VITE_NOVNC_URL`, proxy `/vnc/` and websocket forwarding.
- Browser worker failure: verify backend, Redis, noVNC health and available shared memory.
- Disk pressure: inspect `docker system df -v` and host disk usage first. Do not run prune commands against a shared Docker host without reviewing ownership.

Preserve approved baseline/artifact storage and database together; review [runner capabilities](supported-capabilities.md). No host Playwright or separate image/axe service is required. Existing private/runtime protections stay enabled. Configure [monitoring](synthetic-monitoring.md) and [integration egress](quality-integrations.md) independently of Browser approvals. Do not copy real connector/provider credentials to disposable fixtures.
