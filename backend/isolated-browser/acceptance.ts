/** Own disposable Docker fixtures only; no external domain is contacted. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchIsolatedBrowser } from '../src/services/isolated-browser-runtime';

const exec = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 }).trim();
const prefix = 'wt-isobrowser-fixture-' + randomUUID().replace(/-/g, '').slice(0, 12);
const label = 'io.wrighttest.isolated-fixture=1';
const certDir = mkdtempSync(join(tmpdir(), 'wt-isobrowser-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1', '-subj', '/CN=wrighttest.invalid', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem')], { stdio: 'ignore' });
const cert = readFileSync(join(certDir, 'cert.pem'), 'utf8');
const key = readFileSync(join(certDir, 'key.pem'), 'utf8');
const fixtureSource = "const http=require('node:http');http.createServer((q,s)=>{console.log(q.method+' '+q.url);s.setHeader('content-type','text/html');s.end('<!doctype html><title>'+process.env.WT_NAME+'</title><h1>'+process.env.WT_NAME+'</h1><label>Number <input id=\"num\"></label><button id=\"submit\">Find</button><output id=\"result\"></output><script>document.getElementById(\"submit\").onclick=()=>document.getElementById(\"result\").textContent=\"Found \"+document.getElementById(\"num\").value</script>')}).listen(8080,'0.0.0.0');require('node:https').createServer({cert:process.env.WT_CERT,key:process.env.WT_KEY},(q,s)=>{console.log('TLS '+q.method+' '+q.url);s.end('own fixture')}).listen(443,'0.0.0.0')";
const created: { network: string; container: string }[] = [];
const runtimes: Awaited<ReturnType<typeof launchIsolatedBrowser>>[] = [];

function makeFixture(suffix: string) {
  const network = prefix + '-' + suffix;
  const container = prefix + '-app-' + suffix;
  created.push({ network, container });
  exec(['network', 'create', '--internal', '--driver', 'bridge', '--label', label, '--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', network]);
  exec(['run', '-d', '--rm', '--name', container, '--network', network, '--label', label, '--pull', 'never', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--pids-limit', '32', '--memory', '64m', '--user', '1000:1000', '-e', 'WT_NAME=' + suffix, '-e', 'WT_CERT=' + cert, '-e', 'WT_KEY=' + key, 'node:23-alpine', 'node', '-e', fixtureSource]);
  const ip = exec(['inspect', '--format', '{{(index .NetworkSettings.Networks "' + network + '").IPAddress}}', container]);
  assert.match(ip, /^[0-9.]+$/);
  return { network, container, ip, origin: 'http://' + ip + ':8080', tlsOrigin: 'https://' + ip };
}

const getJobs = () => exec(['ps', '--filter', 'label=io.wrighttest.isolated-browser.job', '--format', '{{.Names}}']).split('\n').filter(Boolean);
const getStats = (names: string[]) => exec(['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}} {{.CPUPerc}}', ...names]);

async function main() {
  const a = makeFixture('A');
  const b = makeFixture('B');
  process.env.NODE_ENV = 'test';
  process.env.WRIGHTTEST_ISOLATED_BROWSER_ENABLED = '1';
  const empty = getJobs();
  const baseImage = exec(['image', 'inspect', '--format', '{{.Size}}', 'mcr.microsoft.com/playwright:v1.61.0-jammy@sha256:264136758e43332108f6420f82c47f639f619ca65301065ceade677763f477ec']);
  const runtimeImage = exec(['image', 'inspect', '--format', '{{.Size}}', 'wrighttest-isolated-browser:1.61.0-v2']);
  const evidence: Record<string, unknown> = { idleJobs: empty.length, imageBaseBytes: Number(baseImage), imageTotalBytes: Number(runtimeImage), imageDeltaBytes: Number(runtimeImage) - Number(baseImage) };

  for (const [fixture, other, name] of [[a, b, 'A'], [b, a, 'B']] as const) {
    process.env.WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK = fixture.network;
    const before = getJobs();
    const controller = new AbortController();
    const start = performance.now();
    const runtime = await launchIsolatedBrowser({ origins: [fixture.origin, fixture.tlsOrigin], deadlineAt: new Date(Date.now() + 90000), requestBudget: 25, signal: controller.signal });
    runtimes.push(runtime);
    const launchMs = Math.round(performance.now() - start);
    const jobs = getJobs().filter(n => !before.includes(n));
    const browserName = jobs.find(n => n.endsWith('-browser'));
    const gatewayName = jobs.find(n => n.endsWith('-proxy'));
    assert(browserName && gatewayName && jobs.length === 2);
    const topology = JSON.parse(exec(['inspect', browserName]))[0];
    assert.equal(Object.keys(topology.NetworkSettings.Networks).length, 1);
    assert.equal(topology.HostConfig.ReadonlyRootfs, true);
    assert.equal(topology.Config.User, '1000:1000');
    assert.equal(topology.HostConfig.Privileged, false);
    assert.equal(topology.Mounts.length, 0);
    const gateway = JSON.parse(exec(['inspect', gatewayName]))[0];
    assert.equal(Object.keys(gateway.NetworkSettings.Networks).length, 2);
    assert.equal(gateway.HostConfig.Sysctls['net.ipv4.ip_forward'], '0');
    assert.equal(exec(['exec', gatewayName, 'cat', '/proc/sys/net/ipv4/ip_forward']), '0');
    assert(!exec(['exec', browserName, 'cat', '/proc/net/route']).split('\n').slice(1).some(l => l.trim().split(/\s+/)[1] === '00000000'));

    const directCode = "const s=require('node:net').connect({host:process.argv[1],port:8080});s.setTimeout(800);s.on('connect',()=>{s.destroy();process.exit(3)});s.on('error',()=>process.exit(0));s.on('timeout',()=>{s.destroy();process.exit(0)})";
    exec(['exec', browserName, 'node', '-e', directCode, fixture.ip]);
    exec(['exec', browserName, 'node', '-e', directCode, other.ip]);
    const ingress = Object.keys(topology.NetworkSettings.Networks)[0];
    const proxyIp = gateway.NetworkSettings.Networks[ingress].IPAddress;
    const denyCode = "const q=require('node:http').request({host:process.argv[1],port:3128,path:process.argv[2]},r=>{r.resume();process.exit(r.statusCode===403?0:4)});q.on('error',()=>process.exit(3));q.end()";
    exec(['exec', browserName, 'node', '-e', denyCode, proxyIp, other.origin + '/']);
    assert(!exec(['logs', other.container]).includes('GET /') || name === 'B');

    const context = await runtime.browser.newContext({ serviceWorkers: 'block' });
    let routed = 0;
    await context.route('**/*', async route => {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 5000 });
      routed++;
      await route.fulfill({ response });
    });
    const page = await context.newPage();
    const runStart = performance.now();
    const navigation = await page.goto(fixture.origin + '/', { timeout: 8000 });
    assert.equal(navigation?.status(), 200, 'Remote route.fetch must reach approved fixture');
    await page.locator('#num').fill('42', { timeout: 5000 });
    await page.locator('#submit').click();
    assert.equal(await page.locator('#result').textContent(), 'Found 42');
    assert.equal(await page.title(), name);
    assert(routed >= 1);
    const runMs = Math.round(performance.now() - runStart);
    const stats = getStats(jobs);

    let routeTLSRejected = false;
    let routeTLSMessage = '';
    const strictRoute = await runtime.browser.newContext({ serviceWorkers: 'block' });
    await strictRoute.route('**/*', async route => {
      try {
        await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 5000 });
        await route.abort();
      } catch (error) {
        routeTLSMessage = String(error);
        routeTLSRejected = /certificate|self.signed|CERT/i.test(routeTLSMessage);
        await route.abort();
      }
    });
    await assert.rejects((await strictRoute.newPage()).goto(fixture.tlsOrigin + '/', { timeout: 7000 }));
    assert(routeTLSRejected, 'remote route.fetch did not reach strict certificate verification: ' + routeTLSMessage);
    await strictRoute.close();
    const strictContext = await runtime.browser.newContext({ serviceWorkers: 'block' });
    const strictPage = await strictContext.newPage();
    let directTLSMessage = '';
    await assert.rejects(strictPage.goto(fixture.tlsOrigin + '/', { timeout: 5000 }), error => { directTLSMessage = String(error); return true; });
    const directCertificateRejected = /ERR_CERT_AUTHORITY_INVALID|ERR_CERT_COMMON_NAME_INVALID/.test(directTLSMessage);
    await strictContext.close();
    await context.close();
    if (name === 'B') controller.abort();
    await runtime.close();
    assert(getJobs().every(n => !jobs.includes(n)));
    evidence[name] = { launchMs, runMs, stats, routed, isolatedDirectDenied: true, unapprovedProxyDenied: true, cancelled: name === 'B', rawBrowserCertificateErrorObserved: directCertificateRejected, rawBrowserFailureCode: directTLSMessage.match(/ERR_[A-Z0-9_]+/)?.[0] ?? 'not exposed by Playwright', routeTLSInvalidRejected: true, cleanup: true };
  }
  assert.equal(getJobs().filter(n => !empty.includes(n)).length, 0);
  evidence.idleAfterNewJobs = 0;
  console.log(JSON.stringify(evidence, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  rmSync(certDir, { recursive: true, force: true });
  for (const runtime of runtimes) await runtime.close();
  for (const resource of created.reverse()) {
    try { exec(['rm', '-f', resource.container]); } catch { /* owned fixture only */ }
    try { exec(['network', 'rm', resource.network]); } catch { /* owned fixture only */ }
  }
});
