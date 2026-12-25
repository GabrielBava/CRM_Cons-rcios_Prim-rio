'use strict';
/**
 * Leitura das páginas dos parceiros (Contemplada › Parceiros), sem navegador e sem bibliotecas externas:
 *
 * - Onde estão as cartas e os campos, com ajustes automáticos para os caminhos copiados do navegador. Assim a coleta
 *   pega todas as linhas da tabela, e não só a primeira:
 *   · a carta apontando para um item só (…/tr[1]) passa a valer para todos os itens da lista;
 *   · a carta apontando para o bloco que reúne as cartas (a tabela, a lista) passa a valer para o item que se repete;
 *   · o campo com caminho a partir da página ("//td[2]" ou o XPath completo copiado) passa a ser lido dentro de cada carta;
 *   · o campo fora das cartas (ex.: o título da página com a administradora) vale para todas as cartas da página.
 * - HTML anexado à configuração (limpo de scripts e estilos), para testar e ajustar os caminhos sem depender do site.
 * - Navegação da listagem: sem nenhuma ação, rolar para baixo, botão de próxima página, botão de carregar mais e troca
 *   da página no endereço (URL base + número da página). Como o coletor roda no servidor, o "clique" e a "rolagem"
 *   seguem o que o botão (ou a página) aponta: o link, o endereço nos atributos data-*, o envio do formulário (inclusive
 *   o __doPostBack das páginas ASP.NET) ou o rel="next".
 * - Listagem de cards (blocos): ver contemplated-cards.js.
 */
const hx = require('./htmlxpath');

const NAV_MODES = {
  nenhuma: 'Sem nenhuma ação (padrão)',
  rolar: 'Rolar para baixo',
  proxima: 'Clique no botão de próxima página (XPath)',
  carregar_mais: 'Clique no botão de carregar mais (XPath)',
  endereco: 'Trocar a página no endereço (URL base)',
};
const HTML_MAX = 3e6;

/* ------------------------- HTML anexado ------------------------- */

/**
 * Limpa o HTML anexado (salvo do navegador): sem scripts, estilos, comentários, ícones SVG e imagens embutidas, que
 * só ocupam espaço. A estrutura e os textos (o que os caminhos leem) ficam iguais.
 */
function cleanHtml(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '<svg></svg>')
    .replace(/\s(src|srcset|href)\s*=\s*(["'])data:[^"']*\2/gi, ' $1="data:,"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/* ------------------------- Cartas e campos ------------------------- */

const ROWISH = new Set(['tr', 'li', 'dt', 'dd', 'article']);
const classes = (el) => String(el?.attrs?.class || '').trim().split(/\s+/).filter(Boolean);
const isAbs = (p) => /^\s*\//.test(String(p || ''));
const isInside = (el, box) => {
  for (let x = el; x; x = x.parent) if (x === box) return true;
  return false;
};
const hasTd = (el) => el.children.some((c) => c.type === 'element' && c.tag === 'td');
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function commonAncestor(a, b) {
  const seen = new Set();
  for (let x = a; x; x = x.parent) seen.add(x);
  for (let y = b; y; y = y.parent) if (seen.has(y)) return y;
  return null;
}
function walkElements(box, fn) {
  for (const c of box.children || []) {
    if (c.type !== 'element') continue;
    fn(c);
    walkElements(c, fn);
  }
}
/** Elementos únicos, sem os que estão dentro de outro da lista (ex.: a lista dentro do card). */
function units(list) {
  const out = [];
  for (const el of [...new Set(list.map(hx.elementOf).filter(Boolean))]) if (!out.some((u) => isInside(el, u))) out.push(el);
  return out;
}
function safeNodes(expr, node, opts) {
  try {
    const v = hx.xpath(expr, node, opts);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
/** Mesmo tipo de item: a mesma tag e (fora linhas e itens de lista) uma classe em comum. */
function sameKind(a, b) {
  if (a.tag !== b.tag) return false;
  if (ROWISH.has(a.tag)) return true;
  const ca = classes(a);
  const cb = classes(b);
  if (!ca.length || !cb.length) return !ca.length && !cb.length;
  return ca.some((c) => cb.includes(c));
}

/** Passo do caminho relativo: a tag, com a classe que a distingue das irmãs (ou a posição). */
function stepFor(x) {
  const sibs = x.parent.children.filter((c) => c.type === 'element' && c.tag === x.tag);
  if (sibs.length === 1) return x.tag;
  if (!['td', 'th', 'tr', 'li', 'option'].includes(x.tag)) {
    for (const c of classes(x)) {
      if (!/^[\w-]+$/.test(c)) continue;
      if (sibs.filter((s) => String(s.attrs.class || '').includes(c)).length === 1) return `${x.tag}[contains(@class,"${c}")]`;
    }
  }
  return `${x.tag}[${sibs.indexOf(x) + 1}]`;
}
/** Caminho relativo de um elemento até outro dentro dele (ex.: "td[3]" ou "div[contains(@class,"preco")]/span"). */
function relPath(from, to) {
  const steps = [];
  for (let x = to; x && x !== from; x = x.parent) steps.unshift(stepFor(x));
  return steps.length ? steps.join('/') : '.';
}
/** Etapas do caminho no nível de cima (fora de colchetes, parênteses e aspas): [{ sep: '/' | '//' | '', step }]. */
function splitSteps(path) {
  const s = String(path || '').trim();
  const out = [];
  let depth = 0;
  let q = null;
  let cur = '';
  let sep = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === q) q = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    if (ch === '/' && depth === 0) {
      if (cur || out.length) out.push({ sep, step: cur });
      const dbl = s[i + 1] === '/';
      sep = dbl ? '//' : '/';
      if (dbl) i++;
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push({ sep, step: cur });
  return out;
}
const joinSteps = (steps) => steps.map((x) => `${x.sep}${x.step}`).join('');
/** A expressão tem caminho a partir da página ("//td", "/html/…") fora do começo (ex.: normalize-space(//td[2])). */
const hasPagePath = (p) => /(^|[(,[|=<>!+*\s])\/\/?[A-Za-z*@_]/.test(String(p || '').replace(/"[^"]*"|'[^']*'/g, '""'));

/** Última etapa do caminho, em qualquer lugar da página ("//*[@id="t"]/tbody/tr[td]" → "//tr[td]"). */
function tailPath(path) {
  const s = String(path || '').trim();
  let depth = 0;
  let q = null;
  let cut = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    else if (ch === '/' && depth === 0) cut = i;
  }
  const rest = s.slice(cut + 1).trim();
  return rest ? `//${rest}` : s;
}

/** Caminho (texto) dos itens que se repetem dentro do bloco, conferido na página: devolve o caminho e os itens. */
function unitPath(itemPath, doc, box, r) {
  const base = itemPath.includes('|') ? `(${itemPath.trim()})` : itemPath.trim();
  const ok = (p) => {
    const found = units(safeNodes(p, doc) || []);
    return found.length >= 2 && found.includes(r) ? { path: p, nodes: found } : null;
  };
  if (r.tag === 'tr') return ok(`${base}//tr[td]`);
  for (const c of classes(r).filter((x) => /^[\w-]+$/.test(x))) {
    // A classe "solta" (contains) é mais fácil de ler; vale se pegar os mesmos itens que a classe exata
    const loose = ok(`${base}//${r.tag}[contains(@class,"${c}")]`);
    const exact = ok(`${base}//${r.tag}[contains(concat(" ",normalize-space(@class)," ")," ${c} ")]`);
    if (loose && exact && loose.nodes.length === exact.nodes.length) return loose;
    if (exact) return exact;
  }
  if (ROWISH.has(r.tag)) {
    const any = ok(`${base}//${r.tag}`);
    if (any) return any;
  }
  return ok(`${base}/${relPath(box, r).replace(/\[\d+\]$/, '')}`);
}

/**
 * O item que se repete dentro do bloco: o ancestral comum dos campos (subindo até achar um que tenha irmãos do mesmo
 * tipo). Confere que o caminho do primeiro campo funciona em pelo menos duas cartas.
 */
function repeatingUnit(itemPath, doc, box, targets) {
  if (!targets.length) return null;
  let a = targets[0];
  for (const t of targets.slice(1)) a = commonAncestor(a, t) || a;
  if (targets.includes(a)) a = a.parent;
  for (let r = a; r && r !== box && r.type === 'element'; r = r.parent) {
    if (!r.parent || r.parent.children.filter((c) => c.type === 'element' && sameKind(c, r)).length < 2) continue;
    const u = unitPath(itemPath, doc, box, r);
    if (!u) continue;
    const list = r.tag === 'tr' ? u.nodes.filter(hasTd) : u.nodes;
    const rel = relPath(r, targets[0]);
    const hits = list.filter((x) => (safeNodes(rel, x) || []).length).length;
    if (list.length >= 2 && hits >= 2) return { path: u.path, nodes: list };
  }
  return null;
}

/**
 * Onde estão as cartas e como ler cada campo na página.
 * Devolve { nodes, plan: { item_path, fields: { campo: { path, how } } }, notes, adjusted }, em que "how" é:
 * rel (relativo à carta, como informado) · dentro (caminho com "/" ou "//" lido dentro de cada carta) ·
 * ajustado (refeito a partir da carta) · pagina (fora das cartas: o mesmo valor para todas as cartas da página).
 */
function resolvePage(doc, itemPath, fields, labels = {}) {
  const notes = [];
  const label = (k) => labels[k] || k;
  let nodes = units(hx.xpathNodes(itemPath, doc));
  const orig = nodes.slice();
  let item = String(itemPath).trim();
  let changed = false;
  const adopt = (path, list, note) => {
    item = path;
    nodes = list;
    changed = true;
    notes.push(note);
  };

  // 1) Caminho de uma carta só (ex.: …/tbody/tr[1] copiado do navegador): vale para todas as irmãs. Numa grade de cards
  //    (fileira › card), sobe também pelas fileiras que se repetem.
  if (nodes.length === 1) {
    const one = nodes[0];
    const steps = splitSteps(item);
    let best = null;
    let anc = one;
    for (let lvl = 0, i = steps.length - 1; lvl < 3 && i >= 0 && anc && anc.type === 'element'; lvl++, i--) {
      const m = /^(.*\S)\s*\[\s*\d+\s*\]$/.exec(steps[i].step);
      if (!m) break;
      // Nos níveis de cima, só generaliza a fileira que se repete (irmãs do mesmo tipo)
      if (lvl > 0 && (!anc.parent || anc.parent.children.filter((c) => c.type === 'element' && sameKind(c, anc)).length < 2)) break;
      steps[i] = { ...steps[i], step: m[1] };
      const path = joinSteps(steps);
      if (hx.checkXPath(path)) break;
      const alt = units(safeNodes(path, doc) || []);
      if (alt.length < 2 || !alt.includes(one) || !alt.every((x) => sameKind(x, one))) break;
      best = { path, alt };
      if (steps[i].sep !== '/') break;
      anc = anc.parent;
    }
    if (best) {
      const rows = one.tag === 'tr';
      const list = rows ? best.alt.filter(hasTd) : best.alt;
      if (list.length >= 2) adopt(rows ? `${best.path}[td]` : best.path, list, `O XPath da carta apontava para um item só (${splitSteps(item).pop().step}); a coleta usa os ${list.length} itens da lista.`);
    }
  }
  // 2) Tabela (o XPath da tabela é o jeito indicado na página em tabela): cada linha com dados é uma carta; as linhas de
  //    títulos, de grupo ou de aviso ficam de fora
  let table = false;
  if (nodes.length === 1 && ['table', 'tbody', 'thead'].includes(nodes[0].tag)) {
    const box = nodes[0];
    const t = require('./contemplated-tables').tableRows(doc, box);
    if (t.rows.length) {
      item = `${item.includes('|') ? `(${item})` : item}${box.tag === 'table' ? '//' : '/'}tr[td]`;
      nodes = t.rows;
      changed = true;
      table = true;
      notes.push(`Tabela: ${t.rows.length} linha(s) com dados, cada uma é uma carta${t.skipped ? ` (${t.skipped} linha(s) de títulos, grupo ou aviso ficam de fora)` : ''}.`);
    } else if (box.tag === 'table') {
      // Tabela sem nenhuma linha com dados (só os nomes das colunas): nenhuma carta nesta página, e não a tabela inteira
      item = `${item.includes('|') ? `(${item})` : item}//tr[td]`;
      nodes = [];
      changed = true;
      table = true;
      notes.push('Tabela sem linhas com dados nesta página (só os nomes das colunas): a página monta as linhas por JavaScript.');
    }
  }
  // 3) Caminho do bloco que reúne as cartas: a carta é o item que se repete dentro dele (guiado pelos campos)
  if (nodes.length === 1 && !table) {
    const box = nodes[0];
    const targets = [];
    for (const f of Object.values(fields)) {
      if (!f || !f.path) continue;
      const r = safeNodes(f.path, isAbs(f.path) ? doc : box);
      const el = r && r.length ? hx.elementOf(r[0]) : null;
      if (el && el !== box && isInside(el, box) && !targets.includes(el)) targets.push(el);
    }
    const u = repeatingUnit(item, doc, box, targets);
    if (u) adopt(u.path, u.nodes, `O XPath da carta apontava para o bloco que reúne as cartas (<${box.tag}>); a coleta usa cada um dos ${u.nodes.length} itens.`);
    else if (['ul', 'ol'].includes(box.tag)) {
      const p = `${item}/li`;
      const list = units(safeNodes(p, doc) || []);
      if (list.length >= 2) adopt(p, list, `O XPath da carta apontava para a lista inteira; a coleta usa cada um dos ${list.length} itens da lista.`);
    }
  }
  // Linhas de títulos (cabeçalho, só <th> ou a primeira linha com os nomes das colunas), de grupo ou de aviso não são cartas
  if (!table && nodes.length > 1 && nodes.every((n) => n.tag === 'tr') && nodes.some(hasTd)) {
    const t = require('./contemplated-tables').dataRows(doc, nodes);
    if (t.dropped) {
      nodes = t.rows;
      notes.push(`${t.dropped} linha(s) de títulos, grupo ou aviso ignorada(s).`);
    }
  }

  // Campos: o caminho de cada um lido dentro da carta
  const plan = { item_path: item, fields: planFields(doc, nodes, orig, fields, labels, changed, notes) };
  // Na tabela informada pelo XPath da tabela, o caminho fica como está (é o jeito indicado)
  if (table) plan.user_item = String(itemPath).trim();
  const adjusted = (changed && !table) || Object.values(plan.fields).some((f) => f.how === 'dentro' || f.how === 'ajustado');
  return { nodes, plan, notes, adjusted };
}

/**
 * Como ler cada campo dentro das cartas (nodes). orig: as cartas que o caminho informado achava (base dos caminhos
 * relativos); changed: as cartas mudaram em relação ao caminho informado (os caminhos relativos são conferidos).
 */
function planFields(doc, nodes, orig, fields, labels = {}, changed = false, notes = []) {
  const label = (k) => labels[k] || k;
  const plan = { fields: {} };
  for (const [k, f] of Object.entries(fields)) {
    if (!f || !f.path) continue;
    const p = String(f.path).trim();
    const abs = isAbs(p);
    const pagey = abs || hasPagePath(p);
    if (!pagey && !changed) {
      plan.fields[k] = { path: p, how: 'rel' };
      continue;
    }
    let res = null;
    try {
      res = abs ? hx.xpath(p, doc) : orig[0] ? hx.xpath(p, orig[0]) : null;
    } catch {
      res = null;
    }
    if (Array.isArray(res) && res.length) {
      const el = hx.elementOf(res[0]);
      const unit = el && nodes.find((u) => isInside(el, u));
      if (unit) {
        // O próprio caminho, lido dentro da carta, chega ao mesmo lugar ("//td[2]" → ".//td[2]")
        const same = safeNodes(p, unit, abs ? { inside: true } : {});
        if (same && same[0] === res[0]) {
          plan.fields[k] = { path: p, how: abs ? 'dentro' : 'rel' };
          if (abs) notes.push(`Campo "${label(k)}": o caminho começa em "${p.startsWith('//') ? '//' : '/'}" e lia sempre a primeira carta; agora é lido dentro de cada carta (.${p.startsWith('//') ? p : `/${p.replace(/^\/+/, '')}`}).`);
          continue;
        }
        const tail = res[0].type === 'attr' ? `@${res[0].name}` : res[0].type === 'text' ? 'text()' : '';
        const rp = relPath(unit, el);
        const path = rp === '.' ? tail || '.' : tail ? `${rp}/${tail}` : rp;
        plan.fields[k] = { path, how: 'ajustado' };
        notes.push(`Campo "${label(k)}": caminho ajustado para dentro de cada carta: ${path}`);
        continue;
      }
      if (abs) {
        // O primeiro achado na página está fora das cartas (ex.: a linha de títulos), mas cada carta tem o seu: lê dentro dela
        const inside = nodes.length > 1 ? safeNodes(p, nodes[0], { inside: true }) : null;
        if (inside && inside.length) {
          plan.fields[k] = { path: p, how: 'dentro' };
          notes.push(`Campo "${label(k)}": o caminho começa em "${p.startsWith('//') ? '//' : '/'}"; é lido dentro de cada carta (.${p.startsWith('//') ? p : `/${p.replace(/^\/+/, '')}`}).`);
          continue;
        }
        plan.fields[k] = { path: p, how: 'pagina' };
        if (nodes.length > 1) notes.push(`Campo "${label(k)}": está fora das cartas; o valor da página vale para todas as cartas dela.`);
        continue;
      }
    } else if (pagey && res != null && !Array.isArray(res) && nodes[0]) {
      // Função com caminho a partir da página (ex.: normalize-space(//td[2])): lida dentro da carta, se achar algo
      let v = '';
      try {
        v = hx.squash(hx.toStr(hx.xpathInside(p, nodes[0])));
      } catch {
        v = '';
      }
      plan.fields[k] = { path: p, how: v ? 'dentro' : 'pagina' };
      if (v) notes.push(`Campo "${label(k)}": a expressão é lida dentro de cada carta.`);
      continue;
    }
    plan.fields[k] = { path: p, how: abs ? 'dentro' : 'rel' };
  }
  return plan.fields;
}

/** Valores de cada carta pelo plano (com a expressão regular e o valor fixo de cada campo). */
/* ------------------------- Termo de procura (antigo "termo fixo") ------------------------- */

// Tipo do valor de cada campo no termo de procura: número em reais, número de parcelas, código curto ou texto
const TERM_KIND = { credito: 'money', entrada: 'money', parcela: 'money', saldo: 'money', prazo: 'int', grupo: 'token', cota: 'token', codigo: 'token' };
const TERM_VALUE = {
  money: '\\d(?:[\\d.,]*\\d)?(?:\\s*(?:mil|mi|milh(?:ão|ao|ões|oes)|k)\\b)?',
  int: '\\d{1,4}',
  token: '[A-Za-z0-9][\\w./-]*',
};
const ACCENTS = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };
/** Texto fixo do termo como expressão: sem diferença de acento, maiúscula e espaço ("R$" acha "R$1" e "R$ 1"). */
function termLiteral(s) {
  let out = '';
  for (const ch of String(s || '')) {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/\s/.test(ch)) {
      if (!out.endsWith('\\s*')) out += '\\s*';
    } else if (ACCENTS[base]) out += `[${ACCENTS[base]}]`;
    else if (ch === ':') out += ':?';
    else out += ch.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  }
  return out;
}
/**
 * Termo fixo do campo: o texto que vem antes (e, se houver, depois) do valor, com {valor} no lugar dele. "R$ {valor}"
 * pega o número logo depois do "R$"; "{valor}x" o número antes do "x"; "Grupo {valor}" o código depois de "Grupo". Sem
 * {valor}, o termo é o texto antes do valor ("R$" = "R$ {valor}"). key: o campo (define o formato do valor).
 */
function compileTerm(term, key) {
  let t = hx.squash(String(term || ''));
  if (!t) return null;
  if (!/\{valor\}/i.test(t)) t = `${t} {valor}`;
  const at = t.search(/\{valor\}/i);
  const before = t.slice(0, at).trim();
  const after = t.slice(at + 7).replace(/\{valor\}/gi, ' ').trim();
  const kind = TERM_KIND[key] || 'text';
  const pre = termLiteral(before);
  const post = termLiteral(after);
  const value = kind !== 'text' ? TERM_VALUE[kind] : post ? '[^|]+?' : '[^|•·;]+';
  const re = new RegExp(`${pre ? `${pre}\\s*` : ''}(${value})${post ? `\\s*${post}` : ''}`, 'i');
  return { re, kind, post: !!post };
}
/** Valor achado pelo termo no texto (para texto sem fim marcado: até o próximo "Nome:" ou "R$"). */
function termValue(c, text) {
  const m = c.re.exec(String(text || ''));
  if (!m) return '';
  let v = hx.squash(m[1]);
  if (c.kind === 'text' && !c.post) {
    const cut = v.search(/\s(?:[A-Za-zÀ-ÿ][\wÀ-ÿ.]*\s*:|R\$)/);
    if (cut > 0) v = v.slice(0, cut);
    v = v.slice(0, 80).replace(/[\s\-–—:|,.]+$/, '');
  }
  return v;
}
/** Prazo antes do termo nas parcelas juntas ("120x R$ 1.500,00" com o termo "R$" → "120"): o número inteiro logo antes. */
function termBefore(c, text) {
  const t = String(text || '');
  const m = c.re.exec(t);
  if (!m || !m.index) return null;
  const left = t.slice(0, m.index);
  const x = /(\d{1,3})\s*(?:x|×|vezes|parcelas?|meses)?\s*(?:de\s*)?[\s|:–—-]*$/i.exec(left);
  return x && !/[\d.,]$/.test(left.slice(0, x.index)) ? x[1] : null;
}
const BLOCKS = new Set(['td', 'th', 'tr', 'div', 'p', 'li', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dd', 'dt', 'dl', 'section', 'article', 'table', 'thead', 'tbody', 'ul', 'ol', 'header', 'footer', 'label', 'button']);
/** Texto da carta com " | " entre as células e os blocos (para o termo não juntar dois valores vizinhos). */
function itemText(el) {
  if (!el || el.type !== 'element') return hx.squash(hx.textOf(el));
  let out = '';
  const walk = (x) => {
    for (const c of x.children || []) {
      if (c.type === 'text') out += c.text;
      else if (c.type === 'element' && c.tag !== 'script' && c.tag !== 'style') {
        const block = BLOCKS.has(c.tag);
        if (block) out += ' | ';
        walk(c);
        if (block) out += ' | ';
      }
    }
  };
  walk(el);
  return out.replace(/\s+/g, ' ').replace(/(?:\s*\|\s*)+/g, ' | ').replace(/^\s*\|\s*|\s*\|\s*$/g, '').trim().slice(0, 8000);
}
/**
 * Aplica o termo fixo: procura primeiro no texto do campo (o do caminho) e, sem achar, no texto da carta toda.
 * Devolve { value, where: 'campo' | 'carta' | null }.
 */
function applyTerm(c, fieldText, wholeText) {
  if (fieldText) {
    const v = termValue(c, fieldText);
    if (v) return { value: v, where: 'campo' };
  }
  const w = typeof wholeText === 'function' ? wholeText() : wholeText;
  const v = w ? termValue(c, w) : '';
  return v ? { value: v, where: 'carta' } : { value: '', where: null };
}
/** Termos fixos compilados dos campos ({ campo: termo }). */
function compileTerms(fields) {
  const out = {};
  for (const [k, f] of Object.entries(fields || {})) {
    if (!f || !f.term) continue;
    try {
      out[k] = compileTerm(f.term, k);
    } catch {
      out[k] = null;
    }
  }
  return out;
}
/**
 * Valor final do campo: o texto do caminho, o termo fixo (no campo ou na carta) e a expressão; sem nada, o valor fixo.
 * found: contagem de onde o termo achou o valor ({ campo: { campo, carta, nada } }).
 */
function fieldValue(k, f, text, term, whole, found) {
  let v = hx.squash(String(text ?? '').slice(0, 2000));
  if (term) {
    const r = applyTerm(term, v, whole);
    if (found) {
      const s = found[k] || (found[k] = { campo: 0, carta: 0, nada: 0 });
      s[r.where || 'nada']++;
    }
    if (r.value) {
      // Parcelas juntas: o termo acha a parcela e o prazo continua sendo o número antes dela ("120x R$ 1.500,00" com "R$")
      const lead = k === 'parcelas' && r.where === 'campo' ? termBefore(term, v) : null;
      v = lead ? `${lead} x ${r.value}` : r.value;
    } else if (!(v && v.length <= 60 && (term.kind === 'text' || term.kind === 'token' || /\d/.test(v)))) v = '';
    // Termo de procura: sem o termo, vale o texto do próprio campo quando ele já é o valor (a célula com o número)
  }
  if (f.regex && v) {
    const mm = new RegExp(f.regex, 'i').exec(v);
    v = mm ? hx.squash(mm[1] ?? mm[0]) : '';
  }
  if (!v && f.value) v = f.value;
  return v;
}

function readItems(doc, nodes, plan, fields, pageValues = {}, found = null) {
  const terms = compileTerms(fields);
  const page = {};
  for (const [k, pf] of Object.entries(plan.fields)) {
    if (pf.how !== 'pagina') continue;
    let v = '';
    try {
      v = hx.xpathText(pf.path, doc);
    } catch {
      v = '';
    }
    page[k] = v || pageValues[k] || '';
  }
  return nodes.slice(0, 2000).map((n) => {
    const raw = {};
    let whole = null;
    const wholeText = () => (whole === null ? (whole = itemText(n)) : whole);
    for (const [k, f] of Object.entries(fields)) {
      if (!f) continue;
      const pf = plan.fields[k];
      let v = '';
      if (f.path) {
        try {
          if (!pf || pf.how === 'rel' || pf.how === 'ajustado') v = hx.xpathText(pf ? pf.path : f.path, n);
          else if (pf.how === 'dentro') v = hx.squash(hx.toStr(hx.xpathInside(pf.path, n)));
          else v = page[k];
        } catch {
          v = '';
        }
      }
      raw[k] = fieldValue(k, f, v, terms[k], wholeText, found);
    }
    return raw;
  });
}

/**
 * Lê a página: resolve as cartas e os campos e devolve os valores brutos. Na continuação (página 2 em diante) que vem
 * só com o trecho novo (ex.: as linhas do "carregar mais"), usa o modelo da primeira página.
 */
function readHtml(doc, itemPath, fields, { prevPlan = null, labels = {} } = {}) {
  let r = resolvePage(doc, itemPath, fields, labels);
  if (!r.nodes.length && prevPlan) {
    let nodes = units(safeNodes(prevPlan.item_path, doc) || []);
    if (!nodes.length) nodes = units(safeNodes(tailPath(prevPlan.item_path), doc) || []);
    if (nodes.length) r = { nodes, plan: prevPlan, notes: ['Página lida pelo modelo da primeira página (veio só o trecho com as cartas).'], adjusted: false };
  }
  const found = {};
  const items = readItems(doc, r.nodes, r.plan, fields, prevPlan?.page_values || {}, found);
  // Valores da página (fora das cartas) guardados para as continuações que vêm só com o trecho das cartas
  const pv = {};
  Object.entries(r.plan.fields).forEach(([k, f]) => {
    if (f.how === 'pagina' && items[0]?.[k]) pv[k] = items[0][k];
  });
  const plan = { ...r.plan, page_values: { ...(prevPlan?.page_values || {}), ...pv } };
  // Todas as cartas iguais: sinal de caminho que não depende da carta
  if (items.length >= 2 && items.every((it) => it.credito && it.credito === items[0].credito && it.entrada === items[0].entrada)) {
    r.notes.push('Todas as cartas vieram com o mesmo crédito e a mesma entrada: confira se os caminhos dos campos são relativos à carta (ex.: .//td[2]).');
  }
  return { ...r, plan, items, term_found: found };
}

/** Caminhos que a coleta usa de fato (para "Usar estes caminhos" na tela). */
function effective(plan, fields) {
  const out = { item_path: plan.user_item || plan.item_path, fields: {} };
  for (const [k, f] of Object.entries(fields)) {
    if (!f) continue;
    const pf = plan.fields[k];
    let path = f.path || '';
    if (pf) path = pf.how === 'dentro' && isAbs(pf.path) ? `.${pf.path.trim().startsWith('//') ? pf.path.trim() : `/${pf.path.trim().replace(/^\/+/, '')}`}` : pf.path;
    out.fields[k] = { ...(path ? { path } : {}), ...(f.col ? { col: f.col } : {}), ...(f.term ? { term: f.term } : {}), ...(f.regex ? { regex: f.regex } : {}), ...(f.value ? { value: f.value } : {}) };
  }
  return out;
}

/** Resposta da continuação em JSON com o HTML dentro (ex.: {"html": "<tr>…</tr>"}): o maior trecho de HTML. */
function htmlFromJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  let best = null;
  const walk = (v, depth) => {
    if (depth > 6 || v == null) return;
    if (typeof v === 'string') {
      if (/<[a-z][^>]*>/i.test(v) && (!best || v.length > best.length)) best = v;
      return;
    }
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => typeof x === 'string' && /<[a-z]/i.test(x))) {
        const j = v.join('\n');
        if (!best || j.length > best.length) best = j;
        return;
      }
      v.slice(0, 500).forEach((x) => walk(x, depth + 1));
      return;
    }
    if (typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(data, 0);
  return best;
}

/* ------------------------- Navegação da listagem ------------------------- */

const DATA_URL = ['data-href', 'data-url', 'data-link', 'data-next', 'data-next-url', 'data-next-page-url', 'data-load-more-url', 'data-load-url', 'data-ajax-url', 'hx-get', 'data-hx-get', 'ng-href'];

function baseOf(doc, pageUrl) {
  const b = safeNodes('//base[@href]', doc);
  try {
    return b && b[0] ? new URL(b[0].attrs.href, pageUrl).toString() : pageUrl;
  } catch {
    return pageUrl;
  }
}
function resolveUrl(u, base) {
  const s = String(u ?? '').trim();
  if (!s || s.startsWith('#') || /^javascript:/i.test(s)) return null;
  try {
    const x = new URL(s, base);
    return /^https?:$/.test(x.protocol) ? x.toString() : null;
  } catch {
    return null;
  }
}
function closest(el, tags) {
  for (let x = el.parent; x && x.type === 'element'; x = x.parent) if (tags.includes(x.tag)) return x;
  return null;
}
function firstInside(el, tag) {
  let found = null;
  walkElements(el, (x) => {
    if (!found && x.tag === tag) found = x;
  });
  return found;
}
function isDisabled(el) {
  for (let x = el, d = 0; x && x.type === 'element' && d < 3; x = x.parent, d++) {
    const a = x.attrs || {};
    if ('disabled' in a || a['aria-disabled'] === 'true' || /(^|\s)(disabled|is-disabled|aspnetdisabled|desabilitado|inativo)(\s|$)/i.test(a.class || '')) return true;
  }
  return false;
}
/** Campos de um formulário como o navegador envia (com o botão que foi clicado). */
function formFields(form, submitter) {
  const out = [];
  walkElements(form, (x) => {
    const a = x.attrs || {};
    if (!a.name || 'disabled' in a) return;
    if (x.tag === 'input') {
      const t = String(a.type || 'text').toLowerCase();
      if (['submit', 'image', 'button', 'reset', 'file'].includes(t)) return;
      if ((t === 'checkbox' || t === 'radio') && !('checked' in a)) return;
      out.push([a.name, a.value ?? (t === 'checkbox' || t === 'radio' ? 'on' : '')]);
    } else if (x.tag === 'select') {
      const opts = [];
      walkElements(x, (o) => o.tag === 'option' && opts.push(o));
      const sel = opts.filter((o) => 'selected' in o.attrs);
      for (const o of sel.length ? sel : opts.slice(0, 1)) out.push([a.name, o.attrs.value ?? hx.squash(hx.textOf(o))]);
    } else if (x.tag === 'textarea') out.push([a.name, hx.textOf(x)]);
  });
  if (submitter && submitter.attrs && submitter.attrs.name) out.push([submitter.attrs.name, submitter.attrs.value || '']);
  return out;
}
function formRequest(form, base, data, how) {
  const method = String(form.attrs.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const url = resolveUrl(form.attrs.action || '', base) || base;
  if (method === 'GET') {
    const x = new URL(url);
    x.search = new URLSearchParams(data).toString();
    return { url: x.toString(), method, how };
  }
  return { url, method, form: data, how };
}
function postback(doc, el, base, target, arg) {
  const form = closest(el, ['form']) || (safeNodes('//form[.//input[@name="__VIEWSTATE"]]', doc) || [])[0] || (safeNodes('//form', doc) || [])[0];
  if (!form) return null;
  const data = formFields(form, null).filter(([k]) => k !== '__EVENTTARGET' && k !== '__EVENTARGUMENT');
  data.push(['__EVENTTARGET', target], ['__EVENTARGUMENT', arg]);
  return { url: resolveUrl(form.attrs.action || '', base) || base, method: 'POST', form: data, how: 'formulário da página (__doPostBack)' };
}

/** Para onde leva o "clique" no elemento: { url, method, form?, how } ou { end, js? } quando não há para onde ir. */
function clickTarget(el, doc, pageUrl) {
  const base = baseOf(doc, pageUrl);
  if (isDisabled(el)) return { end: 'botão desativado (última página)' };
  const link = el.tag === 'a' ? el : closest(el, ['a']) || firstInside(el, 'a');
  const scripts = [];
  for (const x of [el, link].filter(Boolean)) {
    const href = String(x.attrs.href || '').trim();
    if (/^javascript:/i.test(href)) {
      let s = href;
      try {
        s = decodeURIComponent(href);
      } catch {
        /* mantém */
      }
      scripts.push(s);
      continue;
    }
    const u = resolveUrl(href, base);
    if (u) return { url: u, method: 'GET', how: 'link do botão' };
  }
  for (let x = el, d = 0; x && x.type === 'element' && d < 3; x = x.parent, d++) if (x.attrs.onclick) scripts.push(x.attrs.onclick);
  if (link && link.attrs.onclick) scripts.push(link.attrs.onclick);
  for (const s of scripts) {
    const pb = /__doPostBack\(\s*(['"])(.*?)\1\s*,\s*(['"])(.*?)\3\s*\)/.exec(s);
    if (pb) {
      const r = postback(doc, el, base, pb[2], pb[4]);
      if (r) return r;
    }
    const m = /location(?:\.href)?\s*=\s*(['"])(.+?)\1/.exec(s) || /location\.(?:assign|replace)\(\s*(['"])(.+?)\1/.exec(s) || /window\.open\(\s*(['"])(.+?)\1/.exec(s);
    const u = m && resolveUrl(m[2], base);
    if (u) return { url: u, method: 'GET', how: 'endereço no clique do botão' };
  }
  for (const x of [el, link, el.parent].filter((y) => y && y.type === 'element')) {
    for (const a of DATA_URL) {
      const u = x.attrs[a] && resolveUrl(x.attrs[a], base);
      if (u) return { url: u, method: 'GET', how: `atributo ${a} do botão` };
    }
    const post = x.attrs['hx-post'] || x.attrs['data-hx-post'];
    const pu = post && resolveUrl(post, base);
    if (pu) return { url: pu, method: 'POST', form: [], how: 'atributo hx-post do botão' };
  }
  // Botão de formulário (enviar)
  const btn = ['button', 'input'].includes(el.tag) ? el : closest(el, ['button']);
  if (btn) {
    const t = String(btn.attrs.type || (btn.tag === 'button' ? 'submit' : 'text')).toLowerCase();
    const form = btn.attrs.form ? (safeNodes(`//form[@id="${String(btn.attrs.form).replace(/"/g, '')}"]`, doc) || [])[0] : closest(btn, ['form']);
    if (form && ['submit', 'image'].includes(t)) return formRequest(form, base, formFields(form, btn), 'envio do formulário do botão');
  }
  return { end: 'o botão não tem endereço no HTML (abre as cartas por JavaScript)', js: true };
}

const SCROLL_WORDS = /^(carregar mais|carregar mais cartas|ver mais|ver mais cartas|mostrar mais|mais cartas|mais resultados|mais ofertas|proxima|proxima pagina|proximo|proximos|seguinte|avancar|load more|show more|next|»|›|>|>>)$/;

/** "Rolar para baixo": o que a página indica para carregar mais cartas (rel="next", hx-get ao aparecer, data-next, "Carregar mais"). */
function scrollTarget(doc, pageUrl) {
  const base = baseOf(doc, pageUrl);
  for (const x of safeNodes('//link[@href] | //a[@href]', doc) || []) {
    if (!String(x.attrs.rel || '').toLowerCase().split(/\s+/).includes('next')) continue;
    const u = resolveUrl(x.attrs.href, base);
    if (u) return { url: u, method: 'GET', how: 'indicação de próxima página (rel="next")' };
  }
  for (const x of safeNodes('//*[@hx-get or @data-hx-get]', doc) || []) {
    const trig = String(x.attrs['hx-trigger'] || x.attrs['data-hx-trigger'] || '');
    const u = /revealed|intersect|scroll/i.test(trig) && resolveUrl(x.attrs['hx-get'] || x.attrs['data-hx-get'], base);
    if (u) return { url: u, method: 'GET', how: 'carregamento ao rolar (hx-get)' };
  }
  for (const x of safeNodes('//*[@data-next-page-url or @data-next-url or @data-next or @data-load-more-url]', doc) || []) {
    const v = x.attrs['data-next-page-url'] || x.attrs['data-next-url'] || x.attrs['data-load-more-url'] || x.attrs['data-next'];
    const u = /[/?]/.test(String(v || '')) && resolveUrl(v, base);
    if (u) return { url: u, method: 'GET', how: 'endereço da próxima carga (data-*)' };
  }
  for (const x of safeNodes('//a | //button | //input[@type="submit" or @type="button"] | //*[@role="button"]', doc) || []) {
    const t = fold(x.tag === 'input' ? x.attrs.value : hx.textOf(x)) || fold(x.attrs['aria-label'] || x.attrs.title);
    if (!SCROLL_WORDS.test(t)) continue;
    const r = clickTarget(x, doc, pageUrl);
    if (r.url) return { ...r, how: `botão "${hx.squash(x.tag === 'input' ? x.attrs.value : hx.textOf(x)) || t}"` };
    if (r.end && !r.js) return r;
  }
  return { end: 'a página não mostra como carregar mais cartas sem JavaScript', js: true };
}

const PAGE_PARAM = /^(page|pagina|pag|pg|p|paged|page_number|pagenumber|pageindex|page_index|numpagina|num_pagina)$/i;
const OFFSET_PARAM = /^(offset|start|skip|inicio|from)$/i;
/**
 * O mesmo pedido com a página seguinte (page=2 → 3) ou o deslocamento seguinte (offset=20 → 40). O parâmetro vazio
 * (o endereço que o script completa: "…?offset=" + n) vale o começo: page= → 2, offset= → a quantidade lida.
 */
function bumpPage(last, count) {
  if (!last || !last.url) return null;
  const bump = (k, v) => {
    const s = String(v ?? '');
    if (s !== '' && !/^\d+$/.test(s)) return null;
    if (PAGE_PARAM.test(k)) return String((s === '' ? 1 : Number(s)) + 1);
    if (OFFSET_PARAM.test(k) && count > 0) return String((s === '' ? 0 : Number(s)) + count);
    return null;
  };
  if (last.form && last.form.length) {
    let done = false;
    const form = last.form.map(([k, v]) => {
      const nv = !done && bump(k, v);
      if (nv) done = true;
      return [k, nv || v];
    });
    if (done) return { url: last.url, method: last.method, form, how: 'mesmo pedido com a página seguinte' };
  }
  let x;
  try {
    x = new URL(last.url);
  } catch {
    return null;
  }
  for (const [k, v] of x.searchParams) {
    const nv = bump(k, v);
    if (nv) {
      x.searchParams.set(k, nv);
      return { url: x.toString(), method: last.method || 'GET', form: last.form || null, how: 'mesmo endereço com a página seguinte' };
    }
  }
  return null;
}

/**
 * Continuação quando a resposta do "carregar mais" (ou da rolagem) vem só com as cartas novas, sem o botão: o endereço
 * seguinte informado no JSON (next, next_url…), o aviso de que acabou (has_more: false) ou a página seguinte no mesmo
 * pedido.
 */
function continueFrom(text, contentType, last, count) {
  let data = null;
  if (/json/i.test(contentType || '') || /^\s*[[{]/.test(text || '')) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const flat = { ...data, ...(data.meta && typeof data.meta === 'object' ? data.meta : {}), ...(data.links && typeof data.links === 'object' ? data.links : {}), ...(data.pagination && typeof data.pagination === 'object' ? data.pagination : {}) };
    for (const k of ['has_more', 'hasMore', 'has_next', 'hasNext', 'more']) if (flat[k] === false) return { end: 'o site indicou que não há mais cartas' };
    for (const k of ['next_url', 'nextUrl', 'next_page_url', 'nextPageUrl', 'next', 'proxima', 'load_more_url']) {
      const v = flat[k];
      if (typeof v === 'string' && v.trim()) {
        const u = resolveUrl(v, last?.url);
        if (u) return { url: u, method: 'GET', how: `endereço seguinte informado na resposta (${k})` };
      }
      if (v === null || v === '') return { end: 'o site indicou que não há mais cartas' };
    }
  }
  return bumpPage(last, count);
}

/**
 * Próxima página pela navegação escolhida: { url, method, form?, how } · { end, js? } (fim ou sem continuação) ·
 * null (sem nenhuma ação).
 */
function nextPage(doc, pageUrl, mode, navXpath) {
  if (mode === 'proxima' || mode === 'carregar_mais') {
    let nodes;
    try {
      nodes = hx.xpathNodes(navXpath, doc);
    } catch (e) {
      return { end: `XPath do botão: ${e.message}` };
    }
    const el = nodes.map(hx.elementOf).find(Boolean);
    if (!el) return { end: 'botão não encontrado nesta página (fim da listagem)', missing: true };
    return clickTarget(el, doc, pageUrl);
  }
  if (mode === 'rolar') return scrollTarget(doc, pageUrl);
  return null;
}

/**
 * Endereço da página n na troca de página pelo endereço: a URL base com o número no lugar de {pagina} (ou {page}) ou,
 * sem a marca, no fim (ex.: https://site.com.br/cartas?page= → …?page=2).
 */
function addressUrl(base, page) {
  const b = String(base || '').trim();
  return /\{(page|pagina)\}/.test(b) ? b.replace(/\{(page|pagina)\}/g, String(page)) : `${b}${page}`;
}
/** URL base a partir de um endereço com o número da página no fim (…?page=87 → …?page=; …/pagina/3 → …/pagina/). */
function addressBase(url) {
  const u = String(url || '').trim();
  if (/\{(page|pagina)\}/.test(u)) return u;
  const m = /^(.*?(?:[?&][^=&#]*=|\/(?:pagina|page|pag|pg|p)\/))\d{1,4}$/i.exec(u);
  return m ? m[1] : u;
}

module.exports = {
  PAGE_PARAM, OFFSET_PARAM, NAV_MODES, HTML_MAX, cleanHtml, resolvePage, planFields, readHtml, readItems, effective, htmlFromJson, nextPage, continueFrom, bumpPage, clickTarget,
  scrollTarget, tailPath, relPath, addressUrl, addressBase, compileTerm, compileTerms, applyTerm, fieldValue, itemText,
  // Para a leitura dos cards (contemplated-cards.js)
  _h: { classes, units, isInside, sameKind, walkElements, fold, safeNodes, resolveUrl, baseOf, closest, DATA_URL, ROWISH, stepFor },
};
