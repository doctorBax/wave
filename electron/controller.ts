// Application controller: persisted state, subscriptions, sing-box engine, system proxy and
// the connect/disconnect state machine. No Electron imports — main.ts wires it to app/IPC.

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionResult,
  AppStateView,
  NodeInfo,
  NodeView,
  Settings,
  Status,
  Subscription,
  ThemeMode,
  TrafficInfo,
} from '../shared/types';
import { DEFAULT_USER_AGENT, MANUAL_SUB_ID } from '../shared/types';
import { CORE_VERSION } from './core/config';
import { Engine, EngineError, getFreePort, type TrafficSample } from './core/engine';
import { captureMacProxy, enableMacProxy, restoreMacProxy, type MacProxyBackup } from './net/sysproxy-mac';
import { captureWinProxy, enableWinProxy, restoreWinProxy, type WinProxyBackup } from './net/sysproxy-win';
import { fetchSubscription } from './net/fetch-sub';
import { nodeIdFor, parseSubscriptionBody, type SubscriptionParseResult } from './profiles/subscription';
import type { ParsedNode } from './profiles/links';

type ProxyBackup = MacProxyBackup | WinProxyBackup;

export interface ControllerOptions {
  dataDir: string;
  binaryPath: string;
  appVersion: string;
  platform?: NodeJS.Platform;
  sendState: (view: AppStateView) => void;
  sendTraffic: (t: TrafficInfo) => void;
  onThemeChange?: (theme: ThemeMode) => void;
  onLoginItemChange?: (enabled: boolean) => void;
  pingUrl?: string;
  now?: () => number;
}

interface Persisted {
  version: 1;
  selectedNodeId: string | null;
  settings: Settings;
  subscriptions: Subscription[];
}

const PING_URL = 'https://www.gstatic.com/generate_204';
const AUTO_UPDATE_AGE_MS = 12 * 60 * 60 * 1000;
const STALE_PING_MS = 2 * 60 * 1000;
const MANUAL_SUB_NAME = 'Мои серверы';

const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  launchAtLogin: false,
  autoUpdateSubs: true,
  userAgent: DEFAULT_USER_AGENT,
};

const VALID_PROTOS = new Set(['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic']);

function emptyState(): Persisted {
  return { version: 1, selectedNodeId: null, settings: { ...DEFAULT_SETTINGS }, subscriptions: [] };
}

function sanitizeNode(raw: unknown, subId: string): NodeInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const n = raw as Record<string, unknown>;
  if (typeof n.id !== 'string' || typeof n.name !== 'string') return null;
  if (typeof n.protocol !== 'string' || !VALID_PROTOS.has(n.protocol)) return null;
  if (typeof n.server !== 'string' || typeof n.port !== 'number') return null;
  if (typeof n.raw !== 'string') return null;
  if (!n.outbound || typeof n.outbound !== 'object' || Array.isArray(n.outbound)) return null;
  return {
    id: n.id,
    name: n.name,
    protocol: n.protocol as NodeInfo['protocol'],
    server: n.server,
    port: n.port,
    subId,
    raw: n.raw,
    outbound: n.outbound as Record<string, unknown>,
    ping: typeof n.ping === 'number' && n.ping > 0 ? Math.round(n.ping) : null,
    pingAt: typeof n.pingAt === 'number' ? n.pingAt : null,
  };
}

function sanitizeSubscription(raw: unknown): Subscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.id !== 'string' || !s.id) return null;
  const nodes = Array.isArray(s.nodes)
    ? s.nodes.map((n) => sanitizeNode(n, s.id as string)).filter((n): n is NodeInfo => n !== null)
    : [];
  return {
    id: s.id,
    name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 120) : 'Подписка',
    url: typeof s.url === 'string' && s.url ? s.url : null,
    updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
    nodes,
    error: typeof s.error === 'string' ? s.error : null,
  };
}

function normalizePlatform(p: NodeJS.Platform): AppStateView['platform'] {
  if (p === 'darwin') return 'darwin';
  if (p === 'win32') return 'win32';
  return 'other';
}

export class Controller {
  private readonly opts: ControllerOptions;
  private state: Persisted;
  private readonly statePath: string;
  private readonly backupPath: string;
  private readonly platform: NodeJS.Platform;
  private readonly pingUrl: string;
  private readonly now: () => number;

  private engine: Engine | null = null;
  private ports: { mixed: number; api: number; secret: string } | null = null;
  private configSig: string | null = null;

  private status: Status = 'disconnected';
  private error: string | null = null;
  private notice: string | null = null;
  private busy: string | null = null;
  private connectedSince: number | null = null;
  private base: { up: number; down: number } | null = null;
  private refreshing = new Set<string>();
  private pinging = false;
  private autoUpdating = false;
  private autoTimer: NodeJS.Timeout | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private emitScheduled = false;
  private opChain: Promise<unknown> = Promise.resolve();
  private shuttingDown = false;

  constructor(opts: ControllerOptions) {
    this.opts = opts;
    this.platform = opts.platform ?? process.platform;
    this.pingUrl = opts.pingUrl ?? PING_URL;
    this.now = opts.now ?? Date.now;
    this.statePath = path.join(opts.dataDir, 'state.json');
    this.backupPath = path.join(opts.dataDir, 'proxy-backup.json');
    this.state = this.loadState();
  }

  // ------------------------------------------------------------------ lifecycle

  async boot(): Promise<void> {
    this.opts.onThemeChange?.(this.state.settings.theme);

    // A backup left behind by a crashed/force-quit run means the system proxy still points at
    // our (now dead) local port. Restore it before anything else.
    if (fs.existsSync(this.backupPath)) {
      this.busy = 'restore';
      this.emit();
      try {
        await this.restoreProxyFromBackup();
        this.notice = 'Настройки системного прокси восстановлены после предыдущего запуска';
      } catch (e) {
        this.error = `Не удалось восстановить системный прокси: ${this.friendlyError(e)}`;
      }
      this.busy = null;
      this.emit();
    }

    if (this.allNodes().length) {
      try {
        await this.applyCore();
      } catch (e) {
        this.error = this.friendlyError(e);
      }
      this.emit();
      void this.pingAll(false);
    }

    void this.autoUpdateTick();
    if (!this.autoTimer) {
      this.autoTimer = setInterval(() => void this.autoUpdateTick(), 30 * 60 * 1000);
      this.autoTimer.unref?.();
    }
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    if (this.autoTimer) clearInterval(this.autoTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    try {
      if (fs.existsSync(this.backupPath)) await this.restoreProxyFromBackup();
    } catch {
      /* backup stays on disk and is restored on the next launch */
    }
    try {
      await this.engine?.stop();
    } catch {
      /* ignore */
    }
    try {
      this.save();
    } catch {
      /* ignore */
    }
  }

  buildView(): AppStateView {
    const nodes = this.allNodes();
    return {
      status: this.status,
      error: this.error,
      notice: this.notice,
      busy: this.busy,
      connectedSince: this.connectedSince,
      selectedNodeId: this.resolveSelected(nodes),
      activeNodeId: this.engine?.activeNodeId ?? null,
      subscriptions: this.state.subscriptions.map((s) => ({
        id: s.id,
        name: s.name,
        url: s.url,
        updatedAt: s.updatedAt,
        error: s.error,
        refreshing: this.refreshing.has(s.id),
        nodes: s.nodes.map(
          (n): NodeView => ({
            id: n.id,
            name: n.name,
            protocol: n.protocol,
            server: n.server,
            port: n.port,
            subId: n.subId,
            ping: n.ping,
            pingAt: n.pingAt,
          }),
        ),
      })),
      settings: { ...this.state.settings },
      appVersion: this.opts.appVersion,
      coreVersion: CORE_VERSION,
      platform: normalizePlatform(this.platform),
    };
  }

  // ------------------------------------------------------------------ actions

  addFromInput(input: string): Promise<ActionResult> {
    return this.enqueue(() => this.doAddFromInput(input));
  }

  refreshSubscription(id: string): Promise<ActionResult> {
    return this.enqueue(() => this.doRefresh(id));
  }

  removeSubscription(id: string): Promise<ActionResult> {
    return this.enqueue(() => this.doRemove(id));
  }

  connect(): Promise<ActionResult> {
    return this.enqueue(() => this.doConnect());
  }

  disconnect(): Promise<ActionResult> {
    return this.enqueue(() => this.doDisconnect());
  }

  async selectNode(id: string): Promise<ActionResult> {
    const node = this.findNode(id);
    if (!node) return { ok: false, error: 'Сервер не найден' };
    const prev = this.state.selectedNodeId;
    this.state.selectedNodeId = id;
    try {
      const eng = this.engine;
      if (eng?.isRunning()) {
        if (eng.activeNodeId !== id) await eng.switchNode(id);
      } else if (this.allNodes().length) {
        await this.enqueue(() => this.applyCore());
      }
      this.save();
      this.emit();
      return { ok: true };
    } catch (e) {
      this.state.selectedNodeId = prev;
      const msg = this.friendlyError(e);
      this.error = msg;
      this.emit();
      return { ok: false, error: msg };
    }
  }

  async updateSettings(patch: Partial<Settings>): Promise<ActionResult> {
    const next: Settings = { ...this.state.settings };
    if (patch.theme !== undefined) {
      if (patch.theme !== 'system' && patch.theme !== 'light' && patch.theme !== 'dark') {
        return { ok: false, error: 'Некорректная тема' };
      }
      next.theme = patch.theme;
    }
    if (patch.launchAtLogin !== undefined) next.launchAtLogin = !!patch.launchAtLogin;
    if (patch.autoUpdateSubs !== undefined) next.autoUpdateSubs = !!patch.autoUpdateSubs;
    if (patch.userAgent !== undefined) {
      const ua = String(patch.userAgent).trim();
      if (!ua || ua.length > 200) return { ok: false, error: 'Некорректный User-Agent' };
      next.userAgent = ua;
    }
    this.state.settings = next;
    if (patch.theme !== undefined) this.opts.onThemeChange?.(next.theme);
    if (patch.launchAtLogin !== undefined) this.opts.onLoginItemChange?.(next.launchAtLogin);
    this.save();
    this.emit();
    return { ok: true };
  }

  async pingAll(force = true): Promise<void> {
    if (this.pinging) return;
    const eng = this.engine;
    if (!eng || !eng.isRunning()) return;
    const nodes = this.allNodes();
    if (!nodes.length) return;
    const now = this.now();
    const queue = nodes.filter((n) => force || n.pingAt == null || now - n.pingAt > STALE_PING_MS);
    if (!queue.length) return;
    this.pinging = true;
    try {
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (;;) {
          const n = queue.shift();
          if (!n || this.shuttingDown) return;
          if (!this.findNode(n.id)) continue;
          const ms = await eng.ping(n.id, this.pingUrl, 3500);
          const cur = this.engine === eng ? this.findNode(n.id) : null;
          if (cur) {
            this.updatePing(n.id, ms, this.now());
            this.emit();
          }
        }
      });
      await Promise.all(workers);
      try {
        this.save();
      } catch {
        /* ignore */
      }
      this.emit();
    } finally {
      this.pinging = false;
    }
  }

  // ------------------------------------------------------------------ internals: data

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn);
    this.opChain = run.catch(() => undefined);
    return run;
  }

  private loadState(): Persisted {
    if (!fs.existsSync(this.statePath)) return emptyState();
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
      if (!raw || typeof raw !== 'object') throw new Error('bad state');
      const r = raw as Record<string, unknown>;
      const rawSettings = (r.settings ?? {}) as Partial<Settings>;
      const settings: Settings = {
        theme:
          rawSettings.theme === 'light' || rawSettings.theme === 'dark' || rawSettings.theme === 'system'
            ? rawSettings.theme
            : 'system',
        launchAtLogin: !!rawSettings.launchAtLogin,
        autoUpdateSubs: rawSettings.autoUpdateSubs !== false,
        userAgent:
          typeof rawSettings.userAgent === 'string' && rawSettings.userAgent.trim()
            ? rawSettings.userAgent.trim().slice(0, 200)
            : DEFAULT_USER_AGENT,
      };
      const subscriptions = Array.isArray(r.subscriptions)
        ? r.subscriptions.map(sanitizeSubscription).filter((s): s is Subscription => s !== null)
        : [];
      const selectedNodeId = typeof r.selectedNodeId === 'string' ? r.selectedNodeId : null;
      return { version: 1, selectedNodeId, settings, subscriptions };
    } catch {
      try {
        fs.renameSync(this.statePath, `${this.statePath}.corrupt-${Date.now()}`);
      } catch {
        /* ignore */
      }
      return emptyState();
    }
  }

  private save(): void {
    fs.mkdirSync(this.opts.dataDir, { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.statePath);
  }

  private emit(): void {
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    setTimeout(() => {
      this.emitScheduled = false;
      this.opts.sendState(this.buildView());
    }, 50).unref?.();
  }

  private allNodes(): NodeInfo[] {
    // The same server can appear in several groups (manual paste + subscription). Node ids are
    // derived from the raw config, so dedupe by id — sing-box outbound tags must be unique.
    const seen = new Set<string>();
    const out: NodeInfo[] = [];
    for (const s of this.state.subscriptions) {
      for (const n of s.nodes) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        out.push(n);
      }
    }
    return out;
  }

  /** Every stored copy of a node (one per group it appears in). */
  private nodeCopies(id: string): NodeInfo[] {
    const out: NodeInfo[] = [];
    for (const s of this.state.subscriptions) {
      for (const n of s.nodes) if (n.id === id) out.push(n);
    }
    return out;
  }

  private updatePing(id: string, ms: number | null, at: number): void {
    for (const n of this.nodeCopies(id)) {
      n.ping = ms;
      n.pingAt = at;
    }
  }

  private findNode(id: string): NodeInfo | null {
    for (const s of this.state.subscriptions) {
      const n = s.nodes.find((x) => x.id === id);
      if (n) return n;
    }
    return null;
  }

  private resolveSelected(nodes: NodeInfo[]): string | null {
    if (!nodes.length) return null;
    if (this.state.selectedNodeId && nodes.some((n) => n.id === this.state.selectedNodeId)) {
      return this.state.selectedNodeId;
    }
    return nodes[0].id;
  }

  private ensureSelection(): void {
    this.state.selectedNodeId = this.resolveSelected(this.allNodes());
  }

  private buildNodes(parsed: ParsedNode[], subId: string): NodeInfo[] {
    const seen = new Set<string>();
    const out: NodeInfo[] = [];
    for (const p of parsed) {
      const id = nodeIdFor(p.raw);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name: p.name.slice(0, 120),
        protocol: p.protocol,
        server: p.server,
        port: p.port,
        subId,
        raw: p.raw,
        outbound: p.outbound,
        ping: null,
        pingAt: null,
      });
    }
    return out;
  }

  private mergeNodes(fresh: NodeInfo[], old: NodeInfo[]): NodeInfo[] {
    const prev = new Map(old.map((n) => [n.id, n]));
    return fresh.map((n) => {
      const p = prev.get(n.id);
      return p ? { ...n, ping: p.ping, pingAt: p.pingAt } : n;
    });
  }

  // ------------------------------------------------------------------ internals: subscriptions

  private async doAddFromInput(inputRaw: string): Promise<ActionResult> {
    const input = (inputRaw ?? '').trim();
    if (!input) return { ok: false, error: 'Вставьте ссылку на подписку или конфигурацию' };
    if (/^https?:\/\//i.test(input)) return this.doAddSubscription(input);

    let parsed: SubscriptionParseResult;
    try {
      parsed = parseSubscriptionBody(input);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const fresh = this.buildNodes(parsed.nodes, MANUAL_SUB_ID);
    let sub = this.state.subscriptions.find((s) => s.id === MANUAL_SUB_ID);
    if (!sub) {
      sub = { id: MANUAL_SUB_ID, name: MANUAL_SUB_NAME, url: null, updatedAt: this.now(), nodes: [], error: null };
      this.state.subscriptions.push(sub);
    }
    const existing = new Set(sub.nodes.map((n) => n.id));
    let added = 0;
    for (const n of fresh) {
      if (existing.has(n.id)) continue;
      existing.add(n.id);
      sub.nodes.push(n);
      added++;
    }
    sub.updatedAt = this.now();
    sub.error = null;
    this.ensureSelection();
    let coreWarning: string | null = null;
    try {
      this.save();
      await this.applyCore();
    } catch (e) {
      coreWarning = this.friendlyError(e);
      this.error = coreWarning;
    }
    this.emit();
    void this.pingAll(true);
    if (!added) return { ok: true, message: 'Эти серверы уже добавлены' };
    const skipped = parsed.skipped.length;
    return {
      ok: true,
      message: `Добавлено серверов: ${added}${skipped ? ` · пропущено: ${skipped}` : ''}${coreWarning ? ` · ${coreWarning}` : ''}`,
    };
  }

  private async doAddSubscription(url: string): Promise<ActionResult> {
    let fetched;
    try {
      fetched = await fetchSubscription(url, this.state.settings.userAgent);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    let parsed: SubscriptionParseResult;
    try {
      parsed = parseSubscriptionBody(fetched.body);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      /* ignore */
    }
    const name = fetched.title || host || 'Подписка';
    const id = 's-' + createHash('sha1').update(url).digest('hex').slice(0, 10);
    const fresh = this.buildNodes(parsed.nodes, id);
    const existing = this.state.subscriptions.find((s) => s.id === id);
    if (existing) {
      existing.name = name;
      existing.url = url;
      existing.updatedAt = this.now();
      existing.error = null;
      existing.nodes = this.mergeNodes(fresh, existing.nodes);
    } else {
      this.state.subscriptions.push({ id, name, url, updatedAt: this.now(), nodes: fresh, error: null });
    }
    this.ensureSelection();
    let coreWarning: string | null = null;
    try {
      this.save();
      await this.applyCore();
    } catch (e) {
      coreWarning = this.friendlyError(e);
      this.error = coreWarning;
    }
    this.emit();
    void this.pingAll(true);
    return {
      ok: true,
      message: `Серверов в подписке: ${fresh.length}${parsed.skipped.length ? ` · пропущено: ${parsed.skipped.length}` : ''}${coreWarning ? ` · ${coreWarning}` : ''}`,
    };
  }

  private async doRefresh(id: string): Promise<ActionResult> {
    const sub = this.state.subscriptions.find((s) => s.id === id);
    if (!sub) return { ok: false, error: 'Подписка не найдена' };
    if (!sub.url) return { ok: false, error: 'У этой группы нет ссылки для обновления' };
    if (this.refreshing.has(id)) return { ok: true };
    this.refreshing.add(id);
    this.emit();
    try {
      let fetched;
      try {
        fetched = await fetchSubscription(sub.url, this.state.settings.userAgent);
      } catch (e) {
        throw new Error(e instanceof Error ? e.message : String(e));
      }
      let parsed: SubscriptionParseResult;
      try {
        parsed = parseSubscriptionBody(fetched.body);
      } catch (e) {
        throw new Error(e instanceof Error ? e.message : String(e));
      }
      const fresh = this.buildNodes(parsed.nodes, id);
      sub.nodes = this.mergeNodes(fresh, sub.nodes);
      sub.updatedAt = this.now();
      sub.error = null;
      if (fetched.title) sub.name = fetched.title;
      this.ensureSelection();
      this.save();
      try {
        await this.applyCore();
      } catch (e) {
        this.error = this.friendlyError(e);
      }
      void this.pingAll(true);
      return {
        ok: true,
        message: `Обновлено серверов: ${fresh.length}${parsed.skipped.length ? ` · пропущено: ${parsed.skipped.length}` : ''}`,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      sub.error = msg;
      try {
        this.save();
      } catch {
        /* ignore */
      }
      return { ok: false, error: msg };
    } finally {
      this.refreshing.delete(id);
      this.emit();
    }
  }

  private async doRemove(id: string): Promise<ActionResult> {
    const idx = this.state.subscriptions.findIndex((s) => s.id === id);
    if (idx < 0) return { ok: false, error: 'Подписка не найдена' };
    const removed = this.state.subscriptions[idx];
    const remaining = this.state.subscriptions.filter((s) => s.id !== id);
    if (!remaining.some((s) => s.nodes.length)) {
      // Last servers: disconnect first; if restoring the system proxy fails, keep everything as is.
      if (this.status === 'connected' || this.status === 'connecting') {
        const r = await this.doDisconnect();
        if (!r.ok) {
          return { ok: false, error: 'Не удалось отключиться. Отключитесь вручную и повторите удаление.' };
        }
      }
      this.state.subscriptions = remaining;
      this.state.selectedNodeId = null;
      try {
        await this.applyCore();
      } catch {
        /* no nodes — core is stopped */
      }
    } else {
      this.state.subscriptions = remaining;
      this.ensureSelection();
      try {
        await this.applyCore();
      } catch (e) {
        this.error = this.friendlyError(e);
      }
    }
    this.save();
    this.emit();
    return { ok: true, message: `Удалено серверов: ${removed.nodes.length}` };
  }

  private async autoUpdateTick(): Promise<void> {
    if (this.autoUpdating || !this.state.settings.autoUpdateSubs || this.shuttingDown) return;
    const limit = this.now() - AUTO_UPDATE_AGE_MS;
    const due = this.state.subscriptions.filter(
      (s) =>
        s.url &&
        s.updatedAt < limit &&
        !this.refreshing.has(s.id) &&
        this.status !== 'connecting' &&
        this.status !== 'disconnecting',
    );
    if (!due.length) return;
    this.autoUpdating = true;
    try {
      for (const s of due) {
        if (this.shuttingDown) break;
        await this.refreshSubscription(s.id).catch(() => undefined);
      }
    } finally {
      this.autoUpdating = false;
    }
  }

  // ------------------------------------------------------------------ internals: core

  private coreSignature(nodes: NodeInfo[], selectedId: string | null): string {
    const payload = JSON.stringify({
      selectedId,
      nodes: nodes.map((n) => [n.id, n.outbound]),
    });
    return createHash('sha1').update(payload).digest('hex');
  }

  private async applyCore(): Promise<void> {
    const nodes = this.allNodes();
    const selected = this.resolveSelected(nodes);
    if (!nodes.length) {
      if (this.engine) await this.engine.stop();
      this.engine = null;
      this.configSig = null;
      return;
    }
    const sig = this.coreSignature(nodes, selected);
    if (this.engine?.isRunning() && sig === this.configSig) return;
    if (!this.ports) {
      this.ports = {
        mixed: await getFreePort(),
        api: await getFreePort(),
        secret: randomBytes(24).toString('hex'),
      };
    }
    if (!this.engine) {
      const engine = new Engine({
        binaryPath: this.opts.binaryPath,
        workDir: path.join(this.opts.dataDir, 'core'),
        mixedPort: this.ports.mixed,
        apiPort: this.ports.api,
        apiSecret: this.ports.secret,
        onExit: (code, signal, tail) => {
          void this.handleCoreExit(engine, code, signal, tail);
        },
        onTraffic: (s) => this.handleTraffic(s),
      });
      this.engine = engine;
    }
    try {
      if (this.engine.isRunning()) await this.engine.reload(nodes, selected);
      else await this.engine.start(nodes, selected);
      this.configSig = sig;
    } catch (e) {
      this.configSig = null;
      throw e;
    }
  }

  private async handleCoreExit(
    engine: Engine,
    _code: number | null,
    _signal: NodeJS.Signals | null,
    tail: string,
  ): Promise<void> {
    if (this.shuttingDown || this.engine !== engine) return;
    this.configSig = null;
    const wasConnected = this.status === 'connected' || this.status === 'connecting';
    if (wasConnected) {
      this.connectedSince = null;
      this.base = null;
      try {
        await this.restoreProxyFromBackup();
      } catch {
        /* backup stays for the next launch */
      }
      this.status = 'disconnected';
      this.error =
        'Ядро неожиданно остановилось' + (tail ? `: ${tail}` : '') + '. Нажмите «Подключить», чтобы повторить.';
      this.emit();
    }
    if (!this.shuttingDown && !this.restartTimer && this.allNodes().length) {
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.shuttingDown) return;
        void this.enqueue(() => this.applyCore())
          .then(() => this.emit())
          .catch(() => undefined);
      }, 2000);
      this.restartTimer.unref?.();
    }
  }

  private handleTraffic(s: TrafficSample): void {
    if (this.status !== 'connected' || !this.base) return;
    this.opts.sendTraffic({
      up: s.up,
      down: s.down,
      upTotal: Math.max(0, s.upTotal - this.base.up),
      downTotal: Math.max(0, s.downTotal - this.base.down),
    });
  }

  // ------------------------------------------------------------------ internals: connect

  private async doConnect(): Promise<ActionResult> {
    if (this.status === 'connected') return { ok: true };
    if (this.status === 'connecting') return { ok: false, error: 'Подключение уже выполняется' };
    if (this.busy) return { ok: false, error: 'Подождите, восстанавливаются настройки сети' };
    if (this.shuttingDown) return { ok: false, error: 'Приложение закрывается' };

    const nodes = this.allNodes();
    const selected = this.resolveSelected(nodes);
    if (!selected) return { ok: false, code: 'no-servers', error: 'Сначала добавьте сервер или подписку' };
    this.state.selectedNodeId = selected;

    this.error = null;
    this.notice = null;
    this.status = 'connecting';
    this.emit();

    // True while the OS proxy may point at our local port (so the catch must restore it).
    let proxyTouched = false;
    try {
      await this.applyCore();
      const eng = this.engine;
      if (!eng || !eng.isRunning()) throw new EngineError('Ядро не запущено');
      if (eng.activeNodeId !== selected) await eng.switchNode(selected);
      if (this.shuttingDown) throw new Error('Приложение закрывается');
      const port = this.ports?.mixed;
      if (!port) throw new EngineError('Не удалось выделить локальный порт');

      if (this.platform === 'darwin') {
        const snap = captureMacProxy();
        this.writeProxyBackup(snap);
        proxyTouched = true;
        try {
          enableMacProxy(snap, port);
        } catch (e) {
          proxyTouched = false;
          if (this.isCancel(e)) {
            // Nothing was changed: drop the backup so the next launch does not prompt again.
            this.deleteProxyBackup();
          } else {
            // A partially applied batch is possible — restore; on failure the backup stays on
            // disk for the next launch (no second prompt right now).
            try {
              restoreMacProxy(snap);
              this.deleteProxyBackup();
            } catch {
              /* keep backup */
            }
          }
          throw e;
        }
        if (this.shuttingDown) {
          await this.restoreProxyFromBackup();
          proxyTouched = false;
          throw new Error('Приложение закрывается');
        }
      } else if (this.platform === 'win32') {
        const snap = captureWinProxy();
        this.writeProxyBackup(snap);
        proxyTouched = true;
        try {
          enableWinProxy(port);
        } catch (e) {
          proxyTouched = false;
          try {
            restoreWinProxy(snap);
            this.deleteProxyBackup();
          } catch {
            /* keep backup */
          }
          throw e;
        }
      } else {
        throw new Error('Системный прокси поддерживается только на macOS и Windows');
      }

      this.base = await eng.getTotals();
      this.status = 'connected';
      this.connectedSince = this.now();
      this.emit();
      this.opts.sendTraffic({ up: 0, down: 0, upTotal: 0, downTotal: 0 });
      return { ok: true };
    } catch (e) {
      if (proxyTouched) {
        try {
          await this.restoreProxyFromBackup();
        } catch {
          /* keep backup for the next launch */
        }
      }
      this.base = null;
      this.connectedSince = null;
      this.status = 'disconnected';
      this.error = this.friendlyError(e);
      this.emit();
      return { ok: false, error: this.error };
    }
  }

  private async doDisconnect(): Promise<ActionResult> {
    if (this.status === 'disconnected') {
      this.connectedSince = null;
      return { ok: true };
    }
    if (this.status === 'disconnecting') return { ok: true };
    this.status = 'disconnecting';
    this.error = null;
    this.emit();
    try {
      await this.restoreProxyFromBackup();
      this.base = null;
      this.connectedSince = null;
      this.status = 'disconnected';
      this.opts.sendTraffic({ up: 0, down: 0, upTotal: 0, downTotal: 0 });
      this.emit();
      return { ok: true };
    } catch (e) {
      // The system proxy may still point at the core — keep everything running so traffic works.
      this.status = 'connected';
      this.error = `${this.friendlyError(e)} Прокси не отключён — повторите попытку.`;
      this.emit();
      return { ok: false, error: this.error };
    }
  }

  // ------------------------------------------------------------------ internals: proxy backup

  private writeProxyBackup(backup: ProxyBackup): void {
    fs.mkdirSync(this.opts.dataDir, { recursive: true });
    const tmp = `${this.backupPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(backup, null, 2));
    fs.renameSync(tmp, this.backupPath);
  }

  private deleteProxyBackup(): void {
    try {
      fs.unlinkSync(this.backupPath);
    } catch {
      /* ignore */
    }
  }

  private async restoreProxyFromBackup(): Promise<boolean> {
    if (!fs.existsSync(this.backupPath)) return false;
    let raw: ProxyBackup;
    try {
      raw = JSON.parse(fs.readFileSync(this.backupPath, 'utf8')) as ProxyBackup;
    } catch {
      // Unreadable backup cannot restore anything — drop it instead of nagging on every launch.
      this.deleteProxyBackup();
      return false;
    }
    if (raw?.platform === 'darwin') restoreMacProxy(raw);
    else if (raw?.platform === 'win32') restoreWinProxy(raw);
    else {
      this.deleteProxyBackup();
      return false;
    }
    this.deleteProxyBackup();
    return true;
  }

  private isCancel(e: unknown): boolean {
    const msg = e instanceof Error ? e.message : String(e);
    return /user cancel|\(-128\)|canceled/i.test(msg);
  }

  private friendlyError(e: unknown): string {
    const msg = e instanceof Error ? e.message : String(e);
    if (this.isCancel(e)) {
      return 'Действие отменено. Для изменения системного прокси нужны права администратора.';
    }
    if (/not authorized|must be root|requires admin/i.test(msg)) {
      return 'Нет прав для изменения системного прокси.';
    }
    if (/no enabled/i.test(msg)) return 'Не найдено активных сетевых служб macOS.';
    return msg || 'Неизвестная ошибка';
  }
}
