// Subscription download in the main process.
// Node's fetch (undici) connects directly and ignores the macOS system proxy, so refreshing
// subscriptions keeps working even while the tunnel is down or being reconfigured.

export class SubscriptionFetchError extends Error {}

export interface FetchedSubscription {
  body: string;
  title: string | null;
  finalUrl: string;
}

const MAX_BYTES = 8 * 1024 * 1024;

function describeFetchError(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } };
    const code = err.code || err.cause?.code || '';
    if (err.name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
      return 'Сервер подписки не ответил вовремя';
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Не удалось найти сервер подписки (DNS)';
    if (code === 'ECONNREFUSED') return 'Сервер подписки отклонил подключение';
    if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'Соединение с сервером подписки сброшено';
    if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'Нет сети для связи с сервером подписки';
    if (
      code === 'CERT_HAS_EXPIRED' ||
      code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
      code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
      /certificate/i.test(`${err.cause?.message ?? ''} ${err.message ?? ''}`)
    ) {
      return 'Ошибка TLS-сертификата сервера подписки';
    }
    if (code) return `Нет соединения с сервером подписки (${code})`;
  }
  return 'Не удалось получить подписку';
}

export async function fetchSubscription(
  url: string,
  userAgent: string,
  timeoutMs = 20000,
): Promise<FetchedSubscription> {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new SubscriptionFetchError('Некорректная ссылка на подписку');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SubscriptionFetchError('Ссылка на подписку должна начинаться с http:// или https://');
  }

  let res: Response;
  try {
    res = await fetch(parsed, {
      redirect: 'follow',
      headers: { 'User-Agent': userAgent || 'v2rayNG/1.9.12', Accept: '*/*' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new SubscriptionFetchError(describeFetchError(e));
  }
  if (!res.ok) {
    try {
      await res.arrayBuffer();
    } catch {
      /* ignore */
    }
    throw new SubscriptionFetchError(`Сервер подписки ответил ошибкой ${res.status}`);
  }

  let buf: ArrayBuffer;
  try {
    buf = await res.arrayBuffer();
  } catch (e) {
    throw new SubscriptionFetchError(describeFetchError(e));
  }
  if (buf.byteLength > MAX_BYTES) {
    throw new SubscriptionFetchError('Ответ подписки слишком большой (больше 8 МБ)');
  }

  const body = Buffer.from(buf).toString('utf8').replace(/^\uFEFF/, '');
  let title: string | null = res.headers.get('profile-title');
  if (title) {
    if (title.startsWith('base64:')) {
      try {
        title = Buffer.from(title.slice(7), 'base64').toString('utf8');
      } catch {
        title = null;
      }
    }
    title = (title ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || null;
  }
  return { body, title, finalUrl: res.url || parsed.toString() };
}
