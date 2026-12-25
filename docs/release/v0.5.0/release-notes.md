# WrightTest v0.5.0 — release notes

**Release checklist:** Publish the matching Git revision, Git tag and Docker images only after the required native Compose and hosted CI jobs pass. The local acceptance evidence below is a dated pre-release snapshot, not an assertion that CI or publication ran. The website preview is separate; publication of this release does not deploy the website.

## AI-powered, self-hosted test automation

WrightTest now has an integrated AI Workspace alongside its visual editor, HTTP and database testing, suites and scheduler. Describe a QA task, review a native plan, confirm the operation and inspect actual Check results. AI assistance is optional and uses a configured provider; ordinary manual testing remains available.

![Natural-language authoring with a completed native Check and four passed steps](screenshots/ai-workspace.png)

### What's new

- **AI Workspace:** persisted conversations, project/environment onboarding, native Check drafts and incremental edits, typed plans, explicit approvals, history and Run links.
- **Smart Element Discovery:** bounded authorized browser exploration, candidate-map validation, unique semantic locators and scope-aware actions. The external isolated Browser runtime now has a dedicated optional Compose profile. A separate native Linux amd64 sandbox probe passed; publication requires full native Compose and hosted CI.
- **Mixed workflows:** Browser, HTTP and read-only SQL sections, captures and typed variable handoff, Suite reuse and separately approved execution/scheduling.
- **Evidence-based locator repairs:** diagnose supported failures, review a unique replacement, approve a selector-only repair and rerun without weakening business assertions. Genuine mismatches, ambiguity and stale evidence fail closed.
- **Passive Security:** origin-scoped observation collection from ordinary Checks, normalized endpoint catalog, 20 passive rules, finding lifecycle and optional AI advice. No extra target requests when applying passive analysis.
- **AI Providers:** administrator-managed OpenAI-compatible provider configuration, optional local servers, model selection, write-only encrypted API keys, bounded context consent and analysis history.
- **Access and artifact safeguards:** selected role and workflow guards, scoped Security-read MCP profile, provenance-bound ordinary artifact tickets and quarantine for unverified historical artifacts. Existing history is retained.

![Passed Browser, API and database Checks with ORDER_ID handoff in a sequential Suite](screenshots/ai-full-workflow.png)

![Passive Security overview from collected demo observations](screenshots/security-overview.png)

Read the [AI Workspace setup](../../ai-workspace.md), [Security guide](../../security-analysis.md) and [full Product Tour](../../product-tour.md).

## Targeted verification

Local isolated fixtures with a real configured GPT-6 Luna provider exercised eight product workflows including Browser search, incremental Check authoring, synthetic test-store checkout, actual API/MySQL assertions with captured identifiers, sequential Suite and controlled one-shot read-only schedule, passive Security, and supported locator failure/repair. The accepted product scenarios and focused regression passed. Selected external public read-only Browser checks subsequently passed after bounded integration fixes. These are targeted acceptance results, not a production or full security/role audit. Replays use existing Checks; they do not imply a new AI call for every run.

The English presentation capture used real synthetic fixtures, including a four-step search Check and a sequential three-Check checkout Suite, all passed. It also exposed model/intent limitations: earlier search wording and the one-shot checkout request failed closed, the successful flows used explicit fill wording and granular Browser/API/SQL authoring, and a follow-up extension request did not mutate the existing Check. The final screenshots show actual completed runs, not a claim that every natural-language formulation succeeds. See the [capture evidence](screenshots/evidence.json) and [Product Tour](../../product-tour.md).

## Installation and upgrades

Follow the [installation guide](../../installation.md). Before updating, back up PostgreSQL and relevant persistent artifact/authentication volumes, preserve encryption keys and existing secrets, and validate a restore in an isolated environment. Use the intended source revision or, **after publication**, a verified matching Docker image tag across all application components. Do not delete volumes or assume a reverse image upgrade undoes database migrations.

Standard Docker Compose runs the ordinary application stack. Keep VNC/noVNC loopback-only unless an independently authenticated trusted access layer protects it; the default service does not provide its own authentication. The optional externally scoped isolated Browser path now uses a separate Compose profile, disabled by default; see the [installation procedure](../../installation.md#optional-isolated-browser-profile-v050-candidate) and [runtime guide](../../../backend/isolated-browser/README.md). Do not expose a Docker socket or relax sandbox protections to enable it. Full native Compose and hosted CI are release requirements separate from the successful native amd64 sandbox probe.

For a Docker Hub upgrade, use the v0.5.0 tag after native release gates pass and matching images are published and verified (three base application images, plus two isolated runtime images if opting in):

1. Back up the data and confirm the current `DATABASE_CREDENTIALS_ENCRYPTION_KEY`, `AUTH_STATE_ENCRYPTION_KEY` (when configured), and application secrets are preserved.
2. Use the Compose and example environment files from the same published source revision. Merge any new settings into your existing `.env`; do not overwrite existing credentials.
3. Set `WRIGHTTEST_IMAGE_TAG=0.5.0` in your existing environment, then:

```bash
docker compose -f docker-compose.hub.yml pull
docker compose -f docker-compose.hub.yml up -d --wait
docker compose -f docker-compose.hub.yml ps
```

Check the backend `/health` and `/health/db`, sign in, and verify existing projects/history plus a harmless ordinary Check before routing traffic. The backend applies migrations on startup. If rollback is needed, use the reviewed backup/restore procedure, not `down -v`.

**Local upgrade evidence:** the published amd64 v0.4.0 stack was upgraded to newly built amd64 candidate backend/frontend on disposable data (under Apple Silicon emulation), reusing the v0.4.0 noVNC image. The migration journal advanced from 24 to 44 applied migrations. All five health checks passed, the original project/environment, four-step Check and run history were retained, the new AI Providers and Security environment endpoints returned HTTP 200, and the same ordinary Browser Check passed 4/4 steps. This verifies the tested backend/frontend upgrade with the reused noVNC image; it does not verify a newly built v0.5.0 noVNC image.

**Local clean-install evidence:** a separate disposable project/network/volumes using the candidate backend/frontend and existing v0.4.0 noVNC started with all five services healthy. Health, database health and admin login succeeded; a synthetic project/environment/ordinary Browser Check was created and passed 4/4 steps. No existing user data was used.

All three newly built linux/amd64 candidate application images subsequently started successfully against both fresh and upgraded synthetic databases under Mac emulation. noVNC returned HTTP 200, the X11 socket and RFB handshake succeeded, the frontend API proxy returned HTTP 200, and the upgraded ordinary Browser Check passed 4/4. This verifies the tested container runtime, not an end-to-end headed recording acceptance or native Linux production deployment. The final incremental backend build after the narrow English-intent adjustment also passed all-five-service startup, frontend proxy, authentication/database health and ordinary Browser replay (4/4). Focused real-model acceptance after the English-intent adjustment verified a natural-language search request (search for “API Router”, press Enter, and assert explicitly supplied visible text): the native Check passed 4/4 after two successful Luna calls. An initially vague assertion required clarification; no Check was saved before final approval. A follow-up English request opened “View API Router” and added checks for its name, description and website link after two further successful Luna calls. The same Check grew from four to eight steps; all original steps and assertions stayed byte-identical. Before approval no Check changed, and explicit save created no duplicate Check or implicit rerun. The entire focused acceptance used six model calls including clarification, with 4,644 measured tokens across successful calls. Targeted unit suites (13 and 26 tests) and backend TypeScript passed. This is bounded evidence, not proof that arbitrary English prompts or one-shot plans succeed. The preceding presentation-capture failures remain historical evidence rather than being erased. Image publication availability and GitHub CI remain separate release gates. The original smoke used the ordinary Compose stack with the host-only preview; the newer separate isolated-browser profile is assessed below. This local evidence is independent of the actual v0.5.0 tag, matching Docker Hub image manifests and CI results.

## Isolated Browser Compose acceptance (local candidate)

**Pre-release local mixed-platform runtime: PASS. Full native Compose/CI is a mandatory release gate.** The stock optional profile ran native ARM64 browser/gateway services with the AMD64 base application services under Apple Silicon emulation. The upgraded synthetic database migrated 24→44 and retained its original project, environment, Check and run history; the ordinary Browser replay was still 4/4. The browser has no external network interface (`network_mode: none`); observed route absence, nine internal TCP connection denials, five worker negative controls, controlled fixture A/B, sequential operation and cancellation passed. Effective active renderer sandbox evidence included nonroot UID, no capabilities, NoNewPrivs, Seccomp-BPF and nested PID namespaces. The gateway has sole dedicated egress and does not share the application's DB/Redis/backend network; it remains a trusted component. Per-connection challenge authentication, replay/expired ticket rejection, old-ticket rejection following restart, active browser/gateway restart disconnection and fresh-job cookie isolation were checked. A controlled Self-Healing V2 replay passed on the same healed Check with no further AI call. No Docker socket, host scripts or unsafe Chromium flags were required by this profile.

Final exact-source AMD64 browser and gateway images both built successfully (local image IDs `sha256:09f3e0d935b52c5f9fbe6561f2ea8ec9ca9f977985c414cfb135f904405542a9` and `sha256:6213b1800a41ae4da3488b05b6761c15b4ad512e959057cdde46407809224885`, respectively). The final emulated AMD64 browser sandbox probe was denied with exit code 1, as expected. The AMD64 Chromium image under ARM emulation refused readiness because effective Seccomp-BPF/TSYNC was not established. This is correct fail-closed behavior, not a passing native test. A subsequent native Ubuntu 24.04.5 amd64 sandbox probe succeeded (see below); the candidate defines native amd64 and arm64 Compose CI matrix jobs and gated multiarch publication for the two runtime images. This local acceptance did not execute full exact-source native Compose validation, hosted CI or publication. The ordinary base application images remain AMD64. No release approval follows from the local mixed-platform PASS. On the stock production-mode profile without fixture flags, targeted public read-only Browser workflows passed on two approved sites. One six-step catalog workflow verified a displayed product price of 1,133 ₽/m² on All Laminate (6/6 PASS). Replaying the same Check required no AI calls and also passed in 36.452 seconds; optional analytics were blocked before transport. On LogicRadar, two earlier intent attempts failed closed (`INVALID_RESPONSE`, four model calls). A narrow Russian visible-text requirement validation defect was corrected without changing the exact requested assertion (15 focused tests and TypeScript passed); the same clarified request then used three actual Luna calls and completed a native Check 6/6, including a real visible-text assertion and the exact application detail path `/apps/apirouter-gpt`. The raw failed model response was not established. These read-only results do not authorize other targets or establish universal website/model support. **Separate clean installation: PASS.** The final stock production-profile stack started all seven services with independent synthetic secrets and new PostgreSQL, Redis, network and control volumes. All 44 migrations were applied; health, admin login, database and frontend API proxy checks passed. An ordinary four-step synthetic Browser Check passed 4/4. The actual native ARM64 browser effective sandbox and namespace gate passed a fresh no-target probe; no fixture flags, only expected runtime sockets and an empty temporary job directory were observed. Both the independent fresh disposable database and the temporary provider-copy database volume used for approved live acceptance were removed. These checks do not substitute for native AMD64 Linux CI.

## Native Linux amd64 sandbox probe (separate targeted evidence)

**PASS — effective sandbox on native Ubuntu 24.04.5 amd64 / Docker 29.1.3.** The exact final five-image transport did not complete, so the complete native production-mode Compose profile was not run. A separate disposable native probe used the pinned official Playwright 1.61 linux/amd64 base, exact npm lock package versions with independently checked SHA-512 integrity for Playwright and Playwright core, and the same release sandbox-check and Compose seccomp profile. The container used `network_mode: none`, UID 1000, read-only root, cap-drop ALL and no-new-privileges. Chromium's `chrome://sandbox` reported Layer 1/PID/network namespaces enabled, Seccomp-BPF Yes, TSYNC Yes and adequately sandboxed. Two observed active renderers ran UID 1000, CapEff 0, NoNewPrivs 1, Seccomp 2 with at least two filters and nested PID namespaces. No sandbox-disabling flags were present, and the direct Unix-socket controller path passed. There was no target traffic. The temporary probe image, container and directory were removed; the host's pre-existing production resources and health remained unchanged.

Reproducibility anchors (public base and repository files only):

- Playwright official base linux/amd64 digest: `sha256:264136758e43332108f6420f82c47f639f619ca65301065ceade677763f477ec`.
- Locked `playwright` and `playwright-core`: 1.61.0, npm tarball SHA-512 lock integrity verified.
- `compose-seccomp.json`: SHA-256 `2ef81abe4233a2570f0f4e9370e73c73db17cb407e57301fe0609dee26d2fa9d`.
- `sandbox-check.cjs`: SHA-256 `97efd80571a5e3f8d6a364be2cd0cd23b2d9e559899bc6bb57edfebeed0269e7`.

This resolves the native effective-sandbox concern for the tested prerequisites without weakening protection. It is not a native full-stack, full exact-image, hosted GitHub CI or production deployment acceptance. Native amd64/arm64 Compose CI jobs are still required for the exact release revision before publication. **Publication requires a passing full native Compose/CI gate on the exact release revision.**

## Known limitations

- External browser discovery/run is limited to the approved origins and optional isolated-browser profile. Native Linux amd64 effective sandbox was independently verified in the local probe; that probe did not cover full exact-image native Compose acceptance or hosted CI. Consult the CI results for the matching release revision. Arbitrary websites, authenticated external flows, cross-origin frames, high load and hard-host recovery are not established. The gateway is trusted; a compromised gateway, kernel or Docker daemon is outside the browser isolation claim.
- Explicit human consent and current authorization are required for supported model context sends and operations. Models do not grant permissions. Unsupported or incomplete plans may need clarification.
- Passive Security findings and AI recommendations are evidence-limited; they are not confirmed vulnerabilities. No active scan, exploit execution or full security coverage is included.
- The full Stage 0 end-to-end security gate and route-by-role/MCP coverage remain incomplete. Exactly-once arbitrary external side effects are not guaranteed. Known-artifact protection is not general sensitive-content recognition.
- No production release or deployment has been validated by these local tests. See [known limitations](../known-limitations.md) for additional scope and historical audit notes.

## License

Source-available under the unchanged [WrightTest license](../../../LICENSE). Not OSI open source; public hosted resale/service restrictions continue to apply.
