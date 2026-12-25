#!/usr/bin/env node
// Starts the Vite demo server (mock bridge, no core) and captures README screenshots with a
// locally installed Chrome via playwright-core.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const PORT = 5188;
const BASE = `http://127.0.0.1:${PORT}`;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Users/user/AppData/Local/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error('[shots] Chrome/Chromium not found; set CHROME_PATH');
  process.exit(1);
}

const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOut = '';
server.stdout.on('data', (d) => (serverOut += d.toString()));
server.stderr.on('data', (d) => (serverOut += d.toString()));

async function waitServer() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`vite did not start:\n${serverOut}`);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await waitServer();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 400, height: 680 },
      deviceScaleFactor: 2,
      locale: 'ru-RU',
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') console.error('[console]', m.text());
    });

    const shot = async (name) => {
      await page.waitForTimeout(320);
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      console.log(`[shots] ${name}.png`);
    };
    const open = async (query) => {
      await page.goto(`${BASE}/${query}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.app .tabbar');
    };

    // Light theme
    await page.emulateMedia({ colorScheme: 'light' });

    await open('');
    await shot('home-idle');

    await open('?demo=connected');
    await page.waitForSelector('.connect-btn[data-status="connected"]');
    await page.waitForTimeout(1300);
    await shot('home-connected');

    await open('');
    await page.getByRole('tab', { name: 'Серверы' }).click();
    await page.waitForSelector('.node-row');
    await shot('servers');

    await page.getByRole('button', { name: 'Добавить подписку или сервер' }).click();
    await page.waitForSelector('.sheet');
    await page.locator('.field').fill('https://example.com/sub/abcdef');
    await shot('add-subscription');
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'Настройки' }).click();
    await page.waitForSelector('.segmented');
    await shot('settings');

    await open('?demo=empty');
    await page.getByRole('tab', { name: 'Серверы' }).click();
    await page.waitForSelector('.empty');
    await shot('servers-empty');

    // Dark theme
    await page.emulateMedia({ colorScheme: 'dark' });
    await open('?demo=connected');
    await page.waitForSelector('.connect-btn[data-status="connected"]');
    await page.waitForTimeout(1300);
    await shot('home-connected-dark');

    await open('');
    await page.getByRole('tab', { name: 'Серверы' }).click();
    await page.waitForSelector('.node-row');
    await shot('servers-dark');

    await page.getByRole('tab', { name: 'Настройки' }).click();
    await page.waitForSelector('.segmented');
    await shot('settings-dark');
  } finally {
    await browser.close();
  }
}

main()
  .catch((e) => {
    console.error('[shots] failed:', e);
    process.exitCode = 1;
  })
  .finally(() => {
    server.kill();
  });
