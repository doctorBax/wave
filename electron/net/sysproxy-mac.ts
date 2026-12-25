// macOS system proxy via `networksetup`.
// Snapshots HTTP/HTTPS/SOCKS/PAC/bypass settings of every enabled network service, points them
// at the local sing-box mixed inbound (127.0.0.1:<port>) and restores the exact previous state
// on disconnect/quit. Changing network services needs administrator rights: we first try the
// direct call and, only if macOS refuses it, run the whole batch through one authorization prompt.

import { spawnSync } from 'node:child_process';

const NETWORKSETUP = '/usr/sbin/networksetup';
const OSASCRIPT = '/usr/bin/osascript';

export interface MacProxyValue {
  enabled: boolean;
  server: string;
  port: number;
}

export interface MacAutoProxyValue {
  enabled: boolean;
  url: string;
}

export interface MacServiceState {
  name: string;
  web: MacProxyValue;
  secure: MacProxyValue;
  socks: MacProxyValue;
  auto: MacAutoProxyValue;
  bypass: string[];
}

export interface MacProxyBackup {
  platform: 'darwin';
  services: MacServiceState[];
}

const BYPASS_DURING_TUNNEL = ['localhost', '127.0.0.1', '*.local', '169.254.0.0/16'];

interface CmdResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runNet(args: string[], timeout = 15000): CmdResult {
  const r = spawnSync(NETWORKSETUP, args, { encoding: 'utf8', timeout });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function runBatchAdmin(commands: string[][]): void {
  const script = commands.map((c) => c.map(shellQuote).join(' ')).join('; ');
  const asText = script.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const r = spawnSync(OSASCRIPT, ['-e', `do shell script "${asText}" with administrator privileges`], {
    encoding: 'utf8',
    timeout: 180000,
  });
  if (r.status !== 0) {
    const msg = `${r.stderr ?? ''}${r.stdout ?? ''}`.trim() || `administrator authorization failed (${r.status})`;
    throw new Error(msg);
  }
}

/** Run networksetup mutations directly; fall back to a single admin prompt if macOS requires root. */
function runBatch(commands: string[][]): void {
  if (!commands.length) return;
  let firstError = '';
  for (const c of commands) {
    const r = runNet(c);
    if (r.status !== 0) {
      firstError = `${r.stderr || r.stdout || `exit ${r.status}`}`.trim();
      break;
    }
  }
  if (!firstError) return;
  // Commands that ran before the failure are idempotent, so repeating the whole batch as admin
  // is safe.
  runBatchAdmin(commands);
}

export function listEnabledServices(): string[] {
  const r = runNet(['-listallnetworkservices']);
  if (r.status !== 0) throw new Error(`networksetup failed: ${(r.stderr || r.stdout || '').trim() || r.status}`);
  const out: string[] = [];
  for (const raw of r.stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^An asterisk/i.test(line)) continue;
    if (line.startsWith('*')) continue;
    out.push(line);
  }
  return out;
}

function parseEnabled(v: string | undefined): boolean {
  const s = (v ?? '').trim().toLowerCase();
  return s === 'yes' || s === 'true' || s === '1' || s === 'on';
}

export function parseNetworksetupProxy(out: string): MacProxyValue {
  const fields: Record<string, string> = {};
  for (const line of out.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    fields[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return {
    enabled: parseEnabled(fields.enabled),
    server: fields.server ?? '',
    port: parseInt(fields.port ?? '0', 10) || 0,
  };
}

export function parseNetworksetupAutoProxy(out: string): MacAutoProxyValue {
  const fields: Record<string, string> = {};
  for (const line of out.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    fields[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const url = fields.url === '(null)' ? '' : (fields.url ?? '');
  return { enabled: parseEnabled(fields.enabled), url };
}

export function parseNetworksetupBypass(out: string): string[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^There aren't any bypass domains/i.test(l));
}

function getProxy(
  service: string,
  kind: '-getwebproxy' | '-getsecurewebproxy' | '-getsocksfirewallproxy',
): MacProxyValue {
  return parseNetworksetupProxy(runNet([kind, service]).stdout);
}

export function captureMacProxy(): MacProxyBackup {
  const services = listEnabledServices().map((name): MacServiceState => ({
    name,
    web: getProxy(name, '-getwebproxy'),
    secure: getProxy(name, '-getsecurewebproxy'),
    socks: getProxy(name, '-getsocksfirewallproxy'),
    auto: parseNetworksetupAutoProxy(runNet(['-getautoproxyurl', name]).stdout),
    bypass: parseNetworksetupBypass(runNet(['-getproxybypassdomains', name]).stdout),
  }));
  return { platform: 'darwin', services };
}

/** Point every enabled service at the local mixed inbound. `snapshot` must be captured first. */
export function enableMacProxy(snapshot: MacProxyBackup, port: number): void {
  if (!snapshot.services.length) throw new Error('Не найдено активных сетевых служб macOS');
  const commands: string[][] = [];
  for (const s of snapshot.services) {
    commands.push(
      ['-setwebproxy', s.name, '127.0.0.1', String(port)],
      ['-setsecurewebproxy', s.name, '127.0.0.1', String(port)],
      ['-setsocksfirewallproxy', s.name, '127.0.0.1', String(port)],
      ['-setwebproxystate', s.name, 'on'],
      ['-setsecurewebproxystate', s.name, 'on'],
      ['-setsocksfirewallproxystate', s.name, 'on'],
      ['-setautoproxystate', s.name, 'off'],
      ['-setproxybypassdomains', s.name, ...BYPASS_DURING_TUNNEL],
    );
  }
  runBatch(commands);
}

export function restoreMacProxy(snapshot: MacProxyBackup): void {
  const commands: string[][] = [];
  for (const s of snapshot.services ?? []) {
    const apply = (kind: 'web' | 'secure' | 'socks', setCmd: string, stateCmd: string): void => {
      const v = s[kind];
      if (v.server) commands.push([setCmd, s.name, v.server, String(v.port || 0)]);
      commands.push([stateCmd, s.name, v.enabled ? 'on' : 'off']);
    };
    apply('web', '-setwebproxy', '-setwebproxystate');
    apply('secure', '-setsecurewebproxy', '-setsecurewebproxystate');
    apply('socks', '-setsocksfirewallproxy', '-setsocksfirewallproxystate');
    if (s.auto.url) {
      commands.push(
        ['-setautoproxyurl', s.name, s.auto.url],
        ['-setautoproxystate', s.name, s.auto.enabled ? 'on' : 'off'],
      );
    } else {
      commands.push(['-setautoproxystate', s.name, 'off']);
    }
    if (s.bypass.length) commands.push(['-setproxybypassdomains', s.name, ...s.bypass]);
    else commands.push(['-setproxybypassdomains', s.name, 'Empty']);
  }
  runBatch(commands);
}
