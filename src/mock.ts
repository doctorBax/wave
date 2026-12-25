// Demo bridge for the browser preview (`npm run dev:web`) and the screenshot script.
// Inside Electron the preload script provides the real `window.wave` bridge instead.

import type { WaveBridge } from './bridge';
import type { ActionResult, AppStateView, NodeView, Settings, SubscriptionView, TrafficInfo } from '../shared/types';
import { DEFAULT_USER_AGENT, MANUAL_SUB_ID } from '../shared/types';

function demoNode(subId: string, i: number, name: string, protocol: NodeView['protocol'], ping: number | null): NodeView {
  return { id: `demo-${subId}-${i}`, name, protocol, server: 'demo.wave', port: 443, subId, ping, pingAt: Date.now() };
}

function demoSubscriptions(): SubscriptionView[] {
  const now = Date.now();
  return [
    {
      id: 'demo-a',
      name: 'Основная подписка',
      url: 'https://demo.wave/sub/primary',
      updatedAt: now - 14 * 60 * 1000,
      error: null,
      refreshing: false,
      nodes: [
        demoNode('demo-a', 0, '🇳🇱 Нидерланды · Амстердам', 'vless', 48),
        demoNode('demo-a', 1, '🇩🇪 Германия · Франкфурт', 'vless', 61),
        demoNode('demo-a', 2, '🇫🇮 Финляндия · Хельсинки', 'vless', 84),
        demoNode('demo-a', 3, '🇹🇷 Турция · Стамбул', 'vless', 96),
        demoNode('demo-a', 4, '🇺🇸 США · Нью-Йорк', 'vless', 143),
        demoNode('demo-a', 5, '🇬🇧 Великобритания · Лондон', 'trojan', 73),
      ],
    },
    {
      id: 'demo-b',
      name: 'Резерв',
      url: 'https://demo.wave/sub/backup',
      updatedAt: now - 5 * 60 * 60 * 1000,
      error: null,
      refreshing: false,
      nodes: [
        demoNode('demo-b', 0, '🇪🇪 Эстония · Таллин', 'vless', 39),
        demoNode('demo-b', 1, '🇱🇻 Латвия · Рига', 'vless', 44),
      ],
    },
  ];
}

function initialState(): AppStateView {
  const params = new URLSearchParams(window.location.search);
  const demo = params.get('demo');
  const subscriptions = demo === 'empty' ? [] : demoSubscriptions();
  const first = subscriptions[0]?.nodes[0]?.id ?? null;
  const connected = demo === 'connected';
  return {
    status: connected ? 'connected' : 'disconnected',
    error: demo === 'error' ? 'Не удалось получить подписку: Сервер подписки ответил ошибкой 404' : null,
    notice: null,
    busy: null,
    connectedSince: connected ? Date.now() - 754 * 1000 : null,
    selectedNodeId: first,
    activeNodeId: connected ? first : null,
    subscriptions,
    settings: {
      theme: 'system',
      launchAtLogin: false,
      autoUpdateSubs: true,
      userAgent: DEFAULT_USER_AGENT,
    },
    appVersion: '1.0.0',
    coreVersion: '1.8.14',
    platform: 'other',
  };
}

export function createMockBridge(): WaveBridge {
  const stateListeners = new Set<(s: AppStateView) => void>();
  const trafficListeners = new Set<(t: TrafficInfo) => void>();
  let state = initialState();
  let traffic: TrafficInfo = { up: 0, down: 0, upTotal: 0, downTotal: 0 };
  let trafficTimer: number | null = null;

  const emit = (): void => {
    const snapshot = structuredClone(state);
    stateListeners.forEach((l) => l(snapshot));
  };
  const emitTraffic = (): void => {
    const snapshot = { ...traffic };
    trafficListeners.forEach((l) => l(snapshot));
  };
  const stopTraffic = (): void => {
    if (trafficTimer !== null) {
      window.clearInterval(trafficTimer);
      trafficTimer = null;
    }
  };
  const startTraffic = (): void => {
    stopTraffic();
    trafficTimer = window.setInterval(() => {
      if (state.status !== 'connected') return;
      const down = 900_000 + Math.random() * 2_600_000;
      const up = 70_000 + Math.random() * 260_000;
      traffic = {
        up: Math.round(up),
        down: Math.round(down),
        upTotal: traffic.upTotal + Math.round(up),
        downTotal: traffic.downTotal + Math.round(down),
      };
      emitTraffic();
    }, 1000);
  };

  const allNodes = (): NodeView[] => state.subscriptions.flatMap((s) => s.nodes);
  const delay = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

  async function invoke(type: string, payload?: unknown): Promise<ActionResult> {
    const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    switch (type) {
      case 'connect': {
        if (!allNodes().length) return { ok: false, code: 'no-servers', error: 'Сначала добавьте сервер или подписку' };
        state.error = null;
        state.status = 'connecting';
        emit();
        await delay(650);
        state.status = 'connected';
        state.connectedSince = Date.now();
        state.activeNodeId = state.selectedNodeId;
        traffic = { up: 0, down: 0, upTotal: 0, downTotal: 0 };
        emit();
        emitTraffic();
        startTraffic();
        return { ok: true };
      }
      case 'disconnect': {
        if (state.status === 'disconnected') return { ok: true };
        state.status = 'disconnecting';
        emit();
        await delay(420);
        stopTraffic();
        state.status = 'disconnected';
        state.connectedSince = null;
        state.error = null;
        emit();
        return { ok: true };
      }
      case 'node.select': {
        const id = String(p.id ?? '');
        if (!allNodes().some((n) => n.id === id)) return { ok: false, error: 'Сервер не найден' };
        state.selectedNodeId = id;
        if (state.status === 'connected') state.activeNodeId = id;
        emit();
        return { ok: true };
      }
      case 'sub.add': {
        const input = String(p.input ?? '').trim();
        if (!input) return { ok: false, error: 'Вставьте ссылку на подписку или конфигурацию' };
        if (/^https?:\/\//i.test(input)) {
          if (/fail|error|404/i.test(input)) return { ok: false, error: 'Сервер подписки ответил ошибкой 404' };
          let name = 'Подписка';
          try {
            name = new URL(input).hostname;
          } catch {
            /* ignore */
          }
          await delay(500);
          const subId = `demo-add-${Date.now()}`;
          state.subscriptions.push({
            id: subId,
            name,
            url: input,
            updatedAt: Date.now(),
            error: null,
            refreshing: false,
            nodes: [demoNode(subId, 0, '🇵🇱 Польша · Варшава', 'vless', null), demoNode(subId, 1, '🇨🇿 Чехия · Прага', 'vless', null)],
          });
          if (!state.selectedNodeId) state.selectedNodeId = state.subscriptions[state.subscriptions.length - 1].nodes[0].id;
          emit();
          window.setTimeout(() => {
            const sub = state.subscriptions.find((s) => s.id === subId);
            if (sub) for (const n of sub.nodes) n.ping = 40 + Math.floor(Math.random() * 90);
            emit();
          }, 900);
          return { ok: true, message: 'Серверов в подписке: 2' };
        }
        if (/^(vless|vmess|trojan|ss|hysteria2|hy2|tuic):\/\//i.test(input)) {
          await delay(350);
          let manual = state.subscriptions.find((s) => s.id === MANUAL_SUB_ID);
          if (!manual) {
            manual = { id: MANUAL_SUB_ID, name: 'Мои серверы', url: null, updatedAt: Date.now(), error: null, refreshing: false, nodes: [] };
            state.subscriptions.push(manual);
          }
          let name = 'Новый сервер';
          try {
            const hash = input.split('#')[1];
            if (hash) name = decodeURIComponent(hash);
          } catch {
            /* ignore */
          }
          const proto = input.toLowerCase().startsWith('vless') ? 'vless' : 'trojan';
          manual.nodes.push(demoNode(MANUAL_SUB_ID, manual.nodes.length, name, proto, null));
          manual.updatedAt = Date.now();
          if (!state.selectedNodeId) state.selectedNodeId = manual.nodes[0].id;
          emit();
          window.setTimeout(() => {
            for (const n of manual.nodes) if (n.ping == null) n.ping = 45 + Math.floor(Math.random() * 80);
            emit();
          }, 800);
          return { ok: true, message: 'Добавлено серверов: 1' };
        }
        return { ok: false, error: 'Это не ссылка-конфигурация' };
      }
      case 'sub.refresh': {
        const sub = state.subscriptions.find((s) => s.id === String(p.id ?? ''));
        if (!sub) return { ok: false, error: 'Подписка не найдена' };
        if (!sub.url) return { ok: false, error: 'У этой группы нет ссылки для обновления' };
        sub.refreshing = true;
        emit();
        await delay(700);
        sub.refreshing = false;
        sub.updatedAt = Date.now();
        sub.error = null;
        for (const n of sub.nodes) n.ping = 30 + Math.floor(Math.random() * 120);
        emit();
        return { ok: true, message: `Обновлено серверов: ${sub.nodes.length}` };
      }
      case 'sub.remove': {
        const id = String(p.id ?? '');
        const idx = state.subscriptions.findIndex((s) => s.id === id);
        if (idx < 0) return { ok: false, error: 'Подписка не найдена' };
        const removed = state.subscriptions[idx].nodes.length;
        state.subscriptions.splice(idx, 1);
        if (!allNodes().some((n) => n.id === state.selectedNodeId)) {
          state.selectedNodeId = allNodes()[0]?.id ?? null;
          if (state.status === 'connected') state.activeNodeId = state.selectedNodeId;
        }
        if (!allNodes().length && state.status === 'connected') {
          state.status = 'disconnected';
          state.connectedSince = null;
          stopTraffic();
        }
        emit();
        return { ok: true, message: `Удалено серверов: ${removed}` };
      }
      case 'ping.all': {
        if (!allNodes().some((n) => n.ping == null)) return { ok: true };
        window.setTimeout(() => {
          for (const n of allNodes()) if (n.ping == null) n.ping = 35 + Math.floor(Math.random() * 140);
          emit();
        }, 500);
        return { ok: true };
      }
      case 'settings.update': {
        state.settings = { ...state.settings, ...(p as Partial<Settings>) };
        emit();
        return { ok: true };
      }
      case 'app.openExternal':
        return { ok: true };
      default:
        return { ok: false, error: 'Неизвестное действие' };
    }
  }

  if (state.status === 'connected') startTraffic();

  return {
    getState: async () => structuredClone(state),
    invoke,
    onState: (cb) => {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    onTraffic: (cb) => {
      trafficListeners.add(cb);
      return () => trafficListeners.delete(cb);
    },
  };
}
