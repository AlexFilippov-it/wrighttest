FROM mcr.microsoft.com/playwright:v1.61.0-jammy@sha256:264136758e43332108f6420f82c47f639f619ca65301065ceade677763f477ec
WORKDIR /runtime
COPY --chown=1000:1000 playwright /runtime/node_modules/playwright
COPY --chown=1000:1000 playwright-core /runtime/node_modules/playwright-core
COPY --chown=1000:1000 *.cjs /runtime/
RUN node -e "if(require('playwright/package.json').version!=='1.61.0')process.exit(1)"
LABEL io.wrighttest.isolated-browser.runtime="1.61.0-v2"
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright HOME=/tmp LANG=C.UTF-8
USER 1000:1000
ENTRYPOINT ["node"]
