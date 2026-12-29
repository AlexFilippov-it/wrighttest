# WrightTest CLI 1.0.1

Scoped Node 20+ client for WrightTest API v1. The CI machine does not need a browser, database credentials or an LLM. Run saved native Checks/Suites with one Owner-approved, environment/revision-bound CI token; never use a personal administrator credential. License: the accompanying WrightTest LICENSE.

## Install

Use the verified [v1.0.1 GitHub Release](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v1.0.1) assets when available: `wrighttest-cli-1.0.1.tgz` and `wrighttest-cli-1.0.1.tgz.sha256`. Download the exact asset and checksum in a clean directory, verify the SHA-256, then install the tarball:

```bash
curl --fail --location --remote-name https://github.com/AlexFilippov-it/wrighttest/releases/download/v1.0.1/wrighttest-cli-1.0.1.tgz
curl --fail --location --remote-name https://github.com/AlexFilippov-it/wrighttest/releases/download/v1.0.1/wrighttest-cli-1.0.1.tgz.sha256
( if command -v sha256sum >/dev/null 2>&1; then
    sha256sum --check wrighttest-cli-1.0.1.tgz.sha256
  else
    shasum -a 256 -c wrighttest-cli-1.0.1.tgz.sha256
  fi ) && npm install --global ./wrighttest-cli-1.0.1.tgz && wrighttest --version
```

Only install after checksum validation succeeds. Alternatively build from the matching source checkout with `npm ci`, `npm run build -w cli`, and `npm pack -w cli --pack-destination .`, then install that local tarball.

## Quality gate boundaries

Native read-only accessibility Checks may use the scoped execution/report contract. Narrow native isolated visual comparison requires a compatible, explicitly approved pinned reference, scope and render profile; safe result metadata only, no protected raw image export or ordinary fallback. Browser file upload/download remain ordinary direct-human-only, denied in protected and scoped CI/recurring paths. The CLI exit codes are 0 complete success, 1 confirmed assertion failure, 2 infrastructure/policy/incomplete/report error and 3 local usage/configuration error. Failure analytics, possible flakiness and AI suggestions must not change native verdicts.

For examples, exit codes and reporting options, see the [CI/CD guide](https://github.com/AlexFilippov-it/wrighttest/blob/main/docs/ci-execution.md), [supported features and limitations](https://github.com/AlexFilippov-it/wrighttest/blob/main/docs/supported-capabilities.md) and [release notes](https://github.com/AlexFilippov-it/wrighttest/releases).
