# WrightTest v1.0.0 — General Availability candidate

**Release status: consolidated local and publication acceptance in progress.** This candidate builds on the verified v0.5.0–v0.9.0 local product work; no public tag, image, package, GitHub Release, website deployment or production change is authorized by this document.

## What's included

- Integrated natural-language AI Workspace, real-browser Smart Element Discovery, typed incremental authoring, evidence-based locator repair and explicit target/action approvals.
- Reusable Browser/API/SQL Checks and sequential Suites; static cURL/Postman/OpenAPI import, native JSON Schema contracts, safe Browser observations and explicit selected drafts.
- Human-approved versioned visual baseline and compatible isolated native comparison, local accessibility audit, ordinary synthetic upload/download.
- Native scoped execution API/CLI, JUnit and Allure, approved private target execution, read-only scheduling, failure groups, potentially-flaky history, synthetic incident/recovery and bounded notifications/issues.
- Passive Security with exact project/environment Scope, isolated runtime boundaries, secret minimization, scope/revision-based authorization and local stdio MCP/limited Security profile.

This is consolidation and stabilization, not a new suite of large features. See [Quick Start](../../quick-start.md), [supported features and limitations](../../supported-capabilities.md), [Product Tour](../../product-tour.md), [installation](../../installation.md), [CI/CD](../../ci-execution.md) and [security](../../security.md).

## Consolidated acceptance

Twelve integrated acceptance scenarios cover new-user/project onboarding, authorized real-site Discovery, chat edits, Browser → API → SQL, import/contract, Visual Quality, Failure Intelligence/Self-Healing, Synthetic Monitoring, native and hosted CI, real external integrations, Security/MCP, and clean installation/upgrade/restore on Mac and native Linux. Final exact revision, model calls, targeted regression, independent security review, observed defects/repairs, migration fingerprints, runner recovery and environment cleanup are recorded in the final acceptance report.

The two release decisions are independent:

- **LOCAL GO / NO-GO** is based on actual local product acceptance and exact revision validation.
- **PUBLICATION GO / NO-GO** additionally requires mandatory authorized hosted GitHub/GitLab CI and external integration evidence, plus security/release gates. An unavailable real sandbox is NOT VERIFIED, not a locally simulated provider PASS. Separate publication permission is still required.

Earlier measured reports remain as history: [v0.5.0](../v0.5.0/release-notes.md), [v0.6.0](../v0.6.0/acceptance.md), [v0.7.0](../v0.7.0/acceptance.md), [v0.8.0](../v0.8.0/acceptance.md), [v0.9.0](../v0.9.0/acceptance.md). They do not prove the exact v1.0.0 candidate.

## Installation and compatibility

Use version-matched Docker Compose, seccomp and runtime files. Build a verified local source checkout before publishing; do not pull unpublished 1.0.0 registry tags/packages. The prior public v0.5.0 release remains a separate available tag. Before updating, preserve existing PostgreSQL data, encrypted secrets, artifact storage and configuration. Rehearse upgrade from the latest public v0.5.0 on a restored separate database before changing the only working copy. Review the [installation/upgrade guide](../../installation.md).

## Known boundaries

Visual reference compatibility is exact; unsupported protected file operations fail closed; read-only schedules do not repeat mutating operations. The isolated Browser cannot access unrestricted internal services or fall back from denied scope. Accessibility is automated scoped testing, not certification. Contract import is deliberately bounded, not full Postman/OpenAPI runtime compatibility or raw traffic capture. Failure groups, AI hypotheses and potentially-flaky status never change assertion failures. Synthetic monitoring is observed coverage, not SLA. Connector delivery uncertainty is visible and not blindly retried. Local adapter verification and real provider verification remain distinct.

No broad security/availability certification, unsupported product claim or simulated real provider output is implied. Source-available [license](../../../LICENSE) remains unchanged.
