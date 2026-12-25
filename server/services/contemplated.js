'use strict';
/**
 * Cartas contempladas (módulo Contemplada): estoque de cartas dos parceiros, com
 * - métricas de cada carta: entrada (R$ e %), taxa de parcela (parcela / crédito), saldo devedor (R$ e % do crédito),
 *   custo total e CET (taxa mensal que iguala o valor financiado — crédito menos entrada — às parcelas);
 * - comissão da Vero somada à entrada (régua do painel: 2, 3, 5 ou 10%, padrão definido pelo administrador);
 * - painel com filtros e ordenação, destaques de imóvel e veículo, ranking por característica (com o Match Perfeito no
 *   topo) e junção manual ou automática (fluxo de parcelas por faixa de meses, já que cada carta tem o seu prazo);
 * - junção só com cartas da mesma administradora e do mesmo segmento (o crédito de administradoras diferentes não se soma);
 * - proposta por link a partir da junção (sempre para um cliente escolhido antes) e disparo para a comunidade no WhatsApp.
 * O parceiro (fonte) aparece só para a equipe: a proposta e a mensagem da comunidade nunca mostram de onde veio a carta.
 */
const { getSetting, setSetting, tx, nextCode } = require('../db');
const { nowIso, badRequest, notFound, forbidden, clean, toNumber, isValidEmail } = require('../util');
const { audit, loadContact, isManager, requireWrite } = require('../core');
const perms = require('../permissions');
const terms = require('./contemplated-terms');

const SEGMENTS = { imovel: 'Imóvel', veiculo: 'Veículo', servico: 'Serviços' };
const STATUS = { disponivel: 'Disponível', reservada: 'Reservada', vendida: 'Vendida', indisponivel: 'Indisponível' };
const ORDER = {
  recente: 'Mais recente', credito: 'Valor do crédito', parcela: 'Valor da parcela', entrada_pct: 'Percentual de entrada', prazo: 'Prazo', cet: 'CET',
  taxa_parcela: 'Taxa de parcela', saldo_pct: 'Percentual do saldo devedor',
};

const DEFAULT_TEMPLATE = `🔑 *CARTA CONTEMPLADA · {segmento}*

🏦 Administradora: *{administradora}*
💰 Crédito: *{credito}*
✅ Entrada: *{entrada}*
📆 Parcelas: *{parcelas}*
📊 Saldo devedor: {saldo}

Código: {codigo}
Tem interesse? Chame a Vero Consórcios no privado. 📲`;

const DEFAULT_TEMPLATE_JUNCAO = `🧩 *JUNÇÃO DE CARTAS CONTEMPLADAS · {segmento}*

🏦 Administradora: *{administradora}*
💰 Crédito total: *{credito}*
✅ Entrada total: *{entrada}*
📆 Parcelas:
{fluxo}

{cartas}

Tem interesse? Chame a Vero Consórcios no privado. 📲`;

const DEFAULTS = {
  comissao_pct: 3,
  comissao_base: 'entrada',
  coleta_ativa: true,
  queda_alerta_pct: 50,
  aprovadores: [],
  compras_responsavel: null,
  comunidade: { instance_id: null, group_jid: '', group_name: '', group_kind: '', group_link: '', modelo: DEFAULT_TEMPLATE, modelo_juncao: DEFAULT_TEMPLATE_JUNCAO },
  // Aviso de cada carta oferecida pela LP de venda num grupo do WhatsApp (ex.: VERO Notificações), pelo WhatsApp Lite
  aviso_lp: { ativo: true, instance_id: null, group_jid: '', group_name: '', group_kind: '', group_link: '' },
};

/** Configuração do módulo (comissão, comunidade, aprovadores das compras, aviso das cartas da LP e alertas da coleta). */
function config(db) {
  const s = getSetting(db, 'contemplada') || {};
  return { ...DEFAULTS, ...s, comunidade: { ...DEFAULTS.comunidade, ...(s.comunidade || {}) }, aviso_lp: { ...DEFAULTS.aviso_lp, ...(s.aviso_lp || {}) } };
}

/* ------------------------- Números e formatação ------------------------- */

const round2 = (n) => Math.round(n * 100) / 100;
const fold = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const BRL = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const PCT = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })}%`);
const num = (v) => {
  try {
    const n = toNumber(v);
    return n == null ? null : n;
  } catch {
    return null;
  }
};

/** Taxa mensal de um fluxo de parcelas (mês 1 em diante) que iguala o valor financiado; null quando não se aplica. */
function monthlyRate(financed, flows) {
  if (!(financed > 0) || !flows.length || flows.some((f) => !Number.isFinite(f))) return null;
  const pv = (i) => {
    let s = 0;
    let d = 1;
    for (let m = 0; m < flows.length; m++) {
      d /= 1 + i;
      s += flows[m] * d;
    }
    return s;
  };
  let lo = -0.2;
  let hi = 1;
  if (pv(lo) < financed || pv(hi) > financed) return null;
  for (let k = 0; k < 70; k++) {
    const mid = (lo + hi) / 2;
    if (pv(mid) > financed) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
/** Mesmo cálculo para parcelas iguais (fórmula fechada, mais rápida para listas grandes). */
function annuityRate(financed, p, n) {
  if (!(financed > 0) || !(p > 0) || !(n > 0)) return null;
  const pv = (i) => (Math.abs(i) < 1e-12 ? p * n : (p * (1 - (1 + i) ** -n)) / i);
  let lo = -0.2;
  let hi = 1;
  if (pv(lo) < financed || pv(hi) > financed) return null;
  for (let k = 0; k < 70; k++) {
    const mid = (lo + hi) / 2;
    if (pv(mid) > financed) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Teto da régua de comissão (de 0 a 10%, de 0,1 em 0,1). */
const COMMISSION_MAX = 10;
const clampCommission = (v) => Math.round(Math.max(0, Math.min(COMMISSION_MAX, Number(v) || 0)) * 10) / 10;

/** Comissão da régua: percentual (0 a 10, uma casa) e base (entrada ou crédito). */
function commissionFrom(db, q = {}) {
  const cfg = config(db);
  let pct = num(q.comissao ?? q.commission_pct);
  if (pct == null) pct = Number(cfg.comissao_pct) || 0;
  pct = clampCommission(pct);
  const base = (q.comissao_base || cfg.comissao_base) === 'credito' ? 'credito' : 'entrada';
  return { pct, base };
}

/**
 * Métricas de uma carta com a comissão já somada à entrada:
 * entrada %, taxa de parcela (parcela / crédito), saldo (prazo × parcela, quando o site não informa) e % do saldo,
 * custo total (entrada + saldo − crédito) e CET mensal e anual.
 */
function metrics(l, commission = { pct: 0, base: 'entrada' }) {
  const credit = Number(l.credit) || 0;
  const entry0 = Number(l.down_payment) || 0;
  const inst = l.installment != null && l.installment !== '' ? Number(l.installment) : null;
  let term = l.term != null && l.term !== '' ? Number(l.term) : null;
  let balance = l.balance != null && l.balance !== '' ? Number(l.balance) : null;
  if (balance == null && inst != null && term != null) balance = round2(inst * term);
  if (term == null && inst > 0 && balance != null) term = Math.round(balance / inst);
  const commissionValue = round2(((commission.base === 'credito' ? credit : entry0) * (commission.pct || 0)) / 100);
  const entry = round2(entry0 + commissionValue);
  const cetM = inst > 0 && term > 0 ? annuityRate(credit - entry, inst, term) : null;
  return {
    credit,
    down_payment_base: entry0,
    commission_value: commissionValue,
    down_payment: entry,
    entry_pct: credit ? (entry / credit) * 100 : null,
    term,
    installment: inst,
    installment_rate: credit && inst != null ? (inst / credit) * 100 : null,
    balance,
    balance_pct: credit && balance != null ? (balance / credit) * 100 : null,
    total_cost_pct: credit && balance != null ? ((entry + balance - credit) / credit) * 100 : null,
    cet_month: cetM == null ? null : cetM * 100,
    cet_year: cetM == null ? null : ((1 + cetM) ** 12 - 1) * 100,
  };
}

/* ------------------------- Dupla checagem (cross check) ------------------------- */

// Parcela única (sem a composição da média ponderada) abaixo deste valor é erro do site: nenhuma cota tem parcela assim
const PARCELA_MIN = 50;

/**
 * Dupla checagem dos valores de uma carta: os que não fecham entre si são erro do site e distorcem o ranking e os
 * destaques (menor entrada, taxa da parcela, saldo devedor e CET). Devolve o motivo ou null. Vale na coleta (a carta
 * nem entra no estoque) e de novo nos destaques, no ranking e na junção (para as cartas que já estavam no estoque e as
 * cadastradas à mão).
 * - parcela única abaixo de R$ 50 (a composta, "3 x R$ 2.897,00 + 76 x R$ 2.059,30", fica pela média ponderada);
 * - parcela maior ou igual ao crédito; entrada abaixo de 1% do crédito;
 * - saldo devedor que não bate com parcela × prazo (menos da metade ou mais do dobro);
 * - entrada + saldo devedor (ou parcela × prazo) abaixo de 90% do crédito: o comprador pagaria menos do que recebe.
 * `composite` pode ser uma função (só é chamada quando a parcela fica abaixo do mínimo).
 */
function crossCheck({ credit, entry, inst, term, balance, composite = false }) {
  const n = (v) => (v == null || v === '' ? null : Number(v));
  const c = n(credit) || 0;
  const e = n(entry);
  const i = n(inst);
  const t = n(term);
  const b = n(balance);
  if (!(c > 0) || e == null) return null;
  if (i != null && i < PARCELA_MIN && !(typeof composite === 'function' ? composite() : composite)) return `parcela abaixo de R$ ${PARCELA_MIN} (erro do site)`;
  if (i != null && i >= c) return 'parcela maior que o crédito (erro do site)';
  if (e < c * 0.01) return 'entrada abaixo de 1% do crédito (erro do site)';
  const calc = i > 0 && t > 0 ? i * t : null;
  if (b != null && calc != null && (b < calc * 0.5 || b > calc * 2)) return 'saldo devedor não bate com parcela × prazo (erro do site)';
  const rest = b ?? calc;
  if (rest != null && e + rest < c * 0.9) return 'entrada + saldo devedor abaixo do crédito (erro do site)';
  return null;
}

/** Dupla checagem de uma carta do estoque (a composição das parcelas vem do texto lido na coleta). */
const letterProblem = (l) => crossCheck({ credit: l.credit, entry: l.down_payment, inst: l.installment, term: l.term, balance: l.balance, composite: () => !!composition(l.raw) });

/* ------------------------- Leitura do estoque ------------------------- */

/** Nome do parceiro nas telas: o nome fantasia, quando houver; senão a razão social (ou o nome do parceiro). */
const partnerNameSql = (p = 'p') => `COALESCE(NULLIF(${p}.trade_name, ''), ${p}.name)`;

const LETTER_SELECT = `SELECT l.*, ${partnerNameSql()} AS partner_name, s.name AS source_name, a.name AS administrator_official
  FROM cont_letters l LEFT JOIN cont_partners p ON p.id = l.partner_id LEFT JOIN cont_sources s ON s.id = l.source_id
  LEFT JOIN administrators a ON a.id = l.administrator_id`;

const NO_ADMIN = 'Administradora não informada';
/**
 * Nome da administradora na tela, sempre em caixa alta e sem espaço sobrando nas pontas: o da administradora cadastrada
 * no CRM (sem "Consórcio"), senão o nome padronizado da carta.
 */
const adminName = (l) => (l.administrator_official ? terms.cleanAdminName(l.administrator_official) : null) || terms.upperAdmin(l.administrator_name) || NO_ADMIN;

/** Carta como a equipe vê (com a fonte); a versão para o cliente sai de publicLetter. */
function present(l, commission) {
  const m = metrics(l, commission);
  return {
    id: l.id, code: l.code, external_key: l.external_key, administrator_id: l.administrator_id, administrator_name: adminName(l),
    segment: l.segment, segment_label: SEGMENTS[l.segment] || l.segment, status: l.status, status_label: STATUS[l.status] || l.status,
    group_code: l.group_code, quota: l.quota, origin: l.origin, notes: l.notes,
    partner_id: l.partner_id, partner_name: l.partner_name || null, source_id: l.source_id, source_name: l.source_name || null, source_url: l.source_url || null,
    extracted_at: l.extracted_at || l.updated_at, first_seen_at: l.first_seen_at, stale: !!l.stale, confidence: l.confidence,
    ...m,
  };
}

const signature = (l) => [fold(adminName(l)), l.segment, Math.round(Number(l.credit) || 0), Math.round(Number(l.down_payment) || 0), l.term ?? '', Math.round(Number(l.installment) || 0)].join('|');

/** Junta as cartas iguais vindas de parceiros diferentes (fica a coleta mais recente, com a lista dos outros parceiros). */
function dedupe(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = signature(r);
    const cur = by.get(k);
    if (!cur) {
      by.set(k, { ...r, also_in: [] });
      continue;
    }
    const newer = String(r.extracted_at || r.updated_at || '') > String(cur.extracted_at || cur.updated_at || '');
    const keep = newer ? { ...r, also_in: cur.also_in } : cur;
    const other = newer ? cur : r;
    if (other.partner_name && other.partner_name !== keep.partner_name && !keep.also_in.includes(other.partner_name)) keep.also_in.push(other.partner_name);
    by.set(k, keep);
  }
  return [...by.values()];
}

function baseRows(db, { segment, status, admin, partner, q, includeStale = true } = {}) {
  const where = [];
  const args = [];
  const statuses = status === 'todas' ? Object.keys(STATUS) : status && STATUS[status] ? [status] : ['disponivel', 'reservada'];
  where.push(`l.status IN (${statuses.map(() => '?').join(',')})`);
  args.push(...statuses);
  if (segment && SEGMENTS[segment]) {
    where.push('l.segment = ?');
    args.push(segment);
  }
  if (partner) {
    where.push('l.partner_id = ?');
    args.push(Number(partner));
  }
  if (!includeStale) where.push('l.stale = 0');
  const rows = db.prepare(`${LETTER_SELECT} WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT 10000`).all(...args);
  let out = rows;
  const admins = (Array.isArray(admin) ? admin : String(admin || '').split('|')).map(fold).filter(Boolean);
  if (admins.length) out = out.filter((l) => admins.includes(fold(adminName(l))));
  const text = fold(q);
  if (text) out = out.filter((l) => [l.code, l.external_key, adminName(l), l.group_code, l.quota, l.partner_name].some((v) => fold(v).includes(text)));
  return out;
}

const SORTS = {
  recente: [(l) => l.extracted_at || '', 'desc'],
  credito: [(l) => l.credit, 'desc'],
  parcela: [(l) => l.installment, 'asc'],
  entrada_pct: [(l) => l.entry_pct, 'asc'],
  prazo: [(l) => l.term, 'asc'],
  cet: [(l) => l.cet_month, 'asc'],
  taxa_parcela: [(l) => l.installment_rate, 'asc'],
  saldo_pct: [(l) => l.balance_pct, 'asc'],
};
/** Ordena pela característica escolhida (sem valor vai para o fim, em qualquer direção). */
function sortRows(rows, ordem, dirParam) {
  const [get, def] = SORTS[ordem] || SORTS.recente;
  const sign = (dirParam === 'asc' || dirParam === 'desc' ? dirParam : def) === 'desc' ? -1 : 1;
  return rows.sort((a, b) => {
    const x = get(a);
    const y = get(b);
    const xn = x == null || x === '';
    const yn = y == null || y === '';
    if (xn || yn) return xn === yn ? b.id - a.id : xn ? 1 : -1;
    const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return c ? sign * c : b.id - a.id;
  });
}

const inRange = (v, min, max) => (min == null || (v != null && v >= min)) && (max == null || (v != null && v <= max));

/**
 * Painel: filtros (segmento, administradora, status, crédito ou entrada desejada com tolerância; mínimo e máximo do CET,
 * da parcela e da entrada), ordenação e contagens do estoque. A comissão da régua entra na entrada e no CET.
 */
function list(db, user, query = {}) {
  perms.requireModule(user, 'contemplada');
  const commission = commissionFrom(db, query);
  const all = dedupe(baseRows(db, { segment: query.segmento, status: query.status, admin: query.administradora, partner: query.parceiro, q: query.q }).map((l) => present(l, commission)));
  const alvo = num(query.alvo);
  const tol = Math.max(0, Math.min(100, num(query.tolerancia) ?? 10)) / 100;
  const key = query.alvo_tipo === 'entrada' ? 'down_payment' : 'credit';
  const pMin = num(query.parcela_min);
  const pMax = num(query.parcela_max);
  const cMin = num(query.cet_min);
  const cMax = num(query.cet_max);
  const eMin = num(query.entrada_min);
  const eMax = num(query.entrada_max);
  let rows = all.filter((l) => (alvo == null || (l[key] >= alvo * (1 - tol) && l[key] <= alvo * (1 + tol)))
    && inRange(l.installment, pMin, pMax) && inRange(l.cet_month, cMin, cMax) && inRange(l.down_payment, eMin, eMax));
  rows = sortRows(rows, query.ordem, query.dir);
  const limit = Math.max(1, Math.min(200, Number(query.limit) || 60));
  const offset = Math.max(0, Number(query.offset) || 0);
  const stock = dedupe(baseRows(db, {}).map((l) => present(l, commission)));
  const count = (f) => stock.filter(f).length;
  const lastRun = getSetting(db, 'cont_ultima_coleta') || null;
  return {
    rows: rows.slice(offset, offset + limit), total: rows.length, limit, offset,
    counts: {
      total: stock.length, imovel: count((l) => l.segment === 'imovel'), veiculo: count((l) => l.segment === 'veiculo'), servico: count((l) => l.segment === 'servico'),
      disponivel: count((l) => l.status === 'disponivel'), reservada: count((l) => l.status === 'reservada'), desatualizadas: count((l) => l.stale),
    },
    administradoras: adminNames(stock),
    parceiros: db.prepare(`SELECT p.id, ${partnerNameSql()} AS name FROM cont_partners p WHERE p.active = 1
      AND (p.role <> 'comprador' OR EXISTS (SELECT 1 FROM cont_letters l WHERE l.partner_id = p.id))`).all().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    commission, last_collection: lastRun,
  };
}

/** Administradoras do estoque, uma vez cada (nomes que só mudam no acento contam como um: fica o mais usado). */
function adminNames(rows) {
  const by = new Map();
  for (const l of rows) {
    const k = fold(l.administrator_name);
    if (!by.has(k)) by.set(k, new Map());
    by.get(k).set(l.administrator_name, (by.get(k).get(l.administrator_name) || 0) + 1);
  }
  return [...by.values()].map((names) => [...names].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0], 'pt-BR'))[0][0]).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/**
 * Quem atende no parceiro da carta (para perguntar se ela ainda está disponível): o comercial, senão o atendimento ou o
 * proprietário. Só para o líder e o administrador, que são quem cuida dos parceiros.
 */
function partnerContact(db, user, l) {
  if (!l.partner_id || !isManager(user)) return null;
  const p = db.prepare('SELECT * FROM cont_partners WHERE id = ?').get(l.partner_id);
  if (!p) return null;
  const who = [['Comercial', p.contact_name, p.contact_phone], ['Atendimento', p.support_name, p.support_phone], ['Proprietário', p.owner_name, p.owner_phone]].find((c) => c[2]);
  return who ? { role: who[0], name: who[1] || null, phone: who[2] } : null;
}

/** Carta com o histórico (coletas, mudanças e envios). */
function getLetter(db, user, id, query = {}) {
  perms.requireModule(user, 'contemplada');
  const l = db.prepare(`${LETTER_SELECT} WHERE l.id = ?`).get(Number(id));
  if (!l) throw notFound('Carta não encontrada.');
  const events = db.prepare(`SELECT e.kind, e.changes, e.created_at, u.name AS user_name FROM cont_letter_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.letter_id = ? ORDER BY e.id DESC LIMIT 60`).all(l.id).map((e) => ({ ...e, changes: e.changes ? JSON.parse(e.changes) : null }));
  return { ...present(l, commissionFrom(db, query)), events, can_edit_all: l.origin === 'manual', composition: composition(l.raw), problem: letterProblem(l), partner_contact: partnerContact(db, user, l) };
}

/**
 * Parcelas compostas no site ("3 x R$ 2.897,00 + 76 x R$ 2.059,30"): o texto lido na coleta e as faixas. A carta guarda
 * a parcela pela média ponderada e o maior prazo (ver parseParcelas no coletor).
 */
function composition(rawText) {
  let raw = null;
  try {
    raw = rawText ? JSON.parse(rawText) : null;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const { parseParcelas } = require('./contemplated-collect');
  for (const k of ['parcela', 'parcelas', 'prazo']) {
    const c = raw[k] ? parseParcelas(raw[k]) : null;
    if (c && c.parts) return { text: String(raw[k]).replace(/\s+/g, ' ').trim().slice(0, 200), parts: c.parts, installment: c.installment, term: c.term, count: c.parts.reduce((t, p) => t + p.n, 0) };
  }
  return null;
}

/* ------------------------- Cadastro manual ------------------------- */

function letterEvent(db, letterId, kind, changes, { userId = null, runId = null } = {}) {
  db.prepare('INSERT INTO cont_letter_events (letter_id, run_id, kind, changes, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(letterId, runId, kind, changes ? JSON.stringify(changes) : null, userId, nowIso());
}

/**
 * Administradora cadastrada com o nome parecido (para ligar a carta à administradora do CRM). Compara também com o nome
 * cadastrado sem "Consórcio" (cadastro "HS Consórcios" ↔ carta "HS").
 */
function matchAdministrator(db, name) {
  const f = fold(name);
  if (f.length < 2) return null;
  const list = db.prepare('SELECT id, name FROM administrators WHERE active = 1').all().map((a) => ({ id: a.id, name: a.name, f: fold(a.name), c: fold(terms.cleanAdminName(a.name)) }));
  const pick = (a) => (a ? { id: a.id, name: a.name } : null);
  const exact = list.find((a) => a.f === f || a.c === f);
  if (exact) return pick(exact);
  if (f.length < 3) return null;
  return pick(list.find((a) => a.c.length >= 3 && (f.includes(a.c) || a.c.includes(f))));
}

const requireManage = (user) => {
  perms.requireModule(user, 'contemplada');
  if (!isManager(user)) throw forbidden('Só o líder e o administrador cadastram e alteram cartas.');
};

function letterInput(db, data, before = null) {
  const o = {};
  if (data.administrator_id !== undefined && data.administrator_id !== null && data.administrator_id !== '') {
    const a = db.prepare('SELECT id, name FROM administrators WHERE id = ?').get(Number(data.administrator_id));
    if (!a) throw badRequest('Administradora não encontrada.');
    o.administrator_id = a.id;
    o.administrator_name = terms.cleanAdminName(a.name);
  } else if (data.administrator_name !== undefined) {
    // Nome digitado: passa pela base de termos (os termos gerais) antes de ligar à administradora cadastrada
    o.administrator_name = terms.standardAdmin(terms.load(db), null, clean(data.administrator_name)).name;
    o.administrator_id = matchAdministrator(db, o.administrator_name)?.id ?? null;
  }
  if (data.segment !== undefined) {
    if (!SEGMENTS[data.segment]) throw badRequest('Segmento inválido (imóvel, veículo ou serviços).');
    o.segment = data.segment;
  }
  for (const [f, label] of [['credit', 'crédito'], ['down_payment', 'entrada'], ['installment', 'parcela'], ['balance', 'saldo devedor']]) {
    if (data[f] === undefined) continue;
    const v = toNumber(data[f]);
    if (v != null && v < 0) throw badRequest(`O valor de ${label} não pode ser negativo.`);
    o[f] = v;
  }
  if (data.term !== undefined) {
    const t = toNumber(data.term);
    if (t != null && (!Number.isInteger(t) || t < 1 || t > 600)) throw badRequest('Prazo: informe o número de parcelas restantes (1 a 600).');
    o.term = t;
  }
  for (const f of ['group_code', 'quota', 'notes']) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (data.status !== undefined) {
    if (!STATUS[data.status]) throw badRequest('Status inválido.');
    o.status = data.status;
  }
  if (data.partner_id !== undefined) o.partner_id = data.partner_id ? Number(data.partner_id) : null;
  const merged = { ...(before || {}), ...o };
  if (!(merged.credit > 0)) throw badRequest('Informe o crédito da carta.');
  if (merged.down_payment == null) throw badRequest('Informe a entrada da carta.');
  if (merged.down_payment > merged.credit) throw badRequest('A entrada não pode ser maior que o crédito.');
  return o;
}

/** Carta cadastrada à mão (ex.: oferta recebida por WhatsApp de um parceiro). */
function createLetter(db, user, data) {
  requireManage(user);
  const o = letterInput(db, { segment: 'imovel', ...data });
  const now = nowIso();
  return tx(db, () => {
    const code = nextCode(db, 'cont_letter', 'CT');
    const full = { ...o, code, status: o.status || 'disponivel', origin: 'manual', extracted_at: now, first_seen_at: now, last_seen_at: now, created_by: user.id, created_at: now, updated_at: now };
    const cols = Object.keys(full);
    const r = db.prepare(`INSERT INTO cont_letters (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c] ?? null));
    const id = Number(r.lastInsertRowid);
    letterEvent(db, id, 'manual', { acao: 'cadastrada' }, { userId: user.id });
    audit(db, user, 'cont_letter', id, 'criada', { code });
    return { id, code };
  });
}

/** Alteração: carta manual muda tudo; carta coletada muda só o status e as observações (o resto vem do site). */
function updateLetter(db, user, id, data) {
  requireManage(user);
  const before = db.prepare('SELECT * FROM cont_letters WHERE id = ?').get(Number(id));
  if (!before) throw notFound('Carta não encontrada.');
  const input = before.origin === 'manual' ? data : Object.fromEntries(Object.entries(data).filter(([k]) => ['status', 'notes'].includes(k)));
  const o = letterInput(db, input, before);
  const changes = {};
  for (const [k, v] of Object.entries(o)) if ((before[k] ?? null) !== (v ?? null)) changes[k] = { de: before[k] ?? null, para: v ?? null };
  if (!Object.keys(changes).length) return { ok: true };
  const keys = Object.keys(o);
  db.prepare(`UPDATE cont_letters SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), nowIso(), before.id);
  letterEvent(db, before.id, 'manual', changes, { userId: user.id });
  audit(db, user, 'cont_letter', before.id, 'alterada', changes);
  return { ok: true };
}

/* ------------------------- Destaques e ranking ------------------------- */

/** Cartas disponíveis que passam na dupla checagem (as com valores incoerentes ficam fora dos destaques, do ranking e da junção). */
function usableAll(db, commission, segment) {
  const all = baseRows(db, { segment, status: 'disponivel', includeStale: false });
  const ok = all.filter((l) => !letterProblem(l));
  return { rows: dedupe(ok.map((l) => present(l, commission))), excluded: all.length - ok.length };
}
const usable = (db, commission, segment) => usableAll(db, commission, segment).rows;
const top = (rows, key, n) => rows.filter((l) => l[key] != null).sort((a, b) => a[key] - b[key]).slice(0, n);

/** Topo do painel: cartas mais relevantes de imóvel e de veículo (melhor custo, menor entrada, menor parcela e novas). */
function highlights(db, user, query = {}) {
  perms.requireModule(user, 'contemplada');
  const commission = commissionFrom(db, query);
  const since = new Date(Date.now() - 36 * 3600e3).toISOString();
  const out = {};
  for (const seg of ['imovel', 'veiculo']) {
    const { rows, excluded } = usableAll(db, commission, seg);
    out[seg] = {
      total: rows.length,
      excluded,
      // Crédito disponível no segmento: a soma do crédito das cartas contadas
      credit: Math.round(rows.reduce((t, l) => t + (Number(l.credit) || 0), 0) * 100) / 100,
      cet: top(rows, 'cet_month', 6),
      entrada: top(rows, 'entry_pct', 6),
      parcela: top(rows, 'installment_rate', 6),
      novas: rows.filter((l) => String(l.first_seen_at || '') >= since).sort((a, b) => String(b.first_seen_at).localeCompare(String(a.first_seen_at))).slice(0, 6),
    };
  }
  return { ...out, commission };
}

/** As quatro características do ranking. */
const RANK_LISTS = [
  { key: 'entrada', title: 'Menor entrada', sub: 'Entrada / crédito (com a comissão)', field: 'entry_pct' },
  { key: 'taxa_parcela', title: 'Menor taxa de parcela', sub: 'Parcela / crédito', field: 'installment_rate' },
  { key: 'cet', title: 'Menor CET', sub: 'Custo efetivo total ao mês', field: 'cet_month' },
  { key: 'saldo', title: 'Menor saldo devedor', sub: 'Saldo devedor / crédito', field: 'balance_pct' },
];

/**
 * Match Perfeito: a carta única que é boa em tudo ao mesmo tempo. Entrada bruta (sem a comissão) abaixo de 35% do
 * crédito, taxa de parcela abaixo de 1%, CET abaixo de 1,2% ao mês e prazo acima de 150 meses no imóvel e de 70 no
 * veículo (serviços: a mesma régua do veículo). O saldo devedor não conta.
 */
const MATCH = { entry_pct: 35, installment_rate: 1, cet_month: 1.2, term: { imovel: 150, veiculo: 70, servico: 70 } };

/** Cartas que fecham os quatro critérios do Match Perfeito, da que mais se afasta dos limites para a que passa raspando. */
function perfectMatch(rows, segment) {
  const minTerm = MATCH.term[segment];
  return rows.map((l) => ({ ...l, entry_gross_pct: l.credit ? (l.down_payment_base / l.credit) * 100 : null }))
    .filter((l) => l.entry_gross_pct != null && l.entry_gross_pct < MATCH.entry_pct && l.installment_rate != null && l.installment_rate < MATCH.installment_rate
      && l.cet_month != null && l.cet_month < MATCH.cet_month && l.term > minTerm)
    .map((l) => ({ ...l, match_score: (l.entry_gross_pct / MATCH.entry_pct + l.installment_rate / MATCH.installment_rate + l.cet_month / MATCH.cet_month + minTerm / l.term) / 4 }))
    .sort((a, b) => a.match_score - b.match_score || b.id - a.id);
}

/**
 * Ranking: as melhores de cada característica (entrada, taxa de parcela, CET e % do saldo devedor) no segmento, em
 * páginas: a tela mostra as 5 primeiras de cada bloco e busca as seguintes conforme rola (`lista` + `offset`). A primeira
 * chamada traz também o Match Perfeito.
 */
function ranking(db, user, query = {}) {
  perms.requireModule(user, 'contemplada');
  const commission = commissionFrom(db, query);
  const segment = SEGMENTS[query.segmento] ? query.segmento : 'imovel';
  const { rows, excluded } = usableAll(db, commission, segment);
  const only = RANK_LISTS.find((x) => x.key === query.lista);
  if (query.lista && !only) throw badRequest('Lista do ranking inválida.');
  const limit = Math.max(1, Math.min(50, Number(query.limit) || 15));
  const offset = only ? Math.max(0, Number(query.offset) || 0) : 0;
  const page = (x) => {
    const all = rows.filter((l) => l[x.field] != null).sort((a, b) => a[x.field] - b[x.field] || b.id - a.id);
    return { ...x, total: all.length, offset, rows: all.slice(offset, offset + limit) };
  };
  const out = { segment, total: rows.length, excluded, commission, lists: (only ? [only] : RANK_LISTS).map(page) };
  if (only) return out;
  const match = perfectMatch(rows, segment);
  return {
    ...out,
    match: { total: match.length, criteria: { entry_pct: MATCH.entry_pct, installment_rate: MATCH.installment_rate, cet_month: MATCH.cet_month, term: MATCH.term[segment] }, rows: match.slice(0, 24) },
  };
}

/* ------------------------- Junção ------------------------- */

/** Faixas do fluxo mensal: [{ from, to, value, count }] (a parcela muda quando uma carta termina). */
function flowRanges(items) {
  const maxTerm = Math.max(0, ...items.map((i) => i.term || 0));
  const flows = [];
  for (let m = 0; m < maxTerm; m++) flows.push(round2(items.reduce((t, i) => t + (i.term > m && i.installment ? i.installment : 0), 0)));
  const ranges = [];
  for (let m = 0; m < flows.length; m++) {
    const count = items.filter((i) => i.term > m).length;
    const last = ranges[ranges.length - 1];
    if (last && last.value === flows[m] && last.count === count) last.to = m + 1;
    else ranges.push({ from: m + 1, to: m + 1, value: flows[m], count });
  }
  return { flows, ranges };
}

/**
 * O que impede uma junção: cartas de administradoras ou de segmentos diferentes não se juntam (nem as sem administradora,
 * porque não dá para saber se é a mesma). Lista vazia: pode juntar.
 */
function mixProblems(rows) {
  if (rows.length < 2) return [];
  const out = [];
  if (new Set(rows.map((r) => fold(r.administrator_name))).size > 1) out.push('Cartas de administradoras diferentes não podem ser juntadas: escolha cartas da mesma administradora.');
  else if (rows.some((r) => r.administrator_name === NO_ADMIN)) out.push('Carta sem administradora informada não entra em junção: confirme a administradora antes.');
  if (new Set(rows.map((r) => r.segment)).size > 1) out.push('Cartas de segmentos diferentes não podem ser juntadas: escolha cartas do mesmo segmento.');
  return out;
}

/** Resumo de uma junção: soma do crédito, da entrada (com a comissão), do saldo, parcela inicial, fluxo por faixa e CET. */
function summarize(items, commission) {
  const rows = items.map((l) => (l.cet_month !== undefined && l.down_payment_base !== undefined ? l : present(l, commission)));
  const { flows, ranges } = flowRanges(rows);
  const sum = (k) => round2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));
  const credit = sum('credit');
  const entry = sum('down_payment');
  const balance = sum('balance');
  const incomplete = rows.filter((r) => !(r.term > 0) || !(r.installment > 0));
  const rate = incomplete.length ? null : monthlyRate(credit - entry, flows);
  const admins = [...new Set(rows.map((r) => r.administrator_name))];
  const segments = [...new Set(rows.map((r) => r.segment))];
  const mixed = mixProblems(rows);
  const warnings = [...mixed];
  for (const r of incomplete) warnings.push(`Carta ${r.code || r.id} sem prazo ou parcela: o fluxo e o CET ficam incompletos.`);
  const stale = rows.filter((r) => r.stale);
  if (stale.length) warnings.push(`${stale.length === 1 ? 'Uma carta está' : `${stale.length} cartas estão`} com dado desatualizado (a última coleta do parceiro falhou): confirme a disponibilidade antes de oferecer.`);
  return {
    items: rows,
    totals: {
      count: rows.length, credit, down_payment_base: sum('down_payment_base'), commission_value: sum('commission_value'), down_payment: entry,
      entry_pct: credit ? (entry / credit) * 100 : null, balance, balance_pct: credit ? (balance / credit) * 100 : null,
      installment_initial: flows[0] || 0, term: flows.length, total_paid: round2(entry + flows.reduce((t, f) => t + f, 0)),
      total_cost_pct: credit ? ((entry + balance - credit) / credit) * 100 : null,
      cet_month: rate == null ? null : rate * 100, cet_year: rate == null ? null : ((1 + rate) ** 12 - 1) * 100,
    },
    ranges, administrators: admins, segments, warnings, mixed: mixed.length > 0, commission,
  };
}

function loadLetters(db, ids, { requireAvailable = false } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : String(ids || '').split(',')).map(Number).filter((n) => n > 0))];
  if (!list.length) throw badRequest('Selecione ao menos uma carta.');
  if (list.length > 12) throw badRequest('Uma junção tem no máximo 12 cartas.');
  const rows = db.prepare(`${LETTER_SELECT} WHERE l.id IN (${list.map(() => '?').join(',')})`).all(...list);
  if (rows.length !== list.length) throw notFound('Alguma carta selecionada não está mais no estoque (saiu do site do parceiro na última coleta). Atualize o painel.');
  if (requireAvailable) {
    const off = rows.filter((r) => !['disponivel', 'reservada'].includes(r.status));
    if (off.length) throw badRequest(`Carta ${off.map((r) => r.code).join(', ')} não está mais disponível.`);
  }
  return list.map((id) => rows.find((r) => r.id === id));
}

/** Junção manual: as cartas escolhidas no carrinho do painel. */
function combine(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  return summarize(loadLetters(db, body.ids), commissionFrom(db, body));
}

/** Grupos em que a junção pode acontecer: mesma administradora e mesmo segmento. A carta sem administradora fica sozinha (só como cota). */
function comboGroups(pool) {
  const by = new Map();
  for (const l of pool) {
    const k = l.administrator_name === NO_ADMIN ? `#${l.id}` : `${fold(l.administrator_name)}|${l.segment}`;
    if (by.has(k)) by.get(k).push(l);
    else by.set(k, [l]);
  }
  return [...by.values()];
}

/**
 * Taxa mensal (CET) de um conjunto de cartas, cada uma com a sua parcela e o seu prazo, para dar a nota na busca: Newton
 * a partir da média dos CETs. O valor exato de cada opção sai depois, no resumo. null quando falta prazo ou parcela.
 */
function comboRate(pick) {
  if (pick.some((l) => l.cet_month == null)) return null;
  if (pick.length === 1) return pick[0].cet_month / 100;
  let financed = 0;
  let w = 0;
  let sum = 0;
  for (const l of pick) {
    const f = l.credit - l.down_payment;
    financed += f;
    w += f * l.term;
    sum += (f * l.term * l.cet_month) / 100;
  }
  const start = w > 0 ? sum / w : 0.01;
  let i = start;
  for (let k = 0; k < 6; k++) {
    let pv = 0;
    let d = 0;
    for (const { installment: p, term: n } of pick) {
      if (Math.abs(i) < 1e-7) {
        pv += p * n;
        d -= (p * n * (n + 1)) / 2;
      } else {
        const v = (1 + i) ** -n;
        pv += (p * (1 - v)) / i;
        d += p * ((n * v) / (i * (1 + i)) - (1 - v) / (i * i));
      }
    }
    const step = (pv - financed) / d;
    i -= step;
    if (!(i > -0.2 && i < 1)) return start;
    if (Math.abs(step) < 1e-9) break;
  }
  return i;
}

// Quantas cartas de cada grupo entram na busca, pelo tamanho da junção (as de menor CET): todas as cotas e quase todos os
// pares; de 3 cartas em diante o número de combinações explode e ficam as melhores
const COMBO_CUT = { 1: 5000, 2: 600, 3: 160, 4: 70, 5: 40, 6: 30 };
const COMBO_NODES = 400000;

/**
 * Busca das junções de 1 até `maxCards` cartas cuja soma de `key` (crédito ou entrada) fique entre lo e hi, com a entrada
 * e a parcela inicial (a soma das parcelas) até eMax e pMax quando informadas. Cada grupo é buscado sozinho, então as
 * cartas de uma junção são sempre do mesmo grupo (administradora e segmento), e cada um tem a sua parte do limite de nós.
 * `score` dá a nota de cada junção achada (menor é melhor). Guarda as 300 melhores. Se com as cartas de menor CET não
 * fechar nenhuma, tenta de novo com todas.
 */
function searchCombos(groups, { key, lo, hi, maxCards, eMax = null, pMax = null, score }) {
  const found = [];
  let nodes = 0;
  let truncated = false;
  const keepBest = () => {
    found.sort((a, b) => a.score - b.score);
    found.length = Math.min(found.length, 300);
  };
  const run = (full) => {
    let shortened = false;
    const order = [...groups].sort((a, b) => a.length - b.length);
    let left = COMBO_NODES;
    order.forEach((group, gi) => {
      let budget = Math.floor(left / (order.length - gi));
      left -= budget;
      const best = [...group].sort((a, b) => (a.cet_month ?? 1e9) - (b.cet_month ?? 1e9) || b.id - a.id);
      for (let size = 1; size <= Math.min(maxCards, group.length) && budget > 0; size++) {
        const n = full && size > 1 ? 400 : COMBO_CUT[size];
        if (best.length > n) shortened = true;
        const g = best.slice(0, n).sort((a, b) => b[key] - a[key]);
        const prefix = [0];
        for (const l of g) prefix.push(prefix[prefix.length - 1] + l[key]);
        // Soma das r menores: o mínimo que ainda falta somar
        const tail = (r) => prefix[g.length] - prefix[g.length - r];
        const pick = [];
        const dfs = (start, sumK, sumE, sumP) => {
          const r = size - pick.length;
          for (let i = start; i <= g.length - r; i++) {
            if (--budget < 0) return;
            nodes += 1;
            // Mesmo com as maiores que restam não chega no mínimo: as próximas são menores
            if (sumK + (prefix[i + r] - prefix[i]) < lo) return;
            const l = g[i];
            const k = sumK + l[key];
            if (k + tail(r - 1) > hi) continue;
            const e = sumE + l.down_payment;
            if (eMax != null && e > eMax) continue;
            const p = sumP + (l.installment || 0);
            if (pMax != null && p > pMax) continue;
            pick.push(l);
            if (r === 1) {
              const s = score({ pick, credit: pick.reduce((t, x) => t + x.credit, 0), entry: e, installment: p, rate: comboRate(pick) });
              found.push({ ids: pick.map((x) => x.id), score: s });
              if (found.length > 2000) keepBest();
            } else dfs(i + 1, k, e, p);
            pick.pop();
          }
        };
        dfs(0, 0, 0, 0);
      }
      if (budget < 0) truncated = true;
      else left += budget;
    });
    return shortened;
  };
  const shortened = run(false);
  if (!found.length && shortened) run(true);
  keepBest();
  return { found, nodes, truncated };
}
/** Nota pelo menor CET (sem CET, no fim); no empate, menos cartas. */
const rateScore = (rate, n) => (rate == null ? 10 : rate) + n * 1e-7;

/** Junções achadas → resumos (sem repetir a mesma combinação de cartas iguais), na ordem da nota. */
function optionsFrom(found, pool, commission) {
  const byId = new Map(pool.map((l) => [l.id, l]));
  const seen = new Set();
  const options = [];
  for (const f of found) {
    const items = f.ids.map((id) => byId.get(id));
    const sig = items.map(signature).sort().join('#');
    if (seen.has(sig)) continue;
    seen.add(sig);
    const s = summarize(items, commission);
    if (!Number.isFinite(s.totals.total_cost_pct ?? NaN) && s.totals.cet_month == null) continue;
    options.push(s);
  }
  return options;
}
const byCet = (a, b) => (a.totals.cet_month ?? Infinity) - (b.totals.cet_month ?? Infinity) || a.totals.down_payment - b.totals.down_payment || a.totals.count - b.totals.count;

/**
 * Junção automática: procura combinações de até N cartas (padrão 4), sempre da mesma administradora e do mesmo segmento,
 * cuja soma do crédito (ou da entrada) fique no alvo, com a tolerância, respeitando a entrada disponível e a parcela
 * máxima. As de menor CET primeiro (depois a entrada e a quantidade de cartas).
 */
function autoCombine(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  const commission = commissionFrom(db, body);
  const alvo = num(body.alvo);
  if (!(alvo > 0)) throw badRequest('Informe o crédito (ou a entrada) que o cliente procura.');
  const byEntry = body.alvo_tipo === 'entrada';
  const tol = Math.max(0, Math.min(50, num(body.tolerancia) ?? 3)) / 100;
  const lo = alvo * (1 - tol);
  const hi = alvo * (1 + tol);
  const maxCards = Math.max(1, Math.min(6, Number(body.max_cartas) || 4));
  const eMax = num(body.entrada_max);
  const pMax = num(body.parcela_max);
  const segment = SEGMENTS[body.segmento] ? body.segmento : null;
  const admins = (Array.isArray(body.administradoras) ? body.administradoras : []).map(fold).filter(Boolean);
  let pool = usable(db, commission, segment).filter((l) => (!admins.length || admins.includes(fold(l.administrator_name)))
    && (eMax == null || l.down_payment <= eMax) && (pMax == null || (l.installment ?? Infinity) <= pMax));
  const key = byEntry ? 'down_payment' : 'credit';
  pool = pool.filter((l) => l[key] > 0 && l[key] <= hi);
  const { found, nodes, truncated } = searchCombos(comboGroups(pool), { key, lo, hi, maxCards, eMax, pMax, score: ({ pick, rate }) => rateScore(rate, pick.length) });
  const options = optionsFrom(found, pool, commission).sort(byCet);
  return { options: options.slice(0, 20), searched: nodes, truncated, pool: pool.length, commission };
}

/**
 * Simulador, etapa 2 (filtros para qualificação): o crédito que o cliente procura com a margem (±%), a entrada que ele
 * tem, a parcela que cabe no bolso e o prazo mínimo (vale para cada carta: a junção toda dura pelo menos isso). Devolve
 * as propostas de uma carta só ou de junção que cabem, sempre da mesma administradora e do mesmo segmento (as de menor
 * CET primeiro). Sem nenhuma exata, as mais próximas: primeiro dentro da entrada e da parcela, com o crédito mais perto do
 * pedido (até 30% para menos ou para mais); se nem assim, as que passam um pouco (até 50%) da entrada ou da parcela.
 * Cada opção traz `fit`: a diferença do crédito e o quanto passa da entrada e da parcela.
 */
function suggest(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  const commission = commissionFrom(db, body);
  const alvo = num(body.credito);
  if (!(alvo > 0)) throw badRequest('Informe o crédito que o cliente procura.');
  const margin = Math.max(0, Math.min(20, num(body.margem) ?? 3));
  const eMax = num(body.entrada) > 0 ? num(body.entrada) : null;
  const pMax = num(body.parcela) > 0 ? num(body.parcela) : null;
  const segment = SEGMENTS[body.segmento] ? body.segmento : null;
  const admin = fold(body.administradora || '');
  const tMin = num(body.prazo_min) > 0 ? Math.min(600, Math.ceil(num(body.prazo_min))) : null;
  const maxCards = Math.max(1, Math.min(6, Number(body.max_cartas) || 4));
  const all = usable(db, commission, segment).filter((l) => (!admin || fold(l.administrator_name) === admin) && (tMin == null || l.term >= tMin));
  const run = ({ w, eLim, pLim, score }) => {
    const lo = alvo * (1 - w);
    const hi = alvo * (1 + w);
    const pool = all.filter((l) => l.credit > 0 && l.credit <= hi && (eLim == null || l.down_payment <= eLim) && (pLim == null || (l.installment ?? 0) <= pLim));
    const res = searchCombos(comboGroups(pool), { key: 'credit', lo, hi, maxCards, eMax: eLim, pMax: pLim, score });
    return { ...res, options: optionsFrom(res.found, pool, commission) };
  };
  const m = margin / 100;
  const wide = Math.max(0.3, m * 3);
  const dist = (credit) => Math.abs(credit - alvo) / alvo;
  // Entre as que ficam à mesma distância do pedido, a de menor CET
  const tie = (rate, n) => Math.min(0.05, rateScore(rate, n));
  // 1) Exatas: crédito dentro da margem, entrada e parcela dentro do que o cliente tem
  let r = run({ w: m, eLim: eMax, pLim: pMax, score: ({ pick, rate }) => rateScore(rate, pick.length) });
  let mode = 'exato';
  let options = r.options.sort(byCet);
  // 2) Dentro da entrada e da parcela, o crédito mais perto do pedido
  if (!options.length) {
    r = run({ w: wide, eLim: eMax, pLim: pMax, score: ({ pick, credit, rate }) => dist(credit) + tie(rate, pick.length) });
    mode = 'proximo';
    options = r.options;
  }
  // 3) Passando um pouco da entrada ou da parcela (a diferença aparece em cada opção)
  if (!options.length && (eMax != null || pMax != null)) {
    r = run({
      w: wide, eLim: eMax == null ? null : eMax * 1.5, pLim: pMax == null ? null : pMax * 1.5,
      score: ({ pick, credit, entry, installment, rate }) => dist(credit) + (eMax ? Math.max(0, entry - eMax) / eMax : 0) + (pMax ? Math.max(0, installment - pMax) / pMax : 0)
        + tie(rate, pick.length),
    });
    mode = 'acima';
    options = r.options;
  }
  const fit = (t) => ({
    credit_diff: round2(t.credit - alvo), credit_pct: ((t.credit - alvo) / alvo) * 100, in_margin: Math.abs(t.credit - alvo) <= alvo * m + 0.01,
    entry_over: eMax != null && t.down_payment > eMax ? round2(t.down_payment - eMax) : 0,
    installment_over: pMax != null && t.installment_initial > pMax ? round2(t.installment_initial - pMax) : 0,
  });
  return {
    mode, options: options.slice(0, 8).map((o) => ({ ...o, fit: fit(o.totals) })), pool: all.length, searched: r.nodes, truncated: r.truncated, commission,
    target: { credito: alvo, margem: margin, entrada: eMax, parcela: pMax, segmento: segment, administradora: body.administradora || null, prazo_min: tMin, max_cartas: maxCards },
  };
}

/* ------------------------- Proposta (link) a partir da junção ------------------------- */

const segLabel = (segments) => segments.map((s) => SEGMENTS[s] || s).join(' e ');
const parcelText = (r) => (r.term && r.installment ? `${r.term}x de ${BRL(r.installment)}` : '—');

function rangeText(r, single) {
  const months = r.from === r.to ? `Mês ${r.from}` : `Meses ${r.from} a ${r.to}`;
  return `${months}: ${BRL(r.value)}${single ? '' : ` (${r.count} ${r.count === 1 ? 'carta' : 'cartas'})`}`;
}

/** Resumo que a página on-line da proposta mostra (sem o parceiro de onde veio cada carta). */
function proposalSnapshot(sum) {
  const t = sum.totals;
  const single = sum.items.length === 1;
  return {
    issued: `Emitida em ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
    title: single ? 'Carta contemplada' : `Junção de ${sum.items.length} cartas contempladas`,
    ident: `${segLabel(sum.segments)} · ${sum.administrators.join(' + ')}`,
    kpis: [
      { label: single ? 'Crédito' : 'Crédito total', value: BRL(t.credit), tone: 'dark' },
      { label: single ? 'Entrada' : 'Entrada total', value: BRL(t.down_payment), sub: `${PCT(t.entry_pct, 1)} do crédito` },
      { label: 'Parcela inicial', value: BRL(t.installment_initial), sub: `${t.term} meses` },
      { label: 'Saldo devedor', value: BRL(t.balance) },
      ...(t.cet_month != null ? [{ label: 'CET', value: `${PCT(t.cet_month)} a.m.`, sub: `${PCT(t.cet_year)} a.a.` }] : []),
    ],
    blocks: [
      {
        kind: 'table', title: single ? 'Carta' : 'Cartas da composição',
        head: ['Carta', 'Administradora', 'Crédito', 'Entrada', 'Parcelas', 'Saldo'],
        rows: sum.items.map((r) => [r.code || `#${r.id}`, r.administrator_name, BRL(r.credit), BRL(r.down_payment), parcelText(r), BRL(r.balance)]),
      },
      {
        kind: 'table', title: 'Fluxo das parcelas', sub: single ? 'Parcela mensal até o fim do prazo.' : 'Cada carta tem o seu prazo: a parcela mensal muda quando uma delas termina.',
        head: ['Período', 'Parcela mensal', 'Cartas pagando'],
        rows: sum.ranges.map((r) => [r.from === r.to ? `Mês ${r.from}` : `Meses ${r.from} a ${r.to}`, BRL(r.value), String(r.count)]),
      },
      {
        kind: 'pairs', title: 'Resumo',
        items: [
          ['Crédito total', BRL(t.credit)], ['Entrada total', BRL(t.down_payment)], ['Saldo devedor total', BRL(t.balance)],
          ['Total pago (entrada + parcelas)', BRL(t.total_paid)], ...(t.cet_month != null ? [['Custo efetivo total (CET)', `${PCT(t.cet_month)} ao mês · ${PCT(t.cet_year)} ao ano`]] : []),
        ],
      },
      {
        kind: 'text', title: 'Importante',
        text: 'Cartas contempladas são ofertas de terceiros e dependem da disponibilidade no momento do fechamento e da aprovação da administradora na transferência. Os valores das parcelas seguem o reajuste previsto em cada contrato.',
      },
    ],
  };
}

/** Negócio aberto do cliente para a proposta (o escolhido, o aberto de consórcio mais recente ou um novo). */
function opportunityFor(db, user, contactId, oppId) {
  if (oppId) {
    const o = db.prepare("SELECT id, contact_id FROM opportunities WHERE id = ? AND status = 'aberta'").get(Number(oppId));
    if (!o || o.contact_id !== contactId) throw badRequest('Negócio aberto não encontrado para este cliente.');
    return o.id;
  }
  const o = db.prepare("SELECT id FROM opportunities WHERE contact_id = ? AND status = 'aberta' AND COALESCE(business_area, 'consorcio') = 'consorcio' ORDER BY id DESC LIMIT 1").get(contactId);
  if (o) return o.id;
  return require('./opportunities').createOpportunity(db, user, { contact_id: contactId, business_area: 'consorcio' }).id;
}

/**
 * Simulador (módulo contemplado): com o cliente escolhido antes, a junção vira uma proposta de carta contemplada com link
 * (sem PDF) — crédito, entrada (com a comissão), parcela inicial, prazo e o fluxo por faixa de meses.
 */
function toProposal(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  requireWrite(user);
  const contactId = Number(body.contact_id);
  if (!contactId) throw badRequest('Escolha o cliente antes de levar a junção para o simulador.');
  const contact = loadContact(db, user, contactId, { write: true });
  const letters = loadLetters(db, body.ids, { requireAvailable: true });
  const commission = commissionFrom(db, body);
  const sum = summarize(letters, commission);
  // A proposta vai para o cliente: junção que mistura administradora ou segmento não sai
  if (sum.mixed) throw badRequest(mixProblems(sum.items).join(' '));
  const t = sum.totals;
  const adminIds = [...new Set(letters.map((l) => l.administrator_id))];
  const admin = adminIds.length === 1 && adminIds[0] ? db.prepare('SELECT id FROM administrators WHERE id = ? AND active = 1').get(adminIds[0]) : null;
  const oppId = opportunityFor(db, user, contact.id, body.opportunity_id);
  const proposals = require('./proposals');
  const description = sum.items.length === 1
    ? `Carta contemplada ${sum.items[0].code} (${SEGMENTS[sum.items[0].segment] || ''}, ${sum.items[0].administrator_name}).`
    : `Junção de ${sum.items.length} cartas contempladas (${sum.items.map((i) => i.code).join(', ')}) · ${sum.administrators.join(' + ')}.`;
  const res = proposals.createProposal(db, user, {
    opportunity_id: oppId, area: 'consorcio', consortium_kind: 'contemplada', credit_value: t.credit, entry_value: t.down_payment,
    remaining_installments: t.term || null, initial_installment: t.installment_initial || null, administrator_id: admin?.id ?? null,
    category: sum.segments.length === 1 ? sum.segments[0] : null, description,
  });
  const snap = proposals.cleanSnapshot(proposalSnapshot(sum));
  if (snap) db.prepare('UPDATE proposals SET sim_snapshot = ?, generated_at = ? WHERE id = ?').run(JSON.stringify(snap), nowIso(), res.id);
  const link = proposals.ensureLink(db, user, res.id);
  for (const l of letters) letterEvent(db, l.id, 'proposta', { proposta: res.code, cliente: contact.code, comissao_pct: commission.pct }, { userId: user.id });
  audit(db, user, 'proposal', res.id, 'proposta_contemplada', { cartas: letters.map((l) => l.code), comissao_pct: commission.pct, comissao_valor: t.commission_value }, contact.id);
  return { id: res.id, code: res.code, opportunity_id: oppId, link, totals: t };
}

/* ------------------------- Comunidade no WhatsApp ------------------------- */

function fill(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

/**
 * Texto da comunidade: uma mensagem por carta ou a junção (sem o parceiro), a partir do modelo editável. Cartas que não podem
 * ser juntadas (administradoras ou segmentos diferentes) saem uma por mensagem, com o motivo.
 */
function communityText(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  const cfg = config(db);
  const commission = commissionFrom(db, body);
  const letters = loadLetters(db, body.ids, { requireAvailable: true }).map((l) => present(l, commission));
  const mix = body.modo === 'juncao' ? mixProblems(letters) : [];
  if (body.modo === 'juncao' && letters.length > 1 && !mix.length) {
    const sum = summarize(letters, commission);
    const t = sum.totals;
    const text = fill(body.modelo || cfg.comunidade.modelo_juncao, {
      segmento: segLabel(sum.segments).toUpperCase(), administradora: sum.administrators.join(' + '), credito: BRL(t.credit), entrada: BRL(t.down_payment),
      entrada_pct: PCT(t.entry_pct, 1), saldo: BRL(t.balance), parcela: BRL(t.installment_initial), prazo: `${t.term} meses`,
      cet: t.cet_month != null ? `${PCT(t.cet_month)} a.m.` : '—', fluxo: sum.ranges.map((r) => `• ${rangeText(r, false)}`).join('\n'),
      cartas: sum.items.map((r) => `▫️ ${r.code}: ${BRL(r.credit)} · entrada ${BRL(r.down_payment)} · ${parcelText(r)}`).join('\n'),
      codigo: sum.items.map((r) => r.code).join(', '), quantidade: sum.items.length,
    });
    return { text, mode: 'juncao', count: letters.length };
  }
  const text = letters.map((l) => fill((!mix.length && body.modelo) || cfg.comunidade.modelo, {
    segmento: (SEGMENTS[l.segment] || '').toUpperCase(), administradora: l.administrator_name, credito: BRL(l.credit), entrada: BRL(l.down_payment),
    entrada_pct: PCT(l.entry_pct, 1), parcelas: parcelText(l), parcela: BRL(l.installment), prazo: l.term ? `${l.term} meses` : '—',
    saldo: BRL(l.balance), cet: l.cet_month != null ? `${PCT(l.cet_month)} a.m.` : '—', codigo: l.code, taxa_parcela: PCT(l.installment_rate),
  })).join('\n\n— — —\n\n');
  return { text, mode: 'cartas', count: letters.length, ...(mix.length ? { mixed: true, reason: mix.join(' ') } : {}) };
}

/** Disparo para a comunidade: envia o texto (revisado na tela) ao grupo de avisos configurado, pelo WhatsApp Lite. */
async function sendCommunity(db, user, body = {}) {
  perms.requireModule(user, 'contemplada');
  requireWrite(user);
  const cfg = config(db).comunidade;
  const text = String(body.text || '').trim();
  if (text.length < 10) throw badRequest('Escreva a mensagem para a comunidade.');
  if (text.length > 4000) throw badRequest('Mensagem longa demais para o WhatsApp (máximo de 4.000 caracteres).');
  const letters = loadLetters(db, body.ids, { requireAvailable: true });
  if (!cfg.instance_id || !cfg.group_jid) {
    return { sent: false, reason: 'A comunidade não está configurada. O administrador escolhe o número e o grupo em Contemplada › Configurações › Comunidade.', text };
  }
  const walite = require('./walite');
  let r;
  try {
    // Grupo escolhido antes do reconhecimento pelo link: confere uma vez se é a comunidade em si (que não recebe mensagens)
    // e passa a usar o grupo de avisos dela
    if (!cfg.group_kind) {
      const g = await walite.groupTarget(db, cfg.instance_id, cfg.group_jid);
      if (!g) throw badRequest('O número escolhido não participa do grupo configurado. Em Contemplada › Configurações, cole o link de convite da comunidade e clique em Reconhecer.');
      const all = config(db);
      Object.assign(all.comunidade, { group_jid: g.id, group_name: g.id === cfg.group_jid ? cfg.group_name || g.label : g.label, group_kind: g.kind });
      setSetting(db, 'contemplada', all);
      if (g.id !== cfg.group_jid) audit(db, user, 'contemplada_config', null, 'grupo_corrigido', { de: cfg.group_jid, para: g.id, grupo: g.label });
      Object.assign(cfg, all.comunidade);
    }
    r = await walite.sendToChat(db, cfg.instance_id, cfg.group_jid, text);
  } catch (e) {
    return { sent: false, reason: e.message, text };
  }
  for (const l of letters) letterEvent(db, l.id, 'comunidade', { grupo: cfg.group_name || cfg.group_jid, simulado: !!r.simulated }, { userId: user.id });
  audit(db, user, 'cont_letter', null, 'enviada_comunidade', { cartas: letters.map((l) => l.code), grupo: cfg.group_name || cfg.group_jid });
  return { sent: true, simulated: !!r.simulated, group: cfg.group_name || cfg.group_jid };
}

/** Grupos do número escolhido (o administrador escolhe o grupo de avisos da comunidade). */
async function communityGroups(db, user, instanceId) {
  if (user.role !== 'admin') throw forbidden('Só o administrador configura a comunidade.');
  if (!instanceId) throw badRequest('Escolha o número do WhatsApp Lite.');
  return { groups: await require('./walite').listGroups(db, Number(instanceId)) };
}

/**
 * Comunidade pelo link de convite (copiado no WhatsApp): o CRM reconhece a comunidade, acha o grupo de avisos dela e confere se o
 * número participa e é administrador. entrar: o número entra pelo link quando ainda não participa.
 */
async function communityFromLink(db, user, body = {}) {
  if (user.role !== 'admin') throw forbidden('Só o administrador configura a comunidade.');
  if (!body.instance_id) throw badRequest('Escolha o número do WhatsApp Lite.');
  const walite = require('./walite');
  const r = await walite.groupFromInvite(db, Number(body.instance_id), body.link, { join: !!body.entrar });
  // destino "aviso": o grupo que recebe o aviso das cartas da LP (mesmo reconhecimento, outro registro)
  const [ok, out] = body.destino === 'aviso' ? ['grupo_aviso_reconhecido', 'grupo_aviso_sem_participar'] : ['comunidade_reconhecida', 'comunidade_sem_participar'];
  audit(db, user, 'contemplada_config', null, r.ok ? ok : out, { grupo: r.group?.label || r.link?.subject, entrou: !!r.joined });
  return r;
}

/* ------------------------- Configuração (tela) ------------------------- */

/** O que a tela precisa: régua de comissão, listas e, para o administrador, a configuração completa. */
function uiConfig(db, user) {
  perms.requireModule(user, 'contemplada');
  // Primeira abertura depois de uma atualização da padronização: passa o estoque pela base de termos (uma vez)
  require('./contemplated-collect').ensureStandard(db);
  const cfg = config(db);
  const inst = cfg.comunidade.instance_id ? db.prepare('SELECT id, name, status FROM wa_instances WHERE id = ?').get(Number(cfg.comunidade.instance_id)) : null;
  const out = {
    commission: { pct: clampCommission(cfg.comissao_pct), max: COMMISSION_MAX, base: cfg.comissao_base },
    segments: SEGMENTS, status: STATUS, order: ORDER,
    can_manage: isManager(user), can_buy: perms.hasModule(user, 'contemplada_compras'), is_admin: user.role === 'admin',
    community: { configured: !!(cfg.comunidade.instance_id && cfg.comunidade.group_jid), group_name: cfg.comunidade.group_name || null, instance_name: inst?.name || null, instance_connected: inst?.status === 'conectado' },
    templates: { modelo: cfg.comunidade.modelo, modelo_juncao: cfg.comunidade.modelo_juncao },
    administrators: db.prepare('SELECT id, name FROM administrators WHERE active = 1 ORDER BY name').all().map((a) => ({ id: a.id, name: terms.cleanAdminName(a.name) })),
    last_collection: getSetting(db, 'cont_ultima_coleta') || null,
  };
  if (user.role === 'admin') {
    out.settings = {
      comissao_pct: clampCommission(cfg.comissao_pct), comissao_base: cfg.comissao_base, coleta_ativa: cfg.coleta_ativa !== false,
      queda_alerta_pct: cfg.queda_alerta_pct, aprovadores: cfg.aprovadores, compras_responsavel: cfg.compras_responsavel,
      comunidade: { instance_id: cfg.comunidade.instance_id, group_jid: cfg.comunidade.group_jid, group_name: cfg.comunidade.group_name, group_kind: cfg.comunidade.group_kind || '', group_link: cfg.comunidade.group_link || '' },
      aviso_lp: { ativo: cfg.aviso_lp.ativo !== false, instance_id: cfg.aviso_lp.instance_id, group_jid: cfg.aviso_lp.group_jid, group_name: cfg.aviso_lp.group_name, group_kind: cfg.aviso_lp.group_kind || '', group_link: cfg.aviso_lp.group_link || '' },
    };
    out.instances = db.prepare('SELECT id, name, status FROM wa_instances ORDER BY name').all();
    out.users = db.prepare("SELECT id, name FROM users WHERE active = 1 AND role IN ('admin','gestor') ORDER BY name").all();
  }
  return out;
}

const emailList = (v) => {
  const list = (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const bad = list.find((e) => !isValidEmail(e));
  if (bad) throw badRequest(`E-mail inválido: ${bad}`);
  return [...new Set(list)].slice(0, 10);
};

/** Configuração do administrador: comissão padrão, comunidade, aprovadores das compras e alertas da coleta. */
function saveConfig(db, user, data = {}) {
  if (user.role !== 'admin') throw forbidden('Só o administrador altera a configuração das contempladas.');
  const cur = config(db);
  const next = { ...cur, comunidade: { ...cur.comunidade }, aviso_lp: { ...cur.aviso_lp } };
  delete next.comissao_opcoes; // atalhos da régua antiga: a régua agora vai de 0,1 em 0,1
  if (data.comissao_pct !== undefined) {
    const p = toNumber(data.comissao_pct);
    if (p == null || p < 0 || p > COMMISSION_MAX) throw badRequest(`Comissão padrão: de 0% a ${COMMISSION_MAX}%.`);
    next.comissao_pct = clampCommission(p);
  }
  if (data.comissao_base !== undefined) next.comissao_base = data.comissao_base === 'credito' ? 'credito' : 'entrada';
  if (data.coleta_ativa !== undefined) next.coleta_ativa = data.coleta_ativa === true || data.coleta_ativa === 'true' || data.coleta_ativa === 'on';
  if (data.queda_alerta_pct !== undefined) {
    const q = toNumber(data.queda_alerta_pct);
    if (q == null || q < 10 || q > 90) throw badRequest('Alerta de queda: de 10% a 90%.');
    next.queda_alerta_pct = q;
  }
  if (data.aprovadores !== undefined) next.aprovadores = emailList(data.aprovadores);
  if (data.compras_responsavel !== undefined) {
    const id = data.compras_responsavel ? Number(data.compras_responsavel) : null;
    if (id && !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id)) throw badRequest('Responsável pelas compras não encontrado.');
    next.compras_responsavel = id;
  }
  const c = data.comunidade || {};
  if (c.instance_id !== undefined) {
    const id = c.instance_id ? Number(c.instance_id) : null;
    if (id && !db.prepare('SELECT 1 FROM wa_instances WHERE id = ?').get(id)) throw badRequest('Número do WhatsApp Lite não encontrado.');
    next.comunidade.instance_id = id;
  }
  if (c.group_jid !== undefined) {
    const jid = String(c.group_jid || '').trim();
    if (jid && !/^[\d-]+@g\.us$/.test(jid)) throw badRequest('Grupo inválido: escolha o grupo de avisos da comunidade na lista.');
    if (c.group_kind === 'comunidade') throw badRequest('A comunidade em si não recebe mensagens: escolha o grupo de avisos dela (o que aparece como "› Avisos") ou use o link de convite.');
    if (jid !== next.comunidade.group_jid || c.group_kind !== undefined) next.comunidade.group_kind = ['avisos', 'grupo'].includes(c.group_kind) ? c.group_kind : '';
    next.comunidade.group_jid = jid;
  }
  if (c.group_name !== undefined) next.comunidade.group_name = String(c.group_name || '').slice(0, 120);
  if (c.group_link !== undefined) {
    const link = String(c.group_link || '').trim();
    if (link && !require('./walite').inviteCode(link)) throw badRequest('Link de convite inválido (https://chat.whatsapp.com/…).');
    next.comunidade.group_link = link.slice(0, 200);
  }
  // Aviso das cartas da LP no grupo do WhatsApp
  const a = data.aviso_lp || {};
  if (a.ativo !== undefined) next.aviso_lp.ativo = a.ativo === true || a.ativo === 'true' || a.ativo === 'on';
  if (a.instance_id !== undefined) {
    const id = a.instance_id ? Number(a.instance_id) : null;
    if (id && !db.prepare('SELECT 1 FROM wa_instances WHERE id = ?').get(id)) throw badRequest('Número do WhatsApp Lite do aviso das cartas não encontrado.');
    next.aviso_lp.instance_id = id;
  }
  if (a.group_jid !== undefined) {
    const jid = String(a.group_jid || '').trim();
    if (jid && !/^[\d-]+@g\.us$/.test(jid)) throw badRequest('Grupo do aviso das cartas inválido: reconheça o grupo pelo link de convite.');
    if (a.group_kind === 'comunidade') throw badRequest('A comunidade em si não recebe mensagens: cole o link do grupo (ou o da comunidade, para usar o grupo de avisos dela).');
    if (jid !== next.aviso_lp.group_jid || a.group_kind !== undefined) next.aviso_lp.group_kind = ['avisos', 'grupo'].includes(a.group_kind) ? a.group_kind : '';
    next.aviso_lp.group_jid = jid;
  }
  if (a.group_name !== undefined) next.aviso_lp.group_name = String(a.group_name || '').slice(0, 120);
  if (a.group_link !== undefined) {
    const link = String(a.group_link || '').trim();
    if (link && !require('./walite').inviteCode(link)) throw badRequest('Link de convite do grupo do aviso inválido (https://chat.whatsapp.com/…).');
    next.aviso_lp.group_link = link.slice(0, 200);
  }
  for (const k of ['modelo', 'modelo_juncao']) {
    if (c[k] === undefined) continue;
    const t = String(c[k] || '').trim();
    if (t.length > 3000) throw badRequest('Modelo de mensagem longo demais (máximo de 3.000 caracteres).');
    next.comunidade[k] = t || (k === 'modelo' ? DEFAULT_TEMPLATE : DEFAULT_TEMPLATE_JUNCAO);
  }
  setSetting(db, 'contemplada', next);
  audit(db, user, 'settings', null, 'contemplada_configurada', {
    comissao_pct: next.comissao_pct, comissao_base: next.comissao_base, comunidade: next.comunidade.group_name || null,
    aviso_lp: next.aviso_lp.ativo && next.aviso_lp.group_jid ? next.aviso_lp.group_name || next.aviso_lp.group_jid : null,
  });
  return uiConfig(db, user);
}

module.exports = {
  SEGMENTS, STATUS, ORDER, DEFAULT_TEMPLATE, DEFAULT_TEMPLATE_JUNCAO, config, fold, BRL, PCT, metrics, monthlyRate, annuityRate, commissionFrom,
  PARCELA_MIN, crossCheck, letterProblem, partnerNameSql, mixProblems, MATCH,
  present, list, getLetter, createLetter, updateLetter, letterEvent, matchAdministrator, highlights, ranking, flowRanges, summarize, combine,
  autoCombine, suggest, toProposal, communityText, sendCommunity, communityGroups, communityFromLink, uiConfig, saveConfig,
};
