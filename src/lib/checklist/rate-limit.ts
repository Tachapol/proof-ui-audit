export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(30_000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? Math.min(30_000, diff) : 0;
  }
  return null;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Wraps `fetch` with bounded exponential backoff + jitter on 429/5xx rate-limit responses.
 */
export async function fetchWithRateLimitRetry(
  url: string,
  init: RequestInit,
  options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    onRetry?: (attempt: number, status: number, delayMs: number) => void;
  }
): Promise<Response> {
  const maxRetries = options?.maxRetries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 1500;

  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, init);
    if (!RETRYABLE_STATUSES.has(res.status) || attempt === maxRetries) {
      return res;
    }
    lastResponse = res;
    const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
    const jitter = Math.floor(Math.random() * 400);
    const delayMs = retryAfterMs ?? baseDelayMs * 2 ** attempt + jitter;
    options?.onRetry?.(attempt + 1, res.status, delayMs);
    await sleep(delayMs, init.signal ?? undefined);
  }
  return lastResponse!;
}
