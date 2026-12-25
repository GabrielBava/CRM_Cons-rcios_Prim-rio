'use strict';
/**
 * Coletor de cartas contempladas (Contemplada › Parceiros).
 *
 * Cada parceiro (site) tem o login, se precisar, e uma ou mais configurações de coleta (por página ou segmento):
 * endereço, paginação, o caminho da lista de cartas e o caminho de cada campo (XPath no HTML ou caminho no JSON).
 * Na página do tipo "listagem" (cards), os cards e os campos são reconhecidos sozinhos (contemplated-cards.js) e, se
 * ligado, o coletor abre a página de cada card para completar o que faltou.
 *
 * Rotina diária (05h, antes do time abrir o CRM às 8h): bruto → normalização → deduplicação → qualificação (confiança
 * 0–100) → gravação idempotente (chave do parceiro ou assinatura) com histórico → alertas.
 * - Coleta educada: identificação própria no User-Agent, pausa entre páginas, novas tentativas com espera aleatória;
 *   sem rotação de IP ou disfarce. Só dados de oferta (nada de dados pessoais).
 * - Falha ou queda brusca não zera o estoque: as cartas ficam marcadas como "dado desatualizado".
 * - Na Vercel, cada execução tem até 60 s: a fila guarda onde parou e continua na execução seguinte.
 */
const { getSetting, setSetting, tx, nextCode } = require('../db');
const { nowIso, badRequest, notFound, forbidden, clean, sealSecret, openSecret, sha256, digits, isValidCPF, isValidCNPJ, normalizeEmail, isValidEmail, normalizePhone } = require('../util');
const { audit, isManager } = require('../core');
const perms = require('../permissions');
const hx = require('./htmlxpath');
const scrape = require('./contemplated-scrape');
const cont = require('./contemplated');
const terms = require('./contemplated-terms');
const cardsLib = require('./contemplated-cards');
const tablesLib = require('./contemplated-tables');
const pagedata = require('./contemplated-pagedata');
// Carregado só no uso (o record.js depende de outros serviços)
const record = () => require('./record');

const UA = 'VeroCRM-Coletor/1.0 (+https://veroconsorciosbr.com.br; coleta de ofertas de cartas contempladas)';
const FIELDS = {
  codigo: 'Código / ID do anúncio', administradora: 'Administradora', segmento: 'Segmento', credito: 'Crédito', entrada: 'Entrada',
  prazo: 'Prazo (parcelas restantes)', parcela: 'Valor da parcela', parcelas: 'Parcelas juntas (ex.: "120 x R$ 1.500,00")', saldo: 'Saldo devedor',
  status: 'Status (disponível/reservada)', grupo: 'Grupo', cota: 'Cota', link: 'Link da carta',
};
const REQUIRED = ['credito', 'entrada'];
// Ritmo das pausas (1 = normal; os testes usam um valor menor com CONT_PACE)
const pace = () => (process.env.CONT_PACE != null ? Number(process.env.CONT_PACE) : 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.round(ms * pace())));
const jitter = (a, b) => a + Math.floor(Math.random() * (b - a));

class CollectError extends Error {}

const requireManage = (user) => {
  perms.requireModule(user, 'contemplada');
  if (!isManager(user)) throw forbidden('Só o líder e o administrador configuram os parceiros e a coleta.');
};

/* ------------------------- Parceiros e configurações ------------------------- */

const parseJson = (v, fallback) => {
  if (v == null || v === '') return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

/** Endereço aceito para a coleta: http(s), sem endereços internos da nuvem (e, na Vercel, sem a rede local). */
function checkUrl(u, label = 'Endereço') {
  let x;
  try {
    x = new URL(String(u || '').trim());
  } catch {
    throw badRequest(`${label} inválido: use o endereço completo (https://…).`);
  }
  if (!['http:', 'https:'].includes(x.protocol)) throw badRequest(`${label}: use http:// ou https://.`);
  const h = x.hostname.toLowerCase();
  if (/^169\.254\.|^metadata\.|\.internal$/.test(h)) throw badRequest(`${label}: endereço interno não permitido.`);
  // Rede local e endereços privados: bloqueados (os sites parceiros são públicos). CONT_ALLOW_LOCAL=1 libera para testes.
  const local = /^(localhost|.*\.localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h) || /^\[?(::1?|f[cd][0-9a-f]{2}:.*|fe80:.*|::ffff:.*)\]?$/.test(h);
  if (local && process.env.CONT_ALLOW_LOCAL !== '1') throw badRequest(`${label}: endereço da rede local não permitido.`);
  return x.toString();
}

const PARTNER_ROLES = { vendedor: 'Vendedor', comprador: 'Comprador', ambos: 'Comprador e vendedor' };
// Contatos do parceiro: [nome na tela, campo do nome, campo do telefone]
const PARTNER_CONTACTS = [['Proprietário', 'owner_name', 'owner_phone'], ['Comercial', 'contact_name', 'contact_phone'], ['Atendimento', 'support_name', 'support_phone']];
const partnerLabel = (p) => p.trade_name || p.name;

const publicPartner = (p) => ({
  id: p.id, name: p.name, trade_name: p.trade_name, label: partnerLabel(p), doc: p.doc, email: p.email, role: p.role || 'vendedor', role_label: PARTNER_ROLES[p.role] || PARTNER_ROLES.vendedor,
  site: p.site, notes: p.notes, ...Object.fromEntries(PARTNER_CONTACTS.flatMap(([, n, t]) => [[n, p[n]], [t, p[t]]])),
  cep: p.cep, state: p.state, city: p.city, street: p.street, district: p.district, number: p.number, auth_mode: p.auth_mode,
  login_url: p.login_url, username: p.username, has_password: !!p.password_enc, login_user_field: p.login_user_field, login_pass_field: p.login_pass_field,
  login_extra: p.login_extra, login_token_path: p.login_token_path, login_token_header: p.login_token_header, login_token_prefix: p.login_token_prefix,
  login_steps: p.login_steps, headers: p.headers, active: !!p.active, created_at: p.created_at, updated_at: p.updated_at,
});
const publicSource = (s) => ({
  ...s, fields: parseJson(s.fields, {}), active: !!s.active, nav_mode: s.nav_mode || 'nenhuma', page_kind: s.page_kind || 'tabela', card_open: !!s.card_open,
});
/** Página do tipo listagem (cards): só na página HTML. */
const isListing = (src) => src.mode !== 'json' && src.page_kind === 'listagem';

/** Parceiros com as configurações, a última coleta de cada uma e a fila (a senha nunca volta para a tela). */
function overview(db, user) {
  requireManage(user);
  const partners = db.prepare('SELECT * FROM cont_partners ORDER BY active DESC, name').all();
  const sources = db.prepare('SELECT * FROM cont_sources ORDER BY partner_id, id').all();
  const counts = db.prepare("SELECT source_id, COUNT(*) AS n FROM cont_letters WHERE status IN ('disponivel','reservada') GROUP BY source_id").all();
  const stale = db.prepare("SELECT source_id, COUNT(*) AS n FROM cont_letters WHERE stale = 1 AND status IN ('disponivel','reservada') GROUP BY source_id").all();
  const nOf = (list, id) => list.find((c) => c.source_id === id)?.n || 0;
  const manual = db.prepare("SELECT COUNT(*) AS n FROM cont_letters WHERE origin = 'manual' AND status IN ('disponivel','reservada')").get().n;
  const htmls = db.prepare('SELECT source_id, name, size, created_at FROM cont_source_html').all();
  return {
    fields: FIELDS, required: REQUIRED, nav_modes: scrape.NAV_MODES, page_kinds: cardsLib.PAGE_KINDS, model: tablesLib.MODEL, partner_roles: PARTNER_ROLES,
    partners: partners.map((p) => ({
      ...publicPartner(p),
      sources: sources.filter((s) => s.partner_id === p.id).map((s) => ({ ...publicSource(s), letters: nOf(counts, s.id), stale: nOf(stale, s.id), html: htmls.find((h) => h.source_id === s.id) || null })),
    })),
    manual_letters: manual,
    queue: queueStatus(db),
    runs: runs(db, {}),
    last_collection: getSetting(db, 'cont_ultima_coleta') || null,
  };
}

function partnerInput(data, before = null) {
  const o = {};
  for (const f of ['name', 'trade_name', 'owner_name', 'contact_name', 'support_name', 'street', 'district', 'city', 'number', 'notes', 'username', 'login_user_field', 'login_pass_field', 'login_token_path', 'login_token_header', 'login_token_prefix', 'login_steps']) {
    if (data[f] !== undefined) o[f] = clean(data[f]);
  }
  if (data.doc !== undefined) {
    const d = digits(data.doc);
    if (clean(data.doc) && !(d.length === 11 ? isValidCPF(d) : isValidCNPJ(d))) throw badRequest('CNPJ/CPF do parceiro inválido: confira os números.');
    o.doc = d || null;
  }
  if (data.email !== undefined) {
    o.email = normalizeEmail(data.email);
    if (o.email && !isValidEmail(o.email)) throw badRequest('E-mail do parceiro inválido.');
  }
  if (data.role !== undefined) {
    if (!PARTNER_ROLES[data.role]) throw badRequest('Tipo do parceiro: vendedor, comprador ou os dois.');
    o.role = data.role;
  }
  for (const [label, , f] of PARTNER_CONTACTS) {
    if (data[f] === undefined) continue;
    const t = clean(data[f]);
    const n = t && !/\p{L}/u.test(t) ? normalizePhone(t) : null;
    if (t && (!n || n.length > 11)) throw badRequest(`Telefone do contato ${label} inválido: use o DDD e o número.`);
    o[f] = n;
  }
  if (data.cep !== undefined) o.cep = record().normalizeCep(data.cep);
  if (data.state !== undefined) {
    const uf = clean(data.state)?.toUpperCase() || null;
    if (uf && !record().UFS.includes(uf)) throw badRequest('Estado (UF) inválido.');
    o.state = uf;
  }
  if (data.site !== undefined) o.site = clean(data.site) ? checkUrl(data.site, 'Site') : null;
  if (data.login_url !== undefined) o.login_url = clean(data.login_url) ? checkUrl(data.login_url, 'Endereço do login') : null;
  if (data.auth_mode !== undefined) {
    if (!['none', 'form', 'json'].includes(data.auth_mode)) throw badRequest('Login: sem login, formulário do site ou login por API (JSON).');
    o.auth_mode = data.auth_mode;
  }
  for (const f of ['login_extra', 'headers']) {
    if (data[f] === undefined) continue;
    const t = clean(typeof data[f] === 'object' && data[f] ? JSON.stringify(data[f]) : data[f]);
    if (t) {
      const j = parseJson(t, null);
      if (!j || typeof j !== 'object' || Array.isArray(j)) throw badRequest(`${f === 'headers' ? 'Cabeçalhos' : 'Campos extras do login'}: use JSON, ex.: {"nome": "valor"}.`);
    }
    o[f] = t;
  }
  if (data.password !== undefined && data.password !== '') o.password_enc = sealSecret(String(data.password));
  if (data.clear_password === true) o.password_enc = null;
  if (data.active !== undefined) o.active = data.active === true || data.active === 'true' || data.active === 1 ? 1 : 0;
  const m = { ...(before || {}), ...o };
  if (!m.name) throw badRequest('Informe o nome do parceiro.');
  if (m.auth_mode && m.auth_mode !== 'none') {
    if (!m.login_url) throw badRequest('Informe o endereço da página (ou da API) de login.');
    if (!m.username) throw badRequest('Informe o usuário do login.');
    if (!m.password_enc) throw badRequest('Informe a senha do login.');
  }
  return o;
}

/** O mesmo CNPJ/CPF não entra em dois parceiros. */
function checkPartnerDoc(db, doc, id = 0) {
  const dup = doc && db.prepare('SELECT * FROM cont_partners WHERE doc = ? AND id <> ?').get(doc, id);
  if (dup) throw badRequest(`Já existe um parceiro com este CNPJ/CPF: ${partnerLabel(dup)}.`);
}

function savePartner(db, user, id, data) {
  requireManage(user);
  const now = nowIso();
  if (!id) {
    const o = partnerInput({ auth_mode: 'none', ...data });
    checkPartnerDoc(db, o.doc);
    const full = { ...o, active: o.active ?? 1, created_by: user.id, created_at: now, updated_at: now };
    const cols = Object.keys(full);
    const r = db.prepare(`INSERT INTO cont_partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c] ?? null));
    audit(db, user, 'cont_partner', Number(r.lastInsertRowid), 'criado', { name: o.name, login: o.auth_mode });
    return { id: Number(r.lastInsertRowid) };
  }
  const before = db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(Number(id));
  if (!before) throw notFound('Parceiro não encontrado.');
  const o = partnerInput(data, before);
  checkPartnerDoc(db, o.doc, before.id);
  const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE cont_partners SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), now, before.id);
  if (o.active === 0) {
    db.prepare('UPDATE cont_sources SET active = 0, updated_at = ? WHERE partner_id = ?').run(now, before.id);
    // Desativado: as cartas dele param de ser atualizadas e ficam como desatualizadas (fora dos destaques e do ranking)
    db.prepare("UPDATE cont_letters SET stale = 1 WHERE origin = 'coleta' AND status IN ('disponivel','reservada') AND source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?)").run(before.id);
  }
  audit(db, user, 'cont_partner', before.id, 'alterado', { campos: keys.map((k) => (k === 'password_enc' ? 'senha' : k)) });
  return { id: before.id };
}

/** Remove o parceiro sem cartas; com cartas, só desativa (o histórico fica). */
function removePartner(db, user, id) {
  requireManage(user);
  const p = db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(Number(id));
  if (!p) throw notFound('Parceiro não encontrado.');
  const srcIds = db.prepare('SELECT id FROM cont_sources WHERE partner_id = ?').all(p.id).map((r) => r.id);
  if (collecting(db, srcIds)) throw badRequest('Uma configuração deste parceiro está sendo coletada agora: espere a coleta terminar para apagar.');
  // Apagar limpa tudo do parceiro: as cartas coletadas (e o histórico delas), as coletas, o HTML anexado, os termos e as
  // configurações. As cartas cadastradas à mão ficam, sem o parceiro.
  const letters = db.prepare("SELECT COUNT(*) AS n FROM cont_letters WHERE origin = 'coleta' AND (partner_id = ? OR source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?))").get(p.id, p.id).n;
  const manual = db.prepare("SELECT COUNT(*) AS n FROM cont_letters WHERE partner_id = ? AND origin <> 'coleta'").get(p.id).n;
  tx(db, () => {
    const mine = "(partner_id = ? OR source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?))";
    db.prepare(`DELETE FROM cont_letter_events WHERE letter_id IN (SELECT id FROM cont_letters WHERE origin = 'coleta' AND ${mine})`).run(p.id, p.id);
    db.prepare(`DELETE FROM cont_letters WHERE origin = 'coleta' AND ${mine}`).run(p.id, p.id);
    db.prepare('UPDATE cont_letters SET partner_id = NULL, source_id = NULL WHERE partner_id = ? OR source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?)').run(p.id, p.id);
    db.prepare('DELETE FROM cont_runs WHERE partner_id = ? OR source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?)').run(p.id, p.id);
    db.prepare('DELETE FROM cont_terms WHERE partner_id = ?').run(p.id);
    db.prepare('DELETE FROM cont_source_html WHERE source_id IN (SELECT id FROM cont_sources WHERE partner_id = ?)').run(p.id);
    db.prepare('DELETE FROM cont_sources WHERE partner_id = ?').run(p.id);
    db.prepare('DELETE FROM cont_partners WHERE id = ?').run(p.id);
  });
  dropFromQueue(db, srcIds);
  audit(db, user, 'cont_partner', p.id, 'removido', { name: p.name, cartas: letters, manuais_mantidas: manual });
  return { removed: true, letters, manual_kept: manual };
}

function sourceInput(db, data, before = null, { lenient = false } = {}) {
  const o = {};
  if (data.name !== undefined) o.name = clean(data.name);
  if (data.segment !== undefined) {
    if (data.segment && !cont.SEGMENTS[data.segment]) throw badRequest('Segmento inválido.');
    o.segment = data.segment || null;
  }
  if (data.mode !== undefined) {
    if (!['html', 'json'].includes(data.mode)) throw badRequest('Formato: página HTML (XPath) ou API JSON.');
    o.mode = data.mode;
  }
  if (data.url !== undefined) o.url = checkUrl(String(data.url).replace(/\{(page|pagina)\}/g, '1'), 'Endereço da lista') && String(data.url).trim();
  if (data.method !== undefined) {
    const m = String(data.method || 'GET').toUpperCase();
    if (!['GET', 'POST'].includes(m)) throw badRequest('Método: GET ou POST.');
    o.method = m;
  }
  for (const f of ['body', 'page_param', 'item_path']) if (data[f] !== undefined) o[f] = clean(data[f]);
  // A coluna não aceita vazio (null): na listagem, o XPath do card é opcional
  if (o.item_path === null) o.item_path = '';
  if (data.page_kind !== undefined) {
    const k = data.page_kind || 'tabela';
    if (!cardsLib.PAGE_KINDS[k]) throw badRequest('Tipo da página: tabela ou listagem (cards).');
    o.page_kind = k;
  }
  if (data.card_open !== undefined) o.card_open = data.card_open === true || data.card_open === 'true' || data.card_open === 1 || data.card_open === '1' ? 1 : 0;
  if (data.headers !== undefined) {
    const t = clean(typeof data.headers === 'object' && data.headers ? JSON.stringify(data.headers) : data.headers);
    if (t && !parseJson(t, null)) throw badRequest('Cabeçalhos: use JSON, ex.: {"Accept": "application/json"}.');
    o.headers = t;
  }
  if (data.page_start !== undefined) o.page_start = Math.max(0, Math.min(1000, Number(data.page_start) || 0));
  if (data.max_pages !== undefined) o.max_pages = Math.max(1, Math.min(100, Number(data.max_pages) || 1));
  if (data.nav_mode !== undefined) {
    const nav = data.nav_mode || 'nenhuma';
    if (!scrape.NAV_MODES[nav]) throw badRequest('Navegação: sem nenhuma ação, rolar para baixo, botão de próxima página, botão de carregar mais ou trocar a página no endereço.');
    o.nav_mode = nav;
  }
  if (data.nav_xpath !== undefined) o.nav_xpath = clean(data.nav_xpath);
  // URL padrão das páginas: o endereço com o número da página no fim vira a base (…?page=87 → …?page=)
  if (data.nav_url !== undefined) o.nav_url = data.nav_url ? scrape.addressBase(clean(data.nav_url) || '') || null : null;
  // Navegação ligada sem o máximo informado: 10 páginas (com 1, a coleta não sairia da primeira página)
  if (o.nav_mode && o.nav_mode !== 'nenhuma' && o.max_pages === undefined && (before?.max_pages ?? 1) <= 1) o.max_pages = 10;
  if (data.fields !== undefined) {
    const f = parseJson(data.fields, null);
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw badRequest('Campos inválidos.');
    const out = {};
    for (const [k, v] of Object.entries(f)) {
      if (!FIELDS[k] || !v) continue;
      const path = clean(typeof v === 'string' ? v : v.path);
      const regex = clean(typeof v === 'object' ? v.regex : null);
      const value = clean(typeof v === 'object' ? v.value : null);
      const term = clean(typeof v === 'object' ? v.term : null);
      // Nome da coluna (tabela): a dupla validação do caminho; sozinho, a coleta acha a coluna por ele
      const col = clean(typeof v === 'object' ? v.col : null);
      if (!path && !value && !term && !col) continue;
      if (col && col.length > 80) throw badRequest(`Campo ${FIELDS[k]}: nome da coluna longo demais.`);
      if (term) {
        if (term.length > 120) throw badRequest(`Campo ${FIELDS[k]}: termo de procura longo demais.`);
        if ((term.match(/\{valor\}/gi) || []).length > 1) throw badRequest(`Campo ${FIELDS[k]}: use {valor} uma vez só no termo de procura.`);
        if (!hx.squash(term.replace(/\{valor\}/gi, ''))) throw badRequest(`Campo ${FIELDS[k]}: escreva o termo junto do {valor} (ex.: R$ ou {valor}x).`);
        try {
          scrape.compileTerm(term, k);
        } catch {
          throw badRequest(`Campo ${FIELDS[k]}: termo de procura inválido.`);
        }
      }
      if (regex) {
        if (regex.length > 200) throw badRequest(`Campo ${FIELDS[k]}: expressão regular longa demais.`);
        try {
          new RegExp(regex);
        } catch {
          throw badRequest(`Campo ${FIELDS[k]}: expressão regular inválida.`);
        }
      }
      out[k] = { ...(path ? { path } : {}), ...(col ? { col } : {}), ...(term ? { term } : {}), ...(regex ? { regex } : {}), ...(value ? { value } : {}) };
    }
    o.fields = JSON.stringify(out);
  }
  if (data.active !== undefined) o.active = data.active === true || data.active === 'true' || data.active === 1 ? 1 : 0;
  const m = { mode: 'html', ...(before || {}), ...o };
  if (!m.name) throw badRequest('Dê um nome à configuração (ex.: "Imóveis" ou "Veículos").');
  if (!m.url) throw badRequest('Informe o endereço da lista de cartas.');
  // Listagem (cards): os cards e os campos são reconhecidos pelos nomes; o XPath do card e os campos são opcionais
  const listing = isListing(m);
  if (!m.item_path && !lenient && !listing) throw badRequest(m.mode === 'json' ? 'Informe o caminho da lista no JSON (ex.: data.cartas).' : 'Informe o XPath de cada carta na página (ex.: //div[contains(@class,"carta")]).');
  const fields = parseJson(m.fields, {});
  if (!lenient && !listing) for (const k of REQUIRED) if (!fields[k]) throw badRequest(`Informe o caminho do campo "${FIELDS[k]}".`);
  const nav = m.nav_mode || 'nenhuma';
  if (nav === 'endereco') {
    if (!m.nav_url && !lenient) throw badRequest('Informe a URL padrão das páginas (o endereço sem o número da página, ex.: https://site.com.br/cartas?page=).');
    if (m.nav_url) checkUrl(scrape.addressUrl(m.nav_url, m.page_start ?? 1), 'URL padrão das páginas');
  }
  if (nav === 'proxima' || nav === 'carregar_mais') {
    if (m.mode === 'json') throw badRequest('Os botões de próxima página e de carregar mais valem para a página HTML. Na API JSON, use a numeração ({pagina}) no endereço.');
    if (!m.nav_xpath && !lenient) throw badRequest(`Informe o XPath do botão de ${nav === 'proxima' ? 'próxima página' : 'carregar mais'}.`);
    const e = m.nav_xpath ? hx.checkXPath(m.nav_xpath) : null;
    if (e) throw badRequest(`XPath do botão: ${e}`);
  }
  if (m.mode === 'html') {
    const err = m.item_path ? hx.checkXPath(m.item_path) : null;
    if (err) throw badRequest(`XPath da carta: ${err}`);
    for (const [k, v] of Object.entries(fields)) {
      if (!v.path) continue;
      const e = hx.checkXPath(v.path);
      if (e) throw badRequest(`XPath do campo ${FIELDS[k]}: ${e}`);
    }
  }
  return o;
}

/**
 * HTML da página anexado à configuração (salvo do navegador): limpo de scripts e estilos, até 3 MB. Devolve o que
 * gravar ({ html, name } · { remove: true } · null quando não veio nada).
 */
function htmlInput(data) {
  if (data.remove_html === true || data.page_html === null) return { remove: true };
  if (typeof data.page_html !== 'string' || !data.page_html.trim()) return null;
  const html = scrape.cleanHtml(data.page_html);
  if (!/<[a-z][^>]*>/i.test(html)) throw badRequest('O conteúdo anexado não parece uma página HTML.');
  if (Buffer.byteLength(html) > scrape.HTML_MAX) throw badRequest('HTML grande demais (mais de 3 MB mesmo sem scripts e estilos). Anexe só a parte da página com as cartas.');
  return { html, name: String(clean(data.page_html_name) || 'pagina.html').slice(0, 120) };
}
function storeHtml(db, user, sourceId, h) {
  if (!h) return;
  tx(db, () => {
    db.prepare('DELETE FROM cont_source_html WHERE source_id = ?').run(sourceId);
    if (!h.remove) db.prepare('INSERT INTO cont_source_html (source_id, name, html, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(sourceId, h.name, h.html, Buffer.byteLength(h.html), user.id, nowIso());
  });
  audit(db, user, 'cont_source', sourceId, h.remove ? 'html_removido' : 'html_anexado', h.remove ? {} : { name: h.name, size: Buffer.byteLength(h.html) });
}

/**
 * Salva a configuração. Ativar (criar com "Ativa" marcada ou marcar depois) passa pela validação: o CRM testa a
 * configuração no site e só ativa quando ela traz cartas válidas; senão, salva desativada com o motivo. A tela, com a
 * ativação aprovada, já começa a coleta. Sem "active" no pedido (API), a configuração nasce ativa como antes.
 */
async function saveSource(db, user, partnerId, id, data) {
  requireManage(user);
  const now = nowIso();
  const h = htmlInput(data);
  if (!id) {
    const p = db.prepare('SELECT id FROM cont_partners WHERE id = ?').get(Number(partnerId));
    if (!p) throw notFound('Parceiro não encontrado.');
    const o = sourceInput(db, data);
    const validate = o.active === 1 && data.active !== undefined;
    const full = { mode: 'html', method: 'GET', page_start: 1, max_pages: 1, fields: '{}', nav_mode: 'nenhuma', item_path: '', page_kind: 'tabela', card_open: 0, ...o, partner_id: p.id, active: validate ? 0 : o.active ?? 1, created_by: user.id, created_at: now, updated_at: now };
    const cols = Object.keys(full);
    const r = db.prepare(`INSERT INTO cont_sources (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c] ?? null));
    const newId = Number(r.lastInsertRowid);
    audit(db, user, 'cont_source', newId, 'criada', { partner_id: p.id, name: o.name });
    if (h && !h.remove) storeHtml(db, user, newId, h);
    return validate ? { id: newId, ...(await activateSource(db, user, newId)) } : { id: newId };
  }
  const before = db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(Number(id));
  if (!before) throw notFound('Configuração não encontrada.');
  const o = sourceInput(db, data, before);
  // Ativar passa pela validação (depois de gravar o resto); desativar deixa as cartas como desatualizadas
  const activating = o.active === 1 && !before.active;
  if (activating || o.active === before.active) delete o.active;
  const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE cont_sources SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), now, before.id);
  if (keys.length) audit(db, user, 'cont_source', before.id, 'alterada', { campos: keys });
  if (o.active === 0) db.prepare("UPDATE cont_letters SET stale = 1 WHERE source_id = ? AND origin = 'coleta' AND status IN ('disponivel','reservada')").run(before.id);
  storeHtml(db, user, before.id, h);
  return activating ? { id: before.id, ...(await activateSource(db, user, before.id)) } : { id: before.id };
}

/**
 * Ativar com validação: testa a configuração no site (como na coleta, sem o HTML anexado). Com cartas válidas, ativa a
 * configuração (e o parceiro, se estiver desativado) e devolve { activated: true, found, valid }; a tela começa a coleta
 * em seguida e o agendamento das 05h passa a incluí-la. Sem cartas válidas, fica desativada com o motivo.
 */
async function activateSource(db, user, id) {
  requireManage(user);
  const src = db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(Number(id));
  if (!src) throw notFound('Configuração não encontrada.');
  const partner = db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(src.partner_id);
  let r;
  try {
    r = await testSource(db, user, { source_id: src.id }, { nav: false });
  } catch (e) {
    r = { ok: false, error: e.message };
  }
  const valid = (r.list || []).filter((x) => x.ok).length;
  const now = nowIso();
  if (!r.ok || !valid) {
    const reason = r.error || (r.items_found ? `${r.items_found} carta(s) lida(s) no site, nenhuma válida (${[...new Set((r.list || []).map((x) => x.reason).filter(Boolean))].slice(0, 3).join(', ') || 'confira os campos'}).` : 'Nenhuma carta lida no site.');
    db.prepare('UPDATE cont_sources SET active = 0, last_error = ? WHERE id = ?').run(`Não ativada: ${reason}`.slice(0, 500), src.id);
    audit(db, user, 'cont_source', src.id, 'ativacao_recusada', { motivo: reason.slice(0, 200) });
    return { activated: false, reason, found: r.items_found || 0, valid };
  }
  db.prepare('UPDATE cont_sources SET active = 1, last_error = NULL, updated_at = ? WHERE id = ?').run(now, src.id);
  const partnerActivated = !!(partner && !partner.active);
  if (partnerActivated) db.prepare('UPDATE cont_partners SET active = 1, updated_at = ? WHERE id = ?').run(now, partner.id);
  audit(db, user, 'cont_source', src.id, 'ativada', { cartas: r.items_found, validas: valid, parceiro_ativado: partnerActivated });
  return { activated: true, found: r.items_found, valid, partner_activated: partnerActivated };
}

function removeSource(db, user, id) {
  requireManage(user);
  const s = db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(Number(id));
  if (!s) throw notFound('Configuração não encontrada.');
  if (collecting(db, [s.id])) throw badRequest('Esta configuração está sendo coletada agora: espere a coleta terminar para apagar.');
  // Apagar limpa tudo da configuração: as cartas coletadas por ela (e o histórico delas), as coletas e o HTML anexado
  const letters = db.prepare("SELECT COUNT(*) AS n FROM cont_letters WHERE source_id = ? AND origin = 'coleta'").get(s.id).n;
  tx(db, () => {
    db.prepare("DELETE FROM cont_letter_events WHERE letter_id IN (SELECT id FROM cont_letters WHERE source_id = ? AND origin = 'coleta')").run(s.id);
    db.prepare("DELETE FROM cont_letters WHERE source_id = ? AND origin = 'coleta'").run(s.id);
    db.prepare('UPDATE cont_letters SET source_id = NULL WHERE source_id = ?').run(s.id);
    db.prepare('DELETE FROM cont_runs WHERE source_id = ?').run(s.id);
    db.prepare('DELETE FROM cont_source_html WHERE source_id = ?').run(s.id);
    db.prepare('DELETE FROM cont_sources WHERE id = ?').run(s.id);
  });
  dropFromQueue(db, [s.id]);
  audit(db, user, 'cont_source', s.id, 'removida', { name: s.name, cartas: letters });
  return { removed: true, letters };
}

/* ------------------------- Acesso aos sites ------------------------- */

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
function storeCookies(jar, res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of list) {
    const m = /^\s*([^=;\s]+)=([^;]*)/.exec(c);
    if (!m) continue;
    if (/;\s*max-age=0\b/i.test(c) || /;\s*expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(m[1]);
    else jar.set(m[1], m[2]);
  }
}

/**
 * Requisição educada: identificação própria, cookies da sessão, até 2 novas tentativas (erro de rede, 429 ou 5xx) com
 * espera aleatória, redirecionamentos seguidos à mão (para guardar os cookies) e limite de tamanho da resposta.
 */
async function request(session, url, { method = 'GET', headers = {}, body = null, form = null, json = null, timeout = 20000 } = {}) {
  let target = checkUrl(url);
  let m = method;
  let payload = body;
  const h = { 'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9', ...session.headers, ...headers };
  if (form) {
    payload = new URLSearchParams(form).toString();
    h['Content-Type'] = 'application/x-www-form-urlencoded';
  } else if (json) {
    payload = JSON.stringify(json);
    h['Content-Type'] = 'application/json';
  }
  if (session.auth) h[session.auth.header] = session.auth.value;
  for (let hop = 0; hop < 6; hop++) {
    let res = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(jitter(800, 2200) * attempt);
      try {
        const jarH = cookieHeader(session.jar);
        res = await fetch(target, { method: m, headers: { ...h, ...(jarH ? { Cookie: jarH } : {}) }, body: m === 'GET' ? undefined : payload, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
        if (res.status === 429 || res.status >= 500) {
          const wait = Math.min(10, Number(res.headers.get('retry-after')) || 0) * 1000;
          lastErr = new CollectError(`o site respondeu HTTP ${res.status}`);
          if (attempt < 2) {
            if (wait) await sleep(wait);
            res = null;
            continue;
          }
        }
        break;
      } catch (e) {
        lastErr = new CollectError(e.name === 'TimeoutError' ? 'o site demorou demais para responder' : `não foi possível acessar o site (${e.cause?.code || e.message})`);
        res = null;
      }
    }
    if (!res) throw lastErr;
    storeCookies(session.jar, res);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
      target = checkUrl(new URL(res.headers.get('location'), target).toString());
      if (res.status !== 307 && res.status !== 308) {
        m = 'GET';
        payload = null;
      }
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8e6) throw new CollectError('a página é grande demais (mais de 8 MB)');
    return { status: res.status, text: buf.toString('utf8'), url: target, type: res.headers.get('content-type') || '' };
  }
  throw new CollectError('redirecionamentos demais');
}

/** Abre a sessão do parceiro: sem login, login pelo formulário do site (com os campos escondidos) ou por API (token). */
async function openSession(partner, log = () => {}) {
  const session = { jar: new Map(), headers: parseJson(partner.headers, {}) || {}, auth: null };
  if (!partner.auth_mode || partner.auth_mode === 'none') return session;
  const pass = openSecret(partner.password_enc) || '';
  if (!partner.login_url || !partner.username || !pass) throw new CollectError('login sem endereço, usuário ou senha');
  const extra = parseJson(partner.login_extra, {}) || {};
  if (partner.auth_mode === 'json') {
    const r = await request(session, partner.login_url, { method: 'POST', json: { [partner.login_user_field || 'username']: partner.username, [partner.login_pass_field || 'password']: pass, ...extra } });
    if (r.status >= 400) throw new CollectError(`login recusado (HTTP ${r.status})`);
    const data = parseJson(r.text, null);
    const token = data ? hx.jsonPath(data, partner.login_token_path || 'token') : null;
    if (!token || typeof token === 'object') throw new CollectError(`login: o token não veio em "${partner.login_token_path || 'token'}"`);
    session.auth = { header: partner.login_token_header || 'Authorization', value: `${partner.login_token_prefix ?? 'Bearer '}${token}` };
    log('login por API: token recebido');
    return session;
  }
  // Formulário: abre a página de login (cookies e campos escondidos, como o token anti-falsificação) e envia
  const page = await request(session, partner.login_url);
  const doc = hx.parseHtml(page.text);
  const forms = hx.xpathNodes('//form', doc);
  const form = forms.find((f) => hx.xpathNodes('.//input[@type="password"]', f).length) || forms[0] || null;
  const fields = {};
  if (form) for (const i of hx.xpathNodes('.//input[@type="hidden"][@name]', form)) fields[i.attrs.name] = i.attrs.value || '';
  const names = form ? hx.xpathNodes('.//input[@name]', form).map((i) => ({ name: i.attrs.name, type: (i.attrs.type || 'text').toLowerCase() })) : [];
  const userField = partner.login_user_field || names.find((n) => /user|login|email|cpf|usuario|e-mail/i.test(n.name) && n.type !== 'hidden')?.name || 'username';
  const passField = partner.login_pass_field || names.find((n) => n.type === 'password')?.name || 'password';
  Object.assign(fields, { [userField]: partner.username, [passField]: pass }, extra);
  const action = form?.attrs.action ? new URL(form.attrs.action, page.url).toString() : page.url;
  const r = await request(session, action, { method: 'POST', form: fields });
  if (r.status >= 400) throw new CollectError(`login recusado (HTTP ${r.status})`);
  if (/<input[^>]+type=["']?password/i.test(r.text) && /senha (inv|incorr)|invalid|incorrect/i.test(r.text)) throw new CollectError('login recusado: confira o usuário e a senha');
  log(`login pelo formulário (${session.jar.size} cookie(s) da sessão)`);
  return session;
}

/* ------------------------- Leitura e normalização ------------------------- */

const byAddress = (src) => src.nav_mode === 'endereco' && !!src.nav_url;
const hasPaging = (src) => byAddress(src) || /\{(page|pagina)\}/.test(src.url) || /\{(page|pagina)\}/.test(src.body || '') || !!src.page_param;
function pageUrl(src, page) {
  // Trocar a página no endereço: a URL padrão com o número da página (…?page=1, …?page=2…)
  if (byAddress(src)) return scrape.addressUrl(src.nav_url, page);
  if (/\{(page|pagina)\}/.test(src.url)) return src.url.replace(/\{(page|pagina)\}/g, String(page));
  if (src.page_param) {
    const x = new URL(src.url);
    x.searchParams.set(src.page_param, String(page));
    return x.toString();
  }
  return src.url;
}

/**
 * Lê as cartas da página: lista por XPath (HTML) ou caminho (JSON) e cada campo relativo à carta. No HTML, os caminhos
 * copiados do navegador são ajustados (todas as linhas da tabela, campos lidos dentro de cada carta; ver
 * contemplated-scrape.js). prevPlan: o modelo da primeira página, para a continuação que vem só com o trecho das cartas.
 */
function extractItems(src, text, { prevPlan = null, contentType = '', pageUrl: url = '', admins = [] } = {}) {
  const fields = parseJson(src.fields, {});
  if (src.mode === 'json') {
    const data = parseJson(text, undefined);
    if (data === undefined) throw new CollectError('a resposta não é JSON');
    let items = hx.jsonPath(data, src.item_path);
    if (!Array.isArray(items)) items = items == null ? [] : [items];
    const terms = scrape.compileTerms(fields);
    const found = {};
    // Texto do item inteiro para o termo fixo: os valores do JSON separados por " | "
    const flat = (v, out = []) => {
      if (out.length > 400) return out;
      if (v == null) return out;
      if (typeof v === 'object') Object.values(v).forEach((x) => flat(x, out));
      else out.push(String(v));
      return out;
    };
    const read = (it, get) => {
      const raw = {};
      let whole = null;
      const wholeText = () => (whole === null ? (whole = hx.squash(flat(it).join(' | ')).slice(0, 8000)) : whole);
      for (const [k, f] of Object.entries(fields)) {
        if (!f) continue;
        raw[k] = scrape.fieldValue(k, f, f.path ? get(f.path) : '', terms[k], wholeText, found);
      }
      return raw;
    };
    return {
      items: items.slice(0, 2000).map((it) => read(it, (p) => {
        const v = hx.jsonPath(it, p);
        return v == null ? '' : Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
      })),
      doc: null, notes: [], adjusted: false, term_found: found,
    };
  }
  let body = text;
  // Continuação em JSON com o HTML das cartas dentro (ex.: {"html": "<tr>…</tr>"})
  if (prevPlan && (/json/i.test(contentType) || /^\s*[[{]/.test(text))) body = scrape.htmlFromJson(text) || text;
  const doc = hx.parseHtml(body);
  // Listagem (cards): apanhado geral (os cards e o link de cada um) e apanhado de cada card (campos pelos nomes)
  if (isListing(src)) {
    const r = cardsLib.readListing(doc, { itemPath: src.item_path, fields, prevPlan, pageUrl: url || src.url, labels: FIELDS, admins });
    const eff = scrape.effective(r.plan, fields);
    return { items: r.items, doc, nodes: r.nodes, plan: r.plan, notes: r.notes, adjusted: r.adjusted, effective: { ...eff, item_path: r.plan.item_path }, cards: r.cards, term_found: r.term_found || {} };
  }
  let r;
  try {
    r = scrape.readHtml(doc, src.item_path, fields, { prevPlan, labels: FIELDS });
  } catch (e) {
    throw new CollectError(`XPath da carta: ${e.message}`);
  }
  // Dupla validação: cada campo confere a coluna pelo nome; quando o XPath cai em outra coluna (ou não acha nada), o campo
  // passa para a coluna do nome certo e a página é lida de novo
  let used = fields;
  let checks = null;
  let cc = null;
  try {
    cc = r.nodes.length ? tablesLib.checkColumns(doc, r.nodes, r.plan, fields, { labels: FIELDS }) : null;
  } catch {
    cc = null;
  }
  if (cc) {
    checks = cc.checks;
    if (cc.changed) {
      used = cc.fields;
      const before = r.notes || [];
      try {
        r = scrape.readHtml(doc, src.item_path, used, { prevPlan, labels: FIELDS });
      } catch (e) {
        throw new CollectError(`XPath da carta: ${e.message}`);
      }
      r.notes = [...before, ...(r.notes || []).filter((x) => !before.includes(x))];
    }
    r.notes = [...(r.notes || []), ...cc.notes];
  }
  // Link relativo da linha (ex.: "/carta/101") vira o endereço completo da página
  if (url) {
    const base = scrape._h.baseOf(doc, url);
    for (const it of r.items) if (it.link) it.link = scrape._h.resolveUrl(it.link, base) || it.link;
  }
  return { items: r.items, doc, nodes: r.nodes, plan: r.plan, notes: r.notes, adjusted: r.adjusted || !!cc?.changed, effective: scrape.effective(r.plan, used), fields: used, checks, term_found: r.term_found || {} };
}

/** "R$ 250.000,00", "250000", "250 mil", "1,2 mi" → número. */
function parseMoney(s) {
  const text = String(s ?? '').toLowerCase().replace(/\u00a0/g, ' ');
  if (!/\d/.test(text)) return null;
  // Com "R$", vale o número logo depois dele ("150x R$ 2.100,00" → 2.100,00; "Cota 12 - R$ 300.000,00" → 300.000,00)
  const rs = /r\$\s*(-?\d[\d.,]*)/.exec(text);
  const m = rs ? { num: rs[1], end: rs.index + rs[0].length } : (() => {
    const x = /-?\d[\d.,]*/.exec(text);
    return x ? { num: x[0], end: x.index + x[0].length } : null;
  })();
  if (!m) return null;
  // "mil" / "mi" / "milhões" logo depois do número
  const after = text.slice(m.end);
  let mult = 1;
  if (/^\s*(mi\b|mi\.|milh)/.test(after)) mult = 1e6;
  else if (/^\s*(mil\b|k\b)/.test(after)) mult = 1e3;
  let t = m.num.replace(/[.,]+$/, '');
  if (!/\d/.test(t)) return null;
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (lastComma > -1) t = /,\d{3}$/.test(t) && mult === 1 && (t.match(/,/g) || []).length >= 1 && !/,\d{1,2}$/.test(t) ? t.replace(/,/g, '') : t.replace(/,/g, '.');
  else if (lastDot > -1 && /\.\d{3}$/.test(t) && mult === 1) t = t.replace(/\./g, '');
  const n = Number(t) * mult;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
const parseIntLoose = (s) => {
  const m = String(s ?? '').match(/\d{1,4}/);
  return m ? Number(m[0]) : null;
};
// Trava do prazo: número inteiro de até 300 parcelas (só administradora de clube passa disso, até 600)
const TERM_MAX = 300;
const TERM_MAX_CLUBE = 600;
// Trava da parcela: acima de R$ 300 (só veículo pode ter parcela menor)
const INST_MIN = 300;
const isMoneyToken = (t, rs) => !!rs || /[.,]\d{1,2}$/.test(t) || /\d[.,]\d{3}(?:\D|$)/.test(t);
/** Prazo: o número inteiro de parcelas ("120", "120x", "120 meses"); valor em reais (R$, centavos ou milhar) não é prazo. */
function parseTerm(s) {
  for (const m of String(s ?? '').matchAll(/(r\$\s*)?(\d[\d.,]*\d|\d)/gi)) {
    const t = m[2].replace(/[.,]+$/, '');
    if (isMoneyToken(t, m[1])) continue;
    const n = Number(t);
    if (Number.isInteger(n) && n >= 1 && n <= 999) return n;
  }
  return null;
}
/**
 * Parcelas juntas sem o "x" ("só 1500", "1.500,37", "120 1500", "R$ 1.500,00 em 120 meses"): pelo formato. O prazo é o
 * número inteiro de até 300 parcelas (com "x", "meses" ou ao lado de outro número); a parcela, o valor em reais (com R$,
 * centavos ou milhar) ou, sem eles, o outro número. → { term, installment } (cada um pode faltar) ou null.
 */
function looseParcelas(s) {
  const nums = [];
  for (const m of String(s ?? '').matchAll(/(r\$\s*)?(\d[\d.,]*\d|\d)(\s*(?:x|×|vezes|meses|parcelas?)\b)?/gi)) {
    const t = m[2].replace(/[.,]+$/, '');
    const money = isMoneyToken(t, m[1]);
    const n = money ? parseMoney(`${m[1] || ''}${t}`) : Number(t);
    if (n != null && Number.isFinite(n)) nums.push({ n, money, unit: !!m[3] });
  }
  if (!nums.length) return null;
  const term = nums.find((x) => !x.money && Number.isInteger(x.n) && x.n >= 1 && x.n <= TERM_MAX && (x.unit || nums.length > 1));
  const rest = nums.filter((x) => x !== term);
  const inst = rest.find((x) => x.money) || [...rest].sort((a, b) => b.n - a.n)[0];
  const out = { term: term ? term.n : null, installment: inst && inst.n > 0 ? inst.n : null };
  return out.term == null && out.installment == null ? null : out;
}
/**
 * Parcelas juntas: "120 x R$ 1.500,00" → { term: 120, installment: 1500 }. Composição ("3 x R$ 2.897,00 + 76 x
 * R$ 2.059,30"): a parcela é a média ponderada pelo número de parcelas de cada faixa e o prazo é o maior número de
 * parcelas → { term: 76, installment: 2091.11, parts: [{ n: 3, value: 2897 }, { n: 76, value: 2059.3 }] }.
 */
function parseParcelas(s) {
  const parts = [];
  for (const m of String(s ?? '').matchAll(/(\d{1,4})\s*(?:x|×|parcelas?\s*de)\s*(?:de\s*)?(?:R\$\s*)?(\d[\d.,]*\d(?:\s*mil)?|\d)/gi)) {
    const n = Number(m[1]);
    const value = parseMoney(m[2]);
    if (n > 0 && value != null) parts.push({ n, value });
  }
  if (!parts.length) return null;
  if (parts.length === 1) return { term: parts[0].n, installment: parts[0].value };
  const count = parts.reduce((t, p) => t + p.n, 0);
  const installment = Math.round((parts.reduce((t, p) => t + p.n * p.value, 0) / count) * 100) / 100;
  return { term: Math.max(...parts.map((p) => p.n)), installment, parts };
}
function parseSegment(s) {
  const f = cont.fold(s);
  if (!f) return null;
  if (/imov|imobil|casa|apart|terreno|predio|residenc/.test(f)) return 'imovel';
  // "Bens móveis" (como alguns parceiros chamam os veículos) vem depois de "imóveis", que também contém "móveis"
  if (/veic|auto|carro|moto|caminh|pesad|frota|onibus|trator|\bmove(l|is)\b/.test(f)) return 'veiculo';
  if (/serv/.test(f)) return 'servico';
  return null;
}
function parseStatus(s) {
  const f = cont.fold(s);
  if (!f) return null;
  // "Em negociação" (não "negociável" nem "disponível para negociação")
  if (/reserv|em negociac|negociac\w* em andamento/.test(f)) return 'reservada';
  if (/vendid/.test(f)) return 'vendida';
  if (/indispon|esgot|bloque|suspens/.test(f)) return 'indisponivel';
  if (/dispon|livre|ativ|venda/.test(f)) return 'disponivel';
  return null;
}

/**
 * Bruto → carta: números, segmento, status e administradora; confiança de 0 a 100 conforme o que veio completo.
 * Administradora e segmento passam pela base de termos (do parceiro e gerais) para ficarem no padrão do CRM.
 * Sem crédito ou entrada (ou entrada maior que o crédito), a carta é rejeitada; também a que não passa na dupla
 * checagem dos valores (cont.crossCheck: parcela única abaixo de R$ 50, saldo ou CET impossíveis).
 */
function normalizeItem(db, raw, src, adminCache) {
  if (!adminCache.rules) adminCache.rules = terms.load(db);
  const credit = parseMoney(raw.credito);
  const entry = parseMoney(raw.entrada);
  // Parcelas juntas ("120 x R$ 1.500,00") no campo da parcela, das parcelas ou do prazo
  const combos = ['parcela', 'parcelas', 'prazo'].map((k) => (raw[k] ? parseParcelas(raw[k]) : null));
  // Prazo é número inteiro ("120", "120x"); o valor em reais no campo do prazo não conta como prazo
  let term = raw.prazo ? parseTerm(raw.prazo) : null;
  let inst = raw.parcela && !combos[0] ? parseMoney(raw.parcela) : null;
  // Composição ("3 x R$ 2.897,00 + 76 x R$ 2.059,30"): parcela pela média ponderada e o maior prazo
  const composite = combos.find((c) => c && c.parts);
  if (composite) {
    term = composite.term;
    inst = composite.installment;
  }
  for (const c of combos) {
    if (!c) continue;
    if (term == null) term = c.term;
    if (inst == null) inst = c.installment;
  }
  // Parcelas juntas sem o "x" ("só 1500", "120 1500"): o prazo inteiro e a parcela em reais, pelo formato
  if (raw.parcelas && !combos[1] && (term == null || inst == null)) {
    const l = looseParcelas(raw.parcelas);
    if (l) {
      if (term == null) term = l.term;
      if (inst == null) inst = l.installment;
    }
  }
  // Parcela no campo próprio diferente da parcela das parcelas juntas: valem as parcelas juntas (prazo e parcela da mesma
  // célula); o outro valor costuma ser outra coluna em reais (taxa, avaliação)
  const joined = combos[1] && !combos[1].parts ? combos[1] : null;
  let instNote = null;
  if (joined?.installment > 0 && inst > 0 && !composite && Math.abs(inst - joined.installment) > joined.installment * 0.02) {
    instNote = `parcela das parcelas juntas (o campo da parcela trazia ${inst})`;
    inst = joined.installment;
  }
  const balance = raw.saldo ? parseMoney(raw.saldo) : null;
  if (!(credit > 0)) return { ok: false, reason: 'sem crédito' };
  if (entry == null) return { ok: false, reason: 'sem entrada' };
  if (entry > credit) return { ok: false, reason: 'entrada maior que o crédito' };
  let confidence = 100;
  const notes = [];
  let segment = terms.standardSegment(adminCache.rules, src.partner_id, raw.segmento)?.segment || parseSegment(raw.segmento);
  if (!segment) {
    segment = src.segment || null;
    confidence -= segment ? 5 : 25;
    if (!segment) {
      segment = 'imovel';
      notes.push('segmento não identificado');
    }
  }
  const adminRaw = hx.squash(raw.administradora || '');
  let admin = null;
  let adminStd = null;
  if (adminRaw) {
    const ck = `${src.partner_id}|${adminRaw}`;
    if (!adminCache.has(ck)) {
      const std = terms.standardAdmin(adminCache.rules, src.partner_id, adminRaw).name;
      adminCache.set(ck, { std, admin: cont.matchAdministrator(db, std) });
    }
    ({ std: adminStd, admin } = adminCache.get(ck));
  } else {
    confidence -= 15;
    notes.push('sem administradora');
  }
  if (instNote) notes.push(instNote);
  // Trava da parcela: acima de R$ 300 (veículo pode ser menor). Abaixo disso, um número inteiro de até 300 sem prazo é o
  // prazo lido no lugar da parcela; senão a parcela fica de fora. Abaixo de R$ 50 vale a conferência (erro do site: a
  // carta não entra) e a parcela composta fica pela média ponderada
  if (inst != null && inst >= 50 && inst < INST_MIN && segment !== 'veiculo' && !composite) {
    if (term == null && Number.isInteger(inst) && inst <= TERM_MAX) {
      term = inst;
      notes.push(`o número ${inst} no lugar da parcela é o prazo`);
    } else notes.push(`parcela de R$ ${inst} abaixo da trava (R$ ${INST_MIN}; só veículo pode ser menor)`);
    inst = null;
    confidence -= 20;
  }
  let t = term;
  if (t == null && inst > 0 && balance != null) {
    t = Math.round(balance / inst);
    confidence -= 5;
  }
  if (t == null || inst == null) {
    confidence -= balance == null ? 40 : 25;
    notes.push('sem prazo ou parcela');
  }
  if (inst != null && inst > credit * 0.2) {
    confidence -= 20;
    notes.push('parcela alta para o crédito');
  }
  // Trava do prazo: número inteiro de até 300 parcelas (administradora de clube: até 600)
  const termMax = /\bclube\b/i.test(`${adminRaw} ${adminStd || ''}`) ? TERM_MAX_CLUBE : TERM_MAX;
  if (t != null && (t < 1 || t > termMax || !Number.isInteger(t))) {
    notes.push(t > termMax ? `prazo de ${t} parcelas acima da trava (até ${termMax})` : 'prazo inválido');
    t = null;
    confidence -= 20;
  }
  const wrong = cont.crossCheck({ credit, entry, inst, term: t, balance, composite: !!composite });
  if (wrong) return { ok: false, reason: wrong };
  const status = parseStatus(raw.status);
  const letter = {
    administrator_name: adminStd || null, administrator_id: admin?.id ?? null, segment, credit, down_payment: entry, term: t, installment: inst,
    balance, group_code: raw.grupo || null, quota: raw.cota || null, page_status: status,
  };
  const sig = [cont.fold(letter.administrator_name), segment, credit, entry, t ?? '', inst ?? '', balance ?? '', raw.grupo || '', raw.cota || ''].join('|');
  const key = raw.codigo ? `c:${raw.codigo}` : raw.link ? `l:${raw.link}` : `h:${sha256(sig).slice(0, 24)}`;
  return { ok: true, key, hash: sha256(`${sig}|${status || ''}`).slice(0, 32), letter, confidence: Math.max(0, confidence), notes, link: raw.link || null };
}

const COMPARE = ['administrator_name', 'administrator_id', 'segment', 'credit', 'down_payment', 'term', 'installment', 'balance', 'group_code', 'quota'];

/** Grava a carta (nova ou atualizada) e o histórico; devolve 'inserted' | 'updated' | 'unchanged'. */
function upsert(db, src, n, raw, { runId, now, pageUrl: url }) {
  const ex = db.prepare('SELECT * FROM cont_letters WHERE source_id = ? AND external_key = ?').get(src.id, n.key);
  const link = n.link ? (() => {
    try {
      return new URL(n.link, url).toString();
    } catch {
      return url;
    }
  })() : url;
  if (!ex) {
    const code = nextCode(db, 'cont_letter', 'CT');
    const full = {
      ...Object.fromEntries(COMPARE.map((k) => [k, n.letter[k] ?? null])), code, source_id: src.id, partner_id: src.partner_id, external_key: n.key,
      status: n.letter.page_status && n.letter.page_status !== 'vendida' ? n.letter.page_status : 'disponivel', origin: 'coleta', source_url: link,
      extracted_at: now, first_seen_at: now, last_seen_at: now, stale: 0, confidence: n.confidence, hash: n.hash, raw: JSON.stringify(raw).slice(0, 4000),
      created_at: now, updated_at: now,
    };
    const cols = Object.keys(full);
    const r = db.prepare(`INSERT INTO cont_letters (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c]));
    cont.letterEvent(db, Number(r.lastInsertRowid), 'nova', { credito: n.letter.credit, entrada: n.letter.down_payment }, { runId });
    return 'inserted';
  }
  const set = { last_seen_at: now, extracted_at: now, stale: 0, confidence: n.confidence, source_url: link, raw: JSON.stringify(raw).slice(0, 4000) };
  const changes = {};
  for (const k of COMPARE) {
    const v = n.letter[k] ?? null;
    if ((ex[k] ?? null) !== v) {
      changes[k] = { de: ex[k] ?? null, para: v };
      set[k] = v;
    }
  }
  // Volta a aparecer no site depois de sumir: reativa; o status da página vale (menos sobre uma venda marcada à mão)
  let kind = Object.keys(changes).length ? 'alterada' : null;
  if (ex.missing_since) {
    set.missing_since = null;
    set.status = n.letter.page_status && n.letter.page_status !== 'vendida' ? n.letter.page_status : 'disponivel';
    changes.status = { de: ex.status, para: set.status };
    kind = 'voltou';
  } else if (n.letter.page_status && ex.status !== 'vendida' && n.letter.page_status !== ex.status) {
    set.status = n.letter.page_status;
    changes.status = { de: ex.status, para: set.status };
    kind = kind || 'status';
  }
  set.hash = n.hash;
  if (kind) set.updated_at = now;
  const keys = Object.keys(set);
  db.prepare(`UPDATE cont_letters SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), ex.id);
  if (kind) cont.letterEvent(db, ex.id, kind, changes, { runId });
  return kind ? 'updated' : 'unchanged';
}

/* ------------------------- Base de termos: padronizar o estoque ------------------------- */

// Sobe quando a padronização muda e o estoque é refeito uma vez. 1: nome sem "Consórcio" e base de termos; 2: nome da
// administradora em caixa alta e sem espaço nas pontas
const STANDARD_VERSION = 2;

/**
 * Nomes de administradora já gravados (cartas e termos) em caixa alta e sem espaço sobrando: um UPDATE por nome diferente.
 * A chave e o hash das cartas não mudam (a comparação já ignora maiúsculas), então não vira alteração no histórico.
 */
function upperStock(db) {
  let changed = 0;
  tx(db, () => {
    for (const [table, col, where] of [['cont_letters', 'administrator_name', ''], ['cont_terms', 'replacement', " AND kind = 'administradora'"]]) {
      for (const { n } of db.prepare(`SELECT DISTINCT ${col} AS n FROM ${table} WHERE ${col} IS NOT NULL${where}`).all()) {
        const up = terms.upperAdmin(n);
        if (up !== n) changed += Number(db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${col} = ?${where}`).run(up || null, n).changes);
      }
    }
  });
  return changed;
}

/**
 * Passa o estoque pela base de termos de novo (depois de mudar um termo ou de uma atualização da padronização): administradora,
 * segmento e a chave das cartas sem código no site (que usa o nome) ficam como a coleta gravaria hoje, para a próxima coleta
 * reconhecer as mesmas cartas. Cartas manuais: só o nome digitado da administradora. Cada carta alterada ganha o evento
 * "padronizada" no histórico.
 */
function reapplyTerms(db, { userId = null } = {}) {
  const cache = new Map();
  cache.rules = terms.load(db);
  const sources = new Map(db.prepare('SELECT * FROM cont_sources').all().map((x) => [x.id, x]));
  const letters = db.prepare('SELECT id, source_id, origin, external_key, administrator_name, administrator_id, segment, raw FROM cont_letters ORDER BY id').all();
  const out = { checked: letters.length, changed: 0, kept_key: 0 };
  tx(db, () => {
    for (const l of letters) {
      const set = {};
      if (l.origin === 'coleta' && l.raw && sources.has(l.source_id)) {
        const raw = parseJson(l.raw, null);
        if (!raw || typeof raw !== 'object') continue;
        const n = normalizeItem(db, raw, sources.get(l.source_id), cache);
        if (!n.ok) continue;
        for (const k of ['administrator_name', 'administrator_id', 'segment']) {
          if ((l[k] ?? null) !== (n.letter[k] ?? null)) set[k] = n.letter[k] ?? null;
        }
        if (String(l.external_key || '').startsWith('h:') && n.key !== l.external_key) {
          // Duas cartas que ficaram iguais na mesma fonte: a segunda mantém a chave antiga (sai do estoque se não voltar ao site)
          if (db.prepare('SELECT 1 FROM cont_letters WHERE source_id = ? AND external_key = ? AND id <> ?').get(l.source_id, n.key, l.id)) out.kept_key += 1;
          else set.external_key = n.key;
        }
        if (Object.keys(set).length) set.hash = n.hash;
      } else if (l.origin === 'manual' && l.administrator_name && !l.administrator_id) {
        const std = terms.standardAdmin(cache.rules, null, l.administrator_name).name;
        if (std && std !== l.administrator_name) {
          set.administrator_name = std;
          const a = cont.matchAdministrator(db, std);
          if (a) set.administrator_id = a.id;
        }
      }
      const keys = Object.keys(set);
      if (!keys.length) continue;
      db.prepare(`UPDATE cont_letters SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), l.id);
      const changes = Object.fromEntries(['administrator_name', 'segment'].filter((k) => k in set).map((k) => [k, { de: l[k] ?? null, para: set[k] }]));
      if (Object.keys(changes).length) cont.letterEvent(db, l.id, 'padronizada', changes, { userId });
      out.changed += 1;
    }
  });
  setSetting(db, 'cont_padrao_versao', STANDARD_VERSION);
  return out;
}

/** Na primeira vez depois de uma atualização da padronização, refaz o estoque (barato quando já está em dia). */
function ensureStandard(db) {
  const version = Number(getSetting(db, 'cont_padrao_versao')) || 0;
  if (version === STANDARD_VERSION) return null;
  const changed = upperStock(db);
  if (version < 1) return reapplyTerms(db);
  setSetting(db, 'cont_padrao_versao', STANDARD_VERSION);
  return { changed };
}

/* ------------------------- Base de termos (tela) ------------------------- */

const termsOverview = (db, user) => terms.overview(db, user);
function saveTerm(db, user, id, data) {
  const r = terms.save(db, user, id, data);
  return { ...r, applied: reapplyTerms(db, { userId: user.id }) };
}
function removeTerm(db, user, id) {
  const r = terms.remove(db, user, id);
  return { ...r, applied: reapplyTerms(db, { userId: user.id }) };
}
function applyTermsNow(db, user) {
  terms.requireManage(user);
  const r = reapplyTerms(db, { userId: user.id });
  audit(db, user, 'cont_term', null, 'estoque_padronizado', { cartas: r.changed });
  return r;
}

/* ------------------------- Execuções e fila ------------------------- */

const QKEY = 'cont_fila';
const todayBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

function runs(db, { sourceId = null, limit = 30 } = {}) {
  return db.prepare(`SELECT r.*, s.name AS source_name, ${cont.partnerNameSql()} AS partner_name, u.name AS user_name FROM cont_runs r
    LEFT JOIN cont_sources s ON s.id = r.source_id LEFT JOIN cont_partners p ON p.id = r.partner_id LEFT JOIN users u ON u.id = r.user_id
    ${sourceId ? 'WHERE r.source_id = ?' : ''} ORDER BY r.id DESC LIMIT ${Number(limit) || 30}`).all(...(sourceId ? [Number(sourceId)] : []))
    .map((r) => ({ ...r, log: parseJson(r.log, []) }));
}

function queueStatus(db) {
  const q = getSetting(db, QKEY);
  if (!q) return null;
  const name = (id) => db.prepare(`SELECT s.name, ${cont.partnerNameSql()} AS partner FROM cont_sources s JOIN cont_partners p ON p.id = s.partner_id WHERE s.id = ?`).get(id);
  const cur = q.current ? name(q.current.source_id) : null;
  return {
    day: q.day, trigger: q.trigger, started_at: q.started_at, finished_at: q.finished_at, pending: q.pending.length + (q.current ? 1 : 0),
    done: q.done.length, current: q.current ? { source_id: q.current.source_id, page: q.current.page, name: cur ? `${cur.partner} · ${cur.name}` : null } : null,
    invocations: q.invocations,
  };
}

/** Coloca configurações na fila (sem repetir as que já estão nela). */
function enqueue(db, sourceIds, { trigger = 'manual', userId = null } = {}) {
  let q = getSetting(db, QKEY);
  if (!q || q.finished_at) q = { id: Date.now(), day: todayBR(), trigger, user_id: userId, started_at: nowIso(), finished_at: null, pending: [], current: null, done: [], invocations: 0 };
  for (const id of sourceIds) if (!q.pending.includes(id) && q.current?.source_id !== id) q.pending.push(id);
  setSetting(db, QKEY, q);
  return q;
}

/** Tira da fila as configurações apagadas (a que estava em andamento para: as coletas dela foram apagadas junto). */
function dropFromQueue(db, ids) {
  const q = getSetting(db, QKEY);
  if (!q || q.finished_at || !ids.length) return;
  const gone = new Set(ids.map(Number));
  q.pending = q.pending.filter((id) => !gone.has(Number(id)));
  if (q.current && gone.has(Number(q.current.source_id))) q.current = null;
  q.done = q.done.filter((d) => !gone.has(Number(d.source_id)));
  setSetting(db, QKEY, q);
}
/** Alguma destas configurações está sendo coletada neste momento? */
function collecting(db, ids) {
  const lock = getSetting(db, 'cont_lock');
  const q = getSetting(db, QKEY);
  return !!(lock && lock.until > Date.now() && q && !q.finished_at && q.current && ids.map(Number).includes(Number(q.current.source_id)));
}

function logLine(db, runId, text) {
  const r = db.prepare('SELECT log FROM cont_runs WHERE id = ?').get(runId);
  const log = parseJson(r?.log, []);
  log.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  db.prepare('UPDATE cont_runs SET log = ? WHERE id = ?').run(JSON.stringify(log.slice(-60)), runId);
}

/** Pedido de uma página da lista (GET ou POST, com o corpo da configuração e o número da página). */
function sourceRequest(session, src, page) {
  const headers = parseJson(src.headers, {}) || {};
  const body = src.method === 'POST' && src.body ? src.body.replace(/\{(page|pagina)\}/g, String(page)) : null;
  if (body && parseJson(body, null) && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  return request(session, pageUrl(src, page), { method: src.method || 'GET', headers, body });
}

/** Pedido da continuação (link do botão, envio do formulário, rel="next"), com os cabeçalhos da configuração. */
function followRequest(session, src, nx) {
  const headers = parseJson(src.headers, {}) || {};
  return request(session, nx.url, { method: nx.method || 'GET', headers, form: nx.method === 'POST' ? nx.form || [] : null });
}

/**
 * Navegação efetiva da configuração: a numeração ({pagina} ou parâmetro da página) vale em "sem nenhuma ação" e em
 * "rolar para baixo"; os botões (próxima página, carregar mais) só na página HTML; "trocar a página no endereço" lê a
 * URL padrão com 1, 2, 3… até o máximo de páginas (HTML ou JSON).
 */
function navigation(src) {
  const nav = src.nav_mode === 'endereco' && !src.nav_url ? 'nenhuma' : src.nav_mode || 'nenhuma';
  const numbering = hasPaging(src);
  const buttons = src.mode !== 'json' && (nav === 'proxima' || nav === 'carregar_mais');
  const scroll = src.mode !== 'json' && nav === 'rolar' && !numbering;
  const limit = buttons || numbering || scroll ? Math.max(1, src.max_pages || 1) : 1;
  return { nav, numbering: numbering && !buttons, buttons, scroll, follow: buttons || scroll, limit };
}

/**
 * Pedido da página seguinte pelo botão ou pela rolagem: { url, method, form?, how } ou { end }. Quando a resposta do
 * "carregar mais" vem só com as cartas novas (sem o botão), segue pelo endereço que ela informa ou pela página seguinte
 * do mesmo pedido.
 */
function nextOf(src, nav, ex, res, last, n) {
  const nx = ex.doc ? scrape.nextPage(ex.doc, res.url, nav.nav, src.nav_xpath) : { end: 'resposta sem HTML' };
  if (nx && !nx.end) return nx;
  if (n > 1 && (!nx || nx.missing || nx.js)) {
    // Trecho sem a página em volta (o "carregar mais" devolve só as cartas): segue pelo que a resposta indica
    const fragment = /json/i.test(res.type || '') || /^\s*[[{]/.test(res.text) || !/<body[\s>]/i.test(res.text);
    if (fragment && nav.nav !== 'proxima' && last) {
      const c = scrape.continueFrom(res.text, res.type, last, ex.items.length);
      if (c) return c;
    }
    return { end: nav.nav === 'proxima' ? 'botão de próxima página não aparece mais: fim da listagem' : 'a página não indica mais cartas: fim da listagem' };
  }
  return nx || { end: 'fim da listagem' };
}

/* ------------------------- Fonte de dados da página (cartas montadas por JavaScript) ------------------------- */

const pairOf = (raw) => `${parseMoney(raw.credito)}|${parseMoney(raw.entrada)}`;
const letterLike = (raw) => parseMoney(raw.credito) > 0 && parseMoney(raw.entrada) != null;
/** A lista b traz as cartas da página a (crédito e entrada iguais em pelo menos 80% delas). */
function covers(a, b) {
  if (!a.length) return false;
  const pairs = new Set(b.map(pairOf));
  return a.filter((x) => pairs.has(pairOf(x))).length >= a.length * 0.8;
}
const isJsonText = (res) => /json/i.test(res?.type || '') || /^\s*[[{]/.test(String(res?.text || '').slice(0, 200));
const DATA_ROWS = '//table[@data-fonte-dados]/tbody/tr';

/**
 * Resposta de dados (JSON) lida como tabela pelos campos da configuração (ver contemplated-pagedata.js). bound: os campos
 * já ligados às colunas (as páginas seguintes da mesma fonte); sem eles, liga agora pelo campo reconhecido em cada coluna
 * e pelo nome da coluna. Devolve { ex, bound, map, table } ou lança CollectError.
 */
function dataItems(src, text, { bound = null, url = '', admins = [] } = {}) {
  const t = pagedata.toTable(text);
  if (!t) {
    // JSON válido sem lista de itens (ex.: [] depois da última página): página sem cartas
    if (bound && parseJson(text, undefined) !== undefined) return { ex: { items: [], doc: null, nodes: [], notes: [], adjusted: false, effective: null, term_found: {} }, bound, map: null, table: { count: 0, columns: [], path: '', letters: false } };
    throw new CollectError('a fonte de dados não respondeu com uma lista de itens (JSON)');
  }
  const names = t.columns.map((c) => c.name);
  let map = null;
  let fields = bound;
  if (!fields) {
    const rec = tablesLib.recognize(hx.parseHtml(t.html), { itemPath: '//table[@data-fonte-dados]', admins, labels: FIELDS });
    ({ fields, map } = pagedata.bindFields(parseJson(src.fields, {}), rec, names, tablesLib.columnByName));
  }
  const ex = extractItems({ ...src, mode: 'html', page_kind: 'tabela', item_path: DATA_ROWS, fields: JSON.stringify(fields) }, t.html, { pageUrl: url });
  return { ex: { ...ex, effective: null }, bound: fields, map, table: { count: t.count, columns: names, path: t.path, letters: t.letters } };
}

/**
 * Fonte de dados da página: a tabela (ou a lista) que a página monta por JavaScript. Procura o endereço de dados quando a
 * página declara um (data-source="api:…" e afins), quando a tabela vem vazia no HTML do site ou, na navegação (force),
 * quando o botão ou a rolagem só funcionam com JavaScript: declarado, JSON embutido ou escrito nos scripts da página.
 * Fica com a fonte que traz mais cartas do que o HTML da página (a lista completa: substitui a página) ou, na navegação,
 * com a que traz outras cartas além das da página (o trecho seguinte: continuation, entra como a página seguinte).
 * Devolve { ex, res, url, how, count, bound, map, columns, continuation, tried, html_items } · { none: true, tried,
 * html_items } (procurou e não achou) · null (nada a procurar).
 */
async function pageData(db, session, src, res, ex, { force = false, admins = null, skip = null } = {}) {
  if (src.mode === 'json' || !ex?.doc || !res?.text) return null;
  const decl = pagedata.declared(ex.doc, res.url);
  // Só as cartas de verdade da página (com crédito e entrada) contam na comparação
  const mine = ex.items.filter(letterLike);
  if (!decl.length && mine.length && !force) return null;
  const tried = [];
  const headers = { ...(parseJson(src.headers, {}) || {}), Accept: 'application/json, text/plain, */*' };
  const adm = admins || knownAdmins(db);
  const seen = new Set();
  let budget = 5;
  // Página seguinte do mesmo endereço de dados: o parâmetro de página do endereço (vazio vale o começo) ou o que o script
  // usa junto dele (page, offset…)
  const nextUrl = (u, count, js) => {
    const b = scrape.bumpPage({ url: u, method: 'GET' }, count);
    if (b?.url && b.url !== u) return b.url;
    const p = pagedata.pagingParam(js, u, { page: scrape.PAGE_PARAM, offset: scrape.OFFSET_PARAM });
    if (!p || (p.kind === 'offset' && !count)) return null;
    const x = new URL(u);
    x.searchParams.set(p.name, p.kind === 'page' ? '2' : String(count));
    return x.toString();
  };
  const attempt = async (c) => {
    const key = c.url || `inline:${String(c.inline).length}`;
    if (seen.has(key) || budget <= 0 || (c.url && skip?.has(c.url))) return null;
    seen.add(key);
    budget--;
    let text = c.inline;
    let r = null;
    if (text == null) {
      try {
        await sleep(jitter(300, 800));
        r = await request(session, c.url, { headers, timeout: 20000 });
      } catch (e) {
        tried.push({ url: c.url, how: c.how, error: e.message });
        return null;
      }
      if (r.status >= 400) {
        tried.push({ url: c.url, how: c.how, error: `o site respondeu HTTP ${r.status}` });
        return null;
      }
      text = r.text;
    }
    let d;
    try {
      d = dataItems(src, text, { url: c.url || res.url, admins: adm });
    } catch (e) {
      tried.push({ url: c.url || null, how: c.how, error: e.message });
      return null;
    }
    // Itens com crédito e entrada (cartas de verdade); a lista completa cobre as cartas da página, o trecho seguinte não
    const valid = d.ex.items.filter(letterLike).length;
    const continuation = force && !!c.url && !covers(mine, d.ex.items);
    tried.push({ url: c.url || null, how: c.how, items: valid, count: d.table.count });
    // Na navegação, o endereço que traz as mesmas cartas da página é a primeira página da fonte: a seguinte é o trecho novo
    if (force && c.url && !c.next && d.table.letters && valid && !continuation && valid <= mine.length) {
      const nu = nextUrl(c.url, d.table.count, c.js);
      if (nu) return attempt({ url: nu, how: `${c.how}, página seguinte`, js: c.js, next: true });
    }
    if (!d.table.letters || !valid || (!continuation && valid <= mine.length)) return null;
    const dres = r || { status: 200, text, url: res.url, type: 'application/json' };
    return { ex: d.ex, res: dres, url: c.url || null, how: c.how, count: d.table.count, bound: d.bound, map: d.map, columns: d.table.columns, path: d.table.path, continuation };
  };
  const done = (got) => ({ ...got, tried, html_items: mine.length });
  for (const c of decl.slice(0, 3)) {
    const got = await attempt(c);
    if (got) return done(got);
  }
  if (mine.length && !force) return { none: true, tried, html_items: mine.length };
  const s = pagedata.scriptsOf(res.text, res.url);
  for (const j of s.json.slice(0, 3)) {
    const got = await attempt({ inline: j, how: 'dados embutidos na página (script JSON)' });
    if (got) return done(got);
  }
  for (const js of s.inline) {
    for (const u of pagedata.urlsIn(js, res.url).slice(0, 2)) {
      const got = await attempt({ url: u, how: 'endereço de dados no script da página', js });
      if (got) return done(got);
    }
  }
  for (const f of s.files) {
    if (budget <= 0) break;
    let js = '';
    try {
      await sleep(jitter(200, 600));
      const r = await request(session, f, { headers: { Accept: '*/*' }, timeout: 15000 });
      if (r.status >= 400) continue;
      js = r.text;
    } catch {
      continue;
    }
    for (const u of pagedata.urlsIn(js, res.url).slice(0, 2)) {
      const got = await attempt({ url: u, how: `endereço de dados no script ${pagedata.shortName(f)}`, js });
      if (got) return done(got);
    }
  }
  return { none: true, tried, html_items: mine.length, scripts: s.files.length };
}

/**
 * Lê uma página da coleta (ou do teste): as cartas do HTML (ou da resposta da fonte de dados, nas páginas seguintes dela)
 * e o pedido da página seguinte. Na primeira página do site, a fonte de dados da página entra quando a página declara uma,
 * quando a tabela vem vazia ou quando a navegação só funcionaria com JavaScript. A lista completa substitui a página e a
 * página seguinte é a próxima da fonte (o endereço informado na resposta ou a página seguinte do mesmo endereço; sem
 * isso, a coleta já tem tudo); o trecho seguinte (o "carregar mais" por JavaScript) entra como a página seguinte.
 * Devolve { ex, res, nx, data, carry, pd } (data: { bound, url } da fonte de dados lida nesta página; carry: a fonte
 * das páginas seguintes; pd: o que a busca da fonte achou).
 */
async function readPage(db, session, src, res, { n = 1, nav, prevPlan = null, data = null, last = null, admins = [], offline = false } = {}) {
  let ex;
  let pd = null;
  let cur = data;
  let nextData = null;
  if (cur && isJsonText(res)) ex = dataItems(src, res.text, { bound: cur.bound, url: res.url }).ex;
  else {
    cur = null;
    ex = extractItems(src, res.text, { prevPlan, contentType: res.type, pageUrl: res.url, admins });
    if (n === 1 && !offline && src.mode !== 'json' && session) {
      pd = await pageData(db, session, src, res, ex, { admins: admins.length ? admins : null });
      // O botão ou a rolagem só funcionam com JavaScript: a varredura completa vai pela fonte de dados da página
      if (!pd?.ex && nav?.follow && ex.items.some(letterLike)) {
        const nx0 = nextOf(src, nav, ex, res, last, n);
        if (nx0?.js) {
          const first = pd;
          pd = await pageData(db, session, src, res, ex, { force: true, admins: admins.length ? admins : null, skip: new Set((first?.tried || []).map((t) => t.url).filter(Boolean)) });
          if (pd && first?.tried?.length) pd.tried = [...first.tried, ...pd.tried];
        }
      }
      if (pd?.ex && pd.continuation) nextData = { bound: pd.bound, url: pd.url };
      else if (pd?.ex) {
        ex = pd.ex;
        res = pd.res;
        cur = { bound: pd.bound, url: pd.url || null };
      }
    }
  }
  let nx = null;
  if (nav?.follow && ex.items.length) {
    if (nextData) nx = { url: nextData.url, method: 'GET', how: `fonte de dados da página (${pd.how}), no lugar do ${nav.nav === 'rolar' ? 'rolar para baixo' : 'botão'} que só funciona com JavaScript` };
    else if (cur) nx = (cur.url && scrape.continueFrom(res.text, res.type, last && n > 1 ? last : { url: cur.url, method: 'GET' }, ex.items.length)) || { end: 'a fonte de dados da página trouxe todas as cartas' };
    else nx = nextOf(src, nav, ex, res, last, n);
  }
  return { ex, res, nx, data: cur, carry: cur || nextData, pd };
}

/** Chave curta de uma carta lida (para não contar duas vezes a carta que reaparece na página seguinte). */
const seenKey = (n, raw) => sha256(n.ok ? `k:${n.key}` : `r:${JSON.stringify(raw)}`).slice(0, 12);

/* ------------------------- Página de cada card (listagem) ------------------------- */

// Páginas de card abertas por coleta (as já abertas antes, com o card igual na lista, são reaproveitadas)
const CARD_OPEN_MAX = 150;
// Campos que fazem abrir a página do card quando faltam
const CARD_NEED = ['credito', 'entrada', 'prazo', 'parcela', 'administradora', 'segmento', 'grupo', 'cota'];
const hasField = (raw, k) => !!raw[k] || ((k === 'prazo' || k === 'parcela') && !!raw.parcelas);
const cardMissing = (raw) => CARD_NEED.filter((k) => !hasField(raw, k));
const opensCards = (src) => isListing(src) && !!src.card_open;
/** Nomes de administradora do CRM (cadastro e base de termos), para reconhecer o nome solto no card. */
function knownAdmins(db) {
  const a = db.prepare('SELECT name FROM administrators WHERE active = 1').all().map((r) => r.name);
  const t = db.prepare("SELECT term, replacement FROM cont_terms WHERE kind = 'administradora'").all().flatMap((r) => [r.term, r.replacement]);
  return [...new Set([...a, ...t].filter(Boolean))];
}
/** Completa o card com o que a página dele trouxe (só os campos vazios; o código fica o da lista). */
function fillCard(raw, det) {
  const got = {};
  for (const [k, v] of Object.entries(det || {})) {
    if (!v || k === 'codigo' || k === 'link' || !FIELDS[k] || hasField(raw, k)) continue;
    if (k === 'parcelas' && (raw.parcela || raw.prazo)) continue;
    raw[k] = v;
    got[k] = v;
  }
  return got;
}
const cardKey = (raw) => (raw.codigo ? `c:${raw.codigo}` : raw.link ? `l:${raw.link}` : null);
const listSig = (raw) => sha256(JSON.stringify(Object.keys(raw).filter((k) => !k.startsWith('_')).sort().map((k) => [k, raw[k]]))).slice(0, 16);

/**
 * Abre a página de cada card da lista que está sem algum campo e completa o que faltou. O card já aberto numa coleta
 * anterior, igual na lista, usa o que foi gravado (sem abrir de novo). Para perto do fim do tempo (pg.i guarda onde
 * parou). Devolve { done }.
 */
async function openCards(db, src, session, pg, cur, deadline, log) {
  const ctx = cardsLib.context(knownAdmins(db));
  const headers = parseJson(src.headers, {}) || {};
  cur.opened = cur.opened || 0;
  for (; pg.i < pg.items.length; pg.i++) {
    const raw = pg.items[pg.i];
    if (!raw.link || raw._card || !cardMissing(raw).length) continue;
    const sig = listSig(raw);
    const key = cardKey(raw);
    const prev = key && db.prepare('SELECT raw FROM cont_letters WHERE source_id = ? AND external_key = ?').get(src.id, key);
    const old = prev ? parseJson(prev.raw, {}) : null;
    if (old && old._lista === sig && old._card) {
      fillCard(raw, old._card);
      raw._card = old._card;
      raw._lista = sig;
      pg.reused = (pg.reused || 0) + 1;
      continue;
    }
    if (cur.opened >= CARD_OPEN_MAX) {
      pg.capped = true;
      continue;
    }
    if (Date.now() > deadline - 8000) return { done: false };
    cur.opened++;
    try {
      const res = await request(session, raw.link, { headers, timeout: 15000 });
      if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
      const det = cardsLib.readDetail(hx.parseHtml(scrape.cleanHtml(res.text)), ctx);
      raw._card = fillCard(raw, det);
      raw._lista = sig;
      pg.opened = (pg.opened || 0) + 1;
    } catch (e) {
      pg.failed = (pg.failed || 0) + 1;
      if (pg.failed <= 3) log(`página do card ${raw.codigo || raw.link}: ${e.message}`.slice(0, 300));
    }
    await sleep(jitter(300, 800));
  }
  return { done: true };
}

/**
 * Lê as páginas de uma configuração até terminar ou acabar o tempo (a fila guarda onde parou: a página seguinte, o
 * pedido do botão, as cartas já lidas, o modelo da primeira página e, na listagem com a página de cada card, a página
 * lida que ainda está abrindo os cards). Para quando a página não traz carta nova, quando o botão some ou fica
 * desativado, quando aponta para uma página já lida ou no máximo de páginas da configuração.
 */
async function stepSource(db, cur, deadline, sessions) {
  const src = db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(cur.source_id);
  const partner = src && db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(src.partner_id);
  if (!src || !partner) return { finished: true, error: 'configuração removida' };
  const log = (t) => logLine(db, cur.run_id, t);
  let session = sessions.get(partner.id);
  if (!session) {
    try {
      session = await openSession(partner, log);
      sessions.set(partner.id, session);
    } catch (e) {
      return { finished: true, error: `Login: ${e.message}` };
    }
  }
  const first = src.page_start ?? 1;
  const nav = navigation(src);
  const adminCache = new Map();
  const admins = isListing(src) ? knownAdmins(db) : [];
  const seen = new Set(cur.seen || []);
  const keep = () => {
    cur.seen = [...seen].slice(-5000);
  };
  while (cur.page < first + nav.limit) {
    if (Date.now() > deadline - 6000) {
      keep();
      return { finished: false };
    }
    const n = cur.page - first + 1;
    let pg = cur.pending || null;
    if (!pg) {
      let res;
      try {
        res = cur.next ? await followRequest(session, src, cur.next) : await sourceRequest(session, src, cur.page);
      } catch (e) {
        return { finished: true, error: `Página ${n}: ${e.message}` };
      }
      if (res.status >= 400) return { finished: true, error: `Página ${n}: o site respondeu HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' (login expirado ou sem permissão)' : ''}` };
      // A página lida (HTML ou fonte de dados da página) e a navegação a partir dela (antes de abrir os cards, que pode
      // passar para a execução seguinte)
      let rp;
      try {
        rp = await readPage(db, session, src, res, { n, nav, prevPlan: n > 1 ? cur.plan || null : null, data: cur.data || null, last: cur.next || null, admins });
      } catch (e) {
        return { finished: true, error: `Página ${n}: ${e.message}` };
      }
      const { ex } = rp;
      res = rp.res;
      cur.data = rp.carry || null;
      if (ex.plan && !rp.data) cur.plan = ex.plan;
      if (n === 1 && rp.pd?.ex) log(`fonte de dados da página: ${rp.pd.url || 'dados embutidos'} (${rp.pd.how}) · ${rp.pd.count} item(ns); ${rp.pd.continuation ? `entra depois das ${rp.pd.html_items} carta(s) do HTML do site` : `o HTML do site trazia ${rp.pd.html_items} carta(s)`}`);
      else if (n === 1 && rp.pd?.none && rp.pd.tried.length) log(`fonte de dados da página: nenhuma das ${rp.pd.tried.length} tentativa(s) trouxe mais cartas que o HTML`);
      if (n === 1 && ex.notes && ex.notes.length) log(`ajustes automáticos: ${ex.notes.join(' ')}`.slice(0, 700));
      if (ex.cards && (n === 1 || !ex.items.length)) log(`listagem: ${ex.cards.count} card(s) · ${ex.cards.links} com link`);
      // Tabela incompleta: a página diz que tem mais linhas do que as lidas (sem navegação, as outras ficam de fora)
      if (n === 1 && ex.doc && src.mode !== 'json' && !rp.data) {
        const pgi = tablesLib.pagingOf(ex.doc, { rows: ex.items.length });
        if (pgi?.short) log(`a página diz que tem ${Math.max(pgi.total || 0, pgi.filtered || 0)} linha(s) e trouxe ${ex.items.length}${nav.limit > 1 ? ': a navegação segue as próximas páginas' : ': configure a navegação (etapa 5) ou a API (JSON) para ler as outras'}`);
      }
      pg = { n, url: res.url, items: ex.items, i: 0, nx: rp.nx };
    }
    if (opensCards(src) && pg.i < pg.items.length) {
      const r = await openCards(db, src, session, pg, cur, deadline, log);
      if (!r.done) {
        cur.pending = pg;
        keep();
        return { finished: false };
      }
      if (pg.opened || pg.reused || pg.failed) log(`página ${n}: páginas dos cards: ${pg.opened || 0} aberta(s)${pg.reused ? ` · ${pg.reused} já conhecida(s)` : ''}${pg.failed ? ` · ${pg.failed} com erro` : ''}`);
      if (pg.capped && !cur.capped) {
        log(`páginas dos cards: limite de ${CARD_OPEN_MAX} por coleta (as demais ficam para a próxima coleta)`);
        cur.capped = true;
      }
    }
    cur.pending = null;
    // Cartas já lidas nesta coleta (o "carregar mais" e a rolagem devolvem as anteriores junto) não contam de novo
    const read = pg.items.map((raw) => {
      const nn = normalizeItem(db, raw, src, adminCache);
      return { raw, nn, key: seenKey(nn, raw) };
    });
    if (n > 1 && read.length && read.every((x) => seen.has(x.key))) {
      log(`página ${n}: só cartas já lidas: fim da listagem`);
      break;
    }
    const now = nowIso();
    const counts = { inserted: 0, updated: 0, unchanged: 0, rejected: 0, repeated: 0 };
    const rejected = {};
    tx(db, () => {
      for (const { raw, nn, key } of read) {
        if (seen.has(key)) {
          counts.repeated++;
          continue;
        }
        seen.add(key);
        if (!nn.ok) {
          counts.rejected++;
          rejected[nn.reason] = (rejected[nn.reason] || 0) + 1;
          continue;
        }
        counts[upsert(db, src, nn, raw, { runId: cur.run_id, now, pageUrl: pg.url })]++;
      }
      const found = counts.inserted + counts.updated + counts.unchanged;
      db.prepare('UPDATE cont_runs SET pages = pages + 1, found = found + ?, inserted = inserted + ?, updated = updated + ?, unchanged = unchanged + ?, rejected = rejected + ? WHERE id = ?')
        .run(found, counts.inserted, counts.updated, counts.unchanged, counts.rejected, cur.run_id);
    });
    log(`página ${n}: ${pg.items.length} carta(s)${counts.repeated ? ` (${counts.repeated} já lida(s) nesta coleta)` : ''} · ${counts.inserted} nova(s) · ${counts.updated} alterada(s)${counts.rejected ? ` · ${counts.rejected} rejeitada(s) (${Object.entries(rejected).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}`);
    cur.page++;
    keep();
    if (!pg.items.length) break;
    if (cur.page >= first + nav.limit) {
      if (nav.limit > 1) log(`parou no máximo de ${nav.limit} página(s) da configuração`);
      break;
    }
    if (nav.follow) {
      const nx = pg.nx || { end: 'fim da listagem' };
      if (nx.end) {
        log(`navegação: ${nx.end}`);
        break;
      }
      const sig = sha256(`${nx.method}|${nx.url}|${JSON.stringify(nx.form || [])}`).slice(0, 12);
      cur.visited = cur.visited || [];
      if (cur.visited.includes(sig)) {
        log('navegação: o botão aponta para uma página já lida: fim da listagem');
        break;
      }
      cur.visited.push(sig);
      cur.next = { url: nx.url, method: nx.method || 'GET', form: nx.form || null };
      if (n === 1 || nx.how !== cur.how) log(`navegação (${scrape.NAV_MODES[nav.nav]}): ${nx.how}`);
      cur.how = nx.how;
    } else if (!nav.numbering) break;
    else if (n === 1 && byAddress(src)) log(`navegação (${scrape.NAV_MODES.endereco}): ${scrape.addressUrl(src.nav_url, cur.page)} e seguintes, até ${nav.limit} página(s)`);
    await sleep(jitter(400, 1000));
  }
  return { finished: true };
}

/**
 * Fim da execução de uma configuração:
 * - erro: as cartas da fonte ficam "desatualizadas" (nada é zerado);
 * - nenhuma carta ou queda brusca (abaixo do limite em relação à última coleta boa): alerta e cartas desatualizadas;
 * - normal (base viva): as cartas coletadas que não apareceram saem do estoque e do painel, com o histórico delas, e as
 *   vistas deixam de estar desatualizadas; as cadastradas à mão não mudam.
 */
function finalizeRun(db, cur, result) {
  const run = db.prepare('SELECT * FROM cont_runs WHERE id = ?').get(cur.run_id);
  const src = db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(cur.source_id);
  const now = nowIso();
  let status = 'ok';
  let error = result.error || null;
  let missing = 0;
  const active = "status IN ('disponivel','reservada')";
  if (error) {
    status = 'erro';
    db.prepare(`UPDATE cont_letters SET stale = 1 WHERE source_id = ? AND ${active}`).run(cur.source_id);
  } else {
    const prev = db.prepare("SELECT found, finished_at FROM cont_runs WHERE source_id = ? AND status = 'ok' AND id <> ? ORDER BY id DESC LIMIT 1").get(cur.source_id, run.id);
    const drop = Number(cont.config(db).queda_alerta_pct) || 50;
    // Configuração alterada depois da última coleta boa (ajuste do scraper): o número novo vira a referência
    const adjusted = !!(prev && src && prev.finished_at && src.updated_at > prev.finished_at);
    if (run.found === 0) {
      status = 'alerta';
      error = 'Nenhuma carta encontrada: o site pode ter mudado o layout (confira o XPath) ou estar sem estoque. As cartas da coleta anterior ficaram como desatualizadas.';
    } else if (!adjusted && prev && prev.found >= 5 && run.found < prev.found * (1 - drop / 100)) {
      status = 'alerta';
      error = `Queda brusca: ${run.found} carta(s) contra ${prev.found} na última coleta. As cartas que não apareceram ficaram como desatualizadas.`;
    }
    if (status === 'alerta') {
      db.prepare(`UPDATE cont_letters SET stale = 1 WHERE source_id = ? AND ${active} AND (last_seen_at IS NULL OR last_seen_at < ?)`).run(cur.source_id, run.started_at);
    } else {
      // Base viva: a configuração fica só com as cartas desta coleta. As que não apareceram (vendidas ou fora do site)
      // saem do estoque e do painel, com o histórico delas; as cadastradas à mão não mudam.
      const gone = "source_id = ? AND origin = 'coleta' AND (last_seen_at IS NULL OR last_seen_at < ?)";
      missing = db.prepare(`SELECT COUNT(*) AS n FROM cont_letters WHERE ${gone} AND ${active}`).get(cur.source_id, run.started_at).n;
      tx(db, () => {
        db.prepare(`DELETE FROM cont_letter_events WHERE letter_id IN (SELECT id FROM cont_letters WHERE ${gone})`).run(cur.source_id, run.started_at);
        db.prepare(`DELETE FROM cont_letters WHERE ${gone}`).run(cur.source_id, run.started_at);
      });
    }
  }
  db.prepare('UPDATE cont_runs SET status = ?, error = ?, missing = ?, finished_at = ? WHERE id = ?').run(status, error, missing, now, run.id);
  if (src) db.prepare('UPDATE cont_sources SET last_run_at = ?, last_status = ?, last_count = ?, last_error = ? WHERE id = ?').run(now, status, error && status === 'erro' ? src.last_count : run.found, error, src.id);
  if (error) logLine(db, run.id, error);
  return { status, error, missing };
}

/** Aviso do fim da fila: os administradores recebem o resumo no sino quando houve erro ou alerta. */
async function finishQueue(db, q) {
  // Vale a última execução de cada fonte (a segunda tentativa substitui a primeira)
  const last = [...new Map(q.done.map((d) => [d.source_id, d])).values()];
  const list = last.map((d) => ({ ...d, run: db.prepare(`SELECT r.*, s.name AS source_name, ${cont.partnerNameSql()} AS partner_name FROM cont_runs r
    LEFT JOIN cont_sources s ON s.id = r.source_id LEFT JOIN cont_partners p ON p.id = r.partner_id WHERE r.id = ?`).get(d.run_id) })).filter((d) => d.run);
  const sum = (k) => list.reduce((t, d) => t + (d.run[k] || 0), 0);
  const errors = list.filter((d) => d.run.status === 'erro');
  const alerts = list.filter((d) => d.run.status === 'alerta');
  const summary = { at: nowIso(), trigger: q.trigger, fontes: list.length, erros: errors.length, alertas: alerts.length, encontradas: sum('found'), novas: sum('inserted'), alteradas: sum('updated'), sumiram: sum('missing') };
  setSetting(db, 'cont_ultima_coleta', summary);
  if (!errors.length && !alerts.length) return summary;
  const lines = [...errors, ...alerts].map((d) => `${d.run.partner_name} · ${d.run.source_name}: ${d.run.error || d.run.status}`);
  const failRate = list.length ? errors.length / list.length : 0;
  const title = errors.length ? `Coleta de contempladas: falha em ${errors.length} de ${list.length} fonte(s)` : `Coleta de contempladas: ${alerts.length} alerta(s)`;
  // O aviso fica só no sino dos administradores (sem e-mail: cada envio tem custo no provedor de e-mail)
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  require('./notifications').notify(db, admins.map((a) => a.id), { kind: 'contemplada_coleta', title, body: lines.join(' · ').slice(0, 480), link: '#/contemplada/parceiros', level: failRate >= 0.3 || alerts.length ? 'warn' : 'info' });
  summary.notified = true;
  setSetting(db, 'cont_ultima_coleta', summary);
  return summary;
}

/**
 * Processa a fila até o fim ou até o tempo acabar (padrão 45 s, dentro dos 60 s da Vercel). Uma execução por vez
 * (trava com validade, para não rodar em dobro). Devolve o andamento da fila.
 */
async function work(db, { budgetMs = 45000 } = {}) {
  const lock = getSetting(db, 'cont_lock');
  if (lock && lock.until > Date.now()) return { busy: true, queue: queueStatus(db) };
  setSetting(db, 'cont_lock', { until: Date.now() + budgetMs + 20000, at: nowIso() });
  const deadline = Date.now() + budgetMs;
  const sessions = new Map();
  try {
    const q = getSetting(db, QKEY);
    if (!q || q.finished_at) return { idle: true, queue: queueStatus(db) };
    ensureStandard(db);
    q.invocations = (q.invocations || 0) + 1;
    while (Date.now() < deadline - 6000) {
      if (!q.current) {
        // Fim da fila: as fontes que falharam ganham uma segunda tentativa (uma vez)
        if (!q.pending.length && !q.retried) {
          const failed = [...new Set(q.done.filter((d) => d.status === 'erro').map((d) => d.source_id))];
          q.retried = true;
          if (failed.length) q.pending.push(...failed);
        }
        const next = q.pending.shift();
        if (next == null) break;
        const src = db.prepare('SELECT s.*, p.active AS partner_active FROM cont_sources s JOIN cont_partners p ON p.id = s.partner_id WHERE s.id = ?').get(next);
        if (!src || !src.active || !src.partner_active) continue;
        const r = db.prepare("INSERT INTO cont_runs (source_id, partner_id, trigger, status, user_id, started_at, log) VALUES (?, ?, ?, 'rodando', ?, ?, '[]')")
          .run(src.id, src.partner_id, q.trigger, q.user_id || null, nowIso());
        q.current = { source_id: src.id, run_id: Number(r.lastInsertRowid), page: src.page_start ?? 1, next: null, seen: [], visited: [], plan: null };
        setSetting(db, QKEY, q);
      }
      const r = await stepSource(db, q.current, deadline, sessions);
      if (r.finished) {
        const f = finalizeRun(db, q.current, r);
        q.done.push({ source_id: q.current.source_id, run_id: q.current.run_id, status: f.status });
        q.current = null;
      }
      setSetting(db, QKEY, q);
      if (!r.finished) break;
    }
    let summary = null;
    if (!q.current && !q.pending.length && !q.finished_at) {
      q.finished_at = nowIso();
      setSetting(db, QKEY, q);
      summary = await finishQueue(db, q);
    }
    return { done: !!q.finished_at, queue: queueStatus(db), summary };
  } finally {
    setSetting(db, 'cont_lock', null);
  }
}

const activeSources = (db) => db.prepare('SELECT s.id FROM cont_sources s JOIN cont_partners p ON p.id = s.partner_id WHERE s.active = 1 AND p.active = 1 ORDER BY p.name, s.id').all().map((r) => r.id);

/** "Coletar agora" (todas as configurações) ou uma configuração; processa o que der em ~25 s (a tela continua o resto). */
async function collectNow(db, user, { sourceId = null, budgetMs = 25000 } = {}) {
  requireManage(user);
  const ids = sourceId ? [Number(sourceId)] : activeSources(db);
  if (!ids.length) throw badRequest('Nenhuma configuração ativa para coletar. Cadastre um parceiro e a configuração da lista de cartas.');
  if (sourceId) {
    const src = db.prepare('SELECT s.active, p.active AS partner_active FROM cont_sources s JOIN cont_partners p ON p.id = s.partner_id WHERE s.id = ?').get(Number(sourceId));
    if (!src) throw notFound('Configuração não encontrada.');
    if (!src.active || !src.partner_active) throw badRequest('Configuração (ou parceiro) desativada: ative antes de coletar.');
  }
  enqueue(db, ids, { trigger: 'manual', userId: user.id });
  audit(db, user, 'cont_source', sourceId ? Number(sourceId) : null, 'coleta_manual', { fontes: ids.length });
  return work(db, { budgetMs });
}
/** Continua a fila em andamento (botão "Continuar" da tela). */
async function continueNow(db, user, { budgetMs = 25000 } = {}) {
  requireManage(user);
  return work(db, { budgetMs });
}

/**
 * Agendamento (cron da Vercel às 05h, ou o relógio do servidor fixo): começa a coleta do dia uma vez por dia e continua
 * a fila pendente. fresh: chamada do agendamento diário; auto: servidor fixo (só entre 05h e 08h de Brasília).
 */
async function cronTick(db, { fresh = false, auto = false, budgetMs = 45000 } = {}) {
  const cfg = cont.config(db);
  const hourBR = (new Date().getUTCHours() + 21) % 24;
  const due = cfg.coleta_ativa !== false && getSetting(db, 'cont_dia_coleta') !== todayBR() && (fresh || (auto && hourBR >= 5 && hourBR < 8));
  if (due) {
    setSetting(db, 'cont_dia_coleta', todayBR());
    // Espera aleatória curta antes de começar (as coletas agendadas não saem sempre no mesmo segundo)
    await sleep(jitter(0, 3000));
    const old = getSetting(db, QKEY);
    // Fila de outro dia que não terminou: encerra (a configuração em andamento fica com erro) e começa a do dia
    if (old && !old.finished_at && old.day !== todayBR()) {
      if (old.current) {
        finalizeRun(db, old.current, { finished: true, error: 'coleta interrompida (não terminou no dia)' });
        old.done.push({ source_id: old.current.source_id, run_id: old.current.run_id, status: 'erro' });
        old.current = null;
      }
      old.pending = [];
      old.finished_at = nowIso();
      setSetting(db, QKEY, old);
    }
    const ids = activeSources(db);
    if (ids.length) enqueue(db, ids, { trigger: 'agendada' });
  }
  const q = getSetting(db, QKEY);
  if (!q || q.finished_at) return { idle: true };
  if (!due && (q.invocations || 0) > 60) return { idle: true, reason: 'limite de continuações da fila' };
  return work(db, { budgetMs });
}

/* ------------------------- Teste da configuração ------------------------- */

const kb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const sampleOf = (src, text, doc) => (src.mode === 'json' ? text.slice(0, 3000) : hx.outerHtml(doc || hx.parseHtml(text), 3000));

/**
 * "Testar": abre a primeira página (do site, com o login, ou do HTML anexado), mostra quantas cartas o XPath encontrou,
 * os ajustes automáticos dos caminhos, a lista de todas as cartas lidas, as 5 primeiras em detalhe (bruto e
 * normalizado, com o motivo das rejeitadas), a navegação (no site, segue até 3 páginas; no HTML anexado, mostra para
 * onde iria) e um trecho do HTML para ajustar os caminhos. Não grava nada.
 */
/**
 * Configuração em teste: a salva (source_id) com o que está no formulário por cima (sem gravar) e o HTML anexado (o
 * enviado agora ou, com use_html, o salvo). Devolve { saved, partner, offline, src }.
 */
function testConfig(db, data) {
  const saved = data.source_id ? db.prepare('SELECT * FROM cont_sources WHERE id = ?').get(Number(data.source_id)) : null;
  const partnerId = Number(data.partner_id || saved?.partner_id);
  const partner = db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(partnerId);
  if (!partner) throw notFound('Parceiro não encontrado.');
  // HTML anexado: o enviado agora (ainda não salvo) ou o salvo na configuração
  let offline = null;
  if (typeof data.html === 'string' && data.html.trim()) {
    const h = htmlInput({ page_html: data.html, page_html_name: data.html_name || 'HTML colado' });
    offline = { html: h.html, name: h.name };
  } else if (data.use_html) {
    const h = saved && db.prepare('SELECT name, html FROM cont_source_html WHERE source_id = ?').get(saved.id);
    if (!h) throw badRequest('Esta configuração ainda não tem HTML anexado.');
    offline = { html: h.html, name: h.name };
  }
  const { html: _h, html_name: _n, use_html: _u, page_html: _p, page_html_name: _pn, remove_html: _r, ...rest } = data;
  const base = { name: 'teste', ...(saved ? publicSource(saved) : {}), ...rest };
  if (offline && !String(base.url || '').trim()) base.url = 'https://parceiro.exemplo/';
  const input = sourceInput(db, base, null, { lenient: true });
  const src = { mode: 'html', method: 'GET', page_start: 1, max_pages: 1, fields: '{}', nav_mode: 'nenhuma', ...(saved || {}), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  src.partner_id = partner.id;
  src.id = saved?.id || 0;
  return { saved, partner, offline, src };
}

/** Primeira página da configuração em teste: o HTML anexado (sem acessar o site) ou a do site (com o login). */
async function testPage(partner, src, offline, log) {
  if (offline) {
    if (src.mode === 'json') throw badRequest('O HTML anexado vale para a página HTML (XPath). Na API JSON, teste no site.');
    log.push(`HTML anexado: ${offline.name} (${kb(Buffer.byteLength(offline.html))}), sem acessar o site`);
    return { session: null, res: { status: 200, text: offline.html, url: src.url, type: 'text/html' } };
  }
  let session;
  try {
    session = await openSession(partner, (t) => log.push(t));
  } catch (e) {
    return { error: `Login: ${e.message}` };
  }
  try {
    return { session, res: await sourceRequest(session, src, src.page_start ?? 1) };
  } catch (e) {
    return { session, error: e.message };
  }
}

async function testSource(db, user, data = {}, { nav = true } = {}) {
  requireManage(user);
  const { saved, partner, offline, src } = testConfig(db, data);
  const log = [];
  const out = { ok: false, log, origin: offline ? 'html' : 'site', url: offline ? null : pageUrl(src, src.page_start ?? 1) };
  const pg = await testPage(partner, src, offline, log);
  if (pg.error) {
    out.error = pg.error;
    return out;
  }
  const { session } = pg;
  let { res } = pg;
  out.status = res.status;
  out.content_type = res.type;
  if (res.status >= 400) {
    out.error = `O site respondeu HTTP ${res.status}.`;
    out.sample_html = res.text.slice(0, 1500);
    return out;
  }
  const listing = isListing(src);
  out.kind = listing ? 'listagem' : 'tabela';
  if (!src.item_path && !listing) {
    out.error = 'Página aberta. Agora informe o XPath (ou o caminho no JSON) de cada carta, usando o trecho abaixo. Se as cartas aparecem em blocos (cards), escolha o tipo de página "Listagem".';
    out.sample_html = sampleOf(src, res.text);
    return out;
  }
  const admins = listing ? knownAdmins(db) : [];
  // A primeira página como a coleta lê: o HTML e, no site, a fonte de dados da página (cartas montadas por JavaScript)
  let rp;
  try {
    rp = await readPage(db, session, src, res, { n: 1, nav: navigation(src), admins, offline: !!offline });
  } catch (e) {
    out.error = e.message;
    out.sample_html = sampleOf(src, res.text);
    return out;
  }
  const { ex } = rp;
  res = rp.res;
  if (rp.pd?.ex) {
    out.data_source = {
      used: true, continuation: !!rp.pd.continuation, url: rp.pd.url, how: rp.pd.how, count: rp.pd.count, html_items: rp.pd.html_items, columns: rp.pd.columns, path: rp.pd.path,
      map: (rp.pd.map || []).map((m) => ({ ...m, label: FIELDS[m.key] || m.key })), tried: rp.pd.tried,
    };
  } else if (rp.pd?.none) out.data_source = { used: false, tried: rp.pd.tried, html_items: rp.pd.html_items, scripts: rp.pd.scripts || 0 };
  else if (offline && src.mode !== 'json' && ex.doc) {
    const decl = pagedata.declared(ex.doc, src.url);
    if (decl.length) out.data_source = { used: false, offline: true, declared: decl.slice(0, 3) };
  }
  if (listing) {
    out.cards = ex.cards;
    // Página de cada card: no site, abre até 3 para mostrar o que completa; no HTML anexado, mostra o que faria
    const need = ex.items.filter((raw) => raw.link && cardMissing(raw).length);
    if (src.card_open && need.length) {
      if (offline) out.card_pages = { offline: true, count: need.length, missing: [...new Set(need.flatMap(cardMissing))].map((k) => FIELDS[k]) };
      else {
        const ctx = cardsLib.context(admins);
        const pages = [];
        for (const raw of need.slice(0, 3)) {
          const before = cardMissing(raw).map((k) => FIELDS[k]);
          try {
            await sleep(jitter(300, 800));
            const r = await request(session, raw.link, { headers: parseJson(src.headers, {}) || {}, timeout: 15000 });
            if (r.status >= 400) throw new Error(`o site respondeu HTTP ${r.status}`);
            const got = fillCard(raw, cardsLib.readDetail(hx.parseHtml(scrape.cleanHtml(r.text)), ctx));
            pages.push({ url: raw.link, missing: before, got: Object.fromEntries(Object.entries(got).map(([k, v]) => [FIELDS[k] || k, v])) });
          } catch (e) {
            pages.push({ url: raw.link, missing: before, error: e.message });
          }
        }
        out.card_pages = { offline: false, count: need.length, opened: pages };
      }
    } else if (need.length) out.card_pages = { off: true, count: need.length, missing: [...new Set(need.flatMap(cardMissing))].map((k) => FIELDS[k]) };
  }
  const adminCache = new Map();
  const read = ex.items.map((raw) => ({ raw, n: normalizeItem(db, raw, src, adminCache) }));
  // De onde veio cada campo: a coluna da tabela (número e nome), a linha de grupo, a página, o termo ou o valor fixo
  if (src.mode !== 'json' && ex.doc) {
    try {
      out.map = tablesLib.fieldMap(ex.doc, ex.nodes || [], ex.plan, ex.fields || parseJson(src.fields, {}), ex.items, { labels: FIELDS, found: ex.term_found || {} });
      // Dupla validação: a coluna de cada campo conferida pelo nome (ok, trocada, sem coluna…)
      if (out.map && ex.checks) for (const e of out.map.fields) if (ex.checks[e.key]) e.check = ex.checks[e.key];
    } catch {
      out.map = null;
    }
  } else if (src.mode === 'json') {
    const conf = parseJson(src.fields, {});
    out.map = {
      fields: Object.entries(conf).filter(([, f]) => f).map(([k, f]) => {
        const withValue = ex.items.filter((it) => it[k]);
        return { key: k, label: FIELDS[k] || k, path: f.path || '', term: f.term || '', regex: f.regex || '', value: f.value || '', filled: withValue.length, total: ex.items.length, example: String(withValue[0]?.[k] || '').slice(0, 80), where: f.path ? 'json' : f.term ? 'texto da carta' : 'valor fixo', ...(ex.term_found?.[k] ? { term_found: ex.term_found[k] } : {}) };
      }),
      free_columns: [], header_source: null, columns: null,
    };
  }
  out.items_found = ex.items.length;
  // Tabela incompleta: a página diz que tem mais linhas (ou mais páginas) do que as lidas
  if (src.mode !== 'json' && ex.doc && !rp.data) {
    const p = tablesLib.pagingOf(ex.doc, { rows: ex.items.length });
    if (p) out.paging = { ...p, advice: tablesLib.pagingAdvice(p, { origin: out.origin, nav: navigation(src).limit > 1, unit: listing ? 'carta(s)' : 'linha(s)' }) };
  }
  out.notes = ex.notes || [];
  out.adjusted = !!ex.adjusted;
  out.effective = ex.adjusted ? ex.effective : null;
  out.rejected = read.filter((x) => !x.n.ok).length;
  out.list = read.slice(0, 200).map(({ raw, n }) => ({
    ok: n.ok, reason: n.reason || null, administradora: n.ok ? n.letter.administrator_name || raw.administradora || '' : raw.administradora || '',
    segmento: n.ok ? n.letter.segment : raw.segmento || '', credito: n.ok ? n.letter.credit : raw.credito || '', entrada: n.ok ? n.letter.down_payment : raw.entrada || '',
    prazo: n.ok ? n.letter.term : raw.prazo || '', parcela: n.ok ? n.letter.installment : raw.parcela || '',
    ...(listing ? { link: raw.link || null, codigo: raw.codigo || null } : {}),
  }));
  const shown = (raw) => Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_')));
  out.sample = read.slice(0, 5).map(({ raw, n }) => ({ raw: shown(raw), ok: n.ok, reason: n.reason || null, letter: n.ok ? n.letter : null, confidence: n.confidence ?? null, notes: n.notes || [], metrics: n.ok ? cont.metrics(n.letter) : null }));
  if (src.mode === 'json') out.sample_html = (ex.items.length ? JSON.stringify(hx.jsonPath(parseJson(res.text, {}), src.item_path)?.[0] ?? null, null, 2) : res.text).slice(0, 3000);
  else out.sample_html = ex.nodes && ex.nodes.length ? hx.outerHtml(ex.nodes[0], 3000) : hx.outerHtml(ex.doc, 3000);
  out.ok = ex.items.length > 0 && out.sample.some((x) => x.ok);
  if (!ex.items.length) {
    out.error = listing
      ? 'Nenhum card com valores em R$ apareceu nesta página. Confira o trecho abaixo (a página pode montar os cards por JavaScript) ou informe o XPath de um card.'
      : 'O XPath (ou caminho) da carta não encontrou nada nesta página. Veja o trecho da página abaixo para ajustar.';
    // No site, nada; no HTML anexado (como o navegador mostra), as cartas: a página monta as cartas por JavaScript
    if (!offline && src.mode === 'html') {
      const tried = rp.pd?.tried || [];
      const triedText = tried.length ? ` O CRM procurou a fonte de dados da página (${tried.length} endereço(s) testado(s)) e nenhum trouxe as cartas.` : ' O CRM não achou o endereço de dados nos scripts da página.';
      let attached = 0;
      const h = saved && db.prepare('SELECT html FROM cont_source_html WHERE source_id = ?').get(saved.id);
      if (h) {
        try {
          attached = extractItems(src, h.html, { admins }).items.length;
        } catch {
          attached = 0;
        }
      }
      if (attached || tried.length) {
        out.hint = `${attached ? `No HTML anexado o mesmo XPath acha ${attached} carta(s), mas na página que o site entrega ao coletor não acha nenhuma: as cartas aparecem por JavaScript.` : 'As cartas desta página aparecem por JavaScript.'}${triedText} Use o modo API (JSON) com o endereço que a página chama (F12 › Rede › Fetch/XHR) ou a numeração ({pagina}) desse endereço.`;
      }
    }
  }
  if (nav) out.nav = await testNav(db, src, { session, offline: !!offline, ex, res, read, adminCache, rp });
  return out;
}

/** Navegação no teste: no site, segue até 3 páginas (com as cartas novas de cada uma); no HTML anexado, mostra o pedido seguinte. */
async function testNav(db, src, { session, offline, ex, res, read, adminCache, rp = null }) {
  const nav = navigation(src);
  const info = { mode: nav.nav, label: scrape.NAV_MODES[nav.nav], numbering: nav.numbering, limit: nav.limit, pages: [{ n: 1, url: offline ? null : res.url, items: ex.items.length, fresh: ex.items.length, ...(rp?.data ? { how: 'fonte de dados da página' } : {}) }], next: null, end: null, data: rp?.carry ? { url: rp.carry.url } : null };
  if (byAddress(src)) {
    const start = src.page_start ?? 1;
    info.address = { base: src.nav_url, first: pageUrl(src, start), second: pageUrl(src, start + 1), last: pageUrl(src, start + nav.limit - 1), pages: nav.limit };
  }
  if (src.mode === 'json' && (src.nav_mode === 'proxima' || src.nav_mode === 'carregar_mais')) info.end = 'na API JSON os botões não valem: use a numeração ({pagina})';
  if (nav.limit < 2 || !ex.items.length) {
    if (nav.nav === 'nenhuma' && !nav.numbering) info.end = rp?.data ? 'sem nenhuma ação: a fonte de dados da página traz todas as cartas' : 'sem nenhuma ação: só esta página';
    else if (!ex.items.length) info.end = 'sem cartas na primeira página';
    else info.end = 'máximo de 1 página na configuração';
    return info;
  }
  const seen = new Set(read.map(({ raw, n }) => seenKey(n, raw)));
  let cur = { ex, res, last: null, nx: rp ? rp.nx : null, data: rp?.carry || null };
  for (let n = 2; n <= Math.min(3, nav.limit); n++) {
    let nx;
    if (nav.follow) {
      nx = cur.nx || nextOf(src, nav, cur.ex, cur.res, cur.last, n - 1);
      if (nx.end) {
        info.end = nx.end;
        break;
      }
    } else nx = { url: pageUrl(src, (src.page_start ?? 1) + n - 1), method: src.method || 'GET', how: byAddress(src) ? 'URL padrão + número da página' : 'numeração no endereço', numbered: true };
    if (offline) {
      info.next = { url: nx.url, method: nx.method || 'GET', how: nx.how, fields: nx.form ? nx.form.length : 0 };
      break;
    }
    await sleep(jitter(400, 1000));
    let r;
    try {
      r = nx.numbered ? await sourceRequest(session, src, (src.page_start ?? 1) + n - 1) : await followRequest(session, src, nx);
    } catch (e) {
      info.end = `página ${n}: ${e.message}`;
      break;
    }
    if (r.status >= 400) {
      info.end = `página ${n}: o site respondeu HTTP ${r.status}`;
      break;
    }
    let p2;
    const last = { url: nx.url, method: nx.method || 'GET', form: nx.form || null };
    try {
      p2 = await readPage(db, session, src, r, { n, nav, prevPlan: cur.ex.plan || null, data: cur.data, last, admins: isListing(src) ? knownAdmins(db) : [] });
    } catch (e) {
      info.end = `página ${n}: ${e.message}`;
      break;
    }
    const e2 = p2.ex;
    let fresh = 0;
    for (const raw of e2.items) {
      const k = seenKey(normalizeItem(db, raw, src, adminCache), raw);
      if (!seen.has(k)) fresh++;
      seen.add(k);
    }
    info.pages.push({ n, url: r.url, method: nx.method || 'GET', how: nx.how, items: e2.items.length, fresh });
    if (!e2.items.length || !fresh) {
      info.end = e2.items.length ? `página ${n} só com cartas já lidas: fim da listagem` : `página ${n} sem cartas: fim da listagem`;
      break;
    }
    cur = { ex: e2, res: p2.res, last, nx: p2.nx, data: p2.carry };
    if (n === Math.min(3, nav.limit)) info.end = nav.limit > 3 ? `o teste para na página 3 (a coleta segue até ${nav.limit})` : `máximo de ${nav.limit} página(s) da configuração`;
  }
  return info;
}

/**
 * "Testar acesso": faz o login do parceiro com os dados do formulário (ainda não salvos; a senha em branco usa a salva)
 * e mostra o caminho: a página de login, os cookies da sessão e, se informada, a página que abre depois do login (com o
 * título e um aviso quando ainda pede a senha). Não grava nada.
 */
/**
 * Reconhecer campos (página em tabela): acha a tabela das cartas no HTML anexado (ou na página do site), lê o nome de
 * cada coluna e liga ao campo do modelo padrão. Devolve o XPath da tabela, o caminho de cada campo, o mapa das colunas e
 * uma prévia das cartas lidas com esse mapa (os termos e valores fixos já configurados entram também). Não grava nada:
 * a tela preenche o formulário; o usuário testa no site e salva.
 */
// Como o campo foi achado no card (listagem) ou na tabela, em palavras para a tela
const HOW_FIELD = {
  nome: 'pelo nome no card', formato: 'pelo formato do valor', logo: 'pelo logo da administradora', 'cabeçalho': 'pelo nome da coluna',
  'maior valor': 'o maior valor do card', link: 'o link do card', 'configuração': 'o caminho ou termo do formulário',
};

/**
 * Tabela ou listagem: a que lê mais cartas com crédito e entrada. A tabela vence quando os cards achados são as próprias
 * linhas dela (ou quando lê quase tantas cartas quanto os cards); a escolha do formulário desempata.
 */
function pickKind(tab, lst, hint) {
  const tabRows = tab.ok ? tab.rows : 0;
  const tabGood = tab.ok && !!tab.fields.credito && !!tab.fields.entrada;
  const c = lst?.cards;
  const lstGood = c ? Math.min(c.fields?.credito || 0, c.fields?.entrada || 0) : 0;
  const rowsAsCards = !!c?.count && lst.nodes.every((n) => n.tag === 'tr');
  if (hint === 'listagem' && lstGood >= Math.max(1, tabGood ? tabRows : 0) && !rowsAsCards) return 'listagem';
  if (tabGood && (rowsAsCards || lstGood <= tabRows * 1.5)) return 'tabela';
  if (lstGood >= 1 && !rowsAsCards) return 'listagem';
  if (tab.ok) return 'tabela';
  if (lstGood >= 1) return 'listagem';
  return null;
}

/**
 * Reconhecer campos (HTML anexado ou site): descobre se a página é tabela ou listagem, acha a tabela (ou os cards) e o
 * campo de cada coluna, e monta o teste dos campos com tudo o que foi reconhecido (para validar com a tela do site):
 * de onde vem cada campo, exemplos e a lista de cartas lidas. config: a configuração dos campos que o "Validar" aplica
 * no formulário (o reconhecido mais o que o formulário já tinha nos outros campos). paging: aviso de tabela incompleta.
 */
async function recognizeSource(db, user, data = {}) {
  requireManage(user);
  const { partner, offline, src } = testConfig(db, data);
  if (src.mode === 'json') throw badRequest('Reconhecer campos vale para a página HTML. Na API JSON, informe o caminho de cada campo.');
  const log = [];
  const out = { ok: false, log, origin: offline ? 'html' : 'site' };
  const pg = await testPage(partner, src, offline, log);
  if (pg.error) {
    out.error = pg.error;
    return out;
  }
  const { res } = pg;
  if (res.status >= 400) {
    out.error = `O site respondeu HTTP ${res.status}.`;
    return out;
  }
  const url = offline ? src.url : res.url;
  let doc = hx.parseHtml(res.text);
  const admins = knownAdmins(db);
  const hint = isListing(src) ? 'listagem' : 'tabela';
  let tab = tablesLib.recognize(doc, { itemPath: hint === 'tabela' ? src.item_path || '' : '', admins, labels: FIELDS });
  let lst = null;
  try {
    lst = cardsLib.readListing(doc, { itemPath: hint === 'listagem' ? src.item_path || '' : '', pageUrl: url, labels: FIELDS, admins });
  } catch {
    lst = null;
  }
  // Tabela (ou lista) montada por JavaScript, vazia no HTML do site: reconhece a fonte de dados da página (o endereço de
  // dados que a página lê), como a coleta faz
  let pageHtml = res.text;
  if (!offline && (!tab.ok || !tab.rows) && !lst?.cards?.count) {
    const pd = await pageData(db, pg.session, src, res, { doc, items: [] }, { admins });
    if (pd?.ex) {
      const t = pagedata.toTable(pd.res.text);
      pageHtml = t.html;
      const own = tablesLib.headerTable(doc);
      doc = hx.parseHtml(t.html);
      tab = tablesLib.recognize(doc, { itemPath: '//table[@data-fonte-dados]', admins, labels: FIELDS });
      // O XPath da tabela continua o da página (a coleta acha a tabela vazia e lê a fonte de dados dela)
      if (tab.ok && own?.path) tab.table_path = own.path;
      lst = null;
      out.data_source = { used: true, url: pd.url, how: pd.how, count: pd.count, html_items: 0, columns: pd.columns, path: pd.path, tried: pd.tried };
      tab.notes = [`A tabela vem vazia no HTML do site: a página monta as linhas por JavaScript. Os campos foram reconhecidos na fonte de dados da página (${pd.url || 'dados embutidos'}, ${pd.count} item(ns)); a coleta lê as cartas dela.`, ...(tab.notes || [])];
    } else if (pd?.none) out.data_source = { used: false, tried: pd.tried, html_items: 0, scripts: pd.scripts || 0 };
  }
  const kind = pickKind(tab, lst, hint);
  out.kind_hint = hint;
  if (!kind) {
    // Nem tabela nem cards: o aviso da tabela (ele explica a listagem e o HTML como o navegador mostra)
    Object.assign(out, tab, { ok: false });
    return out;
  }
  out.kind = kind;
  const has = (f) => !!(f && (f.path || f.term || f.value));
  const pick = (f) => Object.fromEntries(Object.entries({ path: f.path, col: f.col, term: f.term, regex: f.regex, value: f.value }).filter(([, v]) => v));
  // Com o tipo trocado, os caminhos do formulário eram do outro tipo de página (coluna da tabela × trecho do card): ficam
  // de fora, com o termo que dependia deles; o valor fixo e o termo sem caminho continuam
  let conf = parseJson(src.fields, {});
  const dropped = kind === hint ? [] : Object.keys(conf).filter((k) => conf[k]?.path);
  if (dropped.length) {
    conf = Object.fromEntries(Object.entries(conf).map(([k, f]) => [k, f && pick({ term: f.path ? '' : f.term, regex: f.path ? '' : f.regex, value: f.value })]));
  }
  // Configuração para validar: na tabela, o caminho (e o termo) reconhecido de cada campo, mantendo o termo, a expressão e o
  // valor fixo que o formulário já tinha; os outros campos do formulário ficam como estão. Na listagem, os campos são
  // reconhecidos em cada card (automático): ficam só os do formulário, que valem por cima.
  const config = {};
  let recognized = {};
  if (kind === 'tabela') {
    Object.assign(out, tab);
    out.item_path = tab.table_path;
    recognized = tab.fields;
    for (const k of Object.keys(FIELDS)) {
      const r = recognized[k];
      const f = conf[k] || {};
      if (r) config[k] = pick({ path: r.path, col: r.col, term: r.term || f.term, regex: r.term ? '' : f.regex, value: f.value });
      else if (has(f)) config[k] = pick(f);
    }
    if (hint === 'listagem') out.notes = [`A página tem uma tabela com as cartas: o tipo de página passa a "Tabela" (cada linha da tabela é uma carta).`, ...(out.notes || [])];
  } else {
    out.item_path = lst.cards.path;
    out.cards = lst.cards;
    out.notes = [...(hint === 'tabela' ? ['As cartas estão em blocos (cards), não numa tabela: o tipo de página passa a "Listagem".'] : []), ...(lst.notes || [])];
    out.fields = {};
    for (const k of Object.keys(FIELDS)) if (has(conf[k])) config[k] = pick(conf[k]);
  }
  out.kind_changed = kind !== hint;
  if (dropped.length) out.notes = [...(out.notes || []), `Os caminhos que estavam no formulário (${dropped.map((k) => FIELDS[k] || k).join(', ')}) eram do outro tipo de página e ficam de fora.`];
  out.config = config;
  out.keep = Object.keys(config).filter((k) => !recognized[k]);
  // Teste dos campos com a configuração reconhecida: a lista das cartas lidas e de onde vem cada campo
  const trial = { ...src, mode: 'html', page_kind: kind, item_path: out.item_path, fields: JSON.stringify(config) };
  let ex = null;
  try {
    ex = extractItems(out.data_source?.used ? { ...trial, item_path: '//table[@data-fonte-dados]' } : trial, pageHtml, { pageUrl: url, admins: kind === 'listagem' ? admins : [] });
  } catch (e) {
    out.preview = { items: 0, ok: 0, list: [], error: e.message };
  }
  const MAIN = tablesLib.MAIN;
  if (ex) {
    const cache = new Map();
    const read = ex.items.map((raw) => ({ raw, n: normalizeItem(db, raw, trial, cache) }));
    out.preview = {
      items: read.length,
      ok: read.filter((x) => x.n.ok).length,
      list: read.slice(0, 200).map(({ raw, n }) => ({
        ok: n.ok, reason: n.reason || null, codigo: raw.codigo || null, administradora: n.ok ? n.letter.administrator_name || raw.administradora || '' : raw.administradora || '',
        segmento: n.ok ? n.letter.segment : raw.segmento || '', credito: n.ok ? n.letter.credit : raw.credito || '', entrada: n.ok ? n.letter.down_payment : raw.entrada || '',
        prazo: n.ok ? n.letter.term : raw.prazo || '', parcela: n.ok ? n.letter.installment : raw.parcela || '', saldo: n.ok ? n.letter.balance : raw.saldo || '',
        parcelas: raw.parcelas || null, grupo: raw.grupo || null, cota: raw.cota || null, status: raw.status || null, link: raw.link || null,
      })),
    };
    // Campo a campo: de onde veio (coluna, linha de grupo, nome no card…), o caminho ou termo, exemplos e quantas cartas tiveram valor
    const total = ex.items.length;
    const rows = [];
    if (kind === 'tabela') {
      let map = null;
      try {
        map = tablesLib.fieldMap(ex.doc, ex.nodes || [], ex.plan, config, ex.items, { labels: FIELDS, found: ex.term_found || {} });
      } catch {
        map = null;
      }
      for (const f of map?.fields || []) {
        const col = tab.columns.find((c) => c.key === f.key);
        const how = recognized[f.key]
          ? f.key === 'link' ? 'link de cada linha' : tab.group?.key === f.key ? 'linha de grupo' : col ? (col.how === 'nome' ? 'pelo nome da coluna' : 'pelo formato dos valores') : 'termo fixo na coluna'
          : null;
        rows.push({ ...f, source: recognized[f.key] ? 'reconhecido' : 'formulário', how });
      }
    } else {
      for (const k of Object.keys(FIELDS)) {
        const withValue = ex.items.filter((it) => it[k]);
        if (!withValue.length && !config[k]) continue;
        const f = config[k] || {};
        rows.push({
          key: k, label: FIELDS[k], source: config[k] ? 'formulário' : 'automático', how: config[k] ? HOW_FIELD['configuração'] : HOW_FIELD[lst.cards.field_how?.[k]] || 'pelo nome no card',
          where: config[k] ? (f.path ? 'carta' : f.term ? 'texto da carta' : 'valor fixo') : 'card', path: f.path || '', term: f.term || '', regex: f.regex || '', value: f.value || '',
          filled: withValue.length, total, example: String(withValue[0]?.[k] || '').slice(0, 80), examples: tablesLib.examplesOf(withValue, k),
          ...(ex.term_found?.[k] ? { term_found: ex.term_found[k] } : {}),
        });
      }
    }
    // Os campos principais que não vieram: aparecem no teste para ajustar
    const got = new Set(rows.filter((r) => r.filled || r.value).map((r) => r.key));
    if (got.has('parcelas')) ['parcela', 'prazo'].forEach((k) => got.add(k));
    for (const k of MAIN) if (!got.has(k) && !rows.some((r) => r.key === k)) rows.push({ key: k, label: FIELDS[k], source: 'faltando', how: null, where: null, path: '', term: '', value: '', filled: 0, total, example: '', examples: [] });
    out.field_rows = rows.sort((a, b) => Object.keys(FIELDS).indexOf(a.key) - Object.keys(FIELDS).indexOf(b.key));
    if (kind === 'listagem') out.missing = MAIN.filter((k) => !got.has(k));
  }
  // Tabela incompleta: a página diz que tem mais linhas (ou mais páginas) do que as lidas
  const p = tablesLib.pagingOf(doc, { rows: kind === 'tabela' ? tab.rows : lst.cards.count });
  if (p) out.paging = { ...p, advice: tablesLib.pagingAdvice(p, { origin: out.origin, nav: navigation(src).limit > 1, unit: kind === 'tabela' ? 'linha(s)' : 'carta(s)' }) };
  out.ok = true;
  return out;
}

async function testAccess(db, user, data = {}) {
  requireManage(user);
  const saved = data.id ? db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(Number(data.id)) : null;
  if (data.id && !saved) throw notFound('Parceiro não encontrado.');
  // Os dados de acesso do formulário valem por cima do cadastro salvo (o nome e o resto do cadastro não importam para o teste)
  const access = Object.fromEntries(Object.entries(data).filter(([k]) => ['site', 'auth_mode', 'username', 'password', 'clear_password', 'headers'].includes(k) || k.startsWith('login_')));
  const o = partnerInput({ ...(saved ? {} : { auth_mode: 'none' }), ...access, name: clean(data.name) || saved?.name || 'teste' }, saved);
  const partner = { ...(saved || {}), ...o };
  const log = [];
  const out = { ok: false, log, auth_mode: partner.auth_mode || 'none' };
  let session;
  try {
    session = await openSession(partner, (t) => log.push(t));
  } catch (e) {
    out.error = `Login: ${e.message}`;
    return out;
  }
  out.cookies = [...session.jar.keys()].slice(0, 20);
  out.token = !!session.auth;
  if (partner.auth_mode === 'none' || !partner.auth_mode) log.push('sem login: o coletor abre as páginas como visitante');
  const target = clean(data.test_url) || partner.site || null;
  if (target) {
    try {
      const r = await request(session, checkUrl(target, 'Página para conferir'));
      const doc = hx.parseHtml(r.text);
      out.page = {
        url: r.url, status: r.status, title: hx.squash(hx.xpathText('//title', doc)).slice(0, 160) || null,
        asks_password: hx.xpathNodes('//input[@type="password"]', doc).length > 0, size: kb(Buffer.byteLength(r.text)),
      };
      log.push(`página aberta com a sessão: ${r.url} (HTTP ${r.status})`);
      if (out.page.asks_password && partner.auth_mode !== 'none') out.warning = 'A página aberta depois do login ainda pede a senha: o login pode não ter funcionado (confira o usuário, a senha e os nomes dos campos).';
    } catch (e) {
      out.page = { url: target, error: e.message };
    }
  }
  out.ok = !out.warning && !(out.page && (out.page.error || out.page.status >= 400));
  return out;
}

/** Histórico das execuções (tela de parceiros). */
function listRuns(db, user, q = {}) {
  requireManage(user);
  return { runs: runs(db, { sourceId: q.fonte || null, limit: Math.min(100, Number(q.limit) || 30) }), queue: queueStatus(db), last_collection: getSetting(db, 'cont_ultima_coleta') || null };
}

module.exports = {
  FIELDS, listRuns, overview, savePartner, removePartner, saveSource, removeSource, activateSource, testSource, recognizeSource, testAccess, collectNow, continueNow, cronTick, work, runs, queueStatus,
  parseMoney, parseParcelas, parseSegment, parseStatus, normalizeItem, extractItems, checkUrl,
  reapplyTerms, ensureStandard, termsOverview, saveTerm, removeTerm, applyTermsNow,
};
