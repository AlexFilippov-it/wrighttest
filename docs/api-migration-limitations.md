# API migration limitations

Status: v0.7.0 local candidate. Migration means converting selected API definitions into explicit native HTTP Checks, not importing an entire Postman workspace, all OpenAPI dialects or script/runtime behavior. The final supported subset will follow implemented and measured candidate evidence.

| Source feature | Review/transition |
|---|---|
| cURL static URL/method/headers/query/body | Preview supported literals and encoding; reject shell commands, substitutions, files and unsupported flags. |
| Postman v2.1 nested collection | Preview supported request definitions in declared order; choose operations and fill validation or credentials manually. |
| Postman scripts, dynamic variables, OAuth, files | Do not execute or silently recreate. Replace essential logic with supported explicit native assertions/captures. |
| OpenAPI 3.0/3.1 operation | Select Environment, exact inputs, expected status and associated reviewed response schema. |
| OpenAPI local/external references | Only the bounded supported local reference subset; no remote dereference or file reads. |
| Browser traffic | Metadata-only selected observation → draft. No raw HAR/body/token export and no replay consent. |
| Native JSON Schema assertion | Native saved execution and safe reports; standalone generated Playwright export refuses a contract-bearing Check rather than silently dropping the assertion. |
| Existing saved Check/Suite | Preserve its existing identity/configuration unless explicitly changed; import creates selected new checks instead of guessing identity or overwriting them. |

## Upgrading from a local 0.6.0 candidate

Back up the database, secret/configuration state and user-owned artifact volumes before any migration. Restore to a dedicated test database, build the matching source candidate and apply only its verified safe migration path. Confirm prior Checks, Suite/Check IDs/revisions, Shared Blocks, run/AI history, private/auth scopes, SQL, Security, CLI and MCP before using the upgraded copy. Follow the [installation/backup guide](installation.md#updates-and-backup) and current [release notes](release/v0.7.0/release-notes.md). No migration should be applied to the only production database during local acceptance.

Static import redaction is not universal detection of every PII encoding or unusual credential representation. Prefer pre-sanitized definitions and synthetic data; never intentionally embed real client data or secrets in import examples. An unresolved import draft is not executable. Review every diagnostic and explicit requirement; use distinct names and do not silently overwrite current definitions. Do not execute a migrated write-bearing operation merely to test conversion. The external GitHub/GitLab acceptance is deferred to the consolidated pre-publication stage; the current local candidate must not be pushed or deployed.

## Not in scope

A full Postman workbench/script emulator, autonomous remote reference retrieval, full OAuth flows, mocks, GraphQL schema tooling, file/multipart upload migration, API fuzzing/DAST, load testing, automatic POST replay, autonomous scanning, complete browser network capture, visual-regression or accessibility tooling. See [release notes](release/v0.7.0/release-notes.md) for the measured limits.
