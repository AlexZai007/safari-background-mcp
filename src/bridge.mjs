// Node side of the JXA bridge: one long-lived osascript process, a request queue, timeouts and auto-restart.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BRIDGE_JS = fileURLToPath(new URL("./jxa/bridge.js", import.meta.url));

export class BridgeError extends Error {}

export function explainOsaError(msg) {
  if (/-1743|not allowed|Not authorized/i.test(msg))
    return "No permission to control Safari: System Settings → Privacy & Security → Automation → allow Safari for your terminal / Claude app. " + msg;
  if (/JavaScript.*Apple Events|AppleEvent.*JavaScript|Allow JavaScript from Apple Events/i.test(msg))
    return "Safari has 'Allow JavaScript from Apple Events' turned off (Safari → Settings → Advanced → Show features for web developers, then Develop menu → Allow JavaScript from Apple Events). " + msg;
  return msg;
}

export class Bridge {
  constructor({ timeoutMs = 30000, script = BRIDGE_JS } = {}) {
    this.timeoutMs = timeoutMs;
    this.script = script;
    this.proc = null;
    this.ready = null;
    this.seq = 0;
    this.pending = new Map();
    this.chain = Promise.resolve();
  }

  start() {
    if (this.proc) return this.ready;
    const p = spawn("osascript", ["-l", "JavaScript", this.script], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc = p;
    let buf = "";
    let stderr = "";
    // ready handlers are per process: a killed process must not reject its successor's startup
    let readyResolve, readyReject;
    this.ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    this.ready.catch(() => {});
    // requests belong to the process they were written to
    const pending = (this.pending = new Map());
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.ready) { readyResolve(); continue; }
        const h = pending.get(m.id);
        if (!h) continue;
        pending.delete(m.id);
        clearTimeout(h.timer);
        if (m.ok) h.resolve(m.r);
        else h.reject(new BridgeError(explainOsaError(m.e)));
      }
    });
    p.stderr.setEncoding("utf8");
    p.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
    p.on("exit", (code) => {
      const err = new BridgeError(explainOsaError(`osascript bridge exited (code ${code}). ${stderr.trim()}`));
      if (this.proc === p) { this.proc = null; this.ready = null; }
      readyReject(err);
      for (const [, h] of pending) { clearTimeout(h.timer); h.reject(err); }
      pending.clear();
    });
    p.stdin.on("error", () => {});
    p.on("error", (e) => { // spawn failure (e.g. osascript missing)
      if (this.proc === p) { this.proc = null; this.ready = null; }
      readyReject(new BridgeError("Cannot start osascript: " + e.message));
      for (const [, h] of pending) { clearTimeout(h.timer); h.reject(e); }
      pending.clear();
    });
    return this.ready;
  }

  // Requests run strictly one at a time (JXA is single-threaded), each with its own timeout.
  call(op, a = {}, { timeoutMs } = {}) {
    const run = async () => {
      this.start();
      const ready = this.ready;
      let startTimer;
      await Promise.race([
        ready,
        new Promise((_, reject) => { startTimer = setTimeout(() => { this.kill(); reject(new BridgeError("osascript bridge did not start within 10 s")); }, 10000); }),
      ]).finally(() => clearTimeout(startTimer));
      const proc = this.proc;
      if (!proc) throw new BridgeError("osascript bridge is not running");
      const id = ++this.seq;
      const t = timeoutMs ?? this.timeoutMs;
      const pending = this.pending;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          // a hung bridge (e.g. a modal dialog in the page) is killed; the next call starts a fresh one.
          // Only kill the process this request was sent to, never a successor.
          if (this.proc === proc) this.kill();
          reject(new BridgeError(`Safari did not answer within ${t} ms (op ${op}). A native dialog may be open or the page is hung.`));
        }, t);
        pending.set(id, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ id, op, a }) + "\n");
      });
    };
    const res = this.chain.then(run, run);
    this.chain = res.catch(() => {});
    return res;
  }

  kill() {
    const p = this.proc;
    this.proc = null;
    this.ready = null;
    if (p) { try { p.stdin.end(); } catch {} try { p.kill("SIGKILL"); } catch {} }
  }
}
