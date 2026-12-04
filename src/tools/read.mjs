// Reading the page: snapshot (refs), find, text, html.
import { z } from "zod";
import { tabShape, elShape, pickEl, text, compact } from "./common.mjs";
import { callM } from "../safari.mjs";

export default function read(def, safari) {
  def("safari_snapshot", {
    core: true,
    description:
      "Visible interactive elements with stable refs ([e12]) plus headings, grouped by viewport position. diff=true: only changes since the last snapshot/action. text=true adds short text blocks. within=selector|ref limits to a region.",
    shape: {
      ...tabShape,
      diff: z.boolean().optional(),
      viewport_only: z.boolean().optional(),
      text: z.boolean().optional(),
      within: z.string().optional(),
      limit: z.number().int().optional().describe("default 150"),
      offset: z.number().int().optional(),
    },
  }, async (a) => {
    const within = a.within ? (/^e\d+$/.test(a.within) ? { ref: a.within } : { selector: a.within }) : undefined;
    const o = { viewport_only: a.viewport_only, text: a.text, within, limit: a.limit, offset: a.offset, diff: a.diff };
    const fn = `function(M){ var o = ${JSON.stringify(o)}; if (o.diff) o.prev = M.snap; return M.snapshot(o); }`;
    const { v } = await safari.run(a, fn);
    if (v.diff) return text(v.header + "\n" + (v.diff.length ? v.diff.join("\n") : "no changes since previous snapshot"));
    return text(v.header + "\n\n" + v.body);
  });

  def("safari_find", {
    core: true,
    description: "Find elements by text, label, role or selector → refs. Much cheaper than a snapshot.",
    shape: {
      ...tabShape,
      text: z.string().optional(),
      label: z.string().optional(),
      role: z.string().optional(),
      selector: z.string().optional(),
      limit: z.number().int().optional(),
    },
  }, async (a) => {
    const { v } = await safari.run(a, callM("find", { text: a.text, label: a.label, role: a.role, selector: a.selector, limit: a.limit }));
    return text(v.length ? v.join("\n") : "Nothing found");
  });

  def("safari_get_text", {
    core: true,
    description:
      "Page (or element) content as compact markdown or text. query='a|b' returns only matching lines with context; main=true skips nav/footer; paginate with offset.",
    shape: {
      ...tabShape,
      ...elShape,
      query: z.string().optional(),
      main: z.boolean().optional(),
      format: z.enum(["markdown", "text"]).optional(),
      links: z.boolean().optional().describe("include link URLs"),
      max_chars: z.number().int().optional().describe("default 12000"),
      offset: z.number().int().optional(),
    },
  }, async (a) => {
    const o = { target: pickEl(a), query: a.query, main: a.main, format: a.format, links: a.links, max_chars: a.max_chars, offset: a.offset };
    const { tab, v } = await safari.run(a, callM("read", o));
    let out = `${tab.title} — ${tab.url}\n\n${v.text}`;
    if (!a.query && v.total > v.offset + v.max) out += `\n\n… [${v.total - v.offset - v.max} more chars, call again with offset=${v.offset + v.max}]`;
    if (a.query) out += `\n\n[${v.matches}${v.capped ? "+" : ""} match(es) in ${v.total} chars]`;
    return text(out);
  });

  def("safari_get_html", {
    description: "HTML of the page or an element, cleaned (no scripts/styles/svg, key attributes only) unless raw=true.",
    shape: { ...tabShape, ...elShape, raw: z.boolean().optional(), max_chars: z.number().int().optional() },
  }, async (a) => {
    const { v } = await safari.run(a, callM("html", { target: pickEl(a), raw: a.raw }));
    return text(compact(v, a.max_chars ?? 20000));
  });
}
