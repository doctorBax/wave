#!/usr/bin/env node
// Downloads the pinned sing-box core (1.8.14 — the last release whose macOS binary targets
// macOS 10.13, so it still runs on Catalina) into resources/core/<platform>-<arch>/.
// Used locally before `npm start` / packaging and by the release workflow before electron-builder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_VERSION = '1.8.14';

const TARGETS = {
  'darwin-x64': { release: 'darwin-amd64', archive: 'tar.gz', bin: 'sing-box' },
  'darwin-arm64': { release: 'darwin-arm64', archive: 'tar.gz', bin: 'sing-box' },
  'win-x64': { release: 'windows-amd64', archive: 'zip', bin: 'sing-box.exe' },
  'linux-x64': { release: 'linux-amd64', archive: 'tar.gz', bin: 'sing-box' },
  'linux-arm64': { release: 'linux-arm64', archive: 'tar.gz', bin: 'sing-box' },
};

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function hostTarget() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `${process.platform}-${arch}`;
}

function walk(dir, name, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, name, out);
    else if (ent.name === name) out.push(p);
  }
  return out;
}

function extract(archivePath, dir, kind) {
  let cmd = 'tar';
  let args = ['-xf', path.basename(archivePath)];
  if (kind === 'tar.gz') args = ['-xzf', path.basename(archivePath)];
  if (process.platform === 'win32' && kind === 'zip') {
    // Windows' bundled bsdtar reads zip; Git Bash's GNU tar does not.
    cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  }
  const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`extract failed: ${(r.stderr || r.stdout || '').trim()}`);
}

const targetName = arg('--target', hostTarget());
const target = TARGETS[targetName];
if (!target) {
  console.error(`Unknown target "${targetName}". Known: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}

const file = `sing-box-${CORE_VERSION}-${target.release}.${target.archive}`;
const url = `https://github.com/SagerNet/sing-box/releases/download/v${CORE_VERSION}/${file}`;
const outDir = path.join(ROOT, 'resources', 'core', targetName);
const dest = path.join(outDir, target.bin);

console.log(`[fetch-core] ${file}`);
const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Wave-Build' } });
if (!res.ok) {
  console.error(`[fetch-core] download failed (${res.status}): ${url}`);
  process.exit(1);
}
const buf = Buffer.from(await res.arrayBuffer());
if (buf.length < 5 * 1024 * 1024) {
  console.error(`[fetch-core] archive unexpectedly small (${buf.length} bytes)`);
  process.exit(1);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-core-'));
try {
  const archive = path.join(tmp, file);
  fs.writeFileSync(archive, buf);
  extract(archive, tmp, target.archive);
  const found = walk(tmp, target.bin);
  if (!found.length) throw new Error(`${target.bin} not found inside ${file}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(found[0], dest);
  if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);
  const v = spawnSync(dest, ['version'], { encoding: 'utf8', timeout: 10000 });
  console.log(`[fetch-core] staged ${path.relative(ROOT, dest)} (${fs.statSync(dest).size} bytes)`);
  if (v.status === 0) console.log(`[fetch-core] ${(v.stdout || '').split(/\r?\n/)[0]}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
