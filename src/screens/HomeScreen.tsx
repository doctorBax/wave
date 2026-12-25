import { useEffect, useState } from 'react';
import type { AppStateView, TrafficInfo } from '../../shared/types';
import type { ActFn } from '../lib/act';
import { ChevronRightIcon, PlusIcon, PowerIcon } from '../lib/icons';
import { formatDuration, formatPing, formatSpeed, monogram, pingQuality, PROTO_LABEL } from '../lib/format';

interface HomeScreenProps {
  state: AppStateView;
  traffic: TrafficInfo;
  act: ActFn;
  onAdd: () => void;
  onOpenServers: () => void;
}

export function HomeScreen({ state, traffic, act, onAdd, onOpenServers }: HomeScreenProps): React.JSX.Element {
  const nodes = state.subscriptions.flatMap((s) => s.nodes);
  const selected = nodes.find((n) => n.id === state.selectedNodeId) ?? nodes[0] ?? null;
  const status = state.status;
  const connected = status === 'connected';
  const busy = status === 'connecting' || status === 'disconnecting';
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!connected || !state.connectedSince) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [connected, state.connectedSince]);

  const statusText =
    status === 'connected'
      ? 'Защищено'
      : status === 'connecting'
        ? 'Подключение…'
        : status === 'disconnecting'
          ? 'Отключение…'
          : 'Отключено';

  const toggle = async (): Promise<void> => {
    if (busy) return;
    if (!nodes.length) {
      onAdd();
      return;
    }
    if (connected) await act('disconnect');
    else await act('connect');
  };

  const ariaLabel = !nodes.length
    ? 'Добавить подписку'
    : connected
      ? 'Отключить защиту'
      : busy
        ? statusText
        : 'Подключиться';

  return (
    <div className="home">
      <section className="home-center" aria-label="Подключение">
        <div className="connect-wrap" data-status={status}>
          <span className="connect-halo" aria-hidden="true" />
          {busy && <span className="connect-spinner" aria-hidden="true" />}
          <button
            type="button"
            className="connect-btn"
            data-status={status}
            onClick={() => void toggle()}
            disabled={busy}
            aria-label={ariaLabel}
            aria-pressed={connected}
            aria-busy={busy}
          >
            {nodes.length ? <PowerIcon className="connect-icon" /> : <PlusIcon className="connect-icon" />}
          </button>
        </div>

        <div className="status-line">
          <span className="status-text" data-status={status} aria-live="polite">
            {statusText}
          </span>
          {connected && state.connectedSince !== null && (
            <>
              <span className="status-sep" aria-hidden="true">
                ·
              </span>
              <span className="timer">{formatDuration(now - state.connectedSince)}</span>
            </>
          )}
        </div>

        <div className="speeds" aria-hidden={!connected}>
          {connected && (
            <>
              <span>↓ {formatSpeed(traffic.down)}</span>
              <span>↑ {formatSpeed(traffic.up)}</span>
            </>
          )}
        </div>

        {state.busy === 'restore' && (
          <div className="banner" role="status">
            Восстанавливаю настройки сети…
          </div>
        )}
        {state.error && (
          <div className="banner banner-error" role="alert">
            {state.error}
          </div>
        )}
        {!state.error && state.notice && (
          <div className="banner" role="status">
            {state.notice}
          </div>
        )}
      </section>

      {selected ? (
        <button
          type="button"
          className="server-card"
          onClick={onOpenServers}
          aria-label={`Выбран сервер: ${selected.name}. Открыть список серверов`}
        >
          <span className="avatar" aria-hidden="true">
            {monogram(selected.name)}
          </span>
          <span className="server-card-text">
            <span className="server-card-name">{selected.name}</span>
            <span className="server-card-sub">{PROTO_LABEL[selected.protocol] ?? selected.protocol}</span>
          </span>
          <span className={`ping ping-${pingQuality(selected.ping)}`}>{formatPing(selected.ping)}</span>
          <ChevronRightIcon className="chev" />
        </button>
      ) : (
        <button type="button" className="server-card is-empty" onClick={onAdd}>
          <span className="avatar" aria-hidden="true">
            <PlusIcon />
          </span>
          <span className="server-card-text">
            <span className="server-card-name">Добавить подписку</span>
            <span className="server-card-sub">VLESS / Xray или ссылка vless://</span>
          </span>
          <ChevronRightIcon className="chev" />
        </button>
      )}
    </div>
  );
}
