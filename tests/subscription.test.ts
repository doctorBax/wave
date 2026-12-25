import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchSubscription, SubscriptionFetchError } from '../electron/net/fetch-sub';
import { nodeIdFor, parseSubscriptionBody } from '../electron/profiles/subscription';

const UUID = '11111111-2222-3333-4444-555555555555';
const PBK = 'xK9yQm2vR7tLpN4wZs8bC1dE5fG6hJ0kL3mN7oP9qRs';

const LINK_A = `vless://${UUID}@203.0.113.10:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&pbk=${PBK}&sid=1a2b&type=tcp#%F0%9F%87%A9%F0%9F%87%AA%20Germany`;
const LINK_B = `trojan://secret@example.org:8443?security=tls&sni=example.org&type=ws&path=%2Fws#Finland`;
const LINK_XHTTP = `vless://${UUID}@example.com:443?type=xhttp&path=%2Fx#XHTTP`;

function withServer(handler: http.RequestListener): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

const servers: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!();
});

describe('parseSubscriptionBody', () => {
  it('parses a plain list of links, skipping comments and unsupported entries', () => {
    const r = parseSubscriptionBody(`# comment\n\n${LINK_A}\n${LINK_XHTTP}\n${LINK_B}\n`);
    expect(r.nodes.map((n) => n.protocol)).toEqual(['vless', 'trojan']);
    expect(r.nodes[0].name).toBe('🇩🇪 Germany');
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0].reason).toContain('XHTTP');
  });

  it('decodes standard and URL-safe base64 without padding', () => {
    const text = `${LINK_A}\n${LINK_B}\n`;
    for (const encoded of [
      Buffer.from(text).toString('base64'),
      Buffer.from(text).toString('base64url'),
      Buffer.from(text).toString('base64').replace(/(.{40})/g, '$1\n'),
    ]) {
      const r = parseSubscriptionBody(encoded);
      expect(r.nodes).toHaveLength(2);
      expect(r.nodes[0].server).toBe('203.0.113.10');
    }
  });

  it('accepts a JSON array of links, both plain and base64-wrapped', () => {
    const json = JSON.stringify([LINK_A, LINK_B, 'garbage']);
    expect(parseSubscriptionBody(json).nodes).toHaveLength(2);
    const wrapped = Buffer.from(json).toString('base64');
    expect(parseSubscriptionBody(wrapped).nodes).toHaveLength(2);
  });

  it('parses an Xray client config JSON', () => {
    const xray = {
      outbounds: [
        {
          tag: 'nl-reality',
          protocol: 'vless',
          settings: { vnext: [{ address: '203.0.113.5', port: 443, users: [{ id: UUID, encryption: 'none', flow: 'xtls-rprx-vision' }] }] },
          streamSettings: {
            network: 'tcp',
            security: 'reality',
            realitySettings: { serverName: 'www.apple.com', publicKey: PBK, shortId: 'ab', fingerprint: 'chrome' },
          },
        },
        {
          tag: 'de-ws',
          protocol: 'trojan',
          settings: { servers: [{ address: 'de.example.com', port: 8443, password: 'pw' }] },
          streamSettings: {
            network: 'ws',
            security: 'tls',
            tlsSettings: { serverName: 'de.example.com', allowInsecure: false, alpn: ['h2', 'http/1.1'] },
            wsSettings: { path: '/ws', headers: { Host: 'de.example.com' } },
          },
        },
        {
          tag: 'ss',
          protocol: 'shadowsocks',
          settings: { servers: [{ address: 'ss.example.com', port: 8388, method: 'aes-256-gcm', password: 'p' }] },
          streamSettings: {},
        },
        { tag: 'direct', protocol: 'freedom' },
        {
          tag: 'bad-transport',
          protocol: 'vless',
          settings: { vnext: [{ address: 'x.example.com', port: 443, users: [{ id: UUID, encryption: 'none' }] }] },
          streamSettings: { network: 'xhttp', security: 'tls' },
        },
        { tag: 'bad-enc', protocol: 'vless', settings: { vnext: [{ address: 'y.example.com', port: 443, users: [{ id: UUID, encryption: 'mlkem' }] }] } },
      ],
    };
    const r = parseSubscriptionBody(JSON.stringify(xray));
    expect(r.nodes.map((n) => n.name)).toEqual(['nl-reality', 'de-ws', 'ss']);
    expect(r.nodes[0].outbound).toMatchObject({
      type: 'vless',
      server: '203.0.113.5',
      uuid: UUID,
      flow: 'xtls-rprx-vision',
      tls: { enabled: true, server_name: 'www.apple.com', utls: { fingerprint: 'chrome' }, reality: { public_key: PBK, short_id: 'ab' } },
    });
    expect(r.nodes[1].outbound).toMatchObject({
      type: 'trojan',
      password: 'pw',
      tls: { enabled: true, server_name: 'de.example.com', alpn: ['h2', 'http/1.1'] },
      transport: { type: 'ws', path: '/ws', headers: { Host: 'de.example.com' } },
    });
    expect(r.nodes[2].outbound).toMatchObject({ type: 'shadowsocks', method: 'aes-256-gcm' });
    expect(r.skipped).toHaveLength(2);
    expect(r.skipped[0].reason).toContain('xhttp');
    expect(r.skipped[1].reason).toContain('encryption');

    // The same Xray config delivered base64-encoded.
    const wrapped = parseSubscriptionBody(Buffer.from(JSON.stringify(xray)).toString('base64'));
    expect(wrapped.nodes).toHaveLength(3);
  });

  it('throws a readable error when nothing usable is found', () => {
    expect(() => parseSubscriptionBody('   ')).toThrow('Пустой ответ подписки');
    expect(() => parseSubscriptionBody('hello world, not a subscription')).toThrow(/нет поддерживаемых серверов/);
    expect(() => parseSubscriptionBody(Buffer.from('just text without any links').toString('base64'))).toThrow(/нет поддерживаемых серверов/);
    expect(() => parseSubscriptionBody('{"foo":1}')).toThrow(/нет поддерживаемых серверов/);
    expect(() => parseSubscriptionBody(`${LINK_XHTTP}`)).toThrow(/XHTTP/);
  });

  it('derives a stable id per raw configuration', () => {
    const a = nodeIdFor(LINK_A);
    expect(a).toMatch(/^n-[0-9a-f]{12}$/);
    expect(nodeIdFor(LINK_A)).toBe(a);
    expect(nodeIdFor(LINK_B)).not.toBe(a);
  });
});

describe('fetchSubscription', () => {
  it('downloads a subscription, decodes profile-title and follows redirects', async () => {
    const body = Buffer.from(`${LINK_A}\n${LINK_B}\n`).toString('base64');
    let seenUA = '';
    const srv = await withServer((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: '/sub' });
        res.end();
        return;
      }
      if (req.url === '/sub') {
        seenUA = String(req.headers['user-agent'] ?? '');
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'profile-title': 'base64:' + Buffer.from('Моя подписка').toString('base64'),
        });
        res.end(body);
        return;
      }
      res.writeHead(404).end('nope');
    });
    servers.push(srv.close);

    const fetched = await fetchSubscription(`http://127.0.0.1:${srv.port}/start`, 'v2rayNG/1.9.12');
    expect(seenUA).toBe('v2rayNG/1.9.12');
    expect(fetched.title).toBe('Моя подписка');
    expect(fetched.finalUrl).toContain('/sub');
    expect(parseSubscriptionBody(fetched.body).nodes).toHaveLength(2);
  });

  it('reports HTTP errors and invalid URLs', async () => {
    const srv = await withServer((_req, res) => {
      res.writeHead(404).end('missing');
    });
    servers.push(srv.close);

    await expect(fetchSubscription(`http://127.0.0.1:${srv.port}/missing`, 'x')).rejects.toThrow(/404/);
    await expect(fetchSubscription('not a url', 'x')).rejects.toBeInstanceOf(SubscriptionFetchError);
    await expect(fetchSubscription('ftp://example.com/sub', 'x')).rejects.toThrow(/http/);
  });
});
