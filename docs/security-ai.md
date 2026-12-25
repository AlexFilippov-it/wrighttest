# Security AI Assistant + MCP (Stage 3)

> Stage 4 extends the existing catalog to 20 rules and adds JSON downloads/configuration examples and full rule localization. See [current MVP guide](security-mvp-guide.md). The Stage 3 acceptance remains historical.

No model is embedded, and no data is sent to any external AI provider automatically. The application adds a fifth **AI Assistant** tab to the existing Overview / Endpoints / Findings / Settings. Users explicitly preview or copy bounded context, can connect a trusted external client using its separate Security credential, and review and select items from an imported JSON recommendation plan.

## Access boundary

The Owner explicitly creates and revokes a `SECURITY_READ` token (`wts_` prefix), bound to one project and environment, with 1–30 day expiry, max 10 active in that environment. Raw secret shown once; hash stored with metadata. The existing ordinary `wtm_` profile remains separate and unchanged in capabilities. Server authentication checks the DB profile, exact allowed GET route templates and project/environment IDs, active current membership, revocation and expiry. Context routes also recheck access in their read transaction. No Security token can write, access the ordinary API as an authenticated token, run Checks or browser, manage scope or findings, retrieve artifacts, or apply a plan. The MCP registry auto-detects `wts_` and registers only the two Security tools; explicit mismatched/unknown profiles fail closed. No client tool launches requests against a target. MCP only reads the configured WrightTest backend, does not follow redirects, validates a positive bounded schema, has a 1 MiB streamed response cap and fixed errors. Existing ordinary 32 tools are not changed.

A signed-in Owner, Editor or Viewer with active project membership can preview/copy the safe context; Owner creates/revokes tokens, Owner/Editor may confirm and apply an offline plan. No AI token, ordinary API token, or Viewer can execute it. The user must decide what data an external client receives and protect credentials separately.

## Context and privacy

`get_security_context` provides 25 endpoints by default/up to 50 per page, selected project/environment IDs, active scope/origins/expiry, current static catalog, latest per-rule outcomes and coverage totals, finding status/counts and fixed limitations. Out-of-scope entries are counted but not exported; when inactive the endpoint context is empty. `get_security_details` filters up to 20 selected endpoint IDs and optional known rule IDs, with a sample of at most 10 recent stored results per endpoint. There is no full history dump. Model-visible paths are generalized again using only a fixed safe vocabulary and placeholders, including user-authored route names, and refer to endpoint IDs for disambiguation. No project/Check/user names, tokens, cookies, raw bodies, raw header values, query secret parameters or artifact content/links are exported. Explicit approved origin names are part of the scope and can be sensitive; share the context only with an authorized AI client. MCP output uses static rule descriptions/remediation instead of arbitrary server text, fixed codes/booleans/counts/timestamps, and marks data untrusted; it is not permission to act. Missing observations or partial history are never evidence of secure or insecure behavior.

## Import and apply a plan

The imported plan is an untrusted local JSON draft, up to 64 KiB, containing no targets or execution commands. Example shape (placeholder IDs):

```json
{"items":[{"endpointId":"<existing-id>","ruleIds":["<existing-rule-id>"],"priority":"LOW","rationale":"<reason>"}],"additionalObservations":[]}
```

Up to 20 distinct existing endpoints and at most 15 known rules per item; priority LOW/MEDIUM/HIGH is a suggestion, not finding severity. Rationale and additional-observation strings are bounded and presented as plain text, never executed or sent to the backend. The user can edit choices and reasons, select items and confirm explicitly. Only selected endpoint/rule IDs go to `/ai/apply`; the backend strictly validates the payload and scope (active, unexpired, exact origins and current IDs) in the transaction, rejects unsupported fields, and reuses the existing passive offline result/finding pipeline, filtering exactly the selected rules. It does not result in ordinary Check creation or execution, new targets, changes to scope, human confirmation or risk acceptance. Links lead back to existing result history; further human review remains required.

Connection instructions: [MCP server](mcp-server.md#security-read-only-profile-security-stage-3). A trusted external model is optional and receives data only through a user-initiated connection or copy. No prior blocked E2E is repeated.

## Security AI + MCP — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Additive scoped-token migration | PASS | 29/29 migrations applied to newly created isolated PostgreSQL, including profile and composite environment association; no working DB migration/seed. |
| Token, AI context, apply and isolation | PASS | 5/5 focused serial tests (2 new AI/token/plan pure/API, existing passive Core API and Dashboard pure/API), no skips. Synthetic Fastify-inject fixtures exercise the actual shared token authenticator: scoped wts_ only exact context/details GET, denies HEAD/public/general/writes/wrong scope/expired/revoked/removed membership; wtm_ unchanged ordinary and cannot access AI/profile. Owner-only issue/list/revoke, 1–30 days, one-time raw value and stored hash, strict human Owner/Editor plan applies exact rule IDs. Positive schema masks authored unknown path and excludes Check/run/actor identities/out-of-scope details. Fixed ordinary token listing predicate verified; wts_ diagnostic masking added. No live target. |
| MCP ordinary and Security profiles | PASS | 26/26 MCP tests (8 new incl stdio), no skips. Actual MCP SDK stdio handshake with a synthetic local mock API: context received through restricted profile, exactly two tools, no ordinary tools. Mock tests verify exact GET-only calls, scope/pagination/schema, safe output/remediation, error and credential masking; ordinary registry retains 32. Not a real paid AI-model run or live backend E2E. |
| AI Assistant interface and plan review | PASS | 3/3 frontend unit; isolated mock-browser Owner/Viewer path, explicit context preview and copy, synthetic token creation/revocation, imported plan unselected by default, human confirm submits only endpoint/rule IDs, offline result display, Viewer no mutation controls; mobile 390 no document overflow. No real token or external provider accessed. |
| Types and localization | PASS | Backend/frontend/MCP tsc, i18n (1659 EN/RU messages), launcher shell syntax and git diff --check. Keychain instructions use separate service; actual user Keychain was not read/modified. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated, bypassed, or reclassified. No complete Stage 0 regression. |

**Decision:** scoped AI Assistant and read-only MCP implementation complete locally. No embedded model, automatic external communication, active execution, new dependency, production change, commit, push or deploy. A model's analysis quality was not assessed against a real paid model; the structured context, passive-plan contract and restrictions were validated with synthetic data.
