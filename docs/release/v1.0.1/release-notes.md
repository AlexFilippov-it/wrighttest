# WrightTest v1.0.1 — General Availability

WrightTest brings Browser, API and SQL test automation together in a self-hosted workspace. Create tests visually or with AI assistance, run saved tests without an AI model, and connect your test results to CI/CD and monitoring.

## What's new

- **AI Workspace:** create and edit tests in natural language, discover elements in a real browser, and review locator repairs before applying them.
- **Browser, API and SQL testing:** reusable Checks, Shared Blocks, sequential Suites, typed variables and data handoff.
- **API import and contracts:** import supported cURL, Postman and OpenAPI definitions; validate response schemas, status codes and business expectations.
- **Visual quality:** approved screenshot baselines, masks, visual comparisons, accessibility audits and supported file upload/download assertions.
- **CI/CD:** versioned CLI, scoped execution credentials, GitHub Actions and GitLab CI templates, JUnit and Allure reports.
- **Continuous quality:** related failure groups, potentially flaky test history, read-only scheduled monitoring, incidents and alert history.
- **Self-hosted deployment:** Docker Compose, optional isolated browser runtime, encrypted stored credentials, project permissions, and a local MCP adapter.

## Get started

- [Quick Start](../../quick-start.md) — create your first Check and run it.
- [Installation](../../installation.md) — Docker setup, upgrades and backups.
- [CI/CD](../../ci-execution.md) — install the CLI from the GitHub Release tarball and verify its SHA-256 checksum.
- [Product Tour](../../product-tour.md) — explore the workflows.

Use the source tag and Docker image tags that match your selected release. Preserve your database, stored configuration, encryption keys and artifact volumes before upgrading.

## Feature availability

Slack, Telegram, webhook, SMTP, Jira and Linear integrations are in **preview**. Verify your configured destination before relying on alerts or issue creation in critical workflows. Check the [supported features](../../supported-capabilities.md) and [known limitations](../known-limitations.md) for details on runner modes, visual comparisons, private environments and recurring tests.

WrightTest is [source-available](../../../LICENSE).
