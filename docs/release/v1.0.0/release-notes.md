# WrightTest v1.0.0 — General Availability candidate

**Release status: LOCAL GO / PUBLICATION NO-GO.** Consolidated acceptance of the runtime baseline `596a97eb79df4cd34080eeb51041ccfeccd13bfb` completed on December 29, 2026. All local product scenarios were exercised, with external integrations tested only against local protocol fixtures. Remote Git refs confirm that the historical public `v1.0.0` tag points to `7e89cf6811d8bb01cec61e0fcff8ae43de913e91`, not this December candidate. The verified historical `v0.5.0` tag points to `3d5363aaceefde7be3bfb30ddac8292c4622da38`. No corresponding registry image, npm package, GitHub Release, website deployment or production change is implied by candidate source or documentation updates.

## What's included

- Integrated natural-language AI Workspace, real-browser Smart Element Discovery, typed incremental authoring, evidence-based locator repair and explicit target/action approvals.
- Reusable Browser/API/SQL Checks and sequential Suites; static cURL/Postman/OpenAPI import, native JSON Schema contracts, safe Browser observations and explicit selected drafts.
- Human-approved versioned visual baseline and compatible isolated native comparison, local accessibility audit, ordinary synthetic upload/download.
- Native scoped execution API/CLI, JUnit and Allure, approved private target execution, read-only scheduling, failure groups, potentially-flaky history, synthetic incident/recovery and bounded notifications/issues.
- Passive Security with exact project/environment Scope, isolated runtime boundaries, secret minimization, scope/revision-based authorization and local stdio MCP/limited Security profile.

This is consolidation and stabilization, not a new suite of large features. See [Quick Start](../../quick-start.md), [supported features and limitations](../../supported-capabilities.md), [Product Tour](../../product-tour.md), [installation](../../installation.md), [CI/CD](../../ci-execution.md) and [security](../../security.md).

## Consolidated acceptance

The consolidated acceptance report recorded these observed outcomes. They describe the measured runtime baseline, not a guarantee of behavior on every later revision or deployment.

| Acceptance area | Result and measured evidence |
|---|---|
| Clean onboarding and authorized Discovery | PASS: isolated native browser discovery on three authorized public sites; saved Checks retained and rerun without AI. |
| Chat editing and mixed workflows | PASS: reviewed typed edits and a synthetic Browser → HTTP GET → separately approved POST → read-only SQL Suite (4/4 Checks; exactly one synthetic write). |
| Import and contracts | PASS: OpenAPI/Postman preview and native business/schema assertions; expected assertion failure distinguished from policy denial. |
| Visual, accessibility and file quality | PASS: native visual PASS/FAIL/ERROR, accessibility positive/negative, and ordinary synthetic upload/download including failure cases. Protected file actions remain denied. |
| Failure Intelligence and Self-Healing | PASS: comparable PASS/FAIL history grouped; live evidence for a changed locator, explicit human approval and successful rerun with assertions unchanged. |
| Synthetic monitoring | PASS: one real wall-clock tick followed by controlled failure/recovery observations, signed local open/recovery alerts; monitor disabled afterward. Accelerated test slots are not a long-term SLA measurement. |
| Native hosted CI | PASS: six real temporary GitHub Actions/GitLab CI sandbox cases (PASS / assertion FAIL / ERROR on both providers), actual CLI exit 0/1/2, expected green/red jobs and genuine JUnit/Allure artifacts. GitLab archive binary download timed out; file listings and upload receipt were verified. Both temporary repositories and runners were removed and their scoped tokens revoked. |
| External notifications and issues | LOCAL PASS / EXTERNAL NOT VERIFIED: Slack, Telegram, webhook, SMTP, Jira and Linear protocol fixtures passed locally; no real authorized destination delivery or issue creation was verified. |
| Security and MCP | Targeted PASS: project/role access, credentials, artifact provenance, AI and native execution permissions; 27 MCP tests passed. No exhaustive penetration-test or safety certification. |
| Installation and recovery | PASS: matching five source-built images on Mac ARM64 and native Linux AMD64, v0.5.0 PostgreSQL backup/restore and 44 → 56 migrations with old-table fingerprints preserved. Native runner/backend/Redis interruptions and recovery also exercised. |

The 12 acceptance gates passed locally, including the fixture-only integration gate; the external part of that gate remains open. Backend regression recorded **369 PASS, 0 FAIL, 4 optional skips** in the standard run, with all four opt-in test purposes exercised separately. This covers 373 unique test purposes in combined evidence, not a single 373/373 run without skips. The dated dependency audit reported 0 critical, 0 high and 2 moderate advisories; this is not a permanent guarantee. TypeScript, Prisma, locale and version checks also passed. A supplemental Mac ARM64 recovery rehearsal at the measured runtime revision used an ordinary synthetic native Check, two separate backups (PostgreSQL custom dump and filesystem tar), and freshly restored database and artifact volumes in a second isolated Compose project. All 57 database table fingerprints and all six file SHA-256 values (two PNGs, a trace ZIP and their three provenance sidecars) matched before and after the restored app started. The original PASS and step history were retained; copied artifacts were correctly quarantined, with zero download links, because filesystem identity changed. The same saved Check then ran successfully and produced two new downloadable screenshots and a new trace. File recovery and new-artifact smoke: PASS; restored historical bytes are retained but are not automatically reauthorized for download.

The two release decisions are independent:

- **LOCAL GO** for the measured baseline and consolidated local workflows.
- **PUBLICATION NO-GO** while the real authorized Slack, Telegram, HTTPS webhook, SMTP, Jira and Linear integration acceptance remains outstanding and the historical `v1.0.0` publication tag collision is unresolved. Preserve that existing tag; choose a fresh release coordinate through a separate release decision, never overwrite the existing release. Local fixture success is not a substitute. Source push does not authorize or certify registry/package/release publication.

Earlier measured reports remain as history: [v0.5.0](../v0.5.0/release-notes.md), [v0.6.0](../v0.6.0/acceptance.md), [v0.7.0](../v0.7.0/acceptance.md), [v0.8.0](../v0.8.0/acceptance.md), [v0.9.0](../v0.9.0/acceptance.md). They do not prove the exact v1.0.0 candidate.

## Installation and compatibility

Use version-matched Docker Compose, seccomp and runtime files. Build a verified matching source checkout; do not pull an unverified 1.0.0 registry tag/package or check out the historical v1.0.0 Git tag for this candidate. The prior public v0.5.0 release remains a separate available tag. Before updating, preserve existing PostgreSQL data, encrypted secrets, artifact storage and configuration. The tested v0.5.0 database restore and upgrade retained old-table fingerprints; rehearse recovery on your own separate database and artifact volumes before changing the only working copy. A restored artifact with changed filesystem identity may correctly fail provenance checks, so preserving backup bytes is not permission to bypass quarantine. Review the [installation/upgrade guide](../../installation.md).

## Presentation assets

See the [curated product tour](../../product-tour.md#december-candidate-curated-acceptance-evidence). Eight original candidate screenshots passed local privacy screening and visual review; previous release captures remain distinctly labeled. No personal account screenshots, raw protected captures or complete tokens are included in the curated gallery.

## Known boundaries

Visual reference compatibility is exact; unsupported protected file operations fail closed; read-only schedules do not repeat mutating operations. The isolated Browser cannot access unrestricted internal services or fall back from denied scope. Accessibility is automated scoped testing, not certification. Contract import is deliberately bounded, not full Postman/OpenAPI runtime compatibility or raw traffic capture. Failure groups, AI hypotheses and potentially-flaky status never change assertion failures. Synthetic monitoring is observed coverage, not SLA. Connector delivery uncertainty is visible and not blindly retried. Local adapter verification and real provider verification remain distinct.

No broad security/availability certification, unsupported product claim or simulated real provider output is implied. Source-available [license](../../../LICENSE) remains unchanged.
