// Share-link parsers: vless://, vmess://, trojan://, ss://, hysteria2:// (hy2://), tuic://.
// Every parser returns a sing-box (1.8.x) outbound object without the `tag` field.
// Configs that sing-box 1.8 cannot express (XHTTP, mKCP, QUIC transport, VLESS encryption,
// unknown flows/plugins) are rejected with a human-readable Russian reason instead of
// producing a broken profile.

import type { Proto } from '../../shared/types';

export interface ParsedNode {
  protocol: Proto;
  name: string;
  server: string;
  port: number;
  raw: string;
  outbound: Record<string, unknown>;
}

export type ParseResult = { ok: true; node: ParsedNode } | { ok: false; reason: string };

type ParamGetter = (key: string) => string | null;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FLOW_VISION = 'xtls-rprx-vision';

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function truthy(v: string | null | undefined): boolean {
  if (!v) return false;
  const x = v.trim().toLowerCase();
  return x === '1' || x === 'true' || x === 'yes' || x === 'on';
}

function urlParams(u: URL): ParamGetter {
  const m = new Map<string, string>();
  for (const [k, v] of u.searchParams) {
    const lk = k.toLowerCase();
    if (!m.has(lk)) m.set(lk, v);
  }
  return (k) => m.get(k.toLowerCase()) ?? null;
}

export function normalizeFingerprint(v?: string | null): string {
  const f = (v ?? '').trim().toLowerCase();
  const allowed = ['chrome', 'firefox', 'edge', 'safari', '360', 'qq', 'ios', 'android', 'random'];
  if (allowed.includes(f)) return f;
  if (f === 'randomized') return 'random';
  return 'chrome';
}

function parseHostPort(s: string): { host: string; port: number } {
  const t = s.trim();
  if (t.startsWith('[')) {
    const end = t.indexOf(']');
    if (end < 0) return { host: '', port: NaN };
    const host = t.slice(1, end);
    const rest = t.slice(end + 1);
    return { host, port: rest.startsWith(':') ? parseInt(rest.slice(1), 10) : NaN };
  }
  const i = t.lastIndexOf(':');
  if (i < 0) return { host: t, port: NaN };
  return { host: t.slice(0, i), port: parseInt(t.slice(i + 1), 10) };
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port < 65536;
}

/** Decodes standard/url-safe base64 text (padding optional). Returns null when undecodable. */
export function decodeBase64Text(input: string): string | null {
  const cleaned = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return null;
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    const text = Buffer.from(padded, 'base64').toString('utf8');
    if (!text || text.includes('\uFFFD')) return null;
    return text;
  } catch {
    return null;
  }
}

export function buildTls(p: ParamGetter, defaultSecurity = 'none'): Record<string, unknown> | undefined {
  const security = (p('security') || defaultSecurity).trim().toLowerCase();
  if (security !== 'tls' && security !== 'reality' && security !== 'xtls') return undefined;
  const tls: Record<string, unknown> = { enabled: true };
  const sni = p('sni') || p('peer') || p('servername');
  if (sni) tls.server_name = sni;
  const alpn = (p('alpn') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (alpn.length) tls.alpn = alpn;
  if (truthy(p('allowinsecure')) || truthy(p('insecure')) || truthy(p('allow_insecure')) || truthy(p('skip-cert-verify'))) {
    tls.insecure = true;
  }
  const fp = p('fp') || p('fingerprint');
  const isReality = security === 'reality';
  if (fp || isReality) tls.utls = { enabled: true, fingerprint: normalizeFingerprint(fp) };
  if (isReality) {
    const pbk = p('pbk') || p('publickey') || p('public_key');
    if (!pbk) throw new Error('REALITY: не указан публичный ключ (pbk)');
    const sid = p('sid') || p('shortid') || p('short_id') || '';
    if (!/^[0-9a-fA-F]*$/.test(sid) || sid.length > 16) throw new Error('REALITY: некорректный short id (sid)');
    tls.reality = { enabled: true, public_key: pbk, short_id: sid };
  }
  return tls;
}

export function buildTransport(p: ParamGetter): Record<string, unknown> | undefined {
  let type = (p('type') || p('net') || 'tcp').trim().toLowerCase();
  if (type === 'raw' || type === '') type = 'tcp';
  if (type === 'tcp') {
    const header = (p('headertype') || 'none').trim().toLowerCase();
    if (header && header !== 'none') throw new Error(`HTTP-маскировка TCP (headerType=${header}) не поддерживается`);
    return undefined;
  }
  if (type === 'ws' || type === 'websocket') {
    const t: Record<string, unknown> = { type: 'ws', path: p('path') || '/' };
    const host = p('host') || '';
    if (host) t.headers = { Host: host };
    const ed = parseInt(p('ed') || p('maxearlydata') || '0', 10);
    if (Number.isFinite(ed) && ed > 0) {
      t.max_early_data = ed;
      t.early_data_header_name = p('eh') || p('earlydataheadername') || 'Sec-WebSocket-Protocol';
    }
    return t;
  }
  if (type === 'grpc') {
    return { type: 'grpc', service_name: p('servicename') || p('service_name') || p('path') || '' };
  }
  if (type === 'http' || type === 'h2') {
    const hosts = (p('host') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return { type: 'http', host: hosts, path: p('path') || '/' };
  }
  if (type === 'httpupgrade') {
    const t: Record<string, unknown> = { type: 'httpupgrade', path: p('path') || '/' };
    const host = p('host') || '';
    if (host) t.host = host;
    return t;
  }
  if (type === 'xhttp' || type === 'splithttp' || type === 'kcp' || type === 'mkcp' || type === 'quic') {
    throw new Error(`Транспорт ${type.toUpperCase()} не поддерживается ядром sing-box 1.8`);
  }
  throw new Error(`Неизвестный транспорт «${type}»`);
}

function parseVless(link: string): ParsedNode {
  const u = new URL(link);
  const p = urlParams(u);
  const uuid = decode(u.username).trim();
  if (!UUID_RE.test(uuid)) throw new Error('VLESS: некорректный UUID');
  const server = stripBrackets(u.hostname);
  if (!server) throw new Error('VLESS: не указан сервер');
  const enc = (p('encryption') || 'none').trim();
  if (enc && enc.toLowerCase() !== 'none') throw new Error(`VLESS: шифрование «${enc}» не поддерживается ядром sing-box 1.8`);
  const security = (p('security') || 'none').trim().toLowerCase();
  const port = u.port ? parseInt(u.port, 10) : security === 'tls' || security === 'reality' ? 443 : 80;
  if (!validPort(port)) throw new Error('VLESS: некорректный порт');
  const flow = (p('flow') || '').trim();
  if (flow && flow !== FLOW_VISION) throw new Error(`VLESS: flow «${flow}» не поддерживается`);
  const outbound: Record<string, unknown> = { type: 'vless', server, server_port: port, uuid, packet_encoding: 'xudp' };
  if (flow) outbound.flow = flow;
  const tls = buildTls(p);
  if (tls) outbound.tls = tls;
  if (flow && !tls) throw new Error('VLESS: flow xtls-rprx-vision требует TLS или REALITY');
  const transport = buildTransport(p);
  if (transport) outbound.transport = transport;
  const name = decode(u.hash.replace(/^#/, '')).trim() || `${server}:${port}`;
  return { protocol: 'vless', name, server, port, raw: link, outbound };
}

function parseVmess(link: string): ParsedNode {
  const body = link.slice('vmess://'.length).split('#')[0];
  const jsonText = decodeBase64Text(body);
  if (!jsonText) throw new Error('VMess: не удалось декодировать base64');
  let j: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    j = parsed as Record<string, unknown>;
  } catch {
    throw new Error('VMess: некорректный JSON внутри ссылки');
  }
  const server = stripBrackets(String(j.add ?? '').trim());
  const port = parseInt(String(j.port ?? ''), 10);
  const uuid = String(j.id ?? '').trim();
  if (!server) throw new Error('VMess: не указан сервер');
  if (!validPort(port)) throw new Error('VMess: некорректный порт');
  if (!UUID_RE.test(uuid)) throw new Error('VMess: некорректный UUID');
  const name = String(j.ps ?? '').trim() || `${server}:${port}`;
  const arr = (v: unknown): string => (Array.isArray(v) ? v.join(',') : v == null ? '' : String(v));
  const get: ParamGetter = (key) => {
    switch (key.toLowerCase()) {
      case 'security':
        return String(j.tls ?? '').toLowerCase() === 'tls' ? 'tls' : 'none';
      case 'type':
        return j.net == null ? 'tcp' : String(j.net);
      case 'headertype':
        return j.type == null ? 'none' : String(j.type);
      case 'path':
        return j.path == null ? '' : String(j.path);
      case 'host':
        return j.host == null ? '' : String(j.host);
      case 'sni':
        return j.sni == null ? '' : String(j.sni);
      case 'alpn':
        return arr(j.alpn);
      case 'fp':
        return j.fp == null ? '' : String(j.fp);
      case 'allowinsecure':
        return j.allowInsecure == null ? (j['skip-cert-verify'] == null ? '' : String(j['skip-cert-verify'])) : String(j.allowInsecure);
      case 'servicename':
        return j.path == null ? '' : String(j.path);
      default:
        return null;
    }
  };
  const rawCipher = String(j.scy ?? j.security ?? 'auto').toLowerCase();
  const ciphers = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-ctr'];
  const cipher = ciphers.includes(rawCipher) ? rawCipher : 'auto';
  const outbound: Record<string, unknown> = {
    type: 'vmess',
    server,
    server_port: port,
    uuid,
    security: cipher,
    alter_id: 0,
  };
  const tls = buildTls(get);
  if (tls) outbound.tls = tls;
  const transport = buildTransport(get);
  if (transport) outbound.transport = transport;
  return { protocol: 'vmess', name, server, port, raw: link, outbound };
}

function parseTrojan(link: string): ParsedNode {
  const u = new URL(link);
  const p = urlParams(u);
  const server = stripBrackets(u.hostname);
  const password = decode(u.username);
  if (!server) throw new Error('Trojan: не указан сервер');
  if (!password) throw new Error('Trojan: не указан пароль');
  const port = u.port ? parseInt(u.port, 10) : 443;
  if (!validPort(port)) throw new Error('Trojan: некорректный порт');
  const outbound: Record<string, unknown> = { type: 'trojan', server, server_port: port, password };
  const tls = buildTls(p, 'tls');
  if (tls) outbound.tls = tls;
  const transport = buildTransport(p);
  if (transport) outbound.transport = transport;
  const name = decode(u.hash.replace(/^#/, '')).trim() || `${server}:${port}`;
  return { protocol: 'trojan', name, server, port, raw: link, outbound };
}

function parseShadowsocks(link: string): ParsedNode {
  const raw = link.slice('ss://'.length);
  const hashIdx = raw.indexOf('#');
  const name = hashIdx >= 0 ? decode(raw.slice(hashIdx + 1)).trim() : '';
  let body = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  let query = '';
  const qIdx = body.indexOf('?');
  if (qIdx >= 0) {
    query = body.slice(qIdx + 1);
    body = body.slice(0, qIdx);
  }
  let method = '';
  let password = '';
  let host = '';
  let port = 0;
  const at = body.lastIndexOf('@');
  if (at >= 0) {
    let userinfo = decode(body.slice(0, at));
    if (!userinfo.includes(':')) {
      const dec = decodeBase64Text(userinfo);
      if (dec && dec.includes(':')) userinfo = dec;
    }
    const c = userinfo.indexOf(':');
    if (c < 0) throw new Error('Shadowsocks: некорректные method/password');
    method = userinfo.slice(0, c);
    password = userinfo.slice(c + 1);
    const hp = parseHostPort(body.slice(at + 1));
    host = stripBrackets(hp.host);
    port = hp.port;
  } else {
    const dec = decodeBase64Text(body);
    if (!dec) throw new Error('Shadowsocks: не удалось декодировать ссылку');
    const at2 = dec.lastIndexOf('@');
    if (at2 < 0) throw new Error('Shadowsocks: некорректная ссылка');
    const cred = dec.slice(0, at2);
    const c = cred.indexOf(':');
    if (c < 0) throw new Error('Shadowsocks: некорректные method/password');
    method = cred.slice(0, c);
    password = cred.slice(c + 1);
    const hp = parseHostPort(dec.slice(at2 + 1));
    host = stripBrackets(hp.host);
    port = hp.port;
  }
  if (!host) throw new Error('Shadowsocks: не указан сервер');
  if (!validPort(port)) throw new Error('Shadowsocks: некорректный порт');
  method = method.trim().toLowerCase();
  if (!method || !password) throw new Error('Shadowsocks: не указан метод или пароль');
  const outbound: Record<string, unknown> = { type: 'shadowsocks', server: host, server_port: port, method, password };
  const plugin = new URLSearchParams(query).get('plugin');
  if (plugin) {
    const parts = plugin.split(';');
    const pname = parts[0].trim();
    const popts = parts.slice(1).join(';');
    if (pname === 'obfs-local' || pname === 'simple-obfs' || pname === 'obfs') {
      outbound.plugin = 'obfs-local';
      outbound.plugin_opts = popts;
    } else if (pname === 'v2ray-plugin') {
      outbound.plugin = 'v2ray-plugin';
      outbound.plugin_opts = popts;
    } else {
      throw new Error(`Shadowsocks: плагин «${pname}» не поддерживается`);
    }
  }
  return { protocol: 'shadowsocks', name: name || `${host}:${port}`, server: host, port, raw: link, outbound };
}

function parseHysteria2(link: string): ParsedNode {
  const u = new URL(link);
  const p = urlParams(u);
  const server = stripBrackets(u.hostname);
  if (!server) throw new Error('Hysteria2: не указан сервер');
  const password = decode(u.username) || (p('auth') ?? '');
  if (!password) throw new Error('Hysteria2: не указан пароль');
  let port = u.port ? parseInt(u.port, 10) : NaN;
  if (!Number.isFinite(port)) {
    const mport = p('mport') ?? '';
    const first = parseInt(mport.split(/[-,]/)[0] ?? '', 10);
    port = Number.isFinite(first) ? first : 443;
  }
  if (!validPort(port)) throw new Error('Hysteria2: некорректный порт');
  const tls: Record<string, unknown> = { enabled: true };
  const sni = p('sni') || p('peer');
  if (sni) tls.server_name = sni;
  const alpn = (p('alpn') || 'h3')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (alpn.length) tls.alpn = alpn;
  if (truthy(p('insecure')) || truthy(p('allowinsecure')) || truthy(p('allow_insecure'))) tls.insecure = true;
  const outbound: Record<string, unknown> = { type: 'hysteria2', server, server_port: port, password, tls };
  const obfs = (p('obfs') || 'none').trim().toLowerCase();
  if (obfs && obfs !== 'none') {
    if (obfs !== 'salamander') throw new Error(`Hysteria2: obfs «${obfs}» не поддерживается`);
    outbound.obfs = { type: 'salamander', password: p('obfs-password') || p('obfs_password') || p('obfspassword') || '' };
  }
  const up = parseFloat(p('upmbps') || p('up') || '');
  const down = parseFloat(p('downmbps') || p('down') || '');
  if (Number.isFinite(up) && up > 0) outbound.up_mbps = Math.round(up);
  if (Number.isFinite(down) && down > 0) outbound.down_mbps = Math.round(down);
  const name = decode(u.hash.replace(/^#/, '')).trim() || `${server}:${port}`;
  return { protocol: 'hysteria2', name, server, port, raw: link, outbound };
}

function parseTuic(link: string): ParsedNode {
  const u = new URL(link);
  const p = urlParams(u);
  const server = stripBrackets(u.hostname);
  if (!server) throw new Error('TUIC: не указан сервер');
  const uuid = decode(u.username).trim();
  const password = decode(u.password);
  if (!UUID_RE.test(uuid)) throw new Error('TUIC: некорректный UUID');
  if (!password) throw new Error('TUIC: не указан пароль');
  const port = u.port ? parseInt(u.port, 10) : 443;
  if (!validPort(port)) throw new Error('TUIC: некорректный порт');
  const ccRaw = (p('congestion_control') || p('congestion_controller') || 'bbr').toLowerCase();
  const cc = ['bbr', 'cubic', 'new_reno'].includes(ccRaw) ? ccRaw : 'bbr';
  const relay = (p('udp_relay_mode') || 'native').toLowerCase() === 'quic' ? 'quic' : 'native';
  const alpn = (p('alpn') || 'h3')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const tls: Record<string, unknown> = { enabled: true, alpn };
  const sni = p('sni') || p('peer');
  if (sni) tls.server_name = sni;
  if (truthy(p('allow_insecure')) || truthy(p('insecure')) || truthy(p('allowinsecure'))) tls.insecure = true;
  const outbound: Record<string, unknown> = {
    type: 'tuic',
    server,
    server_port: port,
    uuid,
    password,
    congestion_control: cc,
    udp_relay_mode: relay,
    tls,
  };
  const name = decode(u.hash.replace(/^#/, '')).trim() || `${server}:${port}`;
  return { protocol: 'tuic', name, server, port, raw: link, outbound };
}

export function parseShareLink(input: string): ParseResult {
  const link = input.trim();
  const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(link);
  if (!m) return { ok: false, reason: 'Это не ссылка-конфигурация' };
  const scheme = m[1].toLowerCase();
  try {
    let node: ParsedNode;
    switch (scheme) {
      case 'vless':
        node = parseVless(link);
        break;
      case 'vmess':
        node = parseVmess(link);
        break;
      case 'trojan':
        node = parseTrojan(link);
        break;
      case 'ss':
        node = parseShadowsocks(link);
        break;
      case 'hysteria2':
      case 'hy2':
        node = parseHysteria2(link);
        break;
      case 'tuic':
        node = parseTuic(link);
        break;
      case 'wireguard':
      case 'wg':
        return { ok: false, reason: 'WireGuard не поддерживается' };
      case 'hysteria':
        return { ok: false, reason: 'Hysteria v1 не поддерживается' };
      default:
        return { ok: false, reason: `Протокол «${scheme}» не поддерживается` };
    }
    return { ok: true, node };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
