# WrightTest v0.7.0 — local acceptance

**Local GO; external publication NO-GO.** Base: integrated local main `7064bdb065b2f50e369444bd9a73c7282314822f` (0.6.0). Tested on an actual locally built Docker Compose installation on Mac, with a separate synthetic shop, PostgreSQL, exact private network grants and real GPT-6 Luna. No GitHub/GitLab hosted pipelines, production changes, publication, registry push or remote repository push. Linux AMD64 for this particular candidate is not verified; earlier v0.6.0 native-linux acceptance is not new v0.7.0 evidence.

## Mandatory gates

| Gate | Result | Measured evidence |
| --- | --- | --- |
| WT07-01 cURL | PASS | Real UI parsed, selected and saved GET; scoped native execution PASS (304 ms). Unscoped private HTTP execution denied as intended. No target traffic on import. |
| WT07-02 Postman | PASS | Nested v2.1 imported GET, scoped data binding and script-not-executed diagnostic; native run PASS (166 ms). |
| WT07-03 OpenAPI | PASS | 3.0 and 3.1 selected operations, status and response contracts. Valid GET passed; intentionally invalid price type returned HTTP 200 but failed contract. Explicit environment base binding; local refs only. |
| WT07-04 Negative import | PASS | Unsafe shell syntax rejected 400; file/substitution/external refs/invalid source and bounded parser tests denied without side effects. |
| WT07-05 JSON Schema | PASS | Actual native CLI PASS exit 0; wrong price type and malformed JSON FAIL exit 1; validator timeout ERROR exit 2. JUnit and Allure matched; safe path `/products/*/price`, keyword `type`. |
| WT07-06 Browser → API | PASS | Ordinary Browser Check 5/5, observed GET 200 with only query names, UI preview required explicit expected status and variable refs. New separate scoped native GET PASS, JUnit/Allure available. |
| WT07-07 Security | PASS | Parser/DB integration, exact Project/Environment/RBAC checks, stale/revoked secondary scope denied. Separate real Browser worker test produced two GETs and one explicitly approved POST in total, never replayed POST during draft. Secret marker scans of persisted plans, snapshots, observations, results and reports: zero matches. |
| WT07-08 Real model | PASS | GPT-6 Luna created native Browser → GET → POST → SQL (4/4) using imported operation IDs, declared contracts, business price 3200 and typed ORDER_ID handoff. One model call authored successful plan, zero on execution; one synthetic order, no write before confirmation. Separate UI exact assertion edit preserved all other fields and did not run. Exact-run passive analysis used stored evidence only, showing PASS 1 / FAIL 1 / NOT TESTED 0 / N/A 7 for selected categories (HTTP intentionally failed HTTPS rule). |
| WT07-09 CLI and repeat | PASS | Separate saved read-only Browser+GET Suite CLI exit 0 / 2 of 2; model total unchanged 3→3 and order count 1→1; JUnit 2 tests 0 failures 0 errors, Allure 2 passed. Contract CLI exits 0/1/2 verified. Temporary execution authorities revoked. |
| WT07-10 Upgrade and smoke | PASS | Clean Compose 9 services healthy including two synthetic fixture services. Isolated v0.6 restore applied additive migrations 48→50; all original values in 171 rows across 37 app tables matched exact fingerprints. Existing working installation upgraded to v0.7.0 with exact original-column DB fingerprint unchanged, 4 existing projects, 7 services, authenticated UI and API Import visible. |

A functional FAIL above is an intentional negative acceptance case and must not be transformed into PASS.

## Defects found and fixed

- Numeric ground-truth recognition treated sentence-ending punctuation after `3200.` as a decimal separator. Accept now only when the literal is genuinely present, not part of a different decimal, signed or longer number.
- Server-only execution metadata was formerly included in the generic model operation contract. It is now omitted; exact identified and explicitly approved synthetic Suite run is deterministic, independently bound to its native authority. Exact-one write intent must match one mutation.
- Model operation IDs must belong to the actually offered immutable preview, and explicit selected IDs cannot be omitted or replaced. Context uses sanitized endpoint projection and no raw imported request/credentials. Native deadline includes the Workspace deadline.
- JSON Schema was initially not serializable into an AI Zod contract; fixed without accepting unsafe schema keys. Runtime preserves exact assertion/infra verdict, inhibits captures on failure, and bounds validation.
- Observations now distinguish separately authorized secondary origins and read-only dependencies; secondary preview/apply revalidates the current locked Scope. Explicit expected status remains separate from observed status.
- Harness configuration corrected to use ordinary fixture API base URL while the private Browser Check keeps its HTTPS gateway pin. Ordinary unscoped execution still rejects private HTTP; native scoped execution remains the authorized route.

## Regression and evidence

- Parser 6/6 plus fresh PostgreSQL integration; real loopback native requests after approval only.
- JSON Schema focused HTTP tests 20/20; targeted schema/generic contract tests plus actual native CLI integration. Browser observations focused 5/5 plus exact secondary-scope revoke route test.
- AI authoring/generic policy 26/26; existing focused backend 18/18; frontend 29/29; MCP 27/27. TypeScript, release-version consistency (0.7.0), EN/RU 2,537 messages and whitespace checks passed.
- Real model first attempt failed closed for the punctuation defect (one call), next authoring succeeded (one call), first generic run selection failed closed (one call); exact subsequent native run used zero calls. No writes in failed attempts.
- Mixed run: Browser 1,667 ms, GET 514 ms, POST 201 228 ms, SQL 133 ms; total 2,542 ms. Functional 4/4. The captured order ID was mapped to a parameterized SELECT using a READ_ONLY connection; no fixed order ID.
- QA fixture final counts: 8 backend GET 200, 2 gateway GET 200, one backend POST 201; exactly one persisted synthetic order. Separate isolated raw-worker test for POST-draft no replay was cleaned independently.
- Real English viewport screenshots: [API import + contract](screenshots/api-import-preview.png), [Browser observations](screenshots/browser-api-observations.png), [contract failure](screenshots/api-contract-run-fail.png), [AI workflow plan](screenshots/ai-imported-workflow-plan.png), [mixed native result](screenshots/ai-native-mixed-suite-run.png). Synthetic addresses and data only; no real client credentials.
- The disposable QA Compose project, owned temporary volumes/networks, own restore container/network/volume, synthetic certificate material, and unused intermediate images were removed. The user's working local installation and its configuration/data remain; one restricted pre-upgrade rollback database backup retained.

See [release notes](release-notes.md), [API import](../../api-import.md), [contract testing](../../contract-testing.md), and [limitations](../../api-migration-limitations.md). Hosted CI and a native v0.7.0 Linux smoke remain outstanding pre-publication gates. This is not a full independent security audit.
