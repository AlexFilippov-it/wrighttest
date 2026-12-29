# CI execution and CLI (v1.0.1)

WrightTest executes an existing Check or Suite using its native queue and run history. The caller does not need Playwright, database credentials or an AI model. The CI target is a previously deployed staging build, not a deployment created by WrightTest.

1. In Project → CI/CD, select an Environment and Check/Suite. Configure the existing Security Scope and isolated Browser settings where needed.
2. As Owner, name a scoped token, select the expiry (1–90 days) and create it. Copy the one-time token to your secret store. It is revision-bound; create a new token after changing the approved definition or authorization. Revoke unused tokens. Use a read-only token by default.
3. Install the version-matched CLI with Node 20+. Once the verified [v1.0.1 GitHub Release](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v1.0.1) and assets are available, download the exact tarball and its separate published checksum to a new directory:

```bash
mkdir wrighttest-cli-install && cd wrighttest-cli-install
curl --fail --location --remote-name https://github.com/AlexFilippov-it/wrighttest/releases/download/v1.0.1/wrighttest-cli-1.0.1.tgz
curl --fail --location --remote-name https://github.com/AlexFilippov-it/wrighttest/releases/download/v1.0.1/wrighttest-cli-1.0.1.tgz.sha256
( if command -v sha256sum >/dev/null 2>&1; then
    sha256sum --check wrighttest-cli-1.0.1.tgz.sha256
  else
    shasum -a 256 -c wrighttest-cli-1.0.1.tgz.sha256
  fi ) && npm install --global ./wrighttest-cli-1.0.1.tgz && wrighttest --version
```

Only install if checksum validation passed and the tag/asset came from the intended owner/release. No npm-registry publication is claimed. If the release asset is not yet available, build the trusted matching source checkout instead from its repository root:

```bash
npm ci
npm run build -w cli
npm pack -w cli --pack-destination .
npm install --global ./wrighttest-cli-1.0.1.tgz
wrighttest --version
```

Set `WRIGHTTEST_URL` to the trusted HTTPS API base (include `/api` if the reverse proxy uses it), and inject `WRIGHTTEST_TOKEN` through a masked environment secret. Never put it in a command, URL, workflow, screenshot or log.

```bash
wrighttest run suite --project PROJECT_ID --environment ENVIRONMENT_ID --suite SUITE_ID \
  --wait --timeout 900 --commit DEPLOYED_SHA --ref main \
  --idempotency-key ci-123-quality-gate --report-dir ./wrighttest-results
wrighttest status --run EXECUTION_ID
wrighttest report --run EXECUTION_ID --output ./wrighttest-recovered
wrighttest cancel --run EXECUTION_ID
```

Use a new/empty output directory. `--run` is the execution ID returned by the API, not the native TestRun/SuiteRun ID. The response includes both and a native Run URL. If the first response is lost, retry the same exact request and stable key; a different payload under that key returns 409. A new intentional run needs a new key. Polling, recovery and exports do not enqueue a new run. On interruption, preserve the execution ID or the invocation key; cancellation is best-effort, not a rollback of external actions. `--network-timeout` bounds one request; `--timeout` bounds overall waiting. Explicit `--async` returns nonzero because enqueueing is not a quality gate. Local HTTP requires `--allow-http-loopback`; HTTPS validation is never disabled.

| Exit | Meaning |
|---|---|
| 0 | All required checks and requested exports passed |
| 1 | Confirmed functional assertion failure (a Check ran and its expected behavior was false) |
| 2 | Infrastructure, access, policy-denied redirect, timeout, cancellation, incomplete or export error |
| 3 | Invalid command or local config |

The stable API is `/v1/executions`: POST trigger, GET version, GET /:id, POST /:id/cancel, GET /:id/report. Caller identity, project/environment, target and revisions are validated on server and worker. No general administrative or raw artifact access is granted. CI metadata is a claim, not proof of deployed revision.

## GitHub Actions

Copy [the reusable workflow](../examples/ci/github-wrighttest.yml) to the client repo. Call it from a trusted push/PR workflow after successful build/deploy, passing the actual deployed SHA, or use its manual dispatch. Set protected environment variables `STAGING_VERSION_URL`, `WRIGHTTEST_URL`, `WRIGHTTEST_PROJECT`, `WRIGHTTEST_ENVIRONMENT`, `WRIGHTTEST_SUITE`; provide the scoped token as a protected secret. Configure the stable **WrightTest quality gate** job as required. The /version endpoint must return `{"commit":"<deployed SHA>"}`; use merge SHA rather than head SHA when that is what was deployed. Do not execute arbitrary fork code on a trusted runner or use pull_request_target to checkout untrusted head. An untrusted PR requires separate trusted approval; skipped/untrusted is not PASS. For private control plane use a protected self-hosted runner with existing access, without opening the test targets publicly. The template downloads the exact v1.0.1 GitHub Release tarball and checksum over HTTPS and verifies the checksum before installing. The assets must be published and verified first. A trusted local tarball built from the matching source is the offline alternative; no npm-registry release is assumed.

## GitLab CI

Include [the template](../examples/ci/gitlab-wrighttest.yml) after a trusted `deploy_staging` job. Supply `DEPLOYED_SHA` as protected deployment output (e.g. dotenv), the same version URL and WrightTest variables; use masked/protected token. Use a trusted tagged runner with Node 22, Java 17 and curl. Review pipeline rules to prevent duplicate branch/MR pipelines, require the quality gate, and restrict artifact access. Fork MR jobs are not authorized. The template uses the same version-matched GitHub Release tarball and checksum. The job preserves CLI failure status and publishes JUnit and private artifacts even for failing runs. Production deployment is outside this workflow.

## Reports

```bash
npm exec --yes --package=allure-commandline@2.34.0 -- allure generate \
  ./wrighttest-results/allure-results --clean -o ./allure-report
```

Java 17 is required. The output contains summary.json, JUnit XML and native Allure results. The actual Allure generator creates interactive HTML; retain it as a private artifact. Run/SuiteRun UI also has JUnit and Allure results downloads. Export uses safe structured metadata, stable identifiers and timings; raw request/response, DB parameters, DOM, trace, credentials and quarantined artifacts are not included. An export failure cannot be a successful requested gate. Actual hosted GitHub/GitLab success, assertion-failure and infrastructure/policy gate evidence was recorded for the measured baseline in [v1.0.1 release notes](release/v1.0.1/release-notes.md). The exact release revision and its distribution templates still require their own passing validation. Use only authorized private test repositories and a trusted runner; templates do not prove hosted execution. Positive and negative JUnit/Allure artifacts must remain retrievable when the executed native Check produces a report. A denied-before-run request must not be turned into a fake native report. Exit 2 never makes a mandatory job green. Running a client CI job neither publishes WrightTest nor deploys the application.

Eligible read-only accessibility Checks can contribute safe structured verdicts to a native Suite with existing Browser/HTTP/SQL/contract Checks. Browser file upload/download remain ineligible for native scoped CI and recurrence. Narrow isolated visual native comparison requires an exact compatible approved reference/profile and existing scope; actual earlier synthetic CLI PASS0, CSS mismatch FAIL1 and incompatible profile ERROR2 with matching safe reports were verified separately. No ordinary fallback, raw protected images or automatic baseline promotion. Failure groups, potentially-flaky status, incidents, AI diagnosis and issue state never override the original assertion verdict. See [supported capabilities](supported-capabilities.md) and [Continuous Quality](continuous-quality.md).
