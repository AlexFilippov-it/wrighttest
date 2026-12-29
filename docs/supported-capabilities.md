# Supported features and runner boundaries (v1.0.1)

This matrix describes the available workflows and their limits in WrightTest v1.0.1. Use it to choose the appropriate runner, execution mode and integration.

| Feature | Ordinary authenticated UI / manual | Isolated/private or scoped native execution | Automation / constraints |
|---|---|---|---|
| Browser recording and saved steps | Visual editor/recorder; manual Check | Existing approved isolated runner for supported typed actions | Scoped CI/schedule requires eligible saved revision, exact target and permission |
| AI Workspace / Smart Discovery | Typed draft and review; no environment needed for requirements-only drafts | Live Discovery needs enabled isolated runtime + explicit target Scope; authenticated private discovery limited to permitted existing Check/state | Human authoring approval; no LLM on saved Run/monitor tick. Unverified locators stay unverified. |
| Locator repair | Targeted evidence-based proposal and explicit approval | Compatible observed element; no arbitrary script or mutation replay | No weakening assertions, automatic repair of unknown target or blind rerun |
| HTTP/API and SQL | Native HTTP methods/status/business assertions; bound SQL and logical connections | Exact target & pinned private execution permission, least privilege read-only SQL by default | Native typed Suite handoff. Mutations only specifically authorized synthetic one-shot; no recurrence. |
| API import / contracts | Bounded static cURL/Postman v2.1/OpenAPI 3.0/3.1, JSON Schema and observed network draft | Import preview never executes; native eligible HTTP Check runs separately | No arbitrary shell/Postman scripts, remote schema dereference, full OAuth/multipart, raw HAR, automatic write replay or complete schema coverage |
| Visual compare | Direct human eligible ordinary capture + Owner-approved immutable reference | Narrow v0.9 matching pinned renderer, environment, prefix, profile, family/version/hash through approved isolated execution; metrics only | Native read-only CLI/recurring on compatible reference, no auto approval/PNG fallback. Existing unbound/private reference denied. |
| Accessibility | Local axe, actual document/region, explicitly selected rules/impacts | Eligible approved isolated Browser, safe structured metadata | Native scoped read-only CI/schedule; incomplete/error explicit, not WCAG certification; frame/closed-shadow limits |
| File upload/download | Single registered synthetic asset; exact separate write approval; real event/filename/size/hash | Denied in protected/isolated and scoped CI/recurring paths; no ordinary fallback | No arbitrary local files, raw download persistence/export, recurring mutation, multipart-import expansion |
| Failure intelligence | Compatible native group/last PASS, potentially-flaky sample, acknowledged/resolved workflow | Same scoped safe metadata | Does not change historical verdict or automatically retry/quarantine |
| Synthetic monitoring | Existing read-only schedule/monitor, bounded observation coverage and incidents | Approved native target/rules, valid permission, no replay of stale outcomes | No SLA guarantee, no AI calls, no recurring write; scope revoke stops new target requests |
| Alerts and issue tracking (experimental) | Owner-managed destinations, explicit issue preview/create/link | Separate egress consent, exact destination revision; safe structured payload | Preview integrations; verify the destination before use. Ambiguous result UNKNOWN; no blind retry or auto close |
| Passive Security | Owner-approved scoped observations, offline rules and finding review | Bounded safe metadata, no active scanner | No automatic vulnerability confirmation; read-only Security MCP separate credential/profile |
| MCP | Local stdio adapter for ordinary permitted workflows | Distinct read-only Security credential has only two tools; no direct DB, artifact or provider-management access | Scoped CI token is not an MCP credential; no public remote MCP endpoint |
| Reports and evidence | Actual step outcomes, eligible scoped UI pictures/trace | Only allowed structured data; protected raw evidence not available | Native CLI/JUnit/Allure, 0 success/1 assertion fail/2 infrastructure/policy/3 local usage. No fabricated report for pre-run deny. |

### Deployment and evidence limits

- Use matching Docker Compose application images and optional isolated Browser/gateway images. Check the registry manifests for architecture availability.
- Role checks, credential encryption and artifact provenance reduce risk under trusted server/storage/operator assumptions. Artifact restore/relocation may deliberately quarantine formerly approved raw files if identity changes; preserve archive integrity without bypassing provenance. They are not exhaustive security certification. Never give raw sensitive data to AI, CI, issues, logs or unauthorized connectors.
- Notification and issue integrations are in preview. Verify actual delivery or issue creation for your configured destination before relying on it.

More: [Installation](installation.md), [AI Workspace](ai-workspace.md), [CI/CD](ci-execution.md), [Security](security.md), [Visual runner matrix](continuous-quality.md), [API migration limits](api-migration-limitations.md), [Monitoring](synthetic-monitoring.md), [Known limitations](release/known-limitations.md).
