// Shared types between the Electron main process, preload and the React renderer.

export type Proto = 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2' | 'tuic';

export interface NodeInfo {
  /** Stable id derived from the raw configuration; also used as the sing-box outbound tag. */
  id: string;
  name: string;
  protocol: Proto;
  server: string;
  port: number;
  subId: string;
  raw: string;
  /** sing-box outbound object without the `tag` field. */
  outbound: Record<string, unknown>;
  ping: number | null;
  pingAt: number | null;
}

export interface Subscription {
  id: string;
  name: string;
  url: string | null;
  updatedAt: number;
  nodes: NodeInfo[];
  error: string | null;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface Settings {
  theme: ThemeMode;
  launchAtLogin: boolean;
  autoUpdateSubs: boolean;
  userAgent: string;
}

export type Status = 'disconnected' | 'connecting' | 'connected' | 'disconnecting';

/** Lightweight node view sent to the renderer. */
export interface NodeView {
  id: string;
  name: string;
  protocol: Proto;
  server: string;
  port: number;
  subId: string;
  ping: number | null;
  pingAt: number | null;
}

export interface SubscriptionView {
  id: string;
  name: string;
  url: string | null;
  updatedAt: number;
  error: string | null;
  refreshing: boolean;
  nodes: NodeView[];
}

export interface AppStateView {
  status: Status;
  error: string | null;
  notice: string | null;
  /** Non-empty while a background maintenance step runs ('restore'). */
  busy: string | null;
  connectedSince: number | null;
  selectedNodeId: string | null;
  activeNodeId: string | null;
  subscriptions: SubscriptionView[];
  settings: Settings;
  appVersion: string;
  coreVersion: string;
  platform: 'darwin' | 'win32' | 'other';
}

export interface TrafficInfo {
  up: number;
  down: number;
  upTotal: number;
  downTotal: number;
}

export type ActionResult =
  | { ok: true; message?: string }
  | { ok: false; code?: string; error: string };

export type InvokeType =
  | 'sub.add'
  | 'sub.refresh'
  | 'sub.remove'
  | 'node.select'
  | 'connect'
  | 'disconnect'
  | 'ping.all'
  | 'settings.update'
  | 'app.openExternal';

export interface InvokePayloads {
  'sub.add': { input: string };
  'sub.refresh': { id: string };
  'sub.remove': { id: string };
  'node.select': { id: string };
  connect: undefined;
  disconnect: undefined;
  'ping.all': undefined;
  'settings.update': Partial<Settings>;
  'app.openExternal': { url: string };
}

export const UA_PRESETS: { label: string; value: string }[] = [
  { label: 'v2rayNG', value: 'v2rayNG/1.9.12' },
  { label: 'v2rayN', value: 'v2rayN/6.60' },
  { label: 'Happ', value: 'Happ/1.0' },
  { label: 'Clash Meta', value: 'clash-verge/v1.7.7' },
  { label: 'Wave', value: 'Wave/1.0' },
];

export const DEFAULT_USER_AGENT = UA_PRESETS[0].value;
export const REPO_URL = 'https://github.com/doctorBax/wave';
export const MANUAL_SUB_ID = 'manual';
