# API Import — review before creating tests

The v0.7.0 candidate supports a bounded native import workflow, not full cURL/Postman/OpenAPI runtime compatibility. Measured end-to-end acceptance is recorded separately.

The intended flow is an existing API description → safe preview → selected operations and explicit requirements → native HTTP Check(s) → an independently authorized run → actual status, schema/business assertions, typed variables and reports.

## Prepare

- Use an authorized synthetic or staging Environment. Import does not grant Security Scope, private target access, saved authentication or permission to write.
- Remove credentials from the input where possible. Use named secret variable references and the existing separate credential storage; do not paste actual tokens into the AI Workspace, issue reports or screenshots.
- Use the documented static subsets: [cURL](api-import-curl.md), [Postman Collection v2.1](api-import-postman.md), and [OpenAPI 3.0/3.1](api-import-openapi.md). A saved [Browser observation](browser-to-api.md) is another metadata-only draft source.

## Preview and create

1. Open a project as Owner or Editor and choose **Import API Tests** from project navigation or the Checks page. Select an Environment, choose cURL, Postman v2.1 or OpenAPI 3.x, paste the description or choose a supported text/JSON/YAML file, then click **Preview import**. Do not enter a remote reference to fetch.
2. In **Sanitized import preview**, review the operations individually. Distinguish **Ready**, **Needs configuration** and **Unsupported**. Verify the HTTP method, destination URL and query encoding, header names, redacted credential references, body mode, declared parameters and missing values.
3. Choose the intended Environment and operation(s), then supply missing safe variables and an explicit expected status. Add business assertions or choose a reviewed [response schema](contract-testing.md). Example/default values and an observed response do not define what should pass.
4. Choose distinct Check names. Select the operations, optionally enter a sequential Suite name, and click **Confirm and create Checks**. Existing checks are not overwritten; conflicting Check/Suite names or a changed approval are rejected. Use the **Project Variables** link for missing data or credentials and only the separate protected store for secret values. All required references must already be bound to the selected Environment or Project Variables when creating a Check, and secret references must be bound to actual secret project variables. Imported source values do not bind secrets automatically. The actual emitted preview and its version bind the explicit creation; an identical repeat of the applied direct import returns the same receipt, not more objects. Unsupported or incomplete operations remain blocked/warnings rather than silently translated into runnable checks. Inspect the result in the native Check Editor; use existing Suite order and typed handoff only when the dependencies are actually known.
5. Separately authorize the functional run. For a write-bearing request, review the target, exact operation and synthetic side effects. An import or preview is never approval to submit an order or replay captured traffic.
6. Review real Run details and use the existing safe CI/JUnit/Allure flow. A saved read-only Check/Suite can run through the native [CLI](ci-execution.md) without a new LLM call.

## AI Workspace authoring

If using the integrated AI Workspace, choose **Copy selected import details for AI Workspace** from the **unapplied** reviewable import preview, then paste that safe selection reference into the Workspace in the same project/Environment. Add the precise business expectations and actual allowed fixtures required for the native mixed scenario. For example, ask to create the selected products GET Check with expected HTTP 200, its declared schema and price 3200; add a separate synthetic order POST with expected 201 and a typed JSON-path capture; request a parameterized SELECT against the known read-only logical SQL connection/table and an explicitly mapped capture. Ask to create a saved draft, not run it.

The typed import workflow operation refers to the exact persisted preview/operation IDs and version; the backend materializes the request and reviewed response schema locally. The model should not invent destination, credentials, raw request or schema. Existing Browser Checks are referenced only if compatible and explicitly requested; SQL connection name/table and literal business expectations must be supplied, not guessed. Review the saved plan and approve creation; run separately only within the applicable approved scope. A saved read-only execution can be repeated without a model.

Do not apply the same preview through the direct import UI first and then expect a second AI create operation. Preview version and applied-state checks prevent duplicate authoring; create another intentionally reviewed preview when needed. See [AI Workspace](ai-workspace.md) for existing consent and confirmation and the release report for actual live-model evidence.

## Limits and preview lifecycle

The backend parser accepts up to 512 KiB of UTF-8 input and normalized preview metadata; the browser form/file picker caps input at 256 KiB. There are at most 100 operations per import, a structure depth of 32 and 20,000 JSON nodes, with additional bounds on field/body sizes, folders, recursion and references. Sanitized preview records are scoped to the current human, project and selected Environment, expire after 30 minutes while unapplied, and are limited to 50 outstanding previews per actor/project. Raw input text is not retained by the preview record. Applied receipts preserve version-bound idempotency; expiry/revocation or conflicting context is not bypassed.

The native Check created by import disables automatic redirects and saved project authentication by default. Review authentication/target separately. Optional sequential Suite creation preserves selected order with no guessed mappings; add actual typed captures/mappings explicitly if there are dependencies.

## Safety boundary

Import is a parser and plan authoring operation. It must not open a shell, invoke cURL, download remote file/schema references, send requests to targets, execute imported scripts or silently expand permissions. Recognized credential literals and intentionally sensitive inputs are converted to references before durable import metadata or AI context. This is a conservative static sanitizer, not a general-purpose forensic DLP/PII scanner: supply only authorized, sanitized descriptions and avoid arbitrary real client data in request examples. Missing authorization, policy or input is not a passing Check.

See [migration limitations](api-migration-limitations.md) before importing a large collection/specification. The documented implemented parser limits and any reduced format features are narrow by design; [release notes](release/v0.7.0/release-notes.md) distinguish measured results from planned coverage.
