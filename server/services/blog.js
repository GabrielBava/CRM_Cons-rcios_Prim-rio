'use strict';
/**
 * Blog (veroconsorciosbr.com.br/blog) dentro do CRM — uma guia só para:
 *  - escrever, revisar, agendar, publicar e despublicar os posts (com capa, SEO e o botão para a LP);
 *  - ver o que foi e o que não foi publicado, o que teve acesso e o que não teve, curtidas,
 *    compartilhamentos, cliques no botão da LP e os leads que cada post trouxe para o CRM.
 *
 * O blog é outro sistema (Node, no mesmo domínio das LPs, na pasta /blog). Ele conversa com o CRM
 * pela integração "blog" (token próprio):
 *  - GET  /api/integracoes/blog/conteudo     → posts publicados, endereços antigos e LPs (o blog guarda em cache);
 *  - GET  /api/integracoes/blog/midia/:id    → capas enviadas no CRM;
 *  - POST /api/integracoes/blog/sincronizar  → números do dia por post, curtidas, categorias e posts que ainda estão em arquivo;
 *  - POST /api/integracoes/blog/leads        → leads dos formulários do blog (entram como os da API de leads, origem Blog).
 *
 * Leads por post: o botão do post leva à LP com utm_source=blog e utm_campaign=<slug>; o lead que a LP manda ao CRM
 * guarda essas UTMs na origem do contato. Os formulários do próprio blog mandam as mesmas UTMs.
 */
const crypto = require('node:crypto');
const { nowIso, badRequest, notFound, forbidden, conflict } = require('../util');
const { getSetting, setSetting, tx } = require('../db');
const { audit, requireWrite, isManager } = require('../core');
const perms = require('../permissions');

const STATUS = { rascunho: 'Rascunho', revisao: 'Em revisão', agendado: 'Agendado', publicado: 'Publicado', arquivado: 'Arquivado' };
const ORIGINS = { proprio: 'Próprio', mercado: 'Notícia de mercado', parceiro: 'Blog parceiro', importado: 'Arquivo do blog' };
const KINDS = { artigo: 'Artigo', noticia: 'Notícia' };

/** Categorias e autores do blog: o blog envia a lista dele a cada sincronização; estes valem até lá. */
const DEFAULT_CATEGORIES = [
  { slug: 'imoveis', label: 'Imóveis' },
  { slug: 'veiculos-e-pesados', label: 'Veículos e Pesados' },
  { slug: 'servicos', label: 'Serviços' },
  { slug: 'consorcio-como-investimento', label: 'Consórcio como Investimento' },
  { slug: 'mercado-e-indicadores', label: 'Mercado de Consórcio' },
  { slug: 'guia', label: 'Educação Financeira' },
  { slug: 'planejamento-financeiro', label: 'Planejamento Financeiro' },
  { slug: 'seguros-e-protecao', label: 'Seguros e Proteção' },
  { slug: 'investimentos', label: 'Investimentos' },
];
const DEFAULT_AUTHORS = [
  { key: 'redacao', name: 'Redação Vero' },
  { key: 'especialistas', name: 'Especialistas Vero' },
];
/** Tema do item coletado → categoria sugerida para o post. */
const AREA_CATEGORY = { consorcio: 'mercado-e-indicadores', planejamento: 'planejamento-financeiro', seguros: 'seguros-e-protecao', investimentos: 'investimentos' };

/** Endereços do blog que não podem virar slug (o post fica em /blog/<slug>, na altura das páginas e categorias). */
const RESERVED = new Set([
  'api', 'assets', 'fonts', 'img', 'og', 'brand', 'midia', 'ir', 'previa', 'busca', 'contato', 'privacidade', 'materiais',
  'ferramentas', 'mais-vistos', 'mais-consorcio', 'robots.txt', 'sitemap.xml', 'feed.xml', 'llms.txt', 'favicon.ico',
]);

const DEFAULT_CONFIG = {
  site_url: 'https://veroconsorciosbr.com.br/blog',
  comunidade: { instance_id: null, group_jid: '', group_name: '', modelo: '📰 *{titulo}*\n\n{resumo}\n\n🔗 {link}' },
  ia: { provider: '', model: '' },
  coleta: { ativa: true, intervalo_horas: 6 },
};
const MAX_BODY = 200_000;
const MAX_IMAGE = 3 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46], 'image/gif': [0x47, 0x49, 0x46] };

const parseJson = (s, fb) => {
  try {
    const v = typeof s === 'string' ? JSON.parse(s) : s;
    return v ?? fb;
  } catch {
    return fb;
  }
};
const str = (v, max) => {
  const s = v == null ? '' : String(v).trim();
  return max ? s.slice(0, max) : s;
};
const orNull = (v, max) => str(v, max) || null;

/** "Consórcio: como funciona?" → "consorcio-como-funciona" */
function slugify(text) {
  return str(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90)
    .replace(/-+$/g, '');
}

function requireBlog(user) {
  perms.requireModule(user, 'blog');
}
function requireEditor(user) {
  requireBlog(user);
  requireWrite(user);
}
/** Publicar, agendar, despublicar e configurar: administrador ou líder com o módulo. */
function requirePublisher(user) {
  requireEditor(user);
  if (!isManager(user)) throw forbidden('Só o administrador ou o líder publica no blog. Envie o post para revisão.');
}

/* ------------------------- Configuração ------------------------- */

function config(db) {
  const saved = getSetting(db, 'blog') || {};
  return {
    ...DEFAULT_CONFIG,
    ...saved,
    comunidade: { ...DEFAULT_CONFIG.comunidade, ...(saved.comunidade || {}) },
    ia: { ...DEFAULT_CONFIG.ia, ...(saved.ia || {}) },
    coleta: { ...DEFAULT_CONFIG.coleta, ...(saved.coleta || {}) },
  };
}

function catalog(db) {
  const c = getSetting(db, 'blog_catalogo') || {};
  return {
    categories: Array.isArray(c.categories) && c.categories.length ? c.categories : DEFAULT_CATEGORIES,
    authors: Array.isArray(c.authors) && c.authors.length ? c.authors : DEFAULT_AUTHORS,
    tools: Array.isArray(c.tools) ? c.tools : [],
    materials: Array.isArray(c.materials) ? c.materials : [],
    updated_at: c.updated_at || null,
  };
}

const siteUrl = (db) => str(config(db).site_url).replace(/\/+$/, '') || DEFAULT_CONFIG.site_url;
const postUrl = (db, slug) => `${siteUrl(db)}/${slug}`;

/* ------------------------- Posts ------------------------- */

function publicPost(db, r) {
  if (!r) return null;
  return {
    id: r.id,
    slug: r.slug,
    old_slugs: parseJson(r.old_slugs, []),
    title: r.title,
    excerpt: r.excerpt || '',
    quick_answer: r.quick_answer || '',
    body_md: r.body_md || '',
    category: r.category,
    tags: parseJson(r.tags, []),
    author: r.author,
    kind: r.kind,
    origin: r.origin,
    status: r.status,
    source_name: r.source_name || '',
    source_url: r.source_url || '',
    noindex: !!r.noindex,
    featured: !!r.featured,
    seo_title: r.seo_title || '',
    seo_description: r.seo_description || '',
    cover_id: r.cover_id || null,
    cover_url: r.cover_id ? `/api/blog/midia/${r.cover_id}` : null,
    cta: { lp: r.cta_lp || '', title: r.cta_title || '', text: r.cta_text || '', label: r.cta_label || '' },
    tools: parseJson(r.tools, []),
    materials: parseJson(r.materials, []),
    scheduled_at: r.scheduled_at,
    published_at: r.published_at,
    first_published_at: r.first_published_at,
    feed_item_id: r.feed_item_id || null,
    created_at: r.created_at,
    updated_at: r.updated_at,
    created_by_name: r.created_by_name || null,
    updated_by_name: r.updated_by_name || null,
    url: postUrl(db, r.slug),
  };
}

const POST_SELECT = `SELECT p.*, cu.name AS created_by_name, uu.name AS updated_by_name FROM blog_posts p
  LEFT JOIN users cu ON cu.id = p.created_by LEFT JOIN users uu ON uu.id = p.updated_by`;

function loadPost(db, id) {
  const r = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(Number(id));
  if (!r) throw notFound('Post não encontrado.');
  return r;
}

function getPost(db, user, id) {
  requireBlog(user);
  const r = loadPost(db, id);
  return { post: publicPost(db, r), metrics: postMetrics(db, r.slug, r), lps: lpList(db) };
}

function validSlug(db, slug, id) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw badRequest('Endereço (slug) inválido: use letras minúsculas, números e hífens (ex.: consorcio-de-imovel).');
  if (slug.length > 90) throw badRequest('Endereço (slug) longo demais (máximo de 90 caracteres).');
  if (RESERVED.has(slug) || catalog(db).categories.some((c) => c.slug === slug)) throw badRequest(`O endereço "${slug}" é de uma página ou categoria do blog. Escolha outro.`);
  const other = db.prepare('SELECT id FROM blog_posts WHERE (slug = ? OR old_slugs LIKE ?) AND id <> ?').all(slug, `%"${slug}"%`, Number(id) || 0);
  if (other.some((o) => o.id)) throw conflict(`Já existe um post com o endereço "${slug}".`);
  return slug;
}

function listParam(v, max = 12, len = 40) {
  const arr = Array.isArray(v) ? v : str(v).split(',');
  return [...new Set(arr.map((x) => str(x, len).toLowerCase()).filter(Boolean))].slice(0, max);
}

/** Resumo automático (primeiro parágrafo de texto, até 200 caracteres). */
function autoExcerpt(md) {
  const para = String(md || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !/^(#|\||>|-|\*|\d+\.|!\[|```)/.test(p));
  if (!para) return '';
  const text = para.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ');
  return text.length > 200 ? `${text.slice(0, 197).replace(/\s+\S*$/, '')}…` : text;
}

/** Cria ou altera o conteúdo do post (o status muda por postAction). */
function savePost(db, user, input = {}) {
  requireEditor(user);
  const now = nowIso();
  const cur = input.id ? loadPost(db, input.id) : null;
  if (cur && cur.status === 'arquivado') throw badRequest('Post arquivado: restaure antes de editar.');
  // Alteração: o que não veio no pedido continua como está
  const body = cur ? { ...publicPost(db, cur), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } : input;
  const title = str(body.title, 160);
  if (title.length < 6) throw badRequest('Escreva o título do post (pelo menos 6 caracteres).');
  const slug = validSlug(db, slugify(body.slug || title), cur?.id);
  const cats = catalog(db).categories;
  const category = str(body.category) || cur?.category || 'guia';
  if (!cats.some((c) => c.slug === category)) throw badRequest('Escolha uma categoria do blog.');
  const bodyMd = String(body.body_md ?? cur?.body_md ?? '');
  if (bodyMd.length > MAX_BODY) throw badRequest('Texto longo demais (máximo de 200 mil caracteres).');
  const kind = KINDS[body.kind] ? body.kind : cur?.kind || 'artigo';
  const origin = ORIGINS[body.origin] ? body.origin : cur?.origin || 'proprio';
  const author = catalog(db).authors.some((a) => a.key === body.author) ? body.author : cur?.author || 'redacao';
  let coverId = body.cover_id === null || body.cover_id === '' ? null : Number(body.cover_id) || cur?.cover_id || null;
  if (coverId && !db.prepare('SELECT 1 FROM blog_media WHERE id = ?').get(coverId)) coverId = null;
  const sourceUrl = orNull(body.source_url, 500);
  if (sourceUrl && !/^https?:\/\/\S+$/i.test(sourceUrl)) throw badRequest('Endereço da fonte inválido (use https://…).');
  const cta = body.cta || {};
  const lp = str(cta.lp, 60);
  if (lp && !lpList(db).some((p) => p.slug === lp)) throw badRequest('LP do botão não encontrada (cadastre em Configurações › LPs).');
  const row = {
    slug,
    title,
    excerpt: orNull(body.excerpt, 320),
    quick_answer: orNull(body.quick_answer, 1200),
    body_md: bodyMd,
    category,
    tags: JSON.stringify(listParam(body.tags)),
    author,
    kind,
    origin,
    source_name: orNull(body.source_name, 120),
    source_url: sourceUrl,
    noindex: body.noindex ? 1 : 0,
    featured: body.featured ? 1 : 0,
    seo_title: orNull(body.seo_title, 120),
    seo_description: orNull(body.seo_description, 200),
    cover_id: coverId,
    cta_lp: lp || null,
    cta_title: orNull(cta.title, 120),
    cta_text: orNull(cta.text, 300),
    cta_label: orNull(cta.label, 40),
    tools: JSON.stringify(listParam(body.tools, 4, 60)),
    materials: JSON.stringify(listParam(body.materials, 4, 60)),
    feed_item_id: Number(body.feed_item_id) || cur?.feed_item_id || null,
  };
  return tx(db, () => {
    if (!cur) {
      const cols = Object.keys(row);
      const r = db
        .prepare(`INSERT INTO blog_posts (${cols.join(', ')}, status, created_by, updated_by, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, 'rascunho', ?, ?, ?, ?)`)
        .run(...cols.map((c) => row[c]), user.id, user.id, now, now);
      const id = Number(r.lastInsertRowid);
      audit(db, user, 'blog_post', id, 'criado', { titulo: title, slug });
      return { id, slug };
    }
    // Post já publicado que mudou de endereço: o antigo redireciona (301) e os números seguem o post
    if (cur.slug !== slug && cur.first_published_at) {
      const old = parseJson(cur.old_slugs, []);
      if (!old.includes(cur.slug)) old.push(cur.slug);
      row.old_slugs = JSON.stringify(old.filter((s) => s !== slug));
      renameMetrics(db, cur.slug, slug);
    }
    const cols = Object.keys(row);
    db.prepare(`UPDATE blog_posts SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).run(...cols.map((c) => row[c]), user.id, now, cur.id);
    audit(db, user, 'blog_post', cur.id, 'alterado', { titulo: title, ...(cur.slug !== slug ? { slug_de: cur.slug, slug_para: slug } : {}) });
    return { id: cur.id, slug };
  });
}

function renameMetrics(db, from, to) {
  const rows = db.prepare('SELECT * FROM blog_metrics_daily WHERE slug = ?').all(from);
  for (const r of rows) upsertMetric(db, to, r.day, r, true);
  db.prepare('DELETE FROM blog_metrics_daily WHERE slug = ?').run(from);
}

/** Publicar, agendar, enviar para revisão, voltar para rascunho, arquivar ou restaurar. */
function postAction(db, user, id, body = {}) {
  const action = str(body.action);
  const cur = loadPost(db, id);
  const now = nowIso();
  const set = (fields) => {
    const cols = Object.keys(fields);
    db.prepare(`UPDATE blog_posts SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).run(...cols.map((c) => fields[c]), user.id, now, cur.id);
  };
  const ready = () => {
    const problems = [];
    if (String(cur.body_md || '').trim().length < 300) problems.push('o texto tem menos de 300 caracteres');
    if (!catalog(db).categories.some((c) => c.slug === cur.category)) problems.push('a categoria não existe no blog');
    if (problems.length) throw badRequest(`Ainda não dá para publicar: ${problems.join('; ')}.`);
    return cur.excerpt || autoExcerpt(cur.body_md);
  };
  switch (action) {
    case 'revisao':
      requireEditor(user);
      if (!['rascunho'].includes(cur.status)) throw badRequest('Só um rascunho vai para revisão.');
      set({ status: 'revisao' });
      break;
    case 'rascunho':
      requirePublisher(user);
      if (cur.status === 'arquivado') throw badRequest('Use "Restaurar" para tirar o post do arquivo.');
      set({ status: 'rascunho', scheduled_at: null });
      break;
    case 'publicar': {
      requirePublisher(user);
      if (cur.status === 'arquivado') throw badRequest('Restaure o post antes de publicar.');
      const excerpt = ready();
      set({ status: 'publicado', excerpt, scheduled_at: null, published_at: cur.status === 'publicado' ? cur.published_at : now, first_published_at: cur.first_published_at || now });
      break;
    }
    case 'agendar': {
      requirePublisher(user);
      const when = new Date(str(body.scheduled_at));
      if (Number.isNaN(when.getTime())) throw badRequest('Informe a data e a hora da publicação.');
      if (when.getTime() < Date.now() + 60_000) throw badRequest('Agende para pelo menos 1 minuto à frente (ou publique agora).');
      const excerpt = ready();
      set({ status: 'agendado', excerpt, scheduled_at: when.toISOString() });
      break;
    }
    case 'arquivar':
      requirePublisher(user);
      set({ status: 'arquivado', scheduled_at: null });
      break;
    case 'restaurar':
      requirePublisher(user);
      if (cur.status !== 'arquivado') throw badRequest('O post não está arquivado.');
      set({ status: 'rascunho' });
      break;
    default:
      throw badRequest('Ação desconhecida.');
  }
  audit(db, user, 'blog_post', cur.id, `acao_${action}`, { titulo: cur.title, ...(body.scheduled_at ? { para: body.scheduled_at } : {}) });
  if (cur.feed_item_id && action === 'publicar') db.prepare("UPDATE blog_feed_items SET status = 'aproveitada', post_id = ? WHERE id = ?").run(cur.id, cur.feed_item_id);
  return publicPost(db, loadPost(db, cur.id));
}

/** Exclui um rascunho que nunca foi publicado (publicados são arquivados, para não quebrar links). */
function deletePost(db, user, id) {
  requirePublisher(user);
  const cur = loadPost(db, id);
  if (cur.first_published_at) throw badRequest('Post que já foi publicado não é excluído: arquive para tirar do ar.');
  db.prepare('UPDATE blog_feed_items SET post_id = NULL WHERE post_id = ?').run(cur.id);
  db.prepare('DELETE FROM blog_posts WHERE id = ?').run(cur.id);
  audit(db, user, 'blog_post', cur.id, 'excluido', { titulo: cur.title });
  return { ok: true };
}

/** Agendados cuja hora chegou viram publicados (rotina e cada consulta do blog). */
function duePublish(db) {
  const due = db.prepare("SELECT id, scheduled_at, first_published_at, feed_item_id FROM blog_posts WHERE status = 'agendado' AND scheduled_at <= ?").all(nowIso());
  for (const p of due) {
    db.prepare("UPDATE blog_posts SET status = 'publicado', published_at = ?, first_published_at = COALESCE(first_published_at, ?), scheduled_at = NULL, updated_at = ? WHERE id = ?").run(p.scheduled_at, p.scheduled_at, nowIso(), p.id);
    if (p.feed_item_id) db.prepare("UPDATE blog_feed_items SET status = 'aproveitada', post_id = ? WHERE id = ?").run(p.id, p.feed_item_id);
  }
  return due.length;
}

/* ------------------------- Imagens ------------------------- */

function uploadMedia(db, user, body = {}) {
  requireEditor(user);
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(str(body.data));
  if (!m) throw badRequest('Envie a imagem em JPG, PNG, WebP ou GIF.');
  const content = Buffer.from(m[2], 'base64');
  if (content.length > MAX_IMAGE) throw badRequest('Imagem muito grande (máximo de 3 MB). Reduza e tente de novo.');
  const magic = IMAGE_TYPES[m[1]];
  if (!magic.every((b, i) => content[i] === b)) throw badRequest('O arquivo não é uma imagem válida.');
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const same = db.prepare('SELECT id FROM blog_media WHERE sha = ?').get(sha);
  if (same) return { id: same.id, url: `/api/blog/midia/${same.id}` };
  const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
  const name = str(body.filename, 120) || `capa.${ext}`;
  const r = db.prepare('INSERT INTO blog_media (filename, mime, size, sha, content, alt, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(name, m[1], content.length, sha, content, orNull(body.alt, 200), user.id, nowIso());
  return { id: Number(r.lastInsertRowid), url: `/api/blog/midia/${r.lastInsertRowid}` };
}

function media(db, id) {
  const r = db.prepare('SELECT id, mime, size, sha, content FROM blog_media WHERE id = ?').get(Number(id));
  if (!r) throw notFound('Imagem não encontrada.');
  return { ...r, content: Buffer.from(r.content) };
}

/* ------------------------- Números ------------------------- */

const METRIC_FIELDS = ['views', 'likes', 'shares', 'cta', 'leads'];
const toInt = (v) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.max(-1e7, Math.min(1e7, n)) : 0;
};

/** Grava os números do dia (o blog manda o total do dia: gravar de novo não duplica). add=true soma (troca de endereço). */
function upsertMetric(db, slug, day, values, add = false) {
  const vals = METRIC_FIELDS.map((f) => toInt(values[f]));
  const prev = db.prepare('SELECT * FROM blog_metrics_daily WHERE slug = ? AND day = ?').get(slug, day);
  if (!prev) {
    db.prepare(`INSERT INTO blog_metrics_daily (slug, day, ${METRIC_FIELDS.join(', ')}, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(slug, day, ...vals, nowIso());
  } else {
    const next = METRIC_FIELDS.map((f, i) => (add ? (prev[f] || 0) + vals[i] : vals[i]));
    db.prepare(`UPDATE blog_metrics_daily SET ${METRIC_FIELDS.map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE slug = ? AND day = ?`).run(...next, nowIso(), slug, day);
  }
}

const dayIso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
function periodStart(days) {
  const n = [7, 30, 90, 365].includes(Number(days)) ? Number(days) : 30;
  return { days: n, since: dayIso(new Date(Date.now() - (n - 1) * 86400000)) };
}

/** Endereço antigo → endereço atual de cada post que mudou de endereço. */
function slugMap(db) {
  const map = {};
  for (const r of db.prepare("SELECT slug, old_slugs FROM blog_posts WHERE old_slugs IS NOT NULL AND old_slugs <> '[]'").all()) for (const o of parseJson(r.old_slugs, [])) map[o] = r.slug;
  return map;
}

/** Leads que chegaram ao CRM por post (UTMs do blog na origem do contato). */
function crmLeads(db, sinceIso) {
  const rows = db
    .prepare("SELECT utm_campaign AS slug, COUNT(DISTINCT contact_id) AS n FROM contact_origins WHERE utm_source = 'blog' AND utm_campaign IS NOT NULL AND created_at >= ? GROUP BY utm_campaign")
    .all(sinceIso);
  // Lead que chegou pelo endereço antigo conta para o post
  const current = slugMap(db);
  const out = {};
  for (const r of rows) {
    const s = current[r.slug] || r.slug;
    out[s] = (out[s] || 0) + (Number(r.n) || 0);
  }
  return out;
}

function sumBySlug(db, since) {
  const rows = db
    .prepare(`SELECT slug, ${METRIC_FIELDS.map((f) => `SUM(${f}) AS ${f}`).join(', ')} FROM blog_metrics_daily WHERE day >= ? GROUP BY slug`)
    .all(since);
  return Object.fromEntries(rows.map((r) => [r.slug, Object.fromEntries(METRIC_FIELDS.map((f) => [f, Number(r[f]) || 0]))]));
}

function postMetrics(db, slug, row) {
  const all = db.prepare(`SELECT ${METRIC_FIELDS.map((f) => `SUM(${f}) AS ${f}`).join(', ')} FROM blog_metrics_daily WHERE slug = ?`).get(slug) || {};
  const { since } = periodStart(30);
  const daily = db.prepare(`SELECT day, ${METRIC_FIELDS.join(', ')} FROM blog_metrics_daily WHERE slug = ? AND day >= ? ORDER BY day`).all(slug, since);
  const slugs = [slug, ...parseJson(row?.old_slugs, [])];
  const leads = db.prepare(`SELECT COUNT(DISTINCT contact_id) AS n FROM contact_origins WHERE utm_source = 'blog' AND utm_campaign IN (${slugs.map(() => '?').join(', ')})`).get(...slugs);
  return {
    views: (Number(all.views) || 0) + (row?.views_base || 0),
    likes: row?.likes_total ?? Math.max(0, Number(all.likes) || 0),
    shares: Number(all.shares) || 0,
    cta: Number(all.cta) || 0,
    leads_blog: Number(all.leads) || 0,
    leads_crm: Number(leads?.n) || 0,
    daily,
  };
}

/**
 * Lista da guia Blog › Posts com os números do período: filtros por status, categoria, origem e busca.
 * Também traz os indicadores do topo (publicados, rascunhos, sem acesso…) e a série diária de acessos.
 */
function listPosts(db, user, query = {}) {
  requireBlog(user);
  const { days, since } = periodStart(query.dias);
  const sinceIso = `${since}T00:00:00`;
  const where = [];
  const args = [];
  if (STATUS[query.status]) {
    where.push('p.status = ?');
    args.push(query.status);
  } else if (query.status !== 'todos') where.push("p.status <> 'arquivado'");
  if (query.categoria) {
    where.push('p.category = ?');
    args.push(String(query.categoria));
  }
  if (ORIGINS[query.origem]) {
    where.push('p.origin = ?');
    args.push(query.origem);
  }
  if (query.q) {
    where.push('(p.title LIKE ? OR p.slug LIKE ? OR p.tags LIKE ?)');
    const q = `%${str(query.q, 80)}%`;
    args.push(q, q, q);
  }
  const rows = db.prepare(`${POST_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(p.published_at, p.scheduled_at, p.updated_at) DESC LIMIT 500`).all(...args);
  const period = sumBySlug(db, since);
  const allTime = sumBySlug(db, '0000-00-00');
  const leads = crmLeads(db, sinceIso);
  const items = rows.map((r) => {
    const p = period[r.slug] || {};
    const t = allTime[r.slug] || {};
    return {
      id: r.id, slug: r.slug, title: r.title, category: r.category, status: r.status, origin: r.origin, kind: r.kind, featured: !!r.featured, noindex: !!r.noindex,
      author: r.author, cover_url: r.cover_id ? `/api/blog/midia/${r.cover_id}` : null, url: postUrl(db, r.slug),
      published_at: r.published_at, scheduled_at: r.scheduled_at, updated_at: r.updated_at, updated_by_name: r.updated_by_name,
      period: { views: p.views || 0, likes: p.likes || 0, shares: p.shares || 0, cta: p.cta || 0, leads: leads[r.slug] || 0 },
      total: { views: (t.views || 0) + (r.views_base || 0), likes: r.likes_total || 0 },
    };
  });
  const counts = Object.fromEntries(Object.keys(STATUS).map((s) => [s, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM blog_posts GROUP BY status').all()) counts[r.status] = Number(r.n);
  const published = db.prepare("SELECT slug FROM blog_posts WHERE status = 'publicado'").all().map((r) => r.slug);
  const kpis = { views: 0, likes: 0, shares: 0, cta: 0, leads: 0 };
  for (const v of Object.values(period)) for (const f of ['views', 'likes', 'shares', 'cta']) kpis[f] += v[f] || 0;
  kpis.leads = Object.values(leads).reduce((a, b) => a + b, 0);
  const series = db.prepare('SELECT day, SUM(views) AS views, SUM(likes) AS likes FROM blog_metrics_daily WHERE day >= ? GROUP BY day ORDER BY day').all(since);
  // Posts do blog que ainda estão só em arquivo (aparecem com números, mas sem edição no CRM)
  const known = new Set(db.prepare('SELECT slug FROM blog_posts').all().map((r) => r.slug));
  const unknown = Object.keys(allTime).filter((s) => !known.has(s));
  return {
    days, since, items, counts, kpis,
    without_views: published.filter((s) => !(period[s]?.views > 0)).length,
    series: series.map((s) => ({ day: s.day, views: Number(s.views) || 0, likes: Number(s.likes) || 0 })),
    not_in_crm: unknown.length,
    last_sync: getSetting(db, 'blog_ultima_sincronizacao') || null,
  };
}

/** O que a tela precisa para montar o editor e os filtros. */
function uiConfig(db, user) {
  requireBlog(user);
  const cfg = config(db);
  const integ = db.prepare("SELECT status, token_hint, last_event_at FROM integrations WHERE key = 'blog'").get() || {};
  const llm = require('./llm');
  const ai = llm.providersStatus(db);
  return {
    status: STATUS, origins: ORIGINS, kinds: KINDS,
    catalog: catalog(db), lps: lpList(db), areas: { consorcio: 'Consórcio', planejamento: 'Planejamento', seguros: 'Seguros', investimentos: 'Investimentos', outros: 'Outros' },
    site_url: siteUrl(db),
    can_publish: isManager(user) && perms.hasModule(user, 'blog'),
    is_admin: user.role === 'admin',
    integration: { status: integ.status || 'pendente', token_hint: integ.token_hint || null, last_event_at: integ.last_event_at || null },
    last_sync: getSetting(db, 'blog_ultima_sincronizacao') || null,
    community: { configured: !!(communityTarget(db).instance_id && communityTarget(db).group_jid), group_name: communityTarget(db).group_name || null, own: !!(cfg.comunidade.instance_id && cfg.comunidade.group_jid), modelo: cfg.comunidade.modelo },
    ai: { available: llm.availability(db, 'claude').ok || llm.availability(db, 'gemini').ok, claude: ai.claude.has_key, gemini: ai.gemini.has_key },
    collect: cfg.coleta,
    ...(user.role === 'admin' ? { config: cfg, instances: db.prepare('SELECT id, name, status FROM wa_instances ORDER BY name').all() } : {}),
  };
}

/** Administrador: endereço do blog, comunidade, IA e coleta. */
function saveConfig(db, user, body = {}) {
  if (user.role !== 'admin') throw forbidden('Só o administrador altera a configuração do blog.');
  const cur = config(db);
  const next = { ...cur };
  if (body.site_url !== undefined) {
    const u = str(body.site_url, 200).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+(\/\S*)?$/i.test(u)) throw badRequest('Endereço do blog inválido (ex.: https://veroconsorciosbr.com.br/blog).');
    next.site_url = u;
  }
  if (body.comunidade) {
    const c = body.comunidade;
    next.comunidade = {
      ...cur.comunidade,
      ...(c.instance_id !== undefined ? { instance_id: c.instance_id ? Number(c.instance_id) : null } : {}),
      ...(c.group_jid !== undefined ? { group_jid: str(c.group_jid, 80) } : {}),
      ...(c.group_name !== undefined ? { group_name: str(c.group_name, 120) } : {}),
      ...(c.modelo !== undefined ? { modelo: str(c.modelo, 1000) || DEFAULT_CONFIG.comunidade.modelo } : {}),
    };
  }
  if (body.ia) next.ia = { provider: ['claude', 'gemini'].includes(body.ia.provider) ? body.ia.provider : '', model: str(body.ia.model, 80) };
  if (body.coleta) next.coleta = { ativa: body.coleta.ativa !== false, intervalo_horas: [3, 6, 12, 24].includes(Number(body.coleta.intervalo_horas)) ? Number(body.coleta.intervalo_horas) : 6 };
  setSetting(db, 'blog', next);
  audit(db, user, 'blog_config', null, 'alterada', { site: next.site_url, comunidade: next.comunidade.group_name || null });
  return uiConfig(db, user);
}

/** Gera (ou troca) o token que o blog usa e deixa a integração ativa. O token aparece uma vez só. */
function connect(db, user) {
  if (user.role !== 'admin') throw forbidden('Só o administrador gera o token do blog.');
  const integrations = require('./integrations');
  const token = integrations.rotateToken(db, user, 'blog');
  db.prepare("UPDATE integrations SET status = 'ativa', updated_at = ? WHERE key = 'blog' AND status IN ('pendente','erro','em_teste')").run(nowIso());
  return { token };
}

/** Grupo da comunidade: o do blog ou, se não houver, o da Contemplada. */
function communityTarget(db) {
  const own = config(db).comunidade;
  if (own.instance_id && own.group_jid) return own;
  const cont = (getSetting(db, 'contemplada') || {}).comunidade || {};
  return { instance_id: cont.instance_id || null, group_jid: cont.group_jid || '', group_name: cont.group_name || '' };
}

/* ------------------------- LPs ------------------------- */

function lpList(db) {
  try {
    return require('./landing')
      .lpPages(db)
      .filter((p) => p.url)
      .map((p) => ({ slug: p.slug, nome: p.nome, area: p.area, url: p.url }));
  } catch {
    return [];
  }
}

/* ------------------------- Integração com o blog (token) ------------------------- */

/** Post no formato que o blog usa para montar a página. */
function feedPost(db, r) {
  return {
    slug: r.slug,
    title: r.title,
    seoTitle: r.seo_title || null,
    description: r.seo_description || null,
    excerpt: r.excerpt || autoExcerpt(r.body_md),
    quickAnswer: r.quick_answer || '',
    body: r.body_md || '',
    category: r.category,
    tags: parseJson(r.tags, []),
    author: r.author,
    kind: r.kind,
    date: String(r.first_published_at || r.published_at || r.updated_at).slice(0, 10),
    updated: String(r.updated_at > (r.published_at || '') ? r.updated_at : r.published_at || r.updated_at).slice(0, 10),
    featured: !!r.featured,
    noindex: !!r.noindex,
    views: r.views_base || 0,
    tools: parseJson(r.tools, []),
    materials: parseJson(r.materials, []),
    cover: r.cover_id ? { id: r.cover_id, sha: r.cover_sha || null, mime: r.cover_mime || null } : null,
    source: r.source_name ? { name: r.source_name, url: r.source_url || null } : null,
    cta: r.cta_lp || r.cta_title || r.cta_text || r.cta_label ? { lp: r.cta_lp || null, title: r.cta_title || null, text: r.cta_text || null, label: r.cta_label || null } : null,
  };
}

function content(db, integ, query = {}) {
  duePublish(db);
  const rows = db
    .prepare("SELECT p.*, m.sha AS cover_sha, m.mime AS cover_mime FROM blog_posts p LEFT JOIN blog_media m ON m.id = p.cover_id WHERE p.status = 'publicado' ORDER BY p.published_at DESC")
    .all();
  const redirects = {};
  for (const r of db.prepare("SELECT slug, old_slugs FROM blog_posts WHERE status = 'publicado'").all()) for (const o of parseJson(r.old_slugs, [])) redirects[o] = r.slug;
  // Posts que saíram do ar (arquivados/despublicados) depois de publicados: o blog deixa de mostrar mesmo se estiverem no arquivo
  const removed = db.prepare("SELECT slug FROM blog_posts WHERE status <> 'publicado' AND first_published_at IS NOT NULL").all().map((r) => r.slug);
  const lps = lpList(db);
  const version = crypto
    .createHash('sha256')
    .update(JSON.stringify([rows.map((r) => [r.slug, r.updated_at, r.published_at, r.cover_sha]), redirects, removed, lps]))
    .digest('hex')
    .slice(0, 16);
  db.prepare("UPDATE integrations SET last_event_at = ? WHERE key = 'blog'").run(nowIso());
  if (query.versao && query.versao === version) return { inalterado: true, versao: version };
  return { versao: version, gerado_em: nowIso(), posts: rows.map((r) => feedPost(db, r)), redirecionamentos: redirects, removidos: removed, lps };
}

function integrationMedia(db, id) {
  return media(db, id);
}

/**
 * O blog manda, a cada poucos minutos: números do dia por post (o total do dia, então reenviar não duplica),
 * curtidas atuais, categorias/autores/ferramentas/materiais e os posts que ainda estão em arquivo no blog
 * (entram no CRM como "Arquivo do blog"; depois de editados no CRM, o CRM passa a valer).
 */
function sync(db, integ, body = {}) {
  const integrations = require('./integrations');
  const out = { metricas: 0, curtidas: 0, importados: 0, atualizados: 0 };
  tx(db, () => {
    // Endereço antigo (post que mudou de endereço): os números contam para o endereço atual. Linhas do mesmo
    // post e dia são somadas antes de gravar (o blog pode mandar o antigo e o novo até receber a troca).
    const current = slugMap(db);
    const rows = Array.isArray(body.metricas) ? body.metricas.slice(0, 5000) : [];
    const merged = new Map();
    for (const r of rows) {
      const raw = slugify(r.slug);
      const day = str(r.data);
      if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const key = `${current[raw] || raw}|${day}`;
      const acc = merged.get(key) || Object.fromEntries(METRIC_FIELDS.map((f) => [f, 0]));
      for (const f of METRIC_FIELDS) acc[f] += toInt(r[f]);
      merged.set(key, acc);
      out.metricas++;
    }
    for (const [key, vals] of merged) {
      const [slug, day] = key.split('|');
      upsertMetric(db, slug, day, vals);
    }
    if (body.curtidas && typeof body.curtidas === 'object') {
      const likes = {};
      for (const [slug, n] of Object.entries(body.curtidas).slice(0, 5000)) {
        const s = current[String(slug)] || String(slug);
        likes[s] = (likes[s] || 0) + Math.max(0, toInt(n));
      }
      const up = db.prepare('UPDATE blog_posts SET likes_total = ? WHERE slug = ?');
      for (const [slug, n] of Object.entries(likes)) {
        up.run(n, slug);
        out.curtidas++;
      }
    }
    if (body.catalogo && typeof body.catalogo === 'object') {
      const c = body.catalogo;
      const pick = (list, keys) => (Array.isArray(list) ? list.slice(0, 100).map((x) => Object.fromEntries(keys.map((k) => [k, str(x?.[k], 120)]))).filter((x) => x[keys[0]]) : []);
      setSetting(db, 'blog_catalogo', {
        categories: pick(c.categorias, ['slug', 'label']),
        authors: pick(c.autores, ['key', 'name']),
        tools: pick(c.ferramentas, ['id', 'title']),
        materials: pick(c.materiais, ['id', 'title']),
        updated_at: nowIso(),
      });
    }
    for (const p of Array.isArray(body.posts_arquivo) ? body.posts_arquivo.slice(0, 500) : []) {
      const r = importFilePost(db, p);
      if (r === 'novo') out.importados++;
      else if (r === 'atualizado') out.atualizados++;
    }
  });
  setSetting(db, 'blog_ultima_sincronizacao', nowIso());
  db.prepare("UPDATE integrations SET last_event_at = ? WHERE key = 'blog'").run(nowIso());
  integrations.logEvent(db, 'blog', 'sincronizacao', null, 'sucesso', `${out.metricas} linhas de números, ${out.importados} posts importados`, null);
  return out;
}

/** Post em arquivo no blog (Markdown) → CRM. Só atualiza enquanto ninguém o editou no CRM. */
function importFilePost(db, p) {
  const slug = slugify(p?.slug);
  const title = str(p?.title, 160);
  if (!slug || !title) return null;
  const now = nowIso();
  const date = /^\d{4}-\d{2}-\d{2}/.test(str(p.date)) ? `${str(p.date).slice(0, 10)}T09:00:00.000Z` : now;
  const fields = {
    title,
    excerpt: orNull(p.excerpt, 320),
    quick_answer: orNull(p.quickAnswer, 1200),
    body_md: String(p.body || '').slice(0, MAX_BODY),
    category: str(p.category, 60) || 'guia',
    tags: JSON.stringify(listParam(p.tags)),
    author: str(p.author, 40) || 'redacao',
    featured: p.featured ? 1 : 0,
    seo_title: orNull(p.seoTitle, 120),
    seo_description: orNull(p.description, 200),
    tools: JSON.stringify(listParam(p.tools, 4, 60)),
    materials: JSON.stringify(listParam(p.materials, 4, 60)),
    views_base: Math.max(0, toInt(p.views)),
  };
  const cur = db.prepare('SELECT id, origin, updated_by FROM blog_posts WHERE slug = ?').get(slug);
  if (!cur) {
    const cols = Object.keys(fields);
    db.prepare(`INSERT INTO blog_posts (slug, ${cols.join(', ')}, origin, status, published_at, first_published_at, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, 'importado', 'publicado', ?, ?, ?, ?)`).run(
      slug,
      ...cols.map((c) => fields[c]),
      date,
      date,
      now,
      now,
    );
    return 'novo';
  }
  if (cur.origin !== 'importado' || cur.updated_by) return 'mantido';
  const cols = Object.keys(fields);
  db.prepare(`UPDATE blog_posts SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((c) => fields[c]), now, cur.id);
  return 'atualizado';
}

/** Leads dos formulários do blog → entrada de leads do CRM (deduplicação, roleta e avisos iguais aos da API de leads). */
function receiveLeads(db, integ, body = {}) {
  const inbound = require('./inbound');
  const integrations = require('./integrations');
  const items = (Array.isArray(body.leads) ? body.leads : [body]).slice(0, 100);
  const TYPE = { download: 'Material do blog', contato: 'Contato pelo blog', newsletter: 'Newsletter do blog' };
  const mapped = items.map((l) => ({
    id_lead_plataforma: str(l.id, 80) || null,
    plataforma: 'blog',
    nome: str(l.name, 120) || null,
    telefone: str(l.phone, 30) || null,
    email: str(l.email, 160) || null,
    origem: 'blog',
    nome_campanha: `${TYPE[l.type] || 'Blog'}${l.post ? `: ${str(l.post, 90)}` : ''}`,
    data_recebimento: str(l.createdAt, 40) || null,
    utm_source: 'blog',
    utm_medium: str(l.type, 30) || 'formulario',
    utm_campaign: l.post ? slugify(l.post) : null,
    utm_content: l.materialId ? str(l.materialId, 60) : null,
    observacoes: [l.topic ? `Assunto: ${str(l.topic, 80)}` : '', l.message ? `Mensagem: ${str(l.message, 1500)}` : '', l.materialId ? `Material: ${str(l.materialId, 60)}` : '']
      .filter(Boolean)
      .join('\n') || null,
  }));
  const api = integrations.getIntegration(db, 'api_leads');
  const results = inbound.receiveLeads(db, api, { leads: mapped });
  integrations.logEvent(db, 'blog', 'leads', null, 'sucesso', `${mapped.length} lead(s) do blog`, null);
  return results;
}

module.exports = {
  STATUS, ORIGINS, KINDS, AREA_CATEGORY, DEFAULT_CATEGORIES, RESERVED,
  slugify, autoExcerpt, config, catalog, siteUrl, postUrl, communityTarget, lpList,
  listPosts, getPost, savePost, postAction, deletePost, duePublish, uploadMedia, media, uiConfig, saveConfig, connect,
  content, integrationMedia, sync, receiveLeads, upsertMetric,
};
