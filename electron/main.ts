import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import type { ActionResult, Settings } from '../shared/types';
import { Controller } from './controller';

const isMac = process.platform === 'darwin';
const devUrl = process.env.WAVE_DEV_URL;

let win: BrowserWindow | null = null;
let controller: Controller;
let quitting = false;
let shutdownDone = false;

function coreBinaryPath(): string {
  const exe = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', exe);
  // Same directory names as scripts/fetch-core.mjs: darwin-x64, win-x64, linux-x64, …
  const plat = process.platform === 'win32' ? 'win' : process.platform;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return path.join(app.getAppPath(), 'resources', 'core', `${plat}-${arch}`, exe);
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 400,
    height: 680,
    minWidth: 380,
    minHeight: 600,
    show: false,
    title: 'Wave',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0F1213' : '#F3F3EF',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 16, y: 19 } : undefined,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://');
    if (!allowed) event.preventDefault();
  });

  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'));
}

function buildMenu(): void {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: 'О приложении Wave' },
        { type: 'separator' },
        { role: 'hide', label: 'Скрыть Wave' },
        { role: 'hideOthers', label: 'Скрыть остальные' },
        { role: 'unhide', label: 'Показать все' },
        { type: 'separator' },
        { role: 'quit', label: 'Завершить Wave' },
      ],
    },
    {
      label: 'Правка',
      submenu: [
        { role: 'undo', label: 'Отменить' },
        { role: 'redo', label: 'Повторить' },
        { type: 'separator' },
        { role: 'cut', label: 'Вырезать' },
        { role: 'copy', label: 'Скопировать' },
        { role: 'paste', label: 'Вставить' },
        { role: 'selectAll', label: 'Выбрать всё' },
      ],
    },
    {
      label: 'Окно',
      submenu: [
        { role: 'minimize', label: 'Свернуть' },
        { role: 'close', label: 'Закрыть' },
      ],
    },
  ];
  if (!app.isPackaged) {
    template.push({
      label: 'Вид',
      submenu: [
        { role: 'reload', label: 'Перезагрузить' },
        { role: 'toggleDevTools', label: 'Инструменты разработчика' },
      ],
    });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(): void {
  ipcMain.handle('wave:getState', () => controller.buildView());
  ipcMain.handle(
    'wave:invoke',
    async (_event, type: unknown, payload: unknown): Promise<ActionResult> => {
      const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      try {
        switch (type) {
          case 'sub.add':
            return await controller.addFromInput(String(p.input ?? ''));
          case 'sub.refresh':
            return await controller.refreshSubscription(String(p.id ?? ''));
          case 'sub.remove':
            return await controller.removeSubscription(String(p.id ?? ''));
          case 'node.select':
            return await controller.selectNode(String(p.id ?? ''));
          case 'connect':
            return await controller.connect();
          case 'disconnect':
            return await controller.disconnect();
          case 'ping.all':
            void controller.pingAll(false);
            return { ok: true };
          case 'settings.update': {
            const patch: Partial<Settings> = {};
            if (p.theme === 'system' || p.theme === 'light' || p.theme === 'dark') patch.theme = p.theme;
            if (typeof p.launchAtLogin === 'boolean') patch.launchAtLogin = p.launchAtLogin;
            if (typeof p.autoUpdateSubs === 'boolean') patch.autoUpdateSubs = p.autoUpdateSubs;
            if (typeof p.userAgent === 'string') patch.userAgent = p.userAgent;
            return await controller.updateSettings(patch);
          }
          case 'app.openExternal': {
            const url = String(p.url ?? '');
            if (!/^https:\/\//i.test(url)) return { ok: false, error: 'Разрешены только https-ссылки' };
            await shell.openExternal(url);
            return { ok: true };
          }
          default:
            return { ok: false, error: 'Неизвестное действие' };
        }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Неизвестная ошибка' };
      }
    },
  );
}

async function main(): Promise<void> {
  // Lets tests and portable runs isolate the profile directory.
  if (process.env.WAVE_DATA_DIR) app.setPath('userData', process.env.WAVE_DATA_DIR);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  await app.whenReady();

  nativeTheme.themeSource = 'system';
  controller = new Controller({
    dataDir: app.getPath('userData'),
    binaryPath: coreBinaryPath(),
    appVersion: app.getVersion(),
    sendState: (view) => sendToRenderer('wave:state', view),
    sendTraffic: (t) => sendToRenderer('wave:traffic', t),
    onThemeChange: (theme) => {
      nativeTheme.themeSource = theme;
    },
    onLoginItemChange: (enabled) => {
      try {
        app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: false });
      } catch {
        /* not fatal */
      }
    },
  });

  buildMenu();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
  app.on('window-all-closed', () => {
    // Wave is a utility: closing the window quits the app and restores the system proxy.
    app.quit();
  });
  app.on('before-quit', (event) => {
    if (shutdownDone) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    controller
      .shutdown()
      .catch(() => undefined)
      .finally(() => {
        shutdownDone = true;
        app.quit();
      });
  });

  void controller.boot();
}

void main();
