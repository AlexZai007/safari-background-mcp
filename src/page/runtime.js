// Page runtime, injected once per document as window.__mcp.
// The file is a single function expression; Node evaluates it as (src)(VERSION).
// Everything returned is compact text / small objects to keep the agent's context small.
(function install(V) {
  'use strict';
  var W = window;
  if (W.__mcp && W.__mcp.v === V) return W.__mcp;
  try { W.__mcpPrev = W.__mcp && W.__mcp.logs ? W.__mcp : null; } catch (e) {}
  var M = { v: V };
  try { Object.defineProperty(W, '__mcp', { value: M, configurable: true, writable: true, enumerable: false }); } catch (e) { W.__mcp = M; }

  // ---------------- utilities ----------------
  function clip(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function errStr(e) { return e && e.message ? e.message : String(e); }
  M.clip = clip;

  function enc(v) {
    var seen = new WeakSet();
    try {
      return JSON.parse(JSON.stringify(v, function (k, x) {
        if (x instanceof Element) return '<' + x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + (typeof x.className === 'string' && x.className.trim() ? '.' + x.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + '>';
        if (x instanceof Node) return '[' + x.nodeName + ']';
        if (x === W) return '[Window]';
        if (typeof x === 'function') return '[Function ' + (x.name || 'anonymous') + ']';
        if (typeof x === 'bigint') return String(x) + 'n';
        if (x instanceof Map) return Object.fromEntries(x);
        if (x instanceof Set) return Array.from(x);
        if (x instanceof Error) return x.name + ': ' + x.message;
        if (x && typeof x === 'object') { if (seen.has(x)) return '[Circular]'; seen.add(x); }
        return x;
      }));
    } catch (e) { return String(v); }
  }

  // ---------------- execution (sync/async) ----------------
  M.res = {};
  M.exec = function (id, fn) {
    try {
      var r = fn(M);
      if (r && typeof r.then === 'function') {
        M.res[id] = { p: 1 };
        r.then(function (v) { M.res[id] = { ok: 1, v: enc(v), u: v === undefined ? 1 : 0 }; },
               function (e) { M.res[id] = { ok: 0, e: errStr(e) }; });
        return '{"p":1}';
      }
      return JSON.stringify({ ok: 1, v: enc(r), u: r === undefined ? 1 : 0 });
    } catch (e) { return JSON.stringify({ ok: 0, e: errStr(e) }); }
  };
  M.poll = function (id) {
    var x = M.res[id];
    if (!x) return '{"ok":0,"e":"Result lost (page reloaded?)"}';
    if (!x.p) delete M.res[id];
    return JSON.stringify(x);
  };
  // Wraps an action: remembers the URL before it and collects popups the browser refused to open.
  M.touched = {};
  M.action = function (fn) {
    var u0 = location.href;
    M.blocked = [];
    M.touched = {};
    var pack = function (v) { var b = M.blocked.slice(); M.blocked = []; return { v: v, u0: u0, blocked: b }; };
    var r = fn(M);
    if (r && typeof r.then === 'function') return r.then(pack);
    return pack(r);
  };
  M.sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // Hooks (console, fetch, XHR, dialogs, window.open) are installed once per document and always
  // delegate to the *current* window.__mcp, so a runtime upgraded in an open tab keeps receiving data.
  function curM() { var m = W.__mcp; return m && m.pushLog ? m : M; }

  // ---------------- console ----------------
  var OLD = W.__mcpPrev || null; // state carried over from a previous runtime version in this document
  M.logs = OLD ? OLD.logs : []; M.logSeq = OLD ? OLD.logSeq : 0; M.logRead = OLD ? OLD.logRead : 0;
  M.pushLog = function (level, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (typeof a === 'string') parts.push(a);
      else if (a instanceof Error) parts.push(a.name + ': ' + a.message + (a.stack ? '\n' + String(a.stack).split('\n').slice(0, 4).join('\n') : ''));
      else { try { parts.push(JSON.stringify(enc(a))); } catch (e) { parts.push(String(a)); } }
    }
    M.logs.push({ s: ++M.logSeq, l: level, t: Date.now(), m: clip(parts.join(' '), 1000) });
    if (M.logs.length > 400) M.logs.splice(0, M.logs.length - 400);
  };
  function pushLog(level, args) { curM().pushLog(level, args); }
  if (!W.__mcpHooked) {
    ['log', 'info', 'warn', 'error', 'debug'].forEach(function (lv) {
      var orig = console[lv];
      if (typeof orig !== 'function' || orig.__mcp) return;
      var wrapped = function () { try { pushLog(lv, arguments); } catch (e) {} return orig.apply(this, arguments); };
      wrapped.__mcp = 1;
      try { console[lv] = wrapped; } catch (e) {}
    });
    W.addEventListener('error', function (ev) {
      if (ev.target && ev.target !== W && ev.target.tagName) {
        pushLog('error', ['Failed to load resource: <' + ev.target.tagName.toLowerCase() + '> ' + (ev.target.src || ev.target.href || '')]);
      } else pushLog('error', [(ev.message || 'Error') + (ev.filename ? ' @ ' + ev.filename + ':' + ev.lineno : '')]);
    }, true);
    W.addEventListener('unhandledrejection', function (ev) { pushLog('error', ['Unhandled rejection:', ev.reason]); });
    document.addEventListener('securitypolicyviolation', function (ev) { pushLog('error', ['CSP blocked ' + ev.violatedDirective + ': ' + ev.blockedURI]); });
  }

  M.console = function (o) {
    o = o || {};
    var from = o.all ? 0 : M.logRead;
    var levels = o.level ? (o.level === 'error' ? ['error'] : o.level === 'warn' ? ['error', 'warn'] : null) : null;
    var re = o.pattern ? new RegExp(o.pattern, 'i') : null;
    var out = M.logs.filter(function (x) { return x.s > from && (!levels || levels.indexOf(x.l) >= 0) && (!re || re.test(x.m)); });
    if (o.clear !== false) M.logRead = M.logSeq;
    var lim = o.limit || 50;
    var skipped = Math.max(0, out.length - lim);
    out = out.slice(-lim);
    return { skipped: skipped, items: out.map(function (x) { return x.l + ': ' + x.m; }) };
  };

  // ---------------- network ----------------
  M.net = OLD ? OLD.net : []; M.netSeq = OLD ? OLD.netSeq : 0; M.netRead = OLD ? OLD.netRead : 0;
  M.netOpen = OLD ? OLD.netOpen : {}; M.netOpenSeq = OLD ? OLD.netOpenSeq : 0; M.netLast = Date.now();
  M.netCfg = OLD ? OLD.netCfg : { bodies: false };
  M.netStart = function () { var k = ++M.netOpenSeq; M.netOpen[k] = Date.now(); return k; };
  M.netEnd = function (k, rec) {
    delete M.netOpen[k];
    M.netLast = Date.now();
    if (rec) { rec.s = ++M.netSeq; M.net.push(rec); if (M.net.length > 300) M.net.splice(0, M.net.length - 300); }
  };
  // requests open for more than 10 s (long-polling, streaming) do not count as "pending"
  M.pendingCount = function () { var n = 0, now = Date.now(); for (var k in M.netOpen) if (now - M.netOpen[k] < 10000) n++; return n; };
  function absUrl(u) { try { return new URL(u, location.href).href; } catch (e) { return String(u); } }
  if (W.fetch && !W.fetch.__mcp) {
    var ofetch = W.fetch;
    var nfetch = function (input, init) {
      var m = curM();
      var url = absUrl(typeof input === 'string' ? input : (input && input.url) || String(input));
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var t0 = performance.now();
      var k = m.netStart();
      var p;
      try { p = ofetch.apply(this, arguments); } catch (e) { m.netEnd(k, { k: 'fetch', m: method, u: url, st: 0, ms: 0, err: errStr(e) }); throw e; }
      p.then(function (res) {
        var rec = { k: 'fetch', m: method, u: url, st: res.status, ms: Math.round(performance.now() - t0), ct: res.headers.get('content-type') || '' };
        curM().netEnd(k, rec);
        if (curM().netCfg.bodies && /json|text|xml|javascript|html/.test(rec.ct)) {
          res.clone().text().then(function (b) { rec.b = b.slice(0, 2000); rec.sz = b.length; }, function () {});
        }
      }, function (e) {
        curM().netEnd(k, { k: 'fetch', m: method, u: url, st: 0, ms: Math.round(performance.now() - t0), err: errStr(e) });
      });
      return p;
    };
    nfetch.__mcp = 1;
    try { W.fetch = nfetch; } catch (e) {}
  }
  if (W.XMLHttpRequest && !XMLHttpRequest.prototype.open.__mcp) {
    var oopen = XMLHttpRequest.prototype.open, osend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__mcpM = String(m).toUpperCase(); this.__mcpU = absUrl(u); return oopen.apply(this, arguments); };
    XMLHttpRequest.prototype.open.__mcp = 1;
    XMLHttpRequest.prototype.send = function () {
      var x = this, t0 = performance.now();
      var k = curM().netStart();
      x.addEventListener('loadend', function () {
        var rec = { k: 'xhr', m: x.__mcpM, u: x.__mcpU, st: x.status, ms: Math.round(performance.now() - t0), ct: x.getResponseHeader('content-type') || '' };
        if (!x.status) rec.err = 'network error';
        if (curM().netCfg.bodies && (x.responseType === '' || x.responseType === 'text')) { try { rec.b = String(x.responseText).slice(0, 2000); rec.sz = x.responseText.length; } catch (e) {} }
        curM().netEnd(k, rec);
      });
      try { return osend.apply(this, arguments); }
      catch (e) { curM().netEnd(k, null); throw e; }
    };
  }
  M.network = function (o) {
    o = o || {};
    if (o.bodies !== undefined) M.netCfg.bodies = !!o.bodies;
    var re = o.pattern ? new RegExp(o.pattern, 'i') : null;
    var from = o.all ? 0 : M.netRead;
    var items = M.net.filter(function (x) { return x.s > from && (!re || re.test(x.u)) && (!o.failed || !x.st || x.st >= 400); });
    if (o.clear !== false) M.netRead = M.netSeq;
    var res = [];
    // resources loaded before the runtime was injected (no status) — on request only
    if (o.resources) {
      performance.getEntriesByType('resource').forEach(function (e) {
        if (re && !re.test(e.name)) return;
        if (o.failed && !(e.responseStatus >= 400)) return;
        res.push((e.responseStatus || '-') + ' ' + e.initiatorType + ' ' + Math.round(e.duration) + 'ms ' + (e.transferSize ? Math.round(e.transferSize / 1024) + 'KB ' : '') + clip(e.name, 200));
      });
    }
    var lim = o.limit || 50;
    var skipped = Math.max(0, items.length - lim);
    items.slice(-lim).forEach(function (x) {
      res.push((x.st || 'ERR') + ' ' + x.m + ' ' + x.k + ' ' + x.ms + 'ms ' + clip(x.u, 200) + (x.err ? ' — ' + x.err : '') + (x.b !== undefined ? '\n    ' + clip(x.b, o.body_chars || 500) : ''));
    });
    return { skipped: skipped, pending: M.pendingCount(), items: res };
  };
  M.idle = function (ms) { return M.pendingCount() === 0 && Date.now() - M.netLast >= (ms || 500); };
  Object.defineProperty(M, 'netPending', { get: function () { return M.pendingCount(); } });

  // ---------------- dialogs ----------------
  M.dialogs = OLD ? OLD.dialogs : []; M.dialogRead = OLD ? OLD.dialogRead : 0;
  M.dialogCfg = OLD ? OLD.dialogCfg : { confirm: true, prompt: null };
  M.dlg = function (type, msg, answer) {
    M.dialogs.push({ type: type, msg: clip(msg, 300), answer: answer, t: Date.now() });
    if (M.dialogs.length > 50) M.dialogs.shift();
    M.pushLog('info', ['[' + type + '] ' + msg + ' → ' + JSON.stringify(answer)]);
  };
  function hookDialogs(w) {
    try {
      if (w.alert && w.alert.__mcp) return;
      var a = function (m) { curM().dlg('alert', m, undefined); }; a.__mcp = 1; w.alert = a;
      w.confirm = function (m) { var c = curM(); var r = !!c.dialogCfg.confirm; c.dlg('confirm', m, r); return r; };
      w.prompt = function (m, d) { var c = curM(); var r = c.dialogCfg.prompt === null ? (d === undefined ? '' : d) : c.dialogCfg.prompt; if (c.dialogCfg.confirm === false) r = null; c.dlg('prompt', m, r); return r; };
      w.print = function () { curM().dlg('print', '', undefined); };
    } catch (e) {}
  }
  hookDialogs(W);
  M.blocked = [];
  try {
    var oopen2 = W.open;
    if (oopen2 && !oopen2.__mcp) {
      var wopen = function (u) { var r = null; try { r = oopen2.apply(W, arguments); } catch (e) {} if (!r && u) curM().blocked.push(absUrl(u)); return r; };
      wopen.__mcp = 1; W.open = wopen;
    }
  } catch (e) {}
  W.__mcpHooked = 1;
  M.dialog = function (o) {
    o = o || {};
    if (o.accept !== undefined) M.dialogCfg.confirm = !!o.accept;
    if (o.prompt_text !== undefined) M.dialogCfg.prompt = o.prompt_text;
    var items = M.dialogs.slice(M.dialogRead);
    M.dialogRead = M.dialogs.length;
    return { cfg: M.dialogCfg, items: items.map(function (d) { return d.type + ' "' + d.msg + '"' + (d.answer !== undefined ? ' → ' + JSON.stringify(d.answer) : ''); }) };
  };
  M.noBeforeUnload = function () {
    try { W.onbeforeunload = null; W.addEventListener('beforeunload', function (e) { e.stopImmediatePropagation(); }, true); } catch (e) {}
  };

  // ---------------- DOM walk (open shadow DOM + same-origin iframes) ----------------
  function walk(root, cb) {
    var doc = root.ownerDocument || root;
    var tw = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    var n = root.nodeType === 1 ? root : tw.nextNode();
    while (n) {
      if (cb(n) === false) return false;
      if (n.shadowRoot && walk(n.shadowRoot, cb) === false) return false;
      if (n.tagName === 'IFRAME' || n.tagName === 'FRAME') {
        var d = null;
        try { d = n.contentDocument; } catch (e) {}
        if (d && d.documentElement) {
          hookDialogs(n.contentWindow);
          if (walk(d.documentElement, cb) === false) return false;
        }
      }
      n = tw.nextNode();
    }
    return true;
  }
  M.walk = walk;
  function deepQueryAll(sel, max) {
    var out = [];
    try { document.querySelector(sel); } catch (e) { throw new Error('Invalid CSS selector: ' + sel); }
    walk(document.documentElement, function (el) { if (el.matches(sel)) { out.push(el); if (max && out.length >= max) return false; } });
    return out;
  }
  M.$$ = deepQueryAll;

  // ---------------- refs (stable across snapshots) ----------------
  var el2ref = new WeakMap();
  var ref2el = new Map();
  var refSeq = 0;
  var HasWeakRef = typeof WeakRef === 'function';
  function refOf(el) {
    var r = el2ref.get(el);
    if (!r) {
      r = 'e' + (++refSeq);
      el2ref.set(el, r);
      ref2el.set(r, HasWeakRef ? new WeakRef(el) : el);
      if (ref2el.size > 6000) ref2el.forEach(function (w, k) { var x = HasWeakRef ? w.deref() : w; if (!x || !x.isConnected) ref2el.delete(k); });
    }
    return r;
  }
  function byRef(r) {
    r = String(r).replace(/^\[|\]$/g, '');
    var w = ref2el.get(r);
    var el = w && (HasWeakRef ? w.deref() : w);
    return el && el.isConnected ? el : null;
  }
  M.refOf = refOf; M.byRef = byRef;

  // ---------------- visibility / roles / names ----------------
  function style(el) { return (el.ownerDocument.defaultView || W).getComputedStyle(el); }
  function visible(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    var s = style(el);
    if (s.visibility === 'hidden' || s.visibility === 'collapse' || s.display === 'none' || parseFloat(s.opacity) === 0) return false;
    return true;
  }
  function inView(el) {
    var r = el.getBoundingClientRect();
    var v = el.ownerDocument.defaultView || W;
    return r.bottom > 0 && r.top < v.innerHeight && r.right > 0 && r.left < v.innerWidth;
  }
  function where(el) {
    var r = el.getBoundingClientRect();
    var v = el.ownerDocument.defaultView || W;
    if (r.bottom <= 0) return 'up';
    if (r.top >= v.innerHeight) return 'down';
    return '';
  }
  M.visible = visible;

  var ISEL = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=switch],[role=combobox],[role=textbox],[role=searchbox],[role=slider],[role=spinbutton],[role=treeitem],[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only],[onclick],[tabindex]:not([tabindex="-1"])';
  function interactive(el) {
    try { return el.matches(ISEL); } catch (e) { return false; }
  }
  function isTextField(el) {
    var t = el.tagName;
    if (t === 'TEXTAREA') return true;
    if (t === 'INPUT') return !/^(checkbox|radio|submit|button|reset|image|file|range|color|hidden)$/.test(el.type);
    return el.isContentEditable;
  }

  function roleOf(el) {
    var r = el.getAttribute('role');
    if (r) return r.split(' ')[0];
    var t = el.tagName.toLowerCase();
    if (t === 'a') return 'link';
    if (t === 'input') {
      var ty = (el.type || 'text').toLowerCase();
      return ({ checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button', range: 'slider', number: 'spinbutton', search: 'searchbox', file: 'file', email: 'textbox', text: 'textbox', tel: 'textbox', url: 'textbox', password: 'password' })[ty] || ('input:' + ty);
    }
    if (t === 'textarea') return 'textbox';
    if (t === 'select') return el.multiple ? 'listbox' : 'combobox';
    if (el.isContentEditable) return 'editable';
    if (t === 'button' || t === 'summary') return t === 'summary' ? 'summary' : 'button';
    return 'clickable'; // div/span/li with onclick or tabindex
  }
  function textOf(el) { return el.innerText !== undefined ? el.innerText : el.textContent; }
  function nameOf(el) {
    var a = el.getAttribute('aria-label');
    if (a && a.trim()) return a;
    var lb = el.getAttribute('aria-labelledby');
    if (lb) {
      var t = lb.split(/\s+/).map(function (id) { var e = el.ownerDocument.getElementById(id); return e ? textOf(e) : ''; }).join(' ');
      if (t.trim()) return t;
    }
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (tag === 'INPUT' && /^(submit|button|reset)$/.test(el.type)) return el.value || el.type;
      if (el.labels && el.labels.length) {
        var lt = Array.prototype.map.call(el.labels, function (l) { return textOf(l); }).join(' ');
        if (lt.trim()) return lt;
      }
      return el.placeholder || el.title || el.getAttribute('aria-placeholder') || el.name || '';
    }
    var tx = textOf(el);
    if (tx && tx.trim()) return tx;
    var img = el.querySelector && el.querySelector('img[alt],svg title,[aria-label]');
    return el.title || el.getAttribute('alt') || (img ? (img.getAttribute('alt') || img.getAttribute('aria-label') || img.textContent) : '') || el.getAttribute('data-tooltip') || el.getAttribute('name') || '';
  }
  M.nameOf = nameOf; M.roleOf = roleOf;

  function shortHref(h) {
    if (!h || /^javascript:/i.test(h)) return '';
    try {
      var u = new URL(h, location.href);
      if (u.origin === location.origin) return clip(u.pathname + u.search + u.hash, 60);
      return clip(u.host + u.pathname + u.search, 70);
    } catch (e) { return clip(h, 60); }
  }

  // One-line element description (without ref and position marker).
  function describe(el, pointerRole) {
    var tag = el.tagName.toLowerCase();
    var role = pointerRole || roleOf(el);
    var name = clip(nameOf(el), 80);
    var s = role + (name ? ' "' + name.replace(/"/g, "'") + '"' : '');
    if (tag === 'input' || tag === 'textarea') {
      if (el.type === 'checkbox' || el.type === 'radio') s += el.checked ? ' [x]' : ' [ ]';
      else if (el.type === 'file') s += el.files && el.files.length ? ' files=' + el.files.length : '';
      else if (el.value && el.type !== 'password') s += ' ="' + clip(el.value, 60) + '"';
      else if (el.value && el.type === 'password') s += ' =•••';
      if (el.placeholder && name !== clip(el.placeholder, 80)) s += ' (' + clip(el.placeholder, 40) + ')';
    } else if (tag === 'select') {
      var o = el.options[el.selectedIndex];
      s += ' ="' + clip(o ? o.text : '', 40) + '"';
      var opts = Array.prototype.slice.call(el.options, 0, 12).map(function (x) { return clip(x.text, 24); });
      s += ' {' + opts.join('|') + (el.options.length > 12 ? '|…+' + (el.options.length - 12) : '') + '}';
    } else if (el.isContentEditable && tag !== 'body') {
      // the name already contains the text
    }
    if (tag === 'a') { var h = shortHref(el.getAttribute('href')); if (h) s += ' → ' + h; }
    var ac = el.getAttribute('aria-checked'); if (ac && tag !== 'input') s += ac === 'true' ? ' [x]' : ' [ ]';
    var ae = el.getAttribute('aria-expanded'); if (ae) s += ae === 'true' ? ' expanded' : ' collapsed';
    var as = el.getAttribute('aria-selected'); if (as === 'true') s += ' selected';
    var ap = el.getAttribute('aria-pressed'); if (ap === 'true') s += ' pressed';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s += ' disabled';
    if (el.required) s += ' required';
    if (el.getAttribute('aria-invalid') === 'true') s += ' invalid';
    if (el.ownerDocument !== document) s += ' (iframe)';
    return s;
  }
  M.describe = function (el) { return '[' + refOf(el) + '] ' + describe(el); };

  // ---------------- snapshot ----------------
  function pointerish(el, s) {
    // div/span with cursor:pointer: clickable pseudo-buttons in SPAs
    if (s.cursor !== 'pointer') return false;
    var p = el.parentElement;
    if (p && style(p).cursor === 'pointer') return false;
    if (el.closest && el.closest(ISEL)) return false;
    var t = nameOf(el);
    return !!(t && t.trim() && t.length < 150);
  }

  // Collect elements. Returns [{el, line, head?}]
  function collect(o) {
    var items = [];
    var heads = o.headings !== false;
    var withText = !!o.text;
    var root = document.documentElement;
    if (o.within) { root = target(o.within); }
    var budget = o.hardLimit || 3000;
    walk(root, function (el) {
      if (items.length >= budget) return false;
      var tag = el.tagName.toUpperCase(); // SVG elements report lowercase tagName
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'HEAD') return;
      if (heads && /^H[1-4]$/.test(tag)) {
        if (!visible(el)) return;
        var ht = clip(textOf(el), 100);
        if (ht) items.push({ el: el, line: '#'.repeat(Number(tag[1])) + ' ' + ht, head: 1 });
        return;
      }
      if (interactive(el)) {
        var vis = visible(el);
        if (!vis && (el.type === 'checkbox' || el.type === 'radio') && el.labels && el.labels.length && visible(el.labels[0])) vis = true;
        if (!vis) return;
        if (el.getAttribute('aria-hidden') === 'true') return;
        items.push({ el: el, line: describe(el) });
        return;
      }
      if (o.pointer !== false && (tag === 'DIV' || tag === 'SPAN' || tag === 'LI' || tag === 'IMG' || tag === 'SVG' || tag === 'I' || tag === 'TD' || tag === 'P')) {
        var s = style(el);
        if (pointerish(el, s) && visible(el)) { items.push({ el: el, line: describe(el, 'clickable') }); return; }
      }
      if (withText && (tag === 'P' || tag === 'LI' || tag === 'TD' || tag === 'TH' || tag === 'DD' || tag === 'DT' || tag === 'BLOCKQUOTE' || tag === 'FIGCAPTION' || tag === 'LABEL')) {
        if (el.querySelector(ISEL)) return;
        var tt = clip(textOf(el), 140);
        if (tt && visible(el)) items.push({ el: el, line: '· ' + tt, head: 1 });
      }
    });
    return items;
  }

  function lineFor(it) { return it.head ? it.line : '[' + refOf(it.el) + '] ' + it.line; }

  function header() {
    var se = document.scrollingElement || document.documentElement;
    var max = Math.max(0, se.scrollHeight - innerHeight);
    var h = clip(document.title, 80) + ' — ' + location.href + '\n';
    h += 'scroll ' + Math.round(scrollY) + '/' + max + 'px';
    var errs = M.logs.filter(function (x) { return x.s > M.logRead && x.l === 'error'; }).length;
    if (errs) h += ' · new console errors: ' + errs + ' (safari_console)';
    var nd = M.dialogs.length - M.dialogRead;
    if (nd > 0) h += ' · dialogs happened: ' + nd + ' (safari_dialog)';
    return h;
  }
  M.header = header;

  M.snap = null; // lines of the last snapshot, for diffs
  M.snapshot = function (o) {
    o = o || {};
    var items = collect(o);
    // drop consecutive duplicates (image link + text link to the same place)
    var dedup = [];
    for (var i = 0; i < items.length; i++) {
      var prev = dedup[dedup.length - 1];
      if (prev && !prev.head && !items[i].head && prev.line === items[i].line) continue;
      dedup.push(items[i]);
    }
    items = dedup;
    var lines = items.map(lineFor);
    if (!o.within) M.snap = lines.slice();
    if (o.diff && o.prev) {
      // 'what changed since the previous snapshot' mode
      return { header: header(), diff: diffLines(o.prev, lines, o.limit || 60) };
    }
    var shown = items;
    if (o.viewport_only) shown = items.filter(function (it) { return !where(it.el) && inView(it.el); });
    var off = o.offset || 0, lim = o.limit || 150;
    var total = shown.length;
    shown = shown.slice(off, off + lim);
    var outLines = [];
    var lastPos = null;
    shown.forEach(function (it) {
      var pos = o.viewport_only ? '' : where(it.el);
      if (pos !== lastPos) {
        if (pos === 'down') outLines.push('— below viewport —');
        else if (pos === 'up' && lastPos === null) outLines.push('— above viewport —');
        else if (pos === '' && lastPos !== null) outLines.push('— in viewport —');
        lastPos = pos;
      }
      outLines.push(lineFor(it));
    });
    var more = total > off + lim ? '\n… shown ' + (off + 1) + '–' + (off + shown.length) + ' of ' + total + '; next page: offset=' + (off + lim) : '';
    return { header: header(), body: outLines.join('\n') + more, count: total };
  };

  // "- line" removed, "+ line" added, "~ line" same ref with a new state (shown once).
  function diffLines(a, b, lim) {
    var A = new Set(a), B = new Set(b);
    var refRe = /^\[(e\d+)\] /;
    var removed = a.filter(function (x) { return !B.has(x); });
    var added = b.filter(function (x) { return !A.has(x); });
    var addedByRef = {};
    added.forEach(function (x) { var m = refRe.exec(x); if (m) addedByRef[m[1]] = x; });
    var changed = {};
    var out = [];
    removed.forEach(function (x) {
      var m = refRe.exec(x);
      if (m && addedByRef[m[1]]) { changed[m[1]] = 1; out.push('~ ' + addedByRef[m[1]]); }
      else out.push('- ' + x);
    });
    added.forEach(function (x) { var m = refRe.exec(x); if (!(m && changed[m[1]])) out.push('+ ' + x); });
    var n = out.length;
    if (n > lim) out = out.slice(0, lim).concat(['… and ' + (n - lim) + ' more changes (take a full safari_snapshot)']);
    return out;
  }
  M.diffLines = diffLines;

  // Changes since the last snapshot (for action reports). null if no snapshot was taken yet.
  M.changes = function (lim) {
    if (!M.snap) return null;
    var prev = M.snap;
    var lines = collect({}).map(lineFor);
    M.snap = lines;
    // state changes of the elements the action itself edited are already in the action's report
    var t = M.touched || {};
    return diffLines(prev, lines, 1e9).filter(function (x) { var m = /^~ \[(e\d+)\]/.exec(x); return !(m && t[m[1]]); }).slice(0, lim || 25);
  };

  // ---------------- element lookup ----------------
  function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function candidates() {
    var out = [];
    walk(document.documentElement, function (el) {
      if (interactive(el)) { if (visible(el) || ((el.type === 'checkbox' || el.type === 'radio') && el.labels && el.labels.length)) out.push(el); }
    });
    return out;
  }
  function byText(needle, role, exactOnly) {
    var n = norm(needle);
    var cands = candidates().filter(function (e) { return !role || roleOf(e) === role; });
    var exact = cands.filter(function (e) { return norm(nameOf(e)) === n; });
    if (exact.length || exactOnly) return exact;
    var part = cands.filter(function (e) { return norm(nameOf(e)).indexOf(n) >= 0; });
    if (part.length) return part;
    // any visible element whose own text contains the needle (deepest)
    var res = [];
    walk(document.body || document.documentElement, function (el) {
      if (res.length > 20) return false;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) return;
      var own = '';
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += c.textContent;
      if (own && norm(own).indexOf(n) >= 0 && visible(el)) res.push(el);
    });
    return res;
  }
  function byLabel(label) {
    var n = norm(label);
    var cands = candidates().filter(function (e) { return /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable || /^(textbox|combobox|searchbox|checkbox|radio|switch|spinbutton|slider)$/.test(e.getAttribute('role') || ''); });
    var ex = cands.filter(function (e) { return norm(nameOf(e)) === n; });
    if (ex.length) return ex;
    return cands.filter(function (e) { return norm(nameOf(e)).indexOf(n) >= 0 || norm(e.placeholder).indexOf(n) >= 0 || norm(e.name) === n; });
  }

  // p: {ref} | {selector, index} | {text, role, index} | {label, index}
  function target(p) {
    if (!p) throw new Error('No element given: pass ref, selector, text or label');
    if (p.nodeType === 1) return p;
    var list = null, what = '';
    if (p.ref) {
      var el = byRef(p.ref);
      if (!el) throw new Error('ref ' + p.ref + ' is stale or unknown — take a new safari_snapshot or use safari_find');
      return el;
    }
    if (p.selector) { list = deepQueryAll(p.selector); what = 'selector ' + p.selector; }
    else if (p.label) { list = byLabel(p.label); what = 'field labelled "' + p.label + '"'; }
    else if (p.text) { list = byText(p.text, p.role, p.exact); what = 'text "' + p.text + '"' + (p.role ? ' role=' + p.role : ''); }
    else throw new Error('No element given: pass ref, selector, text or label');
    if (!list.length) throw new Error('Not found: ' + what + '. Try safari_find or safari_snapshot');
    var i = p.index ? p.index - 1 : 0;
    if (!list[i]) throw new Error('Only ' + list.length + ' match(es) for ' + what + ', index ' + p.index + ' is out of range');
    if (!p.index && list.length > 1 && p.selector) {
      // for selectors prefer a visible match
      var v = list.filter(visible)[0];
      if (v) return v;
    }
    return list[i];
  }
  M.target = target;

  M.find = function (o) {
    var list;
    if (o.selector) list = deepQueryAll(o.selector, 200);
    else if (o.label) list = byLabel(o.label);
    else if (o.text) list = byText(o.text, o.role);
    else if (o.role) list = candidates().filter(function (e) { return roleOf(e) === o.role; });
    else throw new Error('Pass text, label, role or selector');
    var lim = o.limit || 10;
    var out = list.slice(0, lim).map(function (el) {
      var w = where(el);
      var line = interactive(el) ? describe(el) : el.tagName.toLowerCase() + ' "' + clip(textOf(el), 80) + '"';
      return '[' + refOf(el) + '] ' + line + (w === 'down' ? ' ↓' : w === 'up' ? ' ↑' : '') + (visible(el) ? '' : ' (hidden)');
    });
    if (list.length > lim) out.push('… ' + list.length + ' total; refine the query or raise limit');
    return out;
  };

  // ---------------- actions ----------------
  function reveal(el) {
    if (!inView(el)) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
  function center(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function mouseOpts(el, extra) {
    var c = center(el);
    var o = { bubbles: true, cancelable: true, composed: true, view: el.ownerDocument.defaultView || W, clientX: c.x, clientY: c.y, screenX: c.x, screenY: c.y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  function fire(el, type, o) {
    var Ctor = /^pointer/.test(type) ? (W.PointerEvent || MouseEvent) : /^drag|^drop/.test(type) ? (W.DragEvent || MouseEvent) : MouseEvent;
    return el.dispatchEvent(new Ctor(type, o));
  }
  function covering(el) {
    var c = center(el);
    var doc = el.ownerDocument;
    var top = doc.elementFromPoint(c.x, c.y);
    if (!top || top === el || el.contains(top) || top.contains(el)) return null;
    // a label covering its own hidden checkbox is fine
    if (el.labels && Array.prototype.some.call(el.labels, function (l) { return l.contains(top); })) return null;
    return top;
  }
  function tagLabel(el) { return '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : '') + '>'; }

  M.hover = function (p) {
    var el = target(p);
    reveal(el);
    var o = mouseOpts(el, { buttons: 0 });
    ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach(function (t) { fire(el, t, o); });
    return describe(el);
  };

  M.click = function (p, opts) {
    opts = opts || {};
    var el = target(p);
    reveal(el);
    var cover = covering(el);
    var mods = opts.modifiers || [];
    var mo = { metaKey: mods.indexOf('cmd') >= 0, shiftKey: mods.indexOf('shift') >= 0, altKey: mods.indexOf('alt') >= 0, ctrlKey: mods.indexOf('ctrl') >= 0 };
    if (opts.button === 'right') { mo.button = 2; mo.buttons = 2; }
    var o = mouseOpts(el, mo);
    var up = mouseOpts(el, Object.assign({}, mo, { buttons: 0 }));
    var desc = describe(el);
    ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach(function (t) { fire(el, t, up); });
    fire(el, 'pointerdown', o);
    var md = fire(el, 'mousedown', o);
    if (md && el.focus) { try { el.focus({ preventScroll: true }); } catch (e) {} }
    fire(el, 'pointerup', up);
    fire(el, 'mouseup', up);
    if (opts.button === 'right') {
      fire(el, 'contextmenu', up);
    } else {
      var n = opts.double ? 2 : 1;
      for (var i = 0; i < n; i++) {
        var tag = el.tagName;
        // native click() runs the default action (follow link, toggle checkbox, submit)
        if (!mods.length && (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'LABEL' || tag === 'SUMMARY' || tag === 'OPTION' || tag === 'SELECT' || tag === 'AREA')) el.click();
        else fire(el, 'click', Object.assign({}, up, { detail: i + 1 }));
      }
      if (opts.double) fire(el, 'dblclick', Object.assign({}, up, { detail: 2 }));
    }
    var note = '';
    if (cover) note += ' (note: covered by ' + tagLabel(cover) + '; event was dispatched to the element directly)';
    if (el.tagName === 'A' && el.target === '_blank' && el.href && !mods.length) M.blocked.push(el.href);
    return desc + note;
  };

  var nativeSetter = function (el) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    var d = Object.getOwnPropertyDescriptor(proto, 'value');
    return d && d.set ? function (v) { d.set.call(el, v); } : function (v) { el.value = v; };
  };
  function key(el, type, k, extra) {
    var o = { key: k, code: k.length === 1 ? (/[a-z]/i.test(k) ? 'Key' + k.toUpperCase() : /\d/.test(k) ? 'Digit' + k : '') : k, bubbles: true, cancelable: true, composed: true };
    var kc = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32, Home: 36, End: 35, PageUp: 33, PageDown: 34 }[k];
    o.keyCode = o.which = kc || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    if (extra) for (var x in extra) o[x] = extra[x];
    return el.dispatchEvent(new KeyboardEvent(type, o));
  }

  function touch(el) { M.touched[refOf(el)] = 1; }
  function setText(el, val, clear, perChar) {
    var tag = el.tagName;
    touch(el);
    try { el.focus({ preventScroll: true }); } catch (e) {}
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      var set = nativeSetter(el);
      if (perChar) {
        if (clear) { set(''); el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); }
        for (var i = 0; i < val.length; i++) {
          var ch = val[i];
          if (!key(el, 'keydown', ch)) continue;
          key(el, 'keypress', ch);
          el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: ch, inputType: 'insertText' }));
          set(el.value + ch);
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }));
          key(el, 'keyup', ch);
        }
      } else {
        el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: val, inputType: 'insertText' }));
        set(clear ? val : el.value + val);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (el.isContentEditable) {
      var sel = el.ownerDocument.getSelection();
      var rg = el.ownerDocument.createRange();
      rg.selectNodeContents(el);
      if (!clear) rg.collapse(false);
      sel.removeAllRanges(); sel.addRange(rg);
      if (!el.ownerDocument.execCommand('insertText', false, val)) {
        if (clear) el.textContent = val; else el.textContent += val;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }));
      }
      return;
    }
    throw new Error('Not a text field: ' + describe(el) + '. Find the field with safari_find {label: "..."}');
  }

  function submitFrom(el) {
    var ok = key(el, 'keydown', 'Enter');
    key(el, 'keypress', 'Enter');
    key(el, 'keyup', 'Enter');
    if (ok && el.form && el.tagName !== 'TEXTAREA') {
      if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit();
      return 'form submitted';
    }
    return ok ? 'Enter' : 'Enter (handled by page)';
  }

  M.type = function (p, o) {
    var el = target(p);
    if (el.tagName === 'LABEL' && el.control) el = el.control;
    reveal(el);
    if (!isTextField(el)) {
      // the target was a label/container — look for a field inside
      var inner = el.querySelector && el.querySelector('input:not([type=hidden]),textarea,[contenteditable=""],[contenteditable=true]');
      if (inner) el = inner;
    }
    setText(el, String(o.value), o.clear !== false, !!o.keys);
    var res = describe(el);
    if (o.submit) res += ' → ' + submitFrom(el);
    return res;
  };

  function chooseOption(el, want) {
    touch(el);
    var wants = Array.isArray(want) ? want : [want];
    var picked = [];
    if (el.multiple) Array.prototype.forEach.call(el.options, function (o) { o.selected = false; });
    wants.forEach(function (w) {
      var ws = String(w), wl = norm(ws);
      var opt = Array.prototype.find.call(el.options, function (o) { return o.text.trim() === ws || o.value === ws; }) ||
        Array.prototype.find.call(el.options, function (o) { return norm(o.text) === wl; }) ||
        Array.prototype.find.call(el.options, function (o) { return norm(o.text).indexOf(wl) >= 0; });
      if (!opt) throw new Error('No option "' + ws + '". Available: ' + Array.prototype.map.call(el.options, function (o) { return o.text.trim(); }).slice(0, 40).join(' | '));
      // select by index: several options may share a value (often an empty placeholder)
      if (el.multiple) opt.selected = true; else el.selectedIndex = opt.index;
      picked.push(opt.text.trim());
    });
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return picked;
  }

  function setChecked(el, want) {
    if (el.tagName === 'LABEL' && el.control) el = el.control;
    touch(el);
    var cur = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.getAttribute('aria-checked') === 'true';
    if (cur !== want) {
      if (el.type === 'checkbox' || el.type === 'radio') el.click();
      else M.click(el);
    }
    var now = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.getAttribute('aria-checked') === 'true';
    return describe(el) + (now !== want ? ' (could not toggle)' : '');
  }

  // select: native <select>, checkbox/radio/switch, or a custom ARIA dropdown
  M.select = function (p, o) {
    var el = target(p);
    if (el.tagName === 'LABEL' && el.control) el = el.control;
    reveal(el);
    if (o.checked !== undefined && o.checked !== null) return setChecked(el, !!o.checked);
    if (el.tagName === 'SELECT') {
      if (o.option === undefined || o.option === null) throw new Error('Pass option: one of ' + Array.prototype.map.call(el.options, function (x) { return x.text.trim(); }).slice(0, 30).join(' | '));
      return 'selected: ' + chooseOption(el, o.option).join(', ');
    }
    if (o.option === undefined) throw new Error('Pass option (for lists) or checked (for checkboxes)');
    // custom dropdown: open it, then click the option
    M.click(el);
    var want = norm(o.option);
    var t0 = Date.now();
    return new Promise(function (resolve, reject) {
      (function tick() {
        var opts = [];
        walk(document.documentElement, function (x) {
          var r = x.getAttribute && x.getAttribute('role');
          if ((r === 'option' || r === 'menuitem' || r === 'menuitemradio' || r === 'treeitem' || x.tagName === 'LI') && visible(x)) opts.push(x);
        });
        var hit = opts.filter(function (x) { return norm(nameOf(x)) === want; })[0] || opts.filter(function (x) { return x.getAttribute('role') && norm(nameOf(x)).indexOf(want) >= 0; })[0];
        if (hit) { M.click(hit); resolve('selected: ' + clip(nameOf(hit), 60)); return; }
        if (Date.now() - t0 > 2500) {
          var names = opts.filter(function (x) { return x.getAttribute('role'); }).slice(0, 25).map(function (x) { return clip(nameOf(x), 30); });
          reject(new Error('Option "' + o.option + '" did not appear. ' + (names.length ? 'Visible options: ' + names.join(' | ') : 'The list did not open — take a safari_snapshot')));
          return;
        }
        setTimeout(tick, 120);
      })();
    });
  };

  // Fill several fields in one call
  M.fill = function (fields, o) {
    var out = [];
    var last = null;
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      var el;
      try {
        el = target(f);
        if (el.tagName === 'LABEL' && el.control) el = el.control;
        last = el;
        var v = f.value;
        if (el.tagName === 'SELECT') { chooseOption(el, v); out.push('✓ ' + describe(el).replace(/ \{.*\}$/, '')); }
        else if (el.type === 'checkbox' || el.type === 'radio' || /^(checkbox|switch|radio)$/.test(el.getAttribute('role') || '')) {
          var want = v === true || v === 'true' || v === 1 || v === '1' || v === 'on' || v === 'yes';
          out.push('✓ ' + setChecked(el, want));
        } else if (el.type === 'file') out.push('✗ ' + describe(el) + ': use safari_upload for files');
        else { setText(el, String(v), true, !!f.keys); out.push('✓ ' + describe(el)); }
      } catch (e) {
        out.push('✗ ' + JSON.stringify(f).slice(0, 80) + ': ' + errStr(e));
      }
    }
    if (o && o.submit && last) out.push('→ ' + submitFrom(last));
    return out;
  };

  // Keys with emulated default actions (synthetic events do not trigger them)
  function tabbables() {
    var out = [];
    walk(document.documentElement, function (el) {
      if (el.disabled) return;
      var ti = el.getAttribute('tabindex');
      if (ti !== null && Number(ti) < 0) return;
      if (/^(A|BUTTON|INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(el.tagName) || ti !== null || el.isContentEditable) {
        if (el.tagName === 'A' && !el.hasAttribute('href') && ti === null) return;
        if (el.type === 'hidden') return;
        if (visible(el)) out.push(el);
      }
    });
    return out;
  }
  M.press = function (k, mods, p) {
    mods = mods || [];
    var el = p ? target(p) : null;
    if (el) { try { el.focus({ preventScroll: true }); } catch (e) {} }
    el = el || document.activeElement || document.body || document.documentElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (k === 'Space') k = ' ';
    var ex = { metaKey: mods.indexOf('cmd') >= 0, shiftKey: mods.indexOf('shift') >= 0, altKey: mods.indexOf('alt') >= 0, ctrlKey: mods.indexOf('ctrl') >= 0 };
    var ok = key(el, 'keydown', k, ex);
    if (k.length === 1 && !ex.metaKey && !ex.ctrlKey) key(el, 'keypress', k, ex);
    var did = '';
    if (ok) {
      var tf = isTextField(el);
      if (k === 'Enter') {
        if (el.tagName === 'INPUT' && el.form) { el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); did = 'form submitted'; }
        else if (/^(A|BUTTON|SUMMARY)$/.test(el.tagName) || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'link') { el.click(); did = 'click'; }
      } else if (k === ' ' && (/^(BUTTON|SUMMARY)$/.test(el.tagName) || el.type === 'checkbox' || el.type === 'radio' || /^(button|checkbox|switch)$/.test(el.getAttribute('role') || ''))) { el.click(); did = 'click'; }
      else if (k === 'Tab') {
        var list = tabbables();
        var i = list.indexOf(el);
        var nx = list[(i + (ex.shiftKey ? -1 : 1) + list.length) % list.length];
        if (nx) { nx.focus(); did = 'focus → ' + describe(nx); }
      } else if (tf && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        var set = nativeSetter(el), v = el.value, s0 = el.selectionStart, s1 = el.selectionEnd;
        var hasSel = typeof s0 === 'number' && s0 !== null;
        if (ex.metaKey && k.toLowerCase() === 'a') { el.select(); did = 'selected all'; }
        else if (k === 'Backspace' || k === 'Delete') {
          if (hasSel && s1 > s0) { set(v.slice(0, s0) + v.slice(s1)); }
          else if (hasSel && k === 'Backspace' && s0 > 0) { set(v.slice(0, s0 - 1) + v.slice(s0)); el.setSelectionRange(s0 - 1, s0 - 1); }
          else if (!hasSel) set(v.slice(0, -1));
          else if (k === 'Delete') set(v.slice(0, s0) + v.slice(s0 + 1));
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: k === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward' }));
          did = 'deleted';
        } else if (k.length === 1 && !ex.metaKey && !ex.ctrlKey) {
          if (hasSel) { set(v.slice(0, s0) + k + v.slice(s1)); el.setSelectionRange(s0 + 1, s0 + 1); } else set(v + k);
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: k, inputType: 'insertText' }));
          did = 'inserted';
        }
      } else if (el.tagName === 'SELECT' && (k === 'ArrowDown' || k === 'ArrowUp')) {
        var ni = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + (k === 'ArrowDown' ? 1 : -1)));
        if (ni !== el.selectedIndex) { el.selectedIndex = ni; el.dispatchEvent(new Event('change', { bubbles: true })); did = 'selected ' + el.options[ni].text; }
      } else if (/^(PageDown|PageUp|End|Home|ArrowDown|ArrowUp)$/.test(k) && !tf && el.tagName !== 'SELECT') {
        var d = { PageDown: innerHeight * 0.85, PageUp: -innerHeight * 0.85, ArrowDown: 40, ArrowUp: -40 }[k];
        if (k === 'End') scrollTo(0, document.documentElement.scrollHeight); else if (k === 'Home') scrollTo(0, 0); else scrollBy(0, d);
        did = 'scrolled';
      }
    }
    key(el, 'keyup', k, ex);
    return (el === document.body ? 'body' : describe(el)) + (did ? ' → ' + did : ok ? '' : ' (handled by page)');
  };

  // Scrolling. If the window cannot scroll (SPA with its own container), scroll the largest scrollable block.
  function mainScroller() {
    var se = document.scrollingElement || document.documentElement;
    var body = document.body || document.documentElement;
    if (se.scrollHeight > innerHeight + 4 && style(body).overflowY !== 'hidden' && style(document.documentElement).overflowY !== 'hidden') return null;
    var best = null, bestA = 0;
    walk(body, function (el) {
      if (el.scrollHeight > el.clientHeight + 20 && el.clientHeight > 100) {
        var oy = style(el).overflowY;
        if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
          var a = el.clientWidth * el.clientHeight;
          if (a > bestA) { bestA = a; best = el; }
        }
      }
    });
    return best;
  }
  M.scroll = function (o) {
    var box = null;
    if (o.target && (o.dy !== undefined || o.dx !== undefined || o.to)) box = target(o.target);
    else if (o.target) { var el = target(o.target); el.scrollIntoView({ block: 'center' }); return 'to element ' + describe(el) + ' · ' + pos(null); }
    if (!box) box = mainScroller();
    var dy = o.dy === undefined ? (o.to ? 0 : innerHeight * 0.8) : o.dy;
    if (box) {
      if (o.to === 'top') box.scrollTop = 0; else if (o.to === 'bottom') box.scrollTop = box.scrollHeight; else { box.scrollTop += dy; box.scrollLeft += (o.dx || 0); }
    } else {
      if (o.to === 'top') scrollTo(0, 0); else if (o.to === 'bottom') scrollTo(0, (document.scrollingElement || document.documentElement).scrollHeight); else scrollBy(o.dx || 0, dy);
    }
    return pos(box);
  };
  function pos(box) {
    if (box) return 'container ' + tagLabel(box) + ' ' + Math.round(box.scrollTop) + '/' + Math.max(0, box.scrollHeight - box.clientHeight) + 'px';
    var se = document.scrollingElement || document.documentElement;
    return Math.round(scrollY) + '/' + Math.max(0, se.scrollHeight - innerHeight) + 'px';
  }

  M.drag = function (from, to) {
    var a = target(from), b = target(to);
    reveal(a);
    var dt = new DataTransfer();
    var oa = mouseOpts(a), ob = mouseOpts(b);
    fire(a, 'pointerdown', oa); fire(a, 'mousedown', oa);
    fire(a, 'dragstart', Object.assign({}, oa, { dataTransfer: dt }));
    fire(a, 'pointermove', oa); fire(a, 'mousemove', oa);
    // intermediate moves for pointer-event based libraries
    for (var i = 1; i <= 5; i++) {
      var o = Object.assign({}, oa, { clientX: oa.clientX + (ob.clientX - oa.clientX) * i / 5, clientY: oa.clientY + (ob.clientY - oa.clientY) * i / 5 });
      var under = document.elementFromPoint(o.clientX, o.clientY) || b;
      fire(under, 'pointermove', o); fire(under, 'mousemove', o);
    }
    fire(b, 'dragenter', Object.assign({}, ob, { dataTransfer: dt }));
    fire(b, 'dragover', Object.assign({}, ob, { dataTransfer: dt }));
    fire(b, 'drop', Object.assign({}, ob, { dataTransfer: dt }));
    fire(a, 'dragend', Object.assign({}, ob, { dataTransfer: dt }));
    var obu = Object.assign({}, ob, { buttons: 0 });
    fire(b, 'pointerup', obu); fire(b, 'mouseup', obu);
    return describe(a) + ' → ' + describe(b);
  };

  // files: [{name, type, b64}]
  M.upload = function (p, files) {
    var el = target(p);
    var dt = new DataTransfer();
    files.forEach(function (f) {
      var bin = atob(f.b64);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      dt.items.add(new File([arr], f.name, { type: f.type || 'application/octet-stream', lastModified: Date.now() }));
    });
    if (el.tagName === 'LABEL' && el.control) el = el.control;
    if (el.tagName !== 'INPUT' || el.type !== 'file') {
      var inner = el.querySelector && el.querySelector('input[type=file]');
      if (inner) el = inner;
    }
    if (el.tagName === 'INPUT' && el.type === 'file') {
      el.files = dt.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'files set on ' + describe(el) + ': ' + files.map(function (f) { return f.name; }).join(', ');
    }
    // drop zone
    var o = mouseOpts(el, { dataTransfer: dt });
    fire(el, 'dragenter', o); fire(el, 'dragover', o); fire(el, 'drop', o);
    return 'files dropped on ' + describe(el) + ': ' + files.map(function (f) { return f.name; }).join(', ');
  };

  // ---------------- reading ----------------
  // Main content: the biggest visible article/main-like block by text length.
  function mainRoot() {
    var cands = Array.prototype.slice.call(document.querySelectorAll('article,main,[role=main],#content,#main,.content,.post,.article,#mw-content-text'));
    var best = null, bestLen = 0;
    cands.forEach(function (c) { if (!visible(c)) return; var l = textOf(c).length; if (l > bestLen * 1.1 || (best && best.contains(c) && l > bestLen * 0.6)) { best = c; bestLen = l; } });
    return best && bestLen > 200 ? best : (document.body || document.documentElement);
  }
  var CHROME = /^(NAV|ASIDE|HEADER|FOOTER)$/;
  var CHROME_ROLE = /^(navigation|complementary|banner|contentinfo|search|menu|menubar|toolbar|dialog)$/;
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|CANVAS|IFRAME|OBJECT|VIDEO|AUDIO|HEAD|BUTTON|SELECT|INPUT|TEXTAREA)$/;
  function toMarkdown(root, links, skipChrome) {
    var out = [];
    var buf = '';
    function flush() { var t = buf.replace(/[ \t]+/g, ' ').trim(); if (t) out.push(t); buf = ''; }
    function inline(n) {
      if (n.nodeType === 3) { buf += n.textContent; return; }
      if (n.nodeType !== 1) return;
      var t = n.tagName;
      if (t === 'BUTTON' || t === 'SELECT') { var bt = clip(textOf(n), 60); if (bt) buf += ' ' + bt + ' '; return; }
      if (t === 'INPUT' || t === 'TEXTAREA') { if (n.value && n.type !== 'password' && n.type !== 'hidden') buf += ' [' + clip(n.value, 60) + '] '; return; }
      if (SKIP.test(t)) return;
      if (n.getClientRects().length === 0 && t !== 'BR' && style(n).display !== 'contents') return;
      if (t === 'BR') { buf += '\n'; return; }
      if (t === 'IMG') { if (n.alt && n.alt.trim()) buf += '[img: ' + clip(n.alt, 60) + ']'; return; }
      if (t === 'A' && links) {
        var txt = clip(textOf(n), 100), h = shortHref(n.getAttribute('href'));
        if (txt && h) { buf += '[' + txt + '](' + h + ')'; return; }
      }
      if (t === 'CODE' && n.parentElement && n.parentElement.tagName !== 'PRE') { buf += '`' + n.textContent + '`'; return; }
      block(n);
    }
    function block(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 1) {
          var t = c.tagName;
          if (SKIP.test(t) && t !== 'BUTTON' && t !== 'SELECT' && t !== 'INPUT' && t !== 'TEXTAREA') continue;
          if (skipChrome && (CHROME.test(t) || CHROME_ROLE.test(c.getAttribute('role') || '') || /(^|[\s_-])(nav|menu|sidebar|toolbar|footer|breadcrumb|cookie)/i.test(typeof c.className === 'string' ? c.className : ''))) continue;
          var disp = '';
          // display:contents boxes have no rects but their children are visible
          if (c.getClientRects().length === 0 && !c.shadowRoot && style(c).display !== 'contents') continue;
          if (/^H[1-6]$/.test(t)) { flush(); out.push('#'.repeat(Number(t[1])) + ' ' + clip(textOf(c), 200)); continue; }
          if (t === 'PRE') { flush(); out.push('```\n' + c.textContent.replace(/\n+$/, '') + '\n```'); continue; }
          if (t === 'TABLE') { flush(); table(c); continue; }
          if (t === 'LI') { flush(); var before = out.length; buf = ''; block(c); flush(); if (out.length > before) out[before] = '- ' + out[before]; continue; }
          if (t === 'HR') { flush(); out.push('---'); continue; }
          disp = (c.ownerDocument.defaultView || W).getComputedStyle(c).display;
          if (disp === 'inline' || disp === 'inline-block' || disp === 'contents' || disp === 'inline-flex') { inline(c); if (c.shadowRoot) block(c.shadowRoot); continue; }
          flush();
          if (c.shadowRoot) block(c.shadowRoot);
          block(c);
          flush();
        } else inline(c);
      }
    }
    function table(tb) {
      var rows = Array.prototype.slice.call(tb.rows, 0, 300);
      rows.forEach(function (r, i) {
        var cells = Array.prototype.map.call(r.cells, function (c) { return clip(textOf(c), 80).replace(/\|/g, '/'); });
        out.push('| ' + cells.join(' | ') + ' |');
        if (i === 0) out.push('|' + cells.map(function () { return '---'; }).join('|') + '|');
      });
      if (tb.rows.length > 300) out.push('… rows in table: ' + tb.rows.length);
    }
    block(root);
    flush();
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  M.read = function (o) {
    o = o || {};
    var root = o.target ? target(o.target) : o.main ? mainRoot() : (document.body || document.documentElement);
    var txt = o.format === 'text' ? textOf(root) : toMarkdown(root, !!o.links, !!o.main);
    txt = txt.replace(/\n{3,}/g, '\n\n').trim();
    if (o.query) {
      // only matching lines: a window around the match plus the nearest heading for orientation
      var terms = String(o.query).toLowerCase().split('|').map(function (s) { return s.trim(); }).filter(Boolean);
      var lines = txt.split('\n');
      var out = [], matches = 0, lastHead = -1, shownHead = -1;
      var maxM = o.max_matches || 20, win = o.window || 160;
      for (var i = 0; i < lines.length && matches < maxM; i++) {
        var line = lines[i];
        if (/^#{1,6} /.test(line)) lastHead = i;
        var L = line.toLowerCase();
        var pos = -1, term = '';
        for (var k = 0; k < terms.length; k++) { var p2 = L.indexOf(terms[k]); if (p2 >= 0 && (pos < 0 || p2 < pos)) { pos = p2; term = terms[k]; } }
        if (pos < 0) continue;
        matches++;
        if (lastHead >= 0 && lastHead !== shownHead && lastHead !== i) { out.push(lines[lastHead]); shownHead = lastHead; }
        var a = Math.max(0, pos - win), b = Math.min(line.length, pos + term.length + win);
        out.push((a > 0 ? '…' : '') + line.slice(a, b) + (b < line.length ? '…' : ''));
      }
      return { total: txt.length, text: matches ? out.join('\n') : 'No matches', matches: matches, capped: matches >= maxM };
    }
    var off = o.offset || 0, max = o.max_chars || 12000;
    return { total: txt.length, text: txt.slice(off, off + max), offset: off, max: max };
  };

  var KEEP_ATTR = /^(id|name|type|href|src|alt|title|role|value|placeholder|for|action|method|checked|selected|disabled|aria-.*|data-testid|data-test|data-qa|class)$/;
  M.html = function (o) {
    var root = o.target ? target(o.target) : document.documentElement;
    if (o.raw) return root.outerHTML;
    var clone = root.cloneNode(true);
    var rm = clone.querySelectorAll('script,style,noscript,template,link,meta,iframe,object,embed');
    Array.prototype.forEach.call(rm, function (x) { x.remove(); });
    Array.prototype.forEach.call(clone.querySelectorAll('svg'), function (x) { var s = document.createElement('svg'); var l = x.getAttribute('aria-label'); if (l) s.setAttribute('aria-label', l); x.replaceWith(s); });
    var tw = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
    var cm = []; while (tw.nextNode()) cm.push(tw.currentNode);
    cm.forEach(function (c) { c.remove(); });
    var all = [clone].concat(Array.prototype.slice.call(clone.querySelectorAll('*')));
    all.forEach(function (el) {
      Array.prototype.slice.call(el.attributes).forEach(function (a) {
        if (!KEEP_ATTR.test(a.name)) el.removeAttribute(a.name);
        else if (a.name === 'class') { var c = a.value.trim().split(/\s+/).filter(function (x) { return x.length < 30; }).slice(0, 3).join(' '); if (c) el.setAttribute('class', c); else el.removeAttribute('class'); }
        else if (/^data:/.test(a.value)) el.setAttribute(a.name, a.value.slice(0, 40) + '…');
        else if (a.value.length > 200) el.setAttribute(a.name, a.value.slice(0, 200) + '…');
      });
    });
    return clone.outerHTML.replace(/\n\s*\n+/g, '\n').replace(/[ \t]{2,}/g, ' ');
  };

  // ---------------- storage ----------------
  M.storage = function (o) {
    var kind = o.kind || 'local';
    if (kind === 'cookie') {
      if (o.op === 'set') { document.cookie = o.key + '=' + encodeURIComponent(o.value == null ? '' : o.value) + '; path=/' + (o.max_age ? '; max-age=' + o.max_age : ''); return 'cookie ' + o.key + ' set'; }
      if (o.op === 'remove') { document.cookie = o.key + '=; path=/; max-age=0'; return 'cookie ' + o.key + ' removed'; }
      var jar = {};
      document.cookie.split(/;\s*/).filter(Boolean).forEach(function (c) { var i = c.indexOf('='); var k = c.slice(0, i), v = c.slice(i + 1); try { v = decodeURIComponent(v); } catch (e) {} jar[k] = v; });
      if (o.key) return jar[o.key] === undefined ? null : jar[o.key];
      return { note: 'HttpOnly cookies are not visible to JS', cookies: jar };
    }
    var st = kind === 'session' ? sessionStorage : localStorage;
    if (o.op === 'set') { st.setItem(o.key, typeof o.value === 'string' ? o.value : JSON.stringify(o.value)); return kind + 'Storage.' + o.key + ' saved'; }
    if (o.op === 'remove') { st.removeItem(o.key); return kind + 'Storage.' + o.key + ' removed'; }
    if (o.op === 'clear') { st.clear(); return kind + 'Storage cleared'; }
    if (o.key) return st.getItem(o.key);
    var res = {};
    for (var i = 0; i < st.length; i++) { var k = st.key(i); res[k] = clip(st.getItem(k), o.value_chars || 200); }
    return res;
  };

  // ---------------- waiting ----------------
  M.check = function (c) {
    var ok;
    if (c.selector) { var l = deepQueryAll(c.selector, 1); ok = !!(l.length && (c.any_visibility || visible(l[0]))); }
    else if (c.text) ok = textOf(document.body || document.documentElement).indexOf(c.text) >= 0;
    else if (c.url) ok = location.href.indexOf(c.url) >= 0 || (function () { try { return new RegExp(c.url).test(location.href); } catch (e) { return false; } })();
    else if (c.idle) ok = M.idle(c.idle_ms || 500);
    else ok = document.readyState === 'complete';
    return c.gone ? !ok : ok;
  };

  // ---------------- geometry for screenshots ----------------
  M.geom = function (p, pad) {
    var r = null;
    if (p) {
      var el = target(p);
      reveal(el);
      var b = el.getBoundingClientRect();
      var off = { x: 0, y: 0 };
      var fw = el.ownerDocument.defaultView;
      while (fw && fw !== W && fw.frameElement) { var fr = fw.frameElement.getBoundingClientRect(); off.x += fr.left; off.y += fr.top; fw = fw.parent; }
      pad = pad || 0;
      r = { x: b.left + off.x - pad, y: b.top + off.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad };
    }
    return { iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio || 1, r: r };
  };

  return M;
})
