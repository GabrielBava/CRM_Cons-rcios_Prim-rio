'use strict';
const { PROPOSAL_STATUS, PROPOSAL_CADENCE, PROPOSAL_CADENCE_LEGACY } = require('../constants');
const { loadContact, childScope, audit, diff, paging, optionLabel } = require('../core');
const { badRequest, notFound, HttpError, clean, toNumber, toDateOnly, nowIso, randomToken, sha256 } = require('../util');
const { tx, nextCode, getSetting } = require('../db');
const { insertActivity } = require('./activities');
const { assertOption, loadOpp } = require('./opportunities');

const COMMERCIAL_FIELDS = [
  'product_id', 'credit_value', 'term_months', 'initial_installment', 'payment_modality', 'admin_fee_pct', 'reserve_fund_pct',
  'insurance_pct', 'other_costs', 'readjustment_index', 'readjustment_assumptions', 'strategy', 'valid_until', 'simulation_id',
  'has_adhesion', 'adhesion_pct', 'adhesion_months', 'reducer_pct', 'readjustment_rate', 'bid_deduction', 'contemplation_month',
  'embedded_bid_pct', 'quotas', 'quota_split_strategy', 'quota_values', 'quota_split_notes',
];
/** Lê a divisão das cotas: "250000; 250000" ou [250000, 250000] → [250000, 250000]. */
function parseQuotaValues(v) {
  if (v == null || v === '') return null;
  const list = Array.isArray(v) ? v : String(v).split(/[;\n]+/);
  const nums = list.map((x) => (typeof x === 'number' ? x : toNumber(String(x).trim()))).filter((x) => x != null);
  if (nums.some((x) => !(x > 0))) throw badRequest('Os valores das cotas devem ser maiores que zero.');
  return nums.length ? nums : null;
}
const FREE_FIELDS = ['link_url', 'notes', 'description'];
const FINAL = ['aprovada', 'recusada', 'expirada', 'substituida'];
const ACTIVE = ['rascunho', 'apresentada', 'em_analise'];

/* ------------------------- Régua de follow-up (Dia 0 a Dia 14) ------------------------- */

// Horários no fuso de Brasília (UTC−3, sem horário de verão)
const SP_OFFSET = 3 * 3600000;
const toSp = (iso) => new Date(new Date(iso).getTime() - SP_OFFSET);
const fromSp = (d) => new Date(d.getTime() + SP_OFFSET).toISOString();
const weekend = (d) => [0, 6].includes(d.getUTCDay());
/** Data do passo: N dias corridos depois do envio, às hh:mm de Brasília; sábado e domingo passam para segunda. */
function spCalDate(base, days, hh, mm) {
  const d = toSp(base);
  d.setUTCDate(d.getUTCDate() + days);
  while (weekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(hh, mm, 0, 0);
  return fromSp(d);
}
/** Coluna da régua atual para um passo (os da régua antiga D1, D3 e D10 entram na coluna mais próxima). */
const stepCol = (step) => PROPOSAL_CADENCE_LEGACY[step] || step;

/**
 * Cria as tarefas da régua a partir do envio: Dia 0 no próprio dia (17h30; enviada depois das 16h ou no fim de semana,
 * no próximo dia útil às 10h) e depois Dia 2, 5, 7 e 14 às 10h (dias corridos; fim de semana passa para segunda).
 * O Dia 14 encerra o ciclo da proposta (prioridade alta).
 */
function startCadence(db, user, p, sentAt) {
  const local = toSp(sentAt);
  const opp = db.prepare('SELECT owner_id FROM opportunities WHERE id = ?').get(p.opportunity_id);
  const now = nowIso();
  for (const c of PROPOSAL_CADENCE) {
    let due;
    if (c.days === 0) due = !weekend(local) && local.getUTCHours() < 16 ? spCalDate(sentAt, 0, 17, 30) : spCalDate(sentAt, weekend(local) ? 0 : 1, 10, 0);
    else due = spCalDate(sentAt, c.days, 10, 0);
    db.prepare(`INSERT INTO tasks (contact_id, opportunity_id, type, title, notes, due_at, assigned_to, priority, proposal_id, cadence_step, created_by, created_at, updated_at)
      VALUES (?, ?, 'follow_up_proposta', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(p.contact_id, p.opportunity_id, `${c.title} (${p.code})`, c.script, due, p.owner_id ?? opp?.owner_id ?? user.id, c.step === PROPOSAL_CADENCE[PROPOSAL_CADENCE.length - 1].step ? 'alta' : 'normal', p.id, c.step, user.id, now, now);
  }
  const first = db.prepare("SELECT title, due_at FROM tasks WHERE proposal_id = ? AND status = 'pendente' ORDER BY due_at LIMIT 1").get(p.id);
  if (first) db.prepare('UPDATE opportunities SET next_action = ?, next_action_at = ? WHERE id = ?').run(first.title, first.due_at, p.opportunity_id);
}

function stopCadence(db, proposalId, reason) {
  const now = nowIso();
  db.prepare("UPDATE tasks SET status = 'cancelada', notes = COALESCE(notes, '') || ?, updated_at = ? WHERE proposal_id = ? AND status = 'pendente' AND cadence_step IS NOT NULL").run(`\n[Esteira encerrada: ${reason}]`, now, proposalId);
}

/* ------------------------- Probabilidade de fechamento ------------------------- */

/**
 * Pontuação de 5 a 95 com base em sinais usados em vendas consultivas: temperatura do lead, R1 realizada, decisor
 * definido, parcela dentro da capacidade, resposta do cliente, follow-ups em dia, pré-venda iniciada e tempo sem decisão.
 */
function proposalScore(db, p) {
  if (p.status === 'aprovada') return { score: 100, level: 'fechada', factors: [['Proposta aceita', 0]] };
  if (['recusada', 'expirada', 'substituida'].includes(p.status)) return { score: 0, level: 'encerrada', factors: [] };
  const c = db.prepare('SELECT temperature FROM contacts WHERE id = ?').get(p.contact_id) || {};
  const o = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(p.opportunity_id) || {};
  const f = [];
  let s = 25;
  if (c.temperature === 'quente') f.push(['Lead quente', 20]);
  else if (c.temperature === 'morno') f.push(['Lead morno', 10]);
  else if (c.temperature === 'frio') f.push(['Lead frio', -5]);
  const r1 = db.prepare("SELECT 1 FROM tasks WHERE contact_id = ? AND type = 'reuniao' AND status = 'concluida' AND outcome = 'realizada' LIMIT 1").get(p.contact_id) ||
    db.prepare("SELECT 1 FROM activities WHERE contact_id = ? AND type = 'reuniao_realizada' LIMIT 1").get(p.contact_id);
  f.push(r1 ? ['R1 realizada', 15] : ['Sem R1 registrada', -10]);
  if (o.decision_maker) f.push(['Decisor identificado', 5]);
  if (p.initial_installment && o.installment_max) f.push(p.initial_installment <= o.installment_max ? ['Parcela dentro da capacidade', 15] : ['Parcela acima da capacidade', -15]);
  if (p.last_response) {
    const opt = db.prepare("SELECT label, flags FROM options WHERE list = 'resposta_proposta' AND value = ?").get(p.last_response);
    const pts = JSON.parse(opt?.flags || '{}').score || 0;
    f.push([`Resposta do cliente: ${opt?.label || p.last_response}`, pts]);
  }
  const overdue = db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE proposal_id = ? AND status = 'pendente' AND due_at < ?").get(p.id, nowIso()).n;
  const done = db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE proposal_id = ? AND status = 'concluida'").get(p.id).n;
  if (overdue) f.push([`${overdue} follow-up(s) atrasado(s)`, -10]);
  else if (done) f.push(['Follow-ups em dia', 5]);
  const ps = db.prepare("SELECT status FROM pre_sales WHERE opportunity_id = ? AND status <> 'cancelada' ORDER BY id DESC LIMIT 1").get(p.opportunity_id);
  if (ps) f.push(['Pré-venda iniciada', 15]);
  const sent = p.presented_at ? Math.floor((Date.now() - Date.parse(p.presented_at)) / 86400000) : null;
  if (sent != null && sent > 10) f.push([`${sent} dias sem decisão`, -20]);
  else if (sent != null && sent > 5) f.push([`${sent} dias sem decisão`, -10]);
  if (p.status === 'rascunho') f.push(['Ainda não enviada ao cliente', -10]);
  s += f.reduce((t, [, v]) => t + v, 0);
  s = Math.max(5, Math.min(95, s));
  return { score: s, level: s >= 70 ? 'alta' : s >= 40 ? 'media' : 'baixa', factors: f };
}

const PROPOSAL_AREAS = ['consorcio', 'planejamento', 'seguros', 'investimentos'];
function normalize(db, data, contactId) {
  const o = {};
  for (const f of ['other_costs', 'readjustment_assumptions', 'notes', 'description']) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (data.area !== undefined) {
    if (!PROPOSAL_AREAS.includes(data.area)) throw badRequest('Área da proposta inválida.');
    o.area = data.area;
  }
  // Consórcio: cota nova (simulador/plano) ou carta contemplada (crédito, entrada/ágio e parcelas restantes)
  if (data.consortium_kind !== undefined) {
    o.consortium_kind = clean(data.consortium_kind) || null;
    if (o.consortium_kind && !['nova', 'contemplada'].includes(o.consortium_kind)) throw badRequest('Tipo de consórcio: cota nova ou carta contemplada.');
  }
  if (data.entry_value !== undefined) {
    o.entry_value = toNumber(data.entry_value);
    if (o.entry_value != null && o.entry_value < 0) throw badRequest('Valores não podem ser negativos.');
  }
  if (data.remaining_installments !== undefined) {
    const n = toNumber(data.remaining_installments);
    if (n != null && (!Number.isInteger(n) || n <= 0)) throw badRequest('Parcelas restantes: número inteiro maior que zero.');
    o.remaining_installments = n;
  }
  for (const f of ['credit_value', 'initial_installment']) {
    if (data[f] !== undefined) {
      o[f] = toNumber(data[f]);
      if (o[f] != null && o[f] < 0) throw badRequest('Valores não podem ser negativos.');
    }
  }
  for (const f of ['quota_split_notes']) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (data.has_adhesion !== undefined) o.has_adhesion = data.has_adhesion === true || data.has_adhesion === 'sim' || data.has_adhesion === 1 || data.has_adhesion === '1' ? 1 : data.has_adhesion === '' || data.has_adhesion == null ? null : 0;
  for (const f of ['adhesion_months', 'contemplation_month', 'quotas']) {
    if (data[f] !== undefined) {
      const n = toNumber(data[f]);
      if (n != null && (!Number.isInteger(n) || n <= 0)) throw badRequest(f === 'quotas' ? 'Quantidade de cotas inválida.' : f === 'adhesion_months' ? 'Informe em quantas vezes a adesão é diluída (número inteiro).' : 'Mês de contemplação projetado inválido.');
      o[f] = n;
    }
  }
  if (data.bid_deduction !== undefined) {
    o.bid_deduction = clean(data.bid_deduction);
    if (o.bid_deduction && !['parcela', 'prazo'].includes(o.bid_deduction)) throw badRequest('Abatimento do lance: parcela ou prazo.');
  }
  if (data.quota_split_strategy !== undefined) {
    o.quota_split_strategy = clean(data.quota_split_strategy);
    assertOption(db, 'divisao_cotas', o.quota_split_strategy, 'divisão das cotas');
  }
  if (data.quota_values !== undefined) {
    const list = parseQuotaValues(data.quota_values);
    o.quota_values = list ? JSON.stringify(list) : null;
    if (list && (o.quotas == null || data.quotas === '' || data.quotas === undefined)) o.quotas = list.length;
  }
  if (o.has_adhesion === 0) {
    o.adhesion_pct = null;
    o.adhesion_months = null;
  }
  for (const f of ['admin_fee_pct', 'reserve_fund_pct', 'insurance_pct', 'adhesion_pct', 'reducer_pct', 'readjustment_rate', 'embedded_bid_pct']) {
    if (data[f] !== undefined && !(f.startsWith('adhesion') && o.has_adhesion === 0)) {
      o[f] = toNumber(data[f]);
      if (o[f] != null && (o[f] < 0 || o[f] > 100)) throw badRequest('Percentuais devem estar entre 0 e 100.');
    }
  }
  if (data.term_months !== undefined) {
    const n = toNumber(data.term_months);
    if (n != null && (!Number.isInteger(n) || n <= 0)) throw badRequest('Prazo deve ser um número inteiro de meses.');
    o.term_months = n;
  }
  if (data.payment_modality !== undefined) {
    o.payment_modality = clean(data.payment_modality);
    assertOption(db, 'modalidade_pagamento', o.payment_modality, 'modalidade de pagamento');
    // Integral zera o redutor; "Redutor 50%/25%" (ou outro % cadastrado na lista) preenche o % quando não vier informado
    const modPct = o.payment_modality ? require('./catalog').modalityPct(db.prepare("SELECT value, label, flags FROM options WHERE list = 'modalidade_pagamento' AND value = ?").get(o.payment_modality)) : null;
    if (modPct === 0) o.reducer_pct = null;
    else if (modPct != null && (data.reducer_pct === undefined || data.reducer_pct === '' || data.reducer_pct === null)) o.reducer_pct = modPct;
  }
  if (data.strategy !== undefined) {
    o.strategy = clean(data.strategy);
    assertOption(db, 'estrategia', o.strategy, 'estratégia');
  }
  if (data.readjustment_index !== undefined) {
    o.readjustment_index = clean(data.readjustment_index);
    assertOption(db, 'indice_reajuste', o.readjustment_index, 'índice de reajuste');
  }
  if (data.valid_until !== undefined) o.valid_until = toDateOnly(data.valid_until);
  // Administradora e plano: só os cadastrados e ativos no CRM (guia Planos), ou "Outros" com condições livres
  if (data.administrator_id !== undefined) {
    o.administrator_id = data.administrator_id ? Number(data.administrator_id) : null;
    if (o.administrator_id && !db.prepare('SELECT 1 FROM administrators WHERE id = ? AND active = 1').get(o.administrator_id)) throw badRequest('Administradora inválida ou inativa.');
  }
  const other = data.plan_other === true || data.plan_other === 'true' || data.plan_other === 1 || data.plan_other === '1' || data.product_id === 'outros';
  if (other) {
    o.plan_other = 1;
    o.product_id = null;
    if (data.administrator_id !== undefined && !o.administrator_id) throw badRequest('No plano "Outros", informe a administradora.');
  } else if (data.product_id !== undefined) {
    o.product_id = data.product_id ? Number(data.product_id) : null;
    o.plan_other = 0;
    const plan = o.product_id && db.prepare('SELECT * FROM products WHERE id = ?').get(o.product_id);
    if (o.product_id && !plan) throw badRequest('Plano inválido.');
    if (plan) {
      if (!plan.active && !data.keep_inactive_plan) throw badRequest(`O plano ${plan.plan_code || plan.name} está inativo. Escolha um plano ativo ou "Outros".`);
      // Tipo de pessoa do plano (PF, PJ ou ambas) precisa bater com o cadastro do cliente
      if (plan.person_type === 'PF' || plan.person_type === 'PJ') {
        const kind = contactId ? db.prepare('SELECT kind FROM contacts WHERE id = ?').get(contactId)?.kind : null;
        if (kind && kind !== plan.person_type) throw badRequest(`O plano ${plan.plan_code || plan.name} é só para ${plan.person_type === 'PF' ? 'pessoa física' : 'pessoa jurídica'}. Escolha outro plano ou "Outros".`);
      }
      if (o.administrator_id && plan.administrator_id && o.administrator_id !== plan.administrator_id) throw badRequest('O plano escolhido não é desta administradora.');
      if (plan.administrator_id) o.administrator_id = plan.administrator_id;
      if (!o.category && plan.category) o.category = plan.category;
      // Condições do plano cadastrado valem para a proposta (nada fora do escopo do plano)
      for (const f of ['admin_fee_pct', 'reserve_fund_pct']) if (plan[f] != null) o[f] = plan[f];
      if (plan.readjustment_index && db.prepare("SELECT 1 FROM options WHERE list = 'indice_reajuste' AND value = ?").get(plan.readjustment_index)) {
        o.readjustment_index = plan.readjustment_index;
        if (plan.readjustment_rate != null && (o.readjustment_rate == null || plan.readjustment_index === 'pre_fixado')) o.readjustment_rate = plan.readjustment_rate;
      }
      const credit = o.credit_value !== undefined ? o.credit_value : toNumber(data.credit_value);
      const err = require('./catalog').creditError(plan, credit);
      if (err) throw badRequest(err);
    }
  }
  if (data.category !== undefined && data.category !== '') {
    o.category = clean(data.category);
    assertOption(db, 'categoria_credito', o.category, 'categoria');
  }
  if (data.link_url !== undefined) {
    o.link_url = clean(data.link_url);
    if (o.link_url) {
      try {
        const u = new URL(o.link_url);
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
      } catch {
        throw badRequest('Link da proposta inválido.');
      }
    }
  }
  if (data.simulation_id !== undefined) {
    o.simulation_id = data.simulation_id ? Number(data.simulation_id) : null;
    if (o.simulation_id && !db.prepare('SELECT 1 FROM simulations WHERE id = ? AND contact_id = ?').get(o.simulation_id, contactId)) {
      throw badRequest('Simulação não pertence a este lead.');
    }
  }
  return o;
}

/** A soma das cotas precisa bater com o crédito da proposta (tolerância de R$ 1). */
function checkQuotaSplit(m) {
  if (!m.quota_values) return;
  const list = JSON.parse(m.quota_values);
  if (m.quotas != null && m.quotas !== list.length) throw badRequest(`A quantidade de cotas (${m.quotas}) não bate com os valores informados (${list.length}).`);
  const sum = list.reduce((t, v) => t + v, 0);
  if (m.credit_value != null && Math.abs(sum - m.credit_value) > 1) {
    throw badRequest(`A soma das cotas (R$ ${sum.toLocaleString('pt-BR')}) é diferente do crédito da proposta (R$ ${Number(m.credit_value).toLocaleString('pt-BR')}).`);
  }
}

/** Condições do plano cadastrado entram na proposta quando o especialista não informou outro valor. */
function planDefaults(db, o) {
  const plan = o.product_id ? db.prepare('SELECT * FROM products WHERE id = ?').get(o.product_id) : null;
  if (!plan) return;
  const pairs = [['admin_fee_pct', 'admin_fee_pct'], ['reserve_fund_pct', 'reserve_fund_pct'], ['insurance_pct', 'insurance_pct'], ['readjustment_index', 'readjustment_index'], ['term_months', 'term_months']];
  for (const [pf, plf] of pairs) if (o[pf] == null && plan[plf] != null) o[pf] = plan[plf];
  if (o.has_adhesion == null) {
    o.has_adhesion = plan.adhesion ? 1 : 0;
    if (plan.adhesion) {
      if (o.adhesion_pct == null) o.adhesion_pct = plan.adhesion_pct ?? null;
      if (o.adhesion_months == null) o.adhesion_months = plan.adhesion_months ?? null;
    }
  }
  if (o.embedded_bid_pct == null && plan.embedded_bid) o.embedded_bid_pct = plan.embedded_bid_pct ?? null;
}

function insertProposal(db, user, row) {
  const now = nowIso();
  const full = { status: 'rascunho', version: 1, ...row, code: row.code || nextCode(db, 'proposal', 'PR'), owner_id: row.owner_id ?? user.id, created_by: user.id, created_at: now, updated_at: now };
  if (full.status === 'apresentada') full.presented_at = now;
  const cols = Object.keys(full);
  const r = db.prepare(`INSERT INTO proposals (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c] ?? null));
  return { id: Number(r.lastInsertRowid), code: full.code, version: full.version };
}

function createProposal(db, user, data) {
  const opp = loadOpp(db, user, data.opportunity_id, { write: true });
  const o = normalize(db, data, opp.contact_id);
  if (o.simulation_id) {
    // Pré-preenche com a simulação escolhida, sem sobrescrever o que foi informado
    const s = db.prepare('SELECT * FROM simulations WHERE id = ?').get(o.simulation_id);
    for (const [pf, sf] of [['credit_value', 'credit_value'], ['term_months', 'term_months'], ['initial_installment', 'installment'], ['payment_modality', 'payment_modality'], ['strategy', 'strategy']]) {
      if (o[pf] == null && s[sf] != null) o[pf] = s[sf];
    }
  }
  // Seguros, planejamento e investimentos: proposta registrada com descrição e valor (sem plano de consórcio)
  const isConsorcio = (o.area || 'consorcio') === 'consorcio';
  const contemplada = isConsorcio && o.consortium_kind === 'contemplada';
  if (!isConsorcio && !o.description) throw badRequest('Descreva a proposta (produto, seguradora/instituição e condições).');
  if (contemplada && !(o.credit_value > 0)) throw badRequest('Informe o crédito da carta contemplada.');
  if (isConsorcio && !contemplada && o.product_id == null && opp.product_id) o.product_id = opp.product_id;
  if (isConsorcio && !contemplada) planDefaults(db, o);
  if (o.quotas == null && opp.quotas) o.quotas = opp.quotas;
  checkQuotaSplit(o);
  const status = data.status && ['rascunho', 'apresentada', 'em_analise'].includes(data.status) ? data.status : 'rascunho';
  return tx(db, () => {
    const res = insertProposal(db, user, { ...o, category: o.category ?? opp.credit_category ?? null, contact_id: opp.contact_id, opportunity_id: opp.id, status, owner_id: opp.owner_id });
    if (status === 'apresentada') startCadence(db, user, { id: res.id, code: res.code, contact_id: opp.contact_id, opportunity_id: opp.id, owner_id: opp.owner_id }, nowIso());
    insertActivity(db, { contact_id: opp.contact_id, opportunity_id: opp.id, type: 'proposta', notes: `Proposta ${res.code} (v1) criada — ${PROPOSAL_STATUS[status]}.`, user_id: user.id, ref_type: 'proposal', ref_id: res.id });
    audit(db, user, 'proposal', res.id, 'criada', { code: res.code, status }, opp.contact_id);
    // R2 já realizada: a proposta gerada leva o negócio para Negociação
    const k = db.prepare('SELECT s.key FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.id = ? AND o.status = \'aberta\'').get(opp.id)?.key;
    if (k === 'r2') res.moved = require('./opportunities').advanceTo(db, user, opp.id, 'negociacao', ['r2'], `Proposta ${res.code} gerada`) || false;
    return res;
  });
}

function loadProposal(db, user, id, write) {
  const p = db.prepare('SELECT * FROM proposals WHERE id = ?').get(Number(id));
  if (!p) throw notFound('Proposta não encontrada.');
  loadContact(db, user, p.contact_id, { write });
  return p;
}

function updateProposal(db, user, id, data) {
  const p = loadProposal(db, user, id, true);
  const o = normalize(db, data, p.contact_id);
  const commercialChanged = COMMERCIAL_FIELDS.filter((f) => o[f] !== undefined && String(o[f] ?? '') !== String(p[f] ?? ''));
  if (commercialChanged.length && p.status !== 'rascunho') {
    throw badRequest('Propostas já apresentadas não podem ter condições alteradas. Crie uma nova versão.');
  }
  // A observação pode ser completada em qualquer status (registro do especialista); o resto fica travado nas encerradas
  if (FINAL.includes(p.status) && Object.keys(o).some((k) => k !== 'notes')) throw badRequest('Propostas encerradas não podem ser alteradas.');
  checkQuotaSplit({ ...p, ...o });
  const changes = diff(p, o, [...COMMERCIAL_FIELDS, ...FREE_FIELDS]);
  if (!Object.keys(changes).length) return;
  const keys = Object.keys(o);
  tx(db, () => {
    db.prepare(`UPDATE proposals SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k]), nowIso(), p.id);
    audit(db, user, 'proposal', p.id, 'alterada', changes, p.contact_id);
  });
}

function changeStatus(db, user, id, data) {
  const p = loadProposal(db, user, id, true);
  const status = data.status;
  if (!PROPOSAL_STATUS[status]) throw badRequest('Status inválido.');
  if (status === p.status) return;
  if (FINAL.includes(p.status)) throw badRequest(`A proposta está "${PROPOSAL_STATUS[p.status]}" e não pode mudar de status. Crie uma nova versão se necessário.`);
  if (status === 'substituida') throw badRequest('O status "substituída" é definido automaticamente ao criar uma nova versão.');
  const now = nowIso();
  const extra = {};
  if (status === 'aprovada') {
    extra.accepted_channel = clean(data.accepted_channel);
    if (!extra.accepted_channel) throw badRequest('Informe por qual canal o cliente aceitou a proposta.');
    assertOption(db, 'canal_aceite', extra.accepted_channel, 'canal do aceite');
    // Data do aceite no horário de Brasília (a meia-noite UTC ainda é o dia anterior no Brasil)
    extra.accepted_at = toDateOnly(data.accepted_at) || new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
    extra.accepted_by = user.id;
  }
  if (status === 'recusada') {
    extra.refusal_reason = clean(data.refusal_reason);
    if (!extra.refusal_reason) throw badRequest('Informe o motivo da recusa.');
    assertOption(db, 'motivo_recusa_proposta', extra.refusal_reason, 'motivo da recusa');
    extra.refusal_notes = clean(data.refusal_notes) ?? null;
    extra.refused_at = now;
    if (data.retake_at) {
      extra.retake_at = toDateOnly(data.retake_at);
      if (!extra.retake_at || extra.retake_at <= now.slice(0, 10)) throw badRequest('A data para retomar o contato deve ser futura.');
    }
  }
  tx(db, () => {
    db.prepare('UPDATE proposals SET status = ?, presented_at = CASE WHEN ? = \'apresentada\' AND presented_at IS NULL THEN ? ELSE presented_at END, updated_at = ? WHERE id = ?').run(status, status, now, now, p.id);
    const ek = Object.keys(extra);
    if (ek.length) db.prepare(`UPDATE proposals SET ${ek.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...ek.map((k) => extra[k]), p.id);
    if (status === 'aprovada') {
      // Aceite: abre a pré-venda (na primeira venda do cliente, gera o link de cadastro para adesão)
      require('./sales').openPreSale(db, user, { proposal_id: p.id });
    }
    if (status === 'apresentada' && !p.presented_at) {
      if (data.sent_channel) db.prepare('UPDATE proposals SET sent_channel = ? WHERE id = ?').run(clean(data.sent_channel), p.id);
      startCadence(db, user, { ...p, status }, now);
    }
    if (FINAL.includes(status)) stopCadence(db, p.id, PROPOSAL_STATUS[status]);
    // Recusa com data de retomada: agenda o novo contato (base para o trabalho de recuperação)
    if (status === 'recusada' && extra.retake_at) {
      db.prepare(`INSERT INTO tasks (contact_id, opportunity_id, type, title, notes, due_at, assigned_to, priority, proposal_id, created_by, created_at, updated_at)
        VALUES (?, ?, 'retorno', ?, ?, ?, ?, 'normal', ?, ?, ?, ?)`)
        .run(p.contact_id, p.opportunity_id, `Retomar proposta recusada ${p.code}`, `Motivo da recusa: ${optionLabel(db, 'motivo_recusa_proposta', extra.refusal_reason)}.${extra.refusal_notes ? ` ${extra.refusal_notes}` : ''} Verifique se o momento mudou e apresente uma nova condição.`,
          `${extra.retake_at}T13:00:00.000Z`, p.owner_id ?? user.id, p.id, user.id, now, now);
    }
    insertActivity(db, {
      contact_id: p.contact_id,
      opportunity_id: p.opportunity_id,
      type: 'proposta',
      notes: `Proposta ${p.code} (v${p.version}): ${PROPOSAL_STATUS[p.status]} → ${PROPOSAL_STATUS[status]}${extra.accepted_channel ? `. Aceite via ${optionLabel(db, 'canal_aceite', extra.accepted_channel)}; próxima etapa: ficha de pré-venda` : ''}${extra.refusal_reason ? `. Motivo: ${optionLabel(db, 'motivo_recusa_proposta', extra.refusal_reason)}` : ''}${clean(data.notes) ? `. ${clean(data.notes)}` : ''}`,
      user_id: user.id,
      ref_type: 'proposal',
      ref_id: p.id,
    });
    audit(db, user, 'proposal', p.id, 'status_alterado', { status: [p.status, status] }, p.contact_id);
  });
}

/** Condições da proposta no formato do link do simulador (nova versão abre já preenchida). */
function simulatorPrefill(db, p) {
  const adm = p.administrator_id ? db.prepare('SELECT name FROM administrators WHERE id = ?').get(p.administrator_id)?.name : null;
  return {
    plano: p.product_id || (p.plan_other ? 'outros' : null), adm, categoria: p.category, credito: p.credit_value, prazo: p.term_months,
    taxa_adm: p.admin_fee_pct, fundo_reserva: p.reserve_fund_pct, seguro_pct: p.insurance_pct, mes_contemplacao: p.contemplation_month,
    adesao_pct: p.has_adhesion ? p.adhesion_pct : null, adesao_meses: p.has_adhesion ? p.adhesion_months : null,
    modalidade: p.payment_modality === 'parcela_integral' ? 'integral' : null, redutor_pct: p.reducer_pct, versao: p.version,
  };
}

function newVersion(db, user, id, data) {
  const p = loadProposal(db, user, id, true);
  if (p.status === 'substituida') throw badRequest('Esta versão já foi substituída. Use a versão mais recente.');
  const child = db.prepare('SELECT code FROM proposals WHERE previous_id = ?').get(p.id);
  if (child) throw badRequest(`Já existe uma versão mais recente (${child.code}).`);
  const o = normalize(db, data || {}, p.contact_id);
  const base = {};
  for (const f of [...COMMERCIAL_FIELDS, 'link_url', 'category', 'administrator_id', 'plan_other', 'area', 'description']) base[f] = p[f];
  // A nova versão continua sendo a mesma proposta: mesmo código com o número da versão (PR-000011-v2)
  const root = String(p.code).replace(/-v\d+$/, '');
  return tx(db, () => {
    const res = insertProposal(db, user, {
      ...base,
      ...o,
      contact_id: p.contact_id,
      opportunity_id: p.opportunity_id,
      version: p.version + 1,
      previous_id: p.id,
      status: 'rascunho',
      owner_id: p.owner_id,
      code: `${root}-v${p.version + 1}`,
    });
    if (!FINAL.includes(p.status)) {
      db.prepare("UPDATE proposals SET status = 'substituida', updated_at = ? WHERE id = ?").run(nowIso(), p.id);
      stopCadence(db, p.id, `substituída pela ${res.code}`);
    }
    insertActivity(db, {
      contact_id: p.contact_id,
      opportunity_id: p.opportunity_id,
      type: 'proposta',
      notes: `Nova versão da proposta: ${res.code} (v${p.version + 1}) substitui ${p.code} (v${p.version}).`,
      user_id: user.id,
      ref_type: 'proposal',
      ref_id: res.id,
    });
    audit(db, user, 'proposal', res.id, 'nova_versao', { anterior: p.code }, p.contact_id);
    audit(db, user, 'proposal', p.id, 'substituida', { nova: res.code }, p.contact_id);
    // Link do simulador da nova versão: abre com as condições da anterior e o botão "Atualizar proposta"
    if (data?.open_simulator !== false) {
      try {
        const token = randomToken(32);
        db.prepare('UPDATE proposals SET simulator_token_hash = ?, simulator_token_expires_at = ? WHERE id = ?').run(sha256(token), new Date(Date.now() + 72 * 3600000).toISOString(), res.id);
        const row = db.prepare('SELECT * FROM proposals WHERE id = ?').get(res.id);
        const link = require('./record').proposalSimulatorLink(db, user, p.contact_id, { opportunity_id: p.opportunity_id, proposal_code: res.code, crm_token: token, prefill: { ...simulatorPrefill(db, row), acao: 'atualizar' } });
        res.url = link.url;
      } catch (e) {
        res.url_error = e.message;
      }
    }
    return res;
  });
}

function expireSweep(db) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = db.prepare("SELECT * FROM proposals WHERE status IN ('rascunho','apresentada','em_analise') AND valid_until IS NOT NULL AND valid_until < ?").all(today);
  for (const p of rows) {
    tx(db, () => {
      db.prepare("UPDATE proposals SET status = 'expirada', updated_at = ? WHERE id = ?").run(nowIso(), p.id);
      stopCadence(db, p.id, 'proposta expirada');
      insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes: `Proposta ${p.code} expirou (validade ${p.valid_until}).`, ref_type: 'proposal', ref_id: p.id });
      audit(db, null, 'proposal', p.id, 'expirada', { validade: p.valid_until }, p.contact_id);
    });
  }
  return rows.length;
}

function getProposal(db, user, id) {
  const p = loadProposal(db, user, id, false);
  const row = db
    .prepare(`SELECT pr.*, c.name AS contact_name, c.code AS contact_code, o.code AS opportunity_code, pd.name AS product_name, s.code AS simulation_code, u.name AS owner_name,
      COALESCE(ad.name, pd.administrator) AS administrator_name, pd.plan_code
      FROM proposals pr JOIN contacts c ON c.id = pr.contact_id JOIN opportunities o ON o.id = pr.opportunity_id LEFT JOIN products pd ON pd.id = pr.product_id
      LEFT JOIN administrators ad ON ad.id = COALESCE(pr.administrator_id, pd.administrator_id)
      LEFT JOIN simulations s ON s.id = pr.simulation_id LEFT JOIN users u ON u.id = pr.owner_id WHERE pr.id = ?`)
    .get(p.id);
  // Cadeia de versões (anteriores e posteriores)
  const chain = [];
  let prevId = p.previous_id;
  while (prevId) {
    const r = db.prepare('SELECT id, code, version, status, created_at, previous_id FROM proposals WHERE id = ?').get(prevId);
    if (!r) break;
    chain.unshift(r);
    prevId = r.previous_id;
  }
  chain.push({ id: p.id, code: p.code, version: p.version, status: p.status, created_at: p.created_at, current: true });
  let next = db.prepare('SELECT id, code, version, status, created_at FROM proposals WHERE previous_id = ?').get(p.id);
  while (next) {
    chain.push(next);
    next = db.prepare('SELECT id, code, version, status, created_at FROM proposals WHERE previous_id = ?').get(next.id);
  }
  row.versions = chain;
  row.history = db.prepare('SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity = \'proposal\' AND a.entity_id = ? ORDER BY a.id DESC').all(p.id)
    .map((r) => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null }));
  return row;
}

function listProposals(db, user, q) {
  const sc = childScope(db, user, 'pr');
  const where = [sc.sql];
  const params = [...sc.params];
  for (const [k, col] of [['status', 'pr.status'], ['opportunity_id', 'pr.opportunity_id'], ['contact_id', 'pr.contact_id'], ['owner_id', 'pr.owner_id'], ['product_id', 'pr.product_id']]) {
    if (q[k]) {
      where.push(`${col} = ?`);
      params.push(['status'].includes(k) ? q[k] : Number(q[k]));
    }
  }
  if (q.area) {
    where.push('pr.area = ?');
    params.push(String(q.area));
  }
  if (q.current === '1') where.push("pr.status <> 'substituida'");
  if (q.from) {
    where.push('pr.created_at >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('pr.created_at <= ?');
    params.push(q.to);
  }
  const { limit, offset, page } = q.all ? { limit: 100000, offset: 0, page: 1 } : paging(q);
  const base = `FROM proposals pr JOIN contacts c ON c.id = pr.contact_id JOIN opportunities o ON o.id = pr.opportunity_id
    LEFT JOIN products pd ON pd.id = pr.product_id LEFT JOIN users u ON u.id = pr.owner_id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params).n;
  const rows = db
    .prepare(`SELECT pr.*, c.name AS contact_name, c.code AS contact_code, o.code AS opportunity_code, pd.name AS product_name, u.name AS owner_name
      ${base} ORDER BY pr.created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  return { total, page, limit, rows };
}

/** Resposta do cliente à proposta (alimenta a probabilidade e a esteira). */
function registerResponse(db, user, id, data) {
  const p = loadProposal(db, user, id, true);
  if (!ACTIVE.includes(p.status)) throw badRequest('A proposta já está encerrada.');
  const resp = clean(data.response);
  assertOption(db, 'resposta_proposta', resp, 'resposta do cliente');
  if (!resp) throw badRequest('Informe a resposta do cliente.');
  const now = nowIso();
  tx(db, () => {
    db.prepare('UPDATE proposals SET last_response = ?, last_response_at = ?, updated_at = ? WHERE id = ?').run(resp, now, now, p.id);
    insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes: `Retorno do cliente sobre a proposta ${p.code}: ${optionLabel(db, 'resposta_proposta', resp)}.${clean(data.notes) ? ` ${clean(data.notes)}` : ''}`, user_id: user.id, source: 'manual', ref_type: 'proposal', ref_id: p.id });
    if (resp === 'negativa') {
      db.prepare("INSERT INTO tasks (contact_id, opportunity_id, type, title, notes, due_at, assigned_to, priority, proposal_id, created_by, created_at, updated_at) VALUES (?, ?, 'revisar_proposta', ?, ?, ?, ?, 'alta', ?, ?, ?, ?)")
        .run(p.contact_id, p.opportunity_id, `Revisar a proposta ${p.code}: nova versão, nutrição ou perdido`, 'O cliente respondeu que não vai seguir agora. Entenda a objeção e decida o próximo passo.', new Date(Date.now() + 3600000).toISOString(), p.owner_id ?? user.id, p.id, user.id, now, now);
    }
    audit(db, user, 'proposal', p.id, 'resposta_cliente', { resposta: resp }, p.contact_id);
  });
}

/**
 * Nova proposta: exige o cadastro do cliente (ID) com nome e contato e um negócio aberto.
 * Cria o registro (rascunho) e devolve o link do simulador com o nome e o contato preenchidos.
 */
function startProposal(db, user, data) {
  const c = loadContact(db, user, data.contact_id, { write: true });
  if (!c.name || !(c.whatsapp || c.phone1 || c.phone2)) throw badRequest('Para gerar a proposta, o cadastro precisa ter nome completo e telefone/WhatsApp.');
  let opp = data.opportunity_id ? db.prepare("SELECT * FROM opportunities WHERE id = ? AND contact_id = ?").get(Number(data.opportunity_id), c.id) : null;
  if (!opp) opp = db.prepare("SELECT * FROM opportunities WHERE contact_id = ? AND status = 'aberta' ORDER BY updated_at DESC LIMIT 1").get(c.id);
  if (!opp || opp.status !== 'aberta') throw badRequest('Abra um negócio para este cliente antes de gerar a proposta.');
  const res = tx(db, () => {
    const r = insertProposal(db, user, { contact_id: c.id, opportunity_id: opp.id, status: 'rascunho', owner_id: opp.owner_id, product_id: opp.product_id, credit_value: opp.credit_value, term_months: opp.term_months, category: opp.credit_category });
    insertActivity(db, { contact_id: c.id, opportunity_id: opp.id, type: 'proposta', notes: `Proposta ${r.code} iniciada no simulador por ${user.name}.`, user_id: user.id, ref_type: 'proposal', ref_id: r.id });
    audit(db, user, 'proposal', r.id, 'iniciada', { code: r.code }, c.id);
    return r;
  });
  // Token de uso único desta proposta: o simulador devolve os valores e o PDF ao CRM quando a proposta é gerada
  const token = randomToken(32);
  db.prepare('UPDATE proposals SET simulator_token_hash = ?, simulator_token_expires_at = ? WHERE id = ?').run(sha256(token), new Date(Date.now() + 72 * 3600000).toISOString(), res.id);
  const link = require('./record').proposalSimulatorLink(db, user, c.id, { opportunity_id: opp.id, proposal_code: res.code, crm_token: token, prefill: { plano: opp.product_id || null } });
  return { ...res, url: link.url };
}

/**
 * Proposta gerada no simulador (POST /api/publico/simulador/proposta, sem login): o simulador aberto pelo CRM envia
 * os valores do plano e o PDF. A proposta em rascunho recebe as condições, o PDF fica anexado ao cliente e o
 * especialista é avisado. Autenticação: o token de uso único criado em "Gerar proposta" (72 horas).
 */
const SIM_MODALITY_PCT = { integral: 0, r50: 50, r25: 25 };
// Índice do simulador → modelo da lista "Índices de reajuste" (o % vai para readjustment_rate)
const SIM_INDEX = { incc: 'incc', ipca: 'ipca', inpc: 'inpc', pre: 'pre_fixado', pre5: 'pre_fixado', pre6: 'pre_fixado', outro: 'outro' };
const SIM_INDEX_RATE = { pre5: 5, pre6: 6 };
function receiveFromSimulator(db, data) {
  const token = clean(data.token);
  if (!token) throw new HttpError(401, 'Token da proposta ausente.');
  const p = db.prepare('SELECT * FROM proposals WHERE simulator_token_hash = ?').get(sha256(token));
  if (!p) throw new HttpError(401, 'Token da proposta inválido.');
  if (!p.simulator_token_expires_at || p.simulator_token_expires_at < nowIso()) throw new HttpError(401, 'O link desta proposta expirou. Gere a proposta de novo pelo CRM.');
  if (p.status !== 'rascunho') throw new HttpError(409, `A proposta ${p.code} já foi apresentada ao cliente; para mudar as condições, crie uma nova versão no CRM.`);
  const pct = (v) => (v == null || v === '' ? undefined : toNumber(v));
  const fields = {
    credit_value: toNumber(data.credito) ?? undefined,
    term_months: data.prazo != null ? Math.round(toNumber(data.prazo)) : undefined,
    initial_installment: toNumber(data.parcela_inicial) ?? undefined,
    admin_fee_pct: pct(data.taxa_adm_pct),
    reserve_fund_pct: pct(data.fundo_reserva_pct),
    insurance_pct: data.seguro ? pct(data.seguro_pct) : undefined,
    contemplation_month: data.mes_contemplacao != null ? Math.round(toNumber(data.mes_contemplacao)) : undefined,
    has_adhesion: data.adesao === true ? 1 : data.adesao === false ? 0 : undefined,
    adhesion_pct: data.adesao ? pct(data.adesao_pct) : undefined,
    adhesion_months: data.adesao && data.adesao_meses ? Math.round(toNumber(data.adesao_meses)) : undefined,
    payment_modality: data.modalidade ? require('./catalog').modalityFor(db, SIM_MODALITY_PCT[data.modalidade] ?? data.redutor_pct) : undefined,
    reducer_pct: pct(data.redutor_pct),
    bid_deduction: ['parcela', 'prazo'].includes(data.abatimento) ? data.abatimento : undefined,
  };
  for (const k of Object.keys(fields)) if (fields[k] === undefined || Number.isNaN(fields[k])) delete fields[k];
  // Estratégia escolhida no simulador (lista "Estratégias" do CRM) e reajuste usado na simulação
  const strategy = clean(data.estrategia);
  if (strategy && db.prepare("SELECT 1 FROM options WHERE list = 'estrategia' AND value = ?").get(strategy)) fields.strategy = strategy;
  const simIdx = String(data.indice || '').toLowerCase();
  if (SIM_INDEX[simIdx] && db.prepare("SELECT 1 FROM options WHERE list = 'indice_reajuste' AND value = ?").get(SIM_INDEX[simIdx])) {
    fields.readjustment_index = SIM_INDEX[simIdx];
    const rate = SIM_INDEX_RATE[simIdx] ?? pct(data.indice_taxa);
    if (rate != null && !Number.isNaN(rate)) fields.readjustment_rate = rate;
  }
  if (data.categoria && ['imovel', 'veiculo', 'servico'].includes(data.categoria)) fields.category = data.categoria;
  const snap = cleanSnapshot(data.snapshot);
  // Plano escolhido no simulador: o cadastrado no CRM (id) ou "Outros" da administradora
  const admId = data.administradora_id ? Number(data.administradora_id) : data.administradora ? db.prepare('SELECT id FROM administrators WHERE active = 1 AND (name = ? COLLATE NOCASE OR code = ? COLLATE NOCASE)').get(clean(data.administradora), clean(data.administradora))?.id : null;
  if (data.plano_outros) Object.assign(fields, { plan_other: true, administrator_id: admId || null });
  else if (data.plano_id && /^\d+$/.test(String(data.plano_id))) Object.assign(fields, { product_id: Number(data.plano_id) });
  else if (admId) fields.administrator_id = admId;
  if (fields.plan_other && !fields.administrator_id) delete fields.plan_other;
  const o = normalize(db, fields, p.contact_id);
  if (fields.category) o.category = fields.category;
  const now = nowIso();
  return tx(db, () => {
    const keys = Object.keys(o);
    if (keys.length) db.prepare(`UPDATE proposals SET ${keys.map((k) => `${k} = ?`).join(', ')}, generated_at = ?, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k]), now, now, p.id);
    if (snap) db.prepare('UPDATE proposals SET sim_snapshot = ?, generated_at = ? WHERE id = ?').run(JSON.stringify(snap), now, p.id);
    let attachmentId = null;
    if (data.pdf_base64) {
      const r = require('./record').insertAttachment(db, p.contact_id, { filename: clean(data.pdf_nome) || `Proposta_${p.code}.pdf`, content_base64: data.pdf_base64, doc_type: 'proposta', proposal_id: p.id, notes: `PDF gerado no simulador${data.administradora ? ` · ${clean(data.administradora)}` : ''}` }, { userId: p.owner_id, source: 'equipe' });
      attachmentId = r?.id ?? r ?? null;
      if (attachmentId) db.prepare('UPDATE proposals SET pdf_attachment_id = ? WHERE id = ?').run(attachmentId, p.id);
    }
    const money = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', ref_type: 'proposal', ref_id: p.id, source: 'simulador',
      notes: `Proposta ${p.code} gerada no simulador: crédito ${money(o.credit_value ?? p.credit_value)}, prazo ${o.term_months ?? p.term_months ?? '—'} meses, parcela inicial ${money(o.initial_installment ?? p.initial_installment)}${data.administradora ? `, ${clean(data.administradora)}` : ''}.${attachmentId ? ' PDF anexado em Documentos.' : ''} Próximo passo: enviar ao cliente e marcar como apresentada.` });
    audit(db, { id: null, name: 'Simulador' }, 'proposal', p.id, 'gerada_no_simulador', { campos: keys, pdf: !!attachmentId }, p.contact_id);
    if (attachmentId) {
      const owner = p.owner_id ? db.prepare('SELECT id, name FROM users WHERE id = ?').get(p.owner_id) : null;
      recordPdf(db, owner, p, { origin: 'simulador', notes: `PDF da proposta ${p.code} gerado no simulador de propostas${owner ? ` (${owner.name})` : ''}.` });
    }
    if (p.owner_id) require('./notifications').notify(db, p.owner_id, { kind: 'proposta', title: `Proposta ${p.code} gerada no simulador`, body: `Crédito ${money(o.credit_value ?? p.credit_value)} · parcela ${money(o.initial_installment ?? p.initial_installment)}. Envie ao cliente e marque como apresentada.`, link: `#/leads/${p.contact_id}/propostas` });
    return { ok: true, proposta: p.code, campos: keys.length, pdf_anexado: !!attachmentId };
  });
}

/** Panorama: propostas vigentes com etapa da esteira, próximo follow-up, alertas e probabilidade. */
/** Recusas agrupadas por motivo (com marca de "recuperável"): base para o trabalho de recuperação (closer). */
function refusalBreakdown(db, rows) {
  const opts = db.prepare("SELECT value, label, flags FROM options WHERE list = 'motivo_recusa_proposta'").all();
  const map = new Map();
  for (const r of rows) {
    const k = r.refusal_reason || 'sem_motivo';
    const cur = map.get(k) || { reason: k, count: 0, credit: 0 };
    cur.count++;
    cur.credit += r.credit_value || 0;
    map.set(k, cur);
  }
  return [...map.values()]
    .map((x) => {
      const o = opts.find((op) => op.value === x.reason);
      return { ...x, label: o?.label || 'Sem motivo informado', recuperavel: !!JSON.parse(o?.flags || '{}').recuperavel };
    })
    .sort((a, b) => b.count - a.count);
}

function panorama(db, user, q = {}) {
  const sc = childScope(db, user, 'pr');
  const where = [sc.sql, "pr.status <> 'substituida'"];
  const params = [...sc.params];
  if (q.area) {
    where.push("COALESCE(pr.area, 'consorcio') = ?");
    params.push(String(q.area));
  }
  if (q.q) {
    where.push('(c.name LIKE ? OR pr.code LIKE ? OR c.code LIKE ?)');
    const like = `%${String(q.q).trim()}%`;
    params.push(like, like, like);
  }
  if (q.owner_id) {
    where.push('pr.owner_id = ?');
    params.push(Number(q.owner_id));
  }
  if (q.status === 'andamento') where.push("pr.status IN ('rascunho','apresentada','em_analise')");
  else if (q.status) {
    where.push('pr.status = ?');
    params.push(q.status);
  }
  if (q.category) {
    where.push('COALESCE(pr.category, o.credit_category) = ?');
    params.push(q.category);
  }
  if (q.from) {
    where.push('pr.created_at >= ?');
    params.push(q.from);
  }
  const rows = db
    .prepare(`SELECT pr.*, c.name AS contact_name, c.code AS contact_code, c.whatsapp AS contact_whatsapp, c.phone1 AS contact_phone, c.temperature,
      o.code AS opportunity_code, COALESCE(pr.category, o.credit_category) AS category, pd.name AS product_name, u.name AS owner_name
      FROM proposals pr JOIN contacts c ON c.id = pr.contact_id JOIN opportunities o ON o.id = pr.opportunity_id
      LEFT JOIN products pd ON pd.id = pr.product_id LEFT JOIN users u ON u.id = pr.owner_id WHERE ${where.join(' AND ')} ORDER BY pr.created_at DESC LIMIT 1000`)
    .all(...params);
  const now = nowIso();
  const out = rows.map((p) => {
    const sc2 = proposalScore(db, p);
    const tasks = db.prepare('SELECT id, title, due_at, status, cadence_step, completed_at FROM tasks WHERE proposal_id = ? ORDER BY due_at').all(p.id);
    const cad = tasks.filter((t) => t.cadence_step);
    const next = tasks.find((t) => t.status === 'pendente');
    const nextCad = cad.find((t) => t.status === 'pendente');
    const days = p.presented_at ? Math.floor((Date.now() - Date.parse(p.presented_at)) / 86400000) : null;
    const alerts = [];
    if (next && next.due_at < now) alerts.push('Follow-up atrasado');
    if (p.valid_until && ACTIVE.includes(p.status)) {
      const left = Math.floor((Date.parse(`${p.valid_until}T23:59:59Z`) - Date.now()) / 86400000);
      if (left <= 2) alerts.push(left < 0 ? 'Validade vencida' : `Validade vence em ${left} dia(s)`);
    }
    if (p.status === 'rascunho' && Date.now() - Date.parse(p.created_at) > 86400000) alerts.push('Gerada e ainda não enviada');
    if (ACTIVE.includes(p.status) && cad.length && !cad.some((t) => t.status === 'pendente')) alerts.push('Esteira concluída sem decisão: fechar, nutrir ou perder');
    // Coluna da régua: o próximo passo a fazer (régua concluída sem decisão fica no último dia, o Dia 14)
    const stage = !ACTIVE.includes(p.status) ? p.status : p.status === 'rascunho' ? 'gerada' : nextCad ? stepCol(nextCad.cadence_step) : cad.length ? stepCol(cad[cad.length - 1].cadence_step) : 'D0';
    const regua = PROPOSAL_CADENCE.map((c) => {
      const t = [...cad].reverse().find((x) => stepCol(x.cadence_step) === c.step);
      const st = !t ? null : t.status === 'concluida' ? 'feito' : t.status === 'pendente' ? (t.due_at < now ? 'atrasado' : 'pendente') : 'cancelado';
      return { step: c.step, status: st, due_at: t?.due_at || null, done_at: t?.completed_at || null, task_id: t?.id || null };
    });
    return {
      ...p,
      probability: sc2.score,
      level: sc2.level,
      factors: sc2.factors,
      weighted: p.credit_value ? Math.round((p.credit_value * sc2.score) / 100) : 0,
      cadence_stage: stage,
      next_followup: next ? { id: next.id, title: next.title, due_at: next.due_at, overdue: next.due_at < now } : null,
      cadence: cad.map((t) => ({ step: t.cadence_step, status: t.status, due_at: t.due_at })),
      regua,
      next_step: nextCad ? stepCol(nextCad.cadence_step) : null,
      days_since_sent: days,
      link_status: linkStatus(p),
      alerts,
    };
  });
  const active = out.filter((p) => ACTIVE.includes(p.status));
  const month = new Date().toISOString().slice(0, 7);
  // Geradas no mês e taxa de aceite consideram todas as propostas visíveis (independem do filtro de situação)
  const base = db
    .prepare(`SELECT pr.status, pr.created_at, pr.presented_at, pr.refusal_reason, pr.credit_value FROM proposals pr JOIN opportunities o ON o.id = pr.opportunity_id
      WHERE ${sc.sql} AND pr.status <> 'substituida'${q.owner_id ? ' AND pr.owner_id = ?' : ''}`)
    .all(...sc.params, ...(q.owner_id ? [Number(q.owner_id)] : []));
  const monthRows = base.filter((p) => p.created_at.slice(0, 7) === month);
  const decided = base.filter((p) => ['aprovada', 'recusada', 'expirada'].includes(p.status));
  return {
    rows: out,
    cadence: PROPOSAL_CADENCE.map(({ step, title, days }) => ({ step, title, days })),
    summary: {
      geradas_mes: monthRows.length,
      enviadas_mes: monthRows.filter((p) => p.presented_at).length,
      em_andamento: active.length,
      valor_andamento: active.reduce((t, p) => t + (p.credit_value || 0), 0),
      potencial_ponderado: active.reduce((t, p) => t + p.weighted, 0),
      alta: active.filter((p) => p.level === 'alta').length,
      media: active.filter((p) => p.level === 'media').length,
      baixa: active.filter((p) => p.level === 'baixa').length,
      com_alerta: active.filter((p) => p.alerts.length).length,
      recusas_por_motivo: refusalBreakdown(db, base.filter((p) => p.status === 'recusada')),
      taxa_aceite: decided.length ? Math.round((decided.filter((p) => p.status === 'aprovada').length / decided.length) * 1000) / 10 : null,
      links_lidos: active.filter((p) => p.link_first_opened_at).length,
      links_aguardando: active.filter((p) => p.public_token && !p.link_first_opened_at).length,
      querem_avancar: active.filter((p) => p.link_advanced_at).length,
      com_duvida: active.filter((p) => p.link_questions).length,
    },
  };
}


/* ------------------------- Resumo do simulador (a página on-line mostra o mesmo conteúdo do PDF) ------------------------- */

const MAX_SNAPSHOT = 200e3;
const txt = (v, n = 200) => {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, n) : null;
};
const listOf = (a, max) => (Array.isArray(a) ? a.slice(0, max) : []);
const row3 = (r) => (Array.isArray(r) ? [txt(r[0], 120), txt(r[1], 160), txt(r[2], 20)] : null);

/**
 * Resumo da proposta que o simulador envia junto com o PDF (só texto, sem o nome do cliente): data de emissão,
 * indicadores, características do plano, formas de contemplação, alavancagem e aquisição. Tudo é limitado em tamanho
 * e a página on-line mostra como texto (nada é interpretado como HTML).
 */
function cleanSnapshot(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const card = (c) => (c && typeof c === 'object' ? {
    title: txt(c.title, 80), sub: txt(c.sub, 200), icon: txt(c.icon, 20),
    big: c.big && typeof c.big === 'object' && txt(c.big.value, 40) ? { label: txt(c.big.label, 40), value: txt(c.big.value, 40), sub: txt(c.big.sub, 60) } : null,
    rows: listOf(c.rows, 14).map(row3).filter((r) => r && r[0]),
  } : null);
  const block = (b) => {
    if (!b || typeof b !== 'object' || !['pairs', 'cards', 'table', 'text'].includes(b.kind)) return null;
    const o = { kind: b.kind, title: txt(b.title, 100), group: txt(b.group, 140), group_sub: txt(b.group_sub, 300), sub: txt(b.sub, 300) };
    if (b.kind === 'pairs') o.items = listOf(b.items, 40).map(row3).filter((r) => r && r[0]);
    if (b.kind === 'cards') o.cards = listOf(b.cards, 6).map(card).filter((c) => c && (c.title || c.rows.length));
    if (b.kind === 'table') {
      o.head = listOf(b.head, 10).map((h) => txt(h, 40) || '');
      o.rows = listOf(b.rows, 60).map((r) => listOf(r, 10).map((v) => txt(v, 40) || ''));
      o.tones = listOf(b.tones, 60).map((r) => listOf(r, 10).map((v) => (v === 'pos' || v === 'neg' ? v : '')));
    }
    if (b.kind === 'text') o.text = txt(b.text, 1500);
    const empty = (b.kind === 'pairs' && !o.items.length) || (b.kind === 'cards' && !o.cards.length) || (b.kind === 'table' && !o.rows.length) || (b.kind === 'text' && !o.text);
    return empty ? null : o;
  };
  const out = {
    v: 1, issued: txt(x.issued, 60), title: txt(x.title, 80), ident: txt(x.ident, 160),
    kpis: listOf(x.kpis, 8).map((k) => (k && typeof k === 'object' ? { label: txt(k.label, 40), value: txt(k.value, 40), sub: txt(k.sub, 30), tone: k.tone === 'dark' ? 'dark' : '' } : null)).filter((k) => k && k.label && k.value),
    blocks: listOf(x.blocks, 24).map(block).filter(Boolean),
  };
  if (!out.kpis.length && !out.blocks.length) return null;
  return JSON.stringify(out).length > MAX_SNAPSHOT ? null : out;
}

const fold = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** "R$ 200.000,00" → 200000 */
const brl = (t) => {
  const m = String(t ?? '').replace(/\s/g, '').match(/-?\d[\d.]*(,\d+)?/);
  return m ? Number(m[0].replace(/\./g, '').replace(',', '.')) : null;
};
/** "20,00%" → 20 */
const pctOf = (t) => {
  const m = String(t ?? '').match(/-?\d+(?:[.,]\d+)?(?=\s*%)/);
  return m ? Number(m[0].replace(',', '.')) : null;
};
const intOf = (t) => {
  const m = String(t ?? '').match(/\d+/);
  return m ? Number(m[0]) : null;
};

/** Condições da proposta lidas do resumo do simulador (indicadores e características), pelo rótulo de cada valor. */
function snapshotFields(db, snap) {
  const val = new Map();
  for (const k of snap.kpis || []) val.set(fold(k.label), k.value);
  for (const b of snap.blocks || []) if (b.kind === 'pairs') for (const [l, v] of b.items) if (!val.has(fold(l))) val.set(fold(l), v);
  const get = (...keys) => {
    for (const k of keys) if (val.has(k)) return val.get(k);
    return null;
  };
  const f = {};
  const credit = brl(get('credito', 'credito contratado', 'valor do credito', 'carta de credito'));
  if (credit > 0) f.credit_value = credit;
  const inst = brl(get('parcela inicial', 'parcela'));
  if (inst > 0) f.initial_installment = inst;
  const term = intOf(get('prazo'));
  if (term > 0) f.term_months = term;
  const adm = pctOf(get('taxa administrativa', 'taxa de administracao'));
  if (adm != null) f.admin_fee_pct = adm;
  const fr = pctOf(get('fundo de reserva'));
  if (fr != null) f.reserve_fund_pct = fr;
  const month = intOf(get('projecao de contemplacao', 'mes de contemplacao'));
  if (month > 0) f.contemplation_month = month;
  const ab = fold(get('abatimento do lance'));
  if (ab.startsWith('prazo')) f.bid_deduction = 'prazo';
  else if (ab.startsWith('parcela')) f.bid_deduction = 'parcela';
  const ad = get('adesao');
  if (ad != null && fold(ad).startsWith('nao')) f.has_adhesion = 0;
  else if (ad != null && fold(ad).startsWith('sim')) {
    f.has_adhesion = 1;
    if (pctOf(ad) != null) f.adhesion_pct = pctOf(ad);
    const m = String(ad).match(/em\s+(\d+)/i);
    if (m) f.adhesion_months = Number(m[1]);
  }
  const ins = get('seguro prestamista', 'seguro');
  if (ins != null && fold(ins).startsWith('sim') && pctOf(ins) != null) f.insurance_pct = pctOf(ins);
  const red = get('fator redutor', 'redutor');
  if (red != null && fold(red).startsWith('nao')) f.payment_modality = 'parcela_integral';
  else if (red != null && pctOf(red) != null) Object.assign(f, { reducer_pct: pctOf(red), payment_modality: require('./catalog').modalityFor(db, pctOf(red)) });
  const cat = fold(get('tipo do plano', 'categoria', 'produto'));
  if (/imove/.test(cat)) f.category = 'imovel';
  else if (/veicul|automove|carro|moto/.test(cat)) f.category = 'veiculo';
  else if (/servic/.test(cat)) f.category = 'servico';
  const admName = txt(get('administradora'), 120);
  if (admName) {
    const a = db.prepare('SELECT id FROM administrators WHERE active = 1 AND (name = ? COLLATE NOCASE OR code = ? COLLATE NOCASE)').get(admName, admName);
    if (a) f.administrator_id = a.id;
  }
  return f;
}

/** Valida campo a campo: um valor fora do padrão do CRM fica de fora sem impedir o registro do PDF. */
function safeFields(db, fields, contactId) {
  const o = {};
  for (const [k, v] of Object.entries(fields)) {
    try {
      Object.assign(o, normalize(db, { [k]: v }, contactId));
    } catch {
      /* valor que o CRM não aceita: fica só no PDF */
    }
  }
  if (fields.category) o.category = fields.category;
  return o;
}

/* ------------------------- PDF da proposta: histórico de geração e download ------------------------- */

const PDF_ORIGIN = { simulador: 'simulador de propostas', ferramentas: 'Simulador Vero (Ferramentas)', impressao: 'versão on-line para imprimir ou salvar em PDF', download: 'PDF anexado à proposta' };

/** Cada PDF gerado ou baixado entra no histórico do lead e da proposta (o gestor vê quem gerou, quando e por onde). */
function recordPdf(db, actor, p, { action = 'pdf_gerado', origin, notes }) {
  const now = nowIso();
  db.prepare('UPDATE proposals SET pdf_count = COALESCE(pdf_count, 0) + 1, pdf_last_at = ?, pdf_last_by = ? WHERE id = ?').run(now, actor?.id ?? null, p.id);
  insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes, user_id: actor?.id ?? null, ref_type: 'proposal', ref_id: p.id, source: 'sistema' });
  audit(db, actor, 'proposal', p.id, action, { origem: PDF_ORIGIN[origin] || origin }, p.contact_id);
}

/** "Gerar PDF" no CRM (versão on-line para imprimir) ou download do PDF anexado à proposta. */
function logPdf(db, user, id, data = {}) {
  const p = loadProposal(db, user, id, false);
  const download = data.kind === 'download';
  recordPdf(db, user, p, {
    action: download ? 'pdf_baixado' : 'pdf_gerado', origin: download ? 'download' : 'impressao',
    notes: `PDF da proposta ${p.code} ${download ? 'baixado' : 'gerado'} por ${user.name} (${download ? PDF_ORIGIN.download : PDF_ORIGIN.impressao}).`,
  });
  return { ok: true };
}

/**
 * PDF gerado no Simulador Vero (Ferramentas › Simulador de consórcio, aberto para um cliente): a ponte do CRM captura o
 * PDF e o resumo da proposta e registra em Propostas. Enquanto a proposta não for enviada ao cliente, gerar de novo
 * atualiza a mesma proposta (rascunho) do negócio aberto.
 */
function fromToolPdf(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at) throw badRequest('Cadastro anonimizado.');
  if (!data.pdf_base64) throw badRequest('O PDF da proposta não chegou ao CRM.');
  const opp = (data.opportunity_id && db.prepare("SELECT * FROM opportunities WHERE id = ? AND contact_id = ? AND status = 'aberta'").get(Number(data.opportunity_id), c.id))
    || db.prepare("SELECT * FROM opportunities WHERE contact_id = ? AND status = 'aberta' ORDER BY updated_at DESC LIMIT 1").get(c.id);
  if (!opp) throw badRequest('Este cliente não tem negócio aberto: abra um negócio para que a proposta entre em Propostas.');
  loadOpp(db, user, opp.id, { write: true });
  const snap = cleanSnapshot(data.snapshot);
  const fields = snap ? safeFields(db, snapshotFields(db, snap), c.id) : {};
  const money = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const now = nowIso();
  return tx(db, () => {
    let p = db.prepare("SELECT * FROM proposals WHERE opportunity_id = ? AND status = 'rascunho' AND COALESCE(area, 'consorcio') = 'consorcio' AND public_token IS NULL ORDER BY id DESC LIMIT 1").get(opp.id);
    const created = !p;
    if (created) {
      const r = insertProposal(db, user, { contact_id: c.id, opportunity_id: opp.id, status: 'rascunho', owner_id: opp.owner_id, product_id: opp.product_id, credit_value: opp.credit_value, term_months: opp.term_months, category: opp.credit_category });
      p = db.prepare('SELECT * FROM proposals WHERE id = ?').get(r.id);
      insertActivity(db, { contact_id: c.id, opportunity_id: opp.id, type: 'proposta', notes: `Proposta ${p.code} criada a partir do PDF gerado no Simulador Vero (Ferramentas) por ${user.name}.`, user_id: user.id, ref_type: 'proposal', ref_id: p.id });
      audit(db, user, 'proposal', p.id, 'criada', { code: p.code, origem: 'simulador_ferramentas' }, c.id);
    }
    const keys = Object.keys(fields);
    db.prepare(`UPDATE proposals SET ${[...keys.map((k) => `${k} = ?`), 'sim_snapshot = ?', 'generated_at = ?', 'updated_at = ?'].join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => fields[k]), snap ? JSON.stringify(snap) : p.sim_snapshot ?? null, now, now, p.id);
    const att = require('./record').insertAttachment(db, c.id, { filename: clean(data.pdf_nome) || `Proposta_${p.code}.pdf`, content_base64: data.pdf_base64, doc_type: 'proposta', proposal_id: p.id, notes: 'PDF gerado no Simulador Vero (Ferramentas)' }, { userId: user.id, source: 'equipe' });
    const attId = att?.id ?? att ?? null;
    if (attId) db.prepare('UPDATE proposals SET pdf_attachment_id = ? WHERE id = ?').run(attId, p.id);
    const cur = { ...p, ...fields };
    recordPdf(db, user, p, { origin: 'ferramentas', notes: `PDF da proposta ${p.code} gerado no Simulador Vero por ${user.name}: crédito ${money(cur.credit_value)}, parcela inicial ${money(cur.initial_installment)}${cur.term_months ? `, ${cur.term_months} meses` : ''}. PDF anexado em Documentos.` });
    audit(db, user, 'proposal', p.id, 'gerada_no_simulador', { campos: keys, pdf: !!attId, origem: 'simulador_ferramentas' }, c.id);
    let moved = false;
    if (created) {
      // R2 já realizada: a proposta gerada leva o negócio para Negociação (como as demais propostas)
      const k = db.prepare("SELECT s.key FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.id = ? AND o.status = 'aberta'").get(opp.id)?.key;
      if (k === 'r2') moved = require('./opportunities').advanceTo(db, user, opp.id, 'negociacao', ['r2'], `Proposta ${p.code} gerada`) || false;
    }
    return { ok: true, id: p.id, code: p.code, created, campos: keys.length, snapshot: !!snap, moved, link: `#/propostas?id=${p.id}` };
  });
}

/* ------------------------- Link da proposta para o cliente (rastreável) ------------------------- */

const linkStatus = (p) => (p.link_advanced_at ? 'avancar' : p.link_first_opened_at ? 'lido' : p.public_token ? 'aguardando' : 'sem_link');
const trimUrl = (v) => String(v || '').trim().replace(/\/+$/, '');
/**
 * Endereço público da página da proposta: o configurado em Configurações (ex.: https://veroconsorciosbr.com.br/proposta,
 * no site da Vero) ou /proposta no próprio CRM. A visualização da equipe e o PDF usam sempre o CRM.
 */
function publicBase(db) {
  const site = trimUrl(getSetting(db, 'proposal_public_url'));
  if (site) return site;
  const crm = trimUrl(process.env.PUBLIC_URL || getSetting(db, 'public_url'));
  return crm ? `${crm}/proposta` : null;
}
const linkInfo = (db, p) => ({
  token: p.public_token || null, path: p.public_token ? `/proposta/${p.public_token}` : null, public_url: process.env.PUBLIC_URL || null, public_base: publicBase(db),
  status: linkStatus(p), created_at: p.link_created_at || null, first_opened_at: p.link_first_opened_at || null, last_opened_at: p.link_last_opened_at || null,
  views: p.link_views || 0, seconds: p.link_seconds || 0, max_scroll: p.link_max_scroll ?? null, advanced_at: p.link_advanced_at || null, advanced_note: p.link_advanced_note || null,
  questions: p.link_questions || 0, last_question_at: p.link_last_question_at || null, last_question: p.link_last_question || null,
  pdf_count: p.pdf_count || 0, pdf_last_at: p.pdf_last_at || null,
});

/** Cria (uma vez) o link da proposta para o cliente; "novo" troca o endereço (o anterior deixa de abrir). */
function ensureLink(db, user, id, { renew = false } = {}) {
  const p = loadProposal(db, user, id, true);
  if (p.status === 'substituida') throw badRequest('Esta versão foi substituída. Envie o link da versão mais recente.');
  if (!p.public_token || renew) {
    const token = randomToken(18);
    const now = nowIso();
    db.prepare('UPDATE proposals SET public_token = ?, link_created_at = COALESCE(?, link_created_at, ?), updated_at = ? WHERE id = ?').run(token, renew ? now : null, now, now, p.id);
    audit(db, user, 'proposal', p.id, renew ? 'link_renovado' : 'link_criado', null, p.contact_id);
    p.public_token = token;
    p.link_created_at = p.link_created_at || now;
  }
  return linkInfo(db, p);
}

function linkDetails(db, user, id) {
  const p = loadProposal(db, user, id, false);
  const views = db.prepare('SELECT id, started_at, last_seen_at, seconds, max_scroll, sections, device FROM proposal_views WHERE proposal_id = ? ORDER BY id DESC LIMIT 50').all(p.id)
    .map((v) => ({ ...v, sections: v.sections ? JSON.parse(v.sections) : [] }));
  const log = (actions) => db.prepare(`SELECT a.action, a.changes, a.created_at, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.entity = 'proposal' AND a.entity_id = ? AND a.action IN (${actions.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT 30`).all(p.id, ...actions)
    .map((r) => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null }));
  return {
    ...linkInfo(db, p), views_list: views,
    questions_list: log(['cliente_duvida']).map((r) => ({ at: r.created_at, text: r.changes?.mensagem || '' })),
    pdf_list: log(['pdf_gerado', 'pdf_baixado']).map((r) => ({ at: r.created_at, action: r.action, user_name: r.user_name, origin: r.changes?.origem || null })),
  };
}

const SECTIONS = ['resumo', 'valores', 'condicoes', 'estrategia', 'entrega', 'como_funciona', 'investimento', 'consultor', 'avancar',
  'caracteristicas', 'formas', 'alavancagem', 'aquisicao', 'extras', 'importante', 'acao'];
const AREA_TITLE = { consorcio: 'Consórcio', planejamento: 'Planejamento financeiro', seguros: 'Seguros', investimentos: 'Investimentos' };
const BRAND = { consorcio: 'Vero Consórcios', planejamento: 'Vero Planejamento', seguros: 'Vero Seguros', investimentos: 'Vero Investimentos' };

/**
 * O que a página on-line mostra: o primeiro nome do cliente, as condições e o resumo do simulador (o mesmo conteúdo do
 * PDF), sem CPF, contato ou endereço. Com a proposta aceita, traz o endereço da ficha cadastral da pré-venda.
 */
function pagePayload(db, p, { origin } = {}) {
  const c = db.prepare('SELECT name, kind FROM contacts WHERE id = ?').get(p.contact_id) || {};
  const u = p.owner_id ? db.prepare('SELECT name, job_title, whatsapp, phone, email FROM users WHERE id = ?').get(p.owner_id) : null;
  const plan = p.product_id ? db.prepare('SELECT name, plan_code FROM products WHERE id = ?').get(p.product_id) : null;
  const adm = p.administrator_id ? db.prepare('SELECT name FROM administrators WHERE id = ?').get(p.administrator_id) : null;
  const area = p.area || 'consorcio';
  const next = p.status === 'substituida' ? db.prepare('SELECT public_token FROM proposals WHERE previous_id = ?').get(p.id) : null;
  const lbl = (list, v) => (v ? optionLabel(db, list, v) : null);
  let quotaValues = null;
  try {
    quotaValues = p.quota_values ? JSON.parse(p.quota_values) : null;
  } catch {
    quotaValues = null;
  }
  return {
    code: String(p.code).replace(/-v\d+$/, ''), version: p.version, area, area_label: AREA_TITLE[area], brand: BRAND[area] || 'Vero',
    consortium_kind: area === 'consorcio' ? p.consortium_kind || 'nova' : null,
    client_first_name: String(c.name || '').trim().split(/\s+/)[0] || 'Cliente',
    status: p.status, status_label: PROPOSAL_STATUS[p.status], closed: FINAL.includes(p.status) && p.status !== 'aprovada', accepted: p.status === 'aprovada',
    superseded_by: next?.public_token || null,
    created_at: p.created_at, presented_at: p.presented_at, valid_until: p.valid_until,
    category_label: lbl('categoria_credito', p.category), administrator: adm?.name || null, plan: plan ? plan.name : null,
    values: {
      credit_value: p.credit_value, initial_installment: p.initial_installment, term_months: p.term_months, admin_fee_pct: p.admin_fee_pct,
      reserve_fund_pct: p.reserve_fund_pct, insurance_pct: p.insurance_pct, payment_modality: lbl('modalidade_pagamento', p.payment_modality),
      readjustment_index: lbl('indice_reajuste', p.readjustment_index), has_adhesion: !!p.has_adhesion, adhesion_pct: p.adhesion_pct,
      adhesion_months: p.adhesion_months, reducer_pct: p.reducer_pct, contemplation_month: p.contemplation_month, embedded_bid_pct: p.embedded_bid_pct,
      quotas: p.quotas, quota_values: quotaValues, bid_deduction: p.bid_deduction, entry_value: p.entry_value, remaining_installments: p.remaining_installments,
    },
    strategy: lbl('estrategia', p.strategy), description: p.description || null,
    pricing: p.pricing ? JSON.parse(p.pricing) : null,
    plan_model: area === 'planejamento' ? (PLAN_MODELS[p.plan_model] ? p.plan_model : 'implementacao') : null,
    plan_model_label: area === 'planejamento' ? PLAN_MODELS[p.plan_model || 'implementacao']?.label : null,
    plan_model_resumo: area === 'planejamento' ? PLAN_MODELS[p.plan_model || 'implementacao']?.resumo : null,
    plan_model_entregas: area === 'planejamento' ? PLAN_MODELS[p.plan_model || 'implementacao']?.entregas : null,
    consultant: u ? { name: u.name, job_title: u.job_title || null, whatsapp: u.whatsapp || u.phone || null, email: u.email || null } : null,
    has_pdf: !!p.pdf_attachment_id,
    advanced_at: p.link_advanced_at || null,
    issued_at: p.generated_at || p.presented_at || p.created_at,
    person_type: c.kind === 'PJ' ? 'Jurídica' : 'Física',
    readjustment_rate: p.readjustment_rate ?? null,
    snapshot: (() => {
      try {
        return p.sim_snapshot ? JSON.parse(p.sim_snapshot) : null;
      } catch {
        return null;
      }
    })(),
    ficha: p.status === 'aprovada' ? fichaUrl(db, p, origin) : null,
  };
}

/** Ficha cadastral da pré-venda (link do cliente, no CRM), quando existe um link ativo para o cadastro. */
function fichaUrl(db, p, origin) {
  const link = require('./record').activeClientLink(db, p.contact_id);
  if (!link?.token) return null;
  const base = trimUrl(process.env.PUBLIC_URL || getSetting(db, 'public_url') || origin);
  return `${base}/#/ficha/${link.token}`;
}

const byToken = (db, token) => {
  const t = clean(token);
  if (!t || !/^[A-Za-z0-9_-]{16,64}$/.test(t)) throw notFound('Proposta não encontrada.');
  const p = db.prepare('SELECT * FROM proposals WHERE public_token = ?').get(t);
  if (!p) throw notFound('Proposta não encontrada ou link substituído. Peça um novo link ao seu consultor.');
  return p;
};

/**
 * Cliente abriu o link (sem login). Cada abertura conta um acesso; a primeira avisa o responsável. A visualização da
 * equipe (?equipe=1, botões "Ver como o cliente" e "Gerar PDF") não conta como acesso.
 */
function publicOpen(db, token, { team = false, device = null, origin = null } = {}) {
  const p = byToken(db, token);
  const out = pagePayload(db, p, { origin });
  if (team) return { ...out, view_id: null, team: true };
  const now = nowIso();
  const viewId = tx(db, () => {
    const id = Number(db.prepare('INSERT INTO proposal_views (proposal_id, started_at, last_seen_at, device) VALUES (?, ?, ?, ?)').run(p.id, now, now, ['mobile', 'desktop'].includes(device) ? device : null).lastInsertRowid);
    db.prepare('UPDATE proposals SET link_views = link_views + 1, link_first_opened_at = COALESCE(link_first_opened_at, ?), link_last_opened_at = ? WHERE id = ?').run(now, now, p.id);
    if (!p.link_first_opened_at) {
      const c = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.contact_id);
      insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes: `O cliente abriu o link da proposta ${p.code} pela primeira vez.`, ref_type: 'proposal', ref_id: p.id, source: 'sistema' });
      if (p.owner_id) require('./notifications').notify(db, p.owner_id, { kind: 'proposta', title: `${c?.name || 'Cliente'} abriu a proposta ${p.code}`, body: 'Bom momento para um contato: o cliente está com a proposta aberta.', link: `#/propostas?id=${p.id}`, level: 'ok' });
    }
    return id;
  });
  return { ...out, view_id: viewId };
}

/** Tempo na proposta, rolagem e seções vistas (enviado pela página a cada 15 s). */
function publicEvent(db, token, body = {}) {
  const p = byToken(db, token);
  const v = db.prepare('SELECT * FROM proposal_views WHERE id = ? AND proposal_id = ?').get(Number(body.view), p.id);
  if (!v) throw notFound('Acesso não encontrado.');
  if (Date.now() - Date.parse(v.started_at) > 12 * 3600000) return { ok: true, ignored: true };
  const delta = Math.max(0, Math.min(120, Math.round(Number(body.seconds) || 0)));
  const add = Math.max(0, Math.min(delta, 6 * 3600 - v.seconds));
  const scroll = Math.max(0, Math.min(100, Math.round(Number(body.scroll) || 0)));
  const seen = new Set(v.sections ? JSON.parse(v.sections) : []);
  for (const sct of [].concat(body.sections || body.section || [])) if (SECTIONS.includes(sct)) seen.add(sct);
  const now = nowIso();
  db.prepare('UPDATE proposal_views SET seconds = seconds + ?, max_scroll = MAX(max_scroll, ?), sections = ?, last_seen_at = ? WHERE id = ?').run(add, scroll, JSON.stringify([...seen]), now, v.id);
  db.prepare('UPDATE proposals SET link_seconds = link_seconds + ?, link_max_scroll = MAX(COALESCE(link_max_scroll, 0), ?), link_last_opened_at = ? WHERE id = ?').run(add, scroll, now, p.id);
  return { ok: true };
}

/** Quem responde pelas ações do cliente no link (aceite e pré-venda): o responsável; sem ele ativo, um administrador. */
function actingUser(db, p) {
  const cols = 'id, name, email, role, team_id, active, modules, photo, job_title';
  const oppOwner = db.prepare('SELECT owner_id FROM opportunities WHERE id = ?').get(p.opportunity_id)?.owner_id;
  for (const id of [p.owner_id, oppOwner]) {
    const u = id ? db.prepare(`SELECT ${cols} FROM users WHERE id = ? AND active = 1`).get(id) : null;
    if (u) return u;
  }
  return db.prepare(`SELECT ${cols} FROM users WHERE active = 1 AND role = 'admin' ORDER BY id LIMIT 1`).get() || null;
}

/**
 * Cliente clicou em "Avançar" no link: é o aceite da proposta. O CRM registra o aceite (canal "Link da proposta"),
 * abre a pré-venda com o link da ficha cadastral (o próprio cliente preenche os dados para o termo de adesão), avisa o
 * especialista no CRM e no WhatsApp e devolve o endereço da ficha para a página levar o cliente direto para ela.
 * Se o aceite automático não puder ser concluído (ex.: cadastro sem celular), fica a tarefa para o especialista.
 */
function publicAdvance(db, token, body = {}, { origin = null } = {}) {
  const p = byToken(db, token);
  if (p.status === 'aprovada') return { ok: true, already: true, accepted: true, advanced_at: p.link_advanced_at || p.updated_at, ficha: fichaUrl(db, p, origin) };
  if (!ACTIVE.includes(p.status)) throw new HttpError(409, 'Esta proposta não está mais disponível. Fale com o seu consultor.');
  const note = clean(body.note) ? String(clean(body.note)).slice(0, 500) : null;
  const now = nowIso();
  const c = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.contact_id);
  tx(db, () => {
    db.prepare("UPDATE proposals SET link_advanced_at = COALESCE(link_advanced_at, ?), link_advanced_note = COALESCE(?, link_advanced_note), last_response = 'positiva', last_response_at = ?, updated_at = ? WHERE id = ?").run(now, note, now, now, p.id);
    insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes: `O cliente clicou em "Avançar" no link da proposta ${p.code} e deu o aceite.${note ? ` Mensagem: ${note}` : ''}`, ref_type: 'proposal', ref_id: p.id, source: 'sistema' });
    audit(db, { id: null, name: 'Cliente (link da proposta)' }, 'proposal', p.id, 'cliente_avancar', { mensagem: note }, p.contact_id);
  });
  // Aceite e pré-venda em nome do responsável (o histórico mostra que veio do link)
  let accepted = false;
  let reason = null;
  try {
    const actor = actingUser(db, p);
    if (!actor) throw new Error('sem responsável ativo');
    changeStatus(db, actor, p.id, { status: 'aprovada', accepted_channel: 'link_proposta', notes: 'Aceite do cliente pelo botão "Avançar" no link da proposta' });
    accepted = true;
  } catch (e) {
    reason = e.message;
  }
  tx(db, () => {
    if (!accepted) {
      db.prepare(`INSERT INTO tasks (contact_id, opportunity_id, type, title, notes, due_at, assigned_to, priority, proposal_id, created_by, created_at, updated_at)
        VALUES (?, ?, 'retorno', ?, ?, ?, ?, 'alta', ?, NULL, ?, ?)`)
        .run(p.contact_id, p.opportunity_id, `Cliente quer avançar: proposta ${p.code}`, `O cliente clicou em "Avançar" no link da proposta, mas o aceite automático não foi concluído (${reason}). Registre o aceite e abra a pré-venda.${note ? `\nMensagem do cliente: ${note}` : ''}`, new Date(Date.now() + 30 * 60000).toISOString(), p.owner_id, p.id, now, now);
    }
    if (p.owner_id) require('./notifications').notify(db, p.owner_id, { kind: 'proposta', title: `${c?.name || 'Cliente'} deu o aceite na proposta ${p.code}`, body: accepted ? 'O cliente clicou em "Avançar" e está indo para a ficha da pré-venda.' : (note || 'O cliente clicou em "Avançar". Conclua o aceite e a pré-venda.'), link: `#/propostas?id=${p.id}`, level: 'ok' });
    require('./waautomation').enqueue(db, 'proposta_avancar', { contactId: p.contact_id, proposalId: p.id, userId: p.owner_id });
  });
  return { ok: true, advanced_at: now, accepted, ficha: accepted ? fichaUrl(db, p, origin) : null };
}

/**
 * Dúvida do cliente no link da proposta (botão "Tirar dúvidas"): fica no histórico do lead, vira tarefa de retorno para o
 * especialista e chega como notificação no CRM e no WhatsApp dele. Até 5 dúvidas por hora em cada proposta.
 */
function publicQuestion(db, token, body = {}) {
  const p = byToken(db, token);
  if (['recusada', 'expirada', 'substituida'].includes(p.status)) throw new HttpError(409, 'Esta proposta não está mais disponível. Fale com o seu consultor.');
  const text = String(clean(body.question ?? body.text) || '').slice(0, 1000);
  if (text.length < 3) throw badRequest('Escreva a sua dúvida.');
  const since = new Date(Date.now() - 3600000).toISOString();
  const recent = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'proposal' AND entity_id = ? AND action = 'cliente_duvida' AND created_at >= ?").get(p.id, since).n;
  if (recent >= 5) throw new HttpError(429, 'Recebemos as suas dúvidas. Seu consultor vai responder em breve.');
  const now = nowIso();
  const c = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.contact_id);
  tx(db, () => {
    db.prepare(`UPDATE proposals SET link_questions = COALESCE(link_questions, 0) + 1, link_last_question_at = ?, link_last_question = ?,
      last_response = CASE WHEN status IN ('rascunho','apresentada','em_analise') THEN 'duvidas' ELSE last_response END,
      last_response_at = CASE WHEN status IN ('rascunho','apresentada','em_analise') THEN ? ELSE last_response_at END, updated_at = ? WHERE id = ?`).run(now, text, now, now, p.id);
    insertActivity(db, { contact_id: p.contact_id, opportunity_id: p.opportunity_id, type: 'proposta', notes: `Dúvida do cliente no link da proposta ${p.code}: “${text}”`, ref_type: 'proposal', ref_id: p.id, source: 'sistema' });
    db.prepare(`INSERT INTO tasks (contact_id, opportunity_id, type, title, notes, due_at, assigned_to, priority, proposal_id, created_by, created_at, updated_at)
      VALUES (?, ?, 'retorno', ?, ?, ?, ?, 'alta', ?, NULL, ?, ?)`)
      .run(p.contact_id, p.opportunity_id, `Responder a dúvida do cliente: proposta ${p.code}`, `Dúvida enviada pelo cliente no link da proposta:\n“${text}”`, new Date(Date.now() + 30 * 60000).toISOString(), p.owner_id, p.id, now, now);
    if (p.owner_id) require('./notifications').notify(db, p.owner_id, { kind: 'proposta', title: `${c?.name || 'Cliente'} mandou uma dúvida na proposta ${p.code}`, body: text.slice(0, 200), link: `#/propostas?id=${p.id}`, level: 'warn' });
    audit(db, { id: null, name: 'Cliente (link da proposta)' }, 'proposal', p.id, 'cliente_duvida', { mensagem: text }, p.contact_id);
    require('./waautomation').enqueue(db, 'proposta_duvida', { contactId: p.contact_id, proposalId: p.id, userId: p.owner_id, extra: { duvida: text } });
  });
  return { ok: true, sent_at: now };
}

/** Modelos de mensagem do WhatsApp para cada passo da régua (o {link} é completado na tela com o endereço do CRM). */
function whatsappTemplates(db, user, id) {
  const p = loadProposal(db, user, id, false);
  const c = db.prepare('SELECT name, whatsapp, phone1, phone2 FROM contacts WHERE id = ?').get(p.contact_id);
  const owner = p.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(p.owner_id) : null;
  const money = (v) => (v == null ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const first = String(c?.name || '').trim().split(/\s+/)[0] || '';
  const fill = (t) => t.replace(/\{nome\}/g, first).replace(/\{consultor\}/g, String(owner?.name || user.name).split(/\s+/)[0]).replace(/\{proposta\}/g, `${AREA_TITLE[p.area || 'consorcio']} · ${String(p.code).replace(/-v\d+$/, '')}`).replace(/\{valor\}/g, money(p.credit_value));
  const pending = db.prepare("SELECT cadence_step FROM tasks WHERE proposal_id = ? AND status = 'pendente' AND cadence_step IS NOT NULL ORDER BY due_at LIMIT 1").get(p.id);
  return {
    phone: String(c?.whatsapp || c?.phone1 || c?.phone2 || '').replace(/\D/g, ''),
    current: pending ? stepCol(pending.cadence_step) : 'D0',
    link: linkInfo(db, p),
    steps: PROPOSAL_CADENCE.map((x) => ({ step: x.step, title: x.title, text: fill(x.whatsapp) })),
  };
}

/* ------------------------- Planejamento financeiro: proposta a partir do diagnóstico ------------------------- */

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
/** Precificação enviada pela ferramenta (valor do plano, à vista e no cartão), só com números válidos. */
function cleanPricing(x) {
  if (!x || typeof x !== 'object') return null;
  const out = {
    valor: num(x.valor), pix_total: num(x.pix_total), cartao_total: num(x.cartao_total), parcelas: x.parcelas ? Math.max(1, Math.min(24, Math.round(Number(x.parcelas)) || 1)) : null,
    parcela: num(x.parcela), condicao: ['pix', 'cartao'].includes(x.condicao) ? x.condicao : null, validade_dias: x.validade_dias ? Math.round(Number(x.validade_dias)) || null : null,
    observacoes: clean(x.observacoes) ? String(clean(x.observacoes)).slice(0, 1000) : null,
  };
  return out.valor > 0 ? out : null;
}

/** Modelos da proposta do planejamento financeiro. */
const PLAN_MODELS = {
  implementacao: {
    label: 'Modelo de implementação',
    resumo: 'Planejamento financeiro completo com implementação assistida: diagnóstico, plano de ação e a execução das recomendações junto com você.',
    entregas: ['Diagnóstico financeiro completo (fluxo de caixa, patrimônio, dívidas e proteção)', 'Estrela Vero: a nota da sua saúde financeira em cada pilar', 'Plano de ação estruturado, com prioridades e prazos',
      'Implementação assistida das recomendações (reserva, proteção, investimentos e crédito)', 'Reuniões de apresentação e de revisão do plano', 'Painel de acompanhamento incluso'],
  },
  plataforma: {
    label: 'Plataforma Exclusiva',
    resumo: 'Acesso à plataforma exclusiva da Vero: o painel do seu plano, metas e objetivos, acompanhamento contínuo e revisões periódicas com o planejador.',
    entregas: ['Plataforma exclusiva com o painel do seu plano financeiro', 'Acompanhamento das metas, objetivos e da Estrela Vero', 'Revisões periódicas com o seu planejador',
      'Atualização do diagnóstico e do plano de ação', 'Alertas e próximos passos no momento certo', 'Atendimento do planejador para as suas decisões'],
  },
};

/**
 * Proposta do planejamento a partir do diagnóstico concluído (botão "Gerar proposta" da aba Diagnóstico ou o ícone
 * Planejamento em "Gerar proposta"). O especialista escolhe o modelo; o valor vem da precificação do diagnóstico
 * (pode ser ajustado). Enquanto não for enviada, gerar de novo atualiza a mesma proposta do modelo.
 */
function fromDiagnostic(db, user, diag, pricing, opts = {}) {
  const model = PLAN_MODELS[opts.model] ? opts.model : null;
  if (!model) throw badRequest('Escolha o modelo da proposta: Modelo de implementação ou Plataforma Exclusiva.');
  const base = cleanPricing(pricing) || {};
  const valor = opts.valor !== undefined && opts.valor !== null && opts.valor !== '' ? toNumber(opts.valor) : base.valor;
  if (!(valor > 0)) throw badRequest('Informe o valor da proposta (o diagnóstico ainda não tem a precificação).');
  const pr = { ...base, valor };
  if (base.valor && valor !== base.valor) {
    // Valor ajustado: à vista e cartão acompanham a proporção da precificação do diagnóstico
    const f = valor / base.valor;
    for (const k of ['pix_total', 'cartao_total', 'parcela']) if (pr[k]) pr[k] = Math.round(pr[k] * f * 100) / 100;
  }
  const opp = (diag.opportunity_id && db.prepare("SELECT * FROM opportunities WHERE id = ? AND status = 'aberta'").get(diag.opportunity_id)) ||
    db.prepare("SELECT * FROM opportunities WHERE contact_id = ? AND status = 'aberta' ORDER BY updated_at DESC LIMIT 1").get(diag.contact_id);
  if (!opp) throw badRequest('O cliente precisa ter um negócio aberto para receber a proposta.');
  loadOpp(db, user, opp.id, { write: true });
  const money = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const desc = [
    `Vero Planejamento · ${PLAN_MODELS[model].label}: ${PLAN_MODELS[model].resumo}`,
    pr.pix_total ? `À vista (Pix ou boleto): ${money(pr.pix_total)}.` : null,
    pr.cartao_total ? `Cartão: ${pr.parcelas > 1 ? `${pr.parcelas}× ${money(pr.parcela)} (total ${money(pr.cartao_total)})` : money(pr.cartao_total)}.` : null,
  ].filter(Boolean).join(' ');
  const existing = db.prepare("SELECT * FROM proposals WHERE diagnostic_id = ? AND COALESCE(plan_model, 'implementacao') = ? AND status <> 'substituida' ORDER BY id DESC LIMIT 1").get(diag.id, model);
  const now = nowIso();
  return tx(db, () => {
    if (existing && existing.status === 'rascunho') {
      db.prepare('UPDATE proposals SET credit_value = ?, pricing = ?, description = ?, updated_at = ? WHERE id = ?').run(pr.valor, JSON.stringify(pr), desc, now, existing.id);
      audit(db, user, 'proposal', existing.id, 'precificacao_atualizada', { valor: pr.valor, modelo: model }, existing.contact_id);
      return { id: existing.id, code: existing.code, updated: true };
    }
    if (existing && ACTIVE.includes(existing.status)) throw badRequest(`A proposta ${existing.code} deste modelo já foi enviada ao cliente. Para mudar, crie uma nova versão em Propostas.`);
    const valid = new Date(Date.now() + (pr.validade_dias || 7) * 86400000).toISOString().slice(0, 10);
    const res = insertProposal(db, user, { area: 'planejamento', plan_model: model, contact_id: opp.contact_id, opportunity_id: opp.id, status: 'rascunho', owner_id: opp.owner_id, credit_value: pr.valor, description: desc, diagnostic_id: diag.id, pricing: JSON.stringify(pr), valid_until: valid, generated_at: now });
    insertActivity(db, { contact_id: opp.contact_id, opportunity_id: opp.id, type: 'proposta', notes: `Proposta ${res.code} do planejamento (${PLAN_MODELS[model].label}) gerada a partir do diagnóstico: ${money(pr.valor)}.`, user_id: user.id, ref_type: 'proposal', ref_id: res.id });
    audit(db, user, 'proposal', res.id, 'criada', { code: res.code, origem: 'diagnostico', modelo: model }, opp.contact_id);
    // R2 já realizada: a proposta gerada leva o negócio para Negociação (como as demais propostas)
    const k = db.prepare("SELECT s.key FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.id = ? AND o.status = 'aberta'").get(opp.id)?.key;
    if (k === 'r2') res.moved = require('./opportunities').advanceTo(db, user, opp.id, 'negociacao', ['r2'], `Proposta ${res.code} gerada`) || false;
    return res;
  });
}

module.exports = { PLAN_MODELS, ensureLink, linkDetails, publicOpen, publicEvent, publicAdvance, publicQuestion, publicBase, fromToolPdf, logPdf, cleanSnapshot, snapshotFields, whatsappTemplates, fromDiagnostic, cleanPricing, pagePayload, stepCol, createProposal, updateProposal, changeStatus, newVersion, expireSweep, getProposal, listProposals, registerResponse, startProposal, receiveFromSimulator, panorama, proposalScore, startCadence };
