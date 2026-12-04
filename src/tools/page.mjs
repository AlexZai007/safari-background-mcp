// Evaluate, wait, screenshot, console, network, dialogs, storage.
import { z } from "zod";
import { tabShape, elShape, pickEl, text, compact } from "./common.mjs";
import { callM } from "../safari.mjs";
import { captureWindow } from "../screenshot.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AsyncFunction = (async () => {}).constructor;
const compiles = (src, Ctor) => { try { new Ctor(src); return true; } catch { return false; } };
const FN_LITERAL = /^(async\s+)?(function\b|\(?[\w$,\s]*\)?\s*=>)/;

// Turn user code into "function(M){...}" source. Uses real syntax checks rather than keyword guessing:
// a single expression returns its value (a function literal like "() => 1" is called), otherwise the code
// is treated as a function body (use `return`). Newlines before ")" keep trailing // comments harmless.
export function wrapUserCode(code) {
  const c = code.trim().replace(/;\s*$/, "");
  const isAsync = /\bawait\b/.test(c);
  const kw = isAsync ? "async function" : "function";
  const Ctor = isAsync ? AsyncFunction : Function;
  if (compiles(`return (${c}\n);`, Ctor)) {
    if (FN_LITERAL.test(c)) return `${kw}(M){ return (${c}\n)(); }`;
    return `${kw}(M){ return (${c}\n); }`;
  }
  return `${kw}(M){ ${code}\n}`;
}

export default function page(def, safari) {
  def("safari_evaluate", {
    core: true,
    description: "Run JS in the page: an expression, a function, or a body with return/await. Promises are awaited; result as JSON.",
    shape: { ...tabShape, code: z.string(), timeout_ms: z.number().int().optional(), max_chars: z.number().int().optional() },
  }, async (a) => {
    const { v } = await safari.run(a, wrapUserCode(a.code), { timeoutMs: a.timeout_ms ?? 15000, mutate: true });
    return text(compact(v, a.max_chars ?? 20000));
  });

  def("safari_wait_for", {
    core: true,
    description: "Wait for text/selector to appear (gone=true: disappear), URL to match, network idle — or just ms.",
    shape: {
      ...tabShape,
      text: z.string().optional(),
      selector: z.string().optional(),
      url: z.string().optional(),
      network_idle: z.boolean().optional(),
      gone: z.boolean().optional(),
      ms: z.number().int().optional(),
      timeout_ms: z.number().int().optional(),
    },
  }, async (a) => {
    if (a.ms && !a.text && !a.selector && !a.url && !a.network_idle) { await sleep(Math.min(a.ms, 60000)); return text(`waited ${a.ms} ms`); }
    const cond = { text: a.text, selector: a.selector, url: a.url, idle: a.network_idle, gone: a.gone };
    const timeout = a.timeout_ms ?? 15000;
    const start = Date.now();
    let lastErr = null;
    while (Date.now() - start < timeout) {
      try {
        const { v } = await safari.run(a, callM("check", cond), { timeoutMs: 3000 });
        if (v) return text(`ok after ${Date.now() - start} ms`);
      } catch (e) { lastErr = e; }
      await sleep(150);
    }
    throw new Error(`Timeout ${timeout} ms waiting for ${JSON.stringify(cond)}${lastErr ? " (" + lastErr.message + ")" : ""}`);
  });

  def("safari_screenshot", {
    core: true,
    description:
      "Screenshot of the viewport or one element, without bringing Safari forward (works when covered). Small JPEG by default; prefer snapshot/get_text for content.",
    shape: {
      ...tabShape, ...elShape,
      full_window: z.boolean().optional(),
      max_width: z.number().int().optional().describe("default 1024"),
      format: z.enum(["jpeg", "png"]).optional(),
      quality: z.number().int().min(10).max(100).optional(),
      padding: z.number().int().optional(),
    },
  }, async (a) => {
    const info = await safari.info(a);
    const t = { wid: info.wid, ti: info.ti, url: info.url };
    // the tab must be the visible one in its window; switch silently and restore afterwards
    const sel = await safari.op("select", { t });
    if (sel.mini) throw new Error("The window is minimized — screencapture cannot see it");
    // restore what the user sees, unless this is the separate agent window
    const restore = sel.prev && sel.prev !== info.ti && !safari.isAgentWindow(info);
    try {
      if (sel.prev !== info.ti) await sleep(250);
      const el = pickEl(a);
      let geom = null;
      if (!a.full_window || el) {
        const { v } = await safari.run({ window_id: t.wid, tab_index: t.ti }, callM("geom", el, a.padding || 0));
        geom = v;
        if (el) await sleep(120); // element may have been scrolled into view
      }
      const img = await captureWindow(t.wid, { geom, maxWidth: a.max_width ?? 1024, format: a.format, quality: a.quality ?? 60 });
      return { content: [{ type: "image", data: img.data, mimeType: img.mimeType }, { type: "text", text: `${img.width}×${img.height} ${info.title} — ${info.url}` }] };
    } finally {
      if (restore) await safari.op("restoreTab", { wid: t.wid, ti: sel.prev }).catch(() => {});
    }
  });

  def("safari_console", {
    description: "New console messages, JS errors, failed resources, CSP violations (captured since the server first touched the page). all=true includes already seen.",
    shape: {
      ...tabShape,
      level: z.enum(["error", "warn", "all"]).optional(),
      pattern: z.string().optional(),
      all: z.boolean().optional(),
      limit: z.number().int().optional(),
    },
  }, async (a) => {
    const { v } = await safari.run(a, callM("console", { level: a.level === "all" ? undefined : a.level, pattern: a.pattern, all: a.all, limit: a.limit }));
    return text((v.skipped ? `… ${v.skipped} older entries skipped\n` : "") + (v.items.length ? v.items.join("\n") : "no new console messages"));
  });

  def("safari_network", {
    description: "New fetch/XHR requests: status, method, ms, URL. failed=true errors only; bodies=true captures bodies of later requests; resources=true adds all resources (Performance API).",
    shape: {
      ...tabShape,
      pattern: z.string().optional(),
      failed: z.boolean().optional(),
      bodies: z.boolean().optional(),
      resources: z.boolean().optional(),
      all: z.boolean().optional(),
      limit: z.number().int().optional(),
    },
  }, async (a) => {
    const { v } = await safari.run(a, callM("network", { pattern: a.pattern, failed: a.failed, bodies: a.bodies, resources: a.resources, all: a.all, limit: a.limit }));
    const head = `${v.pending} pending` + (v.skipped ? `, ${v.skipped} older skipped` : "") + (a.bodies ? ", body capture on" : "");
    return text(head + "\n" + (v.items.length ? v.items.join("\n") : "no new requests"));
  });

  def("safari_dialog", {
    description: "alert/confirm/prompt never block: they are auto-answered. Shows past dialogs; accept=false makes confirm() false, prompt_text sets prompt().",
    shape: { ...tabShape, accept: z.boolean().optional(), prompt_text: z.string().optional() },
  }, async (a) => {
    const { v } = await safari.run(a, callM("dialog", { accept: a.accept, prompt_text: a.prompt_text }));
    return text(`confirm → ${v.cfg.confirm}, prompt → ${JSON.stringify(v.cfg.prompt)}\n` + (v.items.length ? v.items.join("\n") : "no new dialogs"));
  });

  def("safari_storage", {
    description: "Get/set/remove localStorage, sessionStorage or (non-HttpOnly) cookies.",
    shape: {
      ...tabShape,
      kind: z.enum(["local", "session", "cookie"]).optional(),
      op: z.enum(["get", "set", "remove", "clear"]).optional(),
      key: z.string().optional(),
      value: z.string().optional(),
    },
  }, async (a) => {
    const { v } = await safari.run(a, callM("storage", { kind: a.kind, op: a.op, key: a.key, value: a.value }), { mutate: !!a.op && a.op !== "get" });
    return text(compact(v, 20000));
  });
}
