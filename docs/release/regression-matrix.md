# Release Regression Matrix

Run date: 2026-11-09. Phase 8.2 evidence is labeled as historical where applicable. Current Phase 8.3 reruns are identified explicitly. Test infrastructure was disposable and isolated from the working DB and user-owned containers.

| Area | Command / scenario | Result | Evidence / limits |
|---|---|---|---|
| Backend | `npx tsc --noEmit -p backend/tsconfig.json` | PASS | Node 20.20.0; exit 0 after HTTP pinned-DNS lookup fix. |
| Frontend | `npx tsc --noEmit -p frontend/tsconfig.json`; `npm run build -w frontend` | PASS | TypeScript passed; production build passed with the known large-chunk warning. |
| E2E typing | `npm run test:e2e:typecheck` | PASS | Passed after current project/localization smoke edits. |
| i18n | `npm run i18n:check` | PASS | 1,334 English/Russian messages, interpolation and UI literal scan. |
| Prisma | `npx prisma validate --config backend/prisma.config.ts`; isolated `prisma migrate deploy` | PASS | Schema valid; 24 migrations ran on a unique disposable PostgreSQL database. Working local DB was not migrated. |
| Backend unit | `npm run test:unit -w backend` | PASS with skips | 99 passed, 0 failed, 3 skipped on isolated PostgreSQL. The 3 skipped cases are mixed worker/provider integrations covered only partially by separate provider tests. |
| PostgreSQL / MySQL | `node --test` provider integration via disposable PostgreSQL 16 and MySQL 8.4 | PASS | 2/2 provider cases passed, including SELECT/write, bound parameters, captures/assertions, redaction, invalid credentials, SSL/timeout and read-only enforcement. No production DB was used. |
| HTTP request | `tsx --test backend/tests/http-request.test.ts` | PASS | Node single-address and `all:true` DNS lookup overloads pass; HTTP capture/assertion, secret redaction, missing variables and URL policy tests passed (7/7 at direct run). |
| HTTP + SQL / schedule | `npm run test:e2e:isolated:integration -- e2e/tests/integration/api-testing.integration.spec.ts` | PASS | 1 integration test passed for existing HTTP-to-SQL and HTTP schedule workflow. This is not the full mixed Browser/SQL/HTTP workflow. |
| Suite reliability | isolated Suite reliability integration | PASS | 4 tests passed for existing retry/idempotency, cancellation, parallel isolation and Independent behavior. Does not cover every Phase 8.2 fault cut point. |
| Worker restart | isolated `suite-worker-restart.integration.spec.ts` | PASS | 2 tests passed with a separately launched worker and disposable Redis/DB. Exactly-once effects in external systems are not guaranteed. |
| Sequential / Independent | Suite integration plus Compose Sequential Suite | PARTIAL | Sequential execution, handoff, and worker-restart evidence passed. Mixed Check passed independently; the complete Independent parallel-run isolation matrix was not part of this smoke. |
| Schedules | API testing integration; isolated Compose scenario | PARTIAL | HTTP scheduled execution passed. Browser + SQL schedule matrix, repeated occurrence idempotency, scheduler restart/time-zone and delete/disable cases remain unverified. |
| Mixed Check | Generate → HTTP POST → SQL SELECT/assertion → Browser assertion → HTTP DELETE → SQL cleanup assertion | PASS | Isolated integration Check; all 7 steps passed and temporary token was absent from serialized Run Results. |
| RBAC / IDOR | Existing backend route tests, MCP tests, UI Owner/Editor/Viewer smoke | PARTIAL | Selected project/variable/database-connection/artifact and role behavior covered. No confirmed bypass in tested paths; exhaustive per-object CRUD/run/get-secret and post-removal matrix not run. |
| MCP security | MCP tests/build and tool registry inspection | PARTIAL | 16/16 MCP tests passed. 32 registered tools (23 core, 9 browser). Not every tool was tested under all four role/access states. |
| Artifact delivery smoke | Retrieve screenshot and trace from isolated Compose run; open Trace Viewer | PASS, scoped | Screenshot HTTP 200; trace byte-range HTTP 206; viewer rendered timeline/actions/screenshot. Full ticket lifecycle and authorization matrix remains unverified; do not infer it from successful retrieval. |
| Artifact security | Existing artifact-route/path unit tests and actual Chromium Trace Viewer test | PARTIAL | Prior tests cover ticket auth, cross-project denial, old URL rejection, byte ranges and path traversal/symlink. This smoke adds real Compose delivery/viewer proof, but does not rerun the full revoked-member/expired-ticket matrix. |
| Docker build | `docker compose build backend frontend novnc` | PASS | Frontend/backend/noVNC images built locally; no Docker cache cleanup. |
| Docker Compose runtime | Unique project/volumes: health, login, create project/check, run Browser + HTTP checks, run Sequential Suite, restart backend and verify persisted API access | PASS | All stated runtime steps passed on disposable project resources; the separate Final Smoke also verified screenshot and trace delivery. User-owned containers/volumes were not stopped or removed. |
| Full UI E2E | `WRIGHTTEST_E2E_KEEP_ARTIFACTS=1 npm run test:e2e:isolated` | PASS | Final isolated smoke: 19/19 passed. Covered AppShell/responsive foundation, project creation, project navigation, Check editor, Runs/details, Owner/Editor/Viewer roles, project variables, localization and routing. Earlier repeated-run failures exposed project-list synchronization flakiness and a fail-open Check Editor for a Viewer while role data was unresolved; the smoke now waits for loaded/list state, and the editor now grants write access only to confirmed OWNER/EDITOR or system admin. |
| Authentication throttling | Full UI logs and backend route config | PASS / NOT REPRODUCED | Login route remains 10 requests/5 minutes. Observed 429 came from the general global API cap during full smoke, fixed only in disposable harness with `RATE_LIMIT_MAX=1000`; no production setting was changed. |
| Security advisories | `npm audit --omit=dev` | PARTIAL | 3 Moderate, 0 High through `@fastify/static` → `glob` → `minimatch`; see audit/known limitations. |
| Git hygiene | `git diff --check`; scoped diff and secret review | PASS | Runtime E2E outputs use unique temporary directories. Existing user modifications remain in the worktree and must not be staged unintentionally. |
| GitHub Actions (Phase 8.3 checkout) | CI / Release Validation | NOT RUN | No remote workflow was triggered for that checkout. |

## Final Release Smoke (2026-11-09)

| Area | Scenario | Result | Evidence / limits |
|---|---|---|---|
| Mixed Check | Generate → HTTP POST → SQL SELECT/assertion → Browser assertion → HTTP DELETE → SQL cleanup assertion | PASS | All 7 steps passed; temporary token was not present in serialized Run Results. |
| Schedule / Suite | Schedule execution and Sequential Suite smoke | PASS | These are the requested basic paths, not a full recurrence/timezone or all-failure-policy matrix. |
| Worker restart | Terminate Suite worker during Check 2 and start replacement; exercise startup recovery | PASS, 2/2 | No duplicate completed Check; run recovered to terminal status. Does not promise exactly-once external side effects. |
| Compose artifacts | Fetch screenshot and trace; open Trace Viewer | PASS, scoped | Screenshot HTTP 200, trace byte range HTTP 206; viewer rendered timeline/actions/screenshot. Ticket lifecycle security matrix remains partial. |
| Docker Compose | Build backend/frontend/noVNC; isolated stack health and app checks | PASS | Disposable project resources removed afterward; working database and other containers untouched. |
| Security Gate 1 | Check import authorization regression | PARTIAL | Confirmed bug fixed and tested; comprehensive route/MCP matrix is an accepted known limitation, not release sign-off. |
| GitHub Actions | CI / Release Validation | NOT RUN | No remote workflow was triggered. |

## Phase 8.3 Reruns (2026-11-09)

| Area | Command / scenario | Result | Evidence / limits |
|---|---|---|---|
| Backend unit | `npm run test:unit -w backend` | PASS with skips | 99 passed, 0 failed, 3 skipped. Isolated DB name was unique to this run and migrations/seed completed. |
| Opt-in DB integrations | PostgreSQL/MySQL provider integration plus worker integration, using disposable target services and unique queue namespace | PASS, separately | Provider tests 2/2 and worker test 1/1 passed. The combined integration-flag full suite was not green: its private-target opt-in conflicts with the loopback-block unit test, and concurrent worker execution caused queue contention on an initial attempt. Serial rerun passed the worker integration and `failed-run-trace`; do not report the combined run as passing. |
| UI E2E | `npm run test:e2e:isolated` | PASS | 19/19 passed in 3.7 minutes. Unique database/backend port; includes role UI, localization, project/check navigation, refresh/history and responsive foundation checks. |
| Backend/frontend TS | `npx tsc --noEmit -p backend/tsconfig.json`; `npx tsc --noEmit -p frontend/tsconfig.json` | PASS | Both exited 0 on current checkout. |
| E2E typecheck | `npm run test:e2e:typecheck` | PASS | Exit 0. |
| MCP | `npm run build -w mcp-server`; `npm test -w mcp-server` | PASS | Build succeeded; 16/16 tests passed. Registry contains 32 tools (23 core + 9 browser), but no per-tool × role matrix was run. |
| Frontend build | `npm run build -w frontend` | PASS with warning | Vite production build succeeded; initial JS chunk remains ~1.62 MB minified. |
| i18n | `npm run i18n:check` | PASS | 1,334 English/Russian messages. |
| Prisma | `npx prisma validate --config backend/prisma.config.ts` | PASS | Current schema valid. |
| npm audit | `npm audit --omit=dev` | PARTIAL | 3 Moderate, 0 High through `@fastify/static` → `glob`/`minimatch`; no forced update. |
| Docker artifact E2E | Unique Compose screenshot/trace lifecycle, authorization, expiry, range and restart matrix | NOT RUN | Prior Phase 8.2 Compose runtime did not validate screenshot/trace retrieval. Mandatory release gate remains open. |
| Mixed Check | Generate → HTTP → SQL → Browser → HTTP cleanup in one Check | NOT RUN | Component-level evidence is not equivalent to this end-to-end scenario. |
| RBAC/MCP matrix | Per-object CRUD/run/read/export/secret checks across Owner, Editor, Viewer, other project, revoked and anonymous contexts | NOT RUN | Route review and selected tests only; no complete IDOR matrix. |
| Schedules/recovery | Browser/HTTP/SQL schedules, scheduler restart, cancellation race and recovery matrix | PARTIAL | Selected HTTP schedule and worker/Suite reliability evidence is historical; the full requested matrix was not rerun in Phase 8.3. |
| CI | GitHub Actions CI and Release Validation | NOT RUN | Push/PR not authorized; no workflow was claimed as passed. |

`NOT RUN` is an open gate, not a pass. The combined DB integration command failure is recorded separately from the passing targeted integration tests.

## GitHub release synchronization (2026-11-09)

| Area | Scenario | Result | Evidence / limits |
|---|---|---|---|
| PR #9 on main | CI and Release Validation | PASS | Both workflows completed successfully on merge commit `4123694da9515fec824715c6969114fe90acb474`: [CI](https://github.com/AlexFilippov-it/wrighttest/actions/runs/42589884288), [Release Validation](https://github.com/AlexFilippov-it/wrighttest/actions/runs/42589884141). |
| PR #8 | `.gitattributes` LF rule | MERGED | `hendricktlv`'s original commit is preserved in merge commit `1a3119b814b1ad7203da81399006423f0243492e`. PR CI passed. The PR's Release Validation failed 10 E2E smoke tests on the then-current pre-PR #9 base; that result is not counted as a pass. |
| Current main after PR #8 | CI | PASS | [CI run 42592608010](https://github.com/AlexFilippov-it/wrighttest/actions/runs/42592608010) passed on `1a3119b814b1ad7203da81399006423f0243492e`. |
| Current main after PR #8 | Release Validation | PASS | [Run 42592608099](https://github.com/AlexFilippov-it/wrighttest/actions/runs/42592608099) passed on `1a3119b814b1ad7203da81399006423f0243492e`, including E2E smoke, integration scenarios, API testing, worker restart, and Mixed Check. |
| Docker Hub | v0.4.0 image tags | PASS | Publish workflow [42598125620](https://github.com/AlexFilippov-it/wrighttest/actions/runs/42598125620) passed; Docker Hub returned HTTP 200 for tag `0.4.0` on backend, frontend, and noVNC. `latest` is also published by the workflow. |
| GitHub Release | `v0.4.0` | PUBLISHED | [WrightTest 0.4.0](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v0.4.0), tagged from `main` commit `e31db84bc60102c06bae1c8163e1fdff0098337e`; it is marked Latest by GitHub. |

## Security Gate 1 (2026-11-09)

| Area | Scenario | Result | Evidence / limits |
|---|---|---|---|
| RBAC / import IDOR | Editor allowed; Viewer denied; other-project Owner denied; removed Editor denied; no denied request created a Check | PASS | New isolated PostgreSQL Fastify integration test. Before the authorization fix, the Viewer case returned success and failed the regression. |
| Full route and role matrix | 95 backend route registrations inventoried; authorization policy reviewed by route family | PARTIAL | Inventory and the exact missing runtime cases are in `docs/release/rbac-idor-matrix.md`; source review is not runtime proof. |
| MCP inventory | 32 registered tools enumerated and mapped to backend operations / expected roles | PARTIAL | Existing 16 MCP tests mock backend calls. No full tool-by-role live authorization matrix was run. |
| Backend unit | `npm run test:unit -w backend` | PASS with skips | 100 passed, 0 failed, 3 opt-in integrations skipped by default. |
| UI smoke | `npm run test:e2e:isolated` | PASS | 19/19 passed against a separate disposable PostgreSQL/backend. Includes UI role flows; it is not proof of authorization for every API endpoint. |

`PASS` applies only to the exact command/scenario listed. `PARTIAL` and `SKIPPED` are not release passes.

## Stage 0 — artifact quarantine follow-up (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Positive provenance, absence/mismatch of marker, identity change, artifact path and redaction helpers | PASS | 11/11 focused synthetic unit tests, including existing relevant helpers. No actual historical artifact opened. |
| Legacy/partial result, v2/v3 ticket handling, identity/role/project/API-token boundary, validation standby; normal new trace/screenshot | PASS | 2/2 focused existing backend route/worker tests against a temporary isolated PG+Redis, including ordinary Browser failure diagnostics and Trace Viewer. No working DB. |
| MCP safe archive availability/count without links | PASS | 1/1 targeted mock test; 16 nonmatching not run. |
| Frontend archive, mixed verified/unverified artifact state and normal state | PASS | 3/3 synthetic helper tests; browser visual rendering NOT TESTED. |
| Ordinary Browser/HTTP/SQL Check, mixed Check, sequential Suite and variable handoff | PASS | 6/6 synthetic positive executions on independent temporary Mac stand. New ordinary Browser Check reported trace.available=true, two screenshots; content not fetched in this smoke. |
| TypeScript and localization | PASS | Backend/frontend/MCP/E2E typecheck and i18n (1399 messages). |
| Historical file and run retention | PASS (metadata) | 1515 PNG and 331 ZIP counts unchanged; policy implementation only, no historical download tests. |
| Previously policy-blocked Stage 0 full-server E2E / final comprehensive acceptance | NOT TESTED | Not rerun or bypassed. No broad repeat of Stage 0 audit. |

Gate: **quarantine implementation accepted in targeted local scope; formal Stage 0 remains NO-GO for Stage 1 because the required previously blocked E2E remains NOT TESTED**. No push/deploy.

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

## Security Core 1.2 — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Additive migration and startup | PASS | 27/27 migrations applied to fresh disposable PostgreSQL; separate normal backend startup, /health/db healthy. No working DB migration/seed. |
| Catalog, normalization and offline rules | PASS | 13/13 focused backend unit (3 new Core, 10 previous configuration/scope), 2/2 Fastify-inject isolated PostgreSQL route fixtures with synthetic data. Checked manual/import merge, canonical template keys, cross-project/environment checks, role gates, collection opt-in and stale revision, safe metadata, no-observation histories and offline analysis. No external reference or target visited. |
| Passive projection and privacy | PASS | 4/4 pure synthetic collector/projector tests. No raw query/path secret, header/cookie value or request/response body stored by the collector; unknown path segments generalized. Tests demonstrate the specified structural boundary, not a proof of arbitrary secret detection. |
| Ordinary HTTP + Browser Check and automatic catalog | PASS | Separate fresh local PG/Redis synthetic fixture. Three ordinary steps passed in 1,011 ms, explicit selected environment and NORMAL mode. Exactly two local fixture GETs expected/observed, two normalized catalog records (`GET /api/items/{value}`, `GET /catalog/{value}`), same Check relation and observation times; query/concrete demo segment omitted. First harness invocation omitted environmentId and correctly yielded an empty catalog while ordinary Check passed; fixture corrected without changing product behavior. Owned temporary processes and data cleaned. |
| UI | PASS | 7/7 frontend unit and narrow isolated mocked API browser scenario Owner/Viewer, manual and local JSON import, selection/category, offline result display, read-only role, mobile 390 no document overflow. Not a real server security E2E; OWASP tags checked with final TypeScript. |
| TypeScript and localization | PASS | Backend/frontend tsc, i18n (1520 EN/RU messages), git diff --check. |
| TLS certificate/protocol and specific session-cookie identity | NOT TESTED | No verified TLS or cookie-identity metadata collected; the corresponding rules report insufficient evidence. Browser incomplete header map does not prove header/cookie absence. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated, bypassed, or reclassified. No complete Stage 0 audit or regression. |

**Decision:** scoped passive Security Core 1.2 complete on local checkout. This does not constitute a release or approval for active security execution. No new dependency, service, commit, push, deployment or production change.

## Security Dashboard — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Additive migration | PASS | All 28 migrations applied to fresh disposable PostgreSQL, including SecurityFinding and SecurityFindingEvent; working DB untouched. |
| Lifecycle, dedup and coverage | PASS | 3/3 tests, no skips: decision validation, in-process Dashboard API/DB lifecycle fixture, existing passive Core route fixture. Synthetic FAIL creates finding, repeated analysis/same run does not inflate count, new failure updates, later PASS does not autoclose, Owner resolves, later fresh failure reopens, stale replay and same-run PASS cannot resolve/reopen; NOT_TESTED/N/A and owner dispositions retained. Coverage arithmetic, pagination/filtering, history links, project/environment/role/token denials checked. No target traffic. |
| Interface | PASS | Narrow mocked-API Owner and Viewer browser scenarios: four tabs, overview known/checked counts and actual FAIL evidence, finding detail with failed observation, status decision and fixed reason, RESOLVED absent without eligible recheck, reanalysis preselects endpoint/category, Viewer read-only. Mobile 390 px no document overflow. No real backend E2E. |
| Types and localization | PASS | Backend/frontend tsc, i18n (1603 EN/RU messages), git diff --check. Static rule titles/descriptions/remediation retain existing backend English text; new status/action/evidence/metric/history UI labels localized. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated or reclassified. No complete Stage 0 audit or regression. |

**Decision:** scoped Dashboard implementation complete on local checkout. No active security executor, AI, MCP addition, dependency, production change, commit, push or deploy. Existing local project work remains preserved.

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

## Security MVP Stage 4 — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Additive configuration migration | PASS | All 30 migrations applied to fresh disposable PostgreSQL; new Owner-only exact cookie-name list defaults empty. Working DB untouched. |
| Native passive rules and scope | PASS | 12/12 focused backend tests, no skips. 20 rules; synthetic TLS certificate validity at observation time (historical validity), explicit trust and observed protocol, missing/HTTP applicability, session-cookie counts with configured exact names, role/config/revision gate. No raw fields or declared cookie names in observed/AI data. |
| Receipt time and concurrency fix | PASS | Targeted 4/4 re-run (subset of the backend tests), same-scope concurrent old/new event order, stale/equal replay, invalid future timestamp and later-persisted distinct older run. Internal passive recording serializes under existing scope lock and uses real response receipt timestamp; ordinary and role/config transaction semantics preserved. No new migration. |
| Passive metadata collection | PASS | 8/8 focused pure backend collector/projector tests; bounded Browser local metadata retrieval, exact matching, UTC/protocol and trust projection, unknown data and receipt-time preservation. No live TLS handshake was exercised; no trust bypass. |
| MCP | PASS | 27/27 small MCP suite, 20-rule schema, bounded evidence, restricted profile unchanged (two Security tools, ordinary 32). |
| AI Assistant and locales | PASS | 12/12 frontend unit; isolated Owner mock-browser checks reject cookie=value, save exact name, localized rules, safe context excludes names and tokens, context/template downloads, distinct invalid JSON error, concrete config examples without tokens, 390 px no overflow. All 20 rule titles, descriptions and remediation texts RU/EN. |
| Practical new passive demo | PASS | Fresh disposable named DB, ordinary mixed HTTP+Browser Check 3/3 steps PASS. Two normalized endpoints linked to Check; exactly two expected fixture GET requests overall. Offline 40 results (20×2): 9 PASS, 5 FAIL, 7 NOT_TESTED, 19 N/A; five synthetic findings. Actual MCP stdio context against the same disposable backend returns only two Security tools and confirms same two endpoints/counts. Synthetic JSON plan imported and fixture-only confirmed; one selected contract-status PASS appended, new result ID verified, no additional target requests. First run had an incomplete-catalog technical assertion; corrected concurrent passive recording/time semantics and final demo passed. Owned temporary processes/data cleaned. Historical targeted fixture evidence; see the current [Security guide](../security-analysis.md). |
| TypeScript and localization | PASS | Final backend/frontend/MCP tsc, i18n (1751 English/Russian messages), git diff --check. |
| Live TLS / real model | NOT TESTED | TLS metadata and rules tested on synthetic structured facts; practical demo uses local HTTP, not live TLS. Browser trust unavailable by design; no separate handshake or verification bypass. No configured local model runtime or installed model found on Mac in common locations/processes, so not installed or run. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated, bypassed, or reclassified. No broad repeat of earlier audit or regression. |

**Decision:** scoped passive Security MVP implementation and new synthetic workflow complete locally. This is not a production release/active executor approval. Existing working data and production remain unchanged, no new mandatory services/dependencies, commit, push or deploy. Remaining limitations are documented in the MVP guide and known-limitations.
