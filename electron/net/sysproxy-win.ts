// Windows system proxy (HKCU Internet Settings) — used by the Windows dev build only.
// The release target of Wave is macOS, where sysproxy-mac.ts talks to networksetup.

import { spawnSync } from 'node:child_process';

const REG = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const NAMES = ['ProxyEnable', 'ProxyServer', 'ProxyOverride', 'AutoConfigURL'] as const;

export interface WinProxyBackup {
  platform: 'win32';
  values: Record<string, { type: string; data: string } | null>;
}

function runReg(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync('reg', args, { encoding: 'utf8', timeout: 10000, windowsHide: true });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function captureWinProxy(): WinProxyBackup {
  const values: WinProxyBackup['values'] = {};
  for (const name of NAMES) {
    const r = runReg(['query', REG, '/v', name]);
    if (r.status !== 0) {
      values[name] = null;
      continue;
    }
    const line = r.stdout.split(/\r?\n/).find((l) => l.trim().startsWith(name));
    const m = line ? /^\s*(\S+)\s+(REG_[A-Z_]+)\s+(.*)$/.exec(line) : null;
    values[name] = m ? { type: m[2], data: m[3].trim() } : null;
  }
  return { platform: 'win32', values };
}

function setValue(name: string, type: string, data: string): void {
  const r = runReg(['add', REG, '/v', name, '/t', type, '/d', data, '/f']);
  if (r.status !== 0) throw new Error(`Не удалось изменить системный прокси (${name})`);
}

export function enableWinProxy(port: number): void {
  setValue('ProxyEnable', 'REG_DWORD', '1');
  setValue(
    'ProxyServer',
    'REG_SZ',
    `http=127.0.0.1:${port};https=127.0.0.1:${port};socks=127.0.0.1:${port}`,
  );
  runReg(['delete', REG, '/v', 'AutoConfigURL', '/f']);
}

export function restoreWinProxy(backup: WinProxyBackup): void {
  for (const name of NAMES) {
    const v = backup.values[name];
    if (v) setValue(name, v.type, v.data);
    else runReg(['delete', REG, '/v', name, '/f']);
  }
}
