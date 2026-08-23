// dsh-plugin-rag: OpenAI-compatible embeddings client + cosine retrieval.
//
// Deliberately self-contained: it talks to any `/v1/embeddings` endpoint with
// the global `fetch`, so the plugin works against OpenAI, a self-hosted
// gateway, Ollama, or any OpenAI-compatible provider — no dependency on DSH's
// LLM seam and no native modules.

/**
 * Normalize an endpoint base URL: trim whitespace and trailing slashes.
 * @param {string} endpoint
 * @returns {string}
 */
export function normalizeEndpoint(endpoint) {
  return String(endpoint == null ? "" : endpoint).trim().replace(/\/+$/, "");
}

/** HTTP statuses worth retrying: transient server / rate-limit / timeout. */
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

/** Maximum embedding attempts (1 initial + retries). */
const MAX_ATTEMPTS = 3;

/** Base backoff in ms; grows linearly per attempt (300, 600, …). */
const RETRY_BASE_DELAY_MS = 300;

/** Human-readable fetch failure that includes Node's underlying cause code. */
function describeFetchError(err) {
  const cause = err && err.cause ? err.cause.code || err.cause.message : "";
  return `${err && err.message ? err.message : err}${cause ? ` (${cause})` : ""}`;
}

/** Build an AbortError from a signal, reusing its reason when set. */
function abortReason(signal) {
  if (signal && signal.reason) return signal.reason;
  return new DOMException("The operation was aborted", "AbortError");
}

/** Abortable sleep used for the retry backoff. */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortReason(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Embed one or more texts against an OpenAI-compatible `/embeddings` endpoint,
 * retrying transient connection failures and retryable HTTP statuses with a
 * short backoff before giving up.
 *
 * @param {{endpoint: string, model: string, apiKey?: string}} cfg
 * @param {string[]} texts
 * @param {AbortSignal} [signal]
 * @returns {Promise<number[][]>} one vector per input text, in input order.
 */
export async function embedTexts(cfg, texts, signal) {
  const inputs = Array.isArray(texts) ? texts.map((t) => String(t)) : [String(texts)];
  if (inputs.length === 0) return [];

  const url = `${normalizeEndpoint(cfg.endpoint)}/embeddings`;
  const headers = { "content-type": "application/json" };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;

  let lastError;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal && signal.aborted) throw abortReason(signal);

    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ model: cfg.model, input: inputs }),
        signal,
      });
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      lastError = new Error(`embedding request failed: ${describeFetchError(err)}`);
      if (attempt < MAX_ATTEMPTS - 1) {
        await delay(RETRY_BASE_DELAY_MS * (attempt + 1), signal);
        continue;
      }
      throw lastError;
    }

    const body = await res.text();

    if (!res.ok) {
      const message = `embedding endpoint ${res.status}: ${body.slice(0, 400)}`;
      if (attempt < MAX_ATTEMPTS - 1 && RETRYABLE_STATUS.has(res.status)) {
        lastError = new Error(message);
        await delay(RETRY_BASE_DELAY_MS * (attempt + 1), signal);
        continue;
      }
      throw new Error(message);
    }

    let json;
    try {
      json = JSON.parse(body);
    } catch {
      throw new Error(`embedding endpoint returned non-JSON (${res.status})`);
    }

    const data = Array.isArray(json.data) ? json.data : null;
    if (!data || data.length === 0) {
      throw new Error(`embedding endpoint returned no "data" array`);
    }

    // Preserve input order regardless of the order the endpoint echoes back.
    return [...data]
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((item) => {
        const v = item.embedding;
        if (!Array.isArray(v) || v.length === 0) throw new Error("embedding endpoint returned an empty vector");
        return v;
      });
  }

  throw lastError || new Error("embedding request failed");
}

/**
 * Cosine similarity between two equal-length vectors.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} similarity in [-1, 1].
 */
export function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Rank entries by cosine similarity against a query vector.
 *
 * @param {number[]} vector - query embedding.
 * @param {Array<{vector: number[]}>} entries
 * @param {number} k - number of results to return.
 * @returns {Array<{e: object, s: number}>} top-k results, best first.
 */
export function search(vector, entries, k) {
  const limit = Math.max(0, Math.floor(k || 0));
  const scored = [];
  for (const e of entries) {
    scored.push({ e, s: cosine(vector, e.vector) });
  }
  scored.sort((x, y) => y.s - x.s);
  return scored.slice(0, limit);
}

/**
 * Embed `texts` in fixed-size batches to bound request size and round-trips.
 * @param {string[]} texts
 * @param {{endpoint: string, model: string, apiKey?: string}} cfg
 * @param {AbortSignal} [signal]
 * @param {number} [batchSize]
 * @returns {Promise<number[][]>} all vectors, in input order.
 */
export async function embedInBatches(texts, cfg, signal, batchSize = 32) {
  const size = Math.max(1, Math.floor(batchSize || 32));
  const out = [];
  for (let i = 0; i < texts.length; i += size) {
    const slice = texts.slice(i, i + size);
    const vectors = await embedTexts(cfg, slice, signal);
    out.push(...vectors);
  }
  return out;
}
