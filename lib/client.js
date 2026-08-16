// dsh-plugin-rag (client): Settings → Plugins card for endpoint / API key /
// model selection, plus a stats readout and a Reindex action.

window.__ModuleLoader__.load({
  id: "dsh-plugin-rag",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");

    // ── CSS ──
    var css = [
      ".dshrag-card{border:1px solid var(--dsw-alias-border-l2,#3c4043);background:var(--dsw-alias-bg-layer-3,#202124);border-radius:12px;list-style:none;transition:border-color .16s,background .16s}",
      ".dshrag-card:hover{border-color:var(--dsw-alias-label-dimmed,#9aa0a6)}",
      ".dshrag-card-open{background:var(--dsw-alias-bg-layer-2,#1b1b1d);border-color:var(--dsw-alias-label-dimmed,#9aa0a6)}",
      ".dshrag-card-header{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:0 0;border:0;border-radius:12px;align-items:center;gap:12px;padding:14px 16px;display:flex}",
      ".dshrag-card-headtext{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}",
      ".dshrag-card-name{color:var(--dsw-alias-label-primary,#e8eaed);font-size:15px;font-weight:600;line-height:1.4}",
      ".dshrag-card-desc{color:var(--dsw-alias-label-tertiary,#9aa0a6);font-size:13px;line-height:1.5}",
      ".dshrag-card-chevron{color:var(--dsw-alias-label-tertiary,#9aa0a6);flex:none;transition:transform .16s;font-size:12px}",
      ".dshrag-card-chevron-open{transform:rotate(180deg)}",
      ".dshrag-card-body{border-top:1px solid var(--dsw-alias-border-l2,#3c4043);margin:0 16px;padding:8px 0 12px}",
      ".dshrag-card-row{align-items:center;gap:10px;padding:8px 0;display:flex}",
      ".dshrag-card-label{color:var(--dsw-alias-label-secondary,#bdc1c6);font-size:13px;line-height:1.5;flex:1}",
      ".dshrag-card-input{border:1px solid var(--dsw-alias-border-l2,#3c4043);background:var(--dsw-alias-bg-base,#1e1e1e);width:220px;height:28px;color:var(--dsw-alias-label-secondary,#bdc1c6);font:inherit;border-radius:7px;padding:0 8px;box-sizing:border-box}",
      ".dshrag-card-input.wide{width:100%}",
      ".dshrag-card-select{border:1px solid var(--dsw-alias-border-l2,#3c4043);background:var(--dsw-alias-bg-base,#1e1e1e);height:28px;color:var(--dsw-alias-label-secondary,#bdc1c6);font:inherit;border-radius:7px;padding:0 6px;max-width:220px}",
      ".dshrag-card-checkbox{accent-color:#4ec9b0;width:16px;height:16px;flex:none}",
      ".dshrag-card-note{color:var(--dsw-alias-label-tertiary,#9aa0a6);font-size:12px;line-height:1.5;margin:2px 0 4px}",
      ".dshrag-card-stats{font:12px/1.6 Menlo,Consolas,'Courier New',monospace;color:#9aa0a6;background:var(--dsw-alias-bg-base,#1e1e1e);border:1px solid var(--dsw-alias-border-l2,#3c4043);border-radius:8px;padding:8px 10px;margin:6px 0}",
      ".dshrag-card-footer{border-top:1px solid var(--dsw-alias-border-l2,#3c4043);justify-content:flex-end;align-items:center;gap:8px;padding:12px 0 4px;display:flex}",
      ".dshrag-card-msg{min-width:0;color:#f48771;flex:1;margin:0;font-size:12px;line-height:1.5}",
      ".dshrag-card-discard,.dshrag-card-save,.dshrag-card-reindex{appearance:none;font:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5}",
      ".dshrag-card-discard{border-color:var(--dsw-alias-border-l2,#3c4043);color:var(--dsw-alias-label-secondary,#bdc1c6);background:0 0}",
      ".dshrag-card-discard:hover{background:var(--dsw-alias-interactive-bg-hover,#2f3033)}",
      ".dshrag-card-save{color:#fff;background:#4ec9b0;border-color:transparent}",
      ".dshrag-card-save:hover{background:#3fb49c}",
      ".dshrag-card-reindex{border-color:var(--dsw-alias-border-l2,#3c4043);color:var(--dsw-alias-label-secondary,#bdc1c6);background:0 0}",
      ".dshrag-card-reindex:hover{background:var(--dsw-alias-interactive-bg-hover,#2f3033)}",
    ].join("");
    (function injectCss() {
      if (typeof document === "undefined") return;
      var id = "dsh-plugin-rag/styles";
      if (document.getElementById(id)) return;
      var tag = document.createElement("style");
      tag.id = id;
      tag.textContent = css;
      document.head.appendChild(tag);
    })();

    // ── locale ──
    var NS = "ui-rag";
    var ZH = {
      "card.name": "RAG 记忆",
      "card.desc": "跨会话语义检索你的聊天历史",
      "card.unsaved": "跨会话语义检索 · 有未保存的更改",
      "card.enabled": "启用索引",
      "card.provider": "嵌入模型",
      "card.providerCustom": "自定义…",
      "card.endpoint": "端点 URL",
      "card.apiKey": "API 密钥",
      "card.apiKeySet": "已配置",
      "card.apiKeyEnv": "密钥环境变量",
      "card.model": "模型名称",
      "card.topK": "返回结果数",
      "card.includeToolResults": "索引工具结果",
      "card.includeReasoning": "索引推理内容",
      "card.maxChunkChars": "每块最大字符数",
      "card.stats": "索引状态",
      "card.entries": "块数",
      "card.sessions": "会话数",
      "card.dim": "向量维度",
      "card.indexModel": "索引模型",
      "card.dataDir": "数据目录",
      "card.reindex": "重建索引",
      "card.reindexing": "重建中…",
      "card.save": "保存",
      "card.reset": "重置",
      "card.saveFailed": "保存失败",
      "card.modelChangeHint": "更改模型或端点会触发索引重建。",
    };
    var EN = {
      "card.name": "RAG Memory",
      "card.desc": "Semantic search across all your chat sessions",
      "card.unsaved": "Semantic search across sessions · unsaved changes",
      "card.enabled": "Enable indexing",
      "card.provider": "Embedding model",
      "card.providerCustom": "Custom…",
      "card.endpoint": "Endpoint URL",
      "card.apiKey": "API key",
      "card.apiKeySet": "configured",
      "card.apiKeyEnv": "Key env var",
      "card.model": "Model name",
      "card.topK": "Results",
      "card.includeToolResults": "Index tool results",
      "card.includeReasoning": "Index reasoning",
      "card.maxChunkChars": "Max chars per chunk",
      "card.stats": "Index status",
      "card.entries": "chunks",
      "card.sessions": "sessions",
      "card.dim": "dim",
      "card.indexModel": "model",
      "card.dataDir": "data dir",
      "card.reindex": "Reindex",
      "card.reindexing": "Reindexing…",
      "card.save": "Save",
      "card.reset": "Reset",
      "card.saveFailed": "Save failed",
      "card.modelChangeHint": "Changing model or endpoint triggers an index rebuild.",
    };

    // ── API ──
    function configUrl() { return "/api/rag/config"; }
    function reindexUrl() { return "/api/rag/reindex"; }
    function apiGetConfig() { return fetch(configUrl()).then(function (r) { return r.json(); }); }
    function apiSetConfig(c) {
      return fetch(configUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(c),
      }).then(function (r) { return r.json(); });
    }
    function apiReindex() {
      return fetch(reindexUrl(), { method: "POST" }).then(function (r) { return r.json(); });
    }

    // ── Settings card ──
    function ConfigCard(props) {
      var t = props.t || function (k) { return k; };
      var openState = React.useState(false);
      var open = openState[0], setOpen = openState[1];
      var stateRef = React.useState({ status: "loading" });
      var state = stateRef[0], setState = stateRef[1];
      var msgRef = React.useState("");
      var msg = msgRef[0], setMsg = msgRef[1];
      var dirtyRef = React.useState(false);
      var dirty = dirtyRef[0], setDirty = dirtyRef[1];
      var busyRef = React.useState(false);
      var busy = busyRef[0], setBusy = busyRef[1];

      function applyConfig(c) {
        setState({
          status: "ready",
          enabled: c.enabled !== false,
          provider: c.provider || "custom",
          model: c.model || "",
          endpoint: c.endpoint || "",
          apiKey: "",
          apiKeySet: !!c.apiKeySet,
          apiKeyEnv: c.apiKeyEnv || "",
          topK: String(c.topK != null ? c.topK : 5),
          dataDir: c.dataDir || "",
          includeToolResults: c.includeToolResults !== false,
          includeReasoning: c.includeReasoning === true,
          maxChunkChars: String(c.maxChunkChars != null ? c.maxChunkChars : 4000),
          stats: c.stats || {},
        });
      }

      React.useEffect(function () {
        apiGetConfig().then(applyConfig).catch(function () {
          setState({ status: "error", provider: "custom", apiKey: "", topK: "5", maxChunkChars: "4000", stats: {} });
        });
      }, []);

      function reload() {
        apiGetConfig().then(function (c) { applyConfig(c); setDirty(false); setMsg(""); }).catch(function () {});
      }

      function save() {
        var patch = {
          enabled: !!state.enabled,
          provider: state.provider,
          model: state.model,
          endpoint: state.endpoint,
          apiKeyEnv: state.apiKeyEnv,
          topK: Number(state.topK),
          dataDir: state.dataDir,
          includeToolResults: !!state.includeToolResults,
          includeReasoning: !!state.includeReasoning,
          maxChunkChars: Number(state.maxChunkChars),
        };
        // Only send the key when the user typed one; empty string = leave unchanged.
        if (state.apiKey && String(state.apiKey).length > 0) patch.apiKey = state.apiKey;
        apiSetConfig(patch).then(function (c) {
          applyConfig(c);
          setDirty(false);
          setMsg("");
        }).catch(function () { setMsg(t("card.saveFailed")); });
      }

      function reindex() {
        setBusy(true);
        setMsg("");
        apiReindex().then(function (r) {
          setBusy(false);
          if (r && r.ok) reload(); else setMsg("Reindex failed: " + ((r && r.error) || "unknown"));
        }).catch(function (e) { setBusy(false); setMsg("Reindex failed: " + (e && e.message ? e.message : e)); });
      }

      function row(labelKey, control) {
        return React.createElement("div", { className: "dshrag-card-row" },
          React.createElement("span", { className: "dshrag-card-label" }, t(labelKey)),
          control
        );
      }

      function set(patch) {
        setState(Object.assign({}, state, patch));
        setDirty(true);
      }

      function numberField(key, value) {
        return React.createElement("input", {
          className: "dshrag-card-input",
          type: "number",
          value: value,
          onChange: function (e) { set({ [key]: e.target.value }); },
        });
      }

      function checkbox(key) {
        return React.createElement("input", {
          className: "dshrag-card-checkbox",
          type: "checkbox",
          checked: !!state[key],
          onChange: function (e) { set({ [key]: e.target.checked }); },
        });
      }

      if (state.status === "loading") {
        return React.createElement("li", { className: "dshrag-card" },
          React.createElement("div", { className: "dshrag-card-header" },
            React.createElement("span", { className: "dshrag-card-name" }, t("card.name")),
            React.createElement("span", { className: "dshrag-card-desc" }, "…")
          )
        );
      }

      var stats = state.stats || {};
      var statLines = [
        stats.entries + " " + t("card.entries") + " · " + stats.sessions + " " + t("card.sessions"),
        (stats.model || "—") + " · " + t("card.dim") + " " + (stats.dim || "—"),
        t("card.dataDir") + ": " + (stats.dataDir || "—"),
      ];

      return React.createElement("li", { className: "dshrag-card" + (open ? " dshrag-card-open" : "") },
        React.createElement("button", { type: "button", className: "dshrag-card-header", "aria-expanded": open, onClick: function () { setOpen(!open); } },
          React.createElement("span", { className: "dshrag-card-headtext" },
            React.createElement("span", { className: "dshrag-card-name" }, t("card.name")),
            React.createElement("span", { className: "dshrag-card-desc" }, dirty ? t("card.unsaved") : t("card.desc"))
          ),
          React.createElement("span", { className: "dshrag-card-chevron" + (open ? " dshrag-card-chevron-open" : "") }, "▾")
        ),
        open ? React.createElement("div", { className: "dshrag-card-body" },
          row("card.enabled", checkbox("enabled")),

          row("card.provider", React.createElement("select", {
            className: "dshrag-card-select",
            value: state.provider,
            onChange: function (e) {
              // Presets auto-fill model/endpoint on the host side; clear the
              // overrides so the host applies the preset's defaults on save.
              set({ provider: e.target.value, model: "", endpoint: "" });
            },
          },
            React.createElement("option", { value: "soclaas-bge-m3" }, "BGE-M3 (SoCLaaS)"),
            React.createElement("option", { value: "openai-3-small" }, "OpenAI · text-embedding-3-small"),
            React.createElement("option", { value: "openai-3-large" }, "OpenAI · text-embedding-3-large"),
            React.createElement("option", { value: "ollama-nomic" }, "Ollama · nomic-embed-text"),
            React.createElement("option", { value: "custom" }, t("card.providerCustom"))
          )),

          row("card.endpoint", React.createElement("input", {
            className: "dshrag-card-input wide",
            type: "text",
            value: state.endpoint,
            placeholder: "https://api.example.com/v1",
            onChange: function (e) { set({ endpoint: e.target.value }); },
          })),

          row("card.model", React.createElement("input", {
            className: "dshrag-card-input",
            type: "text",
            value: state.model,
            placeholder: "bge-m3",
            onChange: function (e) { set({ model: e.target.value }); },
          })),

          row("card.apiKey", React.createElement("input", {
            className: "dshrag-card-input",
            type: "password",
            value: state.apiKey,
            placeholder: state.apiKeySet ? "•••••• " + t("card.apiKeySet") : "",
            autoComplete: "off",
            onChange: function (e) { set({ apiKey: e.target.value }); },
          })),

          row("card.apiKeyEnv", React.createElement("input", {
            className: "dshrag-card-input",
            type: "text",
            value: state.apiKeyEnv,
            placeholder: "SOCLAAS_API_KEY",
            onChange: function (e) { set({ apiKeyEnv: e.target.value }); },
          })),

          row("card.topK", numberField("topK", state.topK)),
          row("card.includeToolResults", checkbox("includeToolResults")),
          row("card.includeReasoning", checkbox("includeReasoning")),
          row("card.maxChunkChars", numberField("maxChunkChars", state.maxChunkChars)),

          React.createElement("p", { className: "dshrag-card-note" }, t("card.modelChangeHint")),

          React.createElement("div", { className: "dshrag-card-desc", style: { margin: "6px 0 2px" } }, t("card.stats")),
          React.createElement("div", { className: "dshrag-card-stats" },
            statLines.map(function (line, i) {
              return React.createElement("div", { key: i }, line);
            })
          ),

          React.createElement("div", { className: "dshrag-card-footer" },
            msg ? React.createElement("span", { className: "dshrag-card-msg" }, msg) : null,
            React.createElement("button", { type: "button", className: "dshrag-card-reindex", disabled: busy, onClick: reindex }, busy ? t("card.reindexing") : t("card.reindex")),
            React.createElement("button", { type: "button", className: "dshrag-card-discard", onClick: reload }, t("card.reset")),
            React.createElement("button", { type: "button", className: "dshrag-card-save", onClick: save }, t("card.save"))
          )
        ) : null
      );
    }

    // ── Plugin registration ──
    var inject = ["slots", "locale"];

    function apply(ctx) {
      ctx.effect(function () { return ctx.locale.register(NS, { zh: ZH, en: EN }); }, "dsh-plugin-rag: locale");

      ctx.slots.inject("settings.plugin.item", function () {
        return ctx.slots.register(
          { name: "settings.plugin.item", id: "rag", order: 101, locale: NS },
          ConfigCard
        );
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
