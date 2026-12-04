// Shared schemas and helpers for tool modules.
import { z } from "zod";
import { callM } from "../safari.mjs";

// Field meanings are explained once in the server instructions instead of in every tool (saves context).
export const tabShape = {
  window_id: z.number().int().optional(),
  tab_index: z.number().int().min(1).optional(),
};

export const elShape = {
  ref: z.string().optional(),
  selector: z.string().optional(),
  text: z.string().optional(),
  label: z.string().optional(),
  role: z.string().optional(),
  index: z.number().int().min(1).optional(),
};

export const elRefShape = { ref: z.string().optional(), selector: z.string().optional(), text: z.string().optional() };

export const pickEl = (a) => {
  const p = {};
  for (const k of ["ref", "selector", "text", "label", "role", "index"]) if (a[k] !== undefined) p[k] = a[k];
  return Object.keys(p).length ? p : null;
};

export const text = (t) => ({ content: [{ type: "text", text: t }] });

// One compact line per value, no pretty-printed JSON (saves context).
export function compact(v, max = 20000) {
  let s;
  if (v === undefined) s = "undefined";
  else if (typeof v === "string") s = v;
  else s = JSON.stringify(v);
  if (s.length > max) s = s.slice(0, max) + `\n… [truncated, ${s.length} chars total]`;
  return s;
}

// Run a page-side action, then report navigation / new tabs / DOM changes compactly.
// fnInner: "function(M){ ... }" source performing the action.
export async function act(safari, a, fnInner, { diff = true, timeoutMs = 15000 } = {}) {
  const mark = "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fn = `function(M){ window.__mcpMark=${JSON.stringify(mark)}; M.noBeforeUnload(); return M.action(${fnInner}); }`;
  const { tab, v: res } = await safari.run(a, fn, { timeoutMs, mutate: true });
  const v = res.v;
  const st = await safari.settle({ ...tab, url: res.u0 }, mark, { tabsBefore: tab.n });
  const out = [typeof v === "string" ? v : compact(v)];
  const info = st.info;
  if (st.navigated) out.push(`→ navigated: ${info.title} — ${info.url}${st.loaded === false ? " (still loading)" : ""}`);
  else if (info.url !== res.u0) out.push(`→ url: ${info.url}`);
  // Safari blocks popups from synthetic clicks: open them ourselves, in the background, next to this tab
  let opened = st.newTabs;
  if (!opened && res.blocked?.length) {
    for (const u of res.blocked.slice(0, 3)) {
      const nt = await safari.op("newTab", { wid: info.wid, url: u, select: false });
      out.push(`→ opened in new tab: [w${nt.wid}:${nt.ti}] ${u} (pass tab_index=${nt.ti} to use it)`);
      opened++;
    }
    safari.remember(info);
  } else if (opened) out.push(`→ ${opened} new tab(s) opened in window ${info.wid} (safari_list_tabs; pass tab_index to use)`);
  if (!st.navigated && diff) {
    try {
      const { v: ch } = await safari.run({ window_id: info.wid, tab_index: info.ti }, callM("changes", 25));
      if (ch && ch.length) out.push("changes since last snapshot:\n" + ch.join("\n"));
      else if (ch) out.push("no changes in interactive elements");
    } catch (_) {}
  }
  return out.join("\n");
}
