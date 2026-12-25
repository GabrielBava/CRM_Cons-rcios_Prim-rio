'use strict';
/**
 * Contemplada › Coleta: cartas que a página monta por JavaScript (sem navegador).
 *
 * O coletor lê o HTML que o site entrega, sem rodar JavaScript. Algumas páginas entregam a tabela vazia (só os nomes das
 * colunas) ou só as primeiras linhas, e o navegador busca as cartas num endereço de dados (JSON) depois que a página abre
 * ou ao rolar a página. Aqui o coletor acha esse endereço, como o navegador faria:
 * - declarado na própria página (ex.: data-source="api:https://…/dados", data-api, data-endpoint, data-json);
 * - dados embutidos na página (<script type="application/json">);
 * - escrito nos scripts da página (endereços …/api/…, .json), no código da página e em até 4 arquivos de script.
 * A resposta vira uma tabela com o nome de cada coluna (o nome do campo no JSON: "valor_credito" → "valor credito"),
 * lida pelos mesmos campos da configuração: cada campo acha a sua coluna pelo campo reconhecido nela ou pelo nome da
 * coluna (dupla validação). É também a varredura completa do "Rolar para baixo" e do "Carregar mais" quando a página
 * carrega as cartas por JavaScript.
 */
const scrape = require('./contemplated-scrape');

const { walkElements, resolveUrl, baseOf } = scrape._h;

// Atributos que apontam a fonte de dados de um bloco da página (além do valor "api:…" / "json:…" em qualquer data-*)
const SOURCE_ATTRS = new Set(['data-source', 'data-api', 'data-endpoint', 'data-json', 'data-json-url', 'data-api-url', 'data-feed', 'data-dados', 'data-fonte', 'data-datasource', 'data-data-url']);
const NOT_DATA_TAGS = new Set(['img', 'script', 'iframe', 'source', 'video', 'audio', 'link', 'picture', 'track', 'embed', 'object']);
// Arquivos que não são dados (imagens, estilos, scripts, fontes) e serviços de terceiros
const ASSET = /\.(?:js|mjs|css|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|pdf|zip|map|html?|php)$/i;
const THIRD = /(?:^|\.)(?:whatsapp\.com|wa\.me|facebook\.(?:com|net)|instagram\.com|google(?:apis|tagmanager|-analytics|usercontent)?\.com|gstatic\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|linkedin\.com|tiktok\.com|hotjar\.com|clarity\.ms|doubleclick\.net|cloudflare\.com|jsdelivr\.net|unpkg\.com|cdnjs\.com|npms\.io|github\.com|w3\.org|schema\.org|gravatar\.com|bootstrapcdn\.com|jquery\.com|recaptcha\.net|sentry\.io)$/i;
// Scripts de bibliotecas conhecidas: não guardam o endereço das cartas
const LIB = /jquery|bootstrap|popper|gtag|googletag|\bgtm\b|analytics|fbevents|pixel|recaptcha|hotjar|clarity|swiper|slick|owl\.carousel|lightbox|fancybox|\baos\b|wow\.min|lodash|moment|chart(?:\.min)?\.js|polyfill|cookie|consent|zendesk|tawk|jivo|rdstation|leadster|fontawesome|font-awesome|wp-emoji|wp-includes|elementor|alpine(?:\.min)?\.js|htmx(?:\.min)?\.js|vue(?:\.min)?\.js|react(?:-dom)?(?:\.production)?(?:\.min)?\.js/i;
const WORDS = /contempl|carta|cota|consorc|credito|ofert|dados|lista|tabela|items?\b/i;
const MAX_FILES = 4;

const shortName = (u) => {
  try {
    return new URL(u).pathname.split('/').filter(Boolean).pop() || u;
  } catch {
    return u;
  }
};

/** Endereços de dados declarados na página ([{ url, how }]), na ordem em que aparecem. */
function declared(doc, pageUrl) {
  const base = baseOf(doc, pageUrl);
  const out = [];
  const seen = new Set();
  walkElements(doc, (el) => {
    if (NOT_DATA_TAGS.has(el.tag)) return;
    for (const [a, v] of Object.entries(el.attrs || {})) {
      const name = String(a).toLowerCase();
      if (!name.startsWith('data-')) continue;
      const val = String(v ?? '').trim();
      const pre = /^(?:api|json|url|fetch)\s*:\s*(\S+)$/i.exec(val);
      if (!pre && !SOURCE_ATTRS.has(name)) continue;
      const u = resolveUrl(pre ? pre[1] : val, base);
      if (!u || seen.has(u)) continue;
      let x;
      try {
        x = new URL(u);
      } catch {
        continue;
      }
      if (ASSET.test(x.pathname) && !/\.json$/i.test(x.pathname)) continue;
      seen.add(u);
      out.push({ url: u, how: `fonte de dados declarada na página (${name})` });
    }
  });
  return out;
}

/**
 * Scripts da página (do HTML como o site entrega): o código das tags <script> sem src, os dados embutidos
 * (<script type="application/json">) e os arquivos de script, os de nome mais provável primeiro (sem bibliotecas).
 */
function scriptsOf(text, pageUrl) {
  const inline = [];
  const json = [];
  const files = [];
  for (const m of String(text || '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1];
    const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] || '').toLowerCase();
    const src = /\bsrc\s*=\s*(["'])(.*?)\1/i.exec(attrs)?.[2] || /\bsrc\s*=\s*([^\s>"']+)/i.exec(attrs)?.[1];
    if (src) {
      if (type && !/javascript|module|ecmascript/.test(type)) continue;
      const u = resolveUrl(src.replace(/&amp;/g, '&'), pageUrl);
      if (!u) continue;
      let host = '';
      try {
        host = new URL(u).hostname;
      } catch {
        continue;
      }
      if (!LIB.test(u) && !THIRD.test(host)) files.push(u);
    } else if (/^application\/json$/.test(type)) {
      if (m[2].trim()) json.push(m[2]);
    } else if (!type || /javascript|module|ecmascript/.test(type)) {
      if (m[2].trim()) inline.push(m[2]);
    }
  }
  const score = (u) => (WORDS.test(shortName(u)) ? 2 : 0) + (/^(?:app|main|index|custom|site|scripts?|bundle|page|home)\b/i.test(shortName(u)) ? 1 : 0);
  return { inline, json, files: [...new Set(files)].sort((a, b) => score(b) - score(a)).slice(0, MAX_FILES) };
}

/**
 * Endereços de dados escritos num script: …/api/…, wp-json, .json, json no endereço ou o servidor "api.…". Os endereços
 * relativos valem a partir da página (como no fetch do navegador). Os mais prováveis primeiro (com "contempl", "carta"…).
 */
function urlsIn(js, pageUrl) {
  const out = new Map();
  for (const m of String(js || '').matchAll(/(["'`])((?:https?:)?\/\/[^"'`\s<>\\]{3,400}|\/[^"'`\s<>\\]{2,300})\1/g)) {
    const raw = m[2];
    if (raw.includes('${') || raw.includes('{{')) continue;
    const u = resolveUrl(raw, pageUrl);
    if (!u) continue;
    let x;
    try {
      x = new URL(u);
    } catch {
      continue;
    }
    if (THIRD.test(x.hostname) || (ASSET.test(x.pathname) && !/\.json$/i.test(x.pathname))) continue;
    const path = `${x.pathname}${x.search}`;
    const api = /^api\./i.test(x.hostname) || /\/api\/|\/wp-json\/|\/graphql|\/rest\/|\.json(?:$|\?)|[?&](?:format|output)=json|\/json(?:\/|$|\?)/i.test(path);
    if (!api) continue;
    const s = (WORDS.test(path) ? 2 : 0) + (/\/api\//i.test(path) ? 1 : 0);
    if (!out.has(u) || out.get(u) < s) out.set(u, s);
  }
  return [...out.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => u);
}

/**
 * Parâmetro de página que o script usa junto do endereço de dados, quando o endereço vem sem ele (ex.:
 * $.get('/api/cartas', { page: n }) ou url + '&offset=' + n): o primeiro nome de página ou deslocamento escrito perto do
 * endereço. Devolve { name, kind: 'page' | 'offset' } ou null.
 */
function pagingParam(js, url, { page = /^(page|pagina|pag|pg|paged)$/i, offset = /^(offset|start|skip|inicio|from)$/i } = {}) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const text = String(js || '');
  const at = path.length > 1 ? text.indexOf(path) : -1;
  if (at < 0) return null;
  const near = text.slice(Math.max(0, at - 200), at + path.length + 400);
  for (const m of near.matchAll(/(?:^|[?&"'`\s{,(])([A-Za-z_]{1,12})["'`]?\s*(?:=|:)/g)) {
    if (page.test(m[1])) return { name: m[1], kind: 'page' };
    if (offset.test(m[1])) return { name: m[1], kind: 'offset' };
  }
  return null;
}

/* ------------------------- Resposta de dados → tabela ------------------------- */

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** A maior lista de itens (objetos) da resposta: { rows, path } ou null. Vale também o objeto de itens ({ "1": {…}, … }). */
function listIn(data) {
  let best = null;
  const take = (rows, path) => {
    if (!best || rows.length > best.rows.length) best = { rows, path };
  };
  const walk = (v, path, depth) => {
    if (v == null || depth > 5) return;
    if (Array.isArray(v)) {
      const objs = v.filter(isObj);
      if (objs.length && objs.length >= v.length * 0.8) return take(objs, path);
      v.slice(0, 50).forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
      return;
    }
    if (!isObj(v)) return;
    const vals = Object.values(v);
    if (vals.length >= 3 && vals.every(isObj)) {
      const a = Object.keys(vals[0]);
      const b = new Set(Object.keys(vals[1]));
      if (a.filter((k) => b.has(k)).length >= 2) take(vals, path);
    }
    for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, depth + 1);
  };
  walk(data, '', 0);
  return best;
}
/** Nome da coluna a partir do nome do campo no JSON: "valor_credito" → "valor credito", "valorCredito" → "valor credito". */
const humanize = (k) => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const plain = (x) => String(x).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Item da resposta em valores de texto: o subcampo de um objeto vira "campo.subcampo"; a lista de valores, um texto só. */
function flatItem(o) {
  const r = {};
  for (const [k, v] of Object.entries(o)) {
    if (v == null) r[k] = '';
    else if (Array.isArray(v)) r[k] = v.filter((x) => x == null || typeof x !== 'object').map((x) => plain(x ?? '')).join(' · ');
    else if (typeof v === 'object') {
      for (const [k2, v2] of Object.entries(v)) if (v2 == null || typeof v2 !== 'object') r[`${k}.${k2}`] = v2 == null ? '' : plain(v2);
    } else r[k] = plain(v);
  }
  return r;
}

/**
 * Resposta de dados (JSON) → tabela HTML: a maior lista de itens da resposta, com uma coluna por campo do item (o nome
 * humanizado no cabeçalho, o original em data-key) e uma linha por item. Devolve { html, count, columns: [{ key, name }],
 * path, letters } ou null (não é JSON ou não tem lista de itens). letters: a lista parece de cartas (valores em reais).
 */
function toTable(text, { max = 2000 } = {}) {
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text.replace(/^\uFEFF/, '')) : text;
  } catch {
    return null;
  }
  const found = listIn(data);
  if (!found) return null;
  const flats = found.rows.slice(0, max).map(flatItem);
  const cols = [];
  const seen = new Set();
  for (const f of flats.slice(0, 200)) {
    for (const k of Object.keys(f)) {
      if (seen.has(k) || cols.length >= 60) continue;
      seen.add(k);
      cols.push({ key: k, name: humanize(k) || k });
    }
  }
  if (!cols.length) return null;
  // Parece lista de cartas: pelo menos 2 campos com números grandes (valores em reais) na maioria dos itens
  const sample = flats.slice(0, 30);
  const moneyCols = cols.filter((c) => {
    const vals = sample.map((f) => f[c.key]).filter(Boolean);
    return vals.length && vals.filter((v) => /\d{3,}|\d[.,]\d{3}/.test(v)).length >= vals.length * 0.5;
  }).length;
  const head = cols.map((c) => `<th data-key="${esc(c.key)}">${esc(c.name)}</th>`).join('');
  const body = flats.map((f) => `<tr>${cols.map((c) => `<td>${esc(String(f[c.key] ?? '').slice(0, 500))}</td>`).join('')}</tr>`).join('\n');
  return {
    html: `<table data-fonte-dados="1"><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table>`,
    count: found.rows.length, columns: cols, path: found.path || '(raiz)', letters: moneyCols >= 2,
  };
}

const colOf = (p) => {
  const m = /^(?:td|th|\*)\[(\d+)\]/.exec(String(p || '').trim());
  return m ? Number(m[1]) : null;
};

/**
 * Liga os campos da configuração às colunas da tabela de dados: pelo campo reconhecido na coluna (pelo nome e pelo formato
 * dos valores) e, sem ele, pelo nome da coluna informado no campo. O termo de procura, a expressão e o valor fixo
 * continuam valendo. Os campos reconhecidos que a configuração não tem entram também (menos o link). Sem campos na
 * configuração, valem os reconhecidos. rec: o reconhecimento da tabela de dados (contemplated-tables.recognize);
 * byName(nomes, col, campo): a coluna pelo nome. Devolve { fields, map: [{ key, column, name, how }] }.
 */
function bindFields(conf, rec, names, byName) {
  const fields = {};
  const map = [];
  const recognized = rec && rec.ok ? rec.fields || {} : {};
  // Como cada campo foi reconhecido: pelo nome da coluna ou só pelo formato dos valores (menos seguro)
  const byFormat = new Set(((rec && rec.ok && rec.columns) || []).filter((c) => c.key && c.how === 'formato').map((c) => c.key));
  const keepOf = (f) => Object.fromEntries(['term', 'regex', 'value'].map((x) => [x, f[x]]).filter(([, v]) => v));
  for (const [k, f] of Object.entries(conf || {})) {
    if (!f) continue;
    const keep = keepOf(f);
    if (!f.path && !f.col) {
      if (Object.keys(keep).length) fields[k] = keep;
      map.push({ key: k, column: null, name: '', how: f.term ? 'termo no texto do item' : 'valor fixo' });
      continue;
    }
    // Pelo campo reconhecido pelo nome da coluna; depois pelo nome informado no campo; por fim pelo formato dos valores
    const rn = k === 'link' ? null : colOf(recognized[k]?.path);
    let n = rn && !byFormat.has(k) ? rn : null;
    let how = n ? 'campo reconhecido na coluna' : null;
    if (!n && f.col) {
      n = byName(names, f.col, k);
      if (n) how = 'nome da coluna';
    }
    if (!n && rn) {
      n = rn;
      how = 'formato dos valores';
    }
    if (n) {
      fields[k] = { path: `td[${n}]`, col: names[n - 1], ...keep };
      map.push({ key: k, column: n, name: names[n - 1], how });
    } else {
      if (Object.keys(keep).length) fields[k] = keep;
      map.push({ key: k, column: null, name: '', how: 'sem coluna nos dados' });
    }
  }
  const used = new Set(Object.values(fields).map((f) => colOf(f.path)).filter(Boolean));
  for (const [k, f] of Object.entries(recognized)) {
    const n = colOf(f.path);
    if (fields[k] || k === 'link' || !n || used.has(n)) continue;
    // Só pelo formato, sem a configuração pedir o campo: entra só o crédito e a entrada (obrigatórios)
    if (byFormat.has(k) && !['credito', 'entrada'].includes(k)) continue;
    // As parcelas juntas já trazem o prazo e a parcela (e vice-versa): não duplica a mesma informação
    if (k === 'parcelas' && fields.prazo && fields.parcela) continue;
    fields[k] = { path: `td[${n}]`, col: names[n - 1], ...(f.term ? { term: f.term } : {}) };
    map.push({ key: k, column: n, name: names[n - 1], how: 'reconhecido nos dados' });
  }
  return { fields, map };
}

module.exports = { declared, scriptsOf, urlsIn, pagingParam, toTable, listIn, humanize, bindFields, shortName, MAX_FILES };
