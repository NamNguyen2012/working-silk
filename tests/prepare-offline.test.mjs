import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const repository = fileURLToPath(new URL('../', import.meta.url));
const builderPath = path.join(repository, 'scripts/prepare-offline.mjs');
const builder = existsSync(builderPath) ? await import(pathToFileURL(builderPath)) : {};
function prepare(options) {
  assert.equal(typeof builder.prepareOffline, 'function', 'prepareOffline must be implemented');
  return builder.prepareOffline(options);
}

const required = [
  'index.html', 'offline-core.js', 'offline.js', 'sw.js', 'crashtrack.js',
  'anim-trace.js', 'save-tools.js', 'save-ui.js', 'ss-save-autocopy.js', 'pause-on-blur.js',
  'TemplateData/style.css', 'TemplateData/favicon.ico',
  'Build/w-pt.loader.js', 'Build/w-pt.data.unityweb',
  'Build/w-pt.framework.js.unityweb', 'Build/w-pt.wasm.unityweb',
];
const runtime = [
  'StreamingAssets/aa/catalog.json', 'StreamingAssets/aa/catalog.hash',
  'StreamingAssets/aa/settings.bin', 'StreamingAssets/aa/nested/level.bundle',
  'StreamingAssets/VideoClip/intro.webm',
];
const originalIndex = '<html><script>\n// Keep the literal "StreamingAssets" here.\nconst STREAMING_ASSETS_URL = "StreamingAssets";\nconst other = "StreamingAssets";\n</script></html>\n';
const originalStyle = '#unity-logo { width: 154px; height: 130px; background: url(\'unity-logo-dark.png\') no-repeat center }\n' +
  '#unity-progress-bar-empty { width: 141px; height: 18px; background: url("progress-bar-empty-dark.png") no-repeat center }\n' +
  '#unity-progress-bar-full { width: 0%; height: 18px; background: url(progress-bar-full-dark.png) no-repeat center }\n';
const originalSaveUI = 'const CSS = `\n@import url(\'https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600&display=swap\');\n#panel { font-family: Cinzel, Georgia, serif; width: 300px; }\n`;\n';
const cloudBase = 'https://silksong.blob.core.windows.net/game/release-1/StreamingAssets/';

async function put(root, name, contents) {
  const target = path.join(root, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'silksong-prepare-test-'));
  // Only this test-owned, resolved mkdtemp directory can be cleaned up.
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('silksong-prepare-test-'));
    await rm(root, { recursive: true, force: true });
  });
  const source = path.join(root, 'source');
  for (const name of [...required, ...runtime]) await put(source, name, `fixture:${name}\n`);
  await put(source, 'index.html', originalIndex);
  await put(source, 'TemplateData/style.css', originalStyle);
  await put(source, 'save-ui.js', originalSaveUI);
  await put(source, 'StreamingAssets/aa/nested/level.bundle', 'abc');
  await put(source, 'StreamingAssets/aa/settings.bin', Buffer.from([0, 255, 128, 1]));
  return { root, source, out: path.join(root, 'staging') };
}

async function files(root, prefix = '') {
  const result = [];
  for (const item of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) result.push(...await files(root, name));
    else result.push(name);
  }
  return result.sort();
}

async function snapshot(root) {
  return Promise.all((await files(root)).map(async name => [name, (await readFile(path.join(root, name))).toString('hex')]));
}

async function checkBytes({ manifest, shellDir, assetsDir }) {
  assert.deepEqual(Object.keys(manifest).sort(), ['entries', 'schema', 'totalBytes', 'version']);
  assert.equal(manifest.schema, 1);
  assert.match(manifest.version, /^[a-f0-9]{64}$/);
  assert.deepEqual(manifest.entries.map(entry => entry.path), [...required, ...runtime].sort());
  let total = 0;
  for (const entry of manifest.entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['bytes', 'mime', 'path', 'sha256', 'url']);
    assert.ok(!entry.path.includes('\\'));
    const dir = entry.path.startsWith('StreamingAssets/') ? assetsDir : shellDir;
    const bytes = await readFile(path.join(dir, entry.path));
    assert.equal(entry.bytes, bytes.length, entry.path);
    assert.equal(entry.sha256, createHash('sha256').update(bytes).digest('hex'), entry.path);
    total += bytes.length;
  }
  assert.equal(manifest.totalBytes, total);
  const bundle = manifest.entries.find(entry => entry.path.endsWith('/level.bundle'));
  assert.equal(bundle.bytes, 3);
  assert.equal(bundle.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual(JSON.parse(await readFile(path.join(shellDir, 'offline-manifest.json'), 'utf8')), manifest);
}

test('portable staging is a complete allowlisted site and leaves all source bytes unchanged', async t => {
  const f = await fixture(t);
  const excluded = [
    '.env', 'secrets.json', 'local.html', 'auth.js', 'offline-manifest.json',
    'scripts/deploy.ps1', 'Build/w-pt.data.unityweb.orig', 'Build/other.unityweb',
    'TemplateData/unrelated.png', 'StreamingAssets/aa/level.bundle.orig',
    'StreamingAssets/aa/level.pre_extrasafe.bundle', 'StreamingAssets/aa/settings.json.pre_extrasafe',
    'StreamingAssets/backups.orig/hidden.bundle', 'StreamingAssets/aa/secret.txt',
  ];
  for (const name of excluded) await put(f.source, name, 'DO NOT SHIP');
  await put(f.source, 'gate_server.py', '# server only\n');
  await put(f.source, '404.html', '<html>server gate</html>');
  const before = await snapshot(f.source);
  const result = await prepare(f);
  assert.ok(path.isAbsolute(result.shellDir));
  assert.equal(result.assetsDir, result.shellDir);
  assert.deepEqual(await files(result.shellDir), [...required, ...runtime, 'offline-manifest.json', 'gate_server.py', '404.html'].sort());
  for (const entry of result.manifest.entries) assert.equal(entry.url, entry.path);
  assert.equal(await readFile(path.join(result.shellDir, 'index.html'), 'utf8'), originalIndex);
  assert.equal(await readFile(path.join(result.shellDir, 'gate_server.py'), 'utf8'), '# server only\n');
  await checkBytes(result);
  assert.deepEqual(await snapshot(f.source), before);
});

test('Azure staging splits assets, rewrites only the constant value, and hashes staged bytes', async t => {
  const f = await fixture(t);
  const before = await snapshot(f.source);
  const result = await prepare({ ...f, assetBase: cloudBase });
  assert.notEqual(result.shellDir, result.assetsDir);
  assert.deepEqual(await files(result.shellDir), [...required, 'offline-manifest.json'].sort());
  assert.deepEqual(await files(result.assetsDir), [...runtime].sort());
  assert.equal(await readFile(path.join(result.shellDir, 'index.html'), 'utf8'),
    originalIndex.replace('const STREAMING_ASSETS_URL = "StreamingAssets";', `const STREAMING_ASSETS_URL = "${cloudBase.slice(0, -1)}";`));
  for (const entry of result.manifest.entries) {
    assert.equal(entry.url, entry.path.startsWith('StreamingAssets/') ? cloudBase + entry.path.slice(16) : entry.path);
  }
  await checkBytes(result);
  assert.deepEqual(await snapshot(f.source), before);
});

test('staged CSS removes remote fonts and missing PNG requests while retaining dimensions and font fallback', async t => {
  const f = await fixture(t);
  const { shellDir } = await prepare(f);
  const css = await readFile(path.join(shellDir, 'TemplateData/style.css'), 'utf8');
  assert.doesNotMatch(css, /url\(|\.png/);
  assert.match(css, /(?:linear-gradient|#[0-9a-f]{3,8})/i);
  for (const dimension of ['width: 154px', 'height: 130px', 'width: 141px', 'height: 18px', 'width: 0%']) assert.ok(css.includes(dimension));
  const save = await readFile(path.join(shellDir, 'save-ui.js'), 'utf8');
  assert.doesNotMatch(save, /@import|fonts\.googleapis|600&display/);
  assert.ok(save.includes('font-family: Cinzel, Georgia, serif; width: 300px;'));
});

test('MIME metadata uses server-compatible types including raw Unity compressed files', async t => {
  const result = await prepare(await fixture(t));
  const mime = Object.fromEntries(result.manifest.entries.map(entry => [entry.path, entry.mime]));
  for (const [name, expected] of [
    ['index.html', 'text/html'], ['TemplateData/style.css', 'text/css'],
    ['TemplateData/favicon.ico', 'image/x-icon'], ['offline.js', 'application/javascript'],
    ['Build/w-pt.loader.js', 'application/javascript'],
    ['Build/w-pt.data.unityweb', 'application/octet-stream'],
    ['Build/w-pt.framework.js.unityweb', 'application/octet-stream'],
    ['Build/w-pt.wasm.unityweb', 'application/octet-stream'],
    ['StreamingAssets/aa/catalog.json', 'application/json'],
    ['StreamingAssets/aa/catalog.hash', 'application/octet-stream'],
    ['StreamingAssets/aa/settings.bin', 'application/octet-stream'],
    ['StreamingAssets/aa/nested/level.bundle', 'application/octet-stream'],
    ['StreamingAssets/VideoClip/intro.webm', 'video/webm'],
  ]) assert.equal(mime[name], expected, name);
});

test('versions are deterministic across output paths and creation order, and respond to contents and deployment URLs', async t => {
  const f = await fixture(t);
  const first = await prepare(f);
  const secondSource = path.join(f.root, 'reordered');
  for (const name of (await files(f.source)).reverse()) await put(secondSource, name, await readFile(path.join(f.source, name)));
  const second = await prepare({ source: secondSource, out: path.join(f.root, 'second') });
  assert.deepEqual(second.manifest, first.manifest);
  await put(f.source, 'StreamingAssets/aa/catalog.json', 'different contents');
  const changed = await prepare({ source: f.source, out: path.join(f.root, 'changed') });
  assert.notEqual(changed.manifest.version, first.manifest.version);
  const cloud = await prepare({ source: f.source, out: path.join(f.root, 'cloud'), assetBase: cloudBase });
  const otherCloud = await prepare({ source: f.source, out: path.join(f.root, 'other-cloud'), assetBase: cloudBase.replace('release-1', 'release-2') });
  assert.notEqual(cloud.manifest.version, changed.manifest.version);
  assert.notEqual(otherCloud.manifest.version, cloud.manifest.version);
  // Independently hash the published, sorted metadata: URLs participate directly.
  assert.equal(cloud.manifest.version, createHash('sha256').update(JSON.stringify(cloud.manifest.entries)).digest('hex'));
});

for (const missing of [...required, 'StreamingAssets']) {
  test(`missing required startup input fails before writing: ${missing}`, async t => {
    const f = await fixture(t);
    await rm(path.join(f.source, missing), { recursive: true });
    await assert.rejects(() => prepare(f), /required|missing|ENOENT/i);
    assert.equal(existsSync(f.out), false);
  });
}

test('existing nonempty output is refused without deleting or overwriting its files', async t => {
  const f = await fixture(t);
  await put(f.out, 'keep.txt', 'user data');
  await assert.rejects(() => prepare(f), /out|empty/i);
  assert.deepEqual(await files(f.out), ['keep.txt']);
  assert.equal(await readFile(path.join(f.out, 'keep.txt'), 'utf8'), 'user data');
});

test('an existing empty output directory is accepted', async t => {
  const f = await fixture(t);
  await mkdir(f.out);
  await checkBytes(await prepare(f));
});

test('source, ancestors, and targets inside source asset trees are rejected without writes', async t => {
  const f = await fixture(t);
  const before = await snapshot(f.source);
  for (const out of [f.source, f.root, ...['Build', 'TemplateData', 'StreamingAssets'].map(tree => path.join(f.source, tree, 'new-output'))]) {
    await assert.rejects(() => prepare({ source: f.source, out }), /out|source|asset/i);
  }
  assert.deepEqual(await snapshot(f.source), before);
});

test('output can be nested under a non-asset repository directory', async t => {
  const f = await fixture(t);
  await checkBytes(await prepare({ ...f, out: path.join(f.source, 'dist/offline') }));
});

test('missing output and a file output are rejected', async t => {
  const f = await fixture(t);
  await assert.rejects(() => prepare({ source: f.source }), /out/i);
  await put(f.root, 'file-output', 'keep');
  await assert.rejects(() => prepare({ ...f, out: path.join(f.root, 'file-output') }), /out|directory/i);
});

test('unsafe asset bases are rejected before writes and never echoed in errors', async t => {
  const f = await fixture(t);
  for (const assetBase of [
    '', 'StreamingAssets/', '//example.com/StreamingAssets/', 'http://example.com/StreamingAssets/',
    'https://example.com/StreamingAssets', 'https://example.com/wrong/',
    'https://user:secret@example.com/StreamingAssets/', `${cloudBase}?sig=secret`, `${cloudBase}#secret`,
    `${cloudBase}?`, `${cloudBase}#`, ' https://example.com/StreamingAssets/',
    'https://example.com/a/../StreamingAssets/', 'https://example.com/a/%2e%2e/StreamingAssets/',
    'https://example.com/a//StreamingAssets/', 'https://example.com/a\\StreamingAssets/',
    'https://example.com/a%2fb/StreamingAssets/', 'https://example.com/a\n/StreamingAssets/',
  ]) {
    await assert.rejects(() => prepare({ ...f, assetBase }), error => {
      assert.match(error.message, /assetBase|asset base|HTTPS/i);
      assert.ok(!error.message.includes('secret'));
      return true;
    });
    assert.equal(existsSync(f.out), false);
  }
});

test('ambiguous or missing streaming constant fails Azure preparation before writes', async t => {
  const f = await fixture(t);
  for (const index of ['<html>no constant</html>', originalIndex + '\nconst STREAMING_ASSETS_URL = "StreamingAssets";']) {
    await put(f.source, 'index.html', index);
    await assert.rejects(() => prepare({ ...f, assetBase: cloudBase }), /STREAMING_ASSETS_URL|constant/i);
    assert.equal(existsSync(f.out), false);
  }
});

test('runtime URL metacharacters and encoded traversal names are rejected before writes', async t => {
  const f = await fixture(t);
  for (const name of ['bad#name.bundle', '%2e%2e.bundle', 'space name.bundle']) {
    await put(f.source, `StreamingAssets/aa/${name}`, 'unsafe');
    await assert.rejects(() => prepare(f), /path|URL/i);
    assert.equal(existsSync(f.out), false);
    await rm(path.join(f.source, 'StreamingAssets/aa', name));
  }
});

test('LFS pointers in required build and runtime assets are rejected before writes', async t => {
  const f = await fixture(t);
  for (const name of ['Build/w-pt.data.unityweb', 'StreamingAssets/aa/nested/level.bundle']) {
    const target = path.join(f.source, name);
    const original = await readFile(target);
    await writeFile(target, 'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'a'.repeat(64) + '\nsize 345000000\n');
    await assert.rejects(() => prepare(f), /LFS|pointer/i);
    assert.equal(existsSync(f.out), false);
    await writeFile(target, original);
  }
});

test('symlinked runtime directories, required asset parents, and output ancestors are refused', async t => {
  const f = await fixture(t);
  const outside = path.join(f.root, 'outside');
  await put(outside, 'escape.bundle', 'outside data');
  // Junctions exercise Windows reparse-point protection without symlink privilege.
  const link = path.join(f.source, 'StreamingAssets/escape');
  await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await lstat(link)).isSymbolicLink(), true);
  await assert.rejects(() => prepare(f), /symlink|symbolic|link/i);
  assert.equal(existsSync(f.out), false);
  await rm(link);
  const build = path.join(f.source, 'Build');
  for (const name of required.filter(name => name.startsWith('Build/'))) await put(outside, path.basename(name), await readFile(path.join(f.source, name)));
  await rm(build, { recursive: true });
  await symlink(outside, build, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => prepare(f), /symlink|symbolic|link/i);
  assert.equal(existsSync(f.out), false);
  const outputLink = path.join(f.root, 'output-link');
  await symlink(outside, outputLink, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => prepare({ ...f, out: path.join(outputLink, 'new-stage') }), /symlink|symbolic|link/i);
  assert.equal(existsSync(path.join(outside, 'new-stage')), false);
  assert.equal(await readFile(path.join(outside, 'escape.bundle'), 'utf8'), 'outside data');
});

test('CLI stages fixtures and prints JSON with paths, asset count, bytes, and version', async t => {
  const f = await fixture(t);
  const run = spawnSync(process.execPath, [builderPath, '--source', f.source, '--out', f.out, '--asset-base', cloudBase], { cwd: repository, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.count, 21);
  assert.ok(summary.bytes > 0);
  assert.match(summary.version, /^[a-f0-9]{64}$/);
  const manifest = JSON.parse(await readFile(path.join(summary.shellDir, 'offline-manifest.json'), 'utf8'));
  assert.equal(summary.bytes, manifest.totalBytes);
  await checkBytes({ ...summary, manifest });
});

test('CLI defaults source to its script parent rather than the caller working directory', async t => {
  const f = await fixture(t);
  assert.equal(existsSync(builderPath), true, 'builder CLI must be implemented');
  await mkdir(path.join(f.source, 'scripts'));
  const stagedScript = path.join(f.source, 'scripts/prepare-offline.mjs');
  await copyFile(builderPath, stagedScript);
  const run = spawnSync(process.execPath, [stagedScript, '--out', f.out], { cwd: repository, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.count, 21);
  assert.equal(summary.shellDir, summary.assetsDir);
});

test('CLI rejects missing values, unknown or duplicate options and secret URL inputs without writing', async t => {
  const f = await fixture(t);
  assert.equal(existsSync(builderPath), true, 'builder CLI must be implemented');
  for (const args of [[], ['--out'], ['--wat'], ['--out', f.out, '--out', f.out], ['--out', f.out, '--asset-base'], ['--out', f.out, '--asset-base', `${cloudBase}?sig=secret`]]) {
    const run = spawnSync(process.execPath, [builderPath, '--source', f.source, ...args], { cwd: repository, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.ok(run.stderr.length > 0);
    assert.doesNotMatch(run.stderr, /sig=secret/);
    assert.equal(run.stdout, '');
    assert.equal(existsSync(f.out), false);
  }
});
