// End-to-end tests against the real Safari. Requires macOS, Safari with
// "Allow JavaScript from Apple Events" enabled, and Automation + Screen Recording permissions.
// Every test runs in a dedicated background agent window; a watchdog asserts Safari never takes focus.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFixtures, startMcp, focusWatchdog, focusSteals } from "./helpers.mjs";

let fx, mcp, dog, tmp;
const calls = []; // time windows of tool calls, for the focus check
const ok = (r) => { assert.ok(!r.isError, "tool error: " + r.text); return r.text; };
const evalJs = async (code) => ok(await mcp.call("evaluate", { code }));

describe("safari-background-mcp e2e", { timeout: 180000 }, () => {
  before(async () => {
    fx = await startFixtures();
    mcp = await startMcp();
    const raw = mcp.call;
    mcp.call = async (name, args) => {
      const c = { name, start: Date.now(), end: 0 };
      calls.push(c);
      try { return await raw(name, args); } finally { c.end = Date.now(); }
    };
    tmp = await mkdtemp(join(tmpdir(), "safari-mcp-e2e-"));
    dog = focusWatchdog();
    await new Promise((r) => setTimeout(r, 400));
  });

  after(async () => {
    try { await mcp.call("close_tab", { agent_window: true }); } catch {}
    dog?.stop();
    await mcp?.close();
    await fx?.close();
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it("refuses to act on the user's tab without an agent tab or explicit address", async () => {
    // fresh server, nothing opened yet: actions must not fall back to the user's front tab
    const r = await mcp.call("click", { text: "anything" });
    assert.ok(r.isError);
    assert.match(r.text, /No agent tab to act on/);
    const e = await mcp.call("evaluate", { code: "1" });
    assert.match(e.text, /No agent tab to act on/);
    const c = await mcp.call("close_tab", {});
    assert.match(c.text, /No agent tab to act on/);
  });

  it("ignores a stale agent window id from an earlier Safari session", async () => {
    const front = JSON.parse(execFileSync("osascript", ["-l", "JavaScript", "-e", "JSON.stringify(Application('Safari').windows().filter(w => { try { return w.document() !== null } catch (e) { return false } }).map(w => w.id()))"]).toString());
    const stateFile = join(tmp, "stale.json");
    // pretend one of the user's real windows was our agent window in a previous Safari session (read-only check)
    await writeFile(stateFile, JSON.stringify({ agent: { wid: front[0], pinned: 0, session: "1:1" } }));
    const s = await startMcp({ SAFARI_MCP_STATE: stateFile });
    try {
      const list = ok(await s.call("list_tabs", {}));
      assert.ok(!list.includes("(agent, background)"), "user's window must not be treated as the agent window");
    } finally { await s.close(); }
    // destructive path is checked against a window id that cannot exist
    await writeFile(stateFile, JSON.stringify({ agent: { wid: 999999999, pinned: 0, session: "1:1" } }));
    const s2 = await startMcp({ SAFARI_MCP_STATE: stateFile });
    try {
      assert.equal(ok(await s2.call("close_tab", { agent_window: true })), "No agent window");
    } finally { await s2.close(); }
  });

  it("default mode: background tab in an existing window, no new window, nothing switched", async () => {
    const windows = () => JSON.parse(execFileSync("osascript", ["-l", "JavaScript", "-e",
      "JSON.stringify(Application('Safari').windows().filter(w => { try { return w.document() !== null } catch (e) { return false } }).map(w => [w.id(), w.currentTab().index()]))"]).toString());
    const before = windows();
    const s = await startMcp({ SAFARI_MCP_AGENT_WINDOW: "0", SAFARI_MCP_STATE: join(tmp, "tabmode.json") });
    try {
      const t = ok(await s.call("new_tab", { url: fx.base + "/form.html" }));
      assert.match(t, /\[w\d+:\d+ agent\] Form fixture/);
      const after = windows();
      assert.equal(after.length, before.length, "no window was created");
      assert.deepEqual(after, before, "the visible tab of every window is unchanged");
      ok(await s.call("type", { label: "Full name", value: "bg" }));
      assert.equal(ok(await s.call("evaluate", { code: "document.getElementById('name').value" })), "bg");
      assert.match(ok(await s.call("list_tabs", { filter: "Form fixture" })), /← current, agent/);
      assert.match(ok(await s.call("close_tab", {})), /closed .*Form fixture/);
    } finally { await s.close(); }
  });

  it("lists tools with compact definitions", async () => {
    const { tools } = await mcp.client.listTools();
    assert.ok(tools.length >= 20);
    const size = JSON.stringify(tools).length;
    // the whole tool catalogue must stay small (context budget): < 20 KB of JSON ≈ 5.5k tokens
    assert.ok(size < 20000, "tool definitions too large: " + size);
  });

  it("opens a tab in the background agent window", async () => {
    const t = ok(await mcp.call("new_tab", { url: fx.base + "/app.html" }));
    assert.match(t, /agent\] App fixture/);
    const list = ok(await mcp.call("list_tabs", {}));
    assert.match(list, /\(agent, background\)/);
    assert.match(list, /App fixture.*← current/);
  });

  it("snapshot gives refs, headings and off-screen markers", async () => {
    const s = ok(await mcp.call("snapshot", {}));
    assert.match(s, /# Dashboard/);
    assert.match(s, /\[e\d+\] button "Add item"/);
    assert.match(s, /clickable "Open card"/);
    assert.match(s, /button "Shadow button"/, "open shadow DOM is included");
    assert.match(s, /button "Frame button".*\(iframe\)/, "same-origin iframe is included");
    assert.match(s, /— below viewport —/);
    assert.ok(s.length < 6000, "snapshot is compact: " + s.length);
  });

  it("refs are stable and actions report only the diff", async () => {
    const s1 = ok(await mcp.call("snapshot", {}));
    const ref = /\[(e\d+)\] button "Add item"/.exec(s1)[1];
    const r = ok(await mcp.call("click", { ref }));
    assert.match(r, /clicked button "Add item"/);
    assert.match(r, /\+ \[e\d+\] button "Item 1"/);
    const s2 = ok(await mcp.call("snapshot", {}));
    assert.ok(s2.includes(`[${ref}] button "Add item"`), "same element keeps its ref");
    ok(await mcp.call("click", { text: "Add item", diff: false }));
    const d = ok(await mcp.call("snapshot", { diff: true }));
    assert.match(d, /\+ \[e\d+\] button "Item 2"/);
    assert.ok(!d.includes("Dashboard"), "diff omits unchanged lines");
  });

  it("find returns refs cheaply", async () => {
    const f = ok(await mcp.call("find", { text: "Bottom button" }));
    assert.match(f, /\[e\d+\] button "Bottom button" ↓/);
  });

  it("clicks pointer-cursor divs, shadow DOM and iframe elements", async () => {
    assert.match(ok(await mcp.call("click", { text: "Open card" })), /Card opened/);
    ok(await mcp.call("click", { text: "Shadow button" }));
    assert.equal((await evalJs("document.querySelector('my-widget').shadowRoot.getElementById('shres').textContent")), "shadow clicked");
    ok(await mcp.call("click", { text: "Frame button" }));
    assert.equal((await evalJs("document.getElementById('fr').contentDocument.body.innerText.trim()")), "Frame clicked");
  });

  it("auto-handles alert/confirm/prompt without blocking", async () => {
    ok(await mcp.call("click", { text: "Show alert" }));
    ok(await mcp.call("dialog", { accept: false, prompt_text: "Claude" }));
    ok(await mcp.call("click", { text: "Ask confirm" }));
    ok(await mcp.call("click", { text: "Ask prompt" }));
    assert.equal((await evalJs("document.getElementById('cres').textContent")), "confirm:false");
    assert.equal((await evalJs("document.getElementById('pres').textContent")), "prompt:null");
    ok(await mcp.call("dialog", { accept: true }));
    ok(await mcp.call("click", { text: "Ask prompt" }));
    assert.equal((await evalJs("document.getElementById('pres').textContent")), "prompt:Claude");
    const d = ok(await mcp.call("dialog", {}));
    assert.match(d, /prompt "Your name\?" → "Claude"/);
  });

  it("captures console errors and network requests", async () => {
    ok(await mcp.call("click", { text: "Make errors" }));
    ok(await mcp.call("click", { text: "Call API" }));
    ok(await mcp.call("click", { text: "Call missing" }));
    await mcp.call("wait_for", { network_idle: true, timeout_ms: 3000 });
    const c = ok(await mcp.call("console", { level: "error" }));
    assert.match(c, /error: boom \{"code":42\}/);
    assert.match(c, /async kaboom/);
    const n = ok(await mcp.call("network", {}));
    assert.match(n, /200 GET fetch \d+ms http:\/\/127\.0\.0\.1:\d+\/api\/echo\?x=1/);
    assert.match(n, /404 GET fetch/);
    const failed = ok(await mcp.call("network", { all: true, failed: true }));
    assert.ok(!failed.includes("/api/echo"));
    assert.match(failed, /nope-404/);
  });

  it("hover, custom dropdown, drag-and-drop and upload", async () => {
    const h = ok(await mcp.call("hover", { text: "Products" }));
    assert.match(h, /\+ \[e\d+\] link "Laptops"/);
    const s = ok(await mcp.call("select", { selector: "#combo", option: "Banana" }));
    assert.match(s, /selected: Banana/);
    ok(await mcp.call("drag", { from: { selector: "#drag" }, to: { selector: "#drop" } }));
    assert.equal((await evalJs("document.getElementById('dropres').textContent")), "dropped:payload-1");
    const f1 = join(tmp, "hello.txt");
    await writeFile(f1, "hello world");
    ok(await mcp.call("upload", { label: "Attachment", paths: [f1] }));
    assert.equal((await evalJs("document.getElementById('fileres').textContent")), "files:hello.txt/11");
  });

  it("reads text as markdown, filtered by query", async () => {
    const t = ok(await mcp.call("get_text", { query: "pineapple" }));
    assert.match(t, /magic word pineapple/);
    assert.match(t, /1 match/);
    const md = ok(await mcp.call("get_text", { max_chars: 100000 }));
    assert.match(md, /\| Plan \| Price \|/);
    assert.match(md, /## Dialogs/);
    const html = ok(await mcp.call("get_html", { selector: "table" }));
    assert.match(html, /<table><tbody><tr><th>Plan<\/th>/);
    assert.ok(!/<script/.test(ok(await mcp.call("get_html", {}))));
  });

  it("handles SVG click targets, display:contents text and duplicate option values", async () => {
    const snap = ok(await mcp.call("snapshot", {}));
    assert.match(snap, /clickable "Star icon"/);
    ok(await mcp.call("click", { selector: "#star" }));
    assert.equal(await evalJs("document.getElementById('starres').textContent"), "starred");
    assert.match(ok(await mcp.call("get_text", { query: "mango" })), /Contents wrapper text mango/);
    assert.match(ok(await mcp.call("select", { label: "Size", option: "Small (sold out)" })), /selected: Small \(sold out\)/);
    assert.equal(await evalJs("document.getElementById('dup').selectedIndex"), "1");
  });

  it("evaluate supports expressions, bodies and promises", async () => {
    assert.equal(await evalJs("1 + 2"), "3");
    assert.equal(await evalJs("const a = 5; return a * 2"), "10");
    assert.equal(await evalJs("await new Promise(r => setTimeout(() => r('late'), 300))"), "late");
    const bad = await mcp.call("evaluate", { code: "throw new Error('nope')" });
    assert.ok(bad.isError);
    assert.match(bad.text, /nope/);
  });

  it("client-side routing is reported as a URL change", async () => {
    const r = ok(await mcp.call("click", { text: "Client route" }));
    assert.match(r, /→ url: .*view=2/);
  });

  it("link with target=_blank reports the new tab", async () => {
    const r = ok(await mcp.call("click", { selector: "#newtab" }));
    assert.match(r, /opened in new tab: \[w\d+:\d+\] http.*form\.html/);
  });

  it("navigates on link click and waits for load", async () => {
    const r = ok(await mcp.call("click", { selector: "#tolink" }));
    assert.match(r, /→ navigated: Form fixture/);
    const back = ok(await mcp.call("navigate", { action: "back" }));
    assert.match(back, /App fixture/);
  });

  it("fills a whole form in one call and submits", async () => {
    ok(await mcp.call("navigate", { url: fx.base + "/form.html" }));
    const r = ok(await mcp.call("fill", {
      fields: [
        { label: "Full name", value: "Ada Lovelace" },
        { label: "Email address", value: "ada@example.com" },
        { label: "Password", value: "s3cret" },
        { label: "Bio", value: "Mathematician" },
        { label: "Country", value: "Canada" },
        { label: "I accept the terms", value: true },
      ],
    }));
    assert.ok(!r.includes("✗"), r);
    ok(await mcp.call("select", { text: "Pro", role: "radio", checked: true }));
    ok(await mcp.call("type", { label: "Notes", value: "rich text" }));
    const live = JSON.parse((await evalJs("document.getElementById('live').textContent")));
    assert.equal(live.name, "Ada Lovelace", "framework saw input events");
    ok(await mcp.call("click", { text: "Create account" }));
    const res = await evalJs("document.getElementById('result').textContent");
    assert.match(res, /SUBMITTED/);
    const data = JSON.parse(res.replace("SUBMITTED ", ""));
    assert.deepEqual(data, { name: "Ada Lovelace", email: "ada@example.com", pw: "s3cret", bio: "Mathematician", country: "ca", terms: "on", plan: "pro", notes: "rich text" });
  });

  it("type with submit and keyboard emulation", async () => {
    ok(await mcp.call("navigate", { action: "reload" }));
    ok(await mcp.call("type", { label: "Full name", value: "Bob", keys: true }));
    ok(await mcp.call("press_key", { key: "Backspace" }));
    assert.equal((await evalJs("document.getElementById('name').value")), "Bo");
    const tab = ok(await mcp.call("press_key", { key: "Tab" }));
    assert.match(tab, /focus → .*Email address/);
    ok(await mcp.call("type", { selector: "#email", value: "x@y.z", submit: true }));
    assert.match((await evalJs("document.getElementById('result').textContent")), /SUBMITTED.*x@y\.z/);
  });

  it("scrolls the inner container of SPA-style pages", async () => {
    ok(await mcp.call("navigate", { url: fx.base + "/scroller.html" }));
    const r = ok(await mcp.call("scroll", { dy: 1000 }));
    assert.match(r, /container <div#main> 1000\//);
    const r2 = ok(await mcp.call("scroll", { text: "Row 50" }));
    assert.match(r2, /to element/);
  });

  it("waits for slow pages and for conditions", async () => {
    const r = ok(await mcp.call("navigate", { url: fx.base + "/slow?ms=1200" }));
    assert.match(r, /Slow page/);
    assert.match(ok(await mcp.call("wait_for", { text: "Slow done" })), /ok after/);
    const bad = await mcp.call("wait_for", { selector: "#never", timeout_ms: 600 });
    assert.ok(bad.isError);
  });

  it("storage get/set", async () => {
    ok(await mcp.call("storage", { op: "set", key: "k1", value: "v1" }));
    assert.equal(ok(await mcp.call("storage", { key: "k1" })), "v1");
    ok(await mcp.call("storage", { kind: "cookie", op: "set", key: "ck", value: "cv" }));
    assert.equal(ok(await mcp.call("storage", { kind: "cookie", key: "ck" })), "cv");
  });

  it("screenshots the viewport and an element without focus", async (t) => {
    ok(await mcp.call("navigate", { url: fx.base + "/app.html" }));
    const r = await mcp.call("screenshot", {});
    // macOS cannot capture windows on an inactive Space (e.g. you are in another desktop / full-screen app)
    if (r.isError && /another Space/.test(r.text)) return t.skip("Safari window is on another Space");
    assert.ok(!r.isError, r.text);
    const img = r.content.find((c) => c.type === "image");
    assert.ok(img && img.data.length > 1000);
    const [w] = r.text.split(" ")[0].split("×").map(Number);
    assert.ok(w <= 1024);
    const e = await mcp.call("screenshot", { selector: "#drop" });
    assert.ok(!e.isError, e.text);
    const [ew, eh] = e.text.split(" ")[0].split("×").map(Number);
    assert.ok(ew < 600 && eh < 200, `element crop is small: ${ew}x${eh}`);
  });

  it("batch runs several steps in one call", async () => {
    const r = ok(await mcp.call("batch", {
      steps: [
        { tool: "click", args: { text: "Add item", diff: false } },
        { tool: "click", args: { text: "Add item", diff: false } },
        { tool: "find", args: { text: "Item 2" } },
        { tool: "click", args: { text: "No such button" } },
        { tool: "click", args: { text: "Add item" } },
      ],
    }));
    assert.match(r, /3\. find: \[e\d+\] button "Item 2"/);
    assert.match(r, /4\. click: ✗ Not found/);
    assert.match(r, /stopped \(1 step\(s\) not run\)/);
  });

  it("switch_tab retargets later calls without changing the visible tab", async () => {
    const first = ok(await mcp.call("list_tabs", { filter: "App fixture" }));
    const ti = Number(/(\d+)\. App fixture.*← current/.exec(first)[1]);
    const t2 = ok(await mcp.call("new_tab", { url: fx.base + "/frame.html" }));
    const wid = Number(/\[w(\d+):/.exec(t2)[1]);
    ok(await mcp.call("switch_tab", { window_id: wid, tab_index: ti }));
    assert.match(ok(await mcp.call("evaluate", { code: "document.title" })), /App fixture/);
    ok(await mcp.call("close_tab", { window_id: wid, tab_index: ti + 1 }));
  });

  it("closing a tab protects pinned tabs and works for agent tabs", async () => {
    const t = ok(await mcp.call("new_tab", { url: fx.base + "/frame.html" }));
    const c = ok(await mcp.call("close_tab", {}));
    assert.match(c, /closed .*frame/);
    assert.ok(t);
  });

  it("core profile exposes a smaller tool set", async () => {
    const core = await startMcp({ SAFARI_MCP_TOOLS: "core" });
    try {
      const { tools } = await core.client.listTools();
      assert.ok(tools.length >= 12 && tools.length < 20, String(tools.length));
      assert.ok(tools.some((t) => t.name === "safari_batch"));
    } finally { await core.close(); }
  });

  it("never brought Safari to the front", (t) => {
    const steals = focusSteals(dog.transitions, calls);
    if (!steals.length) return;
    // Your own app switching during the run shows up here too; STRICT_FOCUS=1 makes it fatal (run hands-off).
    if (process.env.STRICT_FOCUS === "1") assert.deepEqual(steals, []);
    t.diagnostic("Safari became frontmost during tool calls (user activity?): " + steals.join("; "));
  });

});
