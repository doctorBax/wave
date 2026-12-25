// Subscription body parsing: base64-wrapped link lists, plain link lists, JSON arrays of
// links, and Xray client configs ({ outbounds: [...] }). Also derives a stable node id.

import { createHash } from 'node:crypto';
import type { Proto } from '../../shared/types';
import {
  decodeBase64Text,
  normalizeFingerprint,
  parseShareLink,
  type ParsedNode,
} from './links';

export class SubscriptionParseError extends Error {}

export interface SkippedLine {
  line: string;
  reason: string;
}

export interface SubscriptionParseResult {
  nodes: ParsedNode[];
  skipped: SkippedLine[];
}

/** Stable id for a raw configuration; also used as the sing-box outbound tag. */
export function nodeIdFor(raw: string): string {
  return 'n-' + createHash('sha1').update(raw).digest('hex').slice(0, 12);
}

function looksLikeBase64(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < 12) return false;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return false;
  return true;
}

function finish(nodes: ParsedNode[], skipped: SkippedLine[]): SubscriptionParseResult {
  if (!nodes.length) {
    if (skipped.length) {
      throw new SubscriptionParseError(`В подписке нет поддерживаемых серверов: ${skipped[0].reason}`);
    }
    throw new SubscriptionParseError('В подписке не найдено серверов');
  }
  return { nodes, skipped };
}

function parseText(text: string, depth: number): SubscriptionParseResult {
  if (!text) throw new SubscriptionParseError('Пустой ответ подписки');
  const first = text[0];
  if (first === '{' || first === '[') {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (json !== undefined) {
      const parsed = parseJsonPayload(json);
      if (parsed) return finish(parsed.nodes, parsed.skipped);
    }
  }
  if (depth === 0 && looksLikeBase64(text)) {
    const decoded = decodeBase64Text(text);
    if (decoded) {
      const d = decoded.trim();
      if (d && (d.includes('://') || d.startsWith('{') || d.startsWith('['))) return parseText(d, 1);
    }
  }
  const nodes: ParsedNode[] = [];
  const skipped: SkippedLine[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const r = parseShareLink(line);
    if (r.ok) nodes.push(r.node);
    else skipped.push({ line, reason: r.reason });
  }
  return finish(nodes, skipped);
}

export function parseSubscriptionBody(body: string): SubscriptionParseResult {
  return parseText(body.replace(/^\uFEFF/, '').trim(), 0);
}

// ---------------------------------------------------------------------------------------------
// Xray client config JSON ({ outbounds: [...] }) → sing-box outbounds
// ---------------------------------------------------------------------------------------------

function num(v: unknown): number {
  return typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
}

function xrayTls(stream: Record<string, unknown>): Record<string, unknown> | undefined {
  const security = String(stream.security ?? 'none').toLowerCase();
  if (security === 'reality') {
    const r = (stream.realitySettings ?? {}) as Record<string, unknown>;
    const pbk = String(r.publicKey ?? r.pbk ?? '').trim();
    if (!pbk) throw new Error('Xray REALITY: не указан publicKey');
    const sid = String(r.shortId ?? r.sid ?? '');
    if (!/^[0-9a-fA-F]*$/.test(sid) || sid.length > 16) throw new Error('Xray REALITY: некорректный shortId');
    const fp = String(r.fingerprint ?? r.fp ?? 'chrome');
    const tls: Record<string, unknown> = {
      enabled: true,
      utls: { enabled: true, fingerprint: normalizeFingerprint(fp) },
      reality: { enabled: true, public_key: pbk, short_id: sid },
    };
    const sni = String(r.serverName ?? r.sni ?? '').trim();
    if (sni) tls.server_name = sni;
    return tls;
  }
  if (security === 'tls' || security === 'xtls') {
    const t = (stream.tlsSettings ?? {}) as Record<string, unknown>;
    const tls: Record<string, unknown> = { enabled: true };
    const sni = String(t.serverName ?? t.sni ?? '').trim();
    if (sni) tls.server_name = sni;
    if (t.allowInsecure === true || String(t.allowInsecure) === '1') tls.insecure = true;
    if (Array.isArray(t.alpn) && t.alpn.length) tls.alpn = t.alpn.map(String);
    const settings = t.settings as Record<string, unknown> | undefined;
    const fp = t.fingerprint ?? settings?.fingerprint;
    if (fp) tls.utls = { enabled: true, fingerprint: normalizeFingerprint(String(fp)) };
    return tls;
  }
  return undefined;
}

function xrayTransport(stream: Record<string, unknown>): Record<string, unknown> | undefined {
  const network = String(stream.network ?? 'tcp').toLowerCase();
  if (network === 'tcp' || network === 'raw' || network === '') {
    const tcp = (stream.tcpSettings ?? {}) as Record<string, unknown>;
    const header = (tcp.header ?? {}) as Record<string, unknown>;
    if (String(header.type ?? '').toLowerCase() === 'http') {
      throw new Error('Xray TCP HTTP-маскировка не поддерживается');
    }
    return undefined;
  }
  if (network === 'ws') {
    const w = (stream.wsSettings ?? {}) as Record<string, unknown>;
    const t: Record<string, unknown> = { type: 'ws', path: String(w.path ?? '/') };
    const headers = (w.headers ?? {}) as Record<string, unknown>;
    const host = headers.Host ?? headers.host ?? w.host;
    if (host) t.headers = { Host: String(host) };
    if (num(w.maxEarlyData) > 0) {
      t.max_early_data = num(w.maxEarlyData);
      t.early_data_header_name = String(w.earlyDataHeaderName ?? 'Sec-WebSocket-Protocol');
    }
    return t;
  }
  if (network === 'grpc') {
    const g = (stream.grpcSettings ?? {}) as Record<string, unknown>;
    return { type: 'grpc', service_name: String(g.serviceName ?? g.service_name ?? '') };
  }
  if (network === 'http' || network === 'h2') {
    const h = (stream.httpSettings ?? {}) as Record<string, unknown>;
    const host = Array.isArray(h.host) ? h.host.map(String) : h.host ? [String(h.host)] : [];
    return { type: 'http', host, path: String(h.path ?? '/') };
  }
  if (network === 'httpupgrade') {
    const h = (stream.httpupgradeSettings ?? {}) as Record<string, unknown>;
    const t: Record<string, unknown> = { type: 'httpupgrade', path: String(h.path ?? '/') };
    if (h.host) t.host = String(h.host);
    return t;
  }
  throw new Error(`Xray: транспорт ${network} не поддерживается ядром sing-box 1.8`);
}

function parseXrayOutbound(raw: unknown, index: number): ParsedNode {
  const ob = (raw ?? {}) as Record<string, unknown>;
  const protocol = String(ob.protocol ?? '').toLowerCase();
  const stream = (ob.streamSettings ?? {}) as Record<string, unknown>;
  const name = String(ob.tag ?? '').trim() || `${protocol || 'server'} ${index + 1}`;
  const outbound: Record<string, unknown> = {};
  let server = '';
  let port = 0;
  let proto: Proto;

  if (protocol === 'vless') {
    const settings = (ob.settings ?? {}) as Record<string, unknown>;
    const vnext = (Array.isArray(settings.vnext) ? settings.vnext[0] : undefined) as Record<string, unknown> | undefined;
    const users = (vnext?.users ?? []) as Record<string, unknown>[];
    const u = users[0];
    if (!vnext || !u) throw new Error('Xray VLESS: нет vnext/users');
    server = String(vnext.address ?? '');
    port = num(vnext.port);
    const enc = String(u.encryption ?? 'none');
    if (enc && enc.toLowerCase() !== 'none') throw new Error('Xray VLESS: encryption не поддерживается');
    const flow = String(u.flow ?? '').trim();
    if (flow && flow !== 'xtls-rprx-vision') throw new Error(`Xray VLESS: flow «${flow}» не поддерживается`);
    proto = 'vless';
    outbound.type = 'vless';
    outbound.server = server;
    outbound.server_port = port;
    outbound.uuid = String(u.id ?? '').trim();
    outbound.packet_encoding = 'xudp';
    if (flow) outbound.flow = flow;
  } else if (protocol === 'vmess') {
    const settings = (ob.settings ?? {}) as Record<string, unknown>;
    const vnext = (Array.isArray(settings.vnext) ? settings.vnext[0] : undefined) as Record<string, unknown> | undefined;
    const users = (vnext?.users ?? []) as Record<string, unknown>[];
    const u = users[0];
    if (!vnext || !u) throw new Error('Xray VMess: нет vnext/users');
    server = String(vnext.address ?? '');
    port = num(vnext.port);
    const cipher = String(u.security ?? 'auto').toLowerCase();
    proto = 'vmess';
    outbound.type = 'vmess';
    outbound.server = server;
    outbound.server_port = port;
    outbound.uuid = String(u.id ?? '').trim();
    outbound.alter_id = 0;
    outbound.security = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-ctr'].includes(cipher)
      ? cipher
      : 'auto';
  } else if (protocol === 'trojan') {
    const settings = (ob.settings ?? {}) as Record<string, unknown>;
    const servers = (Array.isArray(settings.servers) ? settings.servers : []) as Record<string, unknown>[];
    const s = servers[0];
    if (!s) throw new Error('Xray Trojan: нет servers');
    server = String(s.address ?? '');
    port = num(s.port);
    proto = 'trojan';
    outbound.type = 'trojan';
    outbound.server = server;
    outbound.server_port = port;
    outbound.password = String(s.password ?? '');
  } else if (protocol === 'shadowsocks') {
    const settings = (ob.settings ?? {}) as Record<string, unknown>;
    const servers = (Array.isArray(settings.servers) ? settings.servers : []) as Record<string, unknown>[];
    const s = servers[0];
    if (!s) throw new Error('Xray Shadowsocks: нет servers');
    server = String(s.address ?? '');
    port = num(s.port);
    proto = 'shadowsocks';
    outbound.type = 'shadowsocks';
    outbound.server = server;
    outbound.server_port = port;
    outbound.method = String(s.method ?? '').trim().toLowerCase();
    outbound.password = String(s.password ?? '');
  } else {
    throw new Error(`Xray: outbound «${protocol || '?'}» не поддерживается`);
  }

  if (!server || !(Number.isInteger(port) && port > 0 && port < 65536)) {
    throw new Error('Xray: некорректный адрес или порт сервера');
  }
  const tls = xrayTls(stream);
  if (tls) outbound.tls = tls;
  if (proto === 'trojan' && !tls) outbound.tls = { enabled: true };
  const transport = xrayTransport(stream);
  if (transport) outbound.transport = transport;
  return { protocol: proto, name, server, port, raw: JSON.stringify(ob), outbound };
}

const SILENT_XRAY_OUTBOUNDS = new Set(['freedom', 'blackhole', 'dns', 'loopback']);

function parseJsonPayload(j: unknown): SubscriptionParseResult | null {
  if (Array.isArray(j) && j.every((x) => typeof x === 'string')) {
    const nodes: ParsedNode[] = [];
    const skipped: SkippedLine[] = [];
    for (const line of j as string[]) {
      const t = line.trim();
      if (!t) continue;
      const r = parseShareLink(t);
      if (r.ok) nodes.push(r.node);
      else skipped.push({ line: t, reason: r.reason });
    }
    return { nodes, skipped };
  }
  if (j && typeof j === 'object' && !Array.isArray(j)) {
    const outbounds = (j as Record<string, unknown>).outbounds;
    if (Array.isArray(outbounds)) {
      const nodes: ParsedNode[] = [];
      const skipped: SkippedLine[] = [];
      outbounds.forEach((o, i) => {
        const proto = String((o as Record<string, unknown>)?.protocol ?? '').toLowerCase();
        if (SILENT_XRAY_OUTBOUNDS.has(proto)) return;
        try {
          nodes.push(parseXrayOutbound(o, i));
        } catch (e) {
          const tag =
            o && typeof o === 'object'
              ? String((o as Record<string, unknown>).tag ?? proto ?? `#${i + 1}`)
              : `#${i + 1}`;
          skipped.push({ line: tag, reason: e instanceof Error ? e.message : String(e) });
        }
      });
      return { nodes, skipped };
    }
  }
  return null;
}
