// ── OSC 1.0 messages and SLIP ────────────────────────────────────────────────
// Only what the firmware uses: i (int32), f (float32), s (string). bool is sent as i 0 / 1.
// The type tags are given by the caller: a JavaScript number does not say whether 1000 is i or f.
const SLIP = { END: 0xC0, ESC: 0xDB, ESC_END: 0xDC, ESC_ESC: 0xDD };

const OSC = {
  // encode('/run', 'if', 2, 1000) -> Uint8Array
  encode(address, types = '', ...args) {
    if (!/^\/[\x21-\x7e]+$/.test(address)) throw new Error('OSC address: ' + address);
    if (types.length !== args.length) throw new Error(`${address}: ${types.length} type(s), ${args.length} argument(s)`);
    const out = [];
    const str = s => {
      const b = new TextEncoder().encode(s);
      if (b.includes(0)) throw new Error('OSC string with a NUL');
      out.push(...b);
      do out.push(0); while (out.length % 4);
    };
    const num = (method, v) => {
      const d = new DataView(new ArrayBuffer(4));
      d[method](0, v);
      out.push(...new Uint8Array(d.buffer));
    };
    str(address);
    str(',' + types);
    args.forEach((v, i) => {
      switch (types[i]) {
        case 'i':
          if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) throw new Error(`${address}: not an int32: ${v}`);
          num('setInt32', v); break;
        case 'f':
          if (typeof v !== 'number' || !Number.isFinite(Math.fround(v))) throw new Error(`${address}: not a float32: ${v}`);
          num('setFloat32', v); break;
        case 's':
          if (typeof v !== 'string') throw new Error(`${address}: not a string: ${v}`);
          str(v); break;
        default: throw new Error(`${address}: type ${types[i]} is not used by the firmware`);
      }
    });
    return Uint8Array.from(out);
  },

  // -> {address, types, args}; throws on anything that is not a complete message of i / f / s.
  decode(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    const str = () => {
      const end = bytes.indexOf(0, pos);
      if (end < 0) throw new Error('OSC: string without an end');
      const s = new TextDecoder().decode(bytes.subarray(pos, end));
      pos = (end + 4) & ~3;
      if (pos > bytes.length) throw new Error('OSC: string without its padding');
      return s;
    };
    const address = str();
    if (address[0] !== '/') throw new Error('OSC: not a message: ' + address);
    const tags = str();
    if (tags[0] !== ',') throw new Error('OSC: no type tags');
    const args = [...tags.slice(1)].map(t => {
      if (t === 's') return str();
      if (t !== 'i' && t !== 'f') throw new Error('OSC: type ' + t);
      if (pos + 4 > bytes.length) throw new Error('OSC: cut off');
      const v = t === 'i' ? view.getInt32(pos) : view.getFloat32(pos);
      pos += 4;
      return v;
    });
    if (pos !== bytes.length) throw new Error('OSC: bytes after the arguments');
    return { address, types: tags.slice(1), args };
  },
};

function slipEncode(bytes) {
  const out = [SLIP.END];
  for (const b of bytes) {
    if (b === SLIP.END) out.push(SLIP.ESC, SLIP.ESC_END);
    else if (b === SLIP.ESC) out.push(SLIP.ESC, SLIP.ESC_ESC);
    else out.push(b);
  }
  out.push(SLIP.END);
  return Uint8Array.from(out);
}

// Splits what the board sends into text (JSON lines, dbgPrint) and SLIP frames, byte by byte, so
// it does not matter how the bytes are cut into chunks.
//
// 0xC0 alone does not prove a frame: a configName saved in Shift_JIS can hold it (half-width
// katakana), and G sends that name as it is. So END opens a frame only when '/' (an OSC
// message; the firmware sends no bundles, and prints lines that start with '#') comes next, and the
// address must be printable ASCII up to its NUL: text that got here ("ﾀ/" in a name) shows itself at the
// end of its line at the latest. Frames are limited to maxFrame bytes. What turns out not to be a frame
// goes back to the text.
class RxSplitter {
  constructor({ onText, onFrame, onError = () => {}, maxFrame = 1024 }) {
    Object.assign(this, { onText, onFrame, onError, maxFrame });
    this.reset();
  }
  reset() { this.state = 'text'; this.raw = []; this.frame = []; this.text = []; this.inAddress = false; }
  push(chunk) {
    for (const b of chunk) this._byte(b);
    if (this.text.length) { const t = Uint8Array.from(this.text); this.text = []; this.onText(t); }
  }
  _flushText() { if (this.text.length) { const t = Uint8Array.from(this.text); this.text = []; this.onText(t); } }
  _byte(b) {
    switch (this.state) {
      case 'text':
        if (b === SLIP.END) this.state = 'start'; else this.text.push(b);
        return;
      case 'after':                        // the END that closed a frame
        // The end of that frame may have been cut off (the board gives up a write after 70 ms), so
        // this END can be the start of the next one: '/' opens a frame here too. The firmware prints no
        // text that starts with '/'.
      case 'start':                        // an END was read, nothing after it
        if (b === SLIP.END) { this.state = 'start'; this.raw = []; return; }
        if (b === 0x2F) { this.state = 'frame'; this.raw = [SLIP.END, b]; this.frame = [b]; this.inAddress = true; return; }
        if (this.state === 'after') { this.state = 'text'; this.text.push(b); return; }
        this.state = 'text';
        // END then '{': the end of a frame whose start was missed; the reply starts on a new line.
        // Otherwise the 0xC0 was a character of the text, and so was what is in raw (see 'frame').
        if (b === 0x7B) this.text.push(0x0A, b); else this.text.push(...this.raw, SLIP.END, b);
        this.raw = [];
        return;
      case 'esc':
        this.raw.push(b);
        this.state = 'frame';
        if (b === SLIP.ESC_END) this.frame.push(SLIP.END);
        else if (b === SLIP.ESC_ESC) this.frame.push(SLIP.ESC);
        else this._notAFrame('bad escape');
        return;
      case 'frame':
        if (b === SLIP.END) {
          // Still in the address: a frame that was cut off, if '/' comes next, else text with two 0xC0.
          if (this.inAddress) { this.state = 'start'; this.frame = []; return; }
          const f = Uint8Array.from(this.frame);
          this.state = 'after'; this.raw = []; this.frame = [];
          this._flushText();               // keep the order of text and frames
          this.onFrame(f);
          return;
        }
        this.raw.push(b);
        if (this.inAddress) {
          if (b === 0) this.inAddress = false;
          else if (b < 0x21 || b > 0x7E) { this._notAFrame('not an OSC address'); return; }
        }
        if (b === SLIP.ESC) this.state = 'esc'; else this.frame.push(b);
        if (this.frame.length > this.maxFrame) this._notAFrame('longer than ' + this.maxFrame + ' bytes');
    }
  }
  _notAFrame(why) {
    this.onError(why);
    this.text.push(...this.raw);
    this.state = 'text'; this.raw = []; this.frame = [];
  }
}
