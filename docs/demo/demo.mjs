// README demo: an agent fills a sign-up form in real Safari, in the background.
//   node docs/demo/demo.mjs                 pretty terminal output (used for the terminal GIF)
//   node docs/demo/demo.mjs --frames <dir>  also saves a Safari screenshot after every step
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "../../test/client.mjs";
import { focusWatchdog } from "../../test/e2e/helpers.mjs";

const fi = process.argv.indexOf("--frames");
const framesDir = fi > 0 ? process.argv[fi + 1] : null;
const PORT = 4173;

const html = await readFile(fileURLToPath(new URL("./index.html", import.meta.url)));
const srv = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html); });
await new Promise((r) => srv.listen(PORT, "127.0.0.1", r));

const c = { dim: "\x1b[2m", b: "\x1b[1m", cyan: "\x1b[36m", green: "\x1b[32m", mag: "\x1b[35m", yel: "\x1b[33m", red: "\x1b[31m", r: "\x1b[0m" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = focusWatchdog();
const mcp = await connect({
  SAFARI_MCP_AGENT_WINDOW: "1",
  SAFARI_MCP_STATE: join(tmpdir(), `safari-mcp-demo-${process.pid}.json`),
});

let frame = 0, toolMs = 0, calls = 0;
async function shot() {
  if (!framesDir) return;
  const r = await mcp.call("screenshot", { selector: "main", padding: 44, format: "png", max_width: 2000 });
  const img = r.content.find((x) => x.type === "image");
  if (img) await writeFile(join(framesDir, `${String(frame++).padStart(2, "0")}.png`), Buffer.from(img.data, "base64"));
}

async function step(tool, args, { maxLines = 14 } = {}) {
  const a = JSON.stringify(args);
  process.stdout.write(`${c.mag}❯${c.r} ${c.b}${c.cyan}safari_${tool}${c.r} ${c.dim}${a.length > 90 ? a.slice(0, 87) + "…" : a}${c.r}\n`);
  const t0 = Date.now();
  const r = await mcp.call(tool, args);
  const ms = Date.now() - t0;
  toolMs += ms; calls++;
  // collapse long runs of removed lines into one summary line
  const lines = [];
  for (const l of r.text.split("\n")) {
    const last = lines[lines.length - 1];
    if (l.startsWith("- ") && last?.removed) last.n++;
    else lines.push(l.startsWith("- ") ? { removed: true, n: 1, first: l } : l);
  }
  for (let i = 0; i < lines.length; i++) if (lines[i].removed) lines[i] = lines[i].n > 2 ? `- ${lines[i].n} elements gone (the form was replaced)` : lines[i].first;
  const shown = lines.slice(0, maxLines);
  for (const l of shown) console.log(`  ${l.startsWith("✓") || l.startsWith("+") ? c.green : l.startsWith("- ") ? c.red : l.startsWith("~ ") ? c.yel : ""}${l}${c.r}`);
  if (lines.length > maxLines) console.log(`  ${c.dim}… ${lines.length - maxLines} more lines${c.r}`);
  console.log(`  ${c.dim}${ms} ms${c.r}\n`);
  await shot();
  if (!framesDir) await sleep(700);
  return r;
}

if (framesDir) await mkdir(framesDir, { recursive: true });
console.log(`${c.dim}# an agent signs up on a web page — Safari stays in the background${c.r}\n`);

await step("new_tab", { url: `http://localhost:${PORT}/${framesDir ? "?scale=3" : ""}` });
await step("snapshot", {});
await step("fill", { fields: [
  { label: "Full name", value: "Jane Appleseed" },
  { label: "Work email", value: "jane@orbit.dev" },
  { label: "Team size", value: "11–50" },
  { label: "What will you build?", value: "An internal dashboard for our support team." },
] });
await step("select", { ref: "e6", checked: true });
await step("select", { ref: "e8", checked: true });
await step("click", { text: "Request access", role: "button" });
await step("get_text", { query: "email" });

watchdog.stop();
const stole = watchdog.transitions.slice(1).some((x) => x.id === "com.apple.Safari");
await mcp.call("close_tab", { agent_window: true });
await mcp.close();
srv.close();

console.log(stole
  ? `${c.yel}! Safari came to the front during the run${c.r}`
  : `${c.green}✓ ${calls} calls, ${(toolMs / 1000).toFixed(1)} s of Safari work — Safari never came to the front, your tabs untouched${c.r}`);
process.exit(0);
