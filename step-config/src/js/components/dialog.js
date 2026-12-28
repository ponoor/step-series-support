// A question in a <dialog>. alert() and confirm() stop the page, and with it the heartbeat of a test-run
// session, so the board would stop the motors.
//
//   await showDialog({ text, buttons: [{ value, label, kind }], cancel })  -> the value of the button;
//                                      Esc: `cancel` (null if not given). kind: '', 'primary', 'danger'
//   await confirmDialog(text, { ok, cancel, danger, safe })                -> true / false
// The text is plain; its line breaks are kept. The first primary or danger button has the focus;
// with `safe` it is the first button of all, so that a key that is still held does not say yes.

// The classes of a button. The short name (primary, danger) stays as a class of its own.
function btnClass(kind, size = 'md') {
  return `${kind} cds--btn cds--btn--${kind || 'secondary'} cds--btn--${size} cds--layout--size-${size}`.trim();
}

function showDialog({ text, buttons, cancel = null, safe = false }) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg';
    const p = document.createElement('p');
    p.id = 'dlg-text';
    p.className = 'cds--type-body-01';
    p.textContent = text;
    dlg.setAttribute('aria-labelledby', p.id);
    const row = document.createElement('div');
    row.className = 'dlg-buttons';
    let result = cancel;
    for (const { value, label, kind = '' } of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = btnClass(kind, 'lg');
      b.textContent = label;
      b.addEventListener('click', () => { result = value; dlg.close(); });
      row.append(b);
    }
    dlg.append(p, row);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
    row.querySelector(safe ? 'button' : '.primary, .danger')?.focus();
  });
}

function confirmDialog(text, { ok = t('dialog.ok'), cancel = t('dialog.cancel'), danger = false, safe = false } = {}) {
  return showDialog({
    text, cancel: false, safe,
    buttons: [{ value: false, label: cancel }, { value: true, label: ok, kind: danger ? 'danger' : 'primary' }],
  });
}
