# WrightTest Docker Images

WrightTest is a self-hosted Browser/API/SQL test automation platform powered by Playwright. This documents the v1.0.0 GA candidate, not a registry update. The pinned earlier public 0.5.0 release remains available; later candidates and the December v1.0.0 candidate do not have a verified corresponding registry image set. The historical `v1.0.0` Git tag is not the December source revision.

- Website: https://wrighttest.com
- GitHub repository: https://github.com/AlexFilippov-it/wrighttest
- Documentation: https://github.com/AlexFilippov-it/wrighttest#readme

WrightTest is published as a multi-container stack:

- `sacha1bu/wrighttest-backend` - API, scheduler, BullMQ worker, and Playwright runner.
- `sacha1bu/wrighttest-frontend` - React web UI served by nginx.
- `sacha1bu/wrighttest-novnc` - noVNC desktop bridge for headed browser recording.
- `sacha1bu/wrighttest-isolated-browser` and `sacha1bu/wrighttest-isolated-gateway` - optional OFF-by-default isolated Browser profile.
- `postgres:16-alpine` - official PostgreSQL image.
- `redis:7-alpine` - official Redis image.

The ordinary published v0.5.0 application images target `linux/amd64`; the optional isolated runtime images are amd64/arm64. Apple Silicon hosts require emulation for the ordinary components. Pin the verified published 0.5.0 tags and matching installation/seccomp files. The later local candidates and v1.0.0 must be source-built from their matching checkout until separate publish approval; see [installation](installation.md).

## Run From Docker Hub

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest
git checkout v0.5.0  # matching previously published tag, not unpublished candidate

cp .env.example .env
# Set unique JWT_SECRET, ADMIN_PASSWORD, POSTGRES_PASSWORD and DATABASE_CREDENTIALS_ENCRYPTION_KEY.
# Set WRIGHTTEST_IMAGE_TAG=0.5.0 in .env to match this published checkout.

docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d --wait
```

Open:

- App: http://localhost:5173
- API health: http://localhost:3000/health
- noVNC: http://localhost:6080

## Configuration

Set these values in `.env` before starting:

```env
JWT_SECRET=<unique-long-random-secret>
ADMIN_EMAIL=admin@wrighttest.app
ADMIN_PASSWORD=<unique-strong-password>
POSTGRES_PASSWORD=<unique-long-random-secret>
DATABASE_CREDENTIALS_ENCRYPTION_KEY=<unique-64-hexadecimal-character-key>
WRIGHTTEST_IMAGE_TAG=0.5.0
VITE_BACKEND_URL=http://localhost:3000
VITE_NOVNC_URL=http://localhost:6080
```

NoVNC/VNC is not independently authenticated by default; keep it private and use an authenticated access layer. PostgreSQL and Redis must not be exposed publicly. For server deployments behind a TLS reverse proxy, set `FRONTEND_URL`, `VITE_BACKEND_URL`, and `VITE_NOVNC_URL` to the public URLs users should reach from the browser.

## Source And License

The source code is available on GitHub:

https://github.com/AlexFilippov-it/wrighttest

WrightTest is source-available under the WrightTest Source-Available License v1.0. See the repository license before offering WrightTest as a hosted service or commercial product.

For the v1.0.0 candidate, build the exact verified source checkout with the matched Compose configuration and review [Quick Start](quick-start.md), [installation and upgrade](installation.md), [supported capabilities](supported-capabilities.md) and [security](security.md). Native Mac ARM64 and Linux AMD64 source-build acceptance and six hosted CI sandbox cases passed. Real external provider verification remains pending; no new registry tag is claimed. See [release notes](release/v1.0.0/release-notes.md).
