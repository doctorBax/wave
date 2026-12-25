#!/usr/bin/env node
// Launches the real Electron app (built dist, real preload + controller + sing-box core) with a
// throwaway profile dir and a DevTools port, then drives the real UI through Playwright CDP.
// Does NOT click Connect (that would change the OS system proxy).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronExe = path.join(
  ROOT,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron',
);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-smoke-'));
const debugPort = 9333;
const UUID = '11111111-2222-3333-4444-555555555555';

const args = ['.', `--remote-debugging-port=${debugPort}`, ...(process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [])];
const app = spawn(electronExe, args, {
  cwd: ROOT,
  env: { ...process.env, WAVE_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
app.stdout.on('data', (d) => (logs += d.toString()));
app.stderr.on('data', (d) => (logs += d.toString()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitDebug() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    if (app.exitCode !== null) throw new Error(`electron exited early (${app.exitCode}):\n${logs}`);
    await sleep(200);
  }
  throw new Error(`DevTools port did not open:\n${logs}`);
}

async function main() {
  await waitDebug();
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const ctx = browser.contexts()[0];
  let page = ctx.pages().find((p) => p.url().includes('index.html')) || ctx.pages()[0];
  if (!page) {
    const deadline = Date.now() + 10000;
    while (!page && Date.now() < deadline) {
      await sleep(200);
      page = ctx.pages()[0];
    }
  }
  if (!page) throw new Error('no Electron page found');
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.waitForSelector('.app .tabbar', { timeout: 15000 });
  const hasBridge = await page.evaluate(() => typeof window.wave?.invoke === 'function');
  console.log('[smoke] url:', page.url());
  console.log('[smoke] title:', await page.title());
  console.log('[smoke] preload bridge:', hasBridge);
  console.log('[smoke] empty state visible:', await page.locator('.server-card.is-empty').count());

  // Add a manual VLESS link through the real IPC → controller → sing-box core.
  await page.getByRole('tab', { name: 'Серверы' }).click();
  await page.waitForSelector('.empty');
  await page.getByRole('button', { name: 'Добавить подписку', exact: true }).click();
  await page.waitForSelector('.sheet');
  await page
    .locator('.field')
    .fill(`vless://${UUID}@127.0.0.1:65000?encryption=none&security=reality&sni=example.com&pbk=xK9yQm2vR7tLpN4wZs8bC1dE5fG6hJ0kL3mN7oP9qRs&sid=ab&type=tcp&flow=xtls-rprx-vision#Smoke%20Test`);
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page.waitForSelector('.node-row', { timeout: 15000 });
  await page.waitForSelector('.toast', { timeout: 5000 });
  console.log('[smoke] toast:', (await page.locator('.toast').textContent())?.trim());
  console.log('[smoke] node rows:', await page.locator('.node-row').count());
  console.log('[smoke] node name:', (await page.locator('.node-name').first().textContent())?.trim());

  // Core actually started: the packaged/userData state file exists and sing-box config was written.
  const coreConfig = path.join(dataDir, 'core', 'config.json');
  console.log('[smoke] core config written:', fs.existsSync(coreConfig));
  const stateFile = path.join(dataDir, 'state.json');
  const saved = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  console.log('[smoke] saved nodes:', saved?.subscriptions?.[0]?.nodes?.length ?? 0);
  console.log('[smoke] page errors:', pageErrors.length ? pageErrors : 'none');

  await page.screenshot({ path: path.join(os.tmpdir(), 'wave-electron-smoke.png') });
  console.log('[smoke] screenshot:', path.join(os.tmpdir(), 'wave-electron-smoke.png'));

  // Graceful shutdown through the real window-close → before-quit → controller.shutdown path.
  void page.evaluate(() => window.close()).catch(() => undefined);
  const exited = await Promise.race([
    new Promise((r) => app.once('exit', () => r(true))),
    sleep(8000).then(() => false),
  ]);
  await browser.close().catch(() => undefined);
  if (!exited) app.kill();
  console.log('[smoke] exited cleanly:', exited);
  if (!exited) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error('[smoke] failed:', e);
    console.error(logs);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (app.exitCode === null) app.kill();
    await sleep(400);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
