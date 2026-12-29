# Synthetic Monitoring (v0.9.0 local candidate)

Synthetic Monitoring builds on saved read-only Checks/Suites, the existing Schedules service and native scoped executor. It is not a new browser engine, external uptime service, or arbitrary recurring action system. Measured transition acceptance is documented in [release notes](release/v0.9.0/release-notes.md).

## Configure and approve

1. In project **Schedules → Synthetic monitors**, choose a saved compatible read-only Check/Suite and the approved Environment. Prepare a disabled monitor on the exact existing target (no duplicate Suite). Cadence: 15, 20, 30, 60, 120, 180, 240, 360, 480, 720 or 1,440 minutes, IANA timezone; the existing scheduler calculates occurrences.
2. Select consecutive functional failure threshold (1–5, default 2), success recovery threshold (1–5, default 1), and up to 10 already authorized versioned alert destinations. A monitor plan is not itself permission to run or send external messages. Use **Review exact monitor activation** and separately activate as Owner; the preview binds target definition, scope revision, destination revisions, cron and timezone. Edit only while disabled; reapproval is required for changed definitions/permissions.
3. In the monitor history review planned tick, actual start/end, outcome, last success, latest observation and next schedule. Pausing or revoking authority does not prove a system healthy.
4. Distinguish real assertion failures from ERROR, missing/late tick, canceled work or policy refusal. The latter describe the observation mechanism's availability and must not be used as evidence of target outage.

No automatic calls to a model occur for ticks, test results or incident transitions. No recurring writes, upload/download, click/submit or unsafe mutation actions. Native monitor configuration restricts accepted steps to approved read-only navigation/wait/assertion/capture/API/SQL/a11y/visual actions; runtime applies its own independent guard.

## Incident and delivery behavior

Monitor state distinguishes UNKNOWN, HEALTHY, DEGRADED, INCIDENT_OPEN, RECOVERED, PAUSED, UNAVAILABLE and STALE (no observation for more than twice cadence). UNAVAILABLE/SKIPPED breaks consecutive functional streaks without closing an incident or implying target outage. A repeated failing observation should not repeatedly open the same incident; recovery refers to a later successful observation on that same monitor and approved version. A maintenance/silence interval suppresses notifications under explicit bounded policy; the UI still shows the observation state. Replay/restart and delayed facts must not turn old observations into new transitions.

A monitor incident is a period of failed observations, not the same as a compatible failure group. A single target may produce multiple failure groups during an incident. Review [Failure Intelligence](failure-intelligence.md). Alerts are delivered asynchronously through separately configured and explicitly approved destinations; compare delivery history rather than assuming a notification was received.

## Coverage, not SLA

Use the measured sample and period, including planned/executed observations, actual passes/failures, infrastructure/error/skip and paused or missing coverage. The observed successful fraction is a synthetic measurement, not an SLA or proof of application availability for all users. The bounded 24h / 7d coverage is distinct from incidents, not an SLA. Native occurrence is bound to the exact cron tick with a 20-second acceptance window; there is no unbounded missed-tick catch-up. Local adapter success does not establish availability of real third-party Slack/Telegram/Jira/Linear/SMTP providers.

Read [Recurring execution](recurring-execution.md), [Integrations](quality-integrations.md) and [the runner capability matrix](continuous-quality.md) before enabling recurring monitors.

Local acceptance observed one actual elapsed tick and additional explicitly accelerated native transitions. Repeated FAIL, late observations and restart did not duplicate the two OPEN/RECOVERY deliveries. Final revoked-scope test disabled the schedule, revoked authority and refused new target requests with state UNAVAILABLE rather than HEALTHY. A transient isolated lease caused three pre-step UNAVAILABLE results with no asserted root cause; later runs succeeded without bypass. This does not claim prolonged production availability.
