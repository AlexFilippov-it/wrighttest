# WrightTest

**Self-hosted Browser, API and database test automation with AI-assisted authoring and native quality gates.**

Build a saved Check in a visual editor or AI Workspace, review the exact expected behavior, and run it repeatedly with the same native executor. Combine Browser, HTTP and SQL in a Suite, investigate failures, and monitor authorized read-only journeys without calling an AI model for every run.

![License](https://img.shields.io/badge/license-source--available-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)
![Playwright](https://img.shields.io/badge/Playwright-1.61-green)
![Docker](https://img.shields.io/badge/Docker-Compose-blue)

[Quick Start](docs/quick-start.md) · [Product Tour](docs/product-tour.md) · [AI Workspace](docs/ai-workspace.md) · [CI/CD](docs/ci-execution.md) · [Supported capabilities](docs/supported-capabilities.md) · [Website](https://wrighttest.com)

**Release status:** v1.0.1 is the December General Availability release line; exact-SHA CI/Release Validation must pass before publication. Consolidated local acceptance and six hosted GitHub/GitLab sandbox cases passed on the measured runtime baseline. Slack, Telegram, webhook, SMTP, Jira and Linear remain experimental (local fixture verification only; real provider NOT VERIFIED). The historical `v1.0.0` tag is preserved. Confirm the actual [GitHub Release](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v1.0.1) and matching Docker Publish result before using released assets. [Release notes and verification gates](docs/release/v1.0.1/release-notes.md).

## Features

- **AI-assisted Browser tests:** natural-language drafting, Smart Element Discovery on an authorized live page, structured typed operations, incremental editing and evidence-based locator repair. You approve the test, not the model.
- **Browser, API and SQL:** visual recorder, reusable Shared Blocks, data-driven Checks, HTTP requests, parameterized read-only SQL, typed captures and sequential Suite handoff.
- **API import and contracts:** bounded static cURL, Postman v2.1, OpenAPI 3.0/3.1 and selected Browser network observations; native JSON Schema, status and business assertions. Import is preview/create, not execution.
- **Visual Quality:** versioned human-approved screenshot baseline, masks, scoped visual comparison, local automated accessibility audit, synthetic file input and real completed-download assertions. Eligible isolated visual automation returns only permitted result metadata. File actions remain ordinary direct-human-only.
- **CI/CD and native reports:** scoped revision-bound execution credentials, CLI quality gates, JUnit and Allure results, GitHub Actions/GitLab CI templates, authorized private environments. No model needed for native runs.
- **Continuous Quality:** deterministic compatible failure groups, potentially-flaky history, read-only synthetic monitoring, incidents and approved alerts; Jira/Linear manual create/link workflows. External connectors are experimental and fixture-verified only, not real-provider acceptance.
- **Passive Security:** exact project/environment Scope, passive endpoint inventory, findings and restricted AI/MCP assistance, not active scanning.
- **Self-hosted operation:** Docker deployment, project roles, encrypted stored credentials, optional isolated Browser profile, local stdio MCP adapter and English/Russian UI.

Learn the boundaries in the [capability matrix](docs/supported-capabilities.md) before choosing a runner or enabling an integration.

![Actual AI Workspace native functional Check PASS after real public-page Discovery](docs/release/v1.0.0/screenshots/ai-run-passed.png)

![Actual synthetic monitor recovery with observed check results](docs/release/v1.0.0/screenshots/monitor-recovered.png)

These are measured acceptance captures of the December candidate (not mockups). Monitoring observed local test coverage, not an external SLA. [See the curated presentation gallery and historical evidence](docs/product-tour.md).

## Quick Start

Requires Docker Engine/Desktop and Compose V2. For v1.0.1, build the matching verified source checkout, or use its exact published image set only after the Docker Publish workflow and all five image tags/digests are confirmed. The older `v1.0.0` Git tag is not this release.

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest
# Check out v1.0.1 once its release tag is verified, or select the verified source SHA.
# Do not check out the historical v1.0.0 tag for this release.
cp .env.example .env
# Replace ADMIN_PASSWORD, JWT_SECRET, POSTGRES_PASSWORD with unique secrets.
# Set DATABASE_CREDENTIALS_ENCRYPTION_KEY to openssl rand -hex 32 output.
# Set WRIGHTTEST_IMAGE_TAG=local-1.0.1 for source builds; do not overwrite latest.
docker compose up --build -d --wait
docker compose ps
```

Open [the app](http://localhost:5173), sign in with your configured administrator and check [backend health](http://localhost:3000/health) and [database health](http://localhost:3000/health/db). Configure an AI provider under **System → AI Providers** only if you want model-assisted authoring. For live AI Browser exploration and isolated execution enable the optional profile and approve the exact target; a disabled or unavailable runtime never falls back to unisolated external discovery.

Follow the [first Check walkthrough](docs/quick-start.md) to create a project, approve its target, save an AI-assisted test, inspect a native run and configure a read-only schedule or CI job. [Installation and upgrade](docs/installation.md) covers Docker tags, TLS, backups and private networking. Keep PostgreSQL, Redis and unauthenticated VNC/noVNC off public interfaces.

## How WrightTest compares

These are different product scopes. This comparison describes documented workflows, not a feature-by-feature parity, speed or cost claim. Code, plugins and external services can extend framework/recorder workflows.

| Workflow | WrightTest | [Playwright](https://playwright.dev/) | [Cypress](https://docs.cypress.io/) | [Selenium IDE](https://www.selenium.dev/selenium-ide/) | [Checkly](https://www.checklyhq.com/docs/) |
|---|---|---|---|---|---|
| Model-assisted authoring | Typed natural-language drafts and live Discovery with independent scope/approval | Planner, Generator, Healer and MCP ecosystem | `cy.prompt` and Cloud agent tooling | Browser recorder and commands | Playwright-based monitoring scripts, available AI assistance |
| API/contract workflows | Bounded three-format import, observed API drafts, native JSON Schema and business assertions | APIRequestContext, network events and coded assertions | `cy.request`, intercepts and tests | Recorder and extension ecosystem | API and multi-step checks |
| Browser visual/a11y/files | Versioned approved baseline, local axe, ordinary synthetic file actions; eligible protected visual verdict metadata | Screenshot comparison, axe integration, file upload/download APIs | Visual plugins/services, accessibility integrations, `cy.selectFile()` | Recorder, Chrome file input support | Browser and visual monitoring |
| Data and CI | Native HTTP/SQL/Browser Suites, bound captures; CLI/JUnit/Allure | Test framework, fixtures and reporters | CI runner, custom Node tasks, reporters | Command-line runner and code export | Monitoring as Code and CI/CD |
| Failure triage / monitoring | Comparable groups, potential flaky, approved recurring checks, incident and safe alert history | Trace viewer, reported retries and custom automation | Cloud analytics, flaky management and Test Replay | Recorded tests and external tooling | Scheduled browser checks, alerts, failure evidence |

Official documentation reviewed for this comparison: Playwright [Agents](https://playwright.dev/docs/test-agents), [API testing](https://playwright.dev/docs/api-testing), [visual comparisons](https://playwright.dev/docs/test-snapshots), [accessibility](https://playwright.dev/docs/accessibility-testing), [downloads](https://playwright.dev/docs/downloads), [retries](https://playwright.dev/docs/test-retries); Cypress [AI generation](https://docs.cypress.io/app/guides/ai-test-generation), [API testing](https://docs.cypress.io/app/guides/api-testing), [visual testing](https://docs.cypress.io/app/tooling/visual-testing), [accessibility](https://docs.cypress.io/app/guides/accessibility-testing), [file input](https://docs.cypress.io/api/commands/selectfile), [Flaky Test Management](https://docs.cypress.io/cloud/features/flaky-test-management); Selenium IDE [getting started](https://www.selenium.dev/selenium-ide/docs/en/introduction/getting-started), [commands](https://www.selenium.dev/selenium-ide/docs/en/api/commands), [command-line runner](https://www.selenium.dev/selenium-ide/docs/en/introduction/command-line-runner); Checkly [Browser Checks](https://www.checklyhq.com/docs/detect/synthetic-monitoring/browser-checks/overview/), [synthetic monitoring](https://www.checklyhq.com/docs/detect/synthetic-monitoring/overview/). No claim that these products lack capabilities outside their documented modes.

## Architecture and security

```text
Web UI / visual editor / AI Workspace
        │ authenticated API (Fastify)
        ├── configured AI provider (consented, minimized context)
        ├── PostgreSQL / Prisma (definitions, plans, Runs, observations)
        └── Redis / BullMQ → native execution and scheduling
                           ├── Browser (Playwright)
                           ├── HTTP requests
                           └── parameterized SQL
            approved isolated Browser → scoped exploration/execution
            run metadata → failure intelligence / passive Security
            monitor transition → approved durable delivery

External AI client → local stdio MCP → authenticated API
```

AI proposals use the ordinary Check/Suite/Run data model. Provider output is untrusted; typed plans, current revision, project access and scope remain authoritative. The optional isolated runtime has a networkless Browser and separately controlled egress. It is not a general-purpose sandbox or active security scanner. Raw protected evidence and credentials do not belong in AI, CI or external issue payloads. Read [deployment security](docs/security.md), [AI boundaries](docs/ai-workspace.md) and [private environments](docs/private-environments.md).

## Documentation

- [Installation](docs/installation.md) · [Quick Start](docs/quick-start.md) · [Docker images](docs/docker-hub-description.md) · [User guide](docs/user-guide.md)
- [AI Workspace](docs/ai-workspace.md) · [AI providers](docs/ai-providers.md) · [MCP](docs/mcp-server.md)
- [API testing](docs/api-testing.md) · [API import](docs/api-import.md) · [JSON Schema contracts](docs/contract-testing.md) · [Browser → API](docs/browser-to-api.md) · [database testing](docs/database-testing.md)
- [Visual regression](docs/visual-regression.md) · [accessibility](docs/accessibility-testing.md) · [file testing](docs/browser-file-testing.md)
- [CI/CD](docs/ci-execution.md) · [Recurring execution](docs/recurring-execution.md) · [Private environments](docs/private-environments.md)
- [Failure Intelligence](docs/failure-intelligence.md) · [Synthetic Monitoring](docs/synthetic-monitoring.md) · [Integrations](docs/quality-integrations.md)
- [Supported capabilities](docs/supported-capabilities.md) · [Passive Security](docs/security-analysis.md) · [Security guide](docs/security.md)
- [Product Tour / gallery](docs/product-tour.md) · [Changelog](CHANGELOG.md) · [Release notes v1.0.1](docs/release/v1.0.1/release-notes.md) · [Known limitations](docs/release/known-limitations.md)

## License

WrightTest is **source-available**, not open source under the OSI definition. You may use, copy, modify and run it for personal, educational, research, internal and evaluation purposes, including testing your own applications, websites, services or products.

You may not sell WrightTest as a standalone product or offer WrightTest, or a modified version of WrightTest, as a public hosted service without prior written permission. See [LICENSE](LICENSE).
