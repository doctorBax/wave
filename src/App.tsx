import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActionResult, AppStateView, InvokeType, TrafficInfo } from '../shared/types';
import { getBridge } from './bridge';
import { AddSheet } from './components/AddSheet';
import { TabBar, type Tab } from './components/TabBar';
import type { ActFn, ActOptions } from './lib/act';
import { WaveMark } from './lib/icons';
import { HomeScreen } from './screens/HomeScreen';
import { ServersScreen } from './screens/ServersScreen';
import { SettingsScreen } from './screens/SettingsScreen';

const ZERO_TRAFFIC: TrafficInfo = { up: 0, down: 0, upTotal: 0, downTotal: 0 };

interface Toast {
  id: number;
  text: string;
}

export default function App(): React.JSX.Element {
  const bridge = useMemo(getBridge, []);
  const [state, setState] = useState<AppStateView | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [traffic, setTraffic] = useState<TrafficInfo>(ZERO_TRAFFIC);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const offState = bridge.onState((s) => {
      if (alive) setState(s);
    });
    const offTraffic = bridge.onTraffic((t) => {
      if (alive) setTraffic(t);
    });
    bridge
      .getState()
      .then((s) => {
        if (alive) setState(s);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      offState();
      offTraffic();
    };
  }, [bridge]);

  // Theme: follow the system when "system", otherwise force light/dark.
  const themeMode = state?.settings.theme ?? 'system';
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = (): void => {
      const resolved = themeMode === 'system' ? (mq.matches ? 'dark' : 'light') : themeMode;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  // Leaving the connected state clears the per-second speed readout.
  useEffect(() => {
    if (state && state.status !== 'connected') setTraffic(ZERO_TRAFFIC);
  }, [state]);

  const showToast = useCallback((text: string): void => {
    const id = Date.now() + Math.random();
    setToast({ id, text });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast((cur) => (cur && cur.id === id ? null : cur));
    }, 4500);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const act: ActFn = useCallback(
    async (type: InvokeType, payload?: unknown, opts?: ActOptions): Promise<ActionResult> => {
      let res: ActionResult;
      try {
        res = await bridge.invoke(type, payload);
      } catch {
        res = { ok: false, error: 'Приложение не отвечает. Попробуйте ещё раз.' };
      }
      if (!res.ok && opts?.toastError) showToast(res.error);
      if (res.ok && res.message && opts?.toastSuccess) showToast(res.message);
      return res;
    },
    [bridge, showToast],
  );

  if (!state) {
    return (
      <div className="app boot" aria-busy="true" aria-label="Загрузка Wave">
        <div className="boot-mark" aria-hidden="true">
          <WaveMark />
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <WaveMark className="brand-mark" />
          <span>wave</span>
        </div>
      </header>

      <main className="screen" key={tab}>
        {tab === 'home' && (
          <HomeScreen
            state={state}
            traffic={traffic}
            act={act}
            onAdd={() => setAddOpen(true)}
            onOpenServers={() => setTab('servers')}
          />
        )}
        {tab === 'servers' && (
          <ServersScreen state={state} act={act} onAdd={() => setAddOpen(true)} onPicked={() => setTab('home')} />
        )}
        {tab === 'settings' && <SettingsScreen state={state} act={act} />}
      </main>

      <TabBar tab={tab} onChange={setTab} />

      {addOpen && (
        <AddSheet
          bridge={bridge}
          onClose={() => setAddOpen(false)}
          onSuccess={(message) => {
            setAddOpen(false);
            showToast(message);
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast.text}
        </div>
      )}
    </div>
  );
}
