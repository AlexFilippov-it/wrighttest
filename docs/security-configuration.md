# Security configuration (configuration-only stage)

Local implementation, 2026-12-24. This stage is separate from the prior Stage 0 final E2E gate, which remains NOT TESTED.

> Historical configuration-only baseline. Security Core 1.2 adds explicitly opted-in passive observation and offline analysis; see [Security Core 1.2](security-core.md). Active security execution remains absent.

## Data and access

`SecurityConfiguration` is keyed by `(projectId, environmentId)`. A compound foreign key references the existing Environment with the same project ID, and the settings lifecycle follows that environment; the additive migration does not backfill or enable existing environments. Each save records the updating actor and a monotone revision. No separate Project, Check, Environment or worker is introduced.

GET and PUT `/projects/:projectId/security/environments/:environmentId` are available to centrally verified human login sessions. GET requires active project membership (Owner, Editor or Viewer). PUT additionally requires Owner, with authorization and write in the same transaction. Both routes require project/environment association and deny API-token sessions. Responses use private no-store caching. The response includes projectId, environmentId, enabled, origins, expiresAt, limits and updatedAt. PUT accepts only enabled, origins, expiresAt and limits. New configurations default off. Existing settings expire by date; changing the enabled policy requires a future expiry. Disabled drafts may be saved. No target is resolved or contacted by either route.

## Limits

| Field | Default | Upper limit |
|---|---:|---:|
| Project concurrency | 1 | 4 |
| Origin concurrency | 1 | 2 |
| Project requests/minute | 10 | 120 |
| Origin requests/minute | 5 | 60 |
| Request budget | 20 | 200 |
| Run timeout (ms) | 60,000 | 300,000 |
| Request timeout (ms) | 5,000 | 30,000 |

All are positive integers. The backend reuses the Stage 0 origin parser, owner guard and scope limit bounds; database constraints also enforce the scalar bounds and relationship constraints. UI validation is convenience, not authorization. Expiry is stored in UTC. These limits are declarative only: no dispatcher, rate limiter, new network behavior, security run, endpoint discovery, AI integration or MCP tool is implemented.

## Deployment and next gate

Apply the additive migration only through the usual controlled deployment process. Production and the existing working database were not migrated during this local implementation. A future executor must enforce current stored policy, expiration, runtime shared budgets, cancellation, transport restrictions and authorization at every relevant boundary. This configuration stage does not waive the earlier NOT TESTED E2E gate.

## Security configuration — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Migration and schema | PASS | 26/26 migrations applied to a newly created disposable PostgreSQL cluster; no working DB migration/seed. Prisma generation and backend TypeScript passed. |
| Scope and configuration validation | PASS | 10/10 focused pure tests (4 new configuration tests, 6 existing scope tests). |
| API persistence and permissions | PASS | 1/1 synthetic Fastify-inject integration test with real isolated PostgreSQL and signed-JWT fixture middleware. Default GET has no writes; canonical origins, expiry, enable/disable, revision, owner-only update, Editor/Viewer read-only, pending/foreign/token denial, cross-environment and DB constraints, role downgrade. This does not constitute live-server authentication or comprehensive E2E coverage. |
| UI | PASS | 4/4 frontend unit tests and isolated browser with mocked API. Owner validation/error/success, Editor/Viewer read-only, expired, empty/failed states; desktop 1440, tablet 768, mobile 390 without horizontal overflow. No real backend E2E. |
| Ordinary Check | PASS | Independent migrated stand: backend and health/db healthy; one loopback synthetic HTTP Check 1/1 PASS, 1000 ms, no failed/skipped. Private temporary resources cleaned. |
| Types and localization | PASS | Backend/frontend tsc, i18n (1436 EN/RU messages), git diff --check. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated, bypassed, or reclassified. No full regression; no network Security execution. |

**Decision:** scoped configuration-only implementation complete locally. This is not a production or broad security release approval. No commit, push, deployment, dependency addition or production change.
