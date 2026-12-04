// Tabs and navigation.
import { z } from "zod";
import { tabShape, text } from "./common.mjs";

export default function tabs(def, safari) {
  def("safari_list_tabs", {
    core: true,
    description: "List windows and tabs; marks the agent window and the current tab.",
    shape: { filter: z.string().optional() },
  }, async (a) => {
    await safari.validAgent();
    const wins = await safari.op("listTabs");
    const f = a.filter?.toLowerCase();
    const cur = safari.cur;
    const lines = [];
    for (const w of wins) {
      const isAgent = safari.agent?.wid === w.wid;
      lines.push(`window ${w.wid}${isAgent ? " (agent, background)" : w.idx === 1 ? " (front)" : ""}${w.mini ? " (minimized)" : ""}:`);
      for (const t of w.tabs) {
        if (f && !t.title.toLowerCase().includes(f) && !t.url.toLowerCase().includes(f)) continue;
        if (isAgent && safari.agent.pinned && t.ti <= safari.agent.pinned) continue; // pinned copies
        const isCur = cur && cur.wid === w.wid && cur.ti === t.ti;
        const marks = [t.ti === w.cur ? "active" : "", isCur ? (cur.mine ? "← current, agent" : "← current") : ""].filter(Boolean).join(", ");
        lines.push(`  ${t.ti}. ${t.title.slice(0, 70)} — ${t.url.slice(0, 110)}${marks ? `  [${marks}]` : ""}`);
      }
    }
    return text(lines.join("\n") || "No Safari windows");
  });

  def("safari_new_tab", {
    core: true,
    description: "Open a URL in a new unselected background tab (nothing is shown to the user) and wait for load. Later calls target it automatically.",
    shape: {
      url: z.string(),
      in_front_window: z.boolean().optional().describe("use the user's front window even if an agent window exists"),
      window_id: z.number().int().optional(),
    },
  }, async (a) => {
    const r = await safari.newTab(a.url, { where: a.in_front_window ? "front" : "agent", window_id: a.window_id, select: false });
    const w = await safari.waitLoad({ wid: r.wid, ti: r.ti }, { allowBlank: a.url === "about:blank" });
    const info = await safari.info({ window_id: r.wid, tab_index: r.ti });
    return text(`${safari.label(info)} ${info.title} — ${info.url}${w.ok ? "" : " (still loading)"}`);
  });

  def("safari_navigate", {
    core: true,
    description: "Go to url, or back/forward/reload, in the current tab and wait for load. Never navigates a user tab unless addressed explicitly (opens an agent tab instead).",
    shape: {
      url: z.string().optional(),
      action: z.enum(["back", "forward", "reload"]).optional(),
      ...tabShape,
    },
  }, async (a) => {
    if (!a.url && !a.action) throw new Error("Pass url or action");
    const explicit = a.window_id || a.tab_index;
    await safari.validAgent();
    if (!explicit && (!safari.cur || !safari.isAgentTab(safari.cur)) && a.url) {
      // do not hijack the user's tab
      const r = await safari.newTab(a.url, { where: "agent" });
      const w = await safari.waitLoad({ wid: r.wid, ti: r.ti }, { allowBlank: a.url === "about:blank" });
      const info = await safari.info({ window_id: r.wid, tab_index: r.ti });
      return text(`${safari.label(info)} ${info.title} — ${info.url}${w.ok ? "" : " (still loading)"} (opened a new agent tab)`);
    }
    if (a.url) {
      const r = await safari.navigate(a, a.url);
      return text(`${safari.label(r)} ${r.title} — ${r.url}${r.loaded ? "" : " (still loading)"}`);
    }
    const info = await safari.info(a, true);
    const t = { wid: info.wid, ti: info.ti, url: info.url };
    const mark = await safari.setMark(t);
    const js = { back: "history.back()", forward: "history.forward()", reload: "location.reload()" }[a.action];
    await safari.raw(t, `(function(){ setTimeout(function(){ ${js}; }, 0); return '1'; })()`);
    const st = await safari.settle(info, mark);
    const r = st.info;
    return text(`${safari.label(r)} ${r.title} — ${r.url}${st.loaded === false ? " (still loading)" : ""}`);
  });

  def("safari_switch_tab", {
    description: "Make a tab the target of following calls. show=true selects it in its window; activate=true also brings Safari forward (only if the user asks).",
    shape: { ...tabShape, show: z.boolean().optional(), activate: z.boolean().optional() },
  }, async (a) => {
    if (!a.window_id && !a.tab_index) throw new Error("Pass window_id and/or tab_index (see safari_list_tabs)");
    const info = await safari.info(a);
    if (a.show || a.activate) await safari.op("select", { t: { wid: info.wid, ti: info.ti } });
    if (a.activate) await safari.op("activate", { t: { wid: info.wid, ti: info.ti } });
    return text(`current tab: ${safari.label(info)} ${info.title} — ${info.url}`);
  });

  def("safari_close_tab", {
    description: "Close the current (or given) tab; agent_window=true closes the whole agent window. Pinned tabs are protected; later tab numbers shift.",
    shape: { ...tabShape, agent_window: z.boolean().optional() },
  }, async (a) => {
    if (a.agent_window) {
      if (!(await safari.validAgent(true))) return text("No agent window");
      const wid = safari.agent.wid;
      await safari.op("closeWindow", { wid });
      safari.agent = null;
      safari.saveState();
      if (safari.cur?.wid === wid) safari.cur = null;
      return text(`closed agent window ${wid}`);
    }
    const info = await safari.info(a, true);
    const pinned = safari.agent?.pinned || 0;
    const r = await safari.op("close", { t: { wid: info.wid, ti: info.ti, url: info.url, strict: true }, pinned });
    if (safari.cur && safari.cur.wid === r.wid) safari.cur = null;
    return text(`closed ${safari.label(r)} ${r.title} — ${r.url}`);
  });
}
