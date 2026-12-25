// Contemplada › Coleta: páginas em tabela. Acha a tabela das cartas (a do XPath informado ou, sem ele, a da página com
// mais linhas com valores em R$), lê o nome de cada coluna (cabeçalho no <thead>, linha de <th>, primeira linha,
// data-label das células das tabelas responsivas ou a tabela de cabeçalho separada, como no DataTables) e liga cada
// coluna a um campo do modelo padrão: pelo nome da coluna e, sem nome, pelo formato dos valores. Monta também o "mapa
// dos campos" do teste: de que coluna da tabela (e com que caminho) veio cada campo.
'use strict';

const hx = require('./htmlxpath');
const scrape = require('./contemplated-scrape');
const cards = require('./contemplated-cards');

const { fold, safeNodes, classes, closest, isInside } = scrape._h;

/** Modelo padrão de campos: os nomes de coluna que o CRM reconhece em cada campo (a tela mostra esta lista). */
const MODEL = [
  ['codigo', ['Código', 'Cód.', 'ID', 'Anúncio', 'Referência']],
  ['administradora', ['Administradora', 'Adm.', 'Banco', 'Instituição']],
  ['segmento', ['Segmento', 'Tipo', 'Tipo de bem', 'Categoria', 'Bem', 'Produto']],
  ['credito', ['Crédito', 'Valor do crédito', 'Carta de crédito', 'Valor da carta', 'Valor do bem']],
  ['entrada', ['Entrada', 'Ágio', 'Valor da entrada', 'Investimento']],
  ['prazo', ['Prazo', 'Parcelas restantes', 'Nº de parcelas', 'Meses']],
  ['parcela', ['Parcela', 'Valor da parcela', 'Mensalidade', 'Prestação']],
  ['parcelas', ['Parcelas, quando a célula traz "120 x R$ 1.500,00"']],
  ['saldo', ['Saldo devedor', 'Saldo']],
  ['status', ['Status', 'Situação', 'Disponibilidade']],
  ['grupo', ['Grupo']],
  ['cota', ['Cota']],
  ['link', ['O link de cada linha ("Ver", "Detalhes", "Reservar")']],
].map(([key, names]) => ({ key, names }));
// Campos que a carta precisa (parcela e prazo também vêm das "parcelas juntas")
const MAIN = ['credito', 'entrada', 'prazo', 'parcela', 'administradora', 'segmento'];

/* ------------------------- Nome da coluna → campo ------------------------- */

const headText = (t) => fold(t).replace(/\([^)]*\)/g, ' ').replace(/r\$/g, ' ').replace(/[^a-z0-9#º°]+/g, ' ').replace(/\s+/g, ' ').trim();
// Depois dos nomes exatos (os mesmos dos cards), o nome que contém a palavra; os mais específicos antes
const HEAD_RULES = [
  ['codigo', /^(?:#|n|n[º°]|no|nr)$|^(?:codigo|cod|referencia|ref|id|anuncio)\b/],
  ['status', /^(?:status|situacao|disponibilidade)\b/],
  ['segmento', /^(?:tipo|segmento|categoria)\b/],
  ['saldo', /\bsaldo\b/],
  ['entrada', /\b(?:entrada|agio|investimento|valor de venda|valor a vista|preco)\b/],
  ['prazo', /\b(?:prazo|plano|meses|(?:parcelas?|parc) (?:restantes?|a pagar|a vencer)|(?:n|n[º°]|no|nr|num|numero|qtd|qtde|quant|quantidade) (?:de )?(?:parcelas?|parc))\b/],
  ['parcela', /\b(?:parcelas?|parc|mensalidades?|prestac(?:ao|oes)|mensal)\b/],
  ['credito', /\b(?:credito|carta|valor do bem)\b/],
  ['administradora', /\b(?:administradora|adm|admin|banco|instituicao)\b/],
  ['segmento', /\b(?:segmento|categoria|produto|modalidade|bem)\b/],
  ['status', /\b(?:status|situacao|disponibilidade)\b/],
  ['grupo', /\bgrupo\b/],
  ['cota', /\bcota\b/],
  ['codigo', /\b(?:codigo|referencia|anuncio)\b/],
];

/** Campo do modelo padrão pelo nome da coluna ("Valor do Crédito (R$)" → credito) ou null. */
function headerField(text) {
  const t = hx.squash(text);
  if (!t || t.length > 60) return null;
  const f = headText(t);
  if (!f) return null;
  const l = cards.labelOf({ t, f });
  if (l && !l.value) return l.key;
  for (const [k, re] of HEAD_RULES) if (re.test(f)) return k;
  return null;
}

/* ------------------------- Linhas, células e cabeçalho ------------------------- */

const cellsOf = (tr) => (tr.children || []).filter((c) => c.type === 'element' && (c.tag === 'td' || c.tag === 'th'));
const spanOf = (c) => Math.max(1, Math.min(50, parseInt(c.attrs?.colspan, 10) || 1));
const widthOf = (tr) => cellsOf(tr).reduce((t, c) => t + spanOf(c), 0);
const cellText = (c) => hx.squash(hx.textOf(c));
const bare = (f) => String(f || '').replace(/^[\s•·|*:-]+|[\s:–—|•·*.!-]+$/g, '');
const labelAttr = (c) => hx.squash(c.attrs?.['data-label'] || c.attrs?.['data-title'] || c.attrs?.['data-th'] || c.attrs?.['data-column'] || c.attrs?.['data-header'] || '');

/** Linhas da tabela (sem as das tabelas que estão dentro dela). */
function ownRows(table) {
  const out = [];
  const walk = (el) => {
    for (const c of el.children || []) {
      if (c.type !== 'element' || c.tag === 'table') continue;
      if (c.tag === 'tr') out.push(c);
      else walk(c);
    }
  };
  walk(table);
  return out;
}
const inHead = (tr, table) => {
  for (let x = tr.parent; x && x !== table; x = x.parent) if (x.tag === 'thead') return true;
  return false;
};
/** Posição de cada coluna → célula (a célula com colspan ocupa as colunas seguintes, que ficam null). */
function grid(tr) {
  const out = [];
  for (const c of cellsOf(tr)) {
    out.push(c);
    for (let i = 1; i < spanOf(c); i++) out.push(null);
  }
  return out;
}

/**
 * As linhas da tabela separadas: dados (cartas), cabeçalho e linhas de grupo ou separação (uma célula só numa tabela de
 * várias colunas, ex.: "Imóveis", "Nenhum resultado").
 */
function rowsOf(table) {
  const rows = ownRows(table);
  const multi = rows.filter((tr) => cellsOf(tr).length >= 2);
  const width = Math.max(0, ...(multi.length ? multi : rows).map(widthOf));
  const isGroup = (tr) => multi.length > 0 && width >= 2 && cellsOf(tr).length === 1 && !inHead(tr, table);
  const isHead = (tr) => !isGroup(tr) && cellsOf(tr).length > 0 && (inHead(tr, table) || cellsOf(tr).every((c) => c.tag === 'th'));
  const heads = rows.filter(isHead);
  const groups = rows.filter(isGroup);
  const data = rows.filter((tr) => !isHead(tr) && !isGroup(tr) && cellsOf(tr).some((c) => c.tag === 'td'));
  return { rows, width, heads, groups, data };
}

/**
 * Nome de cada coluna: a linha de cabeçalho com mais nomes reconhecidos (no empate, a de baixo); sem cabeçalho, a
 * primeira linha quando ela só tem nomes; o data-label das células (tabela responsiva) ou a tabela de cabeçalho
 * separada logo antes (DataTables com rolagem). Devolve { names, source, row } (row: a primeira linha usada como nomes).
 */
function headerOf(table, info, doc) {
  const { width, heads, data } = info;
  const named = (tr) => {
    const g = grid(tr).map((c) => (c ? cellText(c) : ''));
    while (g.length < width) g.push('');
    return g.slice(0, width);
  };
  const score = (names) => names.filter((n) => headerField(n)).length;
  let best = null;
  for (const tr of heads) {
    if (cellsOf(tr).length < 2 && width >= 2) continue;
    const names = named(tr);
    const s = score(names);
    if (!best || s >= best.score) best = { names, score: s, source: inHead(tr, table) ? 'cabeçalho (thead)' : 'linha de títulos (th)' };
  }
  if ((!best || !best.score) && data.length >= 2) {
    const names = named(data[0]);
    const s = score(names);
    if (s >= 2 && !names.some((n) => cards.hasMoney(n))) best = { names, score: s, source: 'primeira linha da tabela', row: data[0] };
  }
  if (!best || !best.score) {
    const tr = data.find((r) => cellsOf(r).some(labelAttr));
    if (tr) {
      const names = grid(tr).map((c) => (c ? labelAttr(c) : ''));
      while (names.length < width) names.push('');
      const s = score(names);
      if (s && (!best || s > best.score)) best = { names: names.slice(0, width), score: s, source: 'data-label das células' };
    }
  }
  if (!best || !best.score) {
    const tables = safeNodes('//table', doc) || [];
    const i = tables.indexOf(table);
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      const t = tables[j];
      if (isInside(table, t) || isInside(t, table)) continue;
      const r = rowsOf(t);
      if (r.data.length || !r.heads.length) continue;
      const tr = r.heads[r.heads.length - 1];
      if (widthOf(tr) !== width) continue;
      const names = named(tr);
      const s = score(names);
      if (s && (!best || s > best.score)) best = { names, score: s, source: 'tabela de títulos separada (acima)' };
      break;
    }
  }
  if (!best) return { names: Array(width).fill(''), source: null, row: null };
  // Coluna sem nome no cabeçalho: o data-label da célula, se houver
  const first = data.find((r) => cellsOf(r).some(labelAttr));
  if (first) {
    grid(first).forEach((c, i) => {
      if (i < width && !best.names[i] && c && labelAttr(c)) best.names[i] = labelAttr(c);
    });
  }
  return { names: best.names, source: best.source, row: best.row || null };
}

/* ------------------------- Valores de cada coluna ------------------------- */

const TERM_INT = /^(\d{1,3})\s*(x|meses|m|parcelas?|vezes)?$/;
/** Número em reais da célula (com "R$", vale o número logo depois dele). */
function moneyNum(t) {
  const s = String(t || '');
  const m = /R\$\s*(-?\d[\d.,]*)/i.exec(s);
  return cards.moneyValue(m ? m[1] : s);
}
const median = (list) => {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const SEG_LOOSE = /imov|imobil|veic|automov|\bcarros?\b|\bmotos?\b|caminh|pesad|servic/;

/** Primeiro link da célula que leva a outra página (sem WhatsApp, redes sociais, e-mail, telefone ou "#"). */
function hrefOf(cell) {
  const a = (safeNodes('.//a[@href]', cell) || [])[0];
  const h = String(a?.attrs?.href || '').trim();
  if (!h || h.startsWith('#') || /^(?:javascript|mailto|tel|whatsapp):/i.test(h)) return null;
  try {
    if (cards.SOCIAL.test(new URL(h, 'https://x.invalid/').hostname)) return null;
  } catch {
    return null;
  }
  return { href: h, words: cards.LINK_WORDS.test(fold(hx.textOf(a))) };
}

/** Como são os valores de cada coluna (até 60 linhas): preenchidas, em R$, parcelas juntas, prazo, administradora… */
function columnStats(data, width, ctx) {
  const cols = Array.from({ length: width }, (_, i) => ({
    n: i + 1, filled: 0, money: 0, combo: 0, ints: 0, terms: 0, admin: 0, seg: 0, status: 0, grupoLab: 0, cotaLab: 0, grupoColon: 0, cotaColon: 0, values: [], texts: [], hrefs: [], linkWords: 0,
  }));
  for (const tr of data.slice(0, 60)) {
    grid(tr).forEach((c, i) => {
      if (!c || i >= width) return;
      const col = cols[i];
      const h = hrefOf(c);
      if (h) {
        col.hrefs.push(h.href);
        if (h.words) col.linkWords++;
      }
      const t = cellText(c);
      if (!t) return;
      col.filled++;
      if (col.texts.length < 3) col.texts.push(t.slice(0, 80));
      const f = bare(fold(t));
      if (cards.hasCombo(t)) col.combo++;
      else if (cards.hasMoney(t)) {
        col.money++;
        const v = moneyNum(t);
        if (v != null) col.values.push(v);
      } else {
        // Número de parcelas: "120", "120x", "120 meses" (com a unidade, conta também como prazo pelo formato)
        const m = TERM_INT.exec(f);
        if (m && Number(m[1]) <= 600) {
          col.ints++;
          if (m[2]) col.terms++;
        }
      }
      if (cards.isAdmin(t, ctx)) col.admin++;
      if (cards.SEG_WORDS.test(f) || (t.length <= 30 && SEG_LOOSE.test(f))) col.seg++;
      if (cards.STATUS_WORDS.test(f)) col.status++;
      // Grupo e cota escritos com o nome na célula ("Grupo 1234 · Cota 12")
      for (const k of ['grupo', 'cota']) {
        const m = new RegExp(`\\b${k}\\s*(:)?\\s*\\d`).exec(f);
        if (m) {
          col[`${k}Lab`]++;
          if (m[1]) col[`${k}Colon`]++;
        }
      }
    });
  }
  return cols;
}

/* ------------------------- Caminhos ------------------------- */

/** XPath que acha só esta tabela: pelo id fixo, por uma classe só dela, pelo bloco com id acima ou pela posição. */
function tablePath(doc, table) {
  const tables = safeNodes('//table', doc) || [];
  const only = (p) => {
    const r = safeNodes(p, doc) || [];
    return r.length === 1 && r[0] === table ? p : null;
  };
  const id = table.attrs?.id;
  if (id && cards.stableId(id)) {
    const p = only(`//table[@id="${id}"]`);
    if (p) return p;
  }
  for (const c of classes(table).filter((x) => /^[\w-]+$/.test(x))) {
    const p = only(`//table[contains(concat(" ",normalize-space(@class)," ")," ${c} ")]`);
    if (p) return only(`//table[contains(@class,"${c}")]`) || p;
  }
  for (let x = table.parent; x && x.type === 'element' && x.tag !== 'body' && x.tag !== 'html'; x = x.parent) {
    const xid = x.attrs?.id;
    if (!xid || !cards.stableId(xid)) continue;
    const p = only(`//*[@id="${xid}"]//table`);
    if (p) return p;
    const inner = safeNodes(`//*[@id="${xid}"]//table`, doc) || [];
    if (inner.includes(table)) return `(//*[@id="${xid}"]//table)[${inner.indexOf(table) + 1}]`;
    break;
  }
  return tables.length === 1 ? '//table' : `(//table)[${tables.indexOf(table) + 1}]`;
}

/** Caminho da coluna dentro da linha: td[n] (só células <td>) ou *[n] (linhas com <th>). */
function cellPathFor(data, n) {
  const onlyTd = data.slice(0, 60).every((tr) => cellsOf(tr).every((c) => c.tag === 'td'));
  return onlyTd ? `td[${n}]` : `*[${n}]`;
}

/* ------------------------- Reconhecimento ------------------------- */

/** Análise de uma tabela: linhas, cabeçalho, valores das colunas e a nota para escolher a tabela das cartas. */
function analyze(table, doc, ctx) {
  const info = rowsOf(table);
  const head = headerOf(table, info, doc);
  const data = head.row ? info.data.filter((tr) => tr !== head.row) : info.data;
  const cols = columnStats(data, info.width, ctx);
  const moneyRows = data.filter((tr) => cellsOf(tr).some((c) => cards.hasMoney(cellText(c)))).length;
  const moneyCols = cols.filter((c) => c.filled && c.money + c.combo >= c.filled * 0.5).length;
  return { table, ...info, data, head, cols, moneyRows, score: moneyRows * (1 + moneyCols) + head.names.filter((n) => headerField(n)).length };
}

/**
 * Reconhece a tabela das cartas e o campo de cada coluna. itemPath: o XPath informado (a tabela, uma linha ou uma célula
 * dela); sem ele (ou sem tabela nele), a tabela da página com mais linhas com valores em R$.
 * Devolve { ok, table_path, rows, groups, header, columns, fields, missing, notes, tables } ou { ok: false, error }.
 */
function recognize(doc, { itemPath = '', admins = [], labels = {} } = {}) {
  const ctx = cards.context(admins);
  const label = (k) => labels[k] || k;
  const notes = [];
  const all = (safeNodes('//table', doc) || []).map((t) => analyze(t, doc, ctx));
  const withMoney = all.filter((a) => a.moneyRows > 0).sort((a, b) => b.score - a.score);
  let pick = null;
  if (String(itemPath || '').trim()) {
    const found = (safeNodes(itemPath, doc) || []).map(hx.elementOf).filter(Boolean);
    const el = found[0];
    const t = el ? (el.tag === 'table' ? el : closest(el, ['table'])) : null;
    pick = t ? all.find((a) => a.table === t) : null;
    if (!pick && el) pick = withMoney.find((a) => isInside(a.table, el)) || null;
    if (!pick) notes.push(el ? 'O XPath informado não está numa tabela; o CRM procurou a tabela das cartas na página.' : 'O XPath informado não achou nada nesta página; o CRM procurou a tabela das cartas na página.');
    else if (!pick.moneyRows) notes.push('A tabela do XPath informado não tem valores em R$ nas linhas.');
  }
  if (!pick) pick = withMoney[0] || null;
  if (!pick || !pick.data.length) {
    return {
      ok: false, tables: all.length,
      error: all.length
        ? 'Nenhuma tabela com valores em R$ nesta página. Se as cartas aparecem em blocos (cards), escolha o tipo de página "Listagem"; se a página monta a tabela por JavaScript, anexe o HTML como o navegador mostra.'
        : 'A página não tem tabela (<table>). Se as cartas aparecem em blocos (cards), escolha o tipo de página "Listagem"; se a tabela aparece só depois de carregar, anexe o HTML como o navegador mostra.',
      notes,
    };
  }
  const { table, data, width, head, cols, groups } = pick;
  const half = (col, k) => col.filled > 0 && col[k] >= Math.max(1, col.filled * 0.5);
  const taken = new Map();
  const set = (col, key, how) => {
    if (taken.has(key)) return false;
    col.key = key;
    col.how = how;
    taken.set(key, col);
    return true;
  };
  // 1) Pelo nome da coluna (conferido pelos valores: "Parcelas" com "120 x R$ 1.500,00" são as parcelas juntas)
  cols.forEach((col, i) => {
    col.header = head.names[i] || '';
    let k = headerField(col.header);
    if (!k) return;
    if (['parcela', 'prazo'].includes(k) && half(col, 'combo')) k = 'parcelas';
    else if (k === 'parcela' && !col.money && half(col, 'ints')) k = 'prazo';
    else if (k === 'prazo' && half(col, 'money')) k = null;
    if (!k) return;
    if (!set(col, k, 'nome')) {
      col.dup = k;
      notes.push(`A coluna "${col.header}" também parece ${label(k)}; vale a primeira ("${taken.get(k).header}").`);
    }
  });
  // 2) Sem nome reconhecido: pelo formato dos valores
  for (const col of cols) {
    if (col.key || col.dup || !col.filled) continue;
    if (half(col, 'combo') && !(taken.has('parcela') && taken.has('prazo'))) set(col, 'parcelas', 'formato');
    else if (half(col, 'admin')) set(col, 'administradora', 'formato');
    else if (half(col, 'seg') && !half(col, 'money')) set(col, 'segmento', 'formato');
    else if (half(col, 'status')) set(col, 'status', 'formato');
    else if (half(col, 'terms') && !col.money) set(col, 'prazo', 'formato');
  }
  // 3) Valores em R$ sem nome: o maior é o crédito; depois, a entrada e a parcela (cada uma menor que a anterior)
  const free = cols.filter((c) => !c.key && !c.dup && half(c, 'money') && c.values.length).sort((a, b) => median(b.values) - median(a.values));
  const med = (k) => (taken.get(k)?.values.length ? median(taken.get(k).values) : null);
  for (const k of ['credito', 'entrada', 'parcela']) {
    if (taken.has(k)) continue;
    const limit = k === 'entrada' ? med('credito') : k === 'parcela' ? med('entrada') ?? med('credito') : null;
    const c = free.find((x) => !x.key && (limit == null || median(x.values) < limit));
    if (c) set(c, k, 'formato');
  }
  if (cols.some((c) => c.how === 'formato')) notes.push('Colunas sem nome reconhecido foram ligadas pelo formato dos valores: confira no mapa.');
  // Campos: o caminho da coluna dentro de cada linha
  const fields = {};
  for (const c of cols) if (c.key) fields[c.key] = { path: cellPathFor(data, c.n) };
  // Grupo e cota escritos com o nome na célula ("Grupo 1234 · Cota 12"): cada um sai pelo termo fixo, na coluna onde aparecem
  for (const [k, word] of [['grupo', 'Grupo'], ['cota', 'Cota']]) {
    const col = cols.find((c) => half(c, `${k}Lab`));
    const own = taken.get(k);
    if (!col || (own && own !== col)) continue;
    const term = `${word}${half(col, `${k}Colon`) ? ':' : ''} {valor}`;
    fields[k] = { path: cellPathFor(data, col.n), term };
    col.labeled = { ...(col.labeled || {}), [k]: term };
  }
  for (const c of cols.filter((x) => x.labeled)) {
    notes.push(`A coluna ${c.n}${c.header ? ` ("${c.header}")` : ''} traz ${Object.keys(c.labeled).map(label).join(' e ')} com o nome junto: ${Object.keys(c.labeled).length > 1 ? 'cada um sai' : 'o valor sai'} pelo termo fixo (${Object.values(c.labeled).map((t) => `"${t}"`).join(', ')}).`);
  }
  // Link da linha (para abrir a carta no site): a coluna com links diferentes em cada linha
  const sample = Math.min(data.length, 60);
  const linkCol = cols
    .filter((c) => c.hrefs.length >= Math.max(1, Math.ceil(sample * 0.6)) && new Set(c.hrefs).size >= Math.max(1, c.hrefs.length * 0.8))
    .sort((a, b) => b.linkWords - a.linkWords || b.hrefs.length - a.hrefs.length)[0];
  if (linkCol) {
    fields.link = { path: `${cellPathFor(data, linkCol.n)}//a/@href` };
    linkCol.link = true;
  }
  // Linhas de grupo ("Imóveis", "Veículos" acima das cartas de cada grupo): o segmento (ou a administradora) vem delas
  let group = null;
  if (groups.length && data.length) {
    const texts = groups.map((g) => cellText(cellsOf(g)[0])).filter(Boolean);
    const segs = texts.filter((t) => t.length <= 40 && SEG_LOOSE.test(fold(t))).length;
    const adms = texts.filter((t) => cards.isAdmin(t, ctx)).length;
    const key = !taken.has('segmento') && segs && segs >= texts.length / 2 ? 'segmento' : !taken.has('administradora') && adms && adms >= texts.length / 2 ? 'administradora' : null;
    if (key) {
      const siblings = groups.every((g) => g.parent === data[0].parent) && data.every((r) => r.parent === data[0].parent);
      const path = siblings ? 'preceding-sibling::tr[count(*)=1][1]' : 'preceding::tr[count(*)=1][1]';
      fields[key] = { path };
      group = { key, path, count: groups.length, examples: texts.slice(0, 4) };
      notes.push(`A tabela separa as cartas por linhas de grupo (${texts.slice(0, 3).map((t) => `"${t}"`).join(', ')}): ${label(key)} vem da linha de grupo acima de cada carta.`);
    }
  }
  if (groups.length && !group) notes.push(`${groups.length} linha(s) de uma célula só (grupo ou aviso) não são cartas e ficam de fora.`);
  if (head.row) notes.push('Os nomes das colunas estão na primeira linha da tabela (sem cabeçalho): essa linha não é carta.');
  if (!head.source) notes.push('A tabela não tem nomes nas colunas: os campos foram ligados pelo formato dos valores. Confira no mapa e acerte o que faltar.');
  const has = (k) => !!fields[k] || ((k === 'prazo' || k === 'parcela') && !!fields.parcelas);
  const missing = MAIN.filter((k) => !has(k));
  if (missing.length) notes.push(`Sem coluna para: ${missing.map(label).join(', ')}. Use o "Termo fixo" ou o "Valor fixo" desses campos, se o dado estiver em outra coluna ou não estiver na página.`);
  return {
    ok: true,
    table_path: tablePath(doc, table),
    rows: data.length,
    groups: groups.length,
    header: { source: head.source, names: head.names },
    columns: cols.map((c) => ({
      n: c.n, header: c.header || '', key: c.key || null, how: c.how || null, dup: c.dup || null, link: !!c.link, terms: c.labeled || null, example: c.texts[0] || '', filled: c.filled, path: cellPathFor(data, c.n),
    })),
    fields,
    group,
    missing,
    notes,
    tables: all.length,
    other_tables: withMoney.filter((a) => a !== pick).length,
  };
}

/* ------------------------- Linhas que são cartas ------------------------- */

/**
 * Linhas de dados (cartas) da tabela informada como "cada carta" (a tabela, o tbody ou o thead): sem as de títulos, as
 * de grupo ou aviso e a primeira linha quando ela traz só os nomes das colunas. skipped: quantas ficaram de fora.
 */
function tableRows(doc, box) {
  const table = box.tag === 'table' ? box : closest(box, ['table']);
  if (!table) return { rows: [], skipped: 0 };
  const info = rowsOf(table);
  const head = headerOf(table, info, doc);
  const mine = (tr) => box === table || isInside(tr, box);
  const rows = info.data.filter((tr) => tr !== head.row && mine(tr));
  return { rows, skipped: info.rows.filter(mine).length - rows.length };
}

/** Das linhas achadas pelo XPath, só as que são cartas (sem títulos, grupos e avisos); sem nenhuma, ficam todas. */
function dataRows(doc, rows) {
  const skip = new Set();
  const seen = new Set();
  for (const tr of rows) {
    const table = closest(tr, ['table']);
    if (!table || seen.has(table)) continue;
    seen.add(table);
    const info = rowsOf(table);
    const head = headerOf(table, info, doc);
    for (const r of [...info.heads, ...info.groups, ...(head.row ? [head.row] : [])]) skip.add(r);
  }
  const keep = rows.filter((tr) => !skip.has(tr));
  return keep.length ? { rows: keep, dropped: rows.length - keep.length } : { rows, dropped: 0 };
}

/* ------------------------- Mapa dos campos (teste) ------------------------- */

/** Coluna (1, 2, 3…, contando o colspan) da célula da linha onde está o nó. */
function columnOf(node, tr) {
  let el = hx.elementOf(node);
  while (el && el.parent !== tr) el = el.parent;
  if (!el) return null;
  let col = 1;
  for (const c of cellsOf(tr)) {
    if (c === el) return col;
    col += spanOf(c);
  }
  return null;
}

/**
 * De onde veio cada campo da configuração na primeira carta: a coluna da tabela (número e nome), a linha de grupo, a
 * página ou o valor fixo; quantas cartas vieram com o campo e um exemplo. Também as colunas da tabela que nenhum campo
 * usa (para o usuário ver o que ficou de fora). found: onde o termo fixo achou o valor ({ campo, carta, nada }).
 */
function fieldMap(doc, nodes, plan, fields, items, { labels = {}, found = {} } = {}) {
  const row = nodes && nodes[0] && nodes[0].tag === 'tr' ? nodes[0] : null;
  const table = row ? closest(row, ['table']) : null;
  const info = table ? rowsOf(table) : null;
  const head = table ? headerOf(table, info, doc) : null;
  const out = [];
  for (const [k, f] of Object.entries(fields || {})) {
    if (!f) continue;
    const pf = plan?.fields?.[k];
    const path = pf?.path || f.path || '';
    const withValue = (items || []).filter((it) => it[k]);
    const e = { key: k, label: labels[k] || k, path, how: pf?.how || null, term: f.term || '', regex: f.regex || '', value: f.value || '', filled: withValue.length, total: (items || []).length, example: String(withValue[0]?.[k] || '').slice(0, 80) };
    if (f.path && pf?.how === 'pagina') e.where = 'página';
    else if (f.path && row) {
      let res = null;
      try {
        res = pf?.how === 'dentro' ? hx.xpathInside(path, row) : hx.xpath(path, row);
      } catch {
        res = null;
      }
      const n = Array.isArray(res) && res.length ? res[0] : null;
      const el = n ? hx.elementOf(n) : null;
      if (el && isInside(el, row)) {
        e.column = columnOf(n, row);
        if (e.column && head) e.header = head.names[e.column - 1] || '';
        e.where = e.column ? 'coluna' : 'linha';
      } else if (el) e.where = el.tag === 'tr' || closest(el, ['tr']) ? 'grupo' : 'fora';
    } else if (f.path) e.where = 'carta';
    else if (f.value) e.where = 'valor fixo';
    else if (f.term) e.where = 'texto da carta';
    if (found[k]) e.term_found = found[k];
    out.push(e);
  }
  const used = new Set(out.map((e) => e.column).filter(Boolean));
  const free = head ? head.names.map((h, i) => ({ n: i + 1, header: h })).filter((c) => c.header && !used.has(c.n)) : [];
  return { fields: out, free_columns: free, header_source: head?.source || null, columns: info ? info.width : null };
}

module.exports = { MODEL, MAIN, headerField, recognize, fieldMap, tableRows, dataRows, rowsOf, columnOf };
