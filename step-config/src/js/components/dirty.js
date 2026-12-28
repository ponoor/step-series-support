// Which fields were changed. Only the values; the view asks for the state of a field.
// Three values per field:
//   base     what is saved on the SD card (or in the loaded file)
//   board    what the board runs with now (its RAM): differs from base after a value was sent, not saved
//   current  what the field shows
// and from them the state:
//   clean    current = board = base
//   applied  current = board, not saved (lost at a reboot)
//   edited   current is not what the board has
// So a field put back to the saved value after another one was sent is `edited`: the board still has the
// other one. The Config tab, which sends nothing before a save, has only clean and edited.
class DirtyTracker {
  constructor() { this.fields = new Map(); this.listeners = new Set(); }

  // Start again with these values as the saved ones: {key: value}. Other fields are forgotten.
  load(values) {
    this.fields = new Map(Object.entries(values).map(([k, v]) => [k, { base: v, board: v, current: v }]));
    this._changed();
  }
  set(key, value) { this._get(key).current = value; this._changed(); }
  // All three at once, for a field whose values come from elsewhere (the Test run tab). A new field is added.
  put(key, base, board, current) {
    const f = this.fields.get(key);
    if (f && f.base === base && f.board === board && f.current === current) return;
    this.fields.set(key, { base, board, current });
    this._changed();
  }
  // The board took the values (all fields, or the keys given).
  applied(keys = this.fields.keys()) {
    for (const k of keys) { const f = this._get(k); f.board = f.current; }
    this._changed();
  }
  // The values are on the SD card.
  saved(keys = this.fields.keys()) {
    for (const k of keys) { const f = this._get(k); f.base = f.board = f.current; }
    this._changed();
  }
  // The same with the values that were saved ({key: value}): a field changed since then stays changed.
  savedAs(values) {
    for (const [k, v] of Object.entries(values)) if (this.fields.has(k)) { const f = this._get(k); f.base = f.board = v; }
    this._changed();
  }
  // What the fields show now: {key: value}.
  values() { return Object.fromEntries([...this.fields].map(([k, f]) => [k, f.current])); }
  // Back to the saved value, which is returned for the field to show.
  revert(key) { const f = this._get(key); f.current = f.base; this._changed(); return f.base; }

  has(key) { return this.fields.has(key); }
  value(key) { return this._get(key).current; }
  base(key) { return this._get(key).base; }
  state(key) {
    const f = this._get(key);
    if (!DirtyTracker.same(f.current, f.board)) return 'edited';
    return DirtyTracker.same(f.board, f.base) ? 'clean' : 'applied';
  }
  // {edited, applied, total} of all fields, or of those for which filter(key) is true (a panel).
  count(filter = () => true) {
    const n = { edited: 0, applied: 0, total: 0 };
    for (const k of this.fields.keys()) {
      const s = filter(k) ? this.state(k) : 'clean';
      if (s !== 'clean') { n[s]++; n.total++; }
    }
    return n;
  }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }

  static same(a, b) {
    return Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length && a.every((x, i) => DirtyTracker.same(x, b[i])) : a === b;
  }
  _get(key) {
    const f = this.fields.get(key);
    if (!f) throw new Error('no field ' + key);
    return f;
  }
  _changed() { for (const f of this.listeners) f(); }
}
