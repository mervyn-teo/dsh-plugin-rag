// Unit test for the pure logic of dsh-plugin-rag (no DSH runtime required).
// Run: node test/unit.mjs

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
import { chunkText, eventText } from "../lib/text.js";
import { cosine, search, normalizeEndpoint } from "../lib/embedding.js";
import { entryKey, RAGStore } from "../lib/store.js";

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed++;
  console.log("  ✓ " + label);
}

console.log("text.js");
{
  const user = {
    type: "user/message",
    data: { content: [{ type: "text", text: "hello world" }], source: { kind: "user" } },
  };
  ok(eventText(user) === "hello world", "extracts human user message");

  const injected = {
    type: "user/message",
    data: { content: [{ type: "text", text: "runtime context snapshot" }], source: { kind: "plugin" } },
  };
  ok(eventText(injected) === null, "skips plugin-injected user messages");

  const assistant = {
    type: "assistant/message",
    data: {
      message: {
        content: [
          { type: "reasoning", text: "internal thinking" },
          { type: "tool-call", id: "x", name: "bash", arguments: "{}" },
          { type: "text", text: "the final answer" },
        ],
      },
    },
  };
  ok(eventText(assistant) === "the final answer", "assistant: text only, no reasoning/tool-call");

  const tool = {
    type: "tool/result",
    data: {
      message: {
        content: [{ type: "tool-result", toolCallId: "c", content: [{ type: "text", text: "stdout here" }] }],
      },
    },
  };
  ok(eventText(tool, { includeToolResults: true }) === "stdout here", "extracts tool-result text");
  ok(eventText(tool, { includeToolResults: false }) === null, "skips tool results when disabled");

  const structural = { type: "turn/start", data: { turn: 1 } };
  ok(eventText(structural) === null, "skips structural events");
}

console.log("chunking");
{
  ok(chunkText("short", 4000).length === 1, "short text is one chunk");
  const long = "a".repeat(5000);
  const chunks = chunkText(long, 2000);
  ok(chunks.length >= 3, "long text splits into multiple chunks");
  ok(chunks.every((c) => c.length <= 2000), "no chunk exceeds max");
  const nl = ("line\n".repeat(10)).trim();
  const nlChunks = chunkText(nl, 8);
  ok(nlChunks.every((c) => c.length <= 8), "newline-boundary chunks respect max");
}

console.log("embedding math");
{
  ok(normalizeEndpoint(" https://x.example/v1/// ") === "https://x.example/v1", "normalizes endpoint");
  const a = [1, 2, 3];
  ok(Math.abs(cosine(a, a) - 1) < 1e-9, "cosine of identical vectors is 1");
  ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-9, "cosine of orthogonal vectors is 0");
  ok(cosine([1, 2], [3]) === 0, "mismatched lengths return 0");

  const entries = [
    { vector: [1, 0, 0], id: "a" },
    { vector: [0, 1, 0], id: "b" },
    { vector: [0.9, 0.1, 0], id: "c" },
  ];
  const hits = search([1, 0, 0], entries, 2);
  ok(hits.length === 2, "returns k results");
  ok(hits[0].e.id === "a", "ranks best match first");
}

console.log("store");
{
  const dir = mkdtempSync(join(tmpdir(), "dshrag-test-"));
  const file = join(dir, "index.json");
  const store = new RAGStore(file);

  ok(store.load() === false, "missing file loads as empty");
  store.upsert({ key: entryKey("s1", 1, 0), sessionId: "s1", seq: 1, text: "one", vector: [1, 0], role: "user" });
  store.upsert({ key: entryKey("s1", 2, 0), sessionId: "s1", seq: 2, text: "two", vector: [0, 1], role: "assistant" });
  store.setCursor("s1", 2);
  store.model = "bge-m3";
  store.dim = 2;
  store.save();

  const reloaded = new RAGStore(file);
  ok(reloaded.load() === true, "reloads saved index");
  ok(reloaded.size() === 2, "restores both entries");
  ok(reloaded.getCursor("s1") === 2, "restores cursor");
  ok(reloaded.dim === 2, "restores dim");

  reloaded.removeBySeq("s1", [1]);
  ok(reloaded.size() === 1, "shadowed seq removed");
  ok(reloaded.getCursor("s1") === 2, "cursor survives removal");

  reloaded.clear();
  ok(reloaded.size() === 0, "clear empties the store");

  rmSync(dir, { recursive: true, force: true });
}

console.log(`\nAll ${passed} assertions passed.`);
