// MCP server assembly: tool registry, profiles (SAFARI_MCP_TOOLS) and safari_batch.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Safari } from "./safari.mjs";
import tabs from "./tools/tabs.mjs";
import read from "./tools/read.mjs";
import actions from "./tools/act.mjs";
import page from "./tools/page.mjs";
import { text } from "./tools/common.mjs";

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));

// SAFARI_MCP_TOOLS: "all" (default) | "core" | comma-separated tool names (with or without the safari_ prefix)
export function selectTools(all, spec = process.env.SAFARI_MCP_TOOLS) {
  if (!spec || spec === "all") return all;
  if (spec === "core") return all.filter((t) => t.core);
  const want = new Set(spec.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith("safari_") ? s : "safari_" + s)));
  return all.filter((t) => want.has(t.name) || t.name === "safari_batch");
}

export function buildTools(safari) {
  const list = [];
  const def = (name, { description, shape, core = false }, handler) => list.push({ name, description, shape, core, handler });
  tabs(def, safari);
  read(def, safari);
  actions(def, safari);
  page(def, safari);

  const byName = new Map(list.map((t) => [t.name, t]));
  def("safari_batch", {
    core: true,
    description:
      "Run tool calls in sequence in one round-trip: [{tool:'type', args:{label:'Email', value:'a@b.c'}}, {tool:'click', args:{text:'Sign in'}}]. Stops at the first error unless continue_on_error. One line per step.",
    shape: {
      steps: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.any()).optional() })).min(1).max(50),
      continue_on_error: z.boolean().optional(),
    },
  }, async (a) => {
    const out = [];
    let lastImage = null;
    for (let i = 0; i < a.steps.length; i++) {
      const s = a.steps[i];
      const name = s.tool.startsWith("safari_") ? s.tool : "safari_" + s.tool;
      const t = byName.get(name);
      const tag = `${i + 1}. ${name.replace(/^safari_/, "")}`;
      if (!t || name === "safari_batch") { out.push(`${tag}: ✗ unknown tool`); if (!a.continue_on_error) break; continue; }
      try {
        const args = z.object(t.shape).parse(s.args || {});
        const r = await t.handler(args);
        const txt = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
        const img = r.content.find((c) => c.type === "image");
        if (img) lastImage = i === a.steps.length - 1 ? img : null;
        out.push(`${tag}: ${txt}`);
      } catch (e) {
        out.push(`${tag}: ✗ ${e.message || e}`);
        if (!a.continue_on_error) { out.push(`stopped (${a.steps.length - i - 1} step(s) not run)`); break; }
      }
    }
    const res = text(out.join("\n"));
    if (lastImage) res.content.unshift(lastImage);
    return res;
  });
  return list;
}

export function createServer({ safari = new Safari() } = {}) {
  const server = new McpServer(
    { name: "safari", version: pkg.version },
    {
      instructions: [
        "Drives the user's real Safari (their logins) in the background: agent tabs open unselected in the background and Safari never takes focus or switches what the user sees.",
        "Flow: safari_new_tab → safari_snapshot (refs) → safari_click/type/fill/select by ref → read the short change report. Save context with safari_find, safari_get_text {query}, snapshot {diff:true}, and safari_batch for multi-step sequences.",
        "Tab args (all tools): window_id + tab_index from safari_list_tabs; omitted = the tab you used last.",
        "Element args: ref (from snapshot/find, e.g. e12) | selector (CSS, pierces open shadow DOM and same-origin iframes) | text (visible text; role narrows, e.g. button) | label (form field label/placeholder); index picks the N-th match.",
      ].join("\n"),
    }
  );
  const tools = selectTools(buildTools(safari));
  for (const t of tools) {
    server.registerTool(t.name, { description: t.description, inputSchema: t.shape }, async (a) => {
      try {
        return await t.handler(a || {});
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: String(e?.message || e) }] };
      }
    });
  }
  return { server, safari, tools };
}
