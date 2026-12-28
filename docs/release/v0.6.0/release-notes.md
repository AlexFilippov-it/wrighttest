# WrightTest v0.6.0 — Production Workflows (release candidate)

WrightTest adds native CI execution, scoped revision-bound credentials, a dependency-light Node CLI, safe JUnit/Allure exports, copyable GitHub/GitLab templates, private staging permissions, environment SQL bindings and explicitly approved read-only recurring execution. AI remains a development and diagnostic tool; saved Checks and Suites run without it. The existing native Browser/API/SQL engines, queue, run history, notifications, Security and MCP are reused.

## New production workflows

- **CI execution API v1:** saved Check/Suite and Environment, Owner-scoped expiring token, revision binding, stable idempotency key, durable execution ID, terminal verdict, cancellation and scoped recovery/report access. No duplicate trigger on a retried identical invocation.
- **CLI 0.6.0:** Node 20+, no Playwright/database/model on the client; quality gates return exit 0 only for a complete successful execution and requested reports, exit 1 for confirmed functional assertion failure, exit 2 for infrastructure/policy/incomplete/cancelled/report failure, and exit 3 for invalid local configuration/arguments.
- **Real reports:** compact JSON summary, JUnit XML and native Allure results. Generate interactive HTML with Allure 2.34.0 and Java 17. Report exporters do not disclose secrets or raw traces, and a requested report failure cannot produce a successful gate.
- **GitHub/GitLab templates:** verify the actual deployed SHA from a trusted staging endpoint, use protected scoped credentials, preserve the failed gate status and retain private report artifacts. Templates are not hosted run evidence.
- **Private environments:** independent exact operator network pins and explicit project/Environment Owner grants, expiry, private HTTPS browser execution, bounded saved authentication, logical SQL binding and read-only connections.
- **Recurring execution:** approved revision-bound read-only Suite with an explicit schedule/timezone/expiry; no new model call for scheduled execution, and pause revokes the internal credential. Write-bearing CI stays synthetic and explicitly approved, not general production mutation or automatic replay.

Read [CI/CLI](../../ci-execution.md), [private environments](../../private-environments.md), [recurring execution](../../recurring-execution.md), and the [local acceptance report](acceptance.md).

## Version and installation

The release family is 0.6.0 for the application, backend/frontend workspaces, MCP server and CLI; execution API protocol remains version 1. Playwright and its base image remain pinned to 1.61.0. Docker image tags are supplied by the release pipeline, not by an implicit latest-image upgrade. See [installation](../../installation.md).

The candidate is local and unpublished: use source builds and the locally packed CLI. Do not select an unverified 0.6.0 npm/Docker tag. Previously published v0.5.0 images remain distinct.

## Acceptance and release gates

Targeted local Compose/restore and native Linux amd64 clean Compose acceptance passed on the authorized isolated synthetic test host: private Browser → HTTP → SQL Suite 3/3, native CLI, JUnit and actual Allure HTML. The [acceptance report](acceptance.md) records detailed tests and the confirmed real-model private Discovery, saved Check run and AI Workspace daily schedule evidence (actual day/time tick 3/3 PASS, then pause). This does not claim independent comprehensive security or universal browser/model support.

The actual hosted GitHub Actions and GitLab CI positive/negative quality gates are **deferred to the consolidated pre-publication acceptance**. They are NOT VERIFIED in the local candidate. Before publishing, verify the exact release revision through required native amd64/arm64 release jobs and the authorized hosted provider scenarios; collect real job verdicts, JUnit and both PASS/FAIL Allure artifacts. No external repository push, registry release, production deploy or public site update is part of this local candidate.

Five real 1440 × 900 screenshots document the local candidate: [CI settings](screenshots/ci-settings.png), [private settings and SQL mapping](screenshots/private-settings.png), [mixed Suite results](screenshots/private-suite-run.png), [Allure PASS](screenshots/allure-pass.png) and [Allure FAIL](screenshots/allure-fail.png). None purports to be a hosted CI screenshot.

## Known limitations

Private Browser uses isolated HTTPS IPv4 runtime and explicit operator routing; no fallback to ordinary execution on isolation failure. Recurring scheduling is read-only. Write-bearing CI is limited to human-approved synthetic isolated operations; an uncertain write cannot be automatically replayed or rolled back by cancellation. Raw artifacts and secrets are excluded from CI reports; the release is not an independent full security audit. Production, npm, Docker Hub, GitHub Release and the public website remain unchanged. Current release disposition and bounded real-model acceptance are recorded in [acceptance](acceptance.md).
