'use strict';
/**
 * Engenharia de Vendas (só o administrador): controla o motor de captação, atendimento e qualificação com os dados do
 * próprio CRM. Nada é digitado duas vezes: leads, campanhas, etapas, reuniões, ligações, mensagens, vendas e contas a pagar
 * já existem; aqui entram só o gasto de cada campanha (ev_spend) e as tarifas (configuração).
 *
 * Definições (horários de Brasília):
 *  - Lead: cadastro novo no período (cadastros mesclados não contam).
 *  - MQL: triagem concluída com interesse. SQL: qualificado para a R1 (ou com a R1 agendada). Quem pulou uma etapa conta
 *    nas anteriores, com a data da etapa seguinte.
 *  - Cliente novo: primeira venda não cancelada do cadastro. As vendas seguintes são expansão e não dividem o CAC.
 *  - Campanha do lead: o primeiro toque com campanha (utm_campaign ou o nome da campanha da plataforma).
 *  - Custo total: mídia + ligações + mensagens + IA + categorias do Financeiro escolhidas na configuração.
 *  - Mídia: o maior valor entre o gasto lançado por campanha e o tráfego pago do Financeiro no período (é o mesmo
 *    dinheiro visto de dois lados: somar contaria duas vezes). O que passa do lançado aparece como "sem campanha".
 *  - Custo por MQL/SQL/CAC: custo total do período ÷ quantos viraram MQL/SQL/clientes no mesmo período.
 */
const { requireModule } = require('../permissions');
const { badRequest, notFound, forbidden, clean, nowIso } = require('../util');
const { getSetting, setSetting } = require('../db');
const { audit } = require('../core');
const { periodOf } = require('./bi');

const SP = 3 * 3600000;
const DAY = 86400000;
const SLA_MIN = 15;
const PLATFORMS = { meta: 'Meta (Facebook e Instagram)', google: 'Google', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', outra: 'Outra' };
/** Frente de cada origem do cadastro (as origens novas entram em "Outras"). */
const FRONTS = { inbound: 'Inbound e LP', outbound: 'Outbound', indicacao: 'Indicação', outras: 'Outras' };
const FRONT_OF = {
  meta_ads: 'inbound', instagram: 'inbound', facebook: 'inbound', linkedin: 'inbound', tiktok: 'inbound', landing_page: 'inbound', site: 'inbound', whatsapp: 'inbound',
  ligacao_ativa: 'outbound', discadora: 'outbound', prospeccao_propria: 'outbound', importacao: 'outbound', indicacao: 'indicacao',
};

const guard = (user) => {
  requireModule(user, 'engenharia');
  if (user.role !== 'admin') throw forbidden('A Engenharia de Vendas é só do administrador.');
};
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const div = (a, b) => (b && a != null ? r2(a / b) : null);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const localDay = (iso) => new Date(Date.parse(iso) - SP).toISOString().slice(0, 10);
const keyOf = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const minDate = (...v) => v.filter(Boolean).sort()[0] || null;

/* ------------------------- Configuração ------------------------- */

const TARIFFS = {
  ligacao_chamada: 'Custo por ligação feita', ligacao_minuto: 'Custo por minuto falado',
  msg_modelo: 'Mensagem de modelo (API oficial)', msg_conversa: 'Mensagem dentro da conversa (API oficial)',
  ia_entrada: 'IA: por 1 milhão de tokens de entrada', ia_saida: 'IA: por 1 milhão de tokens de saída',
};

/** Tarifa vazia (null) = não informada, o custo fica de fora e a tela avisa; zero = informada como gratuita. */
function config(db) {
  const saved = getSetting(db, 'engenharia_vendas') || {};
  const cats = db.prepare("SELECT id, name, group_name FROM fin_categories WHERE direction = 'pagar' AND active = 1 ORDER BY position, id").all();
  const ads = cats.find((c) => /^tr[aá]fego pago/i.test(c.name));
  const trafego = saved.trafego !== undefined ? saved.trafego : ads?.id ?? null;
  const categorias = Array.isArray(saved.categorias) ? saved.categorias : cats.filter((c) => c.group_name === 'Marketing e vendas' && c.id !== trafego).map((c) => c.id);
  return { tarifas: Object.fromEntries(Object.keys(TARIFFS).map((k) => [k, saved.tarifas?.[k] ?? null])), trafego, categorias: categorias.filter((id) => id !== trafego), cats };
}

function configView(db, user) {
  guard(user);
  const c = config(db);
  return { tarifas: c.tarifas, rotulos: TARIFFS, trafego: c.trafego, categorias: c.categorias, categorias_financeiro: c.cats };
}

function saveConfig(db, user, body = {}) {
  guard(user);
  const c = config(db);
  const tarifas = { ...c.tarifas };
  for (const k of Object.keys(TARIFFS)) {
    const v = body.tarifas?.[k];
    if (v === undefined) continue;
    if (v === null || v === '') tarifas[k] = null;
    else if (!Number.isFinite(Number(v)) || Number(v) < 0) throw badRequest(`${TARIFFS[k]}: informe um valor a partir de zero.`);
    else tarifas[k] = Number(v);
  }
  const valid = new Set(c.cats.map((x) => x.id));
  const trafego = body.trafego === undefined ? c.trafego : body.trafego ? Number(body.trafego) : null;
  if (trafego != null && !valid.has(trafego)) throw badRequest('Categoria de tráfego pago inválida.');
  const categorias = body.categorias === undefined ? c.categorias : [...new Set((Array.isArray(body.categorias) ? body.categorias : []).map(Number))];
  if (categorias.some((id) => !valid.has(id))) throw badRequest('Categoria do Financeiro inválida.');
  setSetting(db, 'engenharia_vendas', { tarifas, trafego, categorias });
  audit(db, user, 'settings', null, 'engenharia_config', { tarifas, trafego, categorias });
  return configView(db, user);
}

/* ------------------------- Gasto por campanha ------------------------- */

const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
const spendRow = (db, id) => {
  const r = db.prepare('SELECT * FROM ev_spend WHERE id = ?').get(Number(id));
  if (!r) throw notFound('Gasto não encontrado.');
  return r;
};
const intOrNull = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  if (!Number.isInteger(Number(v)) || Number(v) < 0) throw badRequest(`${label}: informe um número inteiro.`);
  return Number(v);
};

function saveSpend(db, user, id, body = {}) {
  guard(user);
  const cur = id ? spendRow(db, id) : {};
  const d = { ...cur, ...body };
  const campaign = String(clean(d.campaign) || '').slice(0, 160);
  if (!campaign) throw badRequest('Informe a campanha.');
  if (!PLATFORMS[d.platform]) throw badRequest('Escolha a plataforma.');
  if (!isDay(d.day_from) || !isDay(d.day_to)) throw badRequest('Informe o primeiro e o último dia do gasto.');
  if (d.day_to < d.day_from) throw badRequest('O último dia deve ser depois do primeiro.');
  const amount = Number(d.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw badRequest('Informe o valor gasto.');
  const vals = [campaign, keyOf(campaign), d.platform, d.day_from, d.day_to, r2(amount), intOrNull(d.impressions, 'Impressões'), intOrNull(d.clicks, 'Cliques'), clean(d.notes) || null];
  const now = nowIso();
  if (id) db.prepare('UPDATE ev_spend SET campaign = ?, campaign_key = ?, platform = ?, day_from = ?, day_to = ?, amount = ?, impressions = ?, clicks = ?, notes = ?, updated_at = ? WHERE id = ?').run(...vals, now, cur.id);
  else id = Number(db.prepare('INSERT INTO ev_spend (campaign, campaign_key, platform, day_from, day_to, amount, impressions, clicks, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, user.id, now, now).lastInsertRowid);
  audit(db, user, 'ev_spend', Number(id), cur.id ? 'gasto_alterado' : 'gasto_lancado', { campanha: campaign, valor: r2(amount), de: d.day_from, ate: d.day_to });
  return { id: Number(id) };
}

function removeSpend(db, user, id) {
  guard(user);
  const r = spendRow(db, id);
  db.prepare('DELETE FROM ev_spend WHERE id = ?').run(r.id);
  audit(db, user, 'ev_spend', r.id, 'gasto_excluido', { campanha: r.campaign, valor: r.amount, de: r.day_from, ate: r.day_to });
  return { ok: true };
}

/** Gasto dentro do período: um lançamento de vários dias entra na proporção dos dias que caem no período. */
function spendIn(rows, d0, d1) {
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1;
  const out = new Map();
  for (const r of rows) {
    const a = r.day_from > d0 ? r.day_from : d0;
    const b = r.day_to < d1 ? r.day_to : d1;
    if (b < a) continue;
    const share = days(a, b) / days(r.day_from, r.day_to);
    const g = out.get(r.campaign_key) || { nome: r.campaign, plataformas: new Set(), gasto: 0, impressoes: 0, cliques: 0 };
    g.plataformas.add(r.platform);
    g.gasto += r.amount * share;
    g.impressoes += (r.impressions || 0) * share;
    g.cliques += (r.clicks || 0) * share;
    out.set(r.campaign_key, g);
  }
  return out;
}

/* ------------------------- Leads com as datas de cada etapa ------------------------- */

/**
 * Cadastros que entraram ou avançaram desde `since`, com a campanha do primeiro toque e a data em que chegaram a cada etapa.
 * As consultas usam a mesma seleção: poucas idas ao banco (no Postgres da Vercel, cada consulta é uma viagem).
 */
function loadLeads(db, since) {
  const day = localDay(since);
  const PICK = `WITH alvo AS (SELECT id FROM contacts WHERE created_at >= ?
    UNION SELECT contact_id FROM opportunities WHERE triaged_at >= ? OR qualified_at >= ?
    UNION SELECT contact_id FROM tasks WHERE type = 'reuniao' AND contact_id IS NOT NULL AND (created_at >= ? OR due_at >= ?)
    UNION SELECT contact_id FROM sales WHERE substr(COALESCE(payment_date, confirmed_at, created_at), 1, 10) >= ?)`;
  const all = (sql) => db.prepare(`${PICK} ${sql}`).all(since, since, since, since, since, day);
  const leads = new Map();
  for (const c of all(`SELECT c.id, c.name, c.created_at, c.first_contact_at, c.origin, c.campaign FROM contacts c JOIN alvo ON alvo.id = c.id WHERE c.merged_into_id IS NULL`)) {
    leads.set(c.id, { id: c.id, nome: c.name, entrou: c.created_at, contato: c.first_contact_at, origem: c.origin || 'outra', campanha: null, campanha_cadastro: clean(c.campaign) || null, vendas: [], etapa: null });
  }
  for (const o of all(`SELECT o.contact_id, COALESCE(NULLIF(o.utm_campaign, ''), NULLIF(o.campaign_name, '')) AS camp FROM contact_origins o JOIN alvo ON alvo.id = o.contact_id ORDER BY COALESCE(o.received_at, o.created_at), o.id`)) {
    const l = leads.get(o.contact_id);
    if (l && !l.campanha && clean(o.camp)) l.campanha = clean(o.camp);
  }
  for (const o of all(`SELECT o.contact_id, o.triage, o.triaged_at, o.qualified_at, o.r1_won_at, s.name AS stage FROM opportunities o JOIN alvo ON alvo.id = o.contact_id LEFT JOIN pipeline_stages s ON s.id = o.stage_id ORDER BY o.id`)) {
    const l = leads.get(o.contact_id);
    if (!l) continue;
    let interest = null;
    try {
      interest = JSON.parse(o.triage || '{}').interesse;
    } catch {
      interest = null;
    }
    if (o.triaged_at && interest === 'sim') l.mql = minDate(l.mql, o.triaged_at);
    l.sql = minDate(l.sql, o.qualified_at);
    l.r1 = minDate(l.r1, o.r1_won_at);
    l.etapa = o.stage || l.etapa;
  }
  for (const t of all(`SELECT t.contact_id, t.created_at, t.due_at, t.status, t.outcome FROM tasks t JOIN alvo ON alvo.id = t.contact_id WHERE t.type = 'reuniao' AND COALESCE(t.meeting_kind, 'r1') = 'r1'`)) {
    const l = leads.get(t.contact_id);
    if (!l) continue;
    l.r1 = minDate(l.r1, t.created_at);
    if (t.status === 'concluida' && t.outcome === 'realizada') l.r1_feita = minDate(l.r1_feita, t.due_at);
  }
  for (const s of all(`SELECT s.contact_id, substr(COALESCE(s.payment_date, s.confirmed_at, s.created_at), 1, 10) AS dia, s.credit_value FROM sales s JOIN alvo ON alvo.id = s.contact_id WHERE s.status != 'cancelada' ORDER BY dia, s.id`)) {
    leads.get(s.contact_id)?.vendas.push({ dia: s.dia, credito: Number(s.credit_value) || 0 });
  }
  for (const l of leads.values()) {
    l.campanha = l.campanha || l.campanha_cadastro;
    l.chave = l.campanha ? keyOf(l.campanha) : null;
    l.venda = l.vendas[0]?.dia ? new Date(Date.parse(`${l.vendas[0].dia}T12:00:00Z`)).toISOString() : null;
    // Quem pulou uma etapa conta nas anteriores
    l.r1_feita = minDate(l.r1_feita, l.venda);
    l.r1 = minDate(l.r1, l.r1_feita);
    l.sql = minDate(l.sql, l.r1);
    l.mql = minDate(l.mql, l.sql);
    l.contato = minDate(l.contato, l.mql);
  }
  return [...leads.values()];
}

/* ------------------------- Custos de contato: ligações, mensagens e IA ------------------------- */

const CALL_TYPES = "('ligacao_realizada','tentativa_sem_atendimento')";
const CALL_COLS = 'COUNT(*) AS ligacoes, COALESCE(SUM(a.duration_seconds), 0) AS segundos';
const MSG_COLS = `SUM(CASE WHEN COALESCE(w.channel, 'oficial') = 'oficial' AND m.kind = 'template' THEN 1 ELSE 0 END) AS modelos,
  SUM(CASE WHEN COALESCE(w.channel, 'oficial') = 'oficial' AND m.kind != 'template' THEN 1 ELSE 0 END) AS conversa, SUM(CASE WHEN w.channel = 'lite' THEN 1 ELSE 0 END) AS lite`;
const AI_COLS = 'COALESCE(SUM(g.tokens_in), 0) AS tokens_in, COALESCE(SUM(g.tokens_out), 0) AS tokens_out';
const FAILED = "('falhou','pendente')";
const n = (v) => Number(v) || 0;

/** Custo de cada canal pelas tarifas. null = houve uso, mas falta a tarifa. */
function priceContact(u, t) {
  const sum = (parts, anyOf = false) => {
    const used = parts.filter(([qty]) => qty > 0);
    const known = used.filter(([, tariff]) => tariff != null);
    if (used.length && (anyOf ? !known.length : known.length < used.length)) return null;
    return r2(known.reduce((acc, [qty, tariff]) => acc + qty * tariff, 0));
  };
  return {
    // A ligação pode ser cobrada por chamada, por minuto ou pelos dois: basta uma das tarifas
    ligacoes: sum([[n(u.ligacoes), t.ligacao_chamada], [n(u.segundos) / 60, t.ligacao_minuto]], true),
    mensagens: sum([[n(u.modelos), t.msg_modelo], [n(u.conversa), t.msg_conversa]]),
    ia: sum([[n(u.tokens_in) / 1e6, t.ia_entrada], [n(u.tokens_out) / 1e6, t.ia_saida]]),
  };
}

function usage(db, from, to) {
  const one = (sql) => db.prepare(sql).get(from, to) || {};
  return {
    ...one(`SELECT ${CALL_COLS} FROM activities a WHERE a.type IN ${CALL_TYPES} AND a.occurred_at >= ? AND a.occurred_at < ?`),
    ...one(`SELECT ${MSG_COLS} FROM wa_messages m JOIN wa_conversations w ON w.id = m.conversation_id WHERE m.direction = 'out' AND m.status NOT IN ${FAILED} AND m.created_at >= ? AND m.created_at < ?`),
    ...one(`SELECT ${AI_COLS} FROM wa_agent_log g WHERE g.created_at >= ? AND g.created_at < ?`),
  };
}

/** Uso por cadastro (desde o primeiro contato), para o custo de cada lead da campanha. */
function usageByContact(db, since) {
  const out = new Map();
  const add = (rows) => rows.forEach((r) => out.set(r.contact_id, { ...out.get(r.contact_id), ...r }));
  add(db.prepare(`SELECT a.contact_id, ${CALL_COLS} FROM activities a JOIN contacts c ON c.id = a.contact_id WHERE c.created_at >= ? AND a.type IN ${CALL_TYPES} GROUP BY a.contact_id`).all(since));
  add(db.prepare(`SELECT w.contact_id, ${MSG_COLS} FROM wa_messages m JOIN wa_conversations w ON w.id = m.conversation_id JOIN contacts c ON c.id = w.contact_id WHERE c.created_at >= ? AND m.direction = 'out' AND m.status NOT IN ${FAILED} GROUP BY w.contact_id`).all(since));
  add(db.prepare(`SELECT g.contact_id, ${AI_COLS} FROM wa_agent_log g JOIN contacts c ON c.id = g.contact_id WHERE c.created_at >= ? GROUP BY g.contact_id`).all(since));
  return out;
}

/** Despesas do Financeiro com vencimento no período: tráfego pago e as categorias escolhidas. */
function finance(db, cfg, d0, d1) {
  const rows = db.prepare(`SELECT t.category_id AS id, SUM(COALESCE(i.paid_amount, i.amount)) AS v FROM fin_installments i JOIN fin_titles t ON t.id = i.title_id
    WHERE t.direction = 'pagar' AND i.status != 'cancelado' AND i.due_date BETWEEN ? AND ? GROUP BY t.category_id`).all(d0, d1);
  const names = new Map(cfg.cats.map((c) => [c.id, c.name]));
  const itens = rows.filter((r) => cfg.categorias.includes(r.id)).map((r) => ({ nome: names.get(r.id), valor: r2(r.v) }));
  return { trafego: r2(rows.find((r) => r.id === cfg.trafego)?.v), itens, outras: r2(itens.reduce((t, x) => t + x.valor, 0)) };
}

/* ------------------------- Painel ------------------------- */

function windowMetrics(db, leads, cfg, spendRows, from, to) {
  const d0 = localDay(from);
  const d1 = localDay(new Date(Date.parse(to) - 1).toISOString());
  const inWin = (iso) => !!iso && iso >= from && iso < to;
  const cohort = leads.filter((l) => inWin(l.entrou));
  const camp = spendIn(spendRows, d0, d1);
  const gasto = [...camp.values()].reduce((t, g) => t + g.gasto, 0);
  const u = usage(db, from, to);
  const contato = priceContact(u, cfg.tarifas);
  const fin = finance(db, cfg, d0, d1);
  const semCampanha = Math.max(0, fin.trafego - gasto);
  const midia = r2(gasto + semCampanha);
  const total = r2(midia + n(contato.ligacoes) + n(contato.mensagens) + n(contato.ia) + fin.outras);
  const vendas = leads.flatMap((l) => l.vendas.map((v, i) => ({ ...v, nova: i === 0 }))).filter((v) => v.dia >= d0 && v.dia <= d1);
  const novos = vendas.filter((v) => v.nova).length;
  const mql = leads.filter((l) => inWin(l.mql)).length;
  const sql = leads.filter((l) => inWin(l.sql)).length;
  const pagos = cohort.filter((l) => l.chave && camp.has(l.chave)).length;
  const mensagens = n(u.modelos) + n(u.conversa);
  const inbound = cohort.filter((l) => FRONT_OF[l.origem] === 'inbound');
  // Só entra na conta do prazo quem já teve os 15 minutos
  const due = inbound.filter((l) => (l.contato && l.contato >= l.entrou ? true : Date.now() - Date.parse(l.entrou) >= SLA_MIN * 60000));
  const onTime = due.filter((l) => l.contato && Date.parse(l.contato) - Date.parse(l.entrou) <= SLA_MIN * 60000);
  const kpis = {
    leads: cohort.length, mql, sql, r1: leads.filter((l) => inWin(l.r1)).length, r1_feitas: leads.filter((l) => inWin(l.r1_feita)).length,
    clientes: novos, expansao: vendas.length - novos, credito: r2(vendas.reduce((t, v) => t + v.credito, 0)),
    custo_total: total, leads_pagos: pagos, cpl: gasto ? div(gasto, pagos) : null,
    custo_mql: total ? div(total, mql) : null, custo_sql: total ? div(total, sql) : null, cac: total ? div(total, novos) : null,
    no_prazo: pct(onTime.length, due.length), no_prazo_n: onTime.length, no_prazo_de: due.length,
    ligacoes: n(u.ligacoes), minutos: r2(n(u.segundos) / 60), custo_ligacao: contato.ligacoes == null ? null : div(contato.ligacoes, n(u.ligacoes)),
    mensagens, mensagens_lite: n(u.lite), custo_mensagem: contato.mensagens == null ? null : div(contato.mensagens, mensagens),
    tokens: n(u.tokens_in) + n(u.tokens_out),
  };
  const custos = [
    { chave: 'campanhas', nome: 'Anúncios por campanha', valor: r2(gasto) },
    { chave: 'sem_campanha', nome: 'Anúncios sem campanha', valor: r2(semCampanha) },
    { chave: 'ligacoes', nome: 'Ligações', valor: contato.ligacoes, uso: `${kpis.ligacoes} ligações` },
    { chave: 'mensagens', nome: 'WhatsApp oficial', valor: contato.mensagens, uso: `${mensagens} mensagens` },
    { chave: 'ia', nome: 'IA do atendimento', valor: contato.ia, uso: `${Math.round(kpis.tokens / 1000)} mil tokens` },
    ...fin.itens.map((x) => ({ chave: 'financeiro', nome: x.nome, valor: x.valor })),
  ];
  return { kpis, custos, cohort, fin, gasto: r2(gasto), semCampanha: r2(semCampanha), contato };
}

const STEPS = [['entrou', 'Lead'], ['contato', 'Contatado'], ['mql', 'MQL'], ['sql', 'SQL'], ['r1', 'R1 agendada'], ['r1_feita', 'R1 realizada'], ['venda', 'Venda']];
const steps = (rows) => Object.fromEntries(STEPS.map(([k]) => [k, rows.filter((l) => l[k]).length]));

function funnel(cohort) {
  const s = steps(cohort);
  return STEPS.map(([k, nome], i) => ({ chave: k, nome, n: s[k], da_anterior: i ? pct(s[k], s[STEPS[i - 1][0]]) : null, do_topo: pct(s[k], s.entrou) }));
}

/** O que falta para os custos ficarem completos (vazio = nada). */
function gaps(cur, cfg) {
  const out = [];
  if (!cur.gasto && !cur.semCampanha) out.push({ texto: 'Nenhum gasto de mídia neste período: o CAC não inclui anúncio.', link: '#/engenharia/campanhas', acao: 'Lançar gasto' });
  if (cur.semCampanha) out.push({ texto: `O Financeiro tem ${cur.semCampanha.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de tráfego pago além do lançado por campanha. Entra no CAC, mas não aparece em nenhuma campanha.`, link: '#/engenharia/campanhas', acao: 'Dividir por campanha' });
  if (cur.contato.ligacoes == null) out.push({ texto: `${cur.kpis.ligacoes} ligações sem tarifa: o custo delas está fora do CAC.`, link: '#/engenharia/custos', acao: 'Informar tarifa' });
  if (cur.contato.mensagens == null) out.push({ texto: `${cur.kpis.mensagens} mensagens do WhatsApp oficial sem tarifa: o custo delas está fora do CAC.`, link: '#/engenharia/custos', acao: 'Informar tarifa' });
  if (cur.contato.ia == null) out.push({ texto: 'A IA do atendimento foi usada, mas sem tarifa: o custo dela está fora do CAC.', link: '#/engenharia/custos', acao: 'Informar tarifa' });
  if (cfg.trafego == null) out.push({ texto: 'Falta dizer qual categoria do Financeiro é o tráfego pago.', link: '#/engenharia/custos', acao: 'Escolher categoria' });
  return out;
}

function dashboard(db, user, q = {}) {
  guard(user);
  const period = periodOf(q);
  const cfg = config(db);
  const spendRows = db.prepare('SELECT * FROM ev_spend WHERE day_to >= ? AND day_from <= ?').all(localDay(period.prev_from), localDay(period.to));
  const leads = loadLeads(db, period.prev_from);
  const cur = windowMetrics(db, leads, cfg, spendRows, period.from, period.to);
  const prev = windowMetrics(db, leads, cfg, spendRows, period.prev_from, period.prev_to);
  const frentes = Object.entries(FRONTS).map(([k, nome]) => {
    const s = steps(cur.cohort.filter((l) => (FRONT_OF[l.origem] || 'outras') === k));
    return { chave: k, nome, leads: s.entrou, mql: s.mql, sql: s.sql, r1: s.r1, vendas: s.venda, conversao: pct(s.venda, s.entrou) };
  }).filter((f) => f.leads);
  return { period, kpis: cur.kpis, prev: prev.kpis, funil: funnel(cur.cohort), frentes, custos: cur.custos.filter((c) => c.valor || c.valor == null), faltas: gaps(cur, cfg) };
}

/* ------------------------- Campanhas ------------------------- */

const NO_CAMPAIGN = '(sem campanha)';

function campaignRows(db, period) {
  const cfg = config(db);
  const d0 = localDay(period.from);
  const d1 = localDay(new Date(Date.parse(period.to) - 1).toISOString());
  const spendRows = db.prepare('SELECT * FROM ev_spend WHERE day_to >= ? AND day_from <= ? ORDER BY day_from DESC, id DESC').all(d0, d1);
  const spend = spendIn(spendRows, d0, d1);
  const cohort = loadLeads(db, period.from).filter((l) => l.entrou >= period.from && l.entrou < period.to);
  const uses = usageByContact(db, period.from);
  const groups = new Map([...spend].map(([k, g]) => [k, { nome: g.nome, leads: [] }]));
  for (const l of cohort) {
    const k = l.chave || '';
    if (!groups.has(k)) groups.set(k, { nome: l.campanha || NO_CAMPAIGN, leads: [] });
    const c = priceContact(uses.get(l.id) || {}, cfg.tarifas);
    l.contato_custo = r2(n(c.ligacoes) + n(c.mensagens) + n(c.ia));
    l.uso = uses.get(l.id) || {};
    groups.get(k).leads.push(l);
  }
  const rows = [...groups].map(([chave, g]) => {
    const sp = spend.get(chave);
    const s = steps(g.leads);
    const gasto = sp ? r2(sp.gasto) : null;
    const contato = r2(g.leads.reduce((t, l) => t + l.contato_custo, 0));
    return {
      chave, nome: g.nome, plataformas: sp ? [...sp.plataformas].map((p) => PLATFORMS[p]) : [], gasto, contato, impressoes: sp ? Math.round(sp.impressoes) : null, cliques: sp ? Math.round(sp.cliques) : null,
      leads: s.entrou, mql: s.mql, sql: s.sql, r1: s.r1, vendas: s.venda, credito: r2(g.leads.reduce((t, l) => t + l.vendas.reduce((a, v) => a + v.credito, 0), 0)),
      cpl: gasto ? div(gasto, s.entrou) : null, custo_mql: gasto ? div(gasto, s.mql) : null, custo_sql: gasto ? div(gasto, s.sql) : null, cac: gasto ? div(gasto + contato, s.venda) : null,
    };
  }).sort((a, b) => (a.chave === '') - (b.chave === '') || n(b.gasto) - n(a.gasto) || b.leads - a.leads || a.nome.localeCompare(b.nome));
  return { rows, groups, spendRows };
}

function campaigns(db, user, q = {}) {
  guard(user);
  const period = periodOf(q);
  const { rows, spendRows } = campaignRows(db, period);
  const known = db.prepare(`SELECT DISTINCT COALESCE(NULLIF(utm_campaign, ''), NULLIF(campaign_name, '')) AS nome FROM contact_origins
    UNION SELECT DISTINCT campaign AS nome FROM contacts UNION SELECT DISTINCT campaign AS nome FROM ev_spend`).all().map((r) => clean(r.nome)).filter(Boolean);
  const names = new Map();
  for (const x of known) if (!names.has(keyOf(x))) names.set(keyOf(x), x);
  return { period, rows, gastos: spendRows, campanhas: [...names.values()].sort((a, b) => a.localeCompare(b)).slice(0, 300), plataformas: PLATFORMS };
}

/** Leads de uma campanha com o custo de cada um: a parte da mídia (igual para todos) + ligações, mensagens e IA dele. */
function campaignLeads(db, user, q = {}) {
  guard(user);
  const period = periodOf(q);
  const { rows, groups } = campaignRows(db, period);
  const key = keyOf(q.campanha);
  const row = rows.find((r) => r.chave === key);
  if (!row) throw notFound('Nenhum lead ou gasto desta campanha no período.');
  const leads = groups.get(key).leads.sort((a, b) => b.entrou.localeCompare(a.entrou)).slice(0, 500).map((l) => ({
    id: l.id, nome: l.nome, entrou: l.entrou, etapa: l.etapa, chegou: [...STEPS].reverse().find(([k]) => l[k])[1],
    ligacoes: n(l.uso.ligacoes), mensagens: n(l.uso.modelos) + n(l.uso.conversa) + n(l.uso.lite), midia: row.cpl, contato: l.contato_custo, custo: r2(n(row.cpl) + l.contato_custo),
  }));
  return { period, campanha: row, leads };
}

/* ------------------------- Agentes ------------------------- */

/**
 * Onde cada agente trabalha hoje no CRM. "ligado" só aparece para o que existe e está ligado de verdade; "assistido" = o agente prepara
 * e uma pessoa aprova e envia. O acerto vem do que uma pessoa conferiu no período (engenharia-radar.js).
 */
function agents(db, user, q = {}) {
  guard(user);
  const period = periodOf(q);
  // O período termina no instante da consulta, incluído: o que foi conferido neste mesmo milissegundo também conta
  const until = new Date(Date.parse(period.to) + 1).toISOString();
  const ai = require('./waagent').ready(db);
  const log = Object.fromEntries(db.prepare(`SELECT action, COUNT(*) AS n, COUNT(DISTINCT conversation_id) AS conversas FROM wa_agent_log WHERE created_at >= ? AND created_at < ? GROUP BY action`).all(period.from, until).map((r) => [r.action, r]));
  const count = (sql) => n(db.prepare(sql).get(period.from, until)?.n);
  const aiState = ai.ok ? 'ligado' : ai.reason === 'desligado' ? 'desligado' : 'incompleto';
  const aiLink = { href: '#/integracoes', texto: 'Ligar, desligar e configurar' };
  const hits = require('./engenharia-radar').accuracy(db, { from: period.from, to: until });
  const stages = require('./engenharia-social').settings(db).etapas;
  const on = Object.values(stages).filter(Boolean).length;
  const ig = require('./instagram').status(db);
  const ev = (table, col, where = '') => count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} >= ? AND ${col} < ? ${where}`);
  return {
    period,
    agentes: [
      { codigo: 'P1', nome: 'Triagem Inbound', faz: 'Responde quem chega por anúncio, LP ou WhatsApp e faz as 6 perguntas da triagem.', situacao: aiState, motor: 'IA Vero, no número central do WhatsApp',
        gera: [['Leads novos abertos', n(log.novo_lead?.n)], ['Triagens concluídas', n(log.qualificou?.n)], ['Sem fit', n(log.sem_fit?.n)]], onde: [aiLink, { href: '#/funil', texto: 'Ver no Pipeline' }] },
      { codigo: 'P2', nome: 'Atendimento WhatsApp', faz: 'Conduz a conversa, tira dúvidas, agenda a R1 e passa para o especialista.', situacao: aiState, motor: 'IA Vero, no número central do WhatsApp',
        gera: [['Conversas atendidas', n(log.respondeu?.conversas)], ['R1 agendadas', n(log.agendou_r1?.n)], ['Passadas ao especialista', n(log.transferiu?.n)]], onde: [aiLink, { href: '#/comunicacao/whatsapp', texto: 'Ver conversas' }] },
      { codigo: 'P3', nome: 'Radar Social', faz: 'Garimpa comentários de posts de terceiros e cuida de quem comenta ou manda DM no nosso perfil.', situacao: 'assistido',
        motor: `Regras do CRM, sem IA. ${ig.conectado && !ig.reconectar ? `Instagram conectado (@${ig.conta.usuario}): comentários e DMs chegam sozinhos e você envia o que aprovar. O Garimpo entra por planilha.` : ig.reconectar ? 'O Instagram perdeu a conexão: conecte de novo na Interação do Perfil.' : 'Instagram ainda não conectado: a coleta entra por planilha e o envio é feito por você.'} Etapas da Interação ligadas: ${on} de 4.`,
        gera: [['Pessoas separadas no Garimpo', ev('ev_log', 'created_at', "AND action = 'separado'")], ['Interações registradas', ev('ev_events', 'occurred_at', "AND stage <> 'ignorado'")], ['Levadas ao CRM', ev('ev_log', 'created_at', "AND action = 'no_crm'")]],
        onde: [{ href: '#/engenharia/garimpo', texto: 'Garimpo Social' }, { href: '#/engenharia/interacao', texto: 'Interação do Perfil' }] },
      { codigo: 'P4', nome: 'Caçador Outbound', faz: 'Escreve a primeira mensagem do contato frio, diferente para cada pessoa.', situacao: 'assistido', motor: 'Regras do CRM, sem IA. Ele escreve, você aprova e envia.',
        gera: [['Mensagens escritas', ev('ev_messages', 'created_at', "AND flow = 'outbound'")], ['Enviadas', ev('ev_messages', 'sent_at', "AND flow = 'outbound'")], ['Responderam', ev('ev_messages', 'reply_at', "AND flow = 'outbound'")]],
        onde: [{ href: '#/engenharia/outbound', texto: 'Abrir a fila' }, { href: '#/importar', texto: 'Importar leads' }] },
      { codigo: 'P5', nome: 'Reativação e Indicações', faz: 'Retoma leads parados e pede indicação aos clientes.', situacao: 'sem_motor', motor: 'Ainda não ligado ao CRM. As indicações vêm do Pós-venda.',
        gera: [['Indicações recebidas', count("SELECT COUNT(*) AS n FROM contacts WHERE origin = 'indicacao' AND merged_into_id IS NULL AND created_at >= ? AND created_at < ?")]], onde: [{ href: '#/posvenda', texto: 'Pós-venda' }] },
      { codigo: 'P6', nome: 'Orquestrador Validador', faz: 'Evita cadastro repetido, define o responsável e vigia o prazo de resposta.', situacao: 'regra', motor: 'Regras do próprio CRM: duplicados e roleta',
        gera: [['Leads distribuídos', count('SELECT COUNT(*) AS n FROM distribution_log WHERE created_at >= ? AND created_at < ?')]], onde: [{ href: '#/entrada', texto: 'Distribuição de leads' }] },
    ].map((a) => ({ ...a, acerto: hits[a.codigo] || null })),
  };
}

module.exports = { guard, dashboard, campaigns, campaignLeads, saveSpend, removeSpend, configView, saveConfig, agents, spendIn, priceContact, keyOf, FRONT_OF };
