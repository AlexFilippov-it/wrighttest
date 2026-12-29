# Private environments (introduced in v0.6.0)

Default is deny. A private target requires BOTH exact operator network pins and an Owner-approved project/environment grant bounded by the current Security Scope. This is not a global enable-private switch. The operator must supply an isolated, routable network path to the exact target; never attach browser to the application's database/control network. Prepare staging credentials and a read-only database role.

Example operator environment values (illustrative private addresses, replace with your exact authorized targets):

```dotenv
WRIGHTTEST_PRIVATE_TARGETS={"web":[{"origin":"https://staging.example.internal:8443","addresses":["10.20.30.5"]},{"origin":"http://api.example.internal:8080","addresses":["10.20.30.6"]}],"sql":[{"host":"db.example.internal","port":5432,"addresses":["10.20.30.7"]}]}
WRIGHTTEST_PRIVATE_BROWSER_TARGETS=[{"origin":"https://staging.example.internal:8443","addresses":["10.20.30.5"]}]
```

Provide DNS resolving only to the exact permitted private addresses. No CIDRs, loopback, link-local, metadata or control-plane targets; all DNS A/AAAA answers must match approved pins. HTTP redirects are scoped independently. Browser private runtime currently supports HTTPS and IPv4 pins; API and SQL use exact IP pins, including eligible IPv6 ULA. Do not disable sandboxing/TLS checks. For an internal CA, mount only its public certificate read-only into isolated-browser using a Compose override, set `WT_BROWSER_CA_FILE=/run/wt-ca/ca.pem`; the child browser client uses existing TLS verification. The stock isolated gateway network uses ICC=false; supply deliberate operator network routing, not broad connectivity or global ICC exceptions. The test-only fixture network is not a production recipe.

In Project → CI/CD (or AI Workspace private environment settings), select the existing Environment, enable private execution and approve only the listed origins and read-only connections; choose expiry not beyond Security Scope. Existing Browser Isolation authorization is also required. Changing or revoking a grant invalidates prior bound CI approval; no ordinary fallback on isolated runtime failure.

## SQL bindings

Create a real read-only connection for each environment. Map a logical name (e.g. `orders-db`) to that environment's connection under Environment SQL bindings. In the Check SQL step select the logical name; the same Check can run in another selected environment only if the binding and scope exist there. Existing direct connection IDs remain supported and are not rewritten. Connection passwords stay encrypted in WrightTest. Validate SQL with an actual limited database role.

## Saved authentication and discovery

Saved browser state is opt-in in the Owner grant, existing isolated Browser authorization and the Check. Never send cookies or storageState to AI. Authenticated discovery is limited to an existing Check with available saved authentication and an explicit human instruction, and only candidate labels already supplied by the user are sent. Unavailable authentication is a blocker, not an automatic anonymous fallback. The current RC verified native saved-auth browser execution on the local synthetic fixture and a native Linux amd64 test host, and tested candidate filtering. Real GPT-6 Luna authenticated Private Discovery and the saved Check run passed on an isolated synthetic fixture; evidence and precise restrictions are in the [release acceptance report](release/v0.6.0/acceptance.md). The same chat can run an existing Owner-approved authenticated private Browser Check with read-only navigation and assertion steps; native scoped CI separately supports authorized HTTP/SQL. Keep sensitive pages and artifacts out of prompts and reports.

The v0.8.0 candidate supports bounded safe accessibility audit in an eligible isolated Browser; visual/image and file actions remain explicitly denied with no ordinary fallback. See [runner capability matrix](visual-quality.md).
