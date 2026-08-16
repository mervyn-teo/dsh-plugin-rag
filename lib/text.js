// dsh-plugin-rag: event -> text extraction and chunking.
//
// The DSH session log is append-only and message-derived. Only three event
// types carry human-meaningful text that belongs in a memory index:
//   - user/message      (real human prompts only; skip synthetic injections)
//   - assistant/message (final text blocks only; reasoning/tool-calls skipped)
//   - tool/result       (tool output, optional and truncated by the chunker)
// Everything else (turn/step boundaries, stream chunks, request headers,
// reasoning-chunks, …) yields no text.

/**
 * Concatenate plain-text content from an array of message content blocks.
 *
 * @param {Array} blocks - message content blocks.
 * @param {{includeReasoning?: boolean, toolResult?: boolean}} opts
 * @returns {string}
 */
function blocksToText(blocks, opts = {}) {
  const { includeReasoning = false, toolResult = false } = opts;
  if (!Array.isArray(blocks)) return "";
  const out = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      out.push(block.text);
    } else if (block.type === "reasoning" && includeReasoning && typeof block.text === "string") {
      out.push(block.text);
    } else if (block.type === "tool-result" && toolResult && Array.isArray(block.content)) {
      for (const inner of block.content) {
        if (inner && inner.type === "text" && typeof inner.text === "string") out.push(inner.text);
      }
    }
  }
  return out.join("\n").trim();
}

/**
 * Return the indexable plain text for a session event, or `null` when the
 * event should not be indexed.
 *
 * @param {{type?: string, data?: any}} event - a raw DSH session event.
 * @param {{includeReasoning?: boolean, includeToolResults?: boolean}} opts
 * @returns {string | null}
 */
export function eventText(event, opts = {}) {
  if (!event || typeof event !== "object" || !event.type) return null;
  const { includeReasoning = false, includeToolResults = true } = opts;
  const data = event.data;
  switch (event.type) {
    case "user/message": {
      // Only genuine human prompts are memory-worthy. Synthetic injections
      // (system prompt, runtime-context snapshots, goal-round framing, …)
      // carry a non-"user" source.kind and are noise for retrieval.
      if (!data || !data.source || data.source.kind !== "user") return null;
      return blocksToText(data.content, { includeReasoning });
    }
    case "assistant/message": {
      return blocksToText(data && data.message ? data.message.content : null, { includeReasoning });
    }
    case "tool/result": {
      if (!includeToolResults) return null;
      return blocksToText(data && data.message ? data.message.content : null, { toolResult: true });
    }
    default:
      return null;
  }
}

/**
 * Split text into chunks of at most `maxChars` code points, preferring
 * newline boundaries. Returns an array of non-empty chunks (possibly empty).
 *
 * @param {string} text
 * @param {number} maxChars
 * @returns {string[]}
 */
export function chunkText(text, maxChars = 4000) {
  const t = String(text == null ? "" : text).trim();
  const max = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 4000;
  if (!t) return [];
  if (t.length <= max) return [t];

  const chunks = [];
  let rest = t;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < Math.floor(max / 2)) cut = max;
    const head = rest.slice(0, cut).trim();
    if (head) chunks.push(head);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
