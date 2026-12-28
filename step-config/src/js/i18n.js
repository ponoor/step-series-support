// The texts of the Test run and Commands tabs. (Those of the Config tab are in its own code.)
// Another language is another key of TEXTS with the same names; what it lacks is shown in English.
const TEXTS = {
  en: {
    'gate.none': 'Connect a board',
    'gate.checking': 'Firmware version not read',
    'gate.unsupported': 'Firmware does not support test run',
    'gate.ready': 'Ready',
    'dialog.ok': 'OK',
    'dialog.cancel': 'Cancel',
  },
};
let uiLang = 'en';

// t('key') -> the text; {name} in it is replaced by vars.name.
function t(key, vars = {}) {
  const text = TEXTS[uiLang]?.[key] ?? TEXTS.en[key];
  if (text === undefined) throw new Error('no text for ' + key);
  return text.replace(/\{(\w+)\}/g, (all, name) => name in vars ? String(vars[name]) : all);
}
