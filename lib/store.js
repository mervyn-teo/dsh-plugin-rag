// dsh-plugin-rag: local, dependency-free vector + cursor store.
//
// The index is a single JSON file (atomic write via tmp+rename) holding every
// indexed chunk's embedding plus a per-session cursor of the last processed
// seq. This keeps the plugin self-contained (no native modules, no SQLite,
// no external database) and makes uninstall a matter of deleting one file.
// Brute-force cosine retrieval is fine at personal-chat scale.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Stable key for one indexed chunk of one session event. */
export function entryKey(sessionId, seq, chunk = 0) {
  return `${sessionId}#${seq}#${chunk}`;
}

export class RAGStore {
  /**
   * @param {string} filePath - absolute path to the index JSON file.
   */
  constructor(filePath) {
    this.filePath = filePath;
    this.entries = new Map(); // key -> entry
    this.cursor = {}; // sessionId -> last fully processed seq (-1 = none)
    this.model = null; // embedding model the index was built with
    this.dim = 0; // vector dimension
    this.dirty = false;
  }

  load() {
    if (!existsSync(this.filePath)) return false;
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch {
      return false;
    }
    if (!raw || typeof raw !== "object") return false;
    this.model = raw.model ?? null;
    this.dim = raw.dim ?? 0;
    this.cursor = raw.cursor && typeof raw.cursor === "object" ? raw.cursor : {};
    this.entries = new Map();
    for (const e of raw.entries ?? []) {
      if (e && typeof e.key === "string" && Array.isArray(e.vector) && e.vector.length > 0) {
        this.entries.set(e.key, e);
      }
    }
    this.dirty = false;
    return true;
  }

  save() {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true });
    const data = {
      version: 1,
      model: this.model,
      dim: this.dim,
      cursor: this.cursor,
      entries: [...this.entries.values()],
    };
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), "utf8");
    renameSync(tmp, this.filePath);
    this.dirty = false;
  }

  upsert(entry) {
    if (!entry || typeof entry.key !== "string") return;
    this.entries.set(entry.key, entry);
    this.dirty = true;
  }

  /** Remove every entry for `sessionId` whose seq is in `seqs`. */
  removeBySeq(sessionId, seqs) {
    if (!Array.isArray(seqs) || seqs.length === 0) return;
    const wanted = new Set(seqs);
    for (const [key, e] of this.entries) {
      if (e.sessionId === sessionId && wanted.has(e.seq)) this.entries.delete(key);
    }
    this.dirty = true;
  }

  setCursor(sessionId, seq) {
    this.cursor[sessionId] = seq;
    this.dirty = true;
  }

  getCursor(sessionId) {
    const c = this.cursor[sessionId];
    return typeof c === "number" ? c : -1;
  }

  clear() {
    this.entries.clear();
    this.cursor = {};
    this.model = null;
    this.dim = 0;
    this.dirty = true;
  }

  all() {
    return [...this.entries.values()];
  }

  size() {
    return this.entries.size;
  }

  sessionCount() {
    return Object.keys(this.cursor).length;
  }
}
