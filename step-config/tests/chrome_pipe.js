// After the shim: port.writable behaves as in Chrome (serial_port_underlying_sink.cc, serial_port.cc):
// write() resolves when all its bytes are in a pipe of `bufferSize` bytes (default 255), whether or not they
// went to the board; there is no time limit; close() waits until everything was sent; abort() drops it.
// The operating system's own buffer is __PIPE__.os bytes (a guess). __PIPE__.reads: the board reads.
(() => {
  window.__PIPE__ = { reads: true, os: 0, pipe: 255 };
  const P = Object.getPrototypeOf(window.__serialShim.port), open = P.open;
  P.open = async function (o) {
    await open.call(this, o);
    const S = window.__PIPE__, port = this, q = [], osq = [];
    let wake = [], dead = false;
    const pump = setInterval(() => {
      while (q.length && osq.length < S.os) osq.push(q.shift());
      if (S.reads && port._ws) { const b = osq.splice(0).concat(q.splice(0)); if (b.length) port._ws.send(Uint8Array.from(b)); }
      const w = wake; wake = []; w.forEach(f => f());
      if (!port._open) clearInterval(pump);
    }, 2);
    const c_abort = () => new DOMException('aborted', 'AbortError');
    const later = () => new Promise(r => wake.push(r));
    this._writable = new WritableStream({
      // as OnAborted(): a pending write or close is rejected at once
      start(c) { c.signal.addEventListener('abort', () => { dead = true; q.length = 0; osq.length = 0; }); },
      async write(chunk) { let i = 0; while (!dead) { while (i < chunk.length && q.length < S.pipe) q.push(chunk[i++]); if (i >= chunk.length) return; await later(); } throw c_abort(); },
      async close() { while ((q.length || osq.length) && !dead) await later(); port._writable = null; if (dead) throw c_abort(); },
      abort() { dead = true; q.length = 0; osq.length = 0; port._writable = null; },
    }, new CountQueuingStrategy({ highWaterMark: 1 }));
  };
})();
