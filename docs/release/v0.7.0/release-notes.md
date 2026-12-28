# WrightTest v0.7.0 — Intelligent API Testing (local candidate)

**Release status: local acceptance GO; external publication NO-GO.** This document describes the bounded candidate features, measured local verification and mandatory limits. See [local acceptance](acceptance.md) for all ten gates, measured results, and remaining pre-publication requirements. It does not claim full API-format or production compatibility. The v0.6.0 integrated local main commit `7064bdb065b2f50e369444bd9a73c7282314822f` is the starting point.

## Candidate workflows and implemented subsets

- One API definition import flow for bounded static cURL, Postman Collection v2.1 JSON and OpenAPI 3.0/3.1 JSON/YAML subsets. Preview, selection and explicit creation are separate from execution. Unsupported syntax or missing data are visible.
- Native JSON Schema response assertion supporting a documented Draft-07 and 2020-12 subset, with actual response validation and safe error/verdict handling. Status and business assertions stay independent.
- Browser → API metadata-only observed traffic from ordinary authorized runs, then explicit draft creation from selected observations without replay. Coverage may be partial.
- Reuse of native HTTP/Browser/SQL Check/Suite engine, typed captures, AI Workspace, passive Security, CI API/CLI, JUnit and Allure. Saved read-only execution can run without a model.

See [API import](../../api-import.md), [cURL](../../api-import-curl.md), [Postman](../../api-import-postman.md), [OpenAPI](../../api-import-openapi.md), [JSON Schema](../../contract-testing.md), [Browser → API](../../browser-to-api.md) and [migration limitations](../../api-migration-limitations.md).

## Local acceptance and release gates

The ten mandatory cases are WT07-01 cURL GET; WT07-02 Postman; WT07-03 OpenAPI; WT07-04 negative import safety; WT07-05 contract verdict; WT07-06 Browser observation draft; WT07-07 safety/redaction; WT07-08 real-model mixed AI Workspace; WT07-09 CLI and replay; WT07-10 upgrade and regression. Focused parser tests (5/5) and a comprehensive PostgreSQL import route integration (1/1) passed, including three native imported requests and zero target requests during preview/apply. JSON Schema targeted regression passed 20/20 (focused 5/5 repeated after the final guard). Browser observation and exact-run passive analysis focused tests passed 5/5; the synthetic Browser GET + POST and separately configured native GET produced exactly two GETs and one POST, with no replay during observation conversion. In addition, the real GPT-6 Luna authored a mixed native Suite using one model call. The separately approved run passed Browser (1,667 ms), GET (514 ms), POST 201 (228 ms) and read-only SQL (133 ms), with zero orders before approval/run and exactly one after. No LLM call was made during native execution. Real CLI validation returned exit 0 for valid response, 1 for wrong-schema/malformed JSON, and 2 for validator timeout; JUnit and Allure matched. The isolated Compose candidate built successfully and nine services became healthy. Restoring a v0.6 database and applying migrations 48→50 preserved exact fingerprints of 171 original rows across 37 application tables. All ten mandatory local gates passed; see the [consolidated acceptance](acceptance.md) for observed UI results, cleanup and explicitly deferred native Linux/hosted CI checks.

**External hosted GitHub/GitLab acceptance remains deferred** to the consolidated pre-publication stage. No external push, registry release, production deployment or public website update is part of this local candidate. A local GO is not publication approval.

## Compatibility and versions

The release family is targeted at 0.7.0; execution API protocol remains version 1. Local restore verification applied two additive migrations (48→50) and preserved all 171 original rows across 37 application tables. Version consistency and metadata checks passed; the exact final local commit is recorded with the acceptance handoff. Existing v0.6.0 functionality and saved durable state must be preserved. Upgrade only from a restored isolated test database before using an existing deployment. No published 0.7.0 Docker or npm tag is claimed.

## Screenshots and evidence

Actual candidate-local English 1440 × 900 captures from a synthetic fixture: [API import and selected OpenAPI contract](screenshots/api-import-preview.png), [actual Browser observation and draft selection](screenshots/browser-api-observations.png), [intentional JSON Schema failure](screenshots/api-contract-run-fail.png), [immutable imported workflow plan](screenshots/ai-imported-workflow-plan.png), [four passed native Checks](screenshots/ai-native-mixed-suite-run.png). No placeholder image, fake CI screenshot or external job evidence is included.

## Known limitations

No full cURL/shell execution, imported Postman scripts, remote/external references, full OAuth/file/multipart import, automatic replay or expanded permissions. Unsupported schemas remain explicit. No claim of complete browser network coverage, raw traffic export, arbitrary security scanning or comprehensive independent security audit. For an exact supported feature subset see the linked user guides; consult the final acceptance report for measured local verification rather than treating this document as capability certification.
