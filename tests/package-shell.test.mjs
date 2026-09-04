import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { packageShell } from '../scripts/package-shell.mjs';

function listZipEntries(zipPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn('python', ['-c', `
import sys, zipfile, json
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    print(json.dumps([info.filename for info in zf.infolist()]))
`, zipPath], { stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => stdout += d.toString());
    proc.stderr.on('data', d => stderr += d.toString());
    proc.on('close', code => {
      if (code === 0) resolve(JSON.parse(stdout));
      else reject(new Error(stderr));
    });
  });
}

test('packaging creates an allowlisted zip with forward slashes only', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pkg-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const shellDir = path.join(root, 'shell');
  await mkdir(path.join(shellDir, 'Build'), { recursive: true });
  await mkdir(path.join(shellDir, 'TemplateData'), { recursive: true });

  await writeFile(path.join(shellDir, 'index.html'), '<html></html>', 'utf8');
  await writeFile(path.join(shellDir, 'offline-core.js'), '// core', 'utf8');
  await writeFile(path.join(shellDir, 'offline.js'), '// offline', 'utf8');
  await writeFile(path.join(shellDir, 'sw.js'), '// sw', 'utf8');
  await writeFile(path.join(shellDir, 'offline-manifest.json'), '{}', 'utf8');
  await writeFile(path.join(shellDir, 'Build/w-pt.loader.js'), '// loader', 'utf8');
  await writeFile(path.join(shellDir, 'TemplateData/style.css'), 'body{}', 'utf8');

  const outZip = path.join(root, 'dist/test-shell.zip');
  const res = await packageShell({ shellDir, outZip });

  assert.equal(existsSync(outZip), true);
  assert.equal(res.fileCount, 7);
  assert.ok(res.bytes > 0);

  const entries = await listZipEntries(outZip);
  assert.equal(entries.length, 7);
  for (const entry of entries) {
    assert.equal(entry.includes('\\'), false, `Entry has backslash: ${entry}`);
    assert.equal(entry.startsWith('/'), false, `Entry is absolute: ${entry}`);
    assert.equal(entry.includes('..'), false, `Entry contains traversal: ${entry}`);
  }
  assert.ok(entries.includes('Build/w-pt.loader.js'));
  assert.ok(entries.includes('TemplateData/style.css'));
  assert.ok(entries.includes('index.html'));
});

test('packaging rejects forbidden files or secrets in staging', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pkg-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const shellDir = path.join(root, 'shell');
  await mkdir(shellDir, { recursive: true });

  await writeFile(path.join(shellDir, 'index.html'), '<html></html>', 'utf8');
  await writeFile(path.join(shellDir, '.env'), 'SECRET=123', 'utf8');

  const outZip = path.join(root, 'dist/bad.zip');
  await assert.rejects(
    packageShell({ shellDir, outZip }),
    /Unexpected non-shell file in staging: \.env/
  );
  assert.equal(existsSync(outZip), false);
});

test('packaging rejects StreamingAssets bulk in shell directory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pkg-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const shellDir = path.join(root, 'shell');
  await mkdir(path.join(shellDir, 'StreamingAssets'), { recursive: true });

  await writeFile(path.join(shellDir, 'index.html'), '<html></html>', 'utf8');
  await writeFile(path.join(shellDir, 'StreamingAssets/clip.webm'), 'video', 'utf8');

  const outZip = path.join(root, 'dist/bad.zip');
  await assert.rejects(
    packageShell({ shellDir, outZip }),
    /StreamingAssets bulk found in shell package/
  );
  assert.equal(existsSync(outZip), false);
});

test('packaging rejects nonexistent or file shell paths', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pkg-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const fileShell = path.join(root, 'not-a-dir.txt');
  await writeFile(fileShell, 'hello', 'utf8');

  await assert.rejects(
    packageShell({ shellDir: path.join(root, 'missing'), outZip: path.join(root, 'out.zip') }),
    /shellDir does not exist/
  );

  await assert.rejects(
    packageShell({ shellDir: fileShell, outZip: path.join(root, 'out.zip') }),
    /shellDir is not a directory/
  );
});
