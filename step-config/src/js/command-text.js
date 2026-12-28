// The texts of the commands (commands.json) as DOM nodes. They are data: they never go through innerHTML, so whatever
// is in them is shown as text.

const COMMAND = new Map(OSC_COMMANDS.commands.map(c => [c.address, c]));
const inLang = text => text?.[uiLang] ?? text?.en ?? '';
const commandHash = address => '#commands' + encodeURI(address);

// el('a', { href: '#x', class: 'y' }, 'text', node, …). An attribute that is false, null or undefined is left out.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  node.append(...children.filter(c => c != null && c !== false));
  return node;
}

// `code`, [[/address]] (a command: a link to its page; a message: code) and [[section.key]] (a link to the Config tab).
function inlineNodes(text) {
  const nodes = [];
  let at = 0;
  for (const m of text.matchAll(/`([^`]+)`|\[\[([^\]\s]+)\]\]/g)) {
    nodes.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [, code, ref] = m;
    if (code !== undefined) nodes.push(el('code', {}, code));
    else if (COMMAND.has(ref)) nodes.push(el('a', { href: commandHash(ref), class: 'mono' }, ref));
    else nodes.push(ref.startsWith('/') ? el('code', {}, ref) : el('a', { href: '#config', class: 'mono' }, ref));
  }
  nodes.push(text.slice(at));
  return nodes.filter(n => n !== '');
}

// Paragraphs (an empty line between them) and lists (lines that start with "- " or "1. "); nothing else.
function textNodes(text) {
  const out = [];
  for (const block of text.split(/\n\s*\n/)) {
    let para = [], list = null, items = [];
    const flush = () => {
      if (para.length) out.push(el('p', {}, ...inlineNodes(para.join(' '))));
      if (list) out.push(el(list, {}, ...items.map(lines => el('li', {}, ...inlineNodes(lines.join(' '))))));
      para = []; list = null; items = [];
    };
    for (const line of block.split('\n').map(l => l.trim()).filter(Boolean)) {
      const item = /^(?:([-*])|\d+\.)\s+(.*)$/.exec(line);
      if (item) {
        const kind = item[1] ? 'ul' : 'ol';
        if (para.length || (list && list !== kind)) flush();
        list = kind;
        items.push([item[2]]);
      } else if (list) items.at(-1).push(line);
      else para.push(line);
    }
    flush();
  }
  return out;
}

const plainText = text => text.replace(/`([^`]+)`|\[\[([^\]\s]+)\]\]/g, (_, code, ref) => code ?? ref);
// The first sentence, for the list. A point inside `code` or an abbreviation in brackets does not end it.
function shortText(cmd) {
  const text = plainText(inLang(cmd.description).split('\n')[0]);
  return /^.*?[.](?=\s+[A-Z]|$)/.exec(text)?.[0] ?? text;
}
