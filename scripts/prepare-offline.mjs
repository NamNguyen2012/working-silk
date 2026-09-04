import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED_SHELL_FILES = [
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
  'TemplateData/style.css',
  'TemplateData/favicon.ico',
  'Build/w-pt.loader.js',
  'Build/w-pt.data.unityweb',
  'Build/w-pt.framework.js.unityweb',
  'Build/w-pt.wasm.unityweb',
];

const OPTIONAL_SERVER_FILES = [
  'gate_server.py',
  '404.html',
  'manifest.webmanifest',
];

const RUNTIME_EXTENSIONS = new Set(['.bin', '.hash', '.json', '.bundle', '.webm']);

function getMimeType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html';
  if (filePath.endsWith('.css')) return 'text/css';
  if (filePath.endsWith('.ico')) return 'image/x-icon';
  if (filePath.endsWith('.js')) return 'application/javascript';
  if (filePath.endsWith('.json')) return 'application/json';
  if (filePath.endsWith('.webm')) return 'video/webm';
  if (
    filePath.endsWith('.unityweb') ||
    filePath.endsWith('.bin') ||
    filePath.endsWith('.hash') ||
    filePath.endsWith('.bundle')
  ) {
    return 'application/octet-stream';
  }
  return 'application/octet-stream';
}

function validateAssetBase(assetBase) {
  if (typeof assetBase !== 'string') {
    throw new Error('Invalid assetBase: must be a string');
  }
  if (!assetBase.startsWith('https://')) {
    throw new Error('Invalid assetBase: protocol must be HTTPS');
  }
  if (!assetBase.endsWith('/StreamingAssets/')) {
    throw new Error('Invalid assetBase: must end with /StreamingAssets/');
  }
  if (/[\s\r\n\\]/.test(assetBase)) {
    throw new Error('Invalid assetBase: whitespace or backslash rejected');
  }
  if (/[?#]/.test(assetBase)) {
    throw new Error('Invalid assetBase: query and hash are forbidden');
  }
  const afterProto = assetBase.slice('https://'.length);
  if (afterProto.includes('//') || /%2[eE]%2[eE]|%2[fF]|\/\.\.\//.test(afterProto)) {
    throw new Error('Invalid assetBase: path traversal or consecutive slashes rejected');
  }
  let parsed;
  try {
    parsed = new URL(assetBase);
  } catch {
    throw new Error('Invalid assetBase: malformed URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Invalid assetBase: protocol must be HTTPS');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Invalid assetBase: user credentials forbidden');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Invalid assetBase: query and hash forbidden');
  }
  if (parsed.href !== assetBase) {
    throw new Error('Invalid assetBase: URL must be normalized');
  }
  if (!parsed.pathname.endsWith('/StreamingAssets/')) {
    throw new Error('Invalid assetBase: pathname must end with /StreamingAssets/');
  }
}

async function checkAncestorsForSymlinks(targetPath) {
  let current = path.resolve(targetPath);
  while (true) {
    if (existsSync(current)) {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) {
        throw new Error(`Symbolic link rejected in output ancestor: ${current}`);
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function transformStyleCss(css) {
  let result = css
    .replace(/background:\s*url\(['"]?unity-logo-dark\.png['"]?\)[^;}]*/g, 'background: none')
    .replace(/background:\s*url\(['"]?progress-bar-empty-dark\.png['"]?\)[^;}]*/g, 'background: #333')
    .replace(/background:\s*url\(['"]?progress-bar-full-dark\.png['"]?\)[^;}]*/g, 'background: #8fe3dc');
  result = result.replace(/url\([^)]*\.png[^)]*\)/gi, 'none');
  return result;
}

function transformSaveUI(js) {
  return js.replace(/@import\s+url\(['"][^'"]*fonts\.googleapis\.com[^'"]*['"]\);?\n?/g, '');
}

export async function prepareOffline({ source, out, assetBase } = {}) {
  const defaultSource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const sourceDir = path.resolve(source || defaultSource);

  if (!out || typeof out !== 'string') {
    throw new Error('Missing or invalid output directory (out)');
  }

  const outDir = path.resolve(out);

  if (outDir === sourceDir || sourceDir.startsWith(outDir + path.sep)) {
    throw new Error('Output directory cannot be source directory or an ancestor of source');
  }

  for (const tree of ['Build', 'TemplateData', 'StreamingAssets']) {
    const treePath = path.resolve(sourceDir, tree);
    if (outDir === treePath || outDir.startsWith(treePath + path.sep)) {
      throw new Error(`Output directory cannot be inside source asset directory: ${tree}`);
    }
  }

  await checkAncestorsForSymlinks(outDir);

  if (existsSync(outDir)) {
    const outStat = await lstat(outDir);
    if (!outStat.isDirectory()) {
      throw new Error('Output path exists and is not a directory');
    }
    const entries = await readdir(outDir);
    if (entries.length > 0) {
      throw new Error('Output directory exists and is not empty');
    }
  }

  if (assetBase !== undefined) {
    validateAssetBase(assetBase);
  }

  for (const rel of REQUIRED_SHELL_FILES) {
    const full = path.join(sourceDir, rel);
    if (!existsSync(full)) {
      throw new Error(`Required file missing: ${rel}`);
    }
    const parts = rel.split('/');
    let checkPath = sourceDir;
    for (const part of parts) {
      checkPath = path.join(checkPath, part);
      const s = await lstat(checkPath);
      if (s.isSymbolicLink()) {
        throw new Error(`Symbolic link rejected in required path: ${checkPath}`);
      }
    }
    const fd = await readFile(full);
    if (fd.subarray(0, 100).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1\n')) {
      throw new Error(`Git LFS pointer detected in: ${rel}`);
    }
  }

  const streamingDir = path.join(sourceDir, 'StreamingAssets');
  if (!existsSync(streamingDir)) {
    throw new Error('StreamingAssets directory missing');
  }
  const streamingStat = await lstat(streamingDir);
  if (streamingStat.isSymbolicLink()) {
    throw new Error('StreamingAssets directory is a symbolic link');
  }

  const runtimeFiles = [];
  async function scanDir(dir, prefix = '') {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Symbolic link rejected in StreamingAssets: ${fullPath}`);
      }

      const relPath = prefix ? `${prefix}/${item.name}` : item.name;

      if (stat.isDirectory()) {
        if (item.name.includes('.orig') || item.name.includes('.pre_extrasafe')) {
          continue;
        }
        if (/[#?%\s]/.test(item.name) || item.name.includes('..')) {
          throw new Error(`Unsafe directory path: URL metacharacters or traversal rejected: ${relPath}`);
        }
        await scanDir(fullPath, relPath);
      } else if (stat.isFile()) {
        if (item.name.endsWith('.orig') || item.name.endsWith('.pre_extrasafe') ||
            item.name.includes('.orig') || item.name.includes('.pre_extrasafe')) {
          continue;
        }
        if (/[#?%\s]/.test(item.name) || item.name.includes('..')) {
          throw new Error(`Unsafe runtime path: URL metacharacters or traversal rejected: ${relPath}`);
        }

        const ext = path.extname(item.name).toLowerCase();
        if (!RUNTIME_EXTENSIONS.has(ext)) {
          continue;
        }

        const fd = await readFile(fullPath);
        if (fd.subarray(0, 100).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1\n')) {
          throw new Error(`Git LFS pointer detected in runtime asset: ${relPath}`);
        }

        runtimeFiles.push(`StreamingAssets/${relPath}`);
      }
    }
  }

  await scanDir(streamingDir);
  runtimeFiles.sort();

  const originalIndex = await readFile(path.join(sourceDir, 'index.html'), 'utf8');
  let stagedIndex = originalIndex;
  if (assetBase) {
    const matches = originalIndex.match(/const\s+STREAMING_ASSETS_URL\s*=\s*"StreamingAssets";/g);
    if (!matches || matches.length !== 1) {
      throw new Error('Ambiguous or missing STREAMING_ASSETS_URL constant in index.html');
    }
    const strippedBase = assetBase.slice(0, -1);
    stagedIndex = originalIndex.replace(
      'const STREAMING_ASSETS_URL = "StreamingAssets";',
      `const STREAMING_ASSETS_URL = "${strippedBase}";`
    );
  }

  const isSplit = Boolean(assetBase);
  const shellDir = isSplit ? path.join(outDir, 'shell') : outDir;
  const assetsDir = isSplit ? path.join(outDir, 'assets') : outDir;

  await mkdir(shellDir, { recursive: true });
  if (isSplit) {
    await mkdir(assetsDir, { recursive: true });
  }

  for (const srv of OPTIONAL_SERVER_FILES) {
    const srvPath = path.join(sourceDir, srv);
    if (existsSync(srvPath)) {
      await copyFile(srvPath, path.join(shellDir, srv));
    }
  }

  for (const rel of REQUIRED_SHELL_FILES) {
    const targetPath = path.join(shellDir, rel);
    await mkdir(path.dirname(targetPath), { recursive: true });

    if (rel === 'index.html') {
      await writeFile(targetPath, stagedIndex, 'utf8');
    } else if (rel === 'TemplateData/style.css') {
      const originalCss = await readFile(path.join(sourceDir, rel), 'utf8');
      await writeFile(targetPath, transformStyleCss(originalCss), 'utf8');
    } else if (rel === 'save-ui.js') {
      const originalJs = await readFile(path.join(sourceDir, rel), 'utf8');
      await writeFile(targetPath, transformSaveUI(originalJs), 'utf8');
    } else {
      await copyFile(path.join(sourceDir, rel), targetPath);
    }
  }

  for (const rel of runtimeFiles) {
    const targetPath = path.join(assetsDir, rel);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await copyFile(path.join(sourceDir, rel), targetPath);
  }

  const allEntries = [];
  const manifestPaths = [...REQUIRED_SHELL_FILES, ...runtimeFiles].sort();

  for (const rel of manifestPaths) {
    const stagedFile = rel.startsWith('StreamingAssets/')
      ? path.join(assetsDir, rel)
      : path.join(shellDir, rel);

    const bytesBuffer = await readFile(stagedFile);
    const sha256 = createHash('sha256').update(bytesBuffer).digest('hex');
    const bytes = bytesBuffer.length;
    const mime = getMimeType(rel);

    let url = rel;
    if (assetBase && rel.startsWith('StreamingAssets/')) {
      url = assetBase + rel.slice('StreamingAssets/'.length);
    }

    allEntries.push({
      bytes,
      mime,
      path: rel,
      sha256,
      url,
    });
  }

  const totalBytes = allEntries.reduce((sum, e) => sum + e.bytes, 0);
  const version = createHash('sha256').update(JSON.stringify(allEntries)).digest('hex');

  const manifest = {
    entries: allEntries,
    schema: 1,
    totalBytes,
    version,
  };

  await writeFile(path.join(shellDir, 'offline-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    manifest,
    shellDir,
    assetsDir,
    count: allEntries.length,
    bytes: totalBytes,
    version,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  function parseArgs(args) {
    const options = {};
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '--source' || arg === '--out' || arg === '--asset-base') {
        const key = arg === '--asset-base' ? 'assetBase' : arg.slice(2);
        if (options[key] !== undefined) {
          throw new Error(`Duplicate argument: ${arg}`);
        }
        if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
          throw new Error(`Missing value for argument: ${arg}`);
        }
        options[key] = args[++i];
      } else {
        throw new Error(`Unknown argument: ${arg}`);
      }
    }
    if (!options.out) {
      throw new Error('Missing required argument: --out');
    }
    return options;
  }

  try {
    const opts = parseArgs(process.argv.slice(2));
    const result = await prepareOffline(opts);
    const summary = {
      count: result.count,
      bytes: result.bytes,
      version: result.version,
      shellDir: result.shellDir,
      assetsDir: result.assetsDir,
    };
    process.stdout.write(JSON.stringify(summary) + '\n');
  } catch (err) {
    process.stderr.write((err && err.message ? err.message : String(err)) + '\n');
    process.exit(1);
  }
}
