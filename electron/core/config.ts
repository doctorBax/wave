import type { NodeInfo } from '../../shared/types';

/** Pinned core. 1.8.14 is the last sing-box release whose macOS binary targets macOS 10.13. */
export const CORE_VERSION = '1.8.14';

export interface SingBoxConfigParams {
  nodes: NodeInfo[];
  selectedId: string | null;
  mixedPort: number;
  apiPort: number;
  apiSecret: string;
}

export function defaultNodeId(nodes: NodeInfo[], selectedId: string | null): string | null {
  if (!nodes.length) return null;
  if (selectedId && nodes.some((n) => n.id === selectedId)) return selectedId;
  return nodes[0].id;
}

/**
 * sing-box 1.8 config: one mixed HTTP/SOCKS inbound, a selector named "proxy" holding every
 * server, direct as the selector's fallback only for the Clash API, and all traffic routed
 * through the selector. No TUN here — macOS uses the system proxy pointed at the mixed port.
 */
export function buildSingBoxConfig(p: SingBoxConfigParams): Record<string, unknown> {
  if (!p.nodes.length) throw new Error('Нет серверов для конфигурации ядра');
  const ids = p.nodes.map((n) => n.id);
  const fallback = defaultNodeId(p.nodes, p.selectedId) as string;
  return {
    log: { level: 'warn', timestamp: true },
    experimental: {
      clash_api: {
        external_controller: `127.0.0.1:${p.apiPort}`,
        secret: p.apiSecret,
      },
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: p.mixedPort,
        sniff: true,
      },
    ],
    outbounds: [
      { type: 'selector', tag: 'proxy', outbounds: ids, default: fallback },
      ...p.nodes.map((n) => ({ ...n.outbound, tag: n.id })),
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      rules: [],
      final: 'proxy',
      auto_detect_interface: false,
    },
  };
}
