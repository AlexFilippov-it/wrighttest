# WrightTest Product Tour

Selected product screens use a separate synthetic demo project and the real running application. The release captures are 1440 × 900 viewport images, not full-page scroll captures. Results represent the particular demonstrated Checks and observations, not a universal success rate. See [screenshot workflow](screenshot-workflow.md).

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
