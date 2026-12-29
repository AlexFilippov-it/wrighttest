# WrightTest Product Tour

Selected product screens use a separate synthetic demo project and the real running application. The release captures are 1440 × 900 viewport images, not full-page scroll captures. Results represent the particular demonstrated Checks and observations, not a universal success rate. See [screenshot workflow](screenshot-workflow.md).

## Continuous Quality (v0.9.0 local candidate)

[Failure groups](failure-intelligence.md) · [Synthetic monitoring](synthetic-monitoring.md) · [Approved integrations](quality-integrations.md) · [Runner matrix](continuous-quality.md). Actual English 1440 × 900 screenshots from authorized synthetic local acceptance:

![Failure intelligence grouping and comparable prior successful runs, separate environment and revision](release/v0.9.0/screenshots/failure-groups.png)

*Ten actual native Runs; the three repeated compatible occurrences are distinct from other environment/revision/steps.*

![Actual comparable functional outcome timeline showing potentially flaky, two PASS, four FAIL and three transitions](release/v0.9.0/screenshots/potentially-flaky.png)

*Potentially flaky is a transparent diagnostic measure, not a root cause or CI exemption.*

![Monitor unavailable after revoked permission, no next tick, coverage and recovered synthetic incident](release/v0.9.0/screenshots/monitor-incidents.png)

*The final screen shows UNAVAILABLE after explicit scope revocation, with no scheduled next tick. Coverage is one real elapsed scheduler tick; recovery history includes accelerated native acceptance events, not elapsed production uptime. A second complete episode ran under maintenance without additional notification.*

![Two actual local synthetic webhook deliveries, OPEN and RECOVERY, once each](release/v0.9.0/screenshots/alert-deliveries.png)

*Actual local HTTPS HMAC sink received one open and one recovery. Third-party providers remain NOT VERIFIED.*

![Actual GPT-6 Luna issue draft explicitly says nothing was externally sent](release/v0.9.0/screenshots/ai-issue-draft.png)

*Local issue preview only. Jira/Linear adapter verification used isolated protocol fixtures, not a real provider workspace.*

![Actual GPT-6 Luna read-only monitor plan with exact existing Suite and approved synthetic webhook destination](release/v0.9.0/screenshots/ai-monitor-plan.png)

*The monitor draft was created disabled and separately approved by a human; real native scheduler execution then needed no additional model call.*

![Actual native scoped CLI visual assertion FAIL with 238994 of 276000 differing pixels and restricted image evidence](release/v0.9.0/screenshots/protected-visual-ci.png)

*The exact approved baseline detected CSS mismatch; metadata-only protected result, no raw image export or ordinary fallback.*

## Visual Quality (v0.8.0 local candidate)

The new native Browser quality steps support eligible human-approved baseline comparison, automated accessibility audit, registered synthetic upload and verified download events. [Runner capabilities](visual-quality.md) · [Visual regression](visual-regression.md) · [Accessibility](accessibility-testing.md) · [Browser files](browser-file-testing.md). Actual English 1440 × 900 captures from the disposable synthetic candidate:

![Owner approves an actual visual baseline capture with an explicit reason](release/v0.8.0/screenshots/visual-baseline-approval.png)

*Baseline approval is independent of capture; a missing baseline is not a successful comparison.*

![Actual visual regression failure showing the baseline-bound highlighted difference](release/v0.8.0/screenshots/visual-mismatch-diff.png)

*CSS changed 247,653 of 285,600 compared pixels (86.7132%); the heading assertion remained green while the visual assertion failed.*

| Synthetic upload | Download verification |
|---|---|
| ![Actual upload file assignment and independent application acceptance assertion passed](release/v0.8.0/screenshots/upload-verification.png) | ![Actual download of 89 bytes with filename/hash matching and MIME not verified](release/v0.8.0/screenshots/download-verification.png) |

*Only the known fixture was submitted, after explicit approval; the finished download passed independent expected filename/hash assertions. MIME is not verified.*

![Actual isolated accessibility scan exposes one critical missing-label finding and structured safe rule metadata](release/v0.8.0/screenshots/accessibility-findings.png)

*The intentional missing label returned the actual axe rule label, critical impact, count 1. The corrected synthetic counterpart passed with zero incomplete results; neither generated raw image evidence.*

![Actual GPT-6 Luna draft with visual mask, accessibility audit, unverified locators and explicit pending approval](release/v0.8.0/screenshots/ai-quality-plan.png)

*The model produced a typed authoring-only draft with an honest unverified locator state, missing-baseline guidance and separate human run requirements. This plan capture is not itself execution evidence.*

![Actual GPT-6 Luna exact download verification insertion, expected fixture filename and hash, before approval](release/v0.8.0/screenshots/ai-quality-insert.png)

*After explicit approval, this single insertion saved the same Check without changing the existing assertions. The same saved Check then passed and repeated natively with baseline comparison, accessibility and actual download filename/hash checks; model count stayed unchanged during execution.*

## Intelligent API Testing (v0.7.0 local candidate)

Actual English 1440 × 900 captures from the authorized synthetic fixture. No hosted CI or simulated success image is shown.

![AI Workspace showing immutable API import preview binding and required ORDER_ID handoff before approval](release/v0.7.0/screenshots/ai-imported-workflow-plan.png)

*GPT-6 Luna proposed native Browser, GET, POST and read-only SQL Checks; the preview and typed handoff require approval. Saving the workflow does not issue endpoint requests.*

![AI Workspace actual mixed Suite run with all four native Checks passed](release/v0.7.0/screenshots/ai-native-mixed-suite-run.png)

*The separately approved native execution passed 4/4 Checks. One model call authored the workflow; the run used no model calls and created exactly one synthetic order.*

![OpenAPI import preview with explicitly selected HTTP 200 response and declared JSON Schema](release/v0.7.0/screenshots/api-import-preview.png)

*Only the selected GET is ready for creation; other operations need explicit configuration. Preview sends no target requests.*

![Run Details showing actual Browser GET observation eligible for draft creation](release/v0.7.0/screenshots/browser-api-observations.png)

*The recorded HTTP status is evidence, not an expected assertion. Query values are not kept; known names can become explicit variables.*

![Native JSON Schema assertion fails on an intentionally invalid synthetic price type](release/v0.7.0/screenshots/api-contract-run-fail.png)

*HTTP 200 alone is insufficient: this response failed its approved type contract. The exact assertion edit separately passed as authoring only, not a silent repair after failure.*

See [API import](api-import.md), [JSON Schema contracts](contract-testing.md), [Browser → API](browser-to-api.md) and [v0.7.0 release notes](release/v0.7.0/release-notes.md).

## Production Workflows (v0.6.0 local candidate)

![Project CI/CD settings with a selected synthetic Environment and Suite, revision-bound token form and CLI command](release/v0.6.0/screenshots/ci-settings.png)

*Configure a saved target and copy the CLI command or CI template. A token is shown only once; the capture does not show a live secret.*

![Private execution settings with exact synthetic origin approvals, a logical SQL connection and revoked test token metadata](release/v0.6.0/screenshots/private-settings.png)

*An operator pin and explicit Owner grant are both required. The fixture targets are synthetic, and the visible token prefixes are revoked metadata only.*

![Private sequential Suite results showing three passed checks and typed variable handoff](release/v0.6.0/screenshots/private-suite-run.png)

*The native Browser, API and SQL Checks passed; typed captured values are not displayed. JUnit and Allure results can be downloaded.*

| Genuine local Allure report — PASS | Genuine local Allure report — FAIL |
|---|---|
| ![Allure report with three passed cases, 100 percent](release/v0.6.0/screenshots/allure-pass.png) | ![Allure report with one failed case](release/v0.6.0/screenshots/allure-fail.png) |

These are actual candidate-local synthetic reports generated by Allure, not hosted GitHub/GitLab CI screenshots. See [release acceptance](release/v0.6.0/acceptance.md). The hosted pipeline gates remain part of the pre-publication acceptance.

## AI Workspace

![AI Workspace showing an English search request, GPT-6 Luna, and a completed four-step Check](release/v0.5.0/screenshots/ai-workspace.png)

*The synthetic AppAtlas search request became a native Check: all four steps passed after the verified plan was approved.*

![Smart Element Discovery showing the observed catalog-search test ID and exact API Router heading assertion](release/v0.5.0/screenshots/ai-discovery.png)

*The search control and expected heading were resolved in the separately authorized isolated Browser path. The observation is not a future PASS guarantee.*

![Successful execution of a generated Check with actual step outcomes](release/v0.5.0/screenshots/ai-execution.png)

*The native Run Details shows all four steps passed in the isolated Browser run. Screenshots/traces are omitted for this isolated run by design.*

![Sequential Checkout QA Suite showing Browser, Order API and Order database Checks passed, with ORDER_ID handoff](release/v0.5.0/screenshots/ai-full-workflow.png)

*All three Checks passed in the synthetic checkout Suite. The string ORDER_ID is handed off to API and database Checks; variable values are not displayed.*

![Locator failure diagnosis showing old-price and new-price test IDs, high-confidence hypothesis and explicit repair approval](release/v0.5.0/screenshots/ai-self-healing.png)

*The supported repair proposes changing only the selector from old-price to new-price. The business assertion remains intact and a separately approved rerun verifies the result.*

## Passive Security

![Security Overview showing two known endpoints, 39 of 40 evaluated pairs, five detected findings and zero confirmed](release/v0.5.0/screenshots/security-overview.png)

*The demo shows two observed endpoints, 39/40 evaluated endpoint/rule pairs, five detected findings and zero confirmed. Passive findings are not automatically confirmed vulnerabilities.*

![Security Endpoints catalog listing two observed GET methods and normalized paths linked to an ordinary mixed Check](release/v0.5.0/screenshots/security-endpoints.png)

*Inspect endpoint inventory derived from ordinary Checks and manually maintained catalog records.*

![Completed GPT-6 Luna Security analysis for two selected endpoints with passive evidence-based review guidance](release/v0.5.0/screenshots/security-ai-analysis.png)

*Select scoped saved evidence, review model suggestions and separately confirm eligible offline rules.*

## AI Providers

![System AI Providers showing a configured GPT-6 Luna default with the key marked stored and encrypted, not revealed](release/v0.5.0/screenshots/ai-providers.png)

*Configure a saved provider and default model with administrator access. No key is exposed in the provider table.*

## Existing workflows

These previously captured synthetic screens show the manual workflow that remains available independently of AI:

| Dashboard | Check Editor |
|---|---|
| ![Dashboard with synthetic demo run history](release/screenshots/dashboard.png) | ![Visual Check Editor with ordered steps and an assertion](release/screenshots/check-editor.png) |

| Suites | Run Results |
|---|---|
| ![Reusable suite of synthetic Checks](release/screenshots/suites.png) | ![Completed Check results and trace availability](release/screenshots/run-results.png) |

[Playwright project export](export_project.png) · [Project access roles](roles.png) · [Interface localization](release/screenshots/localization.png)

[AI Workspace guide](ai-workspace.md) · [Passive Security Analysis guide](security-analysis.md) · [User guide](user-guide.md)
