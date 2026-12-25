import { useEffect, useState } from 'react';
import type { AppStateView, SubscriptionView } from '../../shared/types';
import type { ActFn } from '../lib/act';
import { formatAgo, formatPing, monogram, pingQuality, PROTO_LABEL } from '../lib/format';
import { CheckIcon, PlusIcon, RefreshIcon, TrashIcon, WaveMark } from '../lib/icons';

interface ServersScreenProps {
  state: AppStateView;
  act: ActFn;
  onAdd: () => void;
  onPicked: () => void;
}

export function ServersScreen({ state, act, onAdd, onPicked }: ServersScreenProps): React.JSX.Element {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  useEffect(() => {
    void act('ping.all');
  }, [act]);

  const subs = state.subscriptions.filter((s) => s.nodes.length > 0);

  const pick = async (id: string): Promise<void> => {
    const res = await act('node.select', { id }, { toastError: true });
    if (res.ok) onPicked();
  };

  const refresh = (s: SubscriptionView): void => {
    if (s.refreshing) return;
    void act('sub.refresh', { id: s.id }, { toastError: true, toastSuccess: true });
  };

  const remove = async (id: string): Promise<void> => {
    setPendingDelete(null);
    await act('sub.remove', { id }, { toastError: true, toastSuccess: true });
  };

  return (
    <div className="servers">
      <div className="screen-head">
        <h1>Серверы</h1>
        <button type="button" className="icon-btn primary" onClick={onAdd} aria-label="Добавить подписку или сервер">
          <PlusIcon />
        </button>
      </div>

      {subs.length === 0 ? (
        <div className="empty">
          <div className="empty-mark" aria-hidden="true">
            <WaveMark />
          </div>
          <h2>Здесь появятся серверы</h2>
          <p>
            Добавьте подписку VLESS/Xray по ссылке — Wave разберёт серверы сам. Или вставьте отдельную
            конфигурацию vless://.
          </p>
          <button type="button" className="btn primary empty-btn" onClick={onAdd}>
            Добавить подписку
          </button>
        </div>
      ) : (
        subs.map((s) => (
          <section className="group" key={s.id} aria-label={s.name}>
            <div className="group-head">
              <div className="group-titles">
                <span className="group-name">{s.name}</span>
                <span className="group-meta">
                  {s.nodes.length} · {formatAgo(s.updatedAt)}
                </span>
              </div>
              {s.url && (
                <button
                  type="button"
                  className="group-action"
                  onClick={() => refresh(s)}
                  disabled={s.refreshing}
                  aria-label={`Обновить подписку ${s.name}`}
                >
                  <RefreshIcon className={s.refreshing ? 'spin' : undefined} />
                </button>
              )}
              <button
                type="button"
                className="group-action"
                onClick={() => setPendingDelete(s.id)}
                aria-label={`Удалить ${s.name}`}
                aria-expanded={pendingDelete === s.id}
              >
                <TrashIcon />
              </button>
            </div>

            {s.error && (
              <div className="group-error" role="status">
                Не удалось обновить: {s.error}
              </div>
            )}

            {pendingDelete === s.id && (
              <div className="confirm-row" role="group" aria-label="Подтверждение удаления">
                <span className="confirm-text">Удалить «{s.name}» и его серверы?</span>
                <span className="confirm-actions">
                  <button type="button" className="confirm-no" onClick={() => setPendingDelete(null)}>
                    Отмена
                  </button>
                  <button type="button" className="confirm-yes" onClick={() => void remove(s.id)}>
                    Удалить
                  </button>
                </span>
              </div>
            )}

            <div className="list">
              {s.nodes.map((n) => {
                const selected = n.id === state.selectedNodeId;
                return (
                  <button
                    key={n.id}
                    type="button"
                    className="node-row"
                    data-selected={selected}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => void pick(n.id)}
                  >
                    <span className="avatar sm" aria-hidden="true">
                      {monogram(n.name)}
                    </span>
                    <span className="node-text">
                      <span className="node-name">{n.name}</span>
                      <span className="node-sub">{PROTO_LABEL[n.protocol] ?? n.protocol}</span>
                    </span>
                    <span className={`ping ping-${pingQuality(n.ping)}`}>{formatPing(n.ping)}</span>
                    <span className="node-check" data-on={selected} aria-hidden="true">
                      <CheckIcon />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
