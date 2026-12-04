// Interacting with the page. All actions are DOM events inside the page: Safari stays in the background.
import { z } from "zod";
import { readFile, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, resolve } from "node:path";
import { tabShape, elShape, elRefShape, pickEl, text, act } from "./common.mjs";

const J = JSON.stringify;
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json", ".html": "text/html", ".zip": "application/zip", ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };

const need = (a) => {
  const p = pickEl(a);
  if (!p) throw new Error("Specify the element: ref (from safari_snapshot/find), selector, text or label");
  return p;
};
const diffShape = { diff: z.boolean().optional() };

export default function actions(def, safari) {
  def("safari_click", {
    core: true,
    description: "Click an element. Waits for navigation; reports new tabs and what changed on the page.",
    shape: {
      ...tabShape, ...elShape, ...diffShape,
      double: z.boolean().optional(),
      button: z.enum(["left", "right"]).optional(),
      modifiers: z.array(z.enum(["cmd", "shift", "alt", "ctrl"])).optional(),
    },
  }, async (a) => text("clicked " + await act(safari, a, `function(M){ return M.click(${J(need(a))}, ${J({ double: a.double, button: a.button, modifiers: a.modifiers })}); }`, { diff: a.diff !== false })));

  def("safari_hover", {
    description: "Hover an element (JS mouse events: opens JS menus/tooltips; CSS :hover is not triggered).",
    shape: { ...tabShape, ...elShape, ...diffShape },
  }, async (a) => text("hovered " + await act(safari, a, `function(M){ return M.hover(${J(need(a))}); }`, { diff: a.diff !== false })));

  def("safari_type", {
    core: true,
    description: "Type into an input/textarea/contenteditable (React-safe). Clears first unless clear=false. submit=true presses Enter. keys=true sends per-key events (autocompletes).",
    shape: {
      ...tabShape, ...elShape, ...diffShape,
      value: z.string(),
      clear: z.boolean().optional(),
      submit: z.boolean().optional(),
      keys: z.boolean().optional(),
    },
  }, async (a) => text("typed into " + await act(safari, a, `function(M){ return M.type(${J(need(a))}, ${J({ value: a.value, clear: a.clear, submit: a.submit, keys: a.keys })}); }`, { diff: a.diff !== false })));

  def("safari_fill", {
    core: true,
    description: "Fill many fields in one call: [{label|ref|selector|text, value}]. Selects take option text, checkboxes true/false. submit=true submits after.",
    shape: {
      ...tabShape, ...diffShape,
      fields: z.array(z.object({
        ref: z.string().optional(), selector: z.string().optional(), label: z.string().optional(), text: z.string().optional(), index: z.number().int().optional(),
        value: z.union([z.string(), z.number(), z.boolean()]),
        keys: z.boolean().optional(),
      })).min(1),
      submit: z.boolean().optional(),
    },
  }, async (a) => {
    const r = await act(safari, a, `function(M){ return M.fill(${J(a.fields)}, ${J({ submit: a.submit })}).join('\\n'); }`, { diff: a.diff !== false });
    return text(r);
  });

  def("safari_select", {
    core: true,
    description: "Pick option(s) in a <select> or custom dropdown, or set a checkbox/radio/switch via checked.",
    shape: {
      ...tabShape, ...elShape, ...diffShape,
      option: z.union([z.string(), z.array(z.string())]).optional(),
      checked: z.boolean().optional(),
    },
  }, async (a) => text(await act(safari, a, `function(M){ return M.select(${J(need(a))}, ${J({ option: a.option, checked: a.checked })}); }`, { diff: a.diff !== false })));

  def("safari_press_key", {
    core: true,
    description:
      "Press a key in the focused (or given) element; default actions are emulated (Enter submits, Tab moves focus, Backspace edits, PageDown scrolls). real=true sends an OS keystroke and BRIEFLY BRINGS SAFARI FORWARD — last resort only.",
    shape: {
      ...tabShape, ...elShape, ...diffShape,
      key: z.string().describe("Enter, Escape, Tab, ArrowDown, Backspace, Space, a…"),
      modifiers: z.array(z.enum(["cmd", "shift", "alt", "ctrl"])).optional(),
      real: z.boolean().optional(),
    },
  }, async (a) => {
    if (a.real) {
      const codes = { enter: 36, return: 36, tab: 48, escape: 53, esc: 53, backspace: 51, delete: 117, arrowleft: 123, arrowright: 124, arrowdown: 125, arrowup: 126, space: 49, home: 115, end: 119, pageup: 116, pagedown: 121, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111 };
      const code = codes[a.key.toLowerCase()];
      // a multi-character name we do not know would otherwise be typed out letter by letter
      if (code === undefined && [...a.key].length !== 1) throw new Error(`Unknown key "${a.key}" for real=true. Known: ${Object.keys(codes).join(", ")} or a single character`);
      const mods = (a.modifiers || []).map((m) => ({ cmd: "command down", shift: "shift down", alt: "option down", ctrl: "control down" })[m]);
      const info = await safari.info(a, true);
      await safari.op("realKey", { t: { wid: info.wid, ti: info.ti }, code, key: a.key, mods });
      return text(`pressed (real) ${[...(a.modifiers || []), a.key].join("+")}; focus returned to the previous app`);
    }
    const el = pickEl(a);
    return text("key " + [...(a.modifiers || []), a.key].join("+") + " → " + await act(safari, a, `function(M){ return M.press(${J(a.key)}, ${J(a.modifiers || [])}, ${J(el)}); }`, { diff: a.diff !== false }));
  });

  def("safari_scroll", {
    core: true,
    description: "Scroll by dy px (default one screen), to top/bottom, or to an element. Finds the inner scroll container in SPAs. Element + dy scrolls inside that element.",
    shape: {
      ...tabShape, ...elShape,
      dy: z.number().optional(),
      dx: z.number().optional(),
      to: z.enum(["top", "bottom"]).optional(),
    },
  }, async (a) => {
    const { v } = await safari.run(a, `function(M){ return M.scroll(${J({ target: pickEl(a), dy: a.dy, dx: a.dx, to: a.to })}); }`, { mutate: true });
    return text("scroll " + v);
  });

  def("safari_drag", {
    description: "Drag one element onto another (HTML5 DnD + pointer moves).",
    shape: {
      ...tabShape,
      from: z.object(elRefShape),
      to: z.object(elRefShape),
      ...diffShape,
    },
  }, async (a) => text("dragged " + await act(safari, a, `function(M){ return M.drag(${J(a.from)}, ${J(a.to)}); }`, { diff: a.diff !== false })));

  def("safari_upload", {
    description: "Attach local files to a file input or drop zone (no system dialog). Default target: first file input.",
    shape: {
      ...tabShape, ...elShape,
      paths: z.array(z.string()).min(1),
    },
  }, async (a) => {
    const files = [];
    let total = 0;
    for (const p of a.paths) {
      const full = isAbsolute(p) ? p : resolve(p);
      const st = await stat(full);
      total += st.size;
      if (total > 20 * 1024 * 1024) throw new Error("Files are too large (limit 20 MB in total)");
      files.push({ name: basename(full), type: MIME[extname(full).toLowerCase()] || "application/octet-stream", b64: (await readFile(full)).toString("base64") });
    }
    const target = pickEl(a) || { selector: "input[type=file]" };
    return text(await act(safari, a, `function(M){ return M.upload(${J(target)}, ${J(files)}); }`, { timeoutMs: 60000 }));
  });
}
