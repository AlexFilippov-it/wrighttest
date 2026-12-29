# User Guide

## Create a Browser Check

Create a project, open **Checks**, then **New Check**. Set a start URL and add steps such as Navigate, Fill, Click and assertions. Use **Start recording** to record interactions in the headed browser. Save and run the Check; inspect each step in Run Results.

## Continuous Quality (v0.9.0 candidate)

Use the existing project Run and Schedule workflow to investigate compatible failures and approve read-only monitoring. Review [failure groups](failure-intelligence.md), [synthetic observations/coverage](synthetic-monitoring.md), [delivery/issue workflow](quality-integrations.md) and [runner capabilities](continuous-quality.md).

## Browser quality steps (v0.8.0 candidate)

Choose an eligible Environment, then add a native Compare screenshot, Accessibility audit, Upload file or Download and assert step. Review [runner capabilities](visual-quality.md), [baseline approval](visual-regression.md), [accessibility verdicts](accessibility-testing.md) and [synthetic file workflow](browser-file-testing.md). Baseline approval and mutation authorization are independent; unsupported and missing evidence never imply success.

## HTTP/API Checks

Add an **HTTP Request** step to a normal Check and configure its method, URL, query parameters, headers, body, authentication and timeout. Use `{{VARIABLE}}` references in supported fields. Add response assertions for status, response time, headers, JSON or text; capture a response value for later steps. HTTP 4xx/5xx responses are evaluated by the configured assertions rather than automatically failing the step. Credentials and captured secret values are redacted in results. Requests are subject to the server-side outbound destination policy; private/VPC targets require administrator-configured exact-host allowlisting. Never put credentials in URL query parameters.

## Generate and reuse test data

Add a Generate Test Data step, select a supported generator and save its output under a variable name. Reference it in later steps as `{{VARIABLE_NAME}}`. Runtime values are scoped to the run.

Variable resolution follows this precedence: Runtime → Run Input → Test Data → Environment → Project. Captures preserve supported value types and secret metadata. Runtime captures do not automatically become Project Variables.

## Capture values

Use Browser, SQL or HTTP capture configuration to save an observed value. Later steps can use it through the same variable syntax. Secret metadata is retained and values are masked in results.

## Shared Blocks

Shared Blocks are versioned, reusable groups of Check steps scoped to a project. Open **Shared Blocks** in the project navigation to create a block, add supported steps, and give it a name and optional description. In a Check, choose **Insert Shared Block** and select the block. The reference appears as one step in the editor; when the Check runs, WrightTest expands the referenced steps in order. Reordering the reference moves the whole block. Nested Shared Blocks are not supported.

The library shows how many unique Checks use each block and, separately, how many times it is inserted. Open the usage list to find affected Checks. Editing a block creates a new version; the version history can restore an earlier version. A block cannot be deleted while any Check references it. Detach a reference in the Check editor to replace it with a copy of its steps; those copied steps no longer follow later block edits.

Shared Blocks are project-scoped. Owners and Editors can create or modify them; Viewers can inspect them. A referenced block must belong to the same project as the Check. The runner records the expanded steps and block group metadata in the run snapshot.

## SQL Testing

Create a project Database Connection with the least-privilege database account. Select Read Only unless writes are essential. Add an SQL step with named bound parameters; avoid embedding credentials or user-controlled SQL fragments.

SQL steps run in the existing Check worker and share the Check's variable context with HTTP and Browser steps. Database passwords are encrypted at rest and are not returned by the API or MCP. Use disposable or staging databases for write-capable checks.

## Sequential Suites and handoff

Set a Suite to Sequential, order its Checks, and configure explicit output-to-input mappings. Select a data case for each data-driven Check. A failed Check stops later Checks by default. Runtime handoff belongs to one Suite Run and does not create Project Variables.

Only explicitly mapped outputs are passed to the next Check. Secret metadata follows a value across the handoff; values remain masked in ordinary results. Independent Suites retain their existing independent execution behavior.

## Run Results

Use the Runs section for individual and Suite Run history. Open a result to inspect step status, duration, assertions, safe HTTP/SQL metadata, captured variable provenance, screenshots and the Playwright trace when available. Secret values are masked; Suite Run result pages show ordered child Checks and handoff metadata without disclosing secret contents.

## Schedules

Create a project schedule for a Check or Suite and choose its cron/timezone configuration. Confirm the target is safe to execute unattended and use test data that can be repeated without damaging real data.

## MCP integration

Configure a personal API token, then connect the stdio server using the instructions in [MCP Server](mcp-server.md). MCP uses the same project permissions as the UI/API. Do not provide page content with secrets to an AI client unless authorized.
