# Security Guide

Use this as the deployment/permission guide for the v1.0.0 GA candidate. Independent risk-oriented review and actual findings are recorded separately in [Release Notes](release/v1.0.0/release-notes.md). This guide does not itself certify all configurations or approve publication. [Supported capabilities](supported-capabilities.md).

## Deployment secrets

Set unique `JWT_SECRET`, `ADMIN_PASSWORD`, `POSTGRES_PASSWORD`, and `DATABASE_CREDENTIALS_ENCRYPTION_KEY` before production startup. The database encryption key is 32 bytes represented as 64 hex characters. Do not commit `.env`, include secrets in issue reports, or reuse CI/demo credentials. Configure `WEBHOOK_SECRET` only when webhook triggers are needed; the endpoint fails closed if it is missing or weak.

## Access control

Project operations enforce role checks in the backend. Security Gate 1 fixed a confirmed IDOR in Check import and added regression coverage: an Owner or Editor can import, while Viewer, cross-project and revoked-member requests are denied before writes. The earlier Stage 0 role matrix was PARTIAL; consolidated review must record actual API/MCP authorization coverage and remaining limits. Source inventory is not equivalent to runtime testing of every role combination. Do not treat this guide as a full RBAC/IDOR sign-off. Use individual accounts and least privilege. API tokens act as their owning user, are stored hashed, and should be expired and revoked when no longer needed. Do not share administrator tokens with integrations.

## Project Security configuration and passive inventory

In the project menu, open **Security** and choose an existing environment. Settings are saved separately for each project/environment pair. The default is disabled; no existing environment is opted in by migration. A signed-in Owner may save a policy; other active signed-in project members may view this configuration only. API tokens, including those owned by an Owner, cannot read or change it, and no new MCP tool is exposed. Actor identity and revision are recorded with each saved configuration. This read permission does not grant access to any future Security findings.

An enabled configuration requires at least one exact HTTP(S) origin (up to 32 unique origins) and a future UTC expiration. Paths, wildcards, credentials, query strings and fragments are not accepted. The UI distinguishes disabled, configured and expired states. The origin-level concurrency/rate and request timeout must not exceed the corresponding project/run limit. The validated defaults and caps are documented in [Security configuration](security-configuration.md).

**Configuration is not execution.** Saving/enabling a policy does not resolve or contact an origin, start a job or modify any existing network allowlist. A separate `collectTraffic` switch (off by default) enables bounded passive metadata collection from already-running ordinary Checks within the current exact origin scope, and the Security page analyzes those stored observations offline. No active Security executor or active vulnerability discovery is implemented. The separate built-in AI Assistant and read-only Security MCP use previously collected passive context; see the current [Passive Security Analysis guide](security-analysis.md). Future execution must still implement every independent transport and authorization requirement from [the Stage 0 contract](security-scope-stage0.md); stored approval alone is not permission to connect. See [Security Core 1.2](security-core.md) for capture, privacy and rule limitations.

## Security MVP user workflow

See [the current Security MVP guide](security-mvp-guide.md) for exact configured session-cookie names, optional negotiated TLS metadata, 20 passive rules and the local demo. Raw certificate/cookie payloads are not retained, and unavailable data is not inferred.

## Security Dashboard and finding lifecycle

See [Security Dashboard](security-dashboard.md) for the read-only overview and finding lifecycle. Findings are not automatically confirmed vulnerabilities; a human Owner records review decisions, and successful later rechecks are separate from explicit closure. No active security execution is enabled.

## AI Assistant and restricted MCP

See [Security AI Assistant](security-ai.md). The separate expiring Security credential can read only the two scoped context endpoints. Context is minimized; plan application requires human review and remains offline. Never include a token in a model prompt. No external model or active security execution is enabled automatically.

## HTTP and database network access

HTTP Request steps accept HTTP/HTTPS only and block loopback, link-local, metadata, private and reserved network destinations by default. DNS answers and redirects are revalidated and the selected address is pinned. Trusted private destinations require an administrator-managed exact-host allowlist; do not add broad wildcards.

SQL connections use configured providers and named bound parameters. Prefer Read Only mode and a database account with minimal grants. Read Only transaction enforcement complements SQL validation; it is not a substitute for database-side least privilege.

## Secrets and artifacts

Stored database credentials and declared project-variable secrets are encrypted. Secret project-variable management, saved authentication management, and project membership changes require the appropriate signed-in app role; an API token may not exercise those permissions, even if its owner has them. Never put real credentials in literal steps, test data, descriptions, URLs, or object names. Use declared secrets and test accounts.

Run details omit raw snapshots, storage state and filesystem paths. Viewers and API-token callers do not receive project/environment variable values through run results; application Editors/Owners still see ordinary authorized results. The worker masks known input, runtime and saved-authentication values in persisted diagnostics without changing the values available to authorized downstream Suite steps. Exact-value matching and credential-field heuristics are not general detection of transformed, truncated, or unknown sensitive data. Use synthetic data with narrowly scoped test credentials, and treat Check authors and application operators as trusted for the systems they can exercise.

The worker does not create screenshots or traces for identifiable secret-bearing or saved-authentication runs. After a new ordinary artifact is finalized, the trusted producer atomically writes a versioned positive provenance sidecar, binding classification, project, run, artifact kind and file identity (and screenshot slot where applicable). Artifacts without matching provenance are archived (quarantined) by default; their files and run history remain untouched. Existing sensitive-artifact restrictions take precedence. No backfill based on date/current Check settings and no automatic or public dequarantine operation exist.

A signed-in web session can obtain a five-minute v3 scoped ticket for an individually verified ordinary artifact. V1/v2 links are invalid. At redemption the backend rechecks current role/project, the specific proof and the identity of the actual open file descriptor. API tokens cannot obtain or honor artifact URLs; MCP returns only safe availability/status/count metadata. Mixed results may still show independently verified ordinary artifacts. The active validation subprocess does not currently produce traces; any returned validation file without matching trusted creation-time proof is archived, not automatically marked safe. UI status distinguishes archived artifacts from ordinary results. Marker write/read failure or file replacement results in quarantine and does not change the Check outcome.

A ticket is still a bearer link for its remaining lifetime: do not copy it to logs, prompts, other people, or public reports. Keep artifacts and their sidecars private; copying/restoring files can change their identity and intentionally quarantine them. Do not generate or edit sidecars to unlock historical files. Consider any restoration only through a separately designed audited review process; never automatically release sensitive or unverified files. Classification means eligibility under the known-artifact policy, not proof that arbitrary target content has no sensitive data. This protection assumes the server producer and artifact storage are trusted.

The app request logger and bundled frontend proxy omit query strings from their access logs. Configure any additional proxies, browser capture tools and log collectors separately; do not capture raw `ticket` or `trace` query strings, Authorization headers, cookies, or body data.

## Compose exposure

Compose binds PostgreSQL, Redis, VNC and noVNC host ports to `127.0.0.1` by default. Do not publish those ports directly to the Internet. Put a TLS reverse proxy in front of the frontend/backend and forward only required paths. Keep Docker socket access and volumes restricted to trusted operators.

## Logging and operations

Do not log API tokens, passwords, cookies, authorization headers or raw sensitive request/response bodies. Keep backups encrypted and access-controlled. The 2026-11-09 production dependency audit recorded three Moderate advisories and no High advisories through `@fastify/static` → `glob`/`minimatch`; this is a dated result, not a live audit. See the [release audit](release/release-readiness-audit.md) for the recorded disposition and runtime constraint.

## Built-in AI Providers (Stage 6)

See [AI Providers](ai-providers.md) for shared provider configuration, confirmation and cancellation, safe execution boundaries, and the synthetic local walkthrough. Existing manual context export and read-only MCP remain separate.

## Native execution, file operations and integration egress

Use separate least-privilege scoped credentials and explicit approvals: ordinary personal MCP token, Security-read token and revision-bound CI execution token are not interchangeable. Revoke expired/unneeded credentials; a current role/scope revision is checked before job execution. For ambiguous mutation outcomes, do not replay blindly. Repeated read-only monitoring requires separate activation, and no recurring file operation or arbitrary mutation is supported. A permission-denied request or unavailable isolated runtime remains error/unknown, not a green Check.

Registered Browser fixtures are bounded synthetic text/CSV/JSON, project/environment scoped; no arbitrary host path, URL, symlink or raw file export. Download assertions verify completed event, permitted filename, size and optional hash; raw body is not retained and MIME not verified unless actually supported. Protected/CI/recurring file operations fail closed; compatible isolated visual comparison returns safe metrics only, not protected PNG. See [file testing](browser-file-testing.md) and [runner matrix](supported-capabilities.md).

Connector configuration is write-only/secret-managed and separately approved by Owner. Use exact operator webhook/SMTP allowlists, provider-specific destinations, pinned addresses, TLS and redirect denial; no arbitrary egress from model text or user-controlled URL. Signed HMAC event identity supports receiver deduplication; timeout after possible delivery is UNKNOWN, not permission to re-send. Review outbound safe payload before manual issue creation; no raw request/response secrets, protected artifacts or private URLs. Real provider services require separate test authorization. See [Integrations](quality-integrations.md).
