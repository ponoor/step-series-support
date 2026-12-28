// The record of the OSC messages sent and received, shared by the tabs. No view here.
// An entry: {id, time, dir: 'tx' | 'rx', address, types, args, error}
//   time   ms since 1970 (Date.now())      error  text, or null
// Only the last MAX entries are kept.
class MsgLog {
  static MAX = 1000;
  constructor(max = MsgLog.MAX) { this.max = max; this.entries = []; this.nextId = 1; this.listeners = new Set(); }
  add({ dir, address, types = '', args = [], error = null }) {
    const entry = { id: this.nextId++, time: Date.now(), dir, address, types, args: [...args], error };
    this.entries.push(entry);
    if (this.entries.length > this.max) this.entries.shift();
    this._changed(entry);
    return entry;
  }
  clear() { this.entries = []; this._changed(null); }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }     // f(entry); null: cleared
  _changed(entry) { for (const f of this.listeners) f(entry); }
}
