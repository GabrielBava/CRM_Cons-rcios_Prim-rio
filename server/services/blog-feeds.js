'use strict';
/**
 * Blog › Mercado e Blog › Parceiros: coleta de notícias de mercado e dos posts de blogs parceiros.
 *
 * Como coleta (educada e segura):
 *  - lê o RSS/Atom do site (o endereço do feed é descoberto pela página, ou pelos caminhos comuns /feed, /rss…);
 *  - respeita o robots.txt, identifica-se no User-Agent, faz uma requisição por fonte e espera entre as fontes;
 *  - só endereços públicos: bloqueia rede local e endereços internos (inclusive depois do DNS e dos redirecionamentos);
 *  - guarda título, resumo e link. O texto completo só é guardado de parceiro que AUTORIZOU a republicação.
 *
 * Direito autoral (Lei 9.610/98, art. 46): citar trechos curtos com a fonte, para comentar, é permitido; reproduzir
 * a matéria inteira sem autorização não é. Por isso o rascunho criado de um item é um resumo com link ou um texto
 * próprio (escrito com IA, se configurada), sempre com crédito. Republicação integral só de parceiro autorizado e
 * com noindex (orientação do Google para conteúdo sindicado).
 *
 * Mercado: a notícia validada vai para a comunidade do WhatsApp e pode virar post de notícia no blog.
 */
const crypto = require('node:crypto');
const dns = require('node:dns');
const { nowIso, badRequest, notFound } = require('../util');
const { getSetting, setSetting } = require('../db');
const { audit, requireWrite, isManager } = require('../core');
const perms = require('../permissions');
const blog = require('./blog');

const UA = 'VeroCRM-Blog/1.0 (+https://veroconsorciosbr.com.br/blog; leitor de RSS)';
const KINDS = { mercado: 'Mercado', parceiro: 'Blog parceiro' };
const ITEM_STATUS = { nova: 'Nova', validada: 'Validada', aproveitada: 'Virou post', descartada: 'Descartada' };
const AREAS = ['consorcio', 'planejamento', 'seguros', 'investimentos'];
const MAX_BYTES = 3 * 1024 * 1024;
const PER_SOURCE = 30;

/* ------------------------- Texto ------------------------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
/** Conteúdo de um elemento do XML: CDATA (HTML cru) ou texto com entidades. */
function xmlText(raw) {
  if (raw == null) return '';
  const s = String(raw).trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(s);
  return cdata ? cdata[1] : decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
}
function stripTags(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<(script|style|noscript|iframe)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}
const cut = (s, n) => {
  const t = String(s || '').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** HTML simples → Markdown (republicação autorizada): parágrafos, títulos, listas, links, negrito e itálico. */
function htmlToMarkdown(html) {
  let s = String(html || '')
    .replace(/<(script|style|noscript|iframe|form|figure|svg)[\s\S]*?<\/\1>/gi, '')
    .replace(/<img[^>]*>/gi, '');
  s = s
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n\n${'#'.repeat(Math.max(2, Math.min(4, Number(n))))} ${stripTags(t)}\n\n`)
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, (m, t, x) => `**${stripTags(x)}**`)
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, (m, t, x) => `*${stripTags(x)}*`)
    .replace(/<a [^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, t) => `[${stripTags(t)}](${decodeEntities(href)})`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m, t) => `\n- ${t.replace(/<[^>]+>/g, '').trim()}`)
    .replace(/<\/(ul|ol)>/gi, '\n\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, t) => `\n\n> ${stripTags(t)}\n\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ------------------------- Tema ------------------------- */

const AREA_WORDS = {
  consorcio: ['consorcio', 'consorcios', 'carta de credito', 'cartas de credito', 'contemplac\\w*', 'contemplad\\w*', 'lances?', 'administradoras? de consorcio', 'abac', 'assembleias?'],
  planejamento: ['planejamento financeiro', 'orcamento', 'endividad\\w*', 'dividas?', 'aposentadoria', 'reserva de emergencia', 'educacao financeira', 'financas pessoais', 'imposto de renda', 'financiamentos?', 'credito imobiliario', 'inadimplencia'],
  seguros: ['seguros?', 'seguradoras?', 'susep', 'apolices?', 'sinistros?', 'previdencia privada', 'resseguro\\w*'],
  investimentos: ['investimentos?', 'investir', 'investidor\\w*', 'tesouro direto', 'cdb', 'lci', 'lca', 'renda fixa', 'renda variavel', 'acoes', 'bolsa', 'ibovespa', 'fundos?', 'fiis?', 'dividendos?', 'selic', 'copom', 'juros', 'dolar', 'poupanca', 'cdi', 'ipca', 'inflacao'],
};
const AREA_RE = Object.fromEntries(Object.entries(AREA_WORDS).map(([a, words]) => [a, words.map((w) => new RegExp(`\\b${w}\\b`, 'g'))]));

/** Consórcio, planejamento, seguros ou investimentos (título pesa 3×). Sem nenhuma palavra: "outros". */
function classify(title, summary = '') {
  const t = norm(title);
  const s = norm(summary);
  let best = 'outros';
  let bestScore = 0;
  for (const a of AREAS) {
    let score = 0;
    for (const re of AREA_RE[a]) score += (t.match(re) || []).length * 3 + (s.match(re) || []).length;
    // Consórcio é o foco: desempata a favor dele
    if (score > bestScore || (score === bestScore && score > 0 && a === 'consorcio')) {
      best = a;
      bestScore = score;
    }
  }
  return best;
}

/* ------------------------- Rede ------------------------- */

const PRIVATE_V4 = /^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/;
const isPrivateIp = (ip) => PRIVATE_V4.test(ip) || /^(::1?|f[cd][0-9a-f]{2}:|fe80:|::ffff:(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\.)/i.test(ip);

async function assertPublic(urlStr) {
  const checked = require('./contemplated-collect').checkUrl(urlStr, 'Endereço');
  if (process.env.CONT_ALLOW_LOCAL === '1') return checked;
  const host = new URL(checked).hostname.replace(/^\[|\]$/g, '');
  const addrs = await dns.promises.lookup(host, { all: true }).catch(() => {
    throw badRequest(`Não encontrei o site ${host}. Confira o endereço.`);
  });
  if (addrs.some((a) => isPrivateIp(a.address))) throw badRequest('Endereço que aponta para a rede interna não é permitido.');
  return checked;
}

/** GET de página pública com limite de tamanho, tempo e redirecionamentos conferidos. */
async function fetchText(urlStr, { accept = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', timeout = 15000 } = {}) {
  let url = await assertPublic(urlStr);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'pt-BR,pt;q=0.9' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeout),
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw badRequest('O site redirecionou sem informar o destino.');
      url = await assertPublic(new URL(loc, url).toString());
      continue;
    }
    if (!res.ok) throw badRequest(`O site respondeu ${res.status} para ${new URL(url).pathname}.`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) throw badRequest('Resposta grande demais (mais de 3 MB).');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw badRequest('Resposta grande demais (mais de 3 MB).');
    const type = res.headers.get('content-type') || '';
    const charset = /charset=([\w-]+)/i.exec(type)?.[1]?.toLowerCase();
    let text;
    try {
      text = new TextDecoder(charset && charset !== 'utf8' ? charset : 'utf-8').decode(buf);
    } catch {
      text = buf.toString('utf8');
    }
    return { url, status: res.status, type, text };
  }
  throw badRequest('Redirecionamentos demais.');
}

/** robots.txt: as regras de "User-agent: *" (e as nossas, se houver). Na dúvida (sem arquivo), permite. */
async function robotsAllows(urlStr, cache) {
  const u = new URL(urlStr);
  const key = u.origin;
  if (!cache.has(key)) {
    let rules = [];
    try {
      const { text } = await fetchText(`${u.origin}/robots.txt`, { accept: 'text/plain', timeout: 8000 });
      rules = parseRobots(text);
    } catch {
      rules = [];
    }
    cache.set(key, rules);
  }
  const path = u.pathname + u.search;
  let verdict = { allow: true, len: -1 };
  for (const r of cache.get(key)) {
    if (r.path && path.startsWith(r.path) && r.path.length > verdict.len) verdict = { allow: r.allow, len: r.path.length };
  }
  return verdict.allow;
}
function parseRobots(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(#.*)?$/i.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase();
    if (field === 'user-agent') {
      if (!lastWasAgent) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(m[2].toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (field === 'allow' || field === 'disallow')) cur.rules.push({ allow: field === 'allow', path: m[2] });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && UA.toLowerCase().includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules).filter((r) => r.allow || r.path);
}

/* ------------------------- Feed ------------------------- */

function tag(block, names) {
  for (const n of names) {
    const re = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i');
    const m = re.exec(block);
    if (m) return m[1];
  }
  return null;
}
function attr(block, tagName, attrName, filter) {
  const re = new RegExp(`<${tagName}\\b([^>]*)/?>`, 'gi');
  let m;
  while ((m = re.exec(block))) {
    const attrs = m[1];
    if (filter && !filter(attrs)) continue;
    const a = new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']+)["']`, 'i').exec(attrs);
    if (a) return decodeEntities(a[1]);
  }
  return null;
}
function isoDate(s) {
  const d = new Date(String(s || '').trim());
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** RSS 2.0, RSS 1.0 (RDF) e Atom → [{ title, url, summary, content_html, image_url, author, published_at }] */
function parseFeed(xml, baseUrl) {
  const text = String(xml || '');
  const atom = /<feed[\s>]/i.test(text) && !/<rss[\s>]/i.test(text);
  const blocks = text.match(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) || [];
  return blocks.map((b) => {
    const title = stripTags(xmlText(tag(b, ['title'])));
    let link = atom ? attr(b, 'link', 'href', (a) => !/rel\s*=\s*["'](?!alternate)/i.test(a)) : xmlText(tag(b, ['link'])) || attr(b, 'link', 'href');
    if (!link) link = xmlText(tag(b, ['guid', 'id']));
    let url = null;
    try {
      url = new URL(String(link || '').trim(), baseUrl).toString();
    } catch {
      url = null;
    }
    const contentHtml = xmlText(tag(b, ['content:encoded', 'content']));
    const summaryHtml = xmlText(tag(b, ['description', 'summary']));
    const image =
      attr(b, 'media:content', 'url', (a) => !/medium\s*=\s*["'](?!image)/i.test(a)) ||
      attr(b, 'media:thumbnail', 'url') ||
      attr(b, 'enclosure', 'url', (a) => /type\s*=\s*["']image\//i.test(a)) ||
      /<img[^>]+src=["'](https?:[^"']+)["']/i.exec(contentHtml || summaryHtml || '')?.[1] ||
      null;
    return {
      title: cut(title, 300),
      url,
      summary: cut(stripTags(summaryHtml || contentHtml), 600),
      content_html: contentHtml || null,
      image_url: image,
      author: cut(stripTags(xmlText(tag(b, ['dc:creator', 'name', 'author']))), 120) || null,
      published_at: isoDate(xmlText(tag(b, ['pubDate', 'published', 'dc:date', 'updated']))),
    };
  }).filter((i) => i.title && i.url && /^https?:/.test(i.url));
}

const looksLikeFeed = (text) => /<(rss|feed|rdf:RDF)[\s>]/i.test(String(text).slice(0, 2000));

/** Endereço do feed a partir do site: <link rel="alternate">, depois /feed, /rss, /feed.xml… */
async function discoverFeed(siteUrl) {
  const page = await fetchText(siteUrl);
  if (looksLikeFeed(page.text)) return page.url;
  const links = [...page.text.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  for (const l of links) {
    if (/rel\s*=\s*["']?alternate/i.test(l) && /type\s*=\s*["']application\/(rss|atom)\+xml/i.test(l)) {
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(l)?.[1];
      if (href) return new URL(decodeEntities(href), page.url).toString();
    }
  }
  const base = new URL(page.url);
  const candidates = ['feed/', 'feed', 'rss', 'rss.xml', 'feed.xml', 'atom.xml', 'index.xml'];
  for (const c of candidates) {
    const u = new URL(c, base.pathname.endsWith('/') ? base : new URL(`${base.pathname}/`, base)).toString();
    try {
      const r = await fetchText(u, { accept: 'application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5', timeout: 10000 });
      if (looksLikeFeed(r.text)) return r.url;
    } catch {
      /* próximo */
    }
  }
  throw badRequest('Não encontrei o RSS deste site. Informe o endereço do feed (costuma ser /feed ou /rss).');
}

/** Endereço sem UTMs e sem âncora: o mesmo link não entra duas vezes. */
function canonicalUrl(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(k)) x.searchParams.delete(k);
    x.pathname = x.pathname.replace(/\/+$/, '') || '/';
    return x.toString();
  } catch {
    return String(u || '');
  }
}
const urlHash = (u) => crypto.createHash('sha256').update(canonicalUrl(u)).digest('hex').slice(0, 32);

/* ------------------------- Permissões ------------------------- */

function requireBlog(user) {
  perms.requireModule(user, 'blog');
}
function requireEditor(user) {
  requireBlog(user);
  requireWrite(user);
}
function requireManagerBlog(user) {
  requireEditor(user);
  if (!isManager(user)) throw require('../util').forbidden('Só o administrador ou o líder cadastra fontes de coleta.');
}

/* ------------------------- Fontes ------------------------- */

const parseJson = (s, fb) => {
  try {
    return JSON.parse(s) ?? fb;
  } catch {
    return fb;
  }
};
const publicSource = (s) => ({ ...s, areas: parseJson(s.areas, []), authorized: !!s.authorized, active: !!s.active });

function listSources(db, user, kind) {
  requireBlog(user);
  const where = KINDS[kind] ? 'WHERE s.kind = ?' : '';
  const rows = db
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM blog_feed_items i WHERE i.source_id = s.id) AS items,
        (SELECT COUNT(*) FROM blog_feed_items i WHERE i.source_id = s.id AND i.status = 'nova') AS new_items
       FROM blog_sources s ${where} ORDER BY s.active DESC, s.name`,
    )
    .all(...(where ? [kind] : []));
  return rows.map(publicSource);
}

function saveSource(db, user, body = {}) {
  requireManagerBlog(user);
  const kind = KINDS[body.kind] ? body.kind : null;
  if (!kind) throw badRequest('Escolha se a fonte é de Mercado ou um Blog parceiro.');
  const name = String(body.name || '').trim().slice(0, 100);
  if (name.length < 2) throw badRequest('Dê um nome para a fonte.');
  const check = (u, label) => (u ? require('./contemplated-collect').checkUrl(u, label) : null);
  const site = check(String(body.site_url || '').trim(), 'Site');
  const feed = check(String(body.feed_url || '').trim(), 'Feed (RSS)');
  if (!site && !feed) throw badRequest('Informe o site ou o endereço do RSS.');
  const areas = (Array.isArray(body.areas) ? body.areas : []).filter((a) => AREAS.includes(a));
  const row = {
    kind,
    name,
    site_url: site,
    feed_url: feed,
    areas: JSON.stringify([...new Set(areas)]),
    keywords: String(body.keywords || '').trim().slice(0, 400) || null,
    authorized: kind === 'parceiro' && body.authorized ? 1 : 0,
    active: body.active === false ? 0 : 1,
  };
  const now = nowIso();
  if (body.id) {
    const cur = db.prepare('SELECT * FROM blog_sources WHERE id = ?').get(Number(body.id));
    if (!cur) throw notFound('Fonte não encontrada.');
    const cols = Object.keys(row);
    db.prepare(`UPDATE blog_sources SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((c) => row[c]), now, cur.id);
    audit(db, user, 'blog_source', cur.id, 'alterada', { nome: name, autorizado: !!row.authorized });
    return { id: cur.id };
  }
  const cols = Object.keys(row);
  const r = db.prepare(`INSERT INTO blog_sources (${cols.join(', ')}, created_by, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?, ?)`).run(...cols.map((c) => row[c]), user.id, now, now);
  audit(db, user, 'blog_source', Number(r.lastInsertRowid), 'criada', { nome: name, tipo: kind });
  return { id: Number(r.lastInsertRowid) };
}

function removeSource(db, user, id) {
  requireManagerBlog(user);
  const cur = db.prepare('SELECT * FROM blog_sources WHERE id = ?').get(Number(id));
  if (!cur) throw notFound('Fonte não encontrada.');
  // Itens já coletados ficam (com o histórico), só perdem a ligação com a fonte
  db.prepare('UPDATE blog_feed_items SET source_id = NULL WHERE source_id = ?').run(cur.id);
  db.prepare('DELETE FROM blog_sources WHERE id = ?').run(cur.id);
  audit(db, user, 'blog_source', cur.id, 'excluida', { nome: cur.name });
  return { ok: true };
}

/* ------------------------- Coleta ------------------------- */

function matchesFilters(source, item) {
  const areas = parseJson(source.areas, []);
  if (areas.length && !areas.includes(item.area)) return false;
  const words = String(source.keywords || '')
    .split(',')
    .map((w) => norm(w).trim())
    .filter(Boolean);
  if (words.length) {
    const text = norm(`${item.title} ${item.summary}`);
    if (!words.some((w) => text.includes(w))) return false;
  }
  return true;
}

/** Coleta uma fonte: descobre o feed (1ª vez), confere o robots.txt, lê os itens e guarda os novos. */
async function collectSource(db, source, robotsCache = new Map()) {
  const now = nowIso();
  const finish = (status, error, added = 0) => {
    db.prepare('UPDATE blog_sources SET last_run_at = ?, last_status = ?, last_error = ?, last_new = ?, updated_at = ? WHERE id = ?').run(now, status, error, added, now, source.id);
    return { id: source.id, name: source.name, status, error, added };
  };
  try {
    let feedUrl = source.feed_url;
    if (!feedUrl) {
      feedUrl = await discoverFeed(source.site_url);
      db.prepare('UPDATE blog_sources SET feed_url = ? WHERE id = ?').run(feedUrl, source.id);
    }
    if (!(await robotsAllows(feedUrl, robotsCache))) return finish('bloqueado', 'O robots.txt do site não permite ler este endereço. A coleta desta fonte foi pulada.');
    const { text, url } = await fetchText(feedUrl, { accept: 'application/rss+xml,application/atom+xml,application/xml;q=0.9,text/xml;q=0.8,*/*;q=0.5' });
    if (!looksLikeFeed(text)) return finish('erro', 'O endereço não devolveu um RSS/Atom. Confira o feed da fonte.');
    const items = parseFeed(text, url)
      .sort((a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')))
      .slice(0, PER_SOURCE);
    const keepContent = source.kind === 'parceiro' && source.authorized;
    let added = 0;
    const ins = db.prepare(
      `INSERT INTO blog_feed_items (source_id, kind, url, url_hash, title, summary, content_html, image_url, author, published_at, collected_at, area, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nova')`,
    );
    for (const it of items) {
      it.area = classify(it.title, it.summary);
      if (!matchesFilters(source, it)) continue;
      const hash = urlHash(it.url);
      if (db.prepare('SELECT 1 FROM blog_feed_items WHERE url_hash = ?').get(hash)) continue;
      ins.run(source.id, source.kind, canonicalUrl(it.url), hash, it.title, it.summary || null, keepContent && it.content_html ? it.content_html.slice(0, 150_000) : null, it.image_url, it.author, it.published_at, now, it.area);
      added++;
    }
    return finish('ok', null, added);
  } catch (e) {
    return finish('erro', String(e.message || e).slice(0, 300));
  }
}

/**
 * Coleta das fontes ativas (todas ou de um tipo), uma de cada vez, com pausa entre elas.
 * Para antes do limite de tempo das funções sem servidor (o que faltar vai na próxima rodada).
 */
async function collect(db, { kind, sourceId, budgetMs = 40000, pauseMs = 800 } = {}) {
  const start = Date.now();
  const where = ['active = 1'];
  const args = [];
  if (KINDS[kind]) {
    where.push('kind = ?');
    args.push(kind);
  }
  if (sourceId) {
    where.push('id = ?');
    args.push(Number(sourceId));
  }
  const sources = db.prepare(`SELECT * FROM blog_sources WHERE ${where.join(' AND ')} ORDER BY COALESCE(last_run_at, '') ASC`).all(...args);
  const robots = new Map();
  const results = [];
  for (const s of sources) {
    if (Date.now() - start > budgetMs) break;
    results.push(await collectSource(db, s, robots));
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs + Math.floor(Math.random() * pauseMs)));
  }
  setSetting(db, 'blog_ultima_coleta', nowIso());
  return { results, pending: sources.length - results.length, added: results.reduce((a, r) => a + (r.added || 0), 0) };
}

/** Botão "Coletar agora". */
async function collectNow(db, user, body = {}) {
  requireEditor(user);
  const r = await collect(db, { kind: body.kind, sourceId: body.source_id });
  audit(db, user, 'blog_source', body.source_id || null, 'coleta_manual', { tipo: body.kind || 'todas', novos: r.added });
  return r;
}

/** Rotina (a cada hora): coleta se a última rodada foi há mais tempo que o intervalo configurado. */
async function cronTick(db, { budgetMs = 20000 } = {}) {
  const cfg = blog.config(db).coleta;
  if (!cfg.ativa) return { skipped: 'desativada' };
  const last = getSetting(db, 'blog_ultima_coleta');
  if (last && Date.now() - new Date(last).getTime() < cfg.intervalo_horas * 3600_000 - 60_000) return { skipped: 'cedo' };
  if (!db.prepare('SELECT 1 FROM blog_sources WHERE active = 1').get()) return { skipped: 'sem_fontes' };
  return collect(db, { budgetMs });
}

/* ------------------------- Itens ------------------------- */

function publicItem(r) {
  return {
    id: r.id, kind: r.kind, source_id: r.source_id, source_name: r.source_name || (r.manual ? 'Adicionado à mão' : null), source_authorized: !!r.source_authorized,
    url: r.url, title: r.title, summary: r.summary || '', has_content: !!r.content_html, image_url: r.image_url, author: r.author,
    published_at: r.published_at, collected_at: r.collected_at, area: r.area || 'outros', status: r.status, notes: r.notes || '', manual: !!r.manual,
    community_sent_at: r.community_sent_at, community_sent_by_name: r.community_sent_by_name || null,
    post_id: r.post_id, post_status: r.post_status || null, post_slug: r.post_slug || null,
    reviewed_by_name: r.reviewed_by_name || null, reviewed_at: r.reviewed_at,
  };
}
const ITEM_SELECT = `SELECT i.*, s.name AS source_name, s.authorized AS source_authorized, p.status AS post_status, p.slug AS post_slug,
  cu.name AS community_sent_by_name, ru.name AS reviewed_by_name
  FROM blog_feed_items i LEFT JOIN blog_sources s ON s.id = i.source_id LEFT JOIN blog_posts p ON p.id = i.post_id
  LEFT JOIN users cu ON cu.id = i.community_sent_by LEFT JOIN users ru ON ru.id = i.reviewed_by`;

function loadItem(db, id) {
  const r = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(Number(id));
  if (!r) throw notFound('Item não encontrado.');
  return r;
}

function listItems(db, user, query = {}) {
  requireBlog(user);
  const kind = KINDS[query.tipo] ? query.tipo : 'mercado';
  const where = ['i.kind = ?'];
  const args = [kind];
  if (ITEM_STATUS[query.status]) {
    where.push('i.status = ?');
    args.push(query.status);
  } else if (query.status !== 'todos') where.push("i.status IN ('nova','validada')");
  if ([...AREAS, 'outros'].includes(query.area)) {
    where.push('i.area = ?');
    args.push(query.area);
  }
  if (query.fonte) {
    where.push('i.source_id = ?');
    args.push(Number(query.fonte));
  }
  if (query.q) {
    where.push('(i.title LIKE ? OR i.summary LIKE ?)');
    const q = `%${String(query.q).slice(0, 80)}%`;
    args.push(q, q);
  }
  const page = Math.max(1, Number(query.pagina) || 1);
  const per = 30;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM blog_feed_items i WHERE ${where.join(' AND ')}`).get(...args).n;
  const rows = db.prepare(`${ITEM_SELECT} WHERE ${where.join(' AND ')} ORDER BY COALESCE(i.published_at, i.collected_at) DESC, i.id DESC LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);
  const counts = Object.fromEntries(Object.keys(ITEM_STATUS).map((s) => [s, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM blog_feed_items WHERE kind = ? GROUP BY status').all(kind)) counts[r.status] = Number(r.n);
  return {
    kind, items: rows.map(publicItem), total: Number(total), page, pages: Math.max(1, Math.ceil(total / per)), counts,
    sources: listSources(db, user, kind), last_collection: getSetting(db, 'blog_ultima_coleta') || null, status: ITEM_STATUS,
  };
}

/** Notícia que a equipe achou: cola o link (o CRM busca título e resumo da página) ou escreve à mão. */
async function addItem(db, user, body = {}) {
  requireEditor(user);
  const kind = KINDS[body.kind] ? body.kind : 'mercado';
  const url = require('./contemplated-collect').checkUrl(String(body.url || '').trim(), 'Link da notícia');
  let title = String(body.title || '').trim().slice(0, 300);
  let summary = String(body.summary || '').trim().slice(0, 1200);
  let image = null;
  if (!title || !summary) {
    try {
      const { text } = await fetchText(url);
      const meta = (p) => {
        const re = new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*>`, 'i');
        const tagStr = re.exec(text)?.[0];
        return tagStr ? decodeEntities(/content=["']([^"']*)["']/i.exec(tagStr)?.[1] || '').trim() : '';
      };
      title ||= cut(meta('og:title') || stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] || ''), 300);
      summary ||= cut(meta('og:description') || meta('description'), 600);
      image = meta('og:image') || null;
    } catch (e) {
      if (!title) throw badRequest(`Não consegui ler a página (${e.message}). Escreva o título à mão.`);
    }
  }
  if (!title) throw badRequest('Escreva o título da notícia.');
  const hash = urlHash(url);
  const dup = db.prepare('SELECT id FROM blog_feed_items WHERE url_hash = ?').get(hash);
  if (dup) return { id: dup.id, duplicate: true };
  const r = db
    .prepare(
      `INSERT INTO blog_feed_items (source_id, kind, url, url_hash, title, summary, image_url, collected_at, area, status, manual, notes, created_by)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'nova', 1, ?, ?)`,
    )
    .run(kind, canonicalUrl(url), hash, title, summary || null, image && /^https?:/.test(image) ? image : null, nowIso(), classify(title, summary), String(body.notes || '').trim().slice(0, 1000) || null, user.id);
  audit(db, user, 'blog_item', Number(r.lastInsertRowid), 'adicionado', { titulo: title });
  return { id: Number(r.lastInsertRowid) };
}

/** Validar, descartar, voltar para nova, trocar o tema ou anotar. */
function updateItem(db, user, id, body = {}) {
  requireEditor(user);
  const cur = loadItem(db, id);
  const fields = {};
  if (body.status !== undefined) {
    if (!['nova', 'validada', 'descartada'].includes(body.status)) throw badRequest('Situação inválida.');
    fields.status = body.status;
    fields.reviewed_by = user.id;
    fields.reviewed_at = nowIso();
  }
  if (body.area !== undefined) {
    if (![...AREAS, 'outros'].includes(body.area)) throw badRequest('Tema inválido.');
    fields.area = body.area;
  }
  if (body.notes !== undefined) fields.notes = String(body.notes || '').trim().slice(0, 1000) || null;
  if (body.title !== undefined && String(body.title).trim()) fields.title = String(body.title).trim().slice(0, 300);
  if (body.summary !== undefined) fields.summary = String(body.summary || '').trim().slice(0, 1200) || null;
  const cols = Object.keys(fields);
  if (!cols.length) return publicItem(cur);
  db.prepare(`UPDATE blog_feed_items SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => fields[c]), cur.id);
  if (fields.status) audit(db, user, 'blog_item', cur.id, `item_${fields.status}`, { titulo: cur.title });
  return publicItem(loadItem(db, cur.id));
}

/* ------------------------- Rascunho a partir do item ------------------------- */

function uniqueSlug(db, base) {
  let s = blog.slugify(base) || 'post';
  if (blog.RESERVED.has(s)) s = `${s}-post`;
  const taken = (x) => db.prepare('SELECT 1 FROM blog_posts WHERE slug = ? OR old_slugs LIKE ?').get(x, `%"${x}"%`) || blog.catalog(db).categories.some((c) => c.slug === x);
  if (!taken(s)) return s;
  for (let i = 2; i < 100; i++) if (!taken(`${s}-${i}`)) return `${s}-${i}`;
  return `${s}-${Date.now().toString(36)}`;
}

const AI_SYSTEM = `Você é redator do Blog da Vero Consórcios (consórcio, planejamento financeiro, seguros e investimentos).
Escreva em português do Brasil, com linguagem clara e próxima, para quem está decidindo sobre o próprio dinheiro.
Regras:
- Texto ORIGINAL: use a matéria de referência só como base factual. Não copie frases nem a estrutura dela.
- Nunca prometa contemplação, prazo, rentabilidade ou resultado. Consórcio não tem data garantida de contemplação.
- Não invente números, datas ou falas. Se a referência não traz um dado, não o crie.
- Explique o que a notícia muda para o leitor e termine com um próximo passo prático.
- Markdown: subtítulos com "## ", parágrafos curtos, listas quando ajudarem. Sem título principal (#) no corpo.
Responda APENAS com um JSON válido, sem texto fora dele: {"title": "...", "excerpt": "até 200 caracteres", "quick_answer": "resposta direta em até 3 frases", "body_md": "...", "tags": ["até 6 palavras-chave"]}`;

async function aiDraft(db, item, source) {
  const llm = require('./llm');
  const cfg = blog.config(db).ia;
  const provider = cfg.provider || (llm.availability(db, 'claude').ok ? 'claude' : llm.availability(db, 'gemini').ok ? 'gemini' : null);
  if (!provider || !llm.availability(db, provider).ok) throw badRequest('A IA não está configurada. Configure o Claude ou o Gemini em Integrações › IA generativa, ou crie o rascunho com resumo e link.');
  const reference = item.content_html && source?.authorized ? stripTags(item.content_html).slice(0, 12000) : item.summary || '';
  const news = item.kind === 'mercado';
  const prompt = [
    `Tipo: ${news ? 'notícia de mercado comentada (300 a 500 palavras)' : 'artigo do blog (600 a 900 palavras)'}`,
    `Tema: ${item.area || 'outros'}`,
    `Título da referência: ${item.title}`,
    `Fonte: ${source?.name || 'site'} — ${item.url}`,
    `Conteúdo da referência:\n${reference || '(só o título)'}`,
  ].join('\n');
  const r = await llm.run(db, { provider, model: cfg.model || undefined, system: AI_SYSTEM, messages: [{ role: 'user', content: prompt }], maxTokens: 4000 });
  const raw = String(r.text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  let out;
  try {
    out = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  } catch {
    throw badRequest('A IA não devolveu o texto no formato esperado. Tente de novo ou crie com resumo e link.');
  }
  if (!out || typeof out.body_md !== 'string' || out.body_md.length < 200) throw badRequest('A IA devolveu um texto curto demais. Tente de novo.');
  return out;
}

/**
 * Cria o rascunho do post a partir do item coletado:
 *  - resumo: resumo + link + espaço para a análise da Vero (padrão);
 *  - ia: texto próprio escrito pela IA, com crédito à fonte;
 *  - republicar: texto integral do parceiro que autorizou (com noindex e crédito).
 */
async function createDraft(db, user, id, body = {}) {
  requireEditor(user);
  const item = loadItem(db, id);
  if (item.post_id) {
    const p = db.prepare('SELECT id FROM blog_posts WHERE id = ?').get(item.post_id);
    if (p) return { post_id: p.id, existing: true };
  }
  const source = item.source_id ? db.prepare('SELECT * FROM blog_sources WHERE id = ?').get(item.source_id) : null;
  const mode = ['resumo', 'ia', 'republicar'].includes(body.mode) ? body.mode : 'resumo';
  const sourceName = source?.name || new URL(item.url).hostname.replace(/^www\./, '');
  const news = item.kind === 'mercado';
  const credit = `*Fonte: [${sourceName}](${item.url}).*`;
  let draft;
  if (mode === 'republicar') {
    if (!source?.authorized || !item.content_html) throw badRequest('Republicar na íntegra só vale para blog parceiro que autorizou (marque "Autorizou republicar" na fonte e colete de novo).');
    draft = {
      title: item.title,
      excerpt: item.summary,
      body_md: `${htmlToMarkdown(item.content_html)}\n\n*Publicado originalmente em [${sourceName}](${item.url}) e reproduzido com autorização.*`,
      noindex: true,
    };
  } else if (mode === 'ia') {
    const ai = await aiDraft(db, item, source);
    draft = { title: String(ai.title || item.title).slice(0, 160), excerpt: ai.excerpt, quick_answer: ai.quick_answer, tags: Array.isArray(ai.tags) ? ai.tags : [], body_md: `${ai.body_md.trim()}\n\n${credit}` };
  } else {
    draft = {
      title: item.title,
      excerpt: item.summary,
      body_md: [
        `> ${news ? 'Notícia' : 'Conteúdo'} de **${sourceName}**: [${item.title}](${item.url})`,
        item.summary ? `${item.summary}` : '',
        '## O que isso muda para você',
        '_Escreva aqui a análise da Vero: o que a notícia significa para quem tem ou pensa em ter consórcio, seguro ou investimentos — e o próximo passo prático._',
        credit,
      ]
        .filter(Boolean)
        .join('\n\n'),
    };
  }
  const category = blog.AREA_CATEGORY[item.area] && blog.catalog(db).categories.some((c) => c.slug === blog.AREA_CATEGORY[item.area]) ? blog.AREA_CATEGORY[item.area] : news ? 'mercado-e-indicadores' : 'guia';
  const saved = blog.savePost(db, user, {
    ...draft,
    slug: uniqueSlug(db, draft.title),
    category: blog.catalog(db).categories.some((c) => c.slug === category) ? category : blog.catalog(db).categories[0].slug,
    kind: news ? 'noticia' : 'artigo',
    origin: item.kind,
    source_name: sourceName,
    source_url: item.url,
    feed_item_id: item.id,
    tags: draft.tags || [],
  });
  db.prepare("UPDATE blog_feed_items SET post_id = ?, status = CASE WHEN status = 'nova' THEN 'validada' ELSE status END, reviewed_by = COALESCE(reviewed_by, ?), reviewed_at = COALESCE(reviewed_at, ?) WHERE id = ?").run(saved.id, user.id, nowIso(), item.id);
  audit(db, user, 'blog_item', item.id, 'rascunho_criado', { titulo: item.title, modo: mode, post: saved.slug });
  return { post_id: saved.id, slug: saved.slug };
}

/* ------------------------- Comunidade (WhatsApp) ------------------------- */

function communityText(db, item) {
  const tpl = blog.config(db).comunidade.modelo;
  const post = item.post_id ? db.prepare("SELECT slug, status FROM blog_posts WHERE id = ?").get(item.post_id) : null;
  const link = post?.status === 'publicado' ? blog.postUrl(db, post.slug) : item.url;
  const source = item.source_name || (() => {
    try {
      return new URL(item.url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  return String(tpl)
    .replace(/\{titulo\}/g, item.title)
    .replace(/\{resumo\}/g, cut(item.summary || '', 700))
    .replace(/\{link\}/g, link)
    .replace(/\{fonte\}/g, source)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function communityPreview(db, user, id) {
  requireBlog(user);
  const item = loadItem(db, id);
  const target = blog.communityTarget(db);
  return { text: communityText(db, item), configured: !!(target.instance_id && target.group_jid), group: target.group_name || null, sent_at: item.community_sent_at };
}

async function sendCommunity(db, user, id, body = {}) {
  requireEditor(user);
  const item = loadItem(db, id);
  if (item.status === 'descartada') throw badRequest('Item descartado: valide antes de enviar.');
  const text = String(body.text || communityText(db, item)).trim();
  if (text.length < 10) throw badRequest('Escreva a mensagem para a comunidade.');
  if (text.length > 4000) throw badRequest('Mensagem longa demais para o WhatsApp (máximo de 4.000 caracteres).');
  const target = blog.communityTarget(db);
  if (!target.instance_id || !target.group_jid) {
    return { sent: false, reason: 'A comunidade não está configurada. O administrador escolhe o número e o grupo em Blog › Configuração (ou usa o da Contemplada).', text };
  }
  let r;
  try {
    r = await require('./walite').sendToChat(db, Number(target.instance_id), target.group_jid, text);
  } catch (e) {
    return { sent: false, reason: e.message, text };
  }
  db.prepare("UPDATE blog_feed_items SET community_sent_at = ?, community_sent_by = ?, status = CASE WHEN status = 'nova' THEN 'validada' ELSE status END WHERE id = ?").run(nowIso(), user.id, item.id);
  audit(db, user, 'blog_item', item.id, 'enviado_comunidade', { titulo: item.title, grupo: target.group_name || target.group_jid, simulado: !!r?.simulated });
  return { sent: true, simulated: !!r?.simulated, group: target.group_name || target.group_jid };
}

module.exports = {
  KINDS, ITEM_STATUS, AREAS, UA,
  decodeEntities, stripTags, htmlToMarkdown, classify, parseFeed, parseRobots, canonicalUrl, discoverFeed,
  listSources, saveSource, removeSource, collect, collectSource, collectNow, cronTick,
  listItems, addItem, updateItem, createDraft, communityPreview, sendCommunity,
};
