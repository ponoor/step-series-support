// The record of the OSC messages sent and received, shared by the tabs. No view here.
// An entry: {id, time, dir: 'tx' | 'rx', address, types, args, error}
//   time   ms since 1970 (Date.now())      error  text, or null
//   report: true   only on a message that nobody asked for (a position report, …)
// Only the last MAX entries are kept; reports go first, or a fast one would push out the commands.
class MsgLog {
  static MAX = 1000;
  constructor(max = MsgLog.MAX) { this.max = max; this.entries = []; this.nextId = 1; this.listeners = new Set(); }
  add({ dir, address, types = '', args = [], error = null, report = false }) {
    const entry = { id: this.nextId++, time: Date.now(), dir, address, types, args: [...args], error };
    if (report) entry.report = true;
    this.entries.push(entry);
    let dropped = null;
    if (this.entries.length > this.max) [dropped] = this.entries.splice(Math.max(0, this.entries.findIndex(e => e.report)), 1);
    this._changed(entry, dropped);
    return entry;
  }
  clear() { this.entries = []; this._changed(null); }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }     // f(entry, the one that went); null: cleared
  _changed(entry, dropped = null) { for (const f of this.listeners) f(entry, dropped); }
}
