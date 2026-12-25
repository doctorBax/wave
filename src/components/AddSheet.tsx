import { useEffect, useRef, useState } from 'react';
import type { WaveBridge } from '../bridge';

interface AddSheetProps {
  bridge: WaveBridge;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function AddSheet({ bridge, onClose, onSuccess }: AddSheetProps): React.JSX.Element {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const submit = async (): Promise<void> => {
    const input = value.trim();
    if (!input) {
      setError('Вставьте ссылку на подписку или конфигурацию');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await bridge.invoke('sub.add', { input });
    setBusy(false);
    if (res.ok) onSuccess(res.message ?? 'Серверы добавлены');
    else setError(res.error);
  };

  return (
    <div
      className="sheet-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="add-sheet-title">
        <div className="sheet-grip" aria-hidden="true" />
        <h2 id="add-sheet-title">Добавить серверы</h2>
        <p className="hint">
          Вставьте ссылку на подписку VLESS/Xray, Xray-конфиг или отдельную ссылку vless://, vmess://,
          trojan://, ss://, hysteria2://, tuic://. Несколько ссылок можно вставить по одной в строке.
        </p>
        <textarea
          ref={areaRef}
          className="field"
          rows={3}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={value}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'add-sheet-error' : undefined}
          placeholder={'https://example.com/sub/…\nили\nvless://uuid@host:443?…#Имя'}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
          }}
        />
        {error && (
          <div id="add-sheet-error" className="sheet-error" role="alert">
            {error}
          </div>
        )}
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button type="button" className="btn primary" onClick={() => void submit()} disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Добавляю…
              </>
            ) : (
              'Добавить'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
