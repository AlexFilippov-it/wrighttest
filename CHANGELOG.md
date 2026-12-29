# Changelog

## 1.0.1 — General Availability release line

- Assigns a fresh release coordinate to the measured December GA runtime, preserving the unrelated historical public `v1.0.0` tag.
- Synchronizes version metadata, CI templates and documentation. Distributes the CLI through the GitHub Release tarball and SHA-256 checksum, not a claimed npm-registry release.
- Core release authorized conditional on required exact-SHA CI/Release Validation. Docker installation requires the confirmed matching image publication. External Slack, Telegram, webhook, SMTP, Jira and Linear integrations remain experimental, fixture-verified only; their real-provider acceptance remains NOT VERIFIED.
- The [v1.0.1 release notes](docs/release/v1.0.1/release-notes.md) retain measured acceptance from the functional baseline, not a claim that every final workflow has already run.

## 1.0.0 — December General Availability candidate (historical acceptance baseline)

- Consolidates the native testing, AI-assisted authoring, API contracts, visual quality, scoped execution, CI/reporting, monitoring and failure intelligence workflows introduced in v0.5.0–v0.9.0.
- Focuses on compatibility, confirmed defect fixes, independent security review, clean installation and recovery, not large new functionality.
- Fixes isolated runner cleanup/recovery fencing, project/role filtering of historical run metadata, token-shaped credential redaction, bounded AI plan/edit approval, delivery uncertainty handling and target resolution checks.
- Updates pinned dependencies and build/test harnesses; validates ordinary Browser/API/SQL, scoped CLI reports, visual/accessibility/files, failure groups, monitoring and Self-Healing without weakening native assertion results.
- Verified native Mac ARM64 and Linux AMD64 source installs, a v0.5.0 database backup/restore and 44 → 56 migrations, and six hosted GitHub Actions/GitLab CI sandbox cases (PASS / assertion FAIL / ERROR).
- Adds a unified English [Quick Start](docs/quick-start.md), [capability matrix](docs/supported-capabilities.md) and [Product Tour](docs/product-tour.md).

Consolidated acceptance: LOCAL GO; PUBLICATION NO-GO pending real Slack/Telegram/Webhook/SMTP/Jira/Linear verification and resolution of the historical public `v1.0.0` tag collision. Local adapter fixtures are not real delivery. Read [v1.0.0 release notes](docs/release/v1.0.0/release-notes.md) for evidence and remaining gates. A source change or push is not publication of a GitHub Release, image tag or package.

## 0.9.0 — Continuous Quality local candidate

Candidate scope, pending measured combined acceptance:

- Evidence-based grouping, comparable last successful Run, acknowledgement/resolution and potentially-flaky history without verdict mutation.
- Existing approved read-only schedules extended with synthetic monitoring, incidents and alert delivery.
- Narrow isolated native visual comparison against explicit compatible approved reference, safe result/report metadata.
- Scoped event delivery and manually approved Jira/Linear issue creation/link; safe AI diagnosis, draft and monitor plan.

See [release notes](docs/release/v0.9.0/release-notes.md) and [runner matrix](docs/continuous-quality.md). No external hosted CI or provider delivery is implied.

## 0.8.0 — Visual Quality local candidate

- Added native explicit-baseline visual comparison with render-profile binding, masks, bounded image evidence and immutable approval/audit history.
- Added native automated accessibility checks with local axe-core, impact selection and safe incomplete coverage/results.
- Added ordinary registered synthetic file uploads and completed-download filename/size/hash assertions with narrow approval and bounded cleanup.
- Integrated typed quality authoring, Run details and eligible native read-only accessibility reporting; isolated/private visual and file actions remain denied, not fallback.

See [release notes](docs/release/v0.8.0/release-notes.md) and [runner capabilities](docs/visual-quality.md); the combined acceptance report determines local GO. Hosted CI and publication are deferred.

## 0.7.0 — local candidate

Changes in the local candidate (consolidated acceptance recorded separately):

- Added bounded cURL, Postman v2.1 and OpenAPI 3.0/3.1 import with reviewable native HTTP Check drafts.
- Added native JSON Schema response assertion; separate HTTP status and business validation; safe failure diagnostics and existing CI verdict/report handling.
- Added passive metadata-only Browser API observations and selected-observation drafts without request replay.
- Integration with native Check/Suite, AI Workspace, typed captures, SQL, Security and CI/CD. No autonomous write/replay or external hosted CI in this local stage.

See [release notes](docs/release/v0.7.0/release-notes.md) for verified scope and limitations; the feature list is not a substitute for measured acceptance.

## 0.6.0 — unreleased candidate

- Added revision-bound native CI execution API, idempotency, scoped credentials, cancellation and safe queue recovery.
- Added Node CLI, JUnit, native Allure results, genuine Allure HTML workflow and GitHub/GitLab templates.
- Added exact private environment approvals, logical SQL connections and read-only recurring Suite activation.
- Targeted local Compose and 44 → 48 migration/restore acceptance passed. Native Linux amd64 clean Compose, an isolated authenticated Browser → HTTP → SQL Suite, CLI and actual JUnit/Allure exports passed; no production deployment occurred.
- Hosted GitHub/GitLab acceptance is deferred to the consolidated pre-publication gate. Real-model authenticated private Discovery and chat-to-schedule acceptance are documented with actual local evidence in the [acceptance report](docs/release/v0.6.0/acceptance.md) before publication. [Release notes](docs/release/v0.6.0/release-notes.md).

## 0.5.0

- Added an integrated AI Workspace with persisted conversations, project/environment onboarding, native Check authoring and incremental edits, bounded typed plans, approvals and run history.
- Added Smart Element Discovery and evidence-based, human-approved locator repair; external isolated Browser execution has an optional, OFF-by-default Compose profile with separated browser/gateway services. Verified in a mixed-platform configuration and a separate native Linux amd64 sandbox probe. Publication requires the full native Compose/hosted CI gates to pass.
- Expanded Browser, HTTP and read-only SQL workflows, typed variable capture/handoff, Suite composition, approved scheduling and run-specific diagnostics.
- Added scoped passive Security observations, endpoint inventory, 20 bounded rules, finding lifecycle, optional model-backed recommendations and a separate read-only Security MCP profile.
- Added administrator-managed OpenAI-compatible AI providers, write-only encrypted keys, resolved provider selection and bounded context/replay handling.
- Strengthened selected role and artifact safeguards, including provenance-bound tickets for eligible ordinary artifacts and archival of unverified historical artifacts.
- Added English release documentation and a synthetic Product Tour. Targeted local acceptance passed; full Stage 0/role matrix, broader external workflows and production release remain unverified. See [release notes](docs/release/v0.5.0/release-notes.md).

## 0.4.0 - 2026-11-09

- Added HTTP/API testing with response assertions and capture, project database connections and SQL steps, typed variables, data-driven Checks, and sequential Suite Runs with explicit variable handoff.
- Added a local stdio MCP server with 32 tools for project, Check, Suite, run, project-variable, database-connection metadata, and browser-exploration workflows.
- Improved responsive application surfaces, Check editing, Run Results, interface localization, and step-level diagnostics.
- Hardened artifact delivery, browser/API egress validation, secret handling, and production runtime configuration.
- Added `.gitattributes` rule `*.sh text eol=lf` via contributor `hendricktlv` to keep container shell scripts LF on Windows checkouts with `core.autocrlf=true`.
- PR #9 CI and Release Validation passed before merge; CI and Release Validation also passed on the resulting `main` merge commit. Release smoke evidence and accepted limitations are recorded in `docs/release/release-readiness-audit.md`, `docs/release/regression-matrix.md`, and `docs/release/known-limitations.md`.
- Published as GitHub Release [`v0.4.0`](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v0.4.0); Docker Hub publish workflow completed for backend, frontend, and noVNC (`0.4.0` and `latest` tags).

## 0.3.0 - 2026-11-03

- Unified the application shell, content surfaces, status treatments, and responsive layouts.
- Refined the login page and localized the interface in English and Russian, including instance-wide language selection and import/export of custom language packs.
- Improved translation validation and corrected Overview period labels and layout behavior.
- Stabilized E2E authentication setup and added isolated release validation for Docker Compose and existing E2E/integration scenarios.
- Updated vulnerable runtime dependencies within the supported major versions where possible.

### Historical advisory note for 0.3.0

This section described the 0.3.0 audit snapshot and is not the current advisory inventory. As of 2026-11-09, `npm audit --omit=dev` reports 3 Moderate and 0 High through `@fastify/static` → `glob`/`minimatch`; see the current release audit for the scoped disposition. No forced upgrade was applied.
