'use strict';
/**
 * Leitura das páginas dos parceiros (coletor de cartas contempladas), sem bibliotecas externas:
 * - parseHtml: transforma o HTML numa árvore (tolerante a HTML malformado, como os navegadores);
 * - xpath: avalia expressões XPath 1.0 do dia a dia (caminhos, //, *, @atributo, text(), predicados com posição,
 *   comparações, and/or, contains(), starts-with(), normalize-space(), not(), last(), position(), translate(),
 *   substring-before/after(), concat(), count(), string(), number(), eixos following-sibling, ancestor etc. e união |);
 * - jsonPath: caminho simples em JSON (data.items, $.resultado[*].valor, lista[0].nome).
 */

/* ------------------------- HTML → árvore ------------------------- */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'keygen', 'command']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'xmp', 'template']);
// Elementos que fecham um <p> aberto (regra do HTML)
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
// Fechamento implícito: abrir a chave fecha os elementos da lista que estiverem abertos (até a fronteira)
const IMPLIED = {
  li: [['li'], ['ul', 'ol']],
  dt: [['dt', 'dd'], ['dl']],
  dd: [['dt', 'dd'], ['dl']],
  tr: [['tr', 'td', 'th'], ['table', 'tbody', 'thead', 'tfoot']],
  td: [['td', 'th'], ['tr', 'table']],
  th: [['td', 'th'], ['tr', 'table']],
  thead: [['tbody', 'thead', 'tfoot', 'tr', 'td', 'th'], ['table']],
  tbody: [['tbody', 'thead', 'tfoot', 'tr', 'td', 'th'], ['table']],
  tfoot: [['tbody', 'thead', 'tfoot', 'tr', 'td', 'th'], ['table']],
  option: [['option'], ['select', 'datalist', 'optgroup']],
  optgroup: [['optgroup', 'option'], ['select']],
};

const ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', deg: '°', ordm: 'º', ordf: 'ª', sect: '§',
  hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', bull: '•', middot: '·',
  euro: '€', cent: '¢', pound: '£', times: '×', divide: '÷', plusmn: '±', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾', trade: '™',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  agrave: 'à', egrave: 'è', igrave: 'ì', ograve: 'ò', ugrave: 'ù', Agrave: 'À', Egrave: 'È', Igrave: 'Ì', Ograve: 'Ò', Ugrave: 'Ù',
  acirc: 'â', ecirc: 'ê', icirc: 'î', ocirc: 'ô', ucirc: 'û', Acirc: 'Â', Ecirc: 'Ê', Icirc: 'Î', Ocirc: 'Ô', Ucirc: 'Û',
  atilde: 'ã', otilde: 'õ', ntilde: 'ñ', Atilde: 'Ã', Otilde: 'Õ', Ntilde: 'Ñ', ccedil: 'ç', Ccedil: 'Ç',
  auml: 'ä', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Euml: 'Ë', Iuml: 'Ï', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß',
};

/** Decodifica entidades HTML (&amp;, &aacute;, &#233;, &#xE9;). */
function decodeEntities(s) {
  if (!s || s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m;
      try {
        return String.fromCodePoint(code === 0xa0 ? 0xa0 : code);
      } catch {
        return m;
      }
    }
    return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : Object.prototype.hasOwnProperty.call(ENT, e.toLowerCase()) && !/[A-Z]/.test(e.slice(1)) ? ENT[e.toLowerCase()] : m;
  });
}

function makeNode(type, extra) {
  return { type, parent: null, children: [], ...extra };
}

function parseAttrs(src) {
  const attrs = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(attrs, name)) continue;
    const v = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[name] = decodeEntities(v);
  }
  return attrs;
}

/** HTML → árvore { type: 'document', children } com elementos { type: 'element', tag, attrs, children, parent } e textos. */
function parseHtml(html) {
  const src = String(html ?? '');
  const doc = makeNode('document', { tag: '#document' });
  const stack = [doc];
  const top = () => stack[stack.length - 1];
  const append = (n) => {
    const p = top();
    n.parent = p;
    p.children.push(n);
  };
  const openIndex = (tag, boundary) => {
    for (let i = stack.length - 1; i > 0; i--) {
      const t = stack[i].tag;
      if (t === tag) return i;
      if (boundary && boundary.includes(t)) return -1;
    }
    return -1;
  };
  const closeTo = (i) => {
    if (i > 0) stack.length = i;
  };
  let i = 0;
  const len = src.length;
  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      append(makeNode('text', { text: decodeEntities(src.slice(i)) }));
      break;
    }
    if (lt > i) append(makeNode('text', { text: decodeEntities(src.slice(i, lt)) }));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i + 9);
      append(makeNode('text', { text: src.slice(i + 9, end === -1 ? len : end) }));
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const end = src.indexOf('>', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    const close = src[i + 1] === '/';
    const nameM = /^[a-zA-Z][a-zA-Z0-9:_-]*/.exec(src.slice(i + (close ? 2 : 1), i + (close ? 2 : 1) + 64));
    if (!nameM) {
      // "<" solto no texto
      append(makeNode('text', { text: '<' }));
      i += 1;
      continue;
    }
    const tag = nameM[0].toLowerCase();
    // Fim da tag, respeitando aspas nos atributos
    let j = i + (close ? 2 : 1) + nameM[0].length;
    let q = null;
    for (; j < len; j++) {
      const ch = src[j];
      if (q) {
        if (ch === q) q = null;
      } else if (ch === '"' || ch === "'") q = ch;
      else if (ch === '>') break;
    }
    const inner = src.slice(i + (close ? 2 : 1) + nameM[0].length, j);
    i = j + 1;
    if (close) {
      if (tag === 'p' && openIndex('p', ['div', 'section', 'article', 'td', 'th', 'li', 'body']) === -1) {
        append(makeNode('element', { tag: 'p', attrs: {} }));
        continue;
      }
      const at = openIndex(tag, tag === 'li' ? ['ul', 'ol'] : null);
      if (at > 0) closeTo(at);
      continue;
    }
    const selfClose = /\/\s*$/.test(inner);
    const attrs = parseAttrs(selfClose ? inner.replace(/\/\s*$/, '') : inner);
    if (CLOSES_P.has(tag)) {
      const p = openIndex('p', ['div', 'section', 'article', 'td', 'th', 'li', 'button', 'body', 'table']);
      if (p > 0) closeTo(p);
    }
    const rule = IMPLIED[tag];
    if (rule) {
      // Fecha o elemento mais externo da lista antes da fronteira (ex.: um <tr> novo fecha o <th> e o <tr> abertos)
      const [closes, boundary] = rule;
      let found = -1;
      for (let k = stack.length - 1; k > 0; k--) {
        const t = stack[k].tag;
        if (boundary.includes(t)) break;
        if (closes.includes(t)) found = k;
      }
      if (found > 0) closeTo(found);
    }
    // Tabela sem <tbody> (ou sem <tr>) no HTML: o navegador cria os dois, e o XPath copiado do Chrome traz o tbody
    if (tag === 'tr' && top().tag === 'table') {
      const tb = makeNode('element', { tag: 'tbody', attrs: {}, implied: true });
      append(tb);
      stack.push(tb);
    } else if ((tag === 'td' || tag === 'th') && ['table', 'tbody', 'thead', 'tfoot'].includes(top().tag)) {
      if (top().tag === 'table') {
        const tb = makeNode('element', { tag: 'tbody', attrs: {}, implied: true });
        append(tb);
        stack.push(tb);
      }
      const tr = makeNode('element', { tag: 'tr', attrs: {}, implied: true });
      append(tr);
      stack.push(tr);
    }
    const el = makeNode('element', { tag, attrs });
    append(el);
    if (VOID.has(tag) || selfClose) continue;
    if (RAW.has(tag)) {
      const endRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = src.slice(i);
      const m = endRe.exec(rest);
      const text = m ? rest.slice(0, m.index) : rest;
      if (text) {
        const t = makeNode('text', { text: tag === 'textarea' || tag === 'title' ? decodeEntities(text) : text });
        t.parent = el;
        el.children.push(t);
      }
      i += m ? m.index + m[0].length : rest.length;
      continue;
    }
    stack.push(el);
  }
  // Página sem <html> (ou sem <body>): o navegador cria os dois, e o XPath completo copiado começa em /html/body
  const tops = doc.children.filter((c) => c.type === 'element');
  if (tops.length && !tops.some((c) => c.tag === 'html')) {
    const root = makeNode('element', { tag: 'html', attrs: {}, implied: true });
    let inner = root;
    if (!tops.some((c) => c.tag === 'body')) {
      inner = makeNode('element', { tag: 'body', attrs: {}, implied: true });
      inner.parent = root;
      root.children.push(inner);
    }
    for (const c of doc.children) {
      c.parent = inner;
      inner.children.push(c);
    }
    root.parent = doc;
    doc.children = [root];
  }
  return doc;
}

/** Texto de um nó (como o string() do XPath). */
function textOf(n) {
  if (n == null) return '';
  if (typeof n === 'string') return n;
  if (n.type === 'text') return n.text;
  if (n.type === 'attr') return n.value;
  let out = '';
  const walk = (x) => {
    for (const c of x.children) {
      if (c.type === 'text') out += c.text;
      else if (c.type === 'element' && c.tag !== 'script' && c.tag !== 'style') walk(c);
    }
  };
  walk(n);
  return out;
}
const squash = (s) => String(s ?? '').replace(/[\s\u00a0]+/g, ' ').trim();

/** HTML de volta (amostra para a tela de configuração; atributos e textos escapados). */
function outerHtml(n, max = 4000) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let out = '';
  const walk = (x, depth) => {
    if (out.length > max) return;
    if (x.type === 'text') {
      const t = squash(x.text);
      if (t) out += esc(t);
      return;
    }
    if (x.type === 'document') {
      x.children.forEach((c) => walk(c, depth));
      return;
    }
    if (x.tag === 'script' || x.tag === 'style' || x.tag === 'svg') {
      out += `<${x.tag}>…</${x.tag}>`;
      return;
    }
    const attrs = Object.entries(x.attrs || {}).map(([k, v]) => ` ${k}="${esc(v).replace(/"/g, '&quot;').slice(0, 120)}"`).join('');
    out += `${depth ? `\n${'  '.repeat(Math.min(depth, 8))}` : ''}<${x.tag}${attrs}>`;
    if (VOID.has(x.tag)) return;
    x.children.forEach((c) => walk(c, depth + 1));
    out += `</${x.tag}>`;
  };
  walk(n, 0);
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/* ------------------------- XPath ------------------------- */

class XPathError extends Error {}

function tokenize(expr) {
  const toks = [];
  const s = String(expr);
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['//', '::', '..', '!=', '<=', '>='].includes(two)) {
      toks.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('/[]()@,|=<>*.+-'.includes(ch)) {
      // "." seguido de dígito é número
      if (ch === '.' && /\d/.test(s[i + 1] || '')) {
        const m = /^\.\d+/.exec(s.slice(i));
        toks.push({ t: 'num', v: Number(m[0]) });
        i += m[0].length;
        continue;
      }
      toks.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = s.indexOf(ch, i + 1);
      if (end === -1) throw new XPathError('Aspas sem fechamento na expressão.');
      toks.push({ t: 'str', v: s.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (num) {
      toks.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const name = /^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?/.exec(s.slice(i));
    if (name) {
      // "a:b" com ":" só vale para eixos (tratados por "::")
      let v = name[0];
      if (v.includes(':') && s.slice(i + v.indexOf(':'), i + v.indexOf(':') + 2) === '::') v = v.slice(0, v.indexOf(':'));
      toks.push({ t: 'name', v });
      i += v.length;
      continue;
    }
    throw new XPathError(`Caractere inesperado na expressão: "${ch}".`);
  }
  return toks;
}

const AXES = new Set(['child', 'descendant', 'descendant-or-self', 'self', 'parent', 'ancestor', 'ancestor-or-self', 'following-sibling', 'preceding-sibling', 'following', 'preceding', 'attribute']);
const NODE_TESTS = new Set(['text', 'node', 'comment']);

/** Expressão XPath → árvore de avaliação. */
function compile(expr) {
  const toks = tokenize(expr);
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  const isOp = (v, o = 0) => peek(o) && peek(o).t === 'op' && peek(o).v === v;
  const isName = (v, o = 0) => peek(o) && peek(o).t === 'name' && peek(o).v === v;
  const eat = (v) => {
    if (!isOp(v)) throw new XPathError(`Esperado "${v}" na expressão.`);
    p++;
  };

  function parseOr() {
    let left = parseAnd();
    while (isName('or')) {
      p++;
      left = { k: 'or', a: left, b: parseAnd() };
    }
    return left;
  }
  function parseAnd() {
    let left = parseEq();
    while (isName('and')) {
      p++;
      left = { k: 'and', a: left, b: parseEq() };
    }
    return left;
  }
  function parseEq() {
    let left = parseRel();
    while (isOp('=') || isOp('!=')) {
      const op = toks[p++].v;
      left = { k: 'cmp', op, a: left, b: parseRel() };
    }
    return left;
  }
  function parseRel() {
    let left = parseAdd();
    while (isOp('<') || isOp('>') || isOp('<=') || isOp('>=')) {
      const op = toks[p++].v;
      left = { k: 'cmp', op, a: left, b: parseAdd() };
    }
    return left;
  }
  function parseAdd() {
    let left = parseMul();
    while (isOp('+') || isOp('-')) {
      const op = toks[p++].v;
      left = { k: 'arith', op, a: left, b: parseMul() };
    }
    return left;
  }
  function parseMul() {
    let left = parseUnary();
    // "*" depois de um valor é multiplicação; div e mod por nome
    while ((isOp('*') && left) || isName('div') || isName('mod')) {
      const op = toks[p++].v;
      left = { k: 'arith', op, a: left, b: parseUnary() };
    }
    return left;
  }
  function parseUnary() {
    if (isOp('-')) {
      p++;
      return { k: 'neg', a: parseUnary() };
    }
    return parseUnion();
  }
  function parseUnion() {
    let left = parsePathExpr();
    while (isOp('|')) {
      p++;
      left = { k: 'union', a: left, b: parsePathExpr() };
    }
    return left;
  }
  function parsePathExpr() {
    const t = peek();
    if (!t) throw new XPathError('Expressão incompleta.');
    // Expressão primária (literal, número, função, parênteses) seguida opcionalmente de predicados e caminho
    const isFn = t.t === 'name' && isOp('(', 1) && !NODE_TESTS.has(t.v) && !AXES.has(t.v);
    if (t.t === 'str' || t.t === 'num' || isOp('(') || isFn) {
      let prim;
      if (t.t === 'str') {
        p++;
        prim = { k: 'lit', v: t.v };
      } else if (t.t === 'num') {
        p++;
        prim = { k: 'lit', v: t.v };
      } else if (isOp('(')) {
        p++;
        prim = parseOr();
        eat(')');
      } else {
        p++;
        eat('(');
        const args = [];
        if (!isOp(')')) {
          args.push(parseOr());
          while (isOp(',')) {
            p++;
            args.push(parseOr());
          }
        }
        eat(')');
        prim = { k: 'fn', name: t.v, args };
      }
      const preds = parsePreds();
      if (preds.length) prim = { k: 'filter', a: prim, preds };
      if (isOp('/') || isOp('//')) {
        const steps = parseRelSteps(true);
        return { k: 'path', from: prim, abs: false, steps };
      }
      return prim;
    }
    if (isOp('/') || isOp('//')) {
      if (isOp('/') && (!peek(1) || (peek(1).t === 'op' && !['.', '..', '@', '*'].includes(peek(1).v)))) {
        p++;
        return { k: 'path', abs: true, steps: [] };
      }
      return { k: 'path', abs: true, steps: parseRelSteps(true) };
    }
    return { k: 'path', abs: false, steps: parseRelSteps(false) };
  }
  function parsePreds() {
    const preds = [];
    while (isOp('[')) {
      p++;
      preds.push(parseOr());
      eat(']');
    }
    return preds;
  }
  function parseRelSteps(leadingSlash) {
    const steps = [];
    let first = true;
    for (;;) {
      if (isOp('//')) {
        p++;
        steps.push({ axis: 'descendant-or-self', test: { type: 'node' }, preds: [] });
      } else if (isOp('/')) {
        p++;
      } else if (!first || leadingSlash) {
        break;
      }
      first = false;
      steps.push(parseStep());
      if (!isOp('/') && !isOp('//')) break;
    }
    return steps;
  }
  function parseStep() {
    if (isOp('.')) {
      p++;
      return { axis: 'self', test: { type: 'node' }, preds: [] };
    }
    if (isOp('..')) {
      p++;
      return { axis: 'parent', test: { type: 'node' }, preds: [] };
    }
    let axis = 'child';
    if (isOp('@')) {
      p++;
      axis = 'attribute';
    } else if (peek() && peek().t === 'name' && isOp('::', 1)) {
      axis = peek().v;
      if (!AXES.has(axis)) throw new XPathError(`Eixo não suportado: ${axis}.`);
      p += 2;
    }
    let test;
    if (isOp('*')) {
      p++;
      test = { type: 'any' };
    } else if (peek() && peek().t === 'name') {
      const name = toks[p++].v;
      if (NODE_TESTS.has(name) && isOp('(')) {
        eat('(');
        eat(')');
        test = { type: name };
      } else test = { type: 'name', name: name.toLowerCase() };
    } else throw new XPathError('Passo do caminho inválido.');
    return { axis, test, preds: parsePreds() };
  }

  const tree = parseOr();
  if (p < toks.length) throw new XPathError(`Trecho não reconhecido: "${toks.slice(p).map((x) => x.v).join(' ')}".`);
  return tree;
}

const rootOf = (n) => {
  let x = n;
  while (x.parent) x = x.parent;
  return x;
};
function attrNodes(n) {
  if (n.type !== 'element') return [];
  if (!n._attrNodes) n._attrNodes = Object.entries(n.attrs || {}).map(([name, value]) => ({ type: 'attr', name, value, parent: n, children: [] }));
  return n._attrNodes;
}
function descendants(n, out) {
  for (const c of n.children || []) {
    out.push(c);
    if (c.children && c.children.length) descendants(c, out);
  }
  return out;
}
function axisNodes(n, axis) {
  switch (axis) {
    case 'child':
      return n.children || [];
    case 'self':
      return [n];
    case 'parent':
      return n.parent ? [n.parent] : [];
    case 'attribute':
      return attrNodes(n);
    case 'descendant':
      return descendants(n, []);
    case 'descendant-or-self':
      return [n, ...descendants(n, [])];
    case 'ancestor': {
      const out = [];
      for (let x = n.parent; x; x = x.parent) out.push(x);
      return out;
    }
    case 'ancestor-or-self': {
      const out = [n];
      for (let x = n.parent; x; x = x.parent) out.push(x);
      return out;
    }
    case 'following-sibling': {
      if (!n.parent || n.type === 'attr') return [];
      const sib = n.parent.children;
      return sib.slice(sib.indexOf(n) + 1);
    }
    case 'preceding-sibling': {
      if (!n.parent || n.type === 'attr') return [];
      const sib = n.parent.children;
      return sib.slice(0, sib.indexOf(n)).reverse();
    }
    case 'following': {
      const all = docOrder(rootOf(n));
      const i = all.indexOf(n);
      const inside = new Set(descendants(n, []));
      return all.slice(i + 1).filter((x) => !inside.has(x));
    }
    case 'preceding': {
      const all = docOrder(rootOf(n));
      const anc = new Set();
      for (let x = n.parent; x; x = x.parent) anc.add(x);
      return all.slice(0, all.indexOf(n)).filter((x) => !anc.has(x)).reverse();
    }
    default:
      return [];
  }
}
function docOrder(root) {
  if (!root._order) {
    root._order = [root, ...descendants(root, [])];
    root._order.forEach((x, i) => (x._i = i));
  }
  return root._order;
}
function matches(n, test, axis) {
  switch (test.type) {
    case 'node':
      return true;
    case 'text':
      return n.type === 'text';
    case 'comment':
      return false;
    case 'any':
      return axis === 'attribute' ? n.type === 'attr' : n.type === 'element';
    case 'name':
      return axis === 'attribute' ? n.type === 'attr' && n.name === test.name : n.type === 'element' && n.tag === test.name;
    default:
      return false;
  }
}

const isSet = (v) => Array.isArray(v);
const toStr = (v) => {
  if (isSet(v)) return v.length ? textOf(v[0]) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v ?? '');
};
const toNum = (v) => {
  const s = isSet(v) ? toStr(v) : v;
  if (typeof s === 'number') return s;
  if (typeof s === 'boolean') return s ? 1 : 0;
  const t = String(s).trim();
  return t === '' ? NaN : Number(t);
};
const toBool = (v) => (isSet(v) ? v.length > 0 : typeof v === 'number' ? v !== 0 && !Number.isNaN(v) : typeof v === 'string' ? v.length > 0 : !!v);

function uniqueSorted(nodes) {
  const set = new Set(nodes);
  const arr = [...set];
  if (arr.length > 1 && arr[0]) {
    const root = rootOf(arr[0]);
    docOrder(root);
    arr.sort((a, b) => (a._i ?? (a.parent?._i ?? 0) + 0.5) - (b._i ?? (b.parent?._i ?? 0) + 0.5));
  }
  return arr;
}

function compare(op, a, b) {
  const cmp = (x, y) => {
    switch (op) {
      case '=':
        return x === y;
      case '!=':
        return x !== y;
      case '<':
        return x < y;
      case '>':
        return x > y;
      case '<=':
        return x <= y;
      case '>=':
        return x >= y;
      default:
        return false;
    }
  };
  const rel = op !== '=' && op !== '!=';
  if (isSet(a) || isSet(b)) {
    const as = isSet(a) ? a.map(textOf) : [a];
    const bs = isSet(b) ? b.map(textOf) : [b];
    for (const x of as) {
      for (const y of bs) {
        if (typeof x === 'number' || typeof y === 'number' || rel) {
          if (cmp(Number(x), Number(y))) return true;
        } else if (typeof x === 'boolean' || typeof y === 'boolean') {
          if (cmp(toBool(x), toBool(y))) return true;
        } else if (cmp(String(x), String(y))) return true;
      }
    }
    return false;
  }
  if (rel) return cmp(toNum(a), toNum(b));
  if (typeof a === 'boolean' || typeof b === 'boolean') return cmp(toBool(a), toBool(b));
  if (typeof a === 'number' || typeof b === 'number') return cmp(toNum(a), toNum(b));
  return cmp(toStr(a), toStr(b));
}

function evalNode(e, ctx) {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'or':
      return toBool(evalNode(e.a, ctx)) || toBool(evalNode(e.b, ctx));
    case 'and':
      return toBool(evalNode(e.a, ctx)) && toBool(evalNode(e.b, ctx));
    case 'cmp':
      return compare(e.op, evalNode(e.a, ctx), evalNode(e.b, ctx));
    case 'arith': {
      const a = toNum(evalNode(e.a, ctx));
      const b = toNum(evalNode(e.b, ctx));
      return e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : e.op === 'div' ? a / b : a % b;
    }
    case 'neg':
      return -toNum(evalNode(e.a, ctx));
    case 'union': {
      const a = evalNode(e.a, ctx);
      const b = evalNode(e.b, ctx);
      if (!isSet(a) || !isSet(b)) throw new XPathError('A união (|) só vale entre caminhos.');
      return uniqueSorted([...a, ...b]);
    }
    case 'filter': {
      let v = evalNode(e.a, ctx);
      if (!isSet(v)) throw new XPathError('Predicado aplicado a um valor que não é caminho.');
      for (const pr of e.preds) v = applyPred(v, pr);
      return v;
    }
    case 'fn':
      return callFn(e, ctx);
    case 'path': {
      let nodes;
      if (e.from) {
        const v = evalNode(e.from, ctx);
        if (!isSet(v)) throw new XPathError('Caminho aplicado a um valor que não é nó.');
        nodes = v;
      } else nodes = e.abs && !ctx.inside ? [rootOf(ctx.node)] : [ctx.node];
      for (const step of e.steps) {
        const out = [];
        for (const n of nodes) {
          let sel = axisNodes(n, step.axis).filter((x) => matches(x, step.test, step.axis));
          for (const pr of step.preds) sel = applyPred(sel, pr);
          for (const x of sel) out.push(x);
        }
        nodes = e.steps.length > 1 || step.axis !== 'self' ? uniqueSorted(out) : out;
      }
      return nodes;
    }
    default:
      throw new XPathError('Expressão não suportada.');
  }
}

function applyPred(nodes, pred) {
  const size = nodes.length;
  return nodes.filter((n, i) => {
    const v = evalNode(pred, { node: n, pos: i + 1, size });
    return typeof v === 'number' ? v === i + 1 : toBool(v);
  });
}

function callFn(e, ctx) {
  const arg = (i) => evalNode(e.args[i], ctx);
  const sArg = (i) => (e.args[i] === undefined ? textOf(ctx.node) : toStr(arg(i)));
  switch (e.name) {
    case 'last':
      return ctx.size;
    case 'position':
      return ctx.pos;
    case 'count':
      return (arg(0) || []).length;
    case 'string':
      return sArg(0);
    case 'number':
      return toNum(e.args.length ? arg(0) : textOf(ctx.node));
    case 'boolean':
      return toBool(arg(0));
    case 'not':
      return !toBool(arg(0));
    case 'true':
      return true;
    case 'false':
      return false;
    case 'concat':
      return e.args.map((_, i) => toStr(arg(i))).join('');
    case 'contains':
      return sArg(0).includes(toStr(arg(1)));
    case 'starts-with':
      return sArg(0).startsWith(toStr(arg(1)));
    case 'ends-with':
      return sArg(0).endsWith(toStr(arg(1)));
    case 'normalize-space':
      return squash(sArg(0));
    case 'string-length':
      return sArg(0).length;
    case 'substring-before': {
      const s = sArg(0);
      const t = toStr(arg(1));
      const i = s.indexOf(t);
      return i === -1 ? '' : s.slice(0, i);
    }
    case 'substring-after': {
      const s = sArg(0);
      const t = toStr(arg(1));
      const i = s.indexOf(t);
      return i === -1 ? '' : s.slice(i + t.length);
    }
    case 'substring': {
      const s = sArg(0);
      const start = Math.round(toNum(arg(1)));
      const len = e.args.length > 2 ? Math.round(toNum(arg(2))) : Infinity;
      const from = Math.max(start, 1);
      const to = len === Infinity ? s.length + 1 : start + len;
      return s.slice(from - 1, Math.max(from - 1, to - 1));
    }
    case 'translate': {
      const s = sArg(0);
      const a = toStr(arg(1));
      const b = toStr(arg(2));
      let out = '';
      for (const ch of s) {
        const i = a.indexOf(ch);
        if (i === -1) out += ch;
        else if (i < b.length) out += b[i];
      }
      return out;
    }
    case 'lower-case':
      return sArg(0).toLowerCase();
    case 'upper-case':
      return sArg(0).toUpperCase();
    case 'name':
    case 'local-name': {
      const v = e.args.length ? arg(0) : [ctx.node];
      const n = isSet(v) ? v[0] : null;
      return n ? (n.type === 'attr' ? n.name : n.tag || '') : '';
    }
    case 'sum':
      return (arg(0) || []).reduce((t, n) => t + toNum(textOf(n)), 0);
    case 'floor':
      return Math.floor(toNum(arg(0)));
    case 'ceiling':
      return Math.ceil(toNum(arg(0)));
    case 'round':
      return Math.round(toNum(arg(0)));
    default:
      throw new XPathError(`Função não suportada: ${e.name}().`);
  }
}

const cache = new Map();
/** Avalia a expressão no nó (documento ou elemento). Devolve lista de nós, texto, número ou verdadeiro/falso. */
function xpath(expr, node, opts = {}) {
  const key = String(expr || '').trim();
  if (!key) throw new XPathError('Expressão XPath vazia.');
  let tree = cache.get(key);
  if (!tree) {
    tree = compile(key);
    if (cache.size > 500) cache.clear();
    cache.set(key, tree);
  }
  return evalNode(tree, { node, pos: 1, size: 1, inside: !!opts.inside });
}
/**
 * Avalia dentro do nó: os caminhos que começam em "/" ou "//" partem do próprio nó, e não do documento
 * ("//td[2]" vira ".//td[2]"; "normalize-space(//td[2])" lê o td da carta). Predicados seguem o XPath normal.
 */
function xpathInside(expr, node) {
  return xpath(expr, node, { inside: true });
}
const elementOf = (n) => (n && n.type === 'element' ? n : n && n.parent && n.parent.type === 'element' ? n.parent : null);
/** Lista de nós (erro se a expressão devolver outro tipo). */
function xpathNodes(expr, node) {
  const v = xpath(expr, node);
  if (!isSet(v)) throw new XPathError('A expressão precisa devolver elementos (ex.: //div[@class="carta"]).');
  return v;
}
/** Texto do resultado (primeiro nó, sem espaços sobrando). */
function xpathText(expr, node) {
  return squash(toStr(xpath(expr, node)));
}
/** Confere a sintaxe (mensagem amigável) sem avaliar. */
function checkXPath(expr) {
  try {
    compile(String(expr || '').trim());
    return null;
  } catch (e) {
    return e.message;
  }
}

/* ------------------------- Caminho em JSON ------------------------- */

/** "data.items", "$.data.cartas[*]", "lista[0].valor", "resultado['valor do crédito']" → valor (ou lista com [*]). */
function jsonPath(obj, path) {
  const p = String(path ?? '').trim().replace(/^\$\.?/, '');
  if (!p) return obj;
  const parts = [];
  const re = /\[\s*(\*|\d+|'[^']*'|"[^"]*")\s*\]|\.?([^.[\]]+)/g;
  let m;
  while ((m = re.exec(p))) {
    if (m[1] !== undefined) {
      const v = m[1];
      parts.push(v === '*' ? { all: true } : /^\d+$/.test(v) ? { index: Number(v) } : { key: v.slice(1, -1) });
    } else parts.push({ key: m[2] });
  }
  let cur = [obj];
  let multi = false;
  for (const part of parts) {
    const next = [];
    for (const c of cur) {
      if (c == null) continue;
      if (part.all) {
        multi = true;
        if (Array.isArray(c)) next.push(...c);
        else if (typeof c === 'object') next.push(...Object.values(c));
      } else if (part.index !== undefined) {
        if (Array.isArray(c)) next.push(c[part.index]);
      } else if (Array.isArray(c) && !/^\d+$/.test(part.key)) {
        // Chave aplicada a uma lista: pega a chave de cada item
        multi = true;
        for (const x of c) if (x && typeof x === 'object') next.push(x[part.key]);
      } else if (typeof c === 'object') next.push(c[part.key]);
    }
    cur = next;
  }
  return multi ? cur.filter((x) => x !== undefined) : cur[0];
}

module.exports = { parseHtml, decodeEntities, textOf, squash, outerHtml, xpath, xpathInside, xpathNodes, xpathText, checkXPath, jsonPath, elementOf, toStr, XPathError };
