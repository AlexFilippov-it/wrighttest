# WrightTest v1.0.1 — General Availability release line

**Release decision:** the owner has authorized publication of the core product with the documented external-integration limitation, **conditional on the exact v1.0.1 commit passing the required CI/release-validation workflows**. The December v1.0.0 runtime baseline had LOCAL GO; its full external-integration acceptance had PUBLICATION NO-GO. That evidence has not been changed or retrospectively upgraded. The six notification/issue destinations remain experimental, fixture-verified only, and are not represented as production-verified integrations.

## Why v1.0.1?

The existing historical public Git tag `v1.0.0` points to `7e89cf6811d8bb01cec61e0fcff8ae43de913e91`. It is not the December GA candidate and remains untouched. `v1.0.1` was checked as unused before preparation. This release coordinate preserves the historical tag while identifying the December consolidation unambiguously.

The functional runtime baseline is `596a97eb79df4cd34080eeb51041ccfeccd13bfb`. The supplemental local source commit `95bd27193d67548e328b1782d50058e3bec64e0e` records the release documentation, curated screenshots and recovery evidence. The v1.0.1 changes select the fresh version, align version metadata and client templates, package the CLI as a GitHub Release asset, update the documentation, and address targeted CI fixture/harness issues required for exact validation. They do not claim new product functionality or additional external-provider acceptance. The exact final commit and matching image digests must be established by the actual CI and publication workflows.

## Highlights

- AI Workspace with real-browser Smart Element Discovery, explicit target/action approvals, incremental typed plans and evidence-based locator repair. Saved Runs do not require a model call.
- Browser, HTTP and SQL Checks and native sequential Suites, typed captures, bounded cURL/Postman/OpenAPI import, JSON Schema and business assertions.
- Human-approved visual baselines, compatible scoped visual comparisons, accessibility audits and ordinary synthetic file upload/download assertions.
- Revision-bound native CI execution API, CLI quality gates, JUnit and Allure, private environments, read-only scheduling, failure groups and synthetic monitoring.
- Bounded role/scope permissions, encrypted credentials, optional isolated Browser runtime, passive Security and local stdio MCP. Protected raw evidence does not belong in AI, CI or external payloads.
- Runner recovery, metadata scoping, credential redaction, bounded model intent and delivery uncertainty handling hardened in the measured December runtime; dependencies and build/test harnesses synchronized.

## Measured acceptance (runtime baseline)

| Area | Evidence |
|---|---|
| Consolidated local acceptance | 12/12 local gates, including the fixture-only integration gate; real external acceptance was not completed. |
| Regression | 369 PASS, 0 FAIL, 4 optional skips in standard backend regression; all four opt-in purposes exercised separately. 373 unique test purposes in combined evidence, not a single 373/373 run without skips. 27 MCP tests passed. |
| Real browser and AI | Three authorized public-site scenarios passed; mixed synthetic Suite 4/4 (one explicitly approved write); real evidence-based locator repair with explicit approval and unchanged business assertions. |
| Native quality/monitoring | Visual PASS/FAIL/ERROR; accessibility positive/negative; synthetic upload/download; native failure grouping; real monitor tick and controlled failure/recovery observations. No SLA claim. |
| Hosted CI sandbox | Six real GitHub Actions/GitLab expected PASS/assertion FAIL/ERROR cases with CLI exit 0/1/2, genuine JUnit/Allure evidence. GitLab archive binary download timed out; file listings and upload receipt were verified. Temporary sandbox repos/runners were removed. The main repository's final exact-SHA CI is a separate release gate. |
| Docker, migration and restart | Five matching images source-built on Mac ARM64 and native Linux AMD64; genuine v0.5.0 PostgreSQL backup/restore, 44 → 56 migrations with fingerprints preserved; targeted Runner/backend/Redis restart checks. |
| Independent database and artifact recovery | 57 database table fingerprints and six archive/artifact sidecar hashes preserved in fresh separate volumes; copied historical artifacts correctly quarantined, history retained, fresh Run produced downloadable new artifacts. No provenance bypass. |
| Targeted security and dependency review | Scoped role/token/metadata/AI and execution boundary checks passed; dated dependency inventory 0 critical, 0 high, 2 moderate. This does not certify all configurations, prove absence of vulnerabilities or replace a current audit. |

See the [original v1.0.0 runtime acceptance report](../v1.0.0/release-notes.md) for precise measured limitations, and the [curated product tour](../../product-tour.md#december-candidate-curated-acceptance-evidence) for privacy-screened evidence. The screenshots are from the functionally measured baseline, not a separate v1.0.1 run.

## Release engineering correction

The first main-repository CI run on `95bd271` failed three integration checks because it called the inner test command directly, without the disposable-database wrapper or the synthetic test environment. The wrapper's database-only guard and production loopback policy correctly refused those fixtures. CI now runs the existing isolated wrapper (random disposable database, synthetic credentials and per-process queue namespace). The exact three affected tests passed locally after the change. File execution is serialized because independent fixture projects share a PostgreSQL schema and concurrent serializable transactions can cause spurious conflicts; the intentional within-test concurrency cases and all assertions remain unchanged. The final Linux CI must still pass; this is a harness correction, not a bypass of production access restrictions.

## Experimental external integrations (NOT VERIFIED)

Slack, Telegram, webhook, SMTP, Jira and Linear adapters passed local protocol fixtures. No actual authorized external account/channel delivery or issue creation was verified. Treat them as experimental: configure only deliberate project-scoped test destinations with Owner consent; verify each actual delivery/creation before relying on it. Unknown or ambiguous delivery is not success and must not be blindly retried. They are not certified production notifications or incident-management integrations. This limitation was explicitly accepted for the core release; it is not a PASS of the external acceptance gate.

All other existing [runner boundaries](../../supported-capabilities.md), [known limitations](../known-limitations.md), [installation/security guidance](../../security.md) and [source-available license](../../../LICENSE) remain applicable. Accessibility is scoped automated testing, not certification; protected file operations and recurring writes remain denied; no active scanner, broad network fallback, or SLA is promised.

## Installation and release assets

- Select the exact `v1.0.1` source tag only once it exists and points to the verified release commit. Until then, source-build the independently verified checkout. Do not select the historical `v1.0.0` tag.
- The five official Docker images use version `1.0.1` only after the Docker Publish workflow succeeds and all five matching tags/digests are confirmed. Keep the matching Compose, configuration and seccomp files; until confirmed, use the matching source-build path or the previously verified historical v0.5.0 installation. Do not mix image versions.
- The Node CLI is distributed as the GitHub Release asset `wrighttest-cli-1.0.1.tgz` with accompanying `wrighttest-cli-1.0.1.tgz.sha256`, after both assets have been published and verified. The included GitHub/GitLab templates use this asset, not a claimed npm-registry publication. The local `npm ci` / `npm run build -w cli` / `npm pack -w cli` path remains available.
- Back up PostgreSQL, artifact volumes, encrypted credentials/configuration and installed revision together before any upgrade. Rehearse restore on independent volumes; restored file identity may correctly cause quarantine. Follow [Installation](../../installation.md), [Quick Start](../../quick-start.md), and [CI/CD](../../ci-execution.md).

Git/source publication, an available CLI asset and Docker image publication are distinct observable outcomes. A pushed commit does not itself establish any of them except Git source availability. The exact final SHA must pass CI/Release Validation before release; tag and asset identity and all published image tags/digests must be checked afterward. No production deployment is implied.
