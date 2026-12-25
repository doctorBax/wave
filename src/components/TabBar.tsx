import type { ReactNode } from 'react';
import { HomeIcon, ServersIcon, SettingsIcon } from '../lib/icons';

export type Tab = 'home' | 'servers' | 'settings';

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Главная', icon: <HomeIcon /> },
  { id: 'servers', label: 'Серверы', icon: <ServersIcon /> },
  { id: 'settings', label: 'Настройки', icon: <SettingsIcon /> },
];

export function TabBar({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }): React.JSX.Element {
  return (
    <nav className="tabbar" role="tablist" aria-label="Разделы">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          className="tab"
          onClick={() => onChange(t.id)}
        >
          {t.icon}
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
