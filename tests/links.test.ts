import { describe, expect, it } from 'vitest';
import { parseShareLink } from '../electron/profiles/links';

const UUID = '11111111-2222-3333-4444-555555555555';
const PBK = 'xK9yQm2vR7tLpN4wZs8bC1dE5fG6hJ0kL3mN7oP9qRs';

function ok(link: string) {
  const r = parseShareLink(link);
  if (!r.ok) throw new Error(`expected valid link, got: ${r.reason}`);
  return r.node;
}

function bad(link: string): string {
  const r = parseShareLink(link);
  if (r.ok) throw new Error('expected link to be rejected');
  return r.reason;
}

function vmess(obj: Record<string, unknown>): string {
  return 'vmess://' + Buffer.from(JSON.stringify(obj)).toString('base64');
}

describe('vless links', () => {
  it('parses REALITY + Vision TCP', () => {
    const link =
      `vless://${UUID}@203.0.113.10:443?encryption=none&flow=xtls-rprx-vision&security=reality` +
      `&sni=www.microsoft.com&fp=chrome&pbk=${PBK}&sid=1a2b&type=tcp#%F0%9F%87%A9%F0%9F%87%AA%20Germany`;
    const n = ok(link);
    expect(n.protocol).toBe('vless');
    expect(n.name).toBe('🇩🇪 Germany');
    expect(n.server).toBe('203.0.113.10');
    expect(n.port).toBe(443);
    expect(n.raw).toBe(link);
    expect(n.outbound).toMatchObject({
      type: 'vless',
      server: '203.0.113.10',
      server_port: 443,
      uuid: UUID,
      flow: 'xtls-rprx-vision',
      packet_encoding: 'xudp',
      tls: {
        enabled: true,
        server_name: 'www.microsoft.com',
        utls: { enabled: true, fingerprint: 'chrome' },
        reality: { enabled: true, public_key: PBK, short_id: '1a2b' },
      },
    });
    expect(n.outbound.transport).toBeUndefined();
  });

  it('parses WebSocket + TLS with early data and insecure flag', () => {
    const link =
      `vless://${UUID}@example.com:443?encryption=none&security=tls&sni=cdn.example.com&allowInsecure=1` +
      `&type=ws&host=cdn.example.com&path=%2Fws%3Fed%3D2048&ed=2048&eh=X-Early&alpn=h2,http/1.1#WS`;
    const n = ok(link);
    expect(n.outbound.tls).toMatchObject({
      enabled: true,
      server_name: 'cdn.example.com',
      insecure: true,
      alpn: ['h2', 'http/1.1'],
    });
    expect(n.outbound.transport).toEqual({
      type: 'ws',
      path: '/ws?ed=2048',
      headers: { Host: 'cdn.example.com' },
      max_early_data: 2048,
      early_data_header_name: 'X-Early',
    });
  });

  it('parses gRPC, HTTPUpgrade and HTTP/2 transports', () => {
    const grpc = ok(
      `vless://${UUID}@example.com:443?security=reality&pbk=${PBK}&type=grpc&serviceName=my-grpc&mode=multi#gRPC`,
    );
    expect(grpc.outbound.transport).toEqual({ type: 'grpc', service_name: 'my-grpc' });
    expect(grpc.outbound.tls).toMatchObject({
      reality: { enabled: true, public_key: PBK, short_id: '' },
      utls: { enabled: true, fingerprint: 'chrome' },
    });

    const hu = ok(`vless://${UUID}@example.com:80?type=httpupgrade&host=hu.example.com&path=%2Fup#HU`);
    expect(hu.outbound.transport).toEqual({ type: 'httpupgrade', path: '/up', host: 'hu.example.com' });
    expect(hu.outbound.tls).toBeUndefined();

    const h2 = ok(`vless://${UUID}@example.com:443?security=tls&type=http&host=a.example.com,b.example.com&path=%2Fh2#H2`);
    expect(h2.outbound.transport).toEqual({ type: 'http', host: ['a.example.com', 'b.example.com'], path: '/h2' });
  });

  it('defaults the port from the transport security', () => {
    expect(ok(`vless://${UUID}@example.com?security=tls&sni=example.com#TLS`).port).toBe(443);
    expect(ok(`vless://${UUID}@example.com?type=ws&path=/x#PLAIN`).port).toBe(80);
  });

  it('keeps IPv6 servers without brackets', () => {
    const n = ok(`vless://${UUID}@[2001:db8::1]:443?security=tls&sni=example.com#V6`);
    expect(n.server).toBe('2001:db8::1');
    expect(n.port).toBe(443);
  });

  it('rejects what sing-box 1.8 cannot express', () => {
    expect(bad(`vless://not-a-uuid@example.com:443#bad`)).toContain('UUID');
    expect(bad(`vless://${UUID}@example.com:443?type=xhttp&path=/x#X`)).toContain('XHTTP');
    expect(bad(`vless://${UUID}@example.com:443?type=kcp#K`)).toContain('KCP');
    expect(bad(`vless://${UUID}@example.com:443?encryption=mlkem768#E`)).toContain('шифрование');
    expect(bad(`vless://${UUID}@example.com:443?security=reality&type=tcp#R`)).toContain('pbk');
    expect(bad(`vless://${UUID}@example.com:443?security=reality&pbk=${PBK}&sid=zz#R`)).toContain('sid');
    expect(bad(`vless://${UUID}@example.com:443?flow=xtls-rprx-vision&security=none#F`)).toContain('TLS');
    expect(bad(`vless://${UUID}@example.com:443?flow=xtls-rprx-direct&security=tls#F`)).toContain('flow');
    expect(bad(`vless://${UUID}@example.com:443?headerType=http#H`)).toContain('headerType');
    expect(bad(`vless://${UUID}@example.com:443?type=carrier-pigeon#X`)).toContain('транспорт');
  });
});

describe('vmess links', () => {
  it('parses WebSocket + TLS share JSON', () => {
    const link = vmess({
      v: '2',
      ps: '🇫🇮 Finland',
      add: '198.51.100.7',
      port: '443',
      id: UUID,
      aid: '0',
      scy: 'auto',
      net: 'ws',
      type: 'none',
      host: 'ws.example.com',
      path: '/vm',
      tls: 'tls',
      sni: 'ws.example.com',
      fp: 'firefox',
      alpn: 'h2,http/1.1',
    });
    const n = ok(link);
    expect(n.protocol).toBe('vmess');
    expect(n.name).toBe('🇫🇮 Finland');
    expect(n.server).toBe('198.51.100.7');
    expect(n.port).toBe(443);
    expect(n.outbound).toMatchObject({
      type: 'vmess',
      server: '198.51.100.7',
      server_port: 443,
      uuid: UUID,
      security: 'auto',
      alter_id: 0,
      tls: { enabled: true, server_name: 'ws.example.com', alpn: ['h2', 'http/1.1'], utls: { enabled: true, fingerprint: 'firefox' } },
      transport: { type: 'ws', path: '/vm', headers: { Host: 'ws.example.com' } },
    });
  });

  it('maps cipher, gRPC and plain TCP', () => {
    const grpc = ok(
      vmess({ v: '2', ps: 'G', add: 'g.example.com', port: 8443, id: UUID, scy: 'chacha20-poly1305', net: 'grpc', path: 'svc', tls: 'tls', sni: 'g.example.com' }),
    );
    expect(grpc.outbound).toMatchObject({
      security: 'chacha20-poly1305',
      transport: { type: 'grpc', service_name: 'svc' },
      tls: { enabled: true, server_name: 'g.example.com' },
    });
    const plain = ok(vmess({ v: '2', add: 'p.example.com', port: 10086, id: UUID, net: 'tcp', tls: '' }));
    expect(plain.outbound.tls).toBeUndefined();
    expect(plain.outbound.transport).toBeUndefined();
    expect(plain.outbound.security).toBe('auto');
  });

  it('rejects malformed vmess payloads', () => {
    expect(bad('vmess://not-base64!!')).toContain('base64');
    expect(bad(vmess({ add: 'x.example.com', port: 1, id: 'nope' }))).toContain('UUID');
    expect(bad(vmess({ add: 'x.example.com', port: 1, id: UUID, net: 'xhttp' }))).toContain('XHTTP');
  });
});

describe('trojan, shadowsocks, hysteria2, tuic', () => {
  it('parses trojan with default TLS and gRPC', () => {
    const n = ok('trojan://p%40ss@example.org:8443?security=tls&sni=example.org&type=grpc&serviceName=svc#T');
    expect(n.protocol).toBe('trojan');
    expect(n.name).toBe('T');
    expect(n.outbound).toMatchObject({
      type: 'trojan',
      server: 'example.org',
      server_port: 8443,
      password: 'p@ss',
      tls: { enabled: true, server_name: 'example.org' },
      transport: { type: 'grpc', service_name: 'svc' },
    });
    const def = ok('trojan://secret@example.org:443#T2');
    expect(def.port).toBe(443);
    expect((def.outbound.tls as Record<string, unknown>).enabled).toBe(true);
  });

  it('parses shadowsocks SIP002, legacy base64 and obfs plugin', () => {
    const ui = Buffer.from('aes-256-gcm:secret').toString('base64url');
    const sip = ok(`ss://${ui}@198.51.100.5:8388#SS%20Node`);
    expect(sip.protocol).toBe('shadowsocks');
    expect(sip.name).toBe('SS Node');
    expect(sip.outbound).toEqual({
      type: 'shadowsocks',
      server: '198.51.100.5',
      server_port: 8388,
      method: 'aes-256-gcm',
      password: 'secret',
    });

    const legacy = ok(`ss://${Buffer.from('chacha20-ietf-poly1305:pw@198.51.100.6:8388').toString('base64')}#Legacy`);
    expect(legacy.outbound).toMatchObject({ server: '198.51.100.6', server_port: 8388, method: 'chacha20-ietf-poly1305', password: 'pw' });

    const plugin = ok(`ss://${ui}@198.51.100.5:8388/?plugin=obfs-local%3Bobfs%3Dhttp%3Bobfs-host%3Dbing.com#P`);
    expect(plugin.outbound.plugin).toBe('obfs-local');
    expect(plugin.outbound.plugin_opts).toBe('obfs=http;obfs-host=bing.com');

    expect(bad(`ss://${ui}@198.51.100.5:8388/?plugin=kcptun#P`)).toContain('плагин');
  });

  it('parses hysteria2 with obfs, TLS and mport fallback', () => {
    const n = ok('hy2://pa%3Ass@example.net:8443?sni=example.net&insecure=1&obfs=salamander&obfs-password=xyz&alpn=h3&upmbps=20&downmbps=100#HY');
    expect(n.protocol).toBe('hysteria2');
    expect(n.outbound).toEqual({
      type: 'hysteria2',
      server: 'example.net',
      server_port: 8443,
      password: 'pa:ss',
      up_mbps: 20,
      down_mbps: 100,
      obfs: { type: 'salamander', password: 'xyz' },
      tls: { enabled: true, server_name: 'example.net', alpn: ['h3'], insecure: true },
    });
    const m = ok('hysteria2://pw@example.net?mport=20000-30000#M');
    expect(m.port).toBe(20000);
    expect(m.outbound.server_port).toBe(20000);
  });

  it('parses TUIC v5', () => {
    const n = ok(`tuic://${UUID}:pass@example.net:443?congestion_control=bbr&alpn=h3&sni=example.net&udp_relay_mode=native#TUIC`);
    expect(n.protocol).toBe('tuic');
    expect(n.outbound).toMatchObject({
      type: 'tuic',
      server: 'example.net',
      server_port: 443,
      uuid: UUID,
      password: 'pass',
      congestion_control: 'bbr',
      udp_relay_mode: 'native',
      tls: { enabled: true, server_name: 'example.net', alpn: ['h3'] },
    });
  });

  it('rejects unsupported schemes and garbage', () => {
    expect(bad('wireguard://key@host:51820#w')).toContain('WireGuard');
    expect(bad('hysteria://host:443#h')).toContain('Hysteria v1');
    expect(bad('not a link')).toContain('не ссылка');
  });
});
