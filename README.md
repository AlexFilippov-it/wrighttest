# WrightTest

**AI-powered, self-hosted test automation platform built on Playwright.**

Create, run, and maintain browser, API, and database tests through a visual editor or a natural-language AI Workspace, with integrated passive security analysis.

![License](https://img.shields.io/badge/license-source--available-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)
![Playwright](https://img.shields.io/badge/Playwright-1.61-green)
![Docker](https://img.shields.io/badge/Docker-Compose-blue)
[![CI](https://github.com/AlexFilippov-it/wrighttest/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AlexFilippov-it/wrighttest/actions/workflows/ci.yml?query=branch%3Amain)

[Website](https://wrighttest.com) · [Product Tour](docs/product-tour.md) · [Installation](docs/installation.md) · [User Guide](docs/user-guide.md) · [Changelog](CHANGELOG.md)

## Features

- **Continuous Quality (v0.9.0 local candidate):** bounded failure intelligence, synthetic monitoring and incidents, approved notifications/issue workflows, and targeted isolated automated visual validation. The [candidate capability matrix](docs/continuous-quality.md) and release acceptance distinguish planned, supported and independently verified paths.

- **Visual Quality (v0.8.0 local candidate):** native baseline-based screenshot comparison, automated accessibility checks, synthetic file input and real download assertions. Runner eligibility and explicit approvals differ; the [capability matrix](docs/visual-quality.md) documents the limits.

- **Production Workflows (v0.6.0 release candidate):** revision-bound CI tokens, native execution API, lightweight CLI, JUnit and native Allure results, GitHub/GitLab templates, exact private-environment grants, logical SQL bindings and explicitly approved read-only recurring Suites. [CI guide](docs/ci-execution.md).
- **AI Workspace & natural-language testing:** create a project or draft a Check, refine existing steps, review the plan, and run reusable Checks and Suites after human approval.
- **Smart Element Discovery & locator repair:** inspect authorized pages, choose observed semantic locators, and review a targeted repair based on failure evidence without weakening business assertions. External browser discovery uses an optional isolated Compose profile; [runtime requirements](docs/ai-workspace.md#3-browser-exploration-and-execution).
- **Browser, API & database testing:** visual Playwright steps, HTTP requests and assertions, bound SQL checks for PostgreSQL, MySQL and Supabase PostgreSQL; typed variables and sequential Suite handoff.
- **Passive Security Analysis:** collect scoped metadata during ordinary Checks, review endpoint inventory, findings and AI recommendations. No active security scanner.
- **Visual Recorder & Check Editor:** Playwright recording, semantic locators, assertions, device presets, reusable Shared Blocks, data-driven cases and Playwright spec/project export.
- **Test suites, scheduling & reporting:** reusable groups, run history, step-level results, eligible screenshots and traces, and Telegram/Slack failure notifications.
- **MCP integration:** local stdio adapter for ordinary project workflows, plus a separate two-tool read-only Security profile.
- **Self-hosted deployment & access control:** Docker-first setup, project roles, encrypted stored credentials, optional reusable authentication state for ordinary approved workflows, English and Russian UI, administrator-managed language packs.

<p align="center">
  <img src="./docs/release/v0.6.0/screenshots/ci-settings.png" alt="Project CI/CD configuration for a synthetic private Suite; token value is not displayed" width="100%" />
</p>

<p align="center">
  <img src="./docs/release/v0.6.0/screenshots/private-suite-run.png" alt="Native run details showing three passing synthetic private Browser, API and SQL Checks and report downloads" width="100%" />
</p>

<p align="center">
  <img src="./docs/release/v0.5.0/screenshots/ai-workspace.png" alt="WrightTest AI Workspace with an English search request, GPT-6 Luna and four passed steps in a synthetic demo project" width="100%" />
</p>

<p align="center">
  <img src="./docs/release/v0.5.0/screenshots/security-overview.png" alt="WrightTest Security overview showing passive results from ordinary test runs in a synthetic demo project" width="100%" />
</p>

See the [full Product Tour](docs/product-tour.md) and [AI Workspace guide](docs/ai-workspace.md).

## How WrightTest compares

These are different kinds of tools: WrightTest is a self-hosted application, Cypress and Playwright are code-based test ecosystems, and Selenium IDE is a recorder. This compares the documented workflows, not quality or performance. Custom test code, plugins and external agents can extend each ecosystem.

| Capability | WrightTest | [Cypress](https://docs.cypress.io/) | [Selenium IDE](https://www.selenium.dev/documentation/ide/) | [Playwright](https://playwright.dev/) |
|---|---|---|---|---|
| Natural-language test creation | Integrated Workspace + configured provider | `cy.prompt` (Cloud account) | Record/playback; no built-in NL workflow documented | Official Test Agents + external AI client |
| AI browser discovery | Observed candidate map (optional isolated runtime) | DOM-based `cy.prompt`; agent tooling available | Recorded/manual locators | Planner/Generator + browser MCP |
| Verified locator repair | Evidence-based proposal; human-approved selector-only change and rerun | Self-healing prompt selectors; auditable logs | Recorded locator fallback, not documented AI repair | Official Healer can reproduce, patch and rerun |
| API testing | Native HTTP steps, assertions and captures | Built-in `cy.request` (not inside `cy.prompt`) | Custom scripts/plugins | Built-in API request fixture |
| API import / contract / observed traffic | Bounded cURL, Postman and OpenAPI preview/import, native schema assertion and selected Browser observation draft (v0.7.0 candidate) | `cy.request` and code-based assertions | Recorder; external API tooling | API request fixture, network events and custom assertions |
| Visual comparison & Browser files | Explicit, versioned human baseline; ordinary scoped upload/download assertions (v0.8.0 candidate, protected/CI paths denied) | Image comparison plugins/services; native `cy.selectFile()` | Recorder and Chrome file input via `type`; additional tooling outside this comparison | `toHaveScreenshot()`, file input and download event APIs |
| Automated accessibility | Native local axe audit, safe scoped metadata including isolated Browser and read-only CI (v0.8.0 candidate) | Local axe plugins or Cypress Cloud accessibility | Recorder with custom/plugin tooling | Code-based axe integration |
| SQL database assertions | Native parameterized SQL steps | Custom Node task + database driver | External tooling/plugin | Custom code/fixtures + database driver |
| Passive security analysis | Scoped observations, rules, findings, optional AI advice | Custom checks; integrated passive findings not documented | No built-in workflow documented | Headers/TLS data; custom checks |
| Saved CI quality gate | Scoped native API + CLI, JUnit and Allure results (0.6.0 RC; external gates pending) | CLI and CI integrations | External command-line tooling | CLI and CI integrations; built-in JUnit reporter |
| Failure triage / test history | Native comparable failure groups, potentially-flaky history, safe AI help, preserved verdict (v0.9.0 candidate) | Cypress Cloud recorded runs, Analytics, Flaky Test Management and Test Replay | Recorder; external reporting/tooling | Test reporters, trace viewer and retry classifications |
| MCP integration | Local project API adapter; separate Security-read profile | Official Cloud MCP for recorded-run context | No official IDE MCP documented | Official browser MCP |

Sources and scope as of 25 December 2026: Cypress [AI test generation](https://docs.cypress.io/app/guides/ai-test-generation), [prompt limits](https://docs.cypress.io/api/commands/prompt#limitations), [API testing](https://docs.cypress.io/app/guides/api-testing), [custom tasks](https://docs.cypress.io/api/commands/task), and [Cloud MCP](https://docs.cypress.io/cloud/integrations/cloud-mcp); Selenium IDE [recorder](https://www.selenium.dev/selenium-ide/), [commands](https://www.selenium.dev/selenium-ide/docs/en/api/commands), and [plugins](https://www.selenium.dev/selenium-ide/docs/en/plugins/adding-commands); Playwright [Test Agents](https://playwright.dev/docs/test-agents), [MCP](https://playwright.dev/docs/getting-started-mcp), [API testing](https://playwright.dev/docs/api-testing), [fixtures](https://playwright.dev/docs/test-fixtures), and [response security details](https://playwright.dev/docs/api/class-response#response-security-details). Additional API-workflow references: [Postman import](https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data), [OpenAPI specifications](https://spec.openapis.org/oas/), [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) and [Playwright network events](https://playwright.dev/docs/network).

Visual/file/accessibility comparison references as of 29 December 2026: Cypress [visual testing](https://docs.cypress.io/app/tooling/visual-testing), [accessibility testing](https://docs.cypress.io/app/guides/accessibility-testing) and [file input](https://docs.cypress.io/api/commands/selectfile), Selenium IDE [commands](https://www.selenium.dev/selenium-ide/docs/en/api/commands), Playwright [visual comparisons](https://playwright.dev/docs/test-snapshots), [file input](https://playwright.dev/docs/input) [downloads](https://playwright.dev/docs/downloads) and [accessibility testing](https://playwright.dev/docs/accessibility-testing).

Related failure-history references (29 December 2026): Cypress [recorded runs](https://docs.cypress.io/cloud/features/recorded-runs) and [Flaky Test Management](https://docs.cypress.io/cloud/features/flaky-test-management), Playwright [test retries](https://playwright.dev/docs/test-retries). For a specialized monitoring comparison, [Checkly Browser Checks](https://www.checklyhq.com/docs/detect/synthetic-monitoring/browser-checks/overview/) document scheduled Playwright checks, alerts and browser evidence; this is a different product scope, not a feature-by-feature performance claim.

## Continuous Quality

The v0.9.0 candidate extends the existing run/schedule/report workflow with [Failure Intelligence](docs/failure-intelligence.md), [Synthetic Monitoring](docs/synthetic-monitoring.md) and [Integrations](docs/quality-integrations.md). Incident status, potentially-flaky history and AI hypotheses are diagnostic information; they do not change a historical FAIL or CI exit. Local protocol connector tests are not evidence of delivery to real third-party workspaces. The [runner matrix](docs/continuous-quality.md) defines the narrow automated visual scope and keeps existing file restrictions. Actual local testing established compatible failure grouping, potentially-flaky history, native wall-clock monitor tick and accelerated incident/recovery with two local HMAC webhook deliveries, real GPT-6 Luna authoring and native isolated visual PASS/FAIL/ERROR. Review the [release notes](docs/release/v0.9.0/release-notes.md) and [Product Tour](docs/product-tour.md) for exact evidence and limitations.

## Visual Quality

Configure the new Browser steps in the ordinary Check Editor or author typed drafts in AI Workspace. Approve an eligible visual candidate before comparison; inspect the exact version, pixel metrics and permitted diff. Audit the current document with local axe-core; manual accessibility review remains necessary. Register only synthetic upload assets and separately approve mutation; check real downloads independently with expected filename, size and optional SHA-256. Local synthetic verification passed visual replay and exact change detection, isolated accessibility positive/negative, and actual file upload/download assertions; a real GPT-6 Luna draft and exact insertion ran repeatedly without additional model calls. No AI verdict, automatic baseline refresh or raw protected evidence export. See [visual regression](docs/visual-regression.md), [accessibility](docs/accessibility-testing.md), [Browser file testing](docs/browser-file-testing.md) and [runner capabilities](docs/visual-quality.md).

## API Import & Contract Testing

The v0.7.0 local candidate adds a bounded workflow: preview an existing cURL command, Postman v2.1 collection, OpenAPI 3.0/3.1 description, or selected saved Browser API observation; review the target, variables and explicit business expectations; create native HTTP Checks; then run them with existing Browser, SQL, Suite, CLI and reporting mechanisms.

Import is a bounded parser, not a shell or network executor. Unsupported format elements, insecure references, missing credentials and incomplete drafts must remain explicit. A JSON Schema assertion validates structure independently of HTTP status and business expectations; a captured observation is evidence, not replay consent. See the [API import guide](docs/api-import.md), [JSON Schema contracts](docs/contract-testing.md), [Browser → API](docs/browser-to-api.md) and [migration limitations](docs/api-migration-limitations.md).

**Verified locally:** GPT-6 Luna authored a saved synthetic Browser → GET → POST → SQL Suite with one model call, and a separately approved native run passed 4/4 Checks without another model call. No order was created during authoring; execution created exactly one synthetic order. Native CLI returned the expected PASS/FAIL/ERROR exit codes with JUnit and Allure. Consolidated acceptance is separate from external hosted gates; no hosted pipeline or registry publication is claimed.

![AI Workspace actual result: four passing native Checks in the synthetic imported workflow](docs/release/v0.7.0/screenshots/ai-native-mixed-suite-run.png)

See the [Product tour](docs/product-tour.md) for additional actual candidate captures.

## Run in CI/CD

Configure a saved Check or Suite and Environment under Project → CI/CD, create a scoped Owner-approved token and build the local CLI tarball. Pass the server API URL and token through protected runner variables. Use the actual deployed SHA, a stable invocation key, and a requested report directory. The final CLI exit code gates the job; no model is needed. See [CLI and CI templates](docs/ci-execution.md), [private environments](docs/private-environments.md), [recurring execution](docs/recurring-execution.md) and [0.6.0 candidate acceptance](docs/release/v0.6.0/acceptance.md). The local v0.6.0, v0.7.0, v0.8.0 and v0.9.0 candidates are unpublished. Native Linux amd64 Compose acceptance passed on the authorized synthetic test host; the actual hosted GitHub/GitLab positive and negative pipeline gates are explicitly deferred to the consolidated pre-publication acceptance. No hosted CI result is implied by these screenshots or local tests.

## Quick Start

Requires Docker Engine/Desktop and Compose V2. For installation from source:

```bash
git clone https://github.com/AlexFilippov-it/wrighttest.git
cd wrighttest
cp .env.example .env
# Edit .env: replace ADMIN_PASSWORD, JWT_SECRET, POSTGRES_PASSWORD
# Set DATABASE_CREDENTIALS_ENCRYPTION_KEY using: openssl rand -hex 32
docker compose up --build -d --wait
docker compose ps
```

Open [http://localhost:5173](http://localhost:5173), sign in using the configured initial admin credentials, and check [backend health](http://localhost:3000/health) and [database health](http://localhost:3000/health/db). noVNC defaults to [http://localhost:6080](http://localhost:6080). Adjust published ports and URLs in `.env` for your deployment. Keep PostgreSQL, Redis and VNC/noVNC off public interfaces; use TLS and a reverse proxy for remote access. The noVNC/VNC service does not provide its own authentication by default: never expose it directly or through an unauthenticated proxy. Restrict recorder access independently.

To use the **published** Docker images instead of building from source, choose a verified published tag in `.env` (`WRIGHTTEST_IMAGE_TAG`) and use:

```bash
docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d --wait
```

Images: [backend](https://hub.docker.com/r/sacha1bu/wrighttest-backend), [frontend](https://hub.docker.com/r/sacha1bu/wrighttest-frontend), [noVNC](https://hub.docker.com/r/sacha1bu/wrighttest-novnc), optional [isolated Browser](https://hub.docker.com/r/sacha1bu/wrighttest-isolated-browser) and [gateway](https://hub.docker.com/r/sacha1bu/wrighttest-isolated-gateway). The published v0.5.0 application components target `linux/amd64`; the two isolated runtime images also support `linux/arm64`. Apple Silicon uses emulation for the ordinary components. Pin the verified published `0.5.0` tag and matching Compose/seccomp files; **v0.6.0, v0.7.0, v0.8.0 and v0.9.0 are source-built local candidates, not available registry tags or npm releases**. See the [installation guide](docs/installation.md).

**Optional AI:** sign in as system administrator and configure an OpenAI-compatible provider in **System → AI Providers**. No bundled model or AI account is required for ordinary manual Checks; a provider is needed for model-backed assistance. Network exploration/execution requires independently approved scope. The external isolated-browser path is a separate, OFF-by-default Compose profile with successful targeted native Linux amd64 clean Compose and private Suite acceptance for this candidate. Releases still require the exact matching revision’s native Compose and hosted CI validation. See the [installation procedure](docs/installation.md#optional-isolated-browser-profile) and [AI Workspace scope](docs/ai-workspace.md).

## Architecture

```text
Web UI / visual editor / AI Workspace
        │ authenticated API (Fastify)
        ├── configured AI provider (consented, bounded context)
        ├── PostgreSQL / Prisma (projects, plans, runs, observations)
        └── Redis / BullMQ → ordinary worker
                             ├── Browser (Playwright)
                             ├── HTTP requests
                             └── parameterized SQL
                 approved optional browser runtime → scoped exploration/run
                 ordinary run observations → passive Security analysis

External AI client → local stdio MCP → authenticated API
```

AI proposals use the same Check, Suite and Run model as manual authoring. Provider output is untrusted and validated; confirmations and current scope are rechecked before action. The AI does not grant itself project roles, network permissions or arbitrary code execution. The optional isolated runtime has additional host and target requirements; it is not a general-purpose sandbox or security scanner.

Stack: React, TypeScript, Vite, Ant Design; Fastify, Prisma/PostgreSQL, BullMQ/Redis, Playwright and noVNC.

## MCP Server

Use the [local stdio MCP server](docs/mcp-server.md) from a compatible external AI client. Ordinary mode exposes 32 authorized project/workflow tools; the separate, expiring Security-read token exposes only two scoped read tools. The new CI token is a different credential for the versioned execution API and is not an MCP credential. It has no direct database access, remote MCP endpoint, or provider-management permission. External MCP workflows are separate from the integrated AI Workspace.

## Documentation

- [AI Workspace & providers](docs/ai-workspace.md) · [provider configuration details](docs/ai-providers.md)
- [Passive Security Analysis](docs/security-analysis.md) · [deployment security](docs/security.md)
- [API testing](docs/api-testing.md) · [database testing](docs/database-testing.md)
- [API import](docs/api-import.md) · [JSON Schema contracts](docs/contract-testing.md) · [Browser → API](docs/browser-to-api.md) · [API migration limitations](docs/api-migration-limitations.md)
- [Continuous Quality release notes](docs/release/v0.9.0/release-notes.md) · [local acceptance](docs/release/v0.9.0/acceptance.md) · [Failure Intelligence](docs/failure-intelligence.md) · [Monitoring](docs/synthetic-monitoring.md) · [Integrations](docs/quality-integrations.md) · [runner matrix](docs/continuous-quality.md)
- [Visual Quality release notes](docs/release/v0.8.0/release-notes.md) · [local acceptance](docs/release/v0.8.0/acceptance.md) · [runner capability matrix](docs/visual-quality.md) · [visual regression](docs/visual-regression.md) · [accessibility](docs/accessibility-testing.md) · [file testing](docs/browser-file-testing.md)
- [Intelligent API Testing release notes](docs/release/v0.7.0/release-notes.md) · [local acceptance](docs/release/v0.7.0/acceptance.md)
- [Visual editor, record, export and schedules](docs/user-guide.md)
- [Production Workflows release notes](docs/release/v0.6.0/release-notes.md) · [local acceptance](docs/release/v0.6.0/acceptance.md) · [release history v0.5.0](docs/release/v0.5.0/release-notes.md)
- [Product Tour](docs/product-tour.md) · [CI/CLI](docs/ci-execution.md) · [private environments](docs/private-environments.md) · [recurring execution](docs/recurring-execution.md)

## Roadmap

Priority areas: broaden supported isolated-browser deployment options and verification; improve discovery and repair coverage without weakening assertions; extend reporting and CLI integrations after the hosted quality gates; network mocking; expanded report integrations such as TestIT. These are directions, not release dates or promised functionality.

## License

WrightTest is **source-available**, but not open-source under the OSI definition.

You may use, copy, modify, and run WrightTest for personal, educational, research, internal, and evaluation purposes, including testing your own applications, websites, services, or products.

You may not sell WrightTest as a standalone product or offer WrightTest, or a modified version of WrightTest, as a public hosted service without prior written permission. See [LICENSE](LICENSE) for details.
