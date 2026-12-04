// Screenshots without bringing Safari to the front: `screencapture -l <windowId>` captures a window
// even when it is covered by other apps. The image is cropped to the web viewport (or an element)
// and downscaled, which keeps the token cost of an image small.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const exec = promisify(execFile);

// Pure geometry: where the web viewport sits inside the captured window image.
// Safari draws toolbars above (and an optional sidebar to the left of) the page, so the viewport
// is anchored to the bottom-right corner of the window image.
export function cropRect({ imgW, imgH, iw, ih, dpr, rect = null }) {
  const vw = Math.round(iw * dpr), vh = Math.round(ih * dpr);
  const left = Math.max(0, imgW - vw), top = Math.max(0, imgH - vh);
  if (!rect) return { x: left, y: top, w: Math.min(vw, imgW), h: Math.min(vh, imgH) };
  // clip the element rect (CSS px, viewport coords) to the viewport
  const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
  const x1 = Math.min(iw, rect.x + rect.w), y1 = Math.min(ih, rect.y + rect.h);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return {
    x: left + Math.round(x0 * dpr),
    y: top + Math.round(y0 * dpr),
    w: Math.max(1, Math.round((x1 - x0) * dpr)),
    h: Math.max(1, Math.round((y1 - y0) * dpr)),
  };
}

async function dims(file) {
  const { stdout } = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
  const w = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]);
  const h = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]);
  return { w, h };
}

// geom: {iw, ih, dpr, r} from the page (null for a full-window shot)
export async function captureWindow(wid, { geom = null, maxWidth = 1024, format = "jpeg", quality = 60 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "safari-mcp-"));
  const raw = join(dir, "raw.png");
  const out = join(dir, format === "png" ? "out.png" : "out.jpg");
  try {
    try {
      await exec("screencapture", ["-x", "-o", "-t", "png", "-l", String(wid), raw]);
    } catch (e) {
      const msg = String(e.stderr || e.message);
      if (/could not create image/i.test(msg))
        throw new Error("macOS could not capture the Safari window: it is minimized, or on another Space / in full-screen (windows on inactive Spaces are not rendered). Move the agent window to the current desktop, or use safari_snapshot/get_text.");
      throw new Error("screencapture failed. Grant Screen Recording permission to your terminal / Claude app (System Settings → Privacy & Security). " + msg);
    }
    const { w, h } = await dims(raw);
    if (!w || !h) throw new Error("screencapture produced an empty image (is the window minimized?)");
    let src = raw;
    let cw = w;
    if (geom) {
      const c = cropRect({ imgW: w, imgH: h, iw: geom.iw, ih: geom.ih, dpr: geom.dpr, rect: geom.r });
      if (!c) throw new Error("The element is outside the visible viewport");
      // sips computes resample factors from the source size, so crop and resize must be separate passes
      src = join(dir, "crop.png");
      await exec("sips", ["-c", String(c.h), String(c.w), "--cropOffset", String(c.y), String(c.x), raw, "--out", src]);
      cw = c.w;
    }
    const args = [];
    if (cw > maxWidth) args.push("--resampleWidth", String(maxWidth));
    args.push("-s", "format", format === "png" ? "png" : "jpeg");
    if (format !== "png") args.push("-s", "formatOptions", String(quality));
    await exec("sips", [...args, src, "--out", out]);
    const data = (await readFile(out)).toString("base64");
    const final = await dims(out);
    return { data, mimeType: format === "png" ? "image/png" : "image/jpeg", width: final.w, height: final.h };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
