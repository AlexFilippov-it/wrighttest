# WrightTest Docker Images

WrightTest is a self-hosted Browser/API/SQL test automation platform powered by Playwright. This repository draft is not a registry update: the local v0.6.0 Production Workflows and in-development v0.7.0 Intelligent API Testing candidates have not been published.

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

The ordinary published v0.5.0 application images target `linux/amd64`; the optional isolated runtime images are amd64/arm64. Apple Silicon hosts require emulation for the ordinary components. Pin the verified published 0.5.0 tags and matching installation/seccomp files. The 0.6.0 and 0.7.0 candidates must be source-built until separate publish approval; see [installation](installation.md).

## Run From Docker Hub

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest

cp .env.example .env
# Set unique JWT_SECRET, ADMIN_PASSWORD, POSTGRES_PASSWORD and DATABASE_CREDENTIALS_ENCRYPTION_KEY.
# Set WRIGHTTEST_IMAGE_TAG to a verified published version (for example 0.5.0).

docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d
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

For server deployments behind a reverse proxy, set `FRONTEND_URL`, `VITE_BACKEND_URL`, and `VITE_NOVNC_URL` to the public URLs users should reach from the browser.

## Source And License

The source code is available on GitHub:

https://github.com/AlexFilippov-it/wrighttest

WrightTest is source-available under the WrightTest Source-Available License v1.0. See the repository license before offering WrightTest as a hosted service or commercial product.
