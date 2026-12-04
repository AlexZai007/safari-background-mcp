// JXA bridge: one long-lived osascript process; newline-delimited JSON over stdin/stdout.
// Request: {"id":1,"op":"js","a":{...}}   Response: {"id":1,"ok":true,"r":...} | {"id":1,"ok":false,"e":"..."}
// No operation activates Safari. Mutating operations run inside focusGuard: if Safari ever
// becomes frontmost as a side effect, focus is handed back to the previously active app.
ObjC.import('Foundation');
ObjC.import('AppKit');

const S = Application('Safari');
const SAFARI_ID = 'com.apple.Safari';

// ---------- focus ----------
function pumpRunLoop() {
  // NSWorkspace updates frontmostApplication via notifications; without spinning the run loop it goes stale
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.002));
}
function frontApp() {
  pumpRunLoop();
  return $.NSWorkspace.sharedWorkspace.frontmostApplication;
}
function safariIsFront() {
  const now = frontApp();
  return !now.isNil() && now.bundleIdentifier.js === SAFARI_ID;
}
// Give focus back to `app`. activateWithOptions is cooperative on macOS 14+ and may be ignored for
// background callers, so fall back to asking LaunchServices to open (= activate) the app.
function restoreFocus(app) {
  if (!app || app.isNil()) return;
  for (let i = 0; i < 3 && safariIsFront(); i++) {
    if (i === 0) app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps);
    else {
      const cfg = $.NSWorkspaceOpenConfiguration.configuration;
      cfg.activates = true;
      if (!app.bundleURL.isNil()) $.NSWorkspace.sharedWorkspace.openApplicationAtURLConfigurationCompletionHandler(app.bundleURL, cfg, null);
    }
    delay(0.08);
  }
}
function focusGuard(fn) {
  const before = frontApp();
  const beforeId = before.isNil() ? '' : before.bundleIdentifier.js;
  const r = fn();
  if (beforeId && beforeId !== SAFARI_ID) restoreFocus(before);
  return r;
}

// ---------- windows and tabs ----------
function win(id) {
  try { const W = S.windows.byId(Number(id)); W.id(); return W; } catch (e) { return null; }
}
function isBrowserWin(W) {
  try { return W.document() !== null; } catch (e) { return false; }
}
function frontWin(agent) {
  const ws = S.windows();
  for (const W of ws) { try { if (isBrowserWin(W) && W.id() !== agent && !W.miniaturized()) return W; } catch (e) {} }
  for (const W of ws) { if (isBrowserWin(W)) return W; }
  return null;
}
// Only ever searches inside the given window: a tab of the same URL in another (user) window
// must never be mistaken for the agent's tab.
function findInWindow(W, url) {
  if (!url || !W) return null;
  const urls = W.tabs.url();
  const i = urls.indexOf(url);
  return i >= 0 ? { W, T: W.tabs[i] } : null;
}
// t: {wid, ti, url, agent}
function resolve(t) {
  t = t || {};
  let W = null;
  if (t.wid) {
    W = win(t.wid);
    if (!W) throw new Error('Window ' + t.wid + ' not found (closed?) — call safari_list_tabs or open a tab with safari_new_tab');
  } else {
    W = frontWin(t.agent);
    if (!W) throw new Error('No Safari windows — open a tab with safari_new_tab');
  }
  if (!t.ti) return { W, T: W.currentTab() };
  const n = W.tabs.length;
  const T = t.ti <= n ? W.tabs[t.ti - 1] : null;
  if (t.url && (!T || T.url() !== t.url)) {
    // tab numbers shifted (a tab to the left was closed): follow the URL within the same window
    const f = findInWindow(W, t.url);
    if (f) return f;
    if (t.strict) throw new Error('Tab ' + t.ti + ' of window ' + W.id() + ' no longer shows ' + t.url + ' — call safari_list_tabs');
  }
  if (!T) throw new Error('Tab ' + t.ti + ' not found in window ' + W.id() + ' (it has ' + n + ' tabs)');
  return { W, T };
}
function info(W, T) {
  let url = '', title = '';
  try { url = T.url() || ''; } catch (e) {}
  try { title = T.name() || ''; } catch (e) {}
  return { wid: W.id(), ti: T.index(), url, title, n: W.tabs.length };
}

function ensureRunning() {
  if (S.running()) return;
  // launch in the background, without activation
  const ws = $.NSWorkspace.sharedWorkspace;
  const url = ws.URLForApplicationWithBundleIdentifier(SAFARI_ID);
  const cfg = $.NSWorkspaceOpenConfiguration.configuration;
  cfg.activates = false;
  cfg.hides = false;
  ws.openApplicationAtURLConfigurationCompletionHandler(url, cfg, null);
  for (let i = 0; i < 100 && !S.running(); i++) delay(0.1);
  delay(0.5);
}

// ---------- operations ----------
function safariSession() {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(SAFARI_ID);
  if (!apps.count) return '';
  const a = apps.objectAtIndex(0);
  const d = a.launchDate;
  return a.processIdentifier + ':' + (d.isNil() ? '' : Math.round(d.timeIntervalSince1970));
}

const OPS = {
  session() { return safariSession(); },

  echo(a) { return a; }, // protocol self-test, never touches Safari

  ping() { return { running: S.running(), front: frontApp().bundleIdentifier.js }; },

  frontApp() { return frontApp().bundleIdentifier.js; },

  listTabs(a) {
    ensureRunning();
    const res = [];
    for (const W of S.windows()) {
      if (!isBrowserWin(W)) continue;
      const urls = W.tabs.url(), names = W.tabs.name();
      let cur = 0; try { cur = W.currentTab().index(); } catch (e) {}
      res.push({ wid: W.id(), idx: W.index(), mini: W.miniaturized(), cur, tabs: urls.map((u, i) => ({ ti: i + 1, url: u || '', title: names[i] || '' })) });
    }
    return res;
  },

  info(a) { const { W, T } = resolve(a.t); return info(W, T); },

  // run JS in a tab; returns the result string plus tab info
  js(a) {
    const { W, T } = resolve(a.t);
    const r = S.doJavaScript(a.code, { in: T });
    const res = info(W, T);
    res.r = r === undefined || r === null ? null : String(r);
    return res;
  },

  // create the agent window (behind the other Safari windows, without activation)
  makeAgentWindow(a) {
    ensureRunning();
    return focusGuard(() => {
      const before = S.windows().map((w) => w.id());
      S.Document({ url: a.url }).make();
      let W = null;
      for (let i = 0; i < 60 && !W; i++) {
        W = S.windows().find((w) => before.indexOf(w.id()) < 0) || null;
        if (!W) delay(0.05);
      }
      if (!W) throw new Error('Could not create a Safari window');
      const T = W.currentTab();
      const pinned = T.index() - 1; // pinned tabs are duplicated in every window and come first
      if (a.bounds) { try { W.bounds = a.bounds; } catch (e) {} }
      if (a.toBack) { try { W.index = S.windows().length; } catch (e) {} }
      const r = info(W, T);
      r.pinned = pinned;
      r.session = safariSession();
      return r;
    });
  },

  newTab(a) {
    ensureRunning();
    return focusGuard(() => {
      const W = win(a.wid);
      if (!W) throw new Error('Window ' + a.wid + ' not found');
      W.tabs.push(S.Tab({ url: a.url }));
      const n = W.tabs.length;
      const T = W.tabs[n - 1];
      if (a.select) W.currentTab = T;
      return info(W, T);
    });
  },

  setUrl(a) {
    return focusGuard(() => { const { W, T } = resolve(a.t); T.url = a.url; return info(W, T); });
  },

  select(a) {
    return focusGuard(() => {
      const { W, T } = resolve(a.t);
      let prev = 0; try { prev = W.currentTab().index(); } catch (e) {}
      if (prev !== T.index()) W.currentTab = T;
      const r = info(W, T);
      r.prev = prev;
      r.mini = W.miniaturized();
      return r;
    });
  },

  // restore the window's active tab (after a screenshot)
  restoreTab(a) {
    return focusGuard(() => { const W = win(a.wid); if (W && a.ti) W.currentTab = W.tabs[a.ti - 1]; return true; });
  },

  close(a) {
    return focusGuard(() => {
      const { W, T } = resolve(a.t);
      const r = info(W, T);
      if (a.pinned && T.index() <= a.pinned) throw new Error('This is a pinned tab — refusing to close it (it would close in every window)');
      T.close();
      return r;
    });
  },

  closeWindow(a) {
    return focusGuard(() => { const W = win(a.wid); if (!W) return false; W.close(); return true; });
  },

  windowExists(a) {
    if (a.session && a.session !== safariSession()) return null; // Safari restarted: window ids were reused
    const W = win(a.wid);
    return W ? { n: W.tabs.length, mini: W.miniaturized(), cur: W.currentTab().index() } : null;
  },

  // the only ops that intentionally bring Safari to the front
  activate(a) {
    const { W, T } = resolve(a.t);
    W.currentTab = T; W.index = 1; S.activate();
    return info(W, T);
  },

  // real OS keystrokes: deliberately brings Safari forward, then gives focus back
  realKey(a) {
    const prev = frontApp();
    const { W, T } = resolve(a.t);
    const prevIdx = W.index();
    let prevTab = 0; try { prevTab = W.currentTab().index(); } catch (e) {}
    W.currentTab = T; W.index = 1; S.activate(); delay(0.25);
    const se = Application('System Events');
    const using = a.mods || [];
    try {
      if (a.code !== undefined && a.code !== null) se.keyCode(a.code, using.length ? { using } : {});
      else se.keystroke(a.key, using.length ? { using } : {});
      delay(0.15);
    } finally {
      try { if (prevTab && prevTab !== T.index()) W.currentTab = W.tabs[prevTab - 1]; } catch (e) {}
      try { if (prevIdx !== 1) W.index = prevIdx; } catch (e) {}
      if (!prev.isNil() && prev.bundleIdentifier.js !== SAFARI_ID) restoreFocus(prev);
    }
    return info(W, T);
  },
};

// ---------- loop ----------
function run() {
  const inp = $.NSFileHandle.fileHandleWithStandardInput;
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  const write = (s) => out.writeData($(s + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
  // Buffer raw bytes and decode only complete lines: a read can end in the middle of a UTF-8 character.
  const buf = $.NSMutableData.alloc.init;
  const NL = $('\n').dataUsingEncoding($.NSUTF8StringEncoding);
  write(JSON.stringify({ ready: true }));
  for (;;) {
    const d = inp.availableData;
    if (Number(d.length) === 0) return; // EOF: the parent closed the pipe
    buf.appendData(d);
    for (;;) {
      const len = Number(buf.length);
      const r = buf.rangeOfDataOptionsRange(NL, 0, $.NSMakeRange(0, len));
      const at = Number(r.location);
      if (!(at >= 0 && at < len)) break; // NSNotFound
      const line = $.NSString.alloc.initWithDataEncoding(buf.subdataWithRange($.NSMakeRange(0, at)), $.NSUTF8StringEncoding).js || '';
      buf.replaceBytesInRangeWithBytesLength($.NSMakeRange(0, at + 1), null, 0);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) { continue; }
      let resp;
      try {
        const f = OPS[msg.op];
        if (!f) throw new Error('Unknown op ' + msg.op);
        const r = f(msg.a || {});
        resp = { id: msg.id, ok: true, r: r === undefined ? null : r };
      } catch (e) {
        resp = { id: msg.id, ok: false, e: String((e && e.message) || e) };
      }
      write(JSON.stringify(resp));
    }
  }
}
