export const PROTO_LABEL: Record<string, string> = {
  vless: 'VLESS',
  vmess: 'VMess',
  trojan: 'Trojan',
  shadowsocks: 'Shadowsocks',
  hysteria2: 'Hysteria2',
  tuic: 'TUIC',
};

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 Б/с';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} Б/с`;
  if (bytesPerSec < 1024 * 1024) return `${Math.round(bytesPerSec / 1024)} КБ/с`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ/с`;
}

export function formatAgo(ts: number, now: number = Date.now()): string {
  if (!ts) return 'не обновлялась';
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 45) return 'только что';
  const m = Math.round(s / 60);
  if (m < 60) return `${Math.max(1, m)} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.round(h / 24)} дн назад`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} ГБ`;
}

/** Leading flag emoji if the server name starts with one, otherwise the first letter. */
export function monogram(name: string): string {
  const trimmed = name.trim();
  const flag = /^(\p{Regional_Indicator}{2})/u.exec(trimmed);
  if (flag) return flag[1];
  const cp = trimmed.codePointAt(0);
  return cp ? String.fromCodePoint(cp).toUpperCase() : '•';
}

export type PingQuality = 'ok' | 'warn' | 'bad' | 'none';

export function pingQuality(ms: number | null): PingQuality {
  if (ms == null) return 'none';
  if (ms < 100) return 'ok';
  if (ms < 250) return 'warn';
  return 'bad';
}

export function formatPing(ms: number | null): string {
  return ms == null ? '—' : `${ms} мс`;
}
