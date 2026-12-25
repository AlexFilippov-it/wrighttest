FROM mcr.microsoft.com/playwright:v1.61.0-jammy@sha256:264136758e43332108f6420f82c47f639f619ca65301065ceade677763f477ec

ARG VERSION=dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="WrightTest Backend" \
      org.opencontainers.image.description="Backend API, scheduler, BullMQ worker, and Playwright runner for WrightTest." \
      org.opencontainers.image.url="https://wrighttest.com" \
      org.opencontainers.image.source="https://github.com/AlexFilippov-it/wrighttest" \
      org.opencontainers.image.documentation="https://github.com/AlexFilippov-it/wrighttest#readme" \
      org.opencontainers.image.licenses="WrightTest Source-Available License v1.0" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}"

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY shared/ ./shared/

RUN npm ci --workspace=backend --ignore-scripts

# Copy only source and migration inputs, not local profiles, traces, screenshots,
# tests, host-only runtime files, or credentials.
COPY backend/src/ ./backend/src/
COPY backend/prisma/ ./backend/prisma/
COPY backend/prisma.config.ts backend/tsconfig.json ./backend/

# The pinned Playwright base already contains the matching browsers.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN cd backend && DATABASE_URL=postgresql://postgres:postgres@localhost:5432/playwright_testing npx prisma generate
RUN cd backend && npx tsc -p tsconfig.json
RUN node -e "const fs=require('node:fs');const pw=require('playwright'); for(const name of ['chromium','webkit']) { if(!fs.existsSync(pw[name].executablePath())) throw Error('Missing matching '+name+' browser'); }"

RUN mkdir -p /app/backend/screenshots /app/backend/traces && install -d -o 1000 -g 1000 -m 0700 /run/wt-gateway-control /run/wt-browser-control

EXPOSE 3000

# TypeScript output lives under dist/src because the backend tsconfig compiles from src/.
CMD sh -c "cd backend && npx prisma migrate deploy && npx prisma db seed && node dist/src/index.js"
