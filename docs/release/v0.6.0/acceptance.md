# WrightTest 0.6.0 RC — local acceptance, 28 December 2026

**Release decision: GO for the local v0.6.0 candidate and local main commit; NO-GO for publishing until consolidated pre-publication CI.** Native Linux/amd64 runtime, real-model authenticated Private Discovery and chat-created daily scheduling are verified on the bounded fixtures below. Hosted GitHub Actions/GitLab actual pipelines are explicitly deferred by the owner; no external push, public release, or production deployment is authorized.

## Baseline and implementation

Base main: `3d5363aaceefde7be3bfb30ddac8292c4622da38` (published 0.5.0). A separate clean checkout preserves the original dirty working tree. Existing TestRun/SuiteRun, BullMQ, UI, webhook, cron, SQL, auth storage, Security and MCP reused. No second runner or external deployment orchestrator. Flow: CLI → versioned API → transactional invocation/native run → existing queue/worker → server verdict → JUnit/Allure; read-only recurring plans use the same path.

Four additive Prisma migrations: 20261228163000_execution_invocations, 20261228163500_ci_token_scope_constraint, 20261228164500_private_execution_and_bindings, 20261228171000_execution_revision_and_cancel. 44 → 48 total. New operator settings: WRIGHTTEST_PRIVATE_TARGETS, WRIGHTTEST_PRIVATE_BROWSER_TARGETS, optional WT_BROWSER_CA_FILE for the isolated child. See the [CI guide](../../ci-execution.md), [private environments](../../private-environments.md), and [recurring execution](../../recurring-execution.md).

## Targeted acceptance

| ID | Status | Evidence |
|---|---|---|
| WT06-01 | PASS | Native private Compose Suite 3/3 Browser → API → SQL, CLI exit 0. SuiteRun cmy7j3pqb0006n340sdn9rvta, repeat cmy7jexq30006vx41ml2ee6el; no LLM. |
| WT06-02 | PASS | Deliberate negative fixture assertion; SuiteRun cmy7j7izh002f8z5yogqgxgdw, CLI exit 1. Main expected results unchanged. Native legacy endpoint and CI verdict agree. |
| WT06-03 | PASS | Unauthorized redirect/error, exit 2, native run cmy7j3s7e000rn340iw3irswn; queued cancellation and incomplete/lost RUNNING fail closed, status/report recovery without rerun. |
| WT06-04 | PASS | Same key same native ID; changed payload conflict; real synthetic POST with ambiguous/disconnected response caused exactly one write; worker stop/start and stale RUNNING recovery did not replay. |
| WT06-05 | PASS | JUnit parsed and counters verified, genuine Allure 2.34.0 / Java 17 HTML generated for PASS/FAIL; repeat export without another run. |
| WT06-06 | NOT VERIFIED | Copyable GitHub workflow, YAML checked locally; actual hosted pipeline/fork gate deferred to consolidated pre-publication acceptance. |
| WT06-07 | NOT VERIFIED | Copyable GitLab template with JUnit/Allure artifacts; YAML checked locally; actual hosted runner/MR display deferred to consolidated pre-publication acceptance. |
| WT06-08 | PASS (bounded) | Real two distinct DB environments: 3/3 each, runs cmy7irvki000s8zfrt0e7l2ho and cmy7is1cs001d8zfrzs02s6lx. Private Compose saved-auth/HTTP/SQL 3/3; real GPT-6 Luna authenticated Discovery confirmed uniquely observed role locator, saved and ran Check PASS (see final AI evidence). |
| WT06-09 | PASS (targeted) | Exact operator + owner pins; negative redirect denied in real Compose, host/port, DNS, IPv6 and forbidden target policy tests; no fallback. Not a complete independent network/pentest. |
| WT06-10 | PASS (targeted) | RBAC and privacy regression, exact scope/expiry/revoke/cross-scope denial, safe report output; MCP regression. Not a complete independent pentest. |
| WT06-11 | PASS (bounded) | Two earlier actual scheduled native ticks with no LLM; pause and no extra tick; timezone/revision checks. Real GPT-6 Luna chat created a daily schedule with exact Suite, cron and timezone, then separate Owner approval (see final AI evidence). Recurring writes remain unsupported. |
| WT06-12 | PASS (Mac + Linux amd64) | Clean native Mac arm64 Compose, 0.5.0 fixture DB migration 44 → 48 and fingerprint preserved; exact candidate built on the authorized Ubuntu x86_64 host and the isolated seven-service Compose stack reached healthy state. Native Linux private Mixed Suite passed 3/3; negative unapproved redirect returned infrastructure ERROR / CLI exit 2; JUnit and actual Allure 2.34.0 HTML were generated. |

Public smoke: LogicRadar real homepage → search apirouter → exact URL `https://logicradar.app/apps?search=apirouter` 5/5 steps PASS, native run cmy7jiozw002mvx41lpkny7l1, CLI exit 0. Initial test fixture used regex matching instead of literal exact URL and failed on the literal question mark; corrected fixture assertion mode, unchanged expected URL.

Targeted regressions: initial 19/19 baseline; final 55/55 backend focused regression, 27/27 MCP, 4/4 CI/private integration, 2/2 mixed environments; i18n 2457 EN/RU messages. Local CLI package 0.6.0, exit 0/1/2 and invalid args 3. No hosted CI or publishing. Private fixture is reproducible with [synthetic test source](../../../scripts/fixtures/v060/README.md).

## Evidence

Local checkout: `~/Documents/project/WrightTest-v060`. Local report files are under `output/v060-acceptance/` (ignored by Git). PASS/FAIL JUnit and actual HTML: `run-56MBU7/pass/`, `run-56MBU7/fail/`; mixed private `private-run-gVI8xr/suite/`; public smoke `logicradar-exact-R1JMR8/reports/`; upgrade `upgrade-jFDW1P/`. Each keeps summary.json, JUnit XML and Allure results. HTML is generated in allure-report where applicable. Packaged candidate `package/wrighttest-cli-0.6.0.tgz` (6.6 KB). English screenshots in `screenshots/` show actual local outputs only, no simulated external CI.

## Defects and disposition

- Unified native run creation without returning successful gate for queued or incomplete results; transactional idempotency and stale revision rejection prevent duplicate ordinary activity and blind write retry.
- Preserved safe reporting boundaries; authenticated discovery filters actual labels to explicit user-provided text, no full DOM or secrets.
- Private fixture timeout traced to its bridge policy; added dedicated test-only network, not a production bypass. Public fixture regex mismatch corrected only in test.
- CI screen originally relied on project shell's optional Suite list; switched to the existing dedicated Suites endpoint.
- No external gate or production changes. See [known limitations](release-notes.md).

Final build and UI smoke status is recorded below after the last local check.

## Final local build / Chrome verification

- Final source typechecks backend/frontend, CLI builds, i18n passes, Git diff --check clean. The first combined rebuild exceeded Docker Desktop's 4 GiB VM memory and stalled; only the candidate's temporary DB containers and stuck build were removed/stopped. Sequential frontend and backend builds succeeded, then both were restarted; final frontend `/`, backend `/health`, and `/health/db`: HTTP 200. No unrelated containers or global Docker settings changed.
- Chrome: CI/CD Environment and real Suite selection, copyable CLI snippet, temporary Owner token one-time display and revoke, native SuiteRun and actual JUnit/Allure results downloads PASS. XML parsed and ZIP integrity verified (3 result files). An initial Ant virtual dropdown test selector issue was corrected; the Suite list issue was fixed in application code via dedicated Suites endpoint.
- Original five 1440×900 EN screenshots: ci-settings, private-settings, private-suite-run, allure-pass, allure-fail. All genuine local execution/configuration; no external CI screenshot or secrets. Test token revoked. Additional genuine AI Workspace discovery, run and schedule screenshots are recorded below.
- Stand checked at http://127.0.0.1:55170/; seven application services plus three current disposable synthetic fixture services (not prior releases). The separate temporary regression PG/Redis containers were removed after tests. Fixture permissions expire normally; no real client secrets.
- Hosted external CI is deferred, not passed. The final AI Workspace scenarios and focused fixes are recorded below. **NO-GO publication remains until the consolidated pre-publication gates.**

## Native Linux AMD64 acceptance

- Host identity verified through the previously authorized `home-server` SSH alias: Ubuntu `x86_64`, 16 CPUs, 27 GiB RAM (20 GiB available), 450 GiB free before build. Existing Delovo/Coolify containers were inventoried and left untouched. Docker networks were checked; fixture subnets `10.201.60.0/28` and `10.201.61.0/28` did not overlap existing networks.
- Candidate source at base `3d5363aaceefde7be3bfb30ddac8292c4622da38` was transferred to `/tmp/wrighttest-v060-acceptance` without `.git`, ordinary `.env`, or prior output artifacts. Only `.env.compose-v060` synthetic credentials were used, with its file permission restricted. Project `wrighttest-v060-acceptance`, loopback ports `55170-55175`, and project-scoped volumes/network were isolated.
- Sequential AMD64 Docker build succeeded for backend, frontend, noVNC, isolated browser and gateway. Ubuntu apt signature checks remained enabled. Compose config validated; frontend, `/health`, `/health/db` returned successfully and PostgreSQL/Redis/noVNC/backend/frontend health checks passed.
- The real synthetic private fixture created and ran a 3-check Browser → HTTP → SQL Suite: CLI exit `0`, verdict PASS, 3 passed. The negative Check returned exit `2`, verdict ERROR, 1 broken. JUnit XML was produced for both. Allure CLI `2.34.0` generated HTML from the PASS result. Native run IDs are `cmy7kr4mx0006mx4r1t7z3uwd` (PASS) and `cmy7kr6bz000rmx4rtlig06hv` (negative); execution IDs are in the local synthetic fixture evidence when copied.
- Compared the dirty source copy of `backend/isolated-browser/acceptance.ts` with the tracked RC harness; the RC already had this acceptance test and its base image digest pin. Kept the pin and clarified its browser-side error classification. Built the v2 runtime image sequentially (base image already cached; 4 GiB Docker Desktop), then ran two own fixtures: route.fetch UI assertions, direct TCP isolation, cross-fixture proxy denial, strict TLS rejection on the gateway, cancellation and exact cleanup all passed. Harness exit `0`; browser-side requests failed with `ERR_CONNECTION_CLOSED`, so only gateway certificate rejection is claimed. Temporary fixture networks/containers and the exact v2 test image were removed after the run.
- Cleanup completed using the exact test project inventory: its containers, project volumes, project networks, five locally built WrightTest RC images, remote temporary source tree and archive were removed. The host's pre-existing Delovo/Coolify resources were not touched. No external CI screenshot exists and none is claimed.
- This validates the earlier candidate native Linux amd64 runtime for the tested paths, not hosted CI or a full security audit. The final revision after the focused AI fixes must be included in the expressly deferred consolidated pre-publication native CI gate. The final AI scenarios were exercised on the local Mac Compose.

## Deferred external pre-publication acceptance

- Read-only GitHub inspection found two candidate test repositories (`AlexFilippov-it/ui_test`, private; `AlexFilippov-it/test_api`, public). No Actions workflow was found at the checked common workflow paths. No test branch, workflow, or repository was created or pushed. A real green/red hosted run is intentionally deferred until the consolidated, separately authorized pre-publication acceptance; no push is allowed now.
- No GitLab integration is connected in this session, and no authorized GitLab test project was identified. A real GitLab pipeline requires a separately approved test project and push path during that consolidated acceptance.
- The earlier blocked AI gates were subsequently completed after the owner asked to safely configure the existing provider; see the actual local UI evidence below. No provider secret is present in any repository artifact.

## Three-way source reconciliation

- The common commit is `2bcb1218bc8e3f710c22c5f1f8146a6814b0cec3`. The original tree is at `11d2c65fb54597ce323a0fb6cd5900ea8a391f34` (one source-only commit from the base); the RC is at `3d5363aaceefde7be3bfb30ddac8292c4622da38` (26 candidate-only commits from the same base). The original checkout was read-only during reconciliation.
- The source-only commit is Shared Blocks. All 28 paths it changed exist in the candidate. Seven match byte-for-byte; the other 21 have evolved in the later candidate, notably schema/API, worker, editor, MCP and locale files. The candidate's targeted Shared Blocks tests pass 5/5, including unique-Check versus insertion counts, repeated references, save/reopen ordering, empty-block rejection and RBAC. No source-only product-code path was absent from the candidate.
- Detailed status enumeration found 238 dirty source files byte-identical to the candidate, 53 differing files and 69 source-only paths, all under `docs/` (stage reports, synthetic acceptance scripts, research/planning artifacts and local evidence). Those documents remain intact in the original checkout and were not bulk-copied into release documentation. The substantive code differences retain the later RC execution model: durable invocation/revision binding, scoped private-target routing, explicit recurring-read-only control and report privacy; transplanting older versions would regress that contract.
- Canonical v0.6 RC remains the separate candidate checkout on local main. The original dirty checkout is deliberately preserved, including unique documentation artifacts, and will not be deleted merely because the candidate is committed.


## Focused final acceptance and corrections, 28 December 2026

### Exit code classification

Mac deliberate wrong JSON assertion yielded FAIL / ASSERTION / exit 1, with failed=1, broken=0. Both Mac and native Linux denied an unapproved redirect: ERROR / INFRASTRUCTURE / exit 2, with failed=0, broken=1. These were different cases, not a platform-specific defect. The same compiled CLI SHA-256 `628f320035d9c8e4c3037cec2cff02c02dcb60c3cf72ef4554aa20ba664a2d4e` replayed the same three actual safe summaries through a local loopback responder on macOS ARM64 Node 23.9.0 and native Linux AMD64 Node 23.11.1: PASS=0, assertion FAIL=1, infrastructure ERROR=2 on both. This was a targeted CLI-contract replay, not another native backend installation. The existing native Linux private fixture already demonstrated PASS and denied redirect. No CLI source change was necessary. The replay used an already present image, an isolated disposable container with no network, removed after testing.

### Real GPT-6 Luna Private Discovery and Check execution

- Existing owner-authorized GPT-6 Luna provider (`https://api.openai.com/v1`) configured in the local test instance through the write-only provider endpoint, using an ephemeral encrypted transfer and the target's independent at-rest encryption. The existing source configuration was read-only; the plaintext key was never logged, printed, saved in the project or passed to the model. Provider connection actually returned CONNECTED.
- Synthetic private HTTPS test fixture, saved authentication and an explicit Owner grant, no real customer data. Initial browser UI redirected a valid private Discovery request to public Browser Onboarding and returned INVALID_INPUT. Fixed UI routing to recognize exact, enabled, unexpired operator-pinned private HTTPS origins; actual backend permission is still authoritative. Four targeted frontend routing tests passed.
- Real Chrome UI task `cmy7n85x2000hry40lhht1ecu`: explicit saved-auth prompt, isolated browser observed the heading, actual GPT-6 Luna call count 1. Second plan DISCOVERY_EDIT / CONFIRMED contains `assertVisible` with uniquely observed `wt1:` role locator for the heading supplied by the user. Separate human approvals for exploration and saving; check `cmy7n48uw0002rybujapopyg1` saved.
- Ordinary chat run initially failed UNSUPPORTED_TASK because saved private permission was not carried through the native Workspace run guard. Fixed exact existing Owner-approved authenticated read-only Browser checks across plan, runtime revision, worker pinning, per-request limits/expiry and cancellation. The UI also no longer tries to bind an already selected authenticated Check as a project-only relative draft. Explicit private saved-auth runs remain isolated; no public fallback, mixed HTTP/SQL or mutating Browser actions are granted by this narrow Workspace path.
- Re-run through real UI succeeded twice (latest task `cmy7nkb9f0001m740pm6t6v9j`, Run `cmy7nkek60003m740ksf03td9`, functional PASSED; previous Run `cmy7nenat0003mf40viz8urq5`). The latest was launched with explicit selected Check in the same scoped dialogue.
- Authenticated snapshot sends only user-mentioned safe labels and does not send selectors, unknown private labels or unmentioned CSS semantic markers to the provider. Focused real browser regression proves synthetic confidential text/password/input values and unmentioned CSS markers absent from the model candidate DTO. Provider request/credential handling uses bounded redaction. The three actual persisted tasks, saved Check and native Run were checked in memory: neither actual configured provider key nor saved synthetic cookie was present; stored Check contains two steps and grounded locator; raw auth artifacts omitted. We did not record raw third-party requests or live credentials.

### Real daily schedule from AI Workspace

- Initial request to create a schedule for an existing Suite returned INVALID_RESPONSE because the intent classifier incorrectly treated it as a request to create the Suite. Fixed primary schedule classification (EN/RU) and strict model contract: exactly the existing Suite, explicit cron/timezone, disabled draft, no extra fields.
- Real model task `cmy7nkjfn0009m740dxx8lnp9`, one GPT-6 Luna call, CREATE_SCHEDULE, schedule `cmy7nkobt000bm740gpmmmdsa`, existing private read-only mixed Suite; exact `15 22 * * *` and `Europe/Moscow`. Draft created disabled, followed by separate reviewed Owner activation through the UI.
- Actual daily occurrence at 22:15 Moscow / 19:15:00Z: SuiteRun `cmy7npmya000jm740zim1pymx` PASSED, 3/3 Browser → HTTP → SQL. Model calls stayed at 1 (the planning call). Paused after completion, database schedule disabled and its internal CI token revoked. The original paused UI lost the status when the next occurrence exceeded the old Scope; fixed the disabled preview to remain visible with reactivation blocked and no approval version. Real Chrome confirmed disabled status and blocked Review button. Two earlier accelerated native integration ticks independently established repeated scheduler operation; no claim that two separate daily intervals elapsed.

### Final targeted checks

- 21/21 generic-policy and private-network/read-only tests, 17/17 actual Chrome Smart Discovery tests, 4/4 frontend management routing tests; backend and frontend TypeScript; MCP 27/27 and stdio handshake 0.6.0; i18n 2458 EN/RU messages; version consistency of 5 manifests + lockfile + 3 runtime advertisements + 2 CI templates. CLI packaged locally (0.6.0, SHA-256 `66f1356de8e9b3aac9e681f5ada747792ba3244f1965b4f4893e9b3452126a2a`).
- No full regression or external hosted CI was claimed. No npm/Docker publication and no production changes. Documentation and screenshots are current. The exact final revision still requires consolidated GitHub/GitLab and native CI before publishing.


### Final local cleanup and evidence

- Targeted native CI contract re-tested on the final local backend: authenticated saved Check PASS exit 0, Run `cmy7nu98d0006lb40jgw4ribn`; unapproved redirect ERROR exit 2, Run `cmy7nuavo000glb40tlg6ac5q`, broken=1. Temporary scoped tokens revoked.
- The synthetic private grant was disabled. The three dedicated fixture services, fixture bridge and exact anonymous SQL fixture volume were removed. The ordinary seven-service Compose was restored using the same application DB/volumes and independent encryption keys; normal isolated gateway egress bridge ICC=false. Frontend /, /health, /health/db returned HTTP 200. Current provider and saved run history preserved. Original dirty source checkout remains intact, including unique documentation files; no global Docker prune.
- Additional genuine 1440×900 Chrome screenshots: [Private Discovery confirmed](screenshots/private-discovery-real-ai.png), [saved Check run](screenshots/private-discovery-run-real-ai.png), [daily plan](screenshots/ai-daily-schedule-plan.png), [active schedule](screenshots/ai-daily-schedule-active.png) and [paused schedule](screenshots/ai-daily-schedule-paused.png). Only synthetic test data is shown. No invented external CI screenshots.
- All release materials and component versions finalized locally. The owner authorized one local main commit, without remote push. The original source working tree was preserved and checked against its pre-commit HEAD/status/content fingerprints. The exact final SHA is reported outside this committed file (a commit cannot contain its own hash). External CI is intentionally deferred to consolidated pre-publication acceptance.
