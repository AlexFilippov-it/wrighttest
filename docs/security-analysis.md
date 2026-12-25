# Passive Security Analysis

WrightTest Security observes selected metadata from ordinary authorized Checks, evaluates passive rules offline and helps a human review endpoint coverage and findings. It is not a vulnerability scanner or pentest engine; it does not send extra requests to a target when passive rules are applied.

[Product Tour](product-tour.md) · [AI Workspace](ai-workspace.md) · [Deployment security guide](security.md)

## Set up the environment

1. Open a project, choose an existing environment, and select **Security → Settings**.
2. As Owner, enable a policy with exact HTTP(S) origins and an explicit future expiry. Review its limits. A base URL or saved Security policy is not blanket permission for network execution.
3. Enable traffic collection separately. It is off by default. Configure exact session-cookie **names** only if cookie attribute checks are needed; never enter a cookie value or session token.
4. Run an ordinary permitted Check that exercises the target endpoints. Passive collection is scoped to the current approved origins and bounded per run. It does not independently crawl the site.

## Review evidence and findings

- **Overview:** review pass/fail/not-tested/not-applicable counts and recent activity. Results correspond to stored observations, not the entire application.
- **Endpoints:** review normalized method/origin/path, observations and related runs. Manually add or import an endpoint when you need inventory coverage; a catalog record alone does not provide observed headers or TLS evidence.
- **Findings:** inspect the rule, evidence basis and relevant Run. A failed passive rule indicates an observed mismatch, **not automatically a confirmed vulnerability**. An Owner can explicitly review/record a decision; a later successful recheck does not silently close a finding. Distinguish findings from missing evidence.
- **AI Assistant:** review suggestions and select applicable passive work.
- **Settings:** manage scope, collection and the project model choice as Owner.

The passive catalog has 20 bounded rules covering observed header signals, HTTPS/TLS metadata where available, configured session-cookie attributes, and contract/coverage metadata. It cannot infer a missing observation or claim a full security policy has been enforced.

| Result | Interpretation |
|---|---|
| PASS | Collected evidence meets the specific rule. |
| FAIL | Collected evidence does not meet the rule. Review the context and impact. |
| NOT TESTED | There was insufficient evidence. Collect it with an ordinary approved Check. |
| N/A | The rule does not apply to the observed context. |

## Optional built-in AI review

Configure a compatible provider via **System → AI Providers**; see [AI Workspace setup](ai-workspace.md#1-configure-an-ai-provider). The project can inherit the default or choose a saved override. No model is contacted automatically.

1. Select the known endpoints you want to analyze in **AI Assistant** (up to 20 in-scope endpoints per request).
2. Inspect the exact preview and destination. Confirm the bounded context send; it may incur provider usage. The provider does not get target access.
3. Review the validated suggestions, which are grouped as **Analysis** (applicable rules on saved evidence), **Remediation** (an existing mismatch to investigate), and **Coverage expansion** (missing evidence; a suggested ordinary Check for human review).
4. Select and separately confirm only eligible passive rules. Application uses the original stored observations, rejects changed/stale evidence, and performs no additional network request to the target. Fixes and new Checks are not executed by the analysis.

The projected context excludes raw request/response bodies, cookie values, credentials, artifacts and direct target commands. It still contains operational metadata about your authorized perimeter; share only what your organization permits. Suggestions are not confirmed vulnerabilities or executable instructions.

The separate [Security-read MCP profile](mcp-server.md#security-read-only-profile-security-stage-3) exposes only two scoped read tools through an expiring dedicated token. Human approval is required for any eligible action. Keep this credential separate from ordinary MCP tokens. Manual JSON export/import is also available for trusted external clients.

## Limits

- No active security execution, exploit testing, fuzzing, full vulnerability scanning, automatic attack traffic, or automatic risk acceptance.
- TLS facts refer to the observed response/time and may be incomplete. An absent observation does not prove a TLS failure. Browser metadata does not establish full peer trust or every supported protocol/cipher.
- Headers are bounded observed signals, not a complete semantic audit of CSP, CORS or application authorization.
- Cookie checks use explicitly configured names and observed Set-Cookie attributes without retaining raw cookie payloads; browser cookie storage is not scanned.
- Collection is scope- and budget-limited. Endpoint import, unsupported responses or unobserved routes do not imply complete coverage.
- Full Stage 0 comprehensive E2E, the broader role/API/MCP authorization matrix and production security sign-off were not completed by the targeted v0.5.0 acceptance. Use least privilege, approved test data and a separately reviewed production deployment.

See the detailed [configuration](security-configuration.md), [rule and evidence guide](security-core.md), [finding lifecycle](security-dashboard.md), [AI provider review](ai-providers.md), and [known release limitations](release/known-limitations.md).
