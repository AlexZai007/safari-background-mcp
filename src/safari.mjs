// Safari controller: tab addressing, the agent window, running JS in pages, waiting for loads.
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Bridge } from "./bridge.mjs";

const RUNTIME_SRC = readFileSync(fileURLToPath(new URL("./page/runtime.js", import.meta.url)), "utf8");
// runtime version = hash of its source, so an outdated __mcp in open tabs gets replaced after edits
export const RUNTIME_VERSION = "r" + [...RUNTIME_SRC].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36);
const NO_RT = "__MCP_NO_RT__";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PageError extends Error {}

// Safari's tab URL and location.href can differ in trivial ways (trailing slash, encoding, case of host).
export function sameUrl(a, b) {
  const n = (u) => {
    if (!u) return "";
    try { const x = new URL(u); return (x.protocol + "//" + x.host.toLowerCase() + decodeURI(x.pathname).replace(/\/$/, "") + x.search + x.hash); } catch { return String(u).replace(/\/$/, ""); }
  };
  return n(a) === n(b);
}

// Builds the doJavaScript expression calling fn(M) through the runtime; withRt also installs the runtime.
export function buildCall(id, fnSrc, withRt) {
  const V = JSON.stringify(RUNTIME_VERSION);
  const call = `window.__mcp.exec(${JSON.stringify(id)}, ${fnSrc})`;
  if (withRt) return `(function(){ if(!window.__mcp||window.__mcp.v!==${V}) (${RUNTIME_SRC}\n)(${V}); return ${call}; })()`;
  return `((window.__mcp&&window.__mcp.v===${V})?${call}:${JSON.stringify(NO_RT)})`;
}

// fnSrc helper: M.method(...args)
export const callM = (method, ...args) => `function(M){ return M.${method}(${args.map((a) => JSON.stringify(a ?? null)).join(", ")}); }`;

export class Safari {
  // agentWindow=false (default): never create Safari windows. Creating a window makes macOS jump to
  // another Space when the user works in a full-screen app or on another desktop. Agent tabs are
  // added as unselected background tabs to an existing window instead.
  constructor({ bridge, agentWindow = process.env.SAFARI_MCP_AGENT_WINDOW === "1", agentBounds = null } = {}) {
    this.bridge = bridge || new Bridge();
    this.useAgentWindow = agentWindow;
    this.agentBounds = agentBounds;
    // The agent window is shared by all server processes of this user (state file), so restarts
    // and parallel sessions reuse one background window instead of piling up new ones.
    this.stateFile = process.env.SAFARI_MCP_STATE || join(tmpdir(), "safari-background-mcp.json");
    this.agent = this.loadState(); // {wid, pinned, session}
    this.agentChecked = false;
    // {wid, ti, url, owned}: the tab the agent used last. owned = agent window tab or explicitly addressed;
    // a user tab picked up only as a read-only fallback is never owned.
    this.cur = null;
    this.seq = 0;
    this.idPrefix = "q" + process.pid.toString(36) + Math.random().toString(36).slice(2, 6) + "_";
  }

  loadState() {
    try { const s = JSON.parse(readFileSync(this.stateFile, "utf8")); return s.agent && s.agent.wid ? s.agent : null; } catch { return null; }
  }
  saveState() {
    try { writeFileSync(this.stateFile, JSON.stringify({ agent: this.agent })); } catch {}
  }

  op(name, a, opts) { return this.bridge.call(name, a, opts); }

  // ---------- addressing ----------
  // a: {window_id, tab_index} from tool args. Without them: the agent's last tab, else the front window's active tab.
  // mutate=true: refuse to act on a user tab that was not explicitly addressed.
  t(a = {}, mutate = false) {
    if (a.window_id || a.tab_index) {
      const wid = a.window_id ?? this.cur?.wid ?? this.agent?.wid;
      return { wid, ti: a.tab_index, agent: this.agent?.wid, owned: true };
    }
    if (this.cur && (this.cur.owned || !mutate)) return { ...this.cur, agent: this.agent?.wid };
    if (mutate)
      throw new Error("No agent tab to act on. Open one with safari_new_tab, or pass window_id + tab_index (from safari_list_tabs) to act on one of the user's tabs.");
    return { agent: this.agent?.wid, owned: false };
  }
  // owned: may be acted on without explicit address. mine: opened by the agent (safe to navigate/close).
  remember(info, owned, mine) {
    if (info && info.wid) {
      const same = this.cur && this.cur.wid === info.wid && this.cur.ti === info.ti;
      const m = mine ?? (this.isAgentWindow(info) || (same && this.cur.mine));
      const o = owned ?? (m || (same && this.cur.owned));
      this.cur = { wid: info.wid, ti: info.ti, url: info.url, owned: !!(o || m), mine: !!m };
    }
    return info;
  }
  isAgentWindow(info) { return !!(this.agent && info && info.wid === this.agent.wid); }
  isAgentTab(info) {
    if (this.isAgentWindow(info)) return true;
    return !!(info && this.cur && this.cur.mine && this.cur.wid === info.wid && this.cur.ti === info.ti);
  }
  label(info) {
    return `[w${info.wid}:${info.ti}${this.isAgentTab(info) ? " agent" : ""}]`;
  }

  async info(a, mutate = false) {
    const t = this.t(a, mutate);
    return this.remember(await this.op("info", { t }), t.owned);
  }

  // Drop a remembered agent window that no longer exists or belongs to an earlier Safari session
  // (window ids are reused after Safari restarts — it could now be one of the user's windows).
  async validAgent(force = false) {
    if (!this.agent || (this.agentChecked && !force)) return this.agent;
    const ok = this.agent.session && (await this.op("windowExists", { wid: this.agent.wid, session: this.agent.session }));
    this.agentChecked = true;
    if (!ok) {
      if (this.cur && this.cur.wid === this.agent.wid) this.cur = null;
      this.agent = null;
      this.saveState();
    }
    return this.agent;
  }

  // ---------- agent window ----------
  async agentWindow(url) {
    if (await this.validAgent(true)) return null; // already exists
    const r = await this.op("makeAgentWindow", { url, toBack: true, bounds: this.agentBounds });
    this.agent = { wid: r.wid, pinned: r.pinned, session: r.session };
    this.agentChecked = true;
    this.saveState();
    return r;
  }

  async newTab(url, { where = "agent", window_id, select = true } = {}) {
    let r;
    if (window_id) r = await this.op("newTab", { wid: window_id, url, select });
    else if (where === "agent" && this.useAgentWindow) {
      r = await this.agentWindow(url);
      if (!r) r = await this.op("newTab", { wid: this.agent.wid, url, select: true });
    } else if (where === "agent" && (await this.validAgent())) {
      // an agent window from earlier exists: add to it, still without selecting anything
      r = await this.op("newTab", { wid: this.agent.wid, url, select: false });
    } else {
      // an unselected background tab in an existing window: no window is created, nothing is shown
      let front = null;
      try { front = await this.op("info", { t: { agent: this.agent?.wid } }); } catch (_) {}
      if (front) r = await this.op("newTab", { wid: front.wid, url, select: false });
      else {
        // Safari has no windows at all: a window is unavoidable
        r = await this.op("makeAgentWindow", { url, toBack: false, bounds: this.agentBounds });
        this.agent = { wid: r.wid, pinned: r.pinned, session: r.session };
        this.agentChecked = true;
        this.saveState();
      }
    }
    return this.remember(r, true, true);
  }

  // ---------- JS in the page ----------
  // Run fnSrc ("function(M){...}") in a tab. Returns {tab, v}.
  async run(a, fnSrc, { timeoutMs = 15000, tabOverride, mutate = false } = {}) {
    const t = tabOverride || this.t(a, mutate);
    // ids are unique across server processes: several sessions may share one agent tab
    const id = this.idPrefix + ++this.seq;
    // the bridge must outlive synchronous page work, otherwise it would be killed mid-call
    const opt = { timeoutMs: Math.max(30000, timeoutMs + 5000) };
    let res = await this.op("js", { t, code: buildCall(id, fnSrc, false) }, opt);
    if (res.r === NO_RT || res.r === null) {
      res = await this.op("js", { t: { wid: res.wid, ti: res.ti, url: res.url }, code: buildCall(id, fnSrc, true) }, opt);
    }
    const tab = this.remember({ wid: res.wid, ti: res.ti, url: res.url, title: res.title, n: res.n }, tabOverride ? undefined : t.owned);
    if (res.r === null || res.r === "") {
      throw new PageError(`The page did not run the script (${res.url || "empty tab"}): a Safari internal page, a PDF, or a tab that is still loading.`);
    }
    let out = JSON.parse(res.r);
    const start = Date.now();
    const fix = { wid: tab.wid, ti: tab.ti, url: tab.url };
    while (out.p) {
      if (Date.now() - start > timeoutMs) throw new PageError(`Promise did not settle within ${timeoutMs} ms`);
      await sleep(80);
      const pr = await this.op("js", { t: fix, code: `(window.__mcp?window.__mcp.poll(${JSON.stringify(id)}):'{"ok":0,"e":"Page reloaded, result lost"}')` });
      out = JSON.parse(pr.r || '{"ok":0,"e":"Empty response"}');
    }
    if (!out.ok) throw new PageError(out.e);
    return { tab, v: out.u ? undefined : out.v };
  }

  // Raw JS without the runtime (fast state checks)
  async raw(t, code) {
    const r = await this.op("js", { t, code });
    return r;
  }

  // ---------- navigation and waiting ----------
  // Wait for a new document: the mark is gone and readyState is complete (or interactive for 4 s).
  async waitLoad(t, { mark = null, timeoutMs = 20000, allowBlank = false } = {}) {
    const start = Date.now();
    let interactiveSince = 0;
    await sleep(120);
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await this.raw(t, `JSON.stringify([document.readyState, window.__mcpMark||'', location.href])`);
        if (r.r) {
          const [rs, mk, href] = JSON.parse(r.r);
          t = { wid: r.wid, ti: r.ti, url: href };
          // the old document is still there and Safari agrees on the URL: nothing is loading any more
          if (mark && mk === mark && rs === "complete" && Date.now() - start > 1200 && sameUrl(r.url, href)) return { ok: true, t, same: true };
          const newDoc = mark ? mk !== mark : true;
          const notBlank = href !== "about:blank" || allowBlank;
          if (newDoc && notBlank) {
            if (rs === "complete") return { ok: true, t };
            if (rs === "interactive") {
              interactiveSince ||= Date.now();
              if (Date.now() - interactiveSince > 4000) return { ok: true, t, partial: true };
            }
          }
        }
      } catch (_) {}
      await sleep(150);
    }
    return { ok: false, t };
  }

  async setMark(t) {
    const mark = "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try {
      await this.raw(t, `(function(){window.__mcpMark=${JSON.stringify(mark)}; if(window.__mcp) window.__mcp.noBeforeUnload(); return '1';})()`);
    } catch (_) {}
    return mark;
  }

  async navigate(a, url) {
    const before = await this.op("info", { t: this.t(a, true) });
    const t = { wid: before.wid, ti: before.ti, url: before.url };
    const mark = await this.setMark(t);
    // navigate via location.href (background-safe); fall back to the tab's URL property
    let viaJs = false;
    try {
      const r = await this.raw(t, `(function(){ location.href = ${JSON.stringify(url)}; return '1'; })()`);
      viaJs = r.r === "1";
    } catch (_) {}
    if (!viaJs) await this.op("setUrl", { t, url });
    const w = await this.waitLoad({ wid: t.wid, ti: t.ti }, { mark, allowBlank: url === "about:blank" });
    const info = this.remember(await this.op("info", { t: { wid: t.wid, ti: t.ti } }));
    return { ...info, loaded: w.ok };
  }

  // After an action: detect navigation / new tabs, wait for load or network quiet.
  // A navigation in progress shows up as: our mark is gone (new document), the page did not answer,
  // or Safari's tab URL already differs from the old document's location.href (provisional load).
  async settle(tab, mark, { tabsBefore } = {}) {
    const t = { wid: tab.wid, ti: tab.ti };
    const res = { navigated: false, newTabs: 0 };
    let nav = false, pending = 0, href = tab.url;
    for (const wait of [90, 160]) {
      await sleep(wait);
      const st = await this.raw(t, `JSON.stringify([window.__mcpMark||'', location.href, window.__mcp?window.__mcp.netPending:0])`).catch(() => null);
      if (!st || !st.r) { nav = true; break; }
      const [mk, h, p] = JSON.parse(st.r);
      href = h; pending = p;
      if (mk !== mark || (st.url && !sameUrl(st.url, h))) { nav = true; break; }
    }
    if (nav) {
      res.navigated = true;
      const w = await this.waitLoad(t, { mark, timeoutMs: 15000 });
      res.loaded = w.ok;
      if (w.same) res.navigated = false; // provisional load was cancelled / same document
    } else {
      if (href !== tab.url) res.spa = true;
      // let the page finish its network requests (up to 1.5 s)
      if (pending > 0 || res.spa) {
        const start = Date.now();
        while (Date.now() - start < 1500) {
          await sleep(120);
          const s2 = await this.raw(t, `(window.__mcp?String(window.__mcp.idle(250)):'true')`).catch(() => null);
          if (!s2 || s2.r === "true") break;
        }
      }
    }
    const info = this.remember(await this.op("info", { t }));
    if (tabsBefore !== undefined && info.n > tabsBefore) res.newTabs = info.n - tabsBefore;
    res.info = info;
    return res;
  }

  async close() { this.bridge.kill(); }
}
