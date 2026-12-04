// Minimal JXA bridge speaking the same protocol as src/jxa/bridge.js, without touching Safari.
ObjC.import('Foundation');
function run() {
  const inp = $.NSFileHandle.fileHandleWithStandardInput;
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  const write = (s) => out.writeData($(s + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
  const OPS = {
    echo: (a) => a,
    sleep: (a) => { delay(a.s); return 'slept'; },
    fail: () => { throw new Error('boom'); },
    unicode: () => 'привет ✓',
  };
  let buf = '';
  write(JSON.stringify({ ready: true }));
  for (;;) {
    const d = inp.availableData;
    if (Number(d.length) === 0) return;
    buf += $.NSString.alloc.initWithDataEncoding(d, $.NSUTF8StringEncoding).js;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      try { write(JSON.stringify({ id: m.id, ok: true, r: OPS[m.op](m.a) })); }
      catch (e) { write(JSON.stringify({ id: m.id, ok: false, e: e.message })); }
    }
  }
}
