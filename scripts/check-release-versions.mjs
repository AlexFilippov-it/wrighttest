import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(read(file));
const root = json('package.json');
const lock = json('package-lock.json');
const version = root.version;
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(lock.version, version, 'root package-lock version');
for (const workspace of ['', ...root.workspaces]) {
  const relative = workspace ? workspace + '/package.json' : 'package.json';
  assert.equal(json(relative).version, version, relative + ' version');
  assert.equal(lock.packages[workspace]?.version, version, relative + ' lock version');
}

const quote = String.raw`['"]`;
const escapedVersion = version.replaceAll('.', String.raw`\.`);
const runtime = [
  ['cli/src/index.ts', new RegExp(String.raw`\bconst\s+version\s*=\s*` + quote + escapedVersion + quote)],
  ['backend/src/routes/executions.ts', new RegExp(String.raw`\bversion\s*:\s*` + quote + escapedVersion + quote)],
  ['mcp-server/src/index.ts', new RegExp(String.raw`\bversion\s*:\s*` + quote + escapedVersion + quote)]
];
for (const [file, pattern] of runtime) assert.match(read(file), pattern, file + ' advertised version');

for (const file of ['examples/ci/github-wrighttest.yml', 'examples/ci/gitlab-wrighttest.yml']) {
  const expectedAsset = `https://github.com/AlexFilippov-it/wrighttest/releases/download/v${version}/wrighttest-cli-${version}.tgz`;
  assert.ok(read(file).includes(expectedAsset + "'"), file + ' pinned CLI release asset');
  assert.ok(read(file).includes(expectedAsset + ".sha256'"), file + ' pinned CLI checksum asset');
}

console.log('WrightTest version consistency: ' + version + ' (five manifests, lock, three runtime advertisements, two CI templates)');
