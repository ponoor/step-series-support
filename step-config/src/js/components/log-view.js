// A list of the messages in a MsgLog, with a filter, Clear and Copy. Any tab can have one:
//   new LogView(element, msgLog, { hideReports: false })
// Every view shows the same record; the filter is of the view.

const LOG_ALARMS = ['/overCurrent', '/stall', '/uvlo', '/thermalStatus'];      // reports that are never hidden

const logTime = ms => { const d = new Date(ms); return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0'); };
// A float keeps a decimal point (1000.0, or 1000. for Max), so that it stays a float where the text is used.
function logFloat(v, whole) {
  const s = String(+v.toPrecision(7));     // a float32 has no more digits
  return /^-?\d+$/.test(s) ? s + whole : s;
}

const oscText = e => [e.address, ...e.args.map((a, i) => e.types[i] === 's' ? JSON.stringify(a) : e.types[i] === 'f' ? logFloat(a, '.0') : a)].join(' ');

// The texts for Copy. OSC text: all given messages, one per line, with time and direction.
// Max and Python: only what was sent, as messages for [udpsend] and as a python-osc script with the same pauses.
const LOG_FORMATS = {
  osc: entries => entries.map(e => `${logTime(e.time)} ${e.dir === 'tx' ? '>' : '<'} ` + oscText(e)).join('\n'),
  max: entries => sentEntries(entries).map(e => [e.address, ...e.args.map((a, i) =>
    e.types[i] === 's' ? '"' + a.replace(/(["\\])/g, '\\$1') + '"' : e.types[i] === 'f' ? logFloat(a, '.') : a)].join(' ')).join('\n'),
  python: entries => {
    const lines = ['import time', 'from pythonosc.udp_client import SimpleUDPClient', '',
      'client = SimpleUDPClient("10.0.0.101", 50000)   # the address and the port of the board', ''];
    let last = null;
    for (const e of sentEntries(entries)) {
      if (last !== null && e.time - last >= 10) lines.push(`time.sleep(${((e.time - last) / 1000).toFixed(2)})`);
      last = e.time;
      const args = e.args.map((a, i) => e.types[i] === 's' ? JSON.stringify(a) : e.types[i] === 'f' ? logFloat(a, '.0') : a);
      lines.push(`client.send_message("${e.address}", [${args.join(', ')}])`);
    }
    return lines.join('\n') + '\n';
  },
};
const sentEntries = entries => entries.filter(e => e.dir === 'tx' && !e.error);

// navigator.clipboard is not there in every browser for file://
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
  const el = document.createElement('textarea');
  el.value = text;
  el.className = 'vh';
  document.body.append(el);
  el.select();
  try { return document.execCommand('copy'); } finally { el.remove(); }
}

// A command that switches a report on or off that the filter hides.
const switchesReports = address => { const c = COMMAND.get(address); return c?.safety === 'report' && !!c.notifies?.some(a => !a.startsWith('/error/') && !LOG_ALARMS.includes(a)); };

class LogView {
  static n = 0;
  constructor(el, log, { hideReports = true } = {}) {
    this.log = log;
    this.rows = new Map();                 // id of the entry -> its row
    const id = 'log' + ++LogView.n;
    el.classList.add('log');
    el.innerHTML = `<div class="log-bar"><h2 class="cds--type-heading-02">${t('log.title')}</h2>
      <label class="log-filter">${toggleHtml(id + '-hide', '', '', '')}<span>${t('log.hideReports')}</span></label>${tipHtml(t('log.hideTip'), t('log.hideReports'))}
      <label class="log-as" for="${id}-as">${t('log.copyAs')}</label>
      <span class="cds--select-input__wrapper"><select id="${id}-as" class="cds--select-input cds--select-input--sm cds--layout--size-sm">
        <option value="osc">${t('log.osc')}</option><option value="max">${t('log.max')}</option><option value="python">${t('log.python')}</option>
      </select>${iconHtml('chevron-down', 'cds--select__arrow')}</span>
      <button type="button" class="log-copy ${btnClass('tertiary', 'sm')}">${t('log.copy')}</button>
      <button type="button" class="log-clear ${btnClass('ghost', 'sm')}">${t('log.clear')}</button></div>
      <div class="log-list mono" role="log" aria-live="off" aria-label="${t('log.title')}" tabindex="0"></div>
      <p class="log-hidden" role="status" hidden>${t('log.hidden')} <button type="button" class="log-show ${btnClass('ghost', 'sm')}">${t('log.show')}</button></p>`;
    this.list = el.querySelector('.log-list');
    this.hide = el.querySelector('input');
    this.hide.checked = hideReports;
    this.hidden = el.querySelector('.log-hidden');       // after a command that switches reports, while they are hidden
    this.hide.addEventListener('change', () => { this.hidden.hidden = true; this.render(); });
    el.querySelector('.log-show').addEventListener('click', () => { this.hide.click(); this.hide.focus(); });
    el.querySelector('.log-clear').addEventListener('click', () => log.clear());
    const copy = el.querySelector('.log-copy');
    copy.addEventListener('click', async () => {
      const ok = await copyText(LOG_FORMATS[el.querySelector('select').value](this.shown()));
      copy.textContent = ok ? t('log.copied') : t('log.copyFailed');
      setTimeout(() => { copy.textContent = t('log.copy'); }, 1500);
    });
    log.onChange((entry, dropped) => {
      if (!entry) { this.render(); return; }
      if (dropped) { this.rows.get(dropped.id)?.remove(); this.rows.delete(dropped.id); }
      if (this.isShown(entry)) this.append(entry);
      if (this.hide.checked && entry.dir === 'tx' && switchesReports(entry.address)) this.hidden.hidden = false;
    });
    this.render();
  }
  isShown(e) { return !(this.hide.checked && e.report && !LOG_ALARMS.includes(e.address)); }
  shown() { return this.log.entries.filter(e => this.isShown(e)); }
  render() {
    this.rows.clear();
    this.list.replaceChildren();
    for (const e of this.shown()) this.append(e);
  }
  append(e) {
    const atEnd = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 30;
    const row = document.createElement('div');
    row.className = 'log-row' + (e.error ? ' log-error' : '');
    const cell = (cls, text, title = '') => { const s = document.createElement('span'); s.className = cls; s.textContent = text; s.title = title; row.append(s); };
    cell('log-time', logTime(e.time));
    cell('log-dir', e.dir === 'tx' ? '→' : '←', e.dir === 'tx' ? t('log.sent') : t('log.received'));
    cell('log-address', e.address);
    cell('log-args', e.args.map((a, i) => e.types[i] === 'f' && typeof a === 'number' ? logFloat(a, '.0') : String(a)).join(' ') +
      (e.error && e.dir === 'tx' ? '  (' + e.error + ')' : ''));
    this.rows.set(e.id, row);
    this.list.append(row);
    if (atEnd) this.list.scrollTop = this.list.scrollHeight;
  }
}
