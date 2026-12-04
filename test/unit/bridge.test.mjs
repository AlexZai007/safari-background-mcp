// Bridge process management, using a fake JXA script (needs macOS osascript, but not Safari).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Bridge } from "../../src/bridge.mjs";

const script = fileURLToPath(new URL("./fixtures/fake-bridge.js", import.meta.url));
const skip = process.platform !== "darwin" && "macOS only";

test("bridge: round-trips, keeps order, survives errors, restarts after timeout", { skip }, async () => {
  const b = new Bridge({ script, timeoutMs: 5000 });
  try {
    assert.deepEqual(await b.call("echo", { x: 1 }), { x: 1 });
    assert.equal(await b.call("unicode"), "привет ✓");
    // concurrent calls resolve in order
    const rs = await Promise.all([1, 2, 3, 4, 5].map((n) => b.call("echo", { n })));
    assert.deepEqual(rs.map((r) => r.n), [1, 2, 3, 4, 5]);
    await assert.rejects(b.call("fail"), /boom/);
    assert.deepEqual(await b.call("echo", { after: "error" }), { after: "error" });
    // a hung call is killed and the next call transparently starts a new process
    await assert.rejects(b.call("sleep", { s: 3 }, { timeoutMs: 300 }), /did not answer/);
    assert.deepEqual(await b.call("echo", { again: true }), { again: true });
  } finally {
    b.kill();
  }
});

test("bridge: is fast once warm", { skip }, async () => {
  const b = new Bridge({ script });
  try {
    await b.call("echo", {});
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) await b.call("echo", { i });
    const per = (performance.now() - t0) / 50;
    assert.ok(per < 20, `avg ${per.toFixed(1)} ms per call`);
  } finally {
    b.kill();
  }
});

test("real bridge: large multi-byte payloads survive chunked reads", { skip }, async () => {
  // src/jxa/bridge.js `echo` op never touches Safari
  const b = new Bridge();
  try {
    const big = "привет ✓ 🚀 ".repeat(30000); // ~400 KB of UTF-8, guaranteed to split characters across reads
    const r = await b.call("echo", { big });
    assert.equal(r.big, big);
    assert.deepEqual(await b.call("echo", { after: "ок" }), { after: "ок" });
  } finally {
    b.kill();
  }
});
