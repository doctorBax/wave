// sing-box process manager. Pure Node (no Electron imports) so it runs in unit/e2e tests.
// Launches `sing-box run -c config.json`, talks to its Clash API for server selection,
// real latency probes and traffic totals, and reports unexpected exits.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { NodeInfo } from '../../shared/types';
import { buildSingBoxConfig, defaultNodeId } from './config';

export interface TrafficSample {
  up: number;
  down: number;
  upTotal: number;
  downTotal: number;
}

export interface EngineOptions {
  binaryPath: string;
  workDir: string;
  mixedPort: number;
  apiPort: number;
  apiSecret: string;
  onExit?: (code: number | null, signal: NodeJS.Signals | null, stderrTail: string) => void;
  onTraffic?: (sample: TrafficSample) => void;
}

export class EngineError extends Error {}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Asks the OS for a currently free loopback TCP port. */
export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export class Engine {
  readonly mixedPort: number;
  readonly apiPort: number;
  activeNodeId: string | null = null;

  private readonly secret: string;
  private readonly opts: EngineOptions;
  private readonly configPath: string;
  private proc: ChildProcess | null = null;
  private stderrTail: string[] = [];
  private stopping = false;
  private starting = false;
  private trafficTimer: NodeJS.Timeout | null = null;
  private last = { at: 0, up: 0, down: 0 };

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.mixedPort = opts.mixedPort;
    this.apiPort = opts.apiPort;
    this.secret = opts.apiSecret;
    this.configPath = path.join(opts.workDir, 'config.json');
  }

  isRunning(): boolean {
    return this.proc !== null && this.proc.exitCode === null;
  }

  getStderrTail(): string {
    return this.stderrTail.slice(-3).join(' | ');
  }

  async start(nodes: NodeInfo[], selectedId: string | null): Promise<void> {
    if (this.isRunning()) await this.stop();
    if (!nodes.length) throw new EngineError('Нет серверов для запуска ядра');
    if (!fs.existsSync(this.opts.binaryPath)) {
      throw new EngineError(`Ядро sing-box не найдено: ${this.opts.binaryPath}`);
    }
    fs.mkdirSync(this.opts.workDir, { recursive: true });
    const config = buildSingBoxConfig({
      nodes,
      selectedId,
      mixedPort: this.mixedPort,
      apiPort: this.apiPort,
      apiSecret: this.secret,
    });
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2));

    this.stopping = false;
    this.stderrTail = [];

    const check = spawnSync(this.opts.binaryPath, ['check', '-c', this.configPath], {
      cwd: this.opts.workDir,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    });
    if (check.error) throw new EngineError(`Не удалось запустить ядро: ${check.error.message}`);
    if (check.status !== 0) {
      const tail = `${check.stderr ?? ''}${check.stdout ?? ''}`
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-3)
        .join(' ');
      throw new EngineError(`Ядро отклонило конфигурацию: ${tail || `код ${check.status}`}`);
    }

    this.starting = true;
    const proc = spawn(this.opts.binaryPath, ['run', '-c', this.configPath], {
      cwd: this.opts.workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = proc;
    proc.stdout?.on('data', (d: Buffer) => this.capture(d));
    proc.stderr?.on('data', (d: Buffer) => this.capture(d));
    proc.on('error', (e) => this.capture(Buffer.from(String(e.message))));
    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.stopTrafficLoop();
      this.activeNodeId = null;
      // Exits during startup are reported by waitReady(); only notify for unexpected exits later.
      if (!this.stopping && !this.starting) {
        this.opts.onExit?.(code, signal, this.stderrTail.slice(-3).join(' | '));
      }
    });

    try {
      await this.waitReady(8000);
    } catch (e) {
      this.stopping = true;
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      if (this.proc === proc) this.proc = null;
      this.starting = false;
      throw e;
    }
    this.starting = false;
    this.activeNodeId = defaultNodeId(nodes, selectedId);
    this.startTrafficLoop();
  }

  async stop(): Promise<void> {
    this.stopTrafficLoop();
    const proc = this.proc;
    if (!proc) {
      this.activeNodeId = null;
      return;
    }
    this.stopping = true;
    const exited = new Promise<void>((resolve) => {
      proc.once('exit', () => resolve());
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }, 1500);
    await Promise.race([exited, delay(2500)]);
    clearTimeout(killTimer);
    if (this.proc === proc) this.proc = null;
    this.activeNodeId = null;
  }

  /** Restart the core with a new node list / selection while keeping the same ports. */
  async reload(nodes: NodeInfo[], selectedId: string | null): Promise<void> {
    await this.stop();
    await this.start(nodes, selectedId);
  }

  async switchNode(nodeId: string): Promise<void> {
    if (!this.isRunning()) throw new EngineError('Ядро не запущено');
    const r = await this.rawRequest('PUT', '/proxies/proxy', { name: nodeId });
    if (r.status !== 204 && r.status !== 200) {
      throw new EngineError(`Не удалось переключить сервер (HTTP ${r.status})`);
    }
    this.activeNodeId = nodeId;
  }

  /** Real latency through the node via the Clash API delay endpoint. null = unreachable. */
  async ping(nodeId: string, url: string, timeoutMs = 3000): Promise<number | null> {
    if (!this.isRunning()) return null;
    const query = `?timeout=${timeoutMs}&url=${encodeURIComponent(url)}`;
    try {
      const r = await this.rawRequest(
        'GET',
        `/proxies/${encodeURIComponent(nodeId)}/delay${query}`,
        undefined,
        timeoutMs + 1500,
      );
      if (r.status !== 200) return null;
      const j = r.json as { delay?: unknown } | null;
      const ms = Number(j?.delay);
      return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
    } catch {
      return null;
    }
  }

  /** Cumulative traffic counters (bytes) since the core started. */
  async getTotals(): Promise<{ up: number; down: number }> {
    const r = await this.rawRequest('GET', '/connections', undefined, 2000);
    if (r.status !== 200 || !r.json) return { up: 0, down: 0 };
    const j = r.json as { uploadTotal?: unknown; downloadTotal?: unknown };
    return { up: Number(j.uploadTotal) || 0, down: Number(j.downloadTotal) || 0 };
  }

  private startTrafficLoop(): void {
    this.stopTrafficLoop();
    this.last = { at: 0, up: 0, down: 0 };
    const tick = async (): Promise<void> => {
      if (!this.isRunning()) return;
      try {
        const t = await this.getTotals();
        const now = Date.now();
        if (!this.last.at) {
          this.last = { at: now, up: t.up, down: t.down };
          return;
        }
        const dt = Math.max(0.2, (now - this.last.at) / 1000);
        const up = Math.max(0, t.up - this.last.up) / dt;
        const down = Math.max(0, t.down - this.last.down) / dt;
        this.last = { at: now, up: t.up, down: t.down };
        this.opts.onTraffic?.({
          up: Math.round(up),
          down: Math.round(down),
          upTotal: t.up,
          downTotal: t.down,
        });
      } catch {
        /* core stopping or busy — next tick retries */
      }
    };
    this.trafficTimer = setInterval(() => void tick(), 1000);
    this.trafficTimer.unref?.();
  }

  private stopTrafficLoop(): void {
    if (this.trafficTimer) {
      clearInterval(this.trafficTimer);
      this.trafficTimer = null;
    }
  }

  private capture(d: Buffer | string): void {
    const text = typeof d === 'string' ? d : d.toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t) this.stderrTail.push(t);
    }
    if (this.stderrTail.length > 30) this.stderrTail.splice(0, this.stderrTail.length - 30);
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastErr = '';
    while (Date.now() < deadline) {
      if (!this.proc) {
        throw new EngineError(`Ядро завершилось при запуске: ${this.stderrTail.slice(-2).join(' ')}`);
      }
      try {
        const r = await this.rawRequest('GET', '/version', undefined, 1000);
        if (r.status === 200) return;
        lastErr = `HTTP ${r.status}`;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
      await delay(90);
    }
    const tail = this.stderrTail.slice(-1)[0];
    throw new EngineError(`Ядро не ответило вовремя${lastErr ? ` (${lastErr})` : ''}${tail ? `: ${tail}` : ''}`);
  }

  private rawRequest(
    method: string,
    reqPath: string,
    body?: unknown,
    timeoutMs = 4000,
  ): Promise<{ status: number; json: unknown }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.apiPort,
          path: reqPath,
          method,
          timeout: timeoutMs,
          headers: {
            Authorization: `Bearer ${this.secret}`,
            ...(payload
              ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            let json: unknown = null;
            const text = Buffer.concat(chunks).toString('utf8');
            if (text) {
              try {
                json = JSON.parse(text);
              } catch {
                json = null;
              }
            }
            resolve({ status: res.statusCode ?? 0, json });
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }
}
