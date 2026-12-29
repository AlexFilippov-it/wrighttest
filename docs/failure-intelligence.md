# Failure Intelligence (v0.9.0 local candidate)

Failure Intelligence extends existing Runs and Failure Diagnosis. It separates immutable execution evidence from the team's diagnostic workflow. Measured behavior is tracked in [release notes](release/v0.9.0/release-notes.md).

## Investigate a repeated failure

In project Runs open **Failure intelligence**, choose an Environment and Check/Suite, then inspect the failure group and its actual occurrence Runs. Follow links to the existing step evidence and comparable last successful Run, if any. An absent known compatible success is not a fabricated baseline. A group is not an incident period, an external issue, or proof of the underlying application's root cause.

The fingerprint binds project, Environment, Check, compatible native definition binding, immutable revision IDs/timestamps, scope/private/isolation revisions, active baseline, actual browser runtime/profile, data case index, step and normalized safe failure/assertion code/signature. Generated or captured dynamic inputs, saved authentication, missing native proof/environment, changed relevant binding or actual baseline are UNKNOWN rather than guessed. Do not merge unrelated failures simply because they have the same HTTP status or model-generated explanation. Historical Runs with missing metadata are not assigned invented revisions. A repeated event for the same Run must not increase the count. Unknown failures remain separate per Run. Last comparable PASS is strictly earlier than the failed Run.

Separate observed facts, plausible explanation and missing information. For example, an HTTP status 500 is observed, but the reason may be an application defect, environment dependency or other cause. A contract type failure or a visual mismatch is evidence of the asserted behavior, not an instruction to weaken the assertion. Respect scope and evidence restrictions.

## Potentially flaky

A mixture of successful and failing *comparable functional attempts* can be marked **Potentially flaky**. The exact rule is the latest 20 comparable functional PASS/ASSERTION FAIL attempts in the preceding 30 days: at least 4 attempts, both outcomes present and at least 2 PASS↔FAIL switches. ERROR and CANCELLED are excluded and counted separately. The UI shows the actual attempt sample and switches. A potentially flaky test may in fact expose an intermittent application defect. This is diagnostic information, not a way to make CI green.

The original assertion failure remains exit 1 and historical FAIL. Do not retry until PASS, quarantine, change severity, rewrite expected behavior or automatically repeat a mutation. Manual rerun remains a separate native Run, with existing authorization.

## Acknowledgement and resolution

Group workflow status controls investigation only. Owner/Editor can transition OPEN → ACKNOWLEDGED → RESOLVED → OPEN with a reason and revision check; Viewer reads. A later real compatible failure can open a new episode; stale events cannot. A resolution does not change older Run verdicts. For related monitoring incidents see [Synthetic Monitoring](synthetic-monitoring.md), and for separately approved issue linking see [Integrations](quality-integrations.md). Native grouping and analytics do not require a model; AI explanations, when requested, must stay grounded in safe facts and state uncertainty.
