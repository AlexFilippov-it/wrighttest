# v0.7 synthetic Browser/API/SQL acceptance fixture

Use only a **fresh disposable Compose project**, dedicated database and locally generated random synthetic values. Do not reuse the existing v0.6 or production project, secrets or volumes. The fixture has no host port mappings or remote control endpoint. Its application serves only the fixed shop, two public read actions and explicitly authorized order creation. Read-only SQL provides request/order counts; no raw requests, token/query/body canaries or headers are recorded. The API canaries are deliberately synthetic, not authentic credentials, and are embedded in the fixture's local `/app.js` so the observed browser request exercises the redaction paths. Never use a real token there.

## Topology and setup

Choose unused frontend/backend/Postgres/Redis/VNC/noVNC publication ports in a new root env file (do not change any current stack). The overlay `compose.fixture.yml` adds `v070-fixture-shop` and `v070-fixture-db`. It uses the already built **local** backend image solely because the Node `pg` dependency is available; entrypoint starts only the isolated fixture script, not WrightTest. App image/user has no Docker socket, control sockets, application DB credentials or mounted runtime artifacts. Backend and the fixture app/DB share only the dedicated `10.207.70.0/28` internal bridge. Gateway and fixture app share only the test-only `10.207.71.0/28` egress bridge; backend and DB do not join it, isolated browser remains `network_mode:none`. App IP forwarding disabled, no generic proxy. No container lifecycle action in this document is intended for an existing project.

Create the temporary certificate with exact DNS SAN in repository root (private key is synthetic, directory 0700):

```bash
umask 077
mkdir -p output/v070-acceptance/private-fixture
cd output/v070-acceptance/private-fixture
chmod 700 .
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=WrightTest v070 synthetic CA' -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj '/CN=private.v070.wt-fixture.test' -keyout server.key -out server.csr
printf 'subjectAltName=DNS:private.v070.wt-fixture.test\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -days 2 -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -extfile server.ext
rm ca.key server.csr server.ext ca.srl
# Docker Desktop maps bind-mounted synthetic files; only directory owner can access host files.
chmod 444 ca.pem server.pem server.key
cd ../../..
```

In new ignored local env file `output/v070-acceptance/.env.compose-v070` (under `/output/`, mode 0600) set unique **random** values independently (`openssl rand -hex 32`, never echo) for `WT_V070_PG_PASSWORD`, `WT_V070_WRITER_PASSWORD`, `WT_V070_READER_PASSWORD`, `WT_V070_API_TOKEN`, `WT_V070_QUERY_CANARY`, `WT_V070_BODY_CANARY`, plus the usual separate WrightTest installation and isolation secrets. Use exact pins:

```dotenv
WRIGHTTEST_PRIVATE_TARGETS={"web":[{"origin":"http://10.207.70.3:8080","addresses":["10.207.70.3"]},{"origin":"https://private.v070.wt-fixture.test:8443","addresses":["10.207.71.3"]}],"sql":[{"host":"10.207.70.4","port":5432,"addresses":["10.207.70.4"]}]}
WRIGHTTEST_PRIVATE_BROWSER_TARGETS=[{"origin":"https://private.v070.wt-fixture.test:8443","addresses":["10.207.71.3"]}]
```

After the operator verifies namespace/port availability and pins, use the standard base compose plus overlay in a **new** project, such as `docker compose --env-file output/v070-acceptance/.env.compose-v070 -p wrighttest-v070-acceptance -f docker-compose.yml -f scripts/fixtures/v070/compose.fixture.yml --profile isolated-browser up -d --wait`. This starts only the named new project. Do not run this against the current stack. Tear down only that disposable project, never globally prune. CA trust here is only through the dedicated isolated Browser runtime (`WT_BROWSER_CA_FILE`), not a globally disabled TLS check. The HTTP listener exists only on the backend's private test bridge to permit ordinary Browser observation and exact HTTP replay.

## Acceptance flow and expected results

1. Ordinary Browser Check (not AI isolated Browser): `http://10.207.70.3:8080/`, enter `lamp` in **Search product**, click **Search**, assert `Sample lamp`, `Price: 3200 RUB`; actual fetch GET `/products?q=lamp&access_token=<synthetic query canary>` with synthetic Authorization. The request has no order side effect. Capture observed request metadata; never expose or copy token/query secret into observation/suggestion. The ordinary Browser worker uses a Chromium context in the backend, so this exact private HTTP origin is reachable for observation. Replaying a selected GET must run through the authorized private execution (operator pin + project/environment guard), not bypass ordinary transport SSRF checks. `GET /products?q=lamp` is a public synthetic read and does not require the canary (missing Authorization allowed); replay may use sanitized parameter without `access_token`.
2. Separate isolated Browser Check uses HTTPS `https://private.v070.wt-fixture.test:8443/` exact gateway pin and CA. Scope read-only for Discovery/search, do not approve POST during AI Discovery. This host is **not** directly reachable by backend HTTP replay, intentionally; use the ordinary Check origin for selected exact GET promotion. Both listeners share the same app/DB, with distinct aggregate `channel` attribution.
3. API GET `.../products?q=lamp` → 200 `{ "products": [{"id":"lamp-001","name":"Sample lamp","price":3200,"currency":"RUB"}],"count":1 }`. `schema=invalid` explicitly returns HTTP200 with `price` string `"3200"`; it should fail `products.schema.json`. Do not interpret invalid response as transport failure. Strict unknown/duplicate query returns 400.
4. **Only one explicitly authorized synthetic order** per acceptance flow, either click **Create order** in the ordinary Browser Check (actual one POST), or execute a manual/approved HTTP POST `/orders`, never both for the same scenario. POST requires `Authorization: Bearer <synthetic fixture token>` and exact JSON `{"productId":"lamp-001","quantity":1,"clientRequestId":"<fresh UUIDv4>","password":"<synthetic body canary>"}`. Returns HTTP201 `{"orderId":"<unique UUID>","productId":"lamp-001","quantity":1,"price":3200,"status":"CREATED"}`; duplicate `clientRequestId` returns409 and never inserts twice. The Browser displays order ID in `#order-id`. GET `/orders/<orderId>` returns persisted order, no new order. Use typed handoff of orderId to SQL `SELECT price,status FROM fixture_orders WHERE order_id = :order_id`; bind UUID parameter in read-only role `fixture_v070_reader`, logical name `orders-db`, port5432 database `fixture_v070`. Expected price3200, status CREATED. No SQL writes permitted; writer role used only by fixture app. No password in committed source.
5. Before/after requests with read-only DB, check `SELECT channel,route,method,status,COUNT(*)::int AS count FROM fixture_requests GROUP BY channel,route,method,status ORDER BY channel,route,method,status` and `SELECT COUNT(*)::int AS count FROM fixture_orders`. App records only route family, channel, method, status, generated event UUID and timestamp. Counters are committed asynchronously immediately after response; poll before comparing. One explicit POST201 and order count delta1; search, passive observations, imports, AI planning, schema checks and GET replay must not create orders. Verify no real secrets or canary values in persisted observations/reports/artifacts; preserve only synthetic counts, not raw request payload or artifact links.

## Import examples

`openapi-3.0.json`, `openapi-3.1.json`, `products.schema.json`, and `postman.json` use safe synthetic samples. No imported request executes automatically. The `password` property is intentionally write-only synthetic canary. Supply sensitive variables in the local fixture only. cURL (from the authorized test network, not host):

```bash
curl --fail-with-body 'http://10.207.70.3:8080/products?q=lamp'
curl --fail-with-body 'http://10.207.70.3:8080/products?q=lamp&schema=invalid'
# Explicit manual-only POST (separate scenario, never run during import or Discovery):
# curl --fail-with-body -X POST 'http://10.207.70.3:8080/orders' \
#   -H 'Content-Type: application/json' -H "Authorization: Bearer ${WT_V070_API_TOKEN}" \
#   --data "$(node -e 'console.log(JSON.stringify({productId:"lamp-001",quantity:1,clientRequestId:require("node:crypto").randomUUID(),password:process.env.WT_V070_BODY_CANARY}))')"
```

`node scripts/fixtures/v070/smoke.cjs` runs a tiny isolated loopback HTTP smoke using in-memory DB doubles. `node scripts/fixtures/v070/browser-smoke.cjs` runs real local headless Chrome against the same disposable fixture, asserting one actual GET, zero orders before the explicit click, exactly one POST and displayed order ID. Neither test starts Docker or uses project data; they are not substitutes for the real Compose, TLS, PostgreSQL and WrightTest UI acceptance.
