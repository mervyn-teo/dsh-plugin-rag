// dsh-plugin-rag: a self-contained semantic memory over all your DSH chat
// sessions.
//
// It plugs into the harness the non-destructive way: it *listens* to the
// session store's already-published events (never patches the agent loop).
//
//   session/created  -> replay the new (or resumed) session's log from the
//                       stored cursor forward.
//   session/event    -> increment/decrement: index new message-producing
//                       surface events, and un-index entries shadowed by a
//                       surface `replace` (compaction / pruning).
//   session/flush    -> awaited durability checkpoint; drains the pending
//                       embed batch so the index keeps pace with the log.
//
// Embeddings come from any OpenAI-compatible `/embeddings` endpoint (see
// EMBEDDING_PRESETS below), and the vectors live in one local JSON file.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { chunkText, eventText } from "./text.js";
import { embedInBatches, search } from "./embedding.js";
import { entryKey, RAGStore } from "./store.js";

const name = "dsh-plugin-rag";
const inject = ["sessions", "tools", "webServer"];

/**
 * Built-in embedding presets ("existing models") plus a `custom` entry for a
 * user-supplied endpoint/model/key. Each preset pins the endpoint and the
 * environment variable its key is read from.
 */
export const EMBEDDING_PRESETS = {
  "soclaas-bge-m3": {
    label: "BGE-M3 (SoCLaaS)",
    model: "bge-m3",
    endpoint: "https://soclaas-api.comp.nus.edu.sg/v1",
    apiKeyEnv: "SOCLAAS_API_KEY",
  },
  "openai-3-small": {
    label: "OpenAI · text-embedding-3-small",
    model: "text-embedding-3-small",
    endpoint: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
  },
  "openai-3-large": {
    label: "OpenAI · text-embedding-3-large",
    model: "text-embedding-3-large",
    endpoint: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
  },
  "ollama-nomic": {
    label: "Ollama · nomic-embed-text",
    model: "nomic-embed-text",
    endpoint: "http://localhost:11434/v1",
    apiKeyEnv: "",
  },
  custom: {
    label: "Custom…",
    model: "",
    endpoint: "",
    apiKeyEnv: "",
  },
};

const PROVIDER_KEYS = Object.keys(EMBEDDING_PRESETS);

/** Credential reference used when apiKeyEnv is empty. */
const DEFAULT_API_KEY_ENV = "RAG_API_KEY";

function defaultDataDir() {
  return join(homedir(), ".dsh", "rag");
}

/** Harness home directory (same convention as DSH: $DSH_HOME then ~/.dsh). */
function dshHome() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}

/** The .env file the plugin reads/writes API keys from. */
function envFilePath() {
  return join(dshHome(), ".env");
}

/** Return the key of a .env line (trimmed, comment/blank aware), or null. */
function envLineKey(line) {
  const trimmed = String(line ?? "").trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const eq = trimmed.indexOf("=");
  if (eq <= 0) return null;
  return trimmed.slice(0, eq).trim();
}

/** Read one KEY=VALUE entry from the harness .env file ("" when absent). */
function readEnvKey(key) {
  const file = envFilePath();
  if (!existsSync(file)) return "";
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return "";
  }
  for (const line of text.split("\n")) {
    if (envLineKey(line) !== key) continue;
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    return value;
  }
  return "";
}

const Config = z.object({
  enabled: z.boolean().default(true)
    .description("Whether semantic indexing and the rag_search tool are active."),
  provider: z.union(PROVIDER_KEYS).default("soclaas-bge-m3")
    .description("Embedding provider preset. Choose an existing model or pick custom."),
  model: z.string().default("bge-m3")
    .description("Embedding model name sent to the endpoint (overrides the preset's model)."),
  endpoint: z.string().default(EMBEDDING_PRESETS["soclaas-bge-m3"].endpoint)
    .description("OpenAI-compatible embeddings endpoint base URL."),
  topK: z.number().min(1).max(50).default(5)
    .description("Default number of results returned by rag_search."),
  dataDir: z.string().default("")
    .description("Directory for the local index file. Empty means ~/.dsh/rag."),
  includeToolResults: z.boolean().default(true)
    .description("Index tool results in addition to user and assistant messages."),
  includeReasoning: z.boolean().default(false)
    .description("Index model reasoning blocks (off by default: noise + privacy)."),
  maxChunkChars: z.number().min(256).max(16000).default(4000)
    .description("Maximum characters per indexed chunk."),
});

/**
 * The credential reference for a provider. The key itself is never plugin
 * config: it lives in the harness credential store (`~/.dsh/.credentials.yaml`,
 * the process environment, or a .env fallback), which is the same place the
 * Models page writes provider keys, and is read through `ctx.credentials`.
 * @param {string} provider - the selected preset key.
 * @returns {string} the credential reference to resolve, never empty.
 */
function credentialRefFor(provider) {
  return EMBEDDING_PRESETS[provider]?.apiKeyEnv || DEFAULT_API_KEY_ENV;
}

const CONFIG_PATH = "/api/rag/config";
const REINDEX_PATH = "/api/rag/reindex";

/** Rough batch debounce for the `session/event` write-behind firehose. */
const FLUSH_DELAY_MS = 350;
/** Embedding request batch size. */
const EMBED_BATCH = 32;

function clampInt(value, min, max, fallback) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round3(n) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function roleFor(type) {
  if (type === "user/message") return "user";
  if (type === "assistant/message") return "assistant";
  if (type === "tool/result") return "tool";
  return "event";
}

function apply(ctx, config = {}) {
  const current = {
    enabled: config.enabled !== false,
    provider: PROVIDER_KEYS.includes(config.provider) ? config.provider : "soclaas-bge-m3",
    model: (config.model || "").trim() || EMBEDDING_PRESETS[config.provider]?.model || "bge-m3",
    endpoint: (config.endpoint || "").trim() || EMBEDDING_PRESETS[config.provider]?.endpoint || "",
    topK: clampInt(config.topK, 1, 50, 5),
    dataDir: (config.dataDir || "").trim() || defaultDataDir(),
    includeToolResults: config.includeToolResults !== false,
    includeReasoning: config.includeReasoning === true,
    maxChunkChars: clampInt(config.maxChunkChars, 256, 16000, 4000),
  };

  const dataDir = isAbsolute(current.dataDir) ? current.dataDir : join(homedir(), current.dataDir);
  const store = new RAGStore(join(dataDir, "index.json"));
  store.load();

  /** sessionId -> latest known title, warm from `session/title` events. */
  const titles = new Map();

  // Write-behind batch: `session/event` enqueues; a debounce (or an awaited
  // `session/flush`) drains it into one embed request.
  let queue = [];
  let flushTimer = null;
  let flushPromise = null;
  let rebuildPromise = null;
  let disposed = false;

  /**
   * Resolve the embedding API key. The key is not plugin configuration and is
   * never accepted over the wire: it is read from the harness credential store
   * under the reference the selected provider pins, whose resolve() layers the
   * inherited process env, ~/.dsh/.credentials.yaml, and the project/user .env
   * fallbacks. Only when no credential seam is mounted do we read our managed
   * .env file and then the ambient environment directly.
   */
  async function resolveApiKey() {
    const ref = credentialRefFor(current.provider);

    // `ctx.get` reads the service without requiring it in `inject`, so a
    // profile that mounts no credential seam simply falls through below.
    const credentials = ctx.get("credentials");
    if (credentials !== undefined) {
      const hit = await credentials.resolve(ref);
      if (hit && hit.value) return hit.value;
    }

    const fromEnvFile = readEnvKey(ref);
    if (fromEnvFile) return fromEnvFile;
    return process.env[ref] || "";
  }

  function textOpts() {
    return {
      includeReasoning: current.includeReasoning,
      includeToolResults: current.includeToolResults,
    };
  }

  function titleFor(sessionId) {
    return titles.get(sessionId) || "";
  }

  // ---- indexing -----------------------------------------------------------

  /**
   * Index a set of events for one session. Applies `surfaceOp: replace`
   * shadowing (decrement) and embeds all new chunks in batched requests.
   * Advances the per-session cursor and persists on success.
   */
  async function indexEvents(sessionId, events) {
    const texts = [];
    const metas = [];
    const shadowedBySeq = new Set();

    for (const ev of events) {
      if (!ev || typeof ev !== "object") continue;
      if (ev.type === "session/title" && ev.data && typeof ev.data.title === "string") {
        titles.set(sessionId, ev.data.title);
      }
      if (ev.surfaceOp === "replace" && Array.isArray(ev.sourceEventSeqs)) {
        for (const s of ev.sourceEventSeqs) shadowedBySeq.add(s);
      }
      const text = eventText(ev, textOpts());
      if (text) {
        for (const chunk of chunkText(text, current.maxChunkChars)) {
          texts.push(chunk);
          metas.push({ seq: ev.seq, type: ev.type });
        }
      }
    }

    // Decrement first: drop shadowed chunks, then add the replacements.
    if (shadowedBySeq.size > 0) store.removeBySeq(sessionId, [...shadowedBySeq]);

    if (texts.length > 0) {
      const cfg = { endpoint: current.endpoint, model: current.model, apiKey: await resolveApiKey() };
      const vectors = await embedInBatches(texts, cfg, undefined, EMBED_BATCH);
      const dim = vectors[0] ? vectors[0].length : 0;
      if (dim > 0 && store.dim !== dim) {
        store.dim = dim;
        store.model = current.model;
      }
      const title = titleFor(sessionId);
      vectors.forEach((vector, i) => {
        const meta = metas[i];
        store.upsert({
          key: entryKey(sessionId, meta.seq, i),
          sessionId,
          seq: meta.seq,
          chunk: i,
          role: roleFor(meta.type),
          type: meta.type,
          text: texts[i],
          vector,
          title,
        });
      });
    }

    const lastSeq = events.reduce((m, ev) => (ev && typeof ev.seq === "number" ? Math.max(m, ev.seq) : m), store.getCursor(sessionId));
    if (lastSeq >= store.getCursor(sessionId)) store.setCursor(sessionId, lastSeq);
    store.save();
  }

  async function flushNow() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (queue.length === 0) return;
    const batch = queue;
    queue = [];
    const bySession = new Map();
    for (const item of batch) {
      const list = bySession.get(item.sessionId) || [];
      list.push(item.event);
      bySession.set(item.sessionId, list);
    }
    for (const [sessionId, events] of bySession) {
      await indexEvents(sessionId, events);
    }
  }

  function enqueue(sessionId, event) {
    if (disposed || !current.enabled) return;
    queue.push({ sessionId, event });
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushPromise = flushNow().catch((err) => {
        ctx.logger?.warn?.(`dsh-plugin-rag: index flush failed: ${err && err.message ? err.message : err}`);
      });
    }, FLUSH_DELAY_MS);
  }

  /** Replay a session's log from the stored cursor forward. */
  async function seedSession(session) {
    if (!session || !Array.isArray(session.events)) return;
    const cursor = store.getCursor(session.id);
    const fresh = session.events.filter((ev) => ev && typeof ev.seq === "number" && ev.seq > cursor);
    if (fresh.length === 0) return;
    await indexEvents(session.id, fresh);
  }

  /** Full re-embed from scratch (used when endpoint/model changes). */
  function rebuild() {
    if (rebuildPromise) return rebuildPromise;
    rebuildPromise = (async () => {
      try {
        store.clear();
        for (const session of ctx.sessions.list()) {
          await seedSession(session);
        }
        store.model = current.model;
        store.save();
      } finally {
        rebuildPromise = null;
      }
    })();
    return rebuildPromise;
  }

  // ---- rag_search tool ----------------------------------------------------

  function renderResults(value) {
    if (!value) return "RAG search returned no result.";
    if (value.error) return `RAG search is unavailable right now: ${value.error}`;
    if (value.count === 0) {
      return "No indexed messages matched. The RAG index is empty or nothing was similar enough. It builds automatically as you chat (or run Reindex in Settings → Plugins → RAG).";
    }
    const lines = [`Found ${value.count} relevant message(s):`];
    for (const r of value.results) {
      lines.push(`\n[${r.role}] ${r.title || r.sessionId} (score ${r.score})`);
      lines.push(r.text);
    }
    return lines.join("\n");
  }

  const ragSearchTool = defineTool({
    name: "rag_search",
    description:
      "Semantically search your indexed DeepSeek Harness chat history across all sessions. Embeds the query against the configured embedding endpoint and returns the most relevant past messages (role, session title, and snippet). Use it to recall prior work, decisions, code, or context from earlier conversations.",
    parameters: {
      query: {
        type: "string",
        required: true,
        description: "Natural-language search query describing what to recall.",
      },
      k: {
        type: "number",
        description: "Number of results to return (defaults to the configured topK, max 50).",
      },
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          results: {
            type: "array",
            required: true,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                sessionId: { type: "string", required: true },
                title: { type: "string" },
                role: { type: "string", required: true },
                seq: { type: "number" },
                score: { type: "number", required: true },
                text: { type: "string", required: true },
              },
            },
          },
          count: { type: "number", required: true },
          error: { type: "string" },
        },
      },
      render: (_args, value) => [{ type: "text", text: renderResults(value) }],
    },
    async execute(args, exec) {
      const query = String(args.query == null ? "" : args.query).trim();
      if (!query) throw new Error("query must be a non-empty string");
      const k = clampInt(args.k, 1, 50, current.topK);

      try {
        if (store.size() === 0) return { results: [], count: 0 };

        const cfg = { endpoint: current.endpoint, model: current.model, apiKey: await resolveApiKey() };
        const [vector] = await embedInBatches([query], cfg, exec.signal, 1);

        const hits = search(vector, store.all(), k);
        const results = hits.map(({ e, s }) => ({
          sessionId: e.sessionId,
          title: e.title || titleFor(e.sessionId) || "untitled",
          role: e.role || roleFor(e.type),
          seq: e.seq,
          score: round3(s),
          text: e.text,
        }));
        return { results, count: results.length };
      } catch (err) {
        // RAG failures must never fail the turn: degrade to an empty result.
        ctx.logger?.warn?.(`dsh-plugin-rag: rag_search failed: ${err && err.message ? err.message : err}`);
        return { results: [], count: 0, error: err && err.message ? err.message : String(err) };
      }
    },
    presentCall(args) {
      return {
        card: "generic",
        title: `RAG search: ${String(args.query || "")}`,
        kind: "read",
        rawInput: String(args.query || ""),
      };
    },
  });

  // ---- web routes (settings card + reindex) --------------------------------

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        } catch {
          resolve({});
        }
      });
      req.on("error", () => resolve({}));
    });
  }

  function stats() {
    return {
      entries: store.size(),
      sessions: store.sessionCount(),
      model: store.model || current.model,
      dim: store.dim,
      dataDir,
    };
  }

  async function clientConfig() {
    return {
      enabled: current.enabled,
      provider: current.provider,
      model: current.model,
      endpoint: current.endpoint,
      // Read-only status so the card can say "key configured" without ever
      // exposing the value or offering somewhere to type one.
      apiKeySet: (await resolveApiKey()) !== "",
      credentialRef: credentialRefFor(current.provider),
      topK: current.topK,
      dataDir: current.dataDir,
      includeToolResults: current.includeToolResults,
      includeReasoning: current.includeReasoning,
      maxChunkChars: current.maxChunkChars,
      stats: stats(),
    };
  }

  function sendJson(res, payload) {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(JSON.stringify(payload));
  }

  const disposeConfig = ctx.webServer.register({
    kind: "exact",
    path: CONFIG_PATH,
    handler: async (req, res) => {
      if (req.method === "POST") {
        const body = await readBody(req);
        const prev = { model: current.model, endpoint: current.endpoint };

        if (typeof body.enabled === "boolean") current.enabled = body.enabled;

        if (typeof body.provider === "string" && PROVIDER_KEYS.includes(body.provider)) {
          current.provider = body.provider;
          const preset = EMBEDDING_PRESETS[body.provider];
          if (preset && body.provider !== "custom") {
            current.model = preset.model;
            current.endpoint = preset.endpoint;
          }
        }
        if (typeof body.model === "string" && body.model.trim()) current.model = body.model.trim();
        if (typeof body.endpoint === "string" && body.endpoint.trim()) current.endpoint = body.endpoint.trim();
        // `apiKey` / `apiKeyEnv` are deliberately not accepted here. The key
        // belongs to the harness credential store, so there is nothing to
        // write: a request carrying either field is ignored rather than
        // silently persisting a secret this plugin does not own.
        if (typeof body.topK === "number") current.topK = clampInt(body.topK, 1, 50, current.topK);
        if (typeof body.dataDir === "string") current.dataDir = body.dataDir.trim() || defaultDataDir();
        if (typeof body.includeToolResults === "boolean") current.includeToolResults = body.includeToolResults;
        if (typeof body.includeReasoning === "boolean") current.includeReasoning = body.includeReasoning;
        if (typeof body.maxChunkChars === "number") current.maxChunkChars = clampInt(body.maxChunkChars, 256, 16000, current.maxChunkChars);

        // Embeddings are not comparable across model/endpoint: a change forces
        // a fresh full rebuild of the local index.
        if (current.model !== prev.model || current.endpoint !== prev.endpoint) {
          rebuild().catch((err) => {
            ctx.logger?.warn?.(`dsh-plugin-rag: rebuild failed: ${err && err.message ? err.message : err}`);
          });
        }
      }
      sendJson(res, await clientConfig());
    },
  });

  const disposeReindex = ctx.webServer.register({
    kind: "exact",
    path: REINDEX_PATH,
    handler: async (req, res) => {
      if (req.method === "POST") {
        rebuild()
          .then(() => sendJson(res, { ok: true, stats: stats() }))
          .catch((err) => sendJson(res, { ok: false, error: err && err.message ? err.message : String(err) }));
      } else {
        sendJson(res, { ok: false, error: "POST required" });
      }
    },
  });

  // Since rc.7 the settings page dispatches plugin cards by served settings
  // namespace: the `settings.plugin.item` card registered in lib/client.js
  // renders only when its slot key matches a namespace the host answers for
  // (the tab intersects registered cards with the served-namespace mirror, so
  // a card whose namespace the host does not serve silently never renders).
  // This registration exists to make the "rag" key resolve. The values stay
  // behind CONFIG_PATH above — that route is what `current` actually reads —
  // so the namespace is an empty pass-through rather than `Config`, which
  // would make the settings store a second, unread source of truth. Injected
  // as a closure so hosts without a settings service still load the plugin.
  ctx.inject(["settings"], (scope) => {
    try {
      scope.settings.register("rag", z.object({}), { base: {} });
    } catch (error) {
      console.error(`[dsh-plugin-rag] settings namespace skipped: ${error}`);
    }
  });

  // ---- lifecycle ------------------------------------------------------------

  ctx.tools.register(ragSearchTool);

  ctx.on("session/created", (session) => {
    seedSession(session).catch((err) => {
      ctx.logger?.warn?.(`dsh-plugin-rag: seed failed: ${err && err.message ? err.message : err}`);
    });
  });

  ctx.on("session/event", (session, event) => {
    enqueue(session.id, event);
  });

  ctx.on("session/flush", async () => {
    try {
      if (flushPromise) await flushPromise;
      await flushNow();
    } catch (err) {
      // A failed embed flush must not break the session lifecycle.
      ctx.logger?.warn?.(`dsh-plugin-rag: flush failed: ${err && err.message ? err.message : err}`);
    }
  });

  // Seed any sessions that already exist when this plugin loads (config reload,
  // plugin hot-add, …). Fresh sessions arrive via `session/created`.
  for (const session of ctx.sessions.list()) {
    seedSession(session).catch((err) => {
      ctx.logger?.warn?.(`dsh-plugin-rag: boot seed failed: ${err && err.message ? err.message : err}`);
    });
  }

  ctx.effect(() => () => {
    disposed = true;
    disposeConfig();
    disposeReindex();
    if (flushTimer) clearTimeout(flushTimer);
    // Best-effort final drain; cannot await in a disposer.
    if (queue.length > 0) {
      flushNow().catch(() => {});
    }
  });
}

export { apply, Config, inject, name };
