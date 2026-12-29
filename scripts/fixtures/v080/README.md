# v0.8.0 synthetic Visual Quality acceptance fixture

This fixture is only for a newly named, disposable local Compose project. It exposes fixed synthetic data, not a catalog, file store or proxy. The fixture never reads caller-supplied paths, writes files, forwards requests, serves the source directory, logs raw requests, or exposes a control endpoint on either web interface. Do not mount real credentials/documents, existing volumes or application secrets.

## Dedicated topology and preparation

- Ordinary browser: `http://10.208.80.3:8080/product` on a dedicated internal `10.208.80.0/28` bridge with the backend. No host port is published for the fixture.
- Protected browser: `https://private.v080.wt-fixture.test:8443/product` resolves through the fixture-specific pin `10.208.81.3` on the test-only gateway egress bridge `10.208.81.0/28`. Isolated Browser remains network-none. This does not grant ordinary runners or the gateway access to other application services or enable forwarding.
- Operator-only control: container loopback `127.0.0.1:8081`, exact host and fresh disposable bearer secret required. Control is not mounted or published in host/backend/browser/gateway. Use the helper with `docker compose exec` only. No raw canary values or uploaded bytes in its response.

Before starting, verify these subnets and selected application host ports are unused. Use a new project-specific ignored environment file and generate each synthetic secret independently. Never reuse existing settings or a real token. Keep the fixture TLS files in an owner-only ignored directory. In repository root:

```bash
umask 077
mkdir -p output/v080-acceptance/private-fixture
cd output/v080-acceptance/private-fixture
chmod 700 .
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=WrightTest v080 synthetic CA' -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj '/CN=private.v080.wt-fixture.test' -keyout server.key -out server.csr
printf 'subjectAltName=DNS:private.v080.wt-fixture.test\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -days 2 -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -extfile server.ext
rm ca.key server.csr server.ext ca.srl
# The directory is mode 0700. Read-only bind mounts are used for synthetic fixture-only TLS.
chmod 444 ca.pem server.pem server.key
cd ../../..
```

Set private environment file `output/v080-acceptance/.env.compose-v080` mode 0600; use separate random values from `openssl rand -hex 32` for `WT_V080_FIXTURE_CONTROL` and `WT_V080_FIXTURE_CANARY`, plus normal distinct installation/isolated-browser secrets and unique loopback publication ports. Exact operator allowlist:

```dotenv
WRIGHTTEST_PRIVATE_TARGETS={"web":[{"origin":"http://10.208.80.3:8080","addresses":["10.208.80.3"]},{"origin":"https://private.v080.wt-fixture.test:8443","addresses":["10.208.81.3"]}],"sql":[]}
WRIGHTTEST_PRIVATE_BROWSER_TARGETS=[{"origin":"https://private.v080.wt-fixture.test:8443","addresses":["10.208.81.3"]}]
```

When the acceptance operator coordinates the start, an example isolated new project command is:

```bash
dc() { docker compose --env-file output/v080-acceptance/.env.compose-v080 -p wrighttest-v080-acceptance -f docker-compose.yml -f scripts/fixtures/v080/compose.fixture.yml --profile isolated-browser "$@"; }
dc up -d --wait
```

Do not run this against the existing local deployment. Scope approval is separate from network pins. The synthetic CA is passed only to the fixture and dedicated isolated browser, never disables TLS validation globally.

## Exact synthetic product, fixture and controls

- Product heading `#product-heading`, **Sample lamp**; region `#product-details`, name **Product details**; visible price **Price: 3200 RUB**; **Product note** field `#product-note`.
- Initially accessible label. Timestamp `#product-timestamp` displays a fixed-width, explicit changed counter; changing the test state between captures deterministically changes it without sleeping or depending on clock time.
- Click **Download specification** (`#download-specification`); actual browser event from GET `/download/specification`, exact name `specification.txt`, bytes **89**, SHA-256 `101368712c577e5f03a8e68940ff76f7542bb06f522a56fd9ed2d63577798b5f`. Asset source: [specification.txt](specification.txt). MIME sent as text/plain; a browser assertion must report NOT VERIFIED when MIME is unavailable.
- The upload page `/upload` contains **Specification file** (`#specification-file`) with no automatic submission. After approved registration and selection of the exact 89-byte fixture, click **Upload specification** (`#submit-specification`): one real POST /upload returns **Specification accepted** and exact static name/size/hash. The app expects one multipart field `specification` of type text/plain and exact bytes; rejects malformed, wrong file, extra fields/parts, more than 4KiB file or 8KiB wire size, and never writes an upload. Counter `uploadAttempt` records attempts; `uploadAccepted` records exact accepted files. Negative preflight scope/asset/size tests must not increment either.
- `/download-cases` offers **Download slow specification** and **Download unsafe filename**. Slow streams one byte, pauses for 12 seconds, then completes unless canceled; max two active slow streams. Server exposes an intentionally unsafe Content-Disposition `../specification.txt` only on the latter synthetic endpoint. Chromium may sanitize the filename before reporting its suggestion; test incorrect expected safe filename plus parser rejection of an unsafe expected name rather than claim Chromium preserved an unsafe path. Download always returns the fixed bytes and creates no server file.
- `GET /api/product` returns the same product as safe JSON for native old HTTP/Schema regression. It is not a new order/mutation endpoint.

Operator control helper, executed in the **exact disposable project**:

```bash
dc exec -T v080-fixture-quality node /fixture-src/control.cjs state
dc exec -T v080-fixture-quality node /fixture-src/control.cjs set '{"changedCss":false,"missingLabel":false,"timestamp":2,"privateCanary":false}'
dc exec -T v080-fixture-quality node /fixture-src/control.cjs set '{"changedCss":true,"missingLabel":false,"timestamp":2,"privateCanary":false}'
dc exec -T v080-fixture-quality node /fixture-src/control.cjs set '{"changedCss":false,"missingLabel":true,"timestamp":2,"privateCanary":false}'
dc exec -T v080-fixture-quality node /fixture-src/control.cjs set '{"changedCss":false,"missingLabel":false,"timestamp":2,"privateCanary":true}'
dc exec -T v080-fixture-quality node /fixture-src/control.cjs reset
```

Each set requires all four exact typed fields; unknown keys, queries, wrong host/secret and all web-interface requests to control paths are rejected. CSS changes only background/border of the product region; business heading/price remain constant. Removing label deliberately makes the same input fail the axe label rule. Private canary appears **only** on HTTPS when enabled, as a synthetic test value inside the region; use it for prohibited raw artifact/AI-context leak tests, never as a business assertion or input. Verify the default state before public screenshot capture and never use a real password. The control response contains bounded aggregate route counters and fixture metadata, not request payloads or canaries. Reset clears counters only when no slow download is active.

## Risk-focused acceptance sequence

1. Reset fixture. Missing baseline must not PASS. Capture candidate for `#product-details`, mask `#product-timestamp`, approve explicit desktop baseline; normal and repeat native comparison PASS. The fixture cannot approve anything.
2. Set timestamp 2, no CSS or label changes: masked comparison PASS. CSS changed true: same heading/price, Visual FAIL, changed pixels visible; explicit new revision approval only after reviewing. Old failure/baseline history persists. Reset CSS before accessibility tests as appropriate.
3. Full or scoped a11y positive results; missingLabel=true → label violation, compare actual impact and rule ID. Raise no production issues from these fixtures.
4. Register the fixed file using supported project asset workflow. No submit before clear synthetic authorization. Check actual app accepted confirmation and one upload count delta. Test wrong/other project/revoked IDs without endpoint hit. No raw file bytes go to LLM.
5. Native download assertion with exact filename, 89 bytes, expected SHA PASS. Wrong hash FAIL; slow cancellation/timeout ERROR with no local persisted payload; unsafe expected name rejected. Compare metadata counters and clean temporary runner state.
6. Protected target allowed only with exact project/environment Scope and operator pin; inspect actual supported capabilities, test fail-closed for unsupported operations and no fallback. Toggle synthetic private canary, scan **only accessible safe verdict/report/provider projections**, not secrets. Do not expose protected screenshot/body/DOM via diagnostics.
7. Real GPT-6 Luna authoring and precise insertion use actual labels and fixture references above, controlled by parent acceptance; this fixture never invokes AI. Native replay is independent of model.
8. Keep all counters and output synthetic; clean only the exact disposable Compose project/resources after acceptance. No broad image/volume prune.

Static fixture-only unit test, no server or Docker started: `node --test scripts/fixtures/v080/quality.test.cjs`. Real product browser, Playwright and native assertion results must be recorded separately in the full v0.8 acceptance.
