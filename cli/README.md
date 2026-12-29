# WrightTest CLI 1.0.0 (GA candidate)

Scoped client for WrightTest API v1. Install the trusted locally built tarball until publication is explicitly approved. Node 20+; no browser, database or LLM on the CI machine. See repository `docs/ci-execution.md` for exact commands, exit codes and security boundaries. Use a single Owner-approved CI token per environment and revision, never a personal administrator credential. Hosted GitHub/GitLab template acceptance is deferred to the consolidated pre-publication gate; local CLI and report acceptance does not imply hosted completion. License: the accompanying WrightTest LICENSE.

Native read-only accessibility Checks may use the existing scoped execution/report contract; visual and file actions are not supported by the CI/recurring path in the v0.8.0 MVP. See [runner capability matrix](../docs/visual-quality.md).

The v0.9.0 native visual automation gate, failure grouping and monitor integration are covered by the [Continuous Quality runner matrix](../docs/continuous-quality.md). Existing exit-code semantics are independent of analytics.

Final candidate verification and publication are distinct; build trusted candidate tarball before its npm package is published. See [CI/CD](../docs/ci-execution.md) and [supported capabilities](../docs/supported-capabilities.md).
