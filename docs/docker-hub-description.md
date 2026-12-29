# WrightTest Docker Images

WrightTest is a self-hosted Browser, API and SQL test automation platform powered by Playwright. Deploy with Docker Compose using matching image and source versions.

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

Check the image manifests for platform availability. If your architecture is unavailable, you can build from source. See [installation](installation.md).

## Run From Docker Hub

Use a matching published source tag and pin that version across all five images. For example, to install v1.0.1:

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest
git checkout v1.0.1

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

For source builds and upgrades, follow [Quick Start](quick-start.md), [installation and upgrade](installation.md), [supported capabilities](supported-capabilities.md) and [security](security.md).
