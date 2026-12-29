# Visual Quality: choose a supported runner

The v0.8.0 local candidate adds native Browser quality steps: [Compare screenshot](visual-regression.md), [Accessibility audit](accessibility-testing.md), [Upload file / Download and assert](browser-file-testing.md). These are deterministic native checks: AI may propose or insert a typed draft; it does not determine the verdict or approve a baseline, fixture, permission or write.

## Runner capability matrix

This table describes the historical v0.8.0 implementation; for the new narrow automated visual path see [Continuous Quality v0.9](continuous-quality.md). See the [release notes](release/v0.8.0/release-notes.md).

| Action | Ordinary direct human Browser | Isolated/private Browser | Native scoped CLI / CI / recurring |
|---|---|---|---|
| Compare screenshot | Eligible synthetic ordinary page, active Scope, explicit Owner baseline approval; images only via scoped human UI | Denied, image evidence restricted; no fallback | Denied; no baseline auto-approval or raw image export |
| Accessibility audit | Local axe-core scan; document or selected unique region | Local isolated axe-core scan with exact approved scope; safe metadata only | Supported in eligible read-only Browser Checks/Suites, safe structured verdict |
| Upload file | Single registered synthetic asset; exact target and separate one-shot human approval | Denied; no fallback | Denied for this MVP; no recurring write |
| Download and assert | Single event, filename/size/hash, metadata only, approved origin | Denied; no fallback | Denied for this MVP |
| Existing Browser/API/SQL/contract | Existing scoped runtime behavior | Existing individually approved mechanisms | Existing revision-bound native execution |

A Check containing quality actions is Browser-only. Compose them with ordinary HTTP/SQL/contract Checks in a Suite rather than placing all actions in the same Check. Do not remove protections or relocate sensitive pages to ordinary execution to get an image or file result. Separate human direct runs are needed for baseline creation and file execution in this candidate; AI Workspace can author typed steps subject to capability checks, but cannot bypass that boundary. Existing Playwright spec/project export does not silently drop native quality steps: use the native application, or manually implement the equivalent in a separate code-based test.

## Interpreting results

The normal result view distinguishes a confirmed quality assertion failure from unsupported, invalid, missing-baseline, incomplete, policy or infrastructure errors. Native scoped CLI uses the established exit contract: 0 complete success, 1 confirmed functional failure, 2 error/incomplete/policy. JUnit/Allure export only safe approved data, not raw screenshots, file contents, DOM, trace or secrets. A tooltip, model explanation or successful test on another platform does not approve the current run.

These workflows do not certify WCAG, provide a distributed device farm, cloud screenshot service, arbitrary file store, or full visual coverage of all browsers and operating systems.
