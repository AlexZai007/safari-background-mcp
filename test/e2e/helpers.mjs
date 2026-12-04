// E2E helpers: local fixture server, MCP client, and a focus watchdog.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "../client.mjs";

const FIX = fileURLToPath(new URL("./fixtures/", import.meta.url));

export async function startFixtures() {
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/api/echo") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ x: u.searchParams.get("x") }));
    }
    if (u.pathname === "/slow") {
      const ms = Number(u.searchParams.get("ms") || 1500);
      await new Promise((r) => setTimeout(r, ms));
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><title>Slow page</title><h1>Slow done</h1>`);
    }
    try {
      const file = join(FIX, u.pathname === "/" ? "app.html" : u.pathname.replace(/^\/+/, ""));
      if (!file.startsWith(FIX)) throw new Error("bad path");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": { ".html": "text/html; charset=utf-8", ".txt": "text/plain" }[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, close: () => new Promise((r) => srv.close(r)) };
}

// Samples the frontmost app every 50 ms and records transitions with timestamps.
export function focusWatchdog() {
  const script = `ObjC.import('AppKit');
function run(){ const out=$.NSFileHandle.fileHandleWithStandardOutput; let last='';
  for(;;){ $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
    const a=$.NSWorkspace.sharedWorkspace.frontmostApplication; const id=a.isNil()?'':a.bundleIdentifier.js;
    if (id!==last) { last=id; out.writeData($(id+'\\n').dataUsingEncoding($.NSUTF8StringEncoding)); } } }`;
  const p = spawn("osascript", ["-l", "JavaScript", "-e", script], { stdio: ["ignore", "pipe", "ignore"] });
  const transitions = []; // {t, id}
  let buf = "";
  p.stdout.setEncoding("utf8");
  p.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      transitions.push({ t: Date.now(), id: buf.slice(0, i) });
      buf = buf.slice(i + 1);
    }
  });
  return { transitions, stop: () => p.kill() };
}

// Transitions into Safari that happened during (or within 400 ms after) one of our tool calls.
export function focusSteals(transitions, calls) {
  const out = [];
  for (let i = 1; i < transitions.length; i++) {
    const tr = transitions[i];
    if (tr.id !== "com.apple.Safari" || transitions[i - 1].id === "com.apple.Safari") continue;
    const c = calls.find((c) => tr.t >= c.start && tr.t <= c.end + 400);
    if (c) out.push(`${c.name} → Safari became frontmost (was ${transitions[i - 1].id})`);
  }
  return out;
}

export async function startMcp(extraEnv = {}) {
  // isolated agent-window state so tests never reuse (or close) the user's agent window
  const state = join(tmpdir(), `safari-mcp-test-${process.pid}-${Date.now()}.json`);
  // the main suite uses a separate window so it never clutters the user's windows
  return connect({ SAFARI_MCP_STATE: state, SAFARI_MCP_AGENT_WINDOW: "1", ...extraEnv });
}
