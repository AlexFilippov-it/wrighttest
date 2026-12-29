# Continuous Quality capability matrix (v0.9.0 candidate)

This document distinguishes the stable v0.8.0 baseline from the v0.9.0 tested subset; remaining combined gates are recorded in [release notes](release/v0.9.0/release-notes.md); a requested capability is not automatically a verified capability.

| Capability | Stable v0.8 baseline | v0.9 scoped implementation / validation |
|---|---|---|
| Visual comparison | Eligible ordinary direct human run; Owner approves immutable compatible baseline | Authorized native CLI READ_ONLY and existing recurring route in stock isolated Compose with exact compatible newly reviewed ordinary reference; metadata only. Actual synthetic CLI PASS/FAIL/ERROR and one native scheduled PASS. No ordinary fallback or claim for arbitrary private target. |
| Accessibility audit | Eligible ordinary/isolated read-only Browser and scoped CLI | Preserve native metadata-only behavior |
| Browser files | Ordinary direct human bounded synthetic upload/download; protected/CI/recurring denied | Unchanged; no recurring writes |
| HTTP/SQL/contract | Existing scoped and read-only native CI/recurring eligibility | Preserve native exit/report behavior |
| Failure intelligence | Existing Run details/failure diagnosis | Deterministic grouping, comparable history, potential flaky; no verdict mutation |
| Monitoring | Existing approved read-only scheduling | Monitor status/incidents/coverage and authorized event delivery, no LLM |
| External issue/alert | Existing alerts | Local HTTP/DB adapter and TLS SMTP synthetic sink verified; real external service verification separately authorized (NOT VERIFIED) |

No raw protected screenshot, DOM, trace, file or credential export is envisaged for these new paths. Missing/incompatible visual baseline, denied scope or unsupported runtime is ERROR/BASELINE_REQUIRED, not PASS; no automatic reference approval. Scoped CI remains exit 0 only for complete success, 1 for confirmed assertion failure, 2 for infrastructure/policy/incomplete errors. Historical runs and existing human permissions remain authoritative.

See [Visual Quality](visual-quality.md), [Failure Intelligence](failure-intelligence.md), [Synthetic Monitoring](synthetic-monitoring.md) and [Integrations](quality-integrations.md).

### Automated visual reference

Use a new eligible ordinary human capture on matching pinned Linux bundled full Chromium renderer; Owner reviews and approves the reference, then explicitly configures existing Browser Isolation permission on the same Check/Environment. The approved hash, family revision/version, preceding definition/scope, renderer/profile, viewport/DPR, region/masks/thresholds must all match. Old v0.8 references lacking renderer proof are not automatically promoted. Browser-only read-only Check, no saved auth, HTTP/SQL or file actions inside the same visual Check. Private/protected contexts with no already eligible compatible reviewed reference fail closed; the trusted isolated job compares PNG internally and returns safe numeric metrics/verdict, not actual/diff PNG or protected capture. Real Mac synthetic fixture demonstrated CLI 0/1/2 and one approved scheduler tick; no claim about arbitrary private production sites.
