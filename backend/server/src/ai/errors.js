/** A failed AI call. `code` is safe to log; it never contains the user's query. */
export class AiError extends Error {
  /**
   * @param {'not_configured'|'rate_limited'|'timeout'|'http_error'|'bad_response'} code
   * @param {string} provider
   * @param {string} [detail] Status or reason, for logs.
   */
  constructor(code, provider, detail = '') {
    super(`${provider}: ${code}${detail ? ` (${detail})` : ''}`);
    this.code = code;
    this.provider = provider;
  }
}

/**
 * POSTs JSON with a timeout and maps failures to AiError.
 * @returns {Promise<object>} Parsed JSON body of a 2xx response.
 */
export async function postJson({ provider, url, headers, body, timeoutMs, fetchImpl = fetch }) {
  // One timer for the whole call (headers and body), always cleared when the call ends,
  // so nothing is left running after the reply has been handled.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('AI call timed out', 'TimeoutError')),
    timeoutMs,
  );
  try {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      throw toAiError(err, provider, timeoutMs, 'http_error');
    }
    if (!res.ok) {
      // Discard the unread error body so the connection is released cleanly.
      await res.body?.cancel().catch(() => {});
      throw new AiError(res.status === 429 ? 'rate_limited' : 'http_error', provider, String(res.status));
    }
    try {
      return await res.json();
    } catch (err) {
      throw toAiError(err, provider, timeoutMs, 'bad_response');
    }
  } finally {
    clearTimeout(timer);
  }
}

function toAiError(err, provider, timeoutMs, otherwise) {
  const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
  if (timedOut) return new AiError('timeout', provider, `${timeoutMs}ms`);
  return new AiError(otherwise, provider, otherwise === 'bad_response' ? 'invalid JSON body' : err?.name);
}

/** Parses the model's text as JSON, or throws AiError. */
export function parseModelJson(provider, text) {
  if (typeof text !== 'string' || !text.trim()) throw new AiError('bad_response', provider, 'empty output');
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError('bad_response', provider, 'output is not JSON');
  }
}
