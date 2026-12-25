import type { AppStateView, Settings, ThemeMode } from '../../shared/types';
import { REPO_URL, UA_PRESETS } from '../../shared/types';
import type { ActFn } from '../lib/act';
import { ChevronRightIcon, ExternalIcon } from '../lib/icons';

const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'Авто' },
  { id: 'light', label: 'Светлая' },
  { id: 'dark', label: 'Тёмная' },
];

export function SettingsScreen({ state, act }: { state: AppStateView; act: ActFn }): React.JSX.Element {
  const s = state.settings;
  const update = (patch: Partial<Settings>): void => {
    void act('settings.update', patch, { toastError: true });
  };
  const uaKnown = UA_PRESETS.some((p) => p.value === s.userAgent);

  return (
    <div className="settings">
      <div className="screen-head">
        <h1>Настройки</h1>
      </div>

      <section className="set-group">
        <h2 className="set-title">Оформление</h2>
        <div className="set-list">
          <div className="set-row">
            <span className="set-label">Тема</span>
            <div className="segmented" role="radiogroup" aria-label="Тема оформления">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={s.theme === t.id}
                  onClick={() => update({ theme: t.id })}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="set-group">
        <h2 className="set-title">Подписки</h2>
        <div className="set-list">
          <div className="set-row">
            <span className="set-label">User-Agent</span>
            <span className="select-wrap">
              <select
                className="select"
                aria-label="User-Agent для загрузки подписок"
                value={s.userAgent}
                onChange={(e) => update({ userAgent: e.target.value })}
              >
                {!uaKnown && <option value={s.userAgent}>Свой</option>}
                {UA_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
              <ChevronRightIcon className="select-chev" />
            </span>
          </div>
          <div className="set-row">
            <span>
              <span className="set-label">Автообновление</span>
              <span className="set-caption">Обновлять подписки старше 12 часов</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={s.autoUpdateSubs}
              aria-label="Автообновление подписок"
              className="switch"
              onClick={() => update({ autoUpdateSubs: !s.autoUpdateSubs })}
            />
          </div>
        </div>
      </section>

      <section className="set-group">
        <h2 className="set-title">Приложение</h2>
        <div className="set-list">
          <div className="set-row">
            <span>
              <span className="set-label">Запускать при входе</span>
              <span className="set-caption">Открывать Wave после входа в систему</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={s.launchAtLogin}
              aria-label="Запускать при входе"
              className="switch"
              onClick={() => update({ launchAtLogin: !s.launchAtLogin })}
            />
          </div>
          <div className="set-row">
            <span className="set-label">Версия</span>
            <span className="set-value">Wave {state.appVersion}</span>
          </div>
          <div className="set-row">
            <span className="set-label">Ядро</span>
            <span className="set-value">sing-box {state.coreVersion}</span>
          </div>
          <button
            type="button"
            className="set-row set-row-btn"
            onClick={() => void act('app.openExternal', { url: REPO_URL }, { toastError: true })}
          >
            <span className="set-label">Исходный код</span>
            <span className="set-value set-link">
              GitHub <ExternalIcon />
            </span>
          </button>
        </div>
      </section>

      <p className="footnote">
        {state.platform === 'darwin'
          ? 'Wave направляет трафик приложений через системный прокси macOS. При подключении и отключении система может запросить пароль администратора.'
          : state.platform === 'win32'
            ? 'Wave направляет трафик через системный прокси Windows. Новые приложения подхватят настройки после подключения.'
            : 'Системный прокси поддерживается только на macOS и Windows. Это превью интерфейса.'}
      </p>
    </div>
  );
}
