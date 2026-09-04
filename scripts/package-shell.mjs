import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_SHELL_FILES = new Set([
  'index.html',
  'offline-core.js',
  'offline.js',
  'sw.js',
  'crashtrack.js',
  'anim-trace.js',
  'save-tools.js',
  'save-ui.js',
  'ss-save-autocopy.js',
  'pause-on-blur.js',
  'offline-manifest.json',
  'gate_server.py',
  '404.html',
  'manifest.webmanifest',
  'TemplateData/style.css',
  'TemplateData/favicon.ico',
  'Build/w-pt.loader.js',
  'Build/w-pt.data.unityweb',
  'Build/w-pt.framework.js.unityweb',
  'Build/w-pt.wasm.unityweb',
]);

async function collectFiles(dir, currentRel = '') {
  const results = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...await collectFiles(full, rel));
    } else if (entry.isFile()) {
      results.push({ rel, full });
    }
  }
  return results;
}

export async function packageShell({ shellDir, outZip }) {
  if (!shellDir || typeof shellDir !== 'string') {
    throw new Error('shellDir is required');
  }
  if (!outZip || typeof outZip !== 'string') {
    throw new Error('outZip is required');
  }

  const resolvedShell = path.resolve(shellDir);
  const resolvedOutZip = path.resolve(outZip);

  if (!existsSync(resolvedShell)) {
    throw new Error(`shellDir does not exist: ${resolvedShell}`);
  }

  const st = await stat(resolvedShell);
  if (!st.isDirectory()) {
    throw new Error(`shellDir is not a directory: ${resolvedShell}`);
  }

  const files = await collectFiles(resolvedShell);
  files.sort((a, b) => a.rel.localeCompare(b.rel));

  for (const f of files) {
    if (f.rel.startsWith('StreamingAssets/') || f.rel === 'StreamingAssets') {
      throw new Error(`StreamingAssets bulk found in shell package: ${f.rel}`);
    }
    if (!ALLOWED_SHELL_FILES.has(f.rel)) {
      throw new Error(`Unexpected non-shell file in staging: ${f.rel}`);
    }
  }

  const pythonScript = `
import sys, zipfile, os

shell_dir = sys.argv[1]
out_zip = sys.argv[2]
files = sys.argv[3:]

os.makedirs(os.path.dirname(os.path.abspath(out_zip)), exist_ok=True)

with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for rel in files:
        full = os.path.join(shell_dir, rel.replace('/', os.sep))
        zf.write(full, rel)
`;

  await new Promise((resolve, reject) => {
    const proc = spawn('python', ['-c', pythonScript, resolvedShell, resolvedOutZip, ...files.map(f => f.rel)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    proc.stderr.on('data', d => stderr += d.toString());
    proc.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`Failed to create zip package (exit ${code}): ${stderr}`));
    });
  });

  const zipStat = await stat(resolvedOutZip);
  return {
    zipPath: resolvedOutZip,
    fileCount: files.length,
    bytes: zipStat.size,
    entries: files.map(f => f.rel),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let shellDir = '';
  let outZip = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--shell-dir') shellDir = args[++i];
    else if (args[i] === '--out-zip') outZip = args[++i];
  }

  if (!shellDir || !outZip) {
    console.error('Usage: node scripts/package-shell.mjs --shell-dir <dir> --out-zip <zip>');
    process.exit(1);
  }

  packageShell({ shellDir, outZip })
    .then(res => console.log(JSON.stringify(res)))
    .catch(err => {
      console.error(err.message);
      process.exit(1);
    });
}
