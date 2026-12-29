# AI Workspace

AI Workspace is a natural-language QA assistant within WrightTest. It uses the same durable projects, Checks, environments, Suites, schedules and run history as the visual editor. A conversation is not a successful test: review the generated steps, approve the actual operation and inspect real Run Results.

[Quick Start](quick-start.md) · [Supported capabilities](supported-capabilities.md) · [Product Tour](product-tour.md) · [AI provider details](ai-providers.md) · [Passive Security](security-analysis.md) · [External MCP](mcp-server.md)

## 1. Configure an AI provider

1. Sign in as a **system administrator**. Open **System → AI Providers → Add provider**.
2. Select **Ollama**, **LM Studio**, or **Custom API**. Supply the actual OpenAI-compatible base URL (usually ending in `/v1`), a display name and model ID. An API key is optional for local servers. Enter a key only in the dedicated field.
3. Save. The **Models** action requests the saved provider's model list; if unsupported, enter the ID manually. **Test connection** makes a small generic request to the saved model without project context. These actions are explicit and may incur usage.
4. Save a **Default model** for modules without an override. A project Owner can choose an available model override under **Security → Settings** or inherit the system default; a saved override takes precedence over changes to the default. The project-scoped Workspace also allows selecting a configured provider. There is no silent fallback to another destination on failure.
5. Verify the provider/model/destination displayed in the Workspace before sending project context.

The backend, not your browser, calls the provider. A loopback URL refers to the backend host/container. To connect a host model from Docker, configure a reachable explicitly approved private IPv4 address or HTTPS endpoint; do not broaden network policy. Public destinations require HTTPS, pinned DNS and normal TLS verification. Plain HTTP is limited to explicit loopback/private IPv4 settings; public plaintext, redirects, URL credentials, and link-local/metadata addresses are rejected. The presets are connection templates, not bundled model runtimes.

The provider key is write-only and encrypted using a key derived from `DATABASE_CREDENTIALS_ENCRYPTION_KEY`. Keep that deployment key backed up securely; do not include credentials in a prompt, screenshot or exported file. An administrator can set timeout and output-token limits. See [provider configuration](ai-providers.md) for precise restrictions.

## 2. Start a conversation and review drafts

Open **AI Workspace** from the app navigation. You may start without a project, create or select one, and prepare a Browser Check from known requirements even before selecting an environment. A draft based on human-provided labels or URLs is **unverified** until observed and run.

Example prompts for a disposable QA application:

> Create a project called Demo Store. Create a Browser Check that searches for “API Router” using the search field labelled “Search applications” and verifies the matching application is visible.

> Extend the existing Check to open the matching application and verify its name, description and website link. Keep all existing assertions unchanged.

Supply exact expected URLs/text when known. Relative URLs require an explicit base URL before execution. Use the current Check selector to continue editing rather than accidentally creating another Check. The Workspace can answer a question without a planned mutation, show saved steps, or propose a targeted edit. It does not silently convert conversation text into a Run.

**Review separately:** model context consent identifies the destination and current context; the subsequent plan approval identifies the native action. Saving a plan, running a Check and activating a schedule are different operations. Remembered consent is bounded to that dialogue and its approved context/provider revision; it can be revoked. Stale or changed plans are rejected. The operator remains responsible for target permissions and for any intentional side effects.

## 3. Browser exploration and execution

A Check draft and an environment's base URL do not grant network access. To inspect a real target:

- Select or create the environment, then let its Owner explicitly configure **Security → Settings** with exact authorized origins, an expiration and appropriate request budgets. Security collection is a separate opt-in.
- For external Browser discovery, the Owner must also configure the **Browser Isolation** policy and the operator must have enabled the optional isolated runtime. Approve only the primary origin and any necessary read-only dependencies, with a bounded lifetime and budget. Do not approve arbitrary target traffic.
- Review the bounded exploration request. Public Discovery observes a clean unauthenticated page through the approved runtime. The explicitly approved private authenticated path can reuse saved state only for an existing Check with available authentication and exact Owner/operator grants; the provider receives only user-mentioned safe labels. Both build a compact semantic candidate map and verify visible unique targets and scope. Candidate IDs and transient references are not stored as permanent locators.
- Review the resulting Check. Only a separate confirmation saves and/or executes it through the ordinary runner path with its network and role guards. Inspect the Run and verify the literal business assertions.

WrightTest includes an **optional isolated-browser Compose profile**, OFF by default. It uses two dedicated services without requiring host-side Node, a Docker CLI in the backend, or a mounted Docker socket. Follow the [installation procedure and native Compose/CI release gate](installation.md#optional-isolated-browser-profile) and [runtime guide](../backend/isolated-browser/README.md). The browser has no external network interface and reaches allowed HTTPS origins through a dedicated trusted gateway. v0.6.0 supports explicitly operator-pinned private origins only with the additional Owner-approved [private environment grant](private-environments.md); saved authentication and discovery require explicit consent, and secrets are never included in the model context. Project Owners still explicitly approve scope, origins and budgets; the normal per-request guard independently enforces method and target rules. No approved runtime, expired policy, unavailable gateway or failed sandbox verification means fail closed, not fallback to unisolated external execution. The mixed-platform local acceptance does not establish support on every Docker host.

Use only infrastructure you own or are authorized to test. Read-only discovery permits bounded GET/HEAD/OPTIONS; known mutation patterns/terminal actions are blocked or deferred to a separately approved Check. HTTP method alone cannot establish that an arbitrary application never mutates state. Cross-origin frames, saved authentication during discovery, arbitrary scripts and unknown writes are not general supported workflows. If an element cannot be confirmed uniquely, provide clarification or use the manual editor.

## 4. Browser + API + SQL workflows

The typed planner separates complex requirements into bounded sections. Specify your test application, method, expected status/JSON values, variable capture and read-only database assertion. Configure database connections and grant minimal database privileges in advance. The model cannot create access or invent credentials.

For an isolated test store, a supported workflow may consist of:

1. Browser Check: verify the listed product and price; with separate approval for a test-only mutation, add to cart and submit a test order.
2. HTTP Check: call the approved API and capture an actual response identifier into a typed runtime variable.
3. Parameterized SQL Check: use that variable to confirm the order exists through a permitted read-only connection.
4. Group the existing Checks into a sequential Suite and review its handoff. Confirm execution separately.

Review each section, dependency, assertion, capture and actual Run. A generated schedule is initially disabled where that workflow requires explicit activation; do not enable a recurring mutating test just because it was planned. The controlled one-shot read-only scheduling path has local targeted acceptance, not proof of all restart/timezone/scheduler combinations. v0.6.0 adds explicit [read-only recurring Suite activation](recurring-execution.md), revision-bound approval and pause/revoke. Existing Suite runs do not need a model. Review the [v0.6.0 acceptance report](release/v0.6.0/acceptance.md) for the actual chat-to-schedule acceptance status. Ordinary manual suites remain available.

See [HTTP/API testing](api-testing.md), [database testing](database-testing.md), and [user guide](user-guide.md).

### Diagnose failures, prepare monitor and issue

Ask about a selected existing Check/Run, comparable last success and recurring failure observations. Safe factual evidence and plausible causes are separate; an unknown last good is not fabricated. A prepared issue or monitor plan is not permission to send or activate. Confirm exact destination, existing target, read-only eligibility, cadence and thresholds separately. No AI approval of scope/baseline or changing expected behavior to green. [Failure Intelligence](failure-intelligence.md) · [Synthetic Monitoring](synthetic-monitoring.md) · [Integrations](quality-integrations.md).

### Author Visual Quality steps

Ask to create a saved Browser quality Check or insert a specific quality step with a grounded target: compare a unique product region while masking the supplied changing timestamp; audit serious/critical accessibility violations; download and assert a separately supplied expected filename/hash; use a registered synthetic file reference and real input locator. Review the typed draft and preserve all previous business assertions. AI never approves a baseline, resolves an unknown expected hash from observation, weakens a threshold, drops a rule, launches an unapproved write or sees raw bytes/images. Ordinary-only quality authoring requires exact human-supplied safe selectors and remains explicitly UNVERIFIED until actual separate native execution. If a target is missing or ambiguous, the supported path is clarification, not a guessed selector. For baseline capture and file actions use separately approved eligible ordinary direct-human runs. Compatible isolated native visual repeat/CI/scheduling requires exact approved reference/profile and scope; no ordinary fallback or protected screenshot export. See [supported capabilities](supported-capabilities.md).

### Import a reviewed API workflow

Use **Import API Tests** to prepare a selected safe preview from an existing API description or retained Browser API observation. From the unapplied preview choose **Copy selected import details for AI Workspace** and include the exact operations/expected statuses in a plain-language authoring request. Provide actual required business values, an explicit schema choice, typed capture, and known read-only SQL alias/table where relevant. The model receives a bounded import inventory, not raw credentials or imported scripts; the backend materializes the selected request/contract rather than trusting invented endpoints. Review the native saved draft in the same project/Environment and confirm a separate authorized run.

See [API import and typed authoring](api-import.md), [JSON Schema contracts](contract-testing.md) and [Browser → API](browser-to-api.md) for supported boundaries. No new autonomous API executor, extra passive Security requests, or automatic write replay is implied. Local live-model acceptance is recorded separately.

## 5. Diagnose a failure and repair only the locator

> Investigate the failed browser Check. Determine whether the evidence is consistent with a changed locator or an application defect. Suggest a verified locator repair without modifying business assertions.

A supported evidence-based repair compares the fresh isolated failure evidence with an earlier successful semantic baseline. It proposes a unique compatible candidate only where evidence warrants it. Review the old and new locator, the failing step, and unchanged assertions. Confirm the selector-only change and separately approve a rerun of the same Check. Do not treat a suggested cause as proven until the actual rerun confirms the expected result.

Ambiguous or missing candidates, missing prior semantic evidence, stale revisions and actual assertion mismatches are not silently healed. They remain a failure or a request for clarification. No arbitrary replay of potentially mutating steps is used merely to gather V2 repair evidence. A genuine application defect must not be hidden by deleting or replacing the expected behavior.

## 6. Earlier verified workflows and current acceptance

Targeted local acceptance with a real configured GPT-6 Luna connection on isolated synthetic QA fixtures included project drafting, creation and scoped execution, incremental edits, Browser/API/SQL workflows, variable capture, Suite composition, an approved read-only schedule occurrence, passive Security and repair without weakened assertions. Smart Discovery and Smart Self-Healing were additionally tested on controlled fixtures; selected public read-only browser scenarios passed after bounded integration fixes, including two six-step Checks using the new stock Compose profile on its tested mixed-platform setup and a same-Check replay requiring no additional AI call. Earlier intent failures failed closed; one visible-text validation defect was fixed without weakening the assertion. This does **not** establish first-attempt success on every website, arbitrary authentication/payment flows, production readiness, full access-control coverage or universal model compatibility.

A later focused English-language acceptance, after a narrow intent adjustment, confirmed a four-step search Check and a separately approved follow-up that extended the same Check to eight steps while preserving all original steps and assertions. The follow-up saved the Check without an implicit rerun; an earlier vague assertion required clarification. This does not imply first-attempt success for arbitrary requests.

AI output can be incomplete, invalid or refused. Review actual evidence and correct unsupported inputs. A saved Check can be replayed without a new model call when no additional model-assisted task is requested.

For v1.0.1 and the measured December runtime baseline see [Release Notes](release/v1.0.1/release-notes.md); prior real-model successes and repeated native runs are historical evidence, not proof every prompt, site or provider works. If no approved network scope or real input is available, a draft may be created and explicitly marked unverified; never invent missing target facts.
