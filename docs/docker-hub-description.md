# WrightTest Docker Images

WrightTest is a self-hosted Browser/API/SQL test automation platform powered by Playwright. This documents the v1.0.1 release line, not standalone proof of registry publication. Install the matching version only after the actual GitHub Release, successful Docker Publish workflow and all five matching official image tags/digests are confirmed. The older `v1.0.0` Git tag is not the December source revision.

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

Check the actual published v1.0.1 image manifests for platform availability. The historical published v0.5.0 application images target `linux/amd64`; its isolated runtime images are amd64/arm64, so Apple Silicon hosts require emulation for its ordinary components. Until v1.0.1 publication is confirmed, source-build the matching verified revision or use the separately verified 0.5.0 installation with its matching checkout/configuration. See [installation](installation.md).

## Run From Docker Hub

After verified v1.0.1 publication, use the matching Git source tag and pin that one image version across all five images. If image publication has not completed, use source builds or the matching historical `v0.5.0` checkout and `0.5.0` tags instead.

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest
git checkout v1.0.1  # only after the matching release and image tags are verified

cp .env.example .env
# Set unique JWT_SECRET, ADMIN_PASSWORD, POSTGRES_PASSWORD and DATABASE_CREDENTIALS_ENCRYPTION_KEY.
# Set WRIGHTTEST_IMAGE_TAG=1.0.1 in .env to match this published checkout.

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
WRIGHTTEST_IMAGE_TAG=1.0.1
VITE_BACKEND_URL=http://localhost:3000
VITE_NOVNC_URL=http://localhost:6080
```

NoVNC/VNC is not independently authenticated by default; keep it private and use an authenticated access layer. PostgreSQL and Redis must not be exposed publicly. For server deployments behind a TLS reverse proxy, set `FRONTEND_URL`, `VITE_BACKEND_URL`, and `VITE_NOVNC_URL` to the public URLs users should reach from the browser.

## Source And License

The source code is available on GitHub:

https://github.com/AlexFilippov-it/wrighttest

WrightTest is source-available under the WrightTest Source-Available License v1.0. See the repository license before offering WrightTest as a hosted service or commercial product.

For v1.0.1 source builds, select the exact verified source checkout with matching Compose configuration and review [Quick Start](quick-start.md), [installation and upgrade](installation.md), [supported capabilities](supported-capabilities.md) and [security](security.md). Native Mac ARM64 and Linux AMD64 source-build acceptance and six hosted CI sandbox cases passed for the measured December runtime; real external integrations remain experimental / NOT VERIFIED. Core publication requires exact-SHA CI/Release Validation and verification of actual matching image publication. See [release notes](release/v1.0.1/release-notes.md).
