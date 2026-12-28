# Synthetic private Compose acceptance

Use only a fresh disposable project namespace and separate test database. Never point this fixture at production. Choose unused host ports (the acceptance script expects frontend 55170/backend 55171), unique generated .env values, and the isolated profile. Set namespace/tag to local candidate images, the private operator pins below, and fresh random values for WT_FIXTURE_COOKIE and WT_FIXTURE_PG_PASSWORD. Keep .env.compose-v060 outside Git. Set backend browser isolation secrets as in the main installation guide.

Generate a short-lived synthetic CA/certificate; these are not repository assets:

```bash
mkdir -p output/v060-acceptance/private-fixture
cp scripts/fixtures/v060/web.cjs output/v060-acceptance/private-fixture/
cd output/v060-acceptance/private-fixture
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=WrightTest synthetic CA' -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj '/CN=private.wt-fixture.test' -keyout server.key -out server.csr
printf 'subjectAltName=DNS:private.wt-fixture.test\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -days 2 -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -extfile server.ext
rm ca.key server.csr server.ext ca.srl
```

Set exact synthetic targets in the test environment:

```dotenv
WRIGHTTEST_PRIVATE_TARGETS={"web":[{"origin":"https://private.wt-fixture.test:8443","addresses":["10.201.61.3"]},{"origin":"http://10.201.60.3:8080","addresses":["10.201.60.3"]}],"sql":[{"host":"10.201.60.4","port":5432,"addresses":["10.201.60.4"]}]}
WRIGHTTEST_PRIVATE_BROWSER_TARGETS=[{"origin":"https://private.wt-fixture.test:8443","addresses":["10.201.61.3"]}]
```

From repository root, build and run only the dedicated fixture:

```bash
docker compose --env-file .env.compose-v060 -p wrighttest-v060-compose -f docker-compose.yml -f scripts/fixtures/v060/compose.fixture.yml --profile isolated-browser up --build -d --wait
npm run build -w cli
node scripts/v060-private-compose-acceptance.cjs
```

Expected: one real three-Check Suite PASS/exit 0 with saved authentication and typed handoff, one unauthorized redirect ERROR/exit 2. Run once on a fresh fixture database. The test-specific private bridge permits contact only between the isolated gateway and its own synthetic service, separate from control and DB networks; do not use this bridge override as production configuration. When finished, stop the dedicated project only; no global Docker prune.
