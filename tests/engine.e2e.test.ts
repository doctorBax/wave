// Real end-to-end core test: a local VLESS server (sing-box 1.8.14), a subscription served
// over HTTP, the Engine process manager, live latency probing, node switching through the
// Clash API, and real HTTP traffic through the mixed proxy port.

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { NodeInfo } from '../shared/types';
import { Engine, getFreePort, type TrafficSample } from '../electron/core/engine';
import { fetchSubscription } from '../electron/net/fetch-sub';
import { nodeIdFor, parseSubscriptionBody } from '../electron/profiles/subscription';
import { coreBinaryPath, TEST_UUID } from './helpers';

const binary = coreBinaryPath();

function waitTcp(port: number, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return (async () => {
    let lastErr: unknown;
    while (Date.now() < deadline) {
      try {
        await new Promise<void>((resolve, reject) => {
          const s = net.connect({ host: '127.0.0.1', port });
          s.once('connect', () => {
            s.destroy();
            resolve();
          });
          s.once('error', (e) => {
            s.destroy();
            reject(e);
          });
        });
        return;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error(`port ${port} not ready: ${String(lastErr)}`);
  })();
}

function proxyGet(proxyPort: number, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: proxyPort,
        method: 'GET',
        path: url,
        headers: { Host: u.host, Connection: 'close' },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('proxy request timeout')));
    req.end();
  });
}

describe.skipIf(!fs.existsSync(binary))('Engine end-to-end with a real VLESS server', () => {
  it(
    'subscribes, connects, probes latency, switches and reloads nodes, carries HTTP traffic',
    async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-e2e-'));
      const [serverPort, originPort, subPort, mixedPort, apiPort] = await Promise.all([
        getFreePort(),
        getFreePort(),
        getFreePort(),
        getFreePort(),
        getFreePort(),
      ]);

      const origin = http.createServer((req, res) => {
        if (req.url === '/204') {
          res.writeHead(204);
          res.end();
        } else if (req.url === '/hello') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('hello wave');
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      await new Promise<void>((r) => origin.listen(originPort, '127.0.0.1', r));

      const sub = http.createServer((_req, res) => {
        const links = [
          `vless://${TEST_UUID}@127.0.0.1:${serverPort}?encryption=none&type=tcp#Local%20One`,
          `vless://${TEST_UUID}@127.0.0.1:${serverPort}?encryption=none&type=tcp#Local%20Two`,
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(Buffer.from(links).toString('base64'));
      });
      await new Promise<void>((r) => sub.listen(subPort, '127.0.0.1', r));

      const serverCfgPath = path.join(tmp, 'server.json');
      fs.writeFileSync(
        serverCfgPath,
        JSON.stringify({
          log: { level: 'warn' },
          inbounds: [
            {
              type: 'vless',
              tag: 'in',
              listen: '127.0.0.1',
              listen_port: serverPort,
              users: [{ uuid: TEST_UUID }],
            },
          ],
          outbounds: [{ type: 'direct', tag: 'direct' }],
        }),
      );
      let server: ChildProcess | null = spawn(binary, ['run', '-c', serverCfgPath], {
        cwd: tmp,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let serverErr = '';
      server.stderr?.on('data', (d: Buffer) => {
        serverErr += d.toString();
      });

      let engine: Engine | null = null;
      try {
        await waitTcp(serverPort);

        // 1. Subscription over HTTP → base64 → sing-box outbounds
        const fetched = await fetchSubscription(`http://127.0.0.1:${subPort}/sub`, 'v2rayNG/1.9.12');
        const parsed = parseSubscriptionBody(fetched.body);
        expect(parsed.nodes).toHaveLength(2);
        const nodes: NodeInfo[] = parsed.nodes.map((p) => ({
          id: nodeIdFor(p.raw),
          name: p.name,
          protocol: p.protocol,
          server: p.server,
          port: p.port,
          subId: 'e2e',
          raw: p.raw,
          outbound: p.outbound,
          ping: null,
          pingAt: null,
        }));
        expect(nodes.map((n) => n.name)).toEqual(['Local One', 'Local Two']);
        expect(nodes[0].id).not.toBe(nodes[1].id);

        // 2. Engine starts, config passes sing-box check, Clash API is ready
        const samples: TrafficSample[] = [];
        engine = new Engine({
          binaryPath: binary,
          workDir: path.join(tmp, 'core'),
          mixedPort,
          apiPort,
          apiSecret: 'e2e-secret',
          onTraffic: (s) => samples.push(s),
        });
        await engine.start(nodes, nodes[0].id);
        expect(engine.isRunning()).toBe(true);
        expect(engine.activeNodeId).toBe(nodes[0].id);

        // 3. Real HTTP through mixed proxy → VLESS → sing-box server → origin
        const first = await proxyGet(mixedPort, `http://127.0.0.1:${originPort}/hello`);
        expect(first).toEqual({ status: 200, body: 'hello wave' });

        // 4. Latency probe through the node (real round trip to the origin)
        const delay = await engine.ping(nodes[0].id, `http://127.0.0.1:${originPort}/204`, 4000);
        expect(delay).not.toBeNull();
        expect(delay as number).toBeGreaterThan(0);

        // 5. Live switch to the second node; traffic keeps flowing
        await engine.switchNode(nodes[1].id);
        expect(engine.activeNodeId).toBe(nodes[1].id);
        const second = await proxyGet(mixedPort, `http://127.0.0.1:${originPort}/hello`);
        expect(second.body).toBe('hello wave');

        // 6. Traffic counters from the Clash API reflect the proxied bytes
        const totals = await engine.getTotals();
        expect(totals.down + totals.up).toBeGreaterThan(0);

        // 7. Reload (new node list) reuses the same ports and applies the requested selection
        await engine.reload(nodes, nodes[0].id);
        expect(engine.activeNodeId).toBe(nodes[0].id);
        const third = await proxyGet(mixedPort, `http://127.0.0.1:${originPort}/hello`);
        expect(third.body).toBe('hello wave');

        await engine.stop();
        expect(engine.isRunning()).toBe(false);
        if (serverErr.includes('FATAL') && samples.length === 0) {
          throw new Error(`sing-box server reported: ${serverErr}`);
        }
      } finally {
        if (engine) await engine.stop().catch(() => undefined);
        server?.kill();
        server = null;
        origin.closeAllConnections?.();
        sub.closeAllConnections?.();
        await new Promise<void>((r) => origin.close(() => r()));
        await new Promise<void>((r) => sub.close(() => r()));
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
    45000,
  );
});
