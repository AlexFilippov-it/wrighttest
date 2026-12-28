# Optional isolated AI Browser runtime

## Compose profile (current candidate)

The ordinary WrightTest Runner is unchanged. The optional `isolated-browser`
Compose profile provides the existing externally approved AI Browser path
without starting it by default. Follow the [Installation Guide](../../docs/installation.md#optional-isolated-browser-profile)
for matching Compose and seccomp files, secret generation, source/HUB commands,
Owner policy approval and disabling the optional services. No host Docker CLI,
Node installation, Docker socket mount, privileged container or external port
publication is needed for this profile.

**v0.6.0 local acceptance:** a native Linux amd64 clean Compose build of all five images and a private Browser → HTTP → SQL Suite passed; the authorized test resources were removed. The local mixed-platform Compose profile also passed. See the [v0.6.0 acceptance report](../../docs/release/v0.6.0/acceptance.md) for precise measured claims. Hosted pre-publication gates remain unverified.

**Historical v0.5.0 runtime probes:**
The browser/gateway ran native ARM64 and the base application images ran AMD64
under Apple Silicon emulation. Both final AMD64 browser and gateway images built successfully. The final
AMD64 Chromium runtime under ARM emulation failed effective Seccomp-BPF/TSYNC
readiness and refused execution (sandbox probe exit 1), as expected.
A subsequent separate native Ubuntu 24.04.5 amd64 probe with the pinned
official Playwright 1.61 base, verified locked npm packages and the same
release seccomp profile/checker passed effective Chromium sandbox and direct
Unix-socket control. The probe used network-none, nonroot, read-only, cap-drop
ALL and no-new-privileges, no target traffic; two renderers demonstrated the
required namespace/Seccomp evidence, including Seccomp-BPF/TSYNC. Temporary
probe resources were removed; pre-existing production resources were unchanged.
The full exact final image transport did not complete. Native Linux amd64 and
arm64 full Compose/GitHub Actions matrix gates must pass for the exact release
revision before publishing the two multiarch runtime images. This is not a
full native stack or executed hosted CI result and does not imply ARM64 support
for the base application images.

### Current Compose boundaries

- Browser service `network_mode: none` (loopback only); no host mounts, provider
  credentials, Docker socket, database/Redis network or gateway-management socket.
  Browser control and proxy data use separate Unix-domain sockets; management
  credentials are held by backend and trusted gateway, not browser. The browser
  receives challenge-bound, short-lived, signed authorization tickets, not a
  static gateway credential. Replay, expiry and restart invalidate grants.
- The gateway has a dedicated IPv4 egress network and no backend/database/Redis
  network attachment. Inter-container communication is disabled on egress; IP
  forwarding and IPv6 are disabled. The gateway is trusted, not an arbitrary
  untrusted workload. A compromised gateway, Docker daemon or host kernel is
  outside the browser isolation claim.
- Both services run nonroot, read-only, cap-drop ALL, no-new-privileges, bounded
  CPU/memory/PIDs/tmpfs. Chromium must pass effective sandbox checks at readiness
  and actual job launch using the supplied Playwright-based seccomp profile.
  Renderer evidence includes UID 1000, no effective capabilities,
  NoNewPrivs=1, Seccomp=2 and nested PID namespaces. No sandbox-disabling flags.
  Failure shuts the isolated path; do not broaden seccomp, add capabilities or
  use unconfined/privileged mode.
- The trusted gateway permits bounded tunnels to exact approved HTTPS DNS
  origins with pinned IPv4 and CONNECT/SNI matching. Private HTTPS origins require
  separate exact operator pins and an explicit Owner grant; see the
  [private environment guide](../../docs/private-environments.md). Encrypted HTTP is not
  intercepted; application per-request Scope checks independently enforce
  actual HTTP authority, method and redirects. A missing runtime or rejected
  authorization cannot fall back to unisolated external Browser execution.
- Native worker/Check/result semantics are preserved. An active browser or gateway
  restart disconnects the previous isolated job; prior grants are rejected and a
  new browser job does not inherit earlier cookies. This is targeted recovery
  evidence, not hard-host crash or arbitrary exactly-once side-effect assurance.

### Historical v0.5.0 local acceptance and release gates

Controlled fixture A/B route.fetch and cancellation passed with unapproved
network attempts rejected. The browser had no route, nine internal TCP targets
were denied and five worker negative controls passed. Browser/gateway restart,
challenge replay and expired/old ticket rejection passed. A controlled
self-healing rerun preserved the same Check and passed with no new AI call.
A separate fresh stock profile also passed all seven services, 44 migrations,
health/login/proxy, ordinary Browser 4/4, fresh native ARM64 effective sandbox
and expected socket/temporary-directory checks without fixture flags.
The upgraded synthetic database migrated 24→44 and preserved earlier history;
its ordinary browser replay remained 4/4. Production network mode and the actual
public read-only Browser workflows were checked without fixture flags: two
approved sites each passed 6/6; one exact same-Check replay passed with zero new
AI calls. Earlier intent failures failed closed; a narrow visible-text
validation fix passed its focused regression. See the [release notes](../../docs/release/v0.5.0/release-notes.md)
for final functional smoke evidence and remaining gates.

The previous published runtime images are `sacha1bu/wrighttest-isolated-browser:0.5.0` and
`sacha1bu/wrighttest-isolated-gateway:0.5.0`. Use matching verified published tags; the 0.6.0 candidate is source-built and unpublished. The
source build uses `backend/isolated-browser/Dockerfile.compose`, with separate
`browser` and `gateway` targets. The required seccomp file is
`backend/isolated-browser/compose-seccomp.json`. Keep it from the exact release
checkout. The pre-release local probes described here did not perform a live production deployment or native hosted CI; consult the exact revision’s CI results.

## Legacy host-operator preview (historical acceptance)

The previous host-based implementation remains an explicit alternative for
trusted developers (`WRIGHTTEST_ISOLATED_BROWSER_RUNTIME=host`). The fixed local
image is now `wrighttest-isolated-browser:1.61.0-v2` (old v1 is rejected), with the
same sandbox profile and per-job verification. The following preview notes and
24 December observations describe the earlier validated design, **not
post-hardening v2 host-path acceptance**; consult the matching release revision’s host-path CI results.


The regular WrightTest Runner is unchanged. The externally approved AI Browser
path may use this independent optional Docker runtime only when configured by
the operator and after successful authorization/plan confirmation. Failure to
launch means the Check fails closed; it does not switch back to native Chromium.

## Build and configure

With WrightTest's locked dependencies already installed, on the **local trusted
Docker host**:

    backend/isolated-browser/build.sh

The dedicated fixed-name image is based on the official Playwright 1.61.0 image
pinned by digest. Only the matching installed JavaScript Playwright packages and
small runtime scripts are copied; the host browser cache is excluded. No
container runs continuously. The host controller uses a local Unix Docker
context, not an SSH/TCP Docker daemon. Root environment opt-in:
`WRIGHTTEST_ISOLATED_BROWSER_ENABLED=1` plus `WRIGHTTEST_ISOLATED_BROWSER_RUNTIME=host`. The browser container never receives
Docker socket access, database/Redis credentials, host mounts or a published port.

Production-like policy accepts canonical HTTPS DNS origins (port 443, not
literal IPs). All DNS answers must be public unicast; one IPv4 address is pinned
for each exact origin and the proxy does not resolve names again. Any public
staging pilot still requires separate owner approval and a successful local
release gate. IPv6-only targets, private external networks, custom HTTPS ports,
and trust-store customization are not supported by this preview.

## Network and process boundaries

For each Check, launch builds a dedicated Docker bridge with
gateway_mode_ipv4=isolated, internal=true, IPv6 disabled. The browser has that
one network only, no default route and no host bridge gateway. A small trusted
Node proxy has the private ingress side and a separate dedicated egress
network; IPv4 forwarding is disabled. The proxy authorizes exact CONNECT
authority and checks its bounded initial TLS ClientHello SNI against the
approved origin before opening a socket to its pinned address. Encrypted TLS
traffic is not intercepted and certificate validity is still checked by the
existing browser request context. ECH or unavailable public SNI fails closed.
The encrypted HTTP authority cannot independently be read by the proxy; normal
WrightTest per-request guard remains required. This is not a proof against a
compromised kernel or Docker daemon.

The trusted host connects to the private loopback Playwright server through a
one-client loopback stdio relay using docker exec, with no port publication.
The same ordinary Browser object, Step execution and result handling can be
used. For the worker's actual path, route.fetch(maxRedirects:0,maxRetries:0)
executes through the *remote* Playwright request context configured with the
proxy; the backend host does not fetch the browser target. Unapproved origins,
redirects, service workers and WebSocket traffic still need the existing
ordinary request guard. No alternate runner. No security scanner.

Each proxy has a fixed deadline (maximum 15 minutes), 16 concurrent connections,
connection budget, and per-socket timeout. The normal worker enforces the
actual per-request and per-origin/project limits independently. Both containers
run nonroot, no capabilities, no-new-privileges, read-only root, bounded tmpfs,
pids, memory and CPU; browser 768 MiB / 1.5 CPUs, gateway 128 MiB / 0.5 CPU.
No background browser remains while idle. The process deadline also applies if
the controlling process disappears. Explicit close/cancellation removes only
containers/networks bearing the exact generated job label and checks that none
remain; a cleanup error is not silently treated as success. Hard host/daemon
failure and orphaned empty bridge reconciliation are not yet exercised; operator
may identify expired owned resources by the job/deadline labels, never prune
other Docker resources.

## Own local fixture acceptance only

    node --test backend/isolated-browser/tls-authority.test.cjs
    node --import tsx backend/isolated-browser/acceptance.ts

The harness creates two disposable local fixture networks and containers using
the installed node:23-alpine image and throwaway self-signed TLS certificates,
then removes those exact resources. It sets test-only env names and never
contacts a third party. To set up the exact synthetic network manually, use a
unique name wt-isobrowser-fixture-<unique>, Docker internal bridge
gateway_mode_ipv4=isolated, and io.wrighttest.isolated-fixture=1 label on both
network and fixture container. Use the private IPv4 of that exact labelled
member. NODE_ENV=test and WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK=<name> are
required; the test gateway has only the isolated fixture net as egress. This
path is unavailable in production. Test permits plain HTTP to the exact private
fixture origin (Playwright APIRequestContext tunnels HTTP via CONNECT) and
HTTPS to the pinned fixture port 443, with certificate validation intact.

24 December local runtime observation: two independent HTTP fixture UI
scenarios via actual remote route.fetch PASS, direct TCP attempts from
the isolated container to both fixture IPs denied; explicit proxy attempt to
the unapproved other fixture denied HTTP 403. Browser had no default route and
gateway /proc/sys/net/ipv4/ip_forward was 0. Remote route.fetch rejected an
invalid self-signed TLS certificate on both fixtures (actual worker path);
unrouted Chromium HTTPS failed closed at transport and was not claimed as a
certificate-specific result. Exact fragmented SNI, mismatch, absent public SNI,
ECH and malformed handshake targeted tests PASS. Second job cancelled by
AbortController, zero labelled job resources remained. Latest launch 1.218s /
0.762s, UI 90ms / 98ms; sampled browser RAM 170.1 / 174.9 MiB, proxy 11.05 /
10.94 MiB, sampled CPU 0.01% / 0% and 0.09% / 0.04%. These are low-load
snapshots, not a sustained CPU benchmark. Image size 2,503,349,601 bytes
including official base size 2,485,604,576; added 17,745,025 bytes. Public
staging, high load, host crash, and repeated parallel jobs NOT TESTED.
