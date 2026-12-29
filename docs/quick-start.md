# Quick Start

This walkthrough takes a new QA team from a clean installation to a saved Check, a native Run and an optional approved schedule/CI quality gate. For v1.0.1, use the verified matching source SHA (or the matching release tag once verified), not the historical `v1.0.0` Git tag. Use prebuilt images only after actual matching Docker publication is confirmed. The separately verified v0.5.0 registry release remains available with its matching files. See [Installation](installation.md).

## 1. Start WrightTest

Install Docker Engine/Desktop with Compose V2. Make sure enough memory and disk are available (8 GB RAM recommended). In the verified candidate source directory:

```bash
cp .env.example .env
# Edit .env. Set unique ADMIN_PASSWORD, JWT_SECRET and POSTGRES_PASSWORD.
# Generate DATABASE_CREDENTIALS_ENCRYPTION_KEY with: openssl rand -hex 32
# Set WRIGHTTEST_IMAGE_TAG=local-1.0.1 for source builds; do not overwrite latest.
# For AI Browser exploration, set WRIGHTTEST_ISOLATED_BROWSER_ENABLED=1
# and a separate WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET (64 hex).
docker compose --profile isolated-browser up --build -d --wait
docker compose --profile isolated-browser ps
```

If you only want manual ordinary Checks, leave the profile disabled and run `docker compose up --build -d --wait`. Host-installed Node/Playwright are not required for the container stack. For local CLI/MCP development use a supported Node version. Do not copy another installation's credentials or commit `.env`.

Open [the frontend](http://localhost:5173), verify [API health](http://localhost:3000/health) and [database health](http://localhost:3000/health/db), then sign in with the initial admin email/password you configured. If ports conflict, update the matching host-port and public URL settings. Keep database, Redis, VNC/noVNC loopback-only; for remote access use TLS and authenticated reverse proxy. See [Security](security.md).

## 2. Connect an optional model

From **System → AI Providers**, add the actual configured OpenAI-compatible provider, base URL and model identifier. Enter the key in the dedicated write-only field, never in the prompt. Test the saved connection and choose a default model.

A green provider test proves that generic request, not the success of all later plans. Check provider/model and context consent in the Workspace before sending any project details. If configured provider access fails, review the error; the application must not switch to a different provider silently. [AI provider guide](ai-providers.md).

## 3. Create a project and first Check

Open **AI Workspace**. As an authorized administrator/Owner, create or select a project. Use a URL and concrete read-only scenario on a site you own or are expressly authorized to test. For example, on your staging demo:

> Create a Browser Check named Product search. Open our authorized staging home page, find the Search products field, enter "lamp", press Enter, and verify that the expected Sample lamp product is visible.

Use an actual permitted staging URL and visible expected labels; do not guess an endpoint or use unauthorized public services. If you have not configured an Environment, you can prepare a draft. To inspect the real site, choose/create its Environment and approve its exact origin, expiry and limits. Optional private environments need operator pins and a separate Owner grant. A model does not set or broaden these approvals.

For Smart Element Discovery, enable the stock isolated-browser Compose profile and confirm the exact exploration scope in the Workspace. Review actual candidate/unique locators when available; an unverified draft is not proof of a real locator. Keep the explicit business expectations. Save the Check after reviewing the steps.

![Historical synthetic Smart Element Discovery evidence](release/v0.5.0/screenshots/ai-discovery.png)

## 4. Run and inspect the result

Choose **Run Check** in the Workspace for eligible approved actions, or run the saved Check from the Check page where its capabilities require a direct human action. Confirm the exact target and operation if requested. The Run view shows real step statuses, durations, assertions and permitted evidence.

A missing baseline, unverified locator, revoked scope, unsupported runtime or incomplete scan must not be interpreted as PASS. Diagnose the actual failure; never weaken the assertion to make it green. Use a new run for a deliberate rerun. Once a Check is saved, repeat execution needs no model.

![Historical synthetic AI-authored native mixed Suite passing four Checks](release/v0.7.0/screenshots/ai-native-mixed-suite-run.png)

## 5. Add a read-only schedule or monitor

Group independently configured Checks in a Suite where needed, selecting the typed handoff. In **Schedules** prepare a read-only schedule or **Synthetic monitor**; choose the existing target, Environment, cadence/timezone and thresholds/destinations. Review exact configuration. Separately approve activation as Owner.

For monitoring, choose intentionally approved alert destinations. A preview or AI issue draft does not contact a third party. An unknown delivery is not known failure or success; do not resend blindly. Monitor results indicate measured synthetic observations, not an SLA. No recurring write, file action or unauthorized mutation. [Monitoring](synthetic-monitoring.md) and [recurring execution](recurring-execution.md).

## 6. Run from CI/CD

In **Project → CI/CD**, select the authorized saved Check or Suite and Environment. As Owner create a narrow revision-bound read-only execution token, keep it in your CI's protected secret store and never expose it in logs. Use the version-matched CLI from the [GitHub Release asset](ci-execution.md) after publication: download `wrighttest-cli-1.0.1.tgz` and `wrighttest-cli-1.0.1.tgz.sha256`, verify the checksum, and install the tarball. Otherwise build the trusted matching source locally as below. No npm-registry publication is claimed.

```bash
npm ci
npm run build -w cli
npm pack -w cli --pack-destination .
npm install --global ./wrighttest-cli-1.0.1.tgz
wrighttest --version
```

Configure `WRIGHTTEST_URL` and protected `WRIGHTTEST_TOKEN`, then use the exact deployed revision and an intentional, stable idempotency key:

```bash
wrighttest run suite --project PROJECT_ID --environment ENVIRONMENT_ID --suite SUITE_ID \
  --wait --timeout 900 --commit DEPLOYED_SHA --ref main \
  --idempotency-key quality-gate-123 --report-dir ./wrighttest-results
```

Exit 0 is complete success, 1 is confirmed assertion failure, 2 is infrastructure/policy/incomplete/report error, 3 is local usage/config error. The job must not become green on incomplete execution. Keep JUnit/Allure results private; preserve reports on both successful and failing runs. [CI/CD guide and templates](ci-execution.md).

Next: [complete Product Tour](product-tour.md), [capabilities and limitations](supported-capabilities.md), [deployment security](security.md).
