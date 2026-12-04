// Unit tests for pure logic (no Safari needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { cropRect } from "../../src/screenshot.mjs";
import { sameUrl, buildCall, callM, RUNTIME_VERSION } from "../../src/safari.mjs";
import { wrapUserCode } from "../../src/tools/page.mjs";
import { compact, pickEl } from "../../src/tools/common.mjs";
import { selectTools } from "../../src/server.mjs";
import { explainOsaError } from "../../src/bridge.mjs";

test("cropRect: viewport is anchored bottom-right of the window image", () => {
  // 1280x800 CSS viewport at 2x inside a 2560x1760 window image (toolbar 160px tall)
  assert.deepEqual(cropRect({ imgW: 2560, imgH: 1760, iw: 1280, ih: 800, dpr: 2 }), { x: 0, y: 160, w: 2560, h: 1600 });
  // sidebar of 200 CSS px on the left
  assert.deepEqual(cropRect({ imgW: 2960, imgH: 1760, iw: 1280, ih: 800, dpr: 2 }), { x: 400, y: 160, w: 2560, h: 1600 });
});

test("cropRect: element rect is clipped to the viewport and scaled", () => {
  const r = cropRect({ imgW: 2560, imgH: 1760, iw: 1280, ih: 800, dpr: 2, rect: { x: 10, y: 20, w: 100, h: 50 } });
  assert.deepEqual(r, { x: 20, y: 200, w: 200, h: 100 });
  const clipped = cropRect({ imgW: 2560, imgH: 1760, iw: 1280, ih: 800, dpr: 2, rect: { x: -50, y: 780, w: 100, h: 100 } });
  assert.deepEqual(clipped, { x: 0, y: 160 + 1560, w: 100, h: 40 });
  assert.equal(cropRect({ imgW: 2560, imgH: 1760, iw: 1280, ih: 800, dpr: 2, rect: { x: 0, y: 900, w: 10, h: 10 } }), null);
});

test("sameUrl ignores trivial differences", () => {
  assert.ok(sameUrl("https://Example.com/a/", "https://example.com/a"));
  assert.ok(sameUrl("https://example.com/%D0%BF", "https://example.com/п"));
  assert.ok(!sameUrl("https://example.com/a", "https://example.com/b"));
  assert.ok(!sameUrl("https://example.com/?q=1", "https://example.com/?q=2"));
});

test("wrapUserCode: expressions, bodies, functions, await, comments", async () => {
  const run = async (code) => {
    const src = wrapUserCode(code);
    const fn = new vm.Script("(" + src + ")").runInNewContext({ document: { title: "T", links: [{ href: "a" }, { href: "b" }] } });
    return JSON.parse(JSON.stringify(await fn({})));
  };
  assert.equal(await run("document.title"), "T");
  assert.equal(await run("document.title // the title"), "T");
  assert.equal(await run("const a = 1; return a + 1"), 2);
  assert.equal(await run("() => 5"), 5);
  assert.equal(await run("async () => 6"), 6);
  assert.equal(await run("(() => { return 1 })()"), 1);
  assert.deepEqual(await run("[1, 2].map(x => { return x * 2 })"), [2, 4]);
  assert.deepEqual(await run("[...document.links].map(a => a.href);"), ["a", "b"]);
  assert.equal(await run("await Promise.resolve(7)"), 7);
  assert.equal(await run("const v = await Promise.resolve(8); return v"), 8);
  assert.equal(await run("function () { return 9 }"), 9);
});

test("buildCall produces valid JS in both modes", () => {
  const fn = callM("snapshot", { limit: 5 });
  assert.equal(fn, 'function(M){ return M.snapshot({"limit":5}); }');
  for (const withRt of [false, true]) {
    const code = buildCall("q1", fn, withRt);
    assert.doesNotThrow(() => new vm.Script(code), `withRt=${withRt}`);
    assert.ok(code.includes(RUNTIME_VERSION));
  }
});

test("runtime source is a single function expression", () => {
  const src = readFileSync(new URL("../../src/page/runtime.js", import.meta.url), "utf8");
  const fn = new vm.Script("(" + src + "\n)").runInNewContext({});
  assert.equal(typeof fn, "function");
  assert.match(RUNTIME_VERSION, /^r[0-9a-z-]+$/);
});

test("compact output truncates and avoids pretty JSON", () => {
  assert.equal(compact({ a: 1, b: [1, 2] }), '{"a":1,"b":[1,2]}');
  assert.equal(compact(undefined), "undefined");
  const long = compact("x".repeat(50), 10);
  assert.match(long, /^x{10}\n… \[truncated, 50 chars total\]$/);
});

test("pickEl keeps only element fields", () => {
  assert.deepEqual(pickEl({ ref: "e1", window_id: 3, value: "x" }), { ref: "e1" });
  assert.equal(pickEl({ window_id: 3 }), null);
});

test("selectTools profiles", () => {
  const all = [{ name: "safari_a", core: true }, { name: "safari_b" }, { name: "safari_batch", core: true }];
  assert.equal(selectTools(all, undefined).length, 3);
  assert.deepEqual(selectTools(all, "core").map((t) => t.name), ["safari_a", "safari_batch"]);
  assert.deepEqual(selectTools(all, "b").map((t) => t.name), ["safari_b", "safari_batch"]);
});

test("explainOsaError gives actionable hints", () => {
  assert.match(explainOsaError("execution error: Not authorized to send Apple events to Safari. (-1743)"), /Automation/);
  assert.match(explainOsaError("You must enable 'Allow JavaScript from Apple Events'"), /Develop menu/);
  assert.equal(explainOsaError("other"), "other");
});
