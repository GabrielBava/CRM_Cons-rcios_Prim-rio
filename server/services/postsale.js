'use strict';
/**
 * Pós-venda (menu próprio): começa na confirmação do pagamento e fica sempre ligado ao cadastro do cliente.
 * Quatro pilares do time: suporte, satisfação (NPS), estratégia de lance e inadimplência — mais as indicações.
 * - Régua de onboarding (kanban): Onboarding (kit), Acessos, Estratégia, Satisfação, Indicações e Relacionamento.
 * - Satisfação (NPS por pilares): alertas de insatisfação, tratativa com retorno ao cliente, KPI por especialista.
 * - Estratégia de contemplação por cota, com recibo e histórico numerado de quem registrou, data e hora.
 */
const { contactScope, loadContact, requireManager, assertAssignable, audit, optionLabel } = require('../core');
const { badRequest, notFound, clean, nowIso } = require('../util');
const { tx, getSetting } = require('../db');
const { insertActivity } = require('./activities');
const record = require('./record');

const CLIENTS = (sc) => `FROM contacts c WHERE c.relationship = 'cliente' AND c.merged_into_id IS NULL AND c.anonymized_at IS NULL AND ${sc.sql}`;

function checklistItems(db) {
  return db.prepare("SELECT value, label FROM options WHERE list = 'etapa_pos_venda' AND active = 1 ORDER BY position").all();
}

/* ------------------------- Funil de pós-venda (farm) com linha do tempo D+N ------------------------- */

const DEFAULT_DAYS = { onboarding: 1, acesso_cliente: 5, estrategia_lance: 10, nps: 45, indicacao: 50, relacionamento: 60 };
const TASK_TITLES = {
  primeira_parcela: 'confirmar a 1ª parcela paga',
  onboarding: 'fazer o onboarding do cliente (agenda e kit de boas-vindas)',
  acesso_cliente: 'confirmar o acesso do cliente à cota pelo aplicativo',
  recebimento_boletos: 'confirmar como o cliente vai receber o boleto',
  estrategia_lance: 'definir a estratégia de contemplação e a preferência de contato',
  preferencias_contato: 'registrar as preferências de contato',
  nps: 'enviar a pesquisa de satisfação (NPS)',
  indicacao: 'apresentar o ecossistema e coletar indicações (cliente promotor)',
  relacionamento: 'manter o relacionamento: cadência, lances e suporte',
};
// Régua de onboarding: o que cada coluna do kanban significa
const STEP_DESC = {
  onboarding: 'Agenda do onboarding e kit de boas-vindas',
  acesso_cliente: 'Acesso à cota (aplicativo) + onboarding',
  estrategia_lance: 'Estratégia de contemplação + preferência de contato',
  nps: 'Pesquisa de satisfação',
  indicacao: 'Conhecimento do ecossistema + coleta de indicações',
  relacionamento: 'RM: cadência, lances e suporte',
};
const postsaleDays = (db) => ({ ...DEFAULT_DAYS, ...(getSetting(db, 'postsale_days') || {}) });

/** Data limite de uma etapa: início do pós-venda + N dias corridos; fim de semana passa para segunda, às 10h (Brasília). */
function dueDate(start, days) {
  const d = new Date(`${String(start).slice(0, 10)}T13:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

/** Última nota NPS respondida desde o início do pós-venda (com o score dos pilares). */
function lastNps(db, contactId, since) {
  return db.prepare('SELECT code, score, pillar_score, answered_at FROM nps_surveys WHERE contact_id = ? AND answered_at IS NOT NULL AND answered_at >= ? ORDER BY answered_at DESC LIMIT 1').get(contactId, since || '0000');
}

/** Regra das indicações: NPS a partir do mínimo (padrão 9) e score dos pilares a partir do mínimo (padrão 80%). */
function referralRule(db) {
  return { minNps: Number(getSetting(db, 'postsale_referral_min_nps') ?? 9), minScore: Number(getSetting(db, 'referral_min_score') ?? 80) };
}
const npsAllows = (nps, rule) => !!nps && nps.score >= rule.minNps && (nps.pillar_score == null || nps.pillar_score >= rule.minScore);

/**
 * Linha do tempo do cliente: cada etapa com a data limite (D+N), feita, não se aplica, pendente, atrasada
 * ou aguardando (indicação espera o resultado do NPS).
 */
function timeline(db, contactId, startedAt) {
  const days = postsaleDays(db);
  const done = new Map(db.prepare('SELECT item, done_at, skipped, notes FROM post_sale_items WHERE contact_id = ? AND contract_id IS NULL').all(contactId).map((r) => [r.item, r]));
  const now = Date.now();
  const npsDone = done.get('nps')?.done_at;
  return checklistItems(db).map((i) => {
    const d = done.get(i.value);
    const due = startedAt ? dueDate(startedAt, days[i.value] ?? 0) : null;
    let status = 'pendente';
    if (d?.done_at) status = d.skipped ? 'nao_se_aplica' : 'feito';
    else if (i.value === 'indicacao' && !npsDone && checklistItems(db).some((x) => x.value === 'nps')) status = 'aguardando_nps';
    else if (due && Date.parse(due) < now) status = 'atrasado';
    return { item: i.value, label: i.label, desc: STEP_DESC[i.value] || null, days: days[i.value] ?? 0, due_at: due, done_at: d?.done_at || null, skipped: !!d?.skipped, notes: d?.notes || null, status };
  });
}

function setItem(db, contactId, item, { done, skipped = false, userId = null, notes = null }) {
  const cur = db.prepare('SELECT id FROM post_sale_items WHERE contact_id = ? AND contract_id IS NULL AND item = ?').get(contactId, item);
  const at = done ? nowIso() : null;
  if (cur) db.prepare('UPDATE post_sale_items SET done_at = ?, done_by = ?, skipped = ?, notes = COALESCE(?, notes) WHERE id = ?').run(at, done ? userId : null, skipped ? 1 : 0, notes, cur.id);
  else db.prepare('INSERT INTO post_sale_items (contact_id, item, done_at, done_by, skipped, notes) VALUES (?, ?, ?, ?, ?, ?)').run(contactId, item, at, done ? userId : null, skipped ? 1 : 0, notes);
}

/**
 * Mantém o funil do cliente em dia: marca o NPS respondido, decide sobre as indicações pela nota
 * (abaixo do mínimo, a indicação não é pedida), fecha as tarefas das etapas resolvidas e cria a tarefa da próxima etapa.
 */
function syncTimeline(db, contactId, userId = null) {
  const c = db.prepare('SELECT id, name, owner_id, postsale_owner_id, postsale_started_at, active FROM contacts WHERE id = ?').get(contactId);
  if (!c || !c.postsale_started_at) return null;
  // Sem produto ativo (venda cancelada), o funil para: tarefas abertas do pós-venda são canceladas
  if (!db.prepare("SELECT 1 FROM contracts WHERE contact_id = ? AND COALESCE(status, '') <> 'cancelado' LIMIT 1").get(c.id)) {
    db.prepare("UPDATE tasks SET status = 'cancelada', updated_at = ? WHERE contact_id = ? AND status = 'pendente' AND cadence_step LIKE 'pv:%'").run(nowIso(), c.id);
    return null;
  }
  const items = checklistItems(db).map((i) => i.value);
  const nps = lastNps(db, c.id, c.postsale_started_at);
  const doneRow = (item) => db.prepare('SELECT done_at FROM post_sale_items WHERE contact_id = ? AND contract_id IS NULL AND item = ?').get(c.id, item);
  if (items.includes('nps') && nps && !doneRow('nps')?.done_at) setItem(db, c.id, 'nps', { done: true, userId, notes: `Pesquisa ${nps.code} respondida: nota ${nps.score}.` });
  if (items.includes('indicacao') && nps && !doneRow('indicacao')?.done_at) {
    const rule = referralRule(db);
    if (!npsAllows(nps, rule)) {
      setItem(db, c.id, 'indicacao', { done: true, skipped: true, userId, notes: `Não solicitada: NPS ${nps.score}${nps.pillar_score != null ? ` e score dos pilares ${nps.pillar_score}%` : ''} (indicações só a partir da nota ${rule.minNps} e de ${rule.minScore}% nos pilares). Trate a satisfação antes.` });
    }
  }
  const tl = timeline(db, c.id, c.postsale_started_at);
  const now = nowIso();
  // Etapas resolvidas: tarefas abertas são concluídas
  for (const t of tl.filter((x) => x.done_at)) {
    db.prepare("UPDATE tasks SET status = 'concluida', completed_at = ?, completed_by = ?, updated_at = ? WHERE contact_id = ? AND status = 'pendente' AND cadence_step = ?").run(now, userId, now, c.id, `pv:${t.item}`);
  }
  const next = tl.find((x) => ['pendente', 'atrasado'].includes(x.status));
  if (next && c.active !== 0 && !db.prepare("SELECT 1 FROM tasks WHERE contact_id = ? AND status = 'pendente' AND cadence_step = ?").get(c.id, `pv:${next.item}`)) {
    const due = Date.parse(next.due_at) > Date.now() ? next.due_at : new Date(Date.now() + 3600000).toISOString();
    const taskId = require('./sales').addTask(db, {
      contact_id: c.id, type: 'pos_venda', priority: next.status === 'atrasado' ? 'alta' : 'normal', assigned_to: c.postsale_owner_id || c.owner_id, created_by: userId,
      title: `Pós-venda (D+${next.days}): ${TASK_TITLES[next.item] || next.label.toLowerCase()}`,
      notes: next.item === 'indicacao' && nps ? `Cliente promotor (NPS ${nps.score}). Envie o link de indicações pelo WhatsApp em Pós-venda › Indicações.` : `${STEP_DESC[next.item] || next.label}. Marque como feita em Pós-venda › Funil.`,
      due_at: due,
    });
    db.prepare('UPDATE tasks SET cadence_step = ? WHERE id = ?').run(`pv:${next.item}`, taskId);
  }
  return tl;
}

/** Rotina: mantém o funil e avisa uma vez quando uma etapa passa da data limite. */
function timelineSweep(db) {
  const rows = db.prepare("SELECT id, name, owner_id, postsale_owner_id, postsale_started_at FROM contacts WHERE postsale_started_at IS NOT NULL AND COALESCE(active, 1) = 1 AND merged_into_id IS NULL AND anonymized_at IS NULL").all();
  let alerts = 0;
  for (const c of rows) {
    tx(db, () => {
      const tl = syncTimeline(db, c.id) || [];
      for (const t of tl.filter((x) => x.status === 'atrasado')) {
        const cur = db.prepare('SELECT id, alerted_at FROM post_sale_items WHERE contact_id = ? AND contract_id IS NULL AND item = ?').get(c.id, t.item);
        if (cur?.alerted_at) continue;
        if (cur) db.prepare('UPDATE post_sale_items SET alerted_at = ? WHERE id = ?').run(nowIso(), cur.id);
        else db.prepare('INSERT INTO post_sale_items (contact_id, item, alerted_at) VALUES (?, ?, ?)').run(c.id, t.item, nowIso());
        require('./notifications').notify(db, c.postsale_owner_id || c.owner_id, { kind: 'pos_venda', level: 'warn', title: `Pós-venda atrasado: ${c.name}`, body: `Etapa "${t.label}" (D+${t.days}) passou da data limite.`, link: '#/posvenda' });
        alerts++;
      }
    });
  }
  return alerts;
}

/** Clientes em pós-venda: etapa atual do funil, linha do tempo D+N, vendas (código e valor), NPS e estratégia de lance. */
function overview(db, user, q = {}) {
  const sc = contactScope(db, user, 'c');
  const items = checklistItems(db);
  const days = postsaleDays(db);
  const params = [...sc.params];
  let extra = '';
  if (q.q) {
    extra += ' AND (c.name LIKE ? OR c.code = ? OR EXISTS (SELECT 1 FROM sales sx WHERE sx.contact_id = c.id AND sx.code = ?))';
    params.push(`%${q.q}%`, String(q.q).toUpperCase(), String(q.q).toUpperCase());
  }
  if (q.postsale_owner_id) {
    extra += ' AND COALESCE(c.postsale_owner_id, c.owner_id) = ?';
    params.push(Number(q.postsale_owner_id));
  }
  const rows = db
    .prepare(`SELECT c.id, c.code, c.name, c.kind, COALESCE(c.active, 1) AS active, c.whatsapp, c.phone1, c.email, c.converted_at, c.nps_score, c.nps_at,
      c.pref_channel, c.pref_time, COALESCE(c.postsale_owner_id, c.owner_id) AS postsale_id, c.owner_id, COALESCE(c.postsale_started_at, c.converted_at) AS started_at
      ${CLIENTS(sc)} AND EXISTS (SELECT 1 FROM contracts k WHERE k.contact_id = c.id AND k.status <> 'cancelado')${extra} ORDER BY started_at DESC LIMIT 500`)
    .all(...params);
  const userName = db.prepare('SELECT name FROM users WHERE id = ?');
  const contracts = db.prepare("SELECT k.id, k.code, k.credit_value, k.category, b.id AS strategy_id FROM contracts k LEFT JOIN bid_strategies b ON b.contract_id = k.id WHERE k.contact_id = ? AND k.status <> 'cancelado'");
  const salesOf = db.prepare("SELECT id, code, credit_value, quotas_count FROM sales WHERE contact_id = ? AND status = 'confirmada' ORDER BY confirmed_at");
  const pendingNps = db.prepare("SELECT COUNT(*) AS n FROM nps_surveys WHERE contact_id = ? AND answered_at IS NULL AND cancelled_at IS NULL AND expires_at > ?");
  const now = nowIso();
  const out = rows.map((r) => {
    const checklist = timeline(db, r.id, r.started_at);
    const ks = contracts.all(r.id);
    const resolved = checklist.filter((i) => i.done_at).length;
    const current = checklist.find((i) => !i.done_at) || null;
    return {
      ...r,
      postsale_name: r.postsale_id ? userName.get(r.postsale_id)?.name || null : null,
      checklist,
      done: resolved,
      total: items.length,
      complete: resolved === items.length,
      next_item: current,
      stage: current?.item || 'concluido',
      overdue: checklist.filter((i) => i.status === 'atrasado').length,
      sales: salesOf.all(r.id),
      cartas: ks.length,
      credit_total: ks.reduce((t, k) => t + (k.credit_value || 0), 0),
      without_strategy: ks.filter((k) => !k.strategy_id).length,
      nps_pending: pendingNps.get(r.id, now).n > 0,
      days_since_sale: r.started_at ? Math.floor((Date.now() - Date.parse(r.started_at)) / 86400000) : null,
    };
  });
  let filtered = out;
  if (q.status === 'incompleto') filtered = out.filter((r) => !r.complete);
  if (q.status === 'completo') filtered = out.filter((r) => r.complete);
  if (q.status === 'atrasado') filtered = out.filter((r) => r.overdue);
  if (q.item) filtered = filtered.filter((r) => r.stage === q.item);
  return {
    items: items.map((i) => ({ ...i, days: days[i.value] ?? 0, desc: STEP_DESC[i.value] || null })),
    rows: filtered,
    summary: {
      clientes: out.length,
      incompletos: out.filter((r) => !r.complete).length,
      atrasados: out.filter((r) => r.overdue).length,
      sem_estrategia: out.reduce((t, r) => t + r.without_strategy, 0),
      por_item: items.map((i) => ({ item: i.value, label: i.label, days: days[i.value] ?? 0, pendentes: out.filter((r) => r.stage === i.value).length, atrasados: out.filter((r) => r.stage === i.value && r.next_item?.status === 'atrasado').length })),
      concluidos: out.filter((r) => r.complete).length,
    },
  };
}

/** Painel de satisfação: NPS do período, distribuição, motivos de insatisfação, alertas e histórico das pesquisas. */
function npsBoard(db, user, q = {}) {
  const sc = contactScope(db, user, 'c');
  const months = Math.min(36, Math.max(1, Number(q.months) || 12));
  const from = new Date(Date.now() - months * 30 * 86400000).toISOString();
  const now = nowIso();
  const ownerFilter = q.postsale_owner_id ? ' AND COALESCE(c.postsale_owner_id, c.owner_id) = ?' : '';
  const surveys = db
    .prepare(`SELECT n.id, n.code, n.contact_id, n.contract_id, n.created_at, n.expires_at, n.first_access_at, n.answered_at, n.score, n.answers, n.comment,
      n.cancelled_at, n.cancel_reason, n.dissatisfaction_reason, n.treated_at, n.treatment_notes, n.treatment_feedback, n.pillar_score, n.open_answers, n.alert, n.alert_reasons,
      n.alert_email_status, c.name AS contact_name, c.code AS contact_code,
      u.name AS created_by_name, t.name AS treated_by_name, k.code AS contract_code, COALESCE(c.postsale_owner_id, c.owner_id) AS postsale_id
      FROM nps_surveys n JOIN contacts c ON c.id = n.contact_id LEFT JOIN users u ON u.id = n.created_by LEFT JOIN users t ON t.id = n.treated_by
      LEFT JOIN contracts k ON k.id = n.contract_id WHERE ${sc.sql} AND n.created_at >= ?${ownerFilter} ORDER BY n.created_at DESC`)
    .all(...sc.params, from, ...(q.postsale_owner_id ? [Number(q.postsale_owner_id)] : []))
    .map((n) => {
      const status = record.npsStatus(n, now);
      const category = n.score == null ? null : n.score >= 9 ? 'promotor' : n.score >= 7 ? 'neutro' : 'detrator';
      return { ...n, answers: n.answers ? JSON.parse(n.answers) : null, open_answers: n.open_answers ? JSON.parse(n.open_answers) : null, alert_reasons: n.alert_reasons ? JSON.parse(n.alert_reasons) : [], status, category };
    });
  const answered = surveys.filter((s) => s.status === 'respondida');
  const count = (cat) => answered.filter((s) => s.category === cat).length;
  const nps = answered.length ? Math.round(((count('promotor') - count('detrator')) / answered.length) * 100) : null;
  const reasons = {};
  for (const s of answered) if (s.dissatisfaction_reason) reasons[s.dissatisfaction_reason] = (reasons[s.dissatisfaction_reason] || 0) + 1;
  const avg = (vals) => (vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null);
  const qAvg = {};
  for (const [key, label] of record.NPS_QUESTIONS) {
    const vals = answered.map((s) => s.answers?.[key]).filter((v) => v != null);
    qAvg[key] = { label, avg: avg(vals), n: vals.length };
  }
  // Pilares: média (1–5) contra a meta mínima de cada pilar; abaixo da meta, o pilar aparece como ponto a melhorar
  const pillars = record.NPS_PILLARS.map((p) => {
    const vals = answered.map((s) => s.answers?.[p.key]).filter((v) => v != null);
    const a = avg(vals);
    return { key: p.key, label: p.label, weight: p.weight, goal: p.goal, action: p.action, owner: p.owner, avg: a, n: vals.length, below: a != null && a < p.goal };
  });
  const npsOf = (list) => (list.length ? Math.round(((list.filter((s) => s.category === 'promotor').length - list.filter((s) => s.category === 'detrator').length) / list.length) * 100) : null);
  const scoreOf = (list) => avg(list.map((s) => s.pillar_score).filter((v) => v != null));
  // KPI por especialista (carteira do responsável pós-venda): NPS, score dos pilares e os pilares abaixo da meta
  const byOwner = new Map();
  for (const sv of answered) {
    const k = sv.postsale_id || 0;
    if (!byOwner.has(k)) byOwner.set(k, []);
    byOwner.get(k).push(sv);
  }
  const userName = db.prepare('SELECT name FROM users WHERE id = ?');
  const porEspecialista = [...byOwner.entries()].map(([uid, list]) => ({
    user_id: uid || null,
    name: uid ? userName.get(uid)?.name || '—' : 'Sem responsável',
    respostas: list.length,
    nps: npsOf(list),
    score: scoreOf(list),
    alertas: list.filter((sv) => sv.alert && !sv.treated_at).length,
    pilares: record.NPS_PILLARS.map((p) => {
      const a = avg(list.map((sv) => sv.answers?.[p.key]).filter((v) => v != null));
      return { key: p.key, avg: a, below: a != null && a < p.goal };
    }),
  })).sort((a, b) => (b.nps ?? -999) - (a.nps ?? -999));
  // Envio da pesquisa: primeira pesquisa no prazo da régua (D+45) e, depois, a cada N dias (padrão 90)
  const firstDays = postsaleDays(db).nps ?? 45;
  const every = Number(getSetting(db, 'nps_interval_days')) || 90;
  const noSurvey = db
    .prepare(`SELECT c.id, c.code, c.name, c.converted_at ${CLIENTS(sc)} AND COALESCE(c.active, 1) = 1 AND COALESCE(c.postsale_started_at, c.converted_at) <= ?
      AND NOT EXISTS (SELECT 1 FROM nps_surveys n WHERE n.contact_id = c.id AND n.cancelled_at IS NULL) ORDER BY c.converted_at LIMIT 50`)
    .all(...sc.params, new Date(Date.now() - firstDays * 86400000).toISOString());
  const periodic = db
    .prepare(`SELECT c.id, c.code, c.name, (SELECT MAX(n.created_at) FROM nps_surveys n WHERE n.contact_id = c.id AND n.cancelled_at IS NULL) AS last_at
      ${CLIENTS(sc)} AND COALESCE(c.active, 1) = 1 AND EXISTS (SELECT 1 FROM nps_surveys n WHERE n.contact_id = c.id AND n.cancelled_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM nps_surveys n WHERE n.contact_id = c.id AND n.cancelled_at IS NULL AND n.created_at > ?) ORDER BY c.name LIMIT 50`)
    .all(...sc.params, new Date(Date.now() - every * 86400000).toISOString());
  const alerts = [
    ...answered.filter((s) => s.category === 'detrator' && !s.treated_at).map((s) => ({ level: 'danger', kind: 'detrator', survey_id: s.id, contact_id: s.contact_id, text: `${s.contact_name}: nota ${s.score} sem tratativa${s.dissatisfaction_reason ? ` (${optionLabel(db, 'motivo_insatisfacao', s.dissatisfaction_reason)})` : ''}` })),
    ...answered.filter((s) => s.category !== 'detrator' && s.alert && !s.treated_at).map((s) => ({ level: 'danger', kind: 'pilar', survey_id: s.id, contact_id: s.contact_id, text: `${s.contact_name}: ${s.alert_reasons.filter((r) => r.kind === 'pilar').map((r) => `${r.label} ${r.value}/5`).join(', ')} — registre a tratativa e dê retorno ao cliente` })),
    ...surveys.filter((s) => s.status === 'pendente' && Date.now() - Date.parse(s.created_at) > 5 * 86400000).map((s) => ({ level: 'warn', kind: 'pendente', survey_id: s.id, contact_id: s.contact_id, text: `${s.contact_name}: pesquisa enviada há ${Math.floor((Date.now() - Date.parse(s.created_at)) / 86400000)} dias sem resposta` })),
    ...surveys.filter((s) => s.status === 'expirada').slice(0, 20).map((s) => ({ level: 'muted', kind: 'expirada', survey_id: s.id, contact_id: s.contact_id, text: `${s.contact_name}: pesquisa expirou sem resposta` })),
    ...noSurvey.map((c) => ({ level: 'info', kind: 'sem_pesquisa', contact_id: c.id, text: `${c.name}: cliente há mais de ${firstDays} dias sem pesquisa de satisfação` })),
    ...periodic.map((c) => ({ level: 'info', kind: 'periodica', contact_id: c.id, text: `${c.name}: última pesquisa há mais de ${every} dias — envie uma nova` })),
  ];
  let rows = surveys;
  if (q.status) rows = rows.filter((s) => s.status === q.status);
  if (q.category) rows = rows.filter((s) => s.category === q.category);
  if (q.treated === '0') rows = rows.filter((s) => (s.category === 'detrator' || s.alert) && !s.treated_at);
  if (q.alert === '1') rows = rows.filter((s) => s.alert);
  return {
    months,
    summary: {
      nps,
      enviadas: surveys.filter((s) => s.status !== 'cancelada').length,
      respondidas: answered.length,
      taxa_resposta: surveys.filter((s) => s.status !== 'cancelada').length ? Math.round((answered.length / surveys.filter((s) => s.status !== 'cancelada').length) * 100) : null,
      promotores: count('promotor'),
      neutros: count('neutro'),
      detratores: count('detrator'),
      sem_tratativa: answered.filter((s) => (s.category === 'detrator' || s.alert) && !s.treated_at).length,
      score: scoreOf(answered),
      pilares: pillars,
      a_enviar: noSurvey.length + periodic.length,
      perguntas: qAvg,
      motivos: Object.entries(reasons).map(([reason, n]) => ({ reason, label: optionLabel(db, 'motivo_insatisfacao', reason), n })).sort((a, b) => b.n - a.n),
    },
    alerts,
    por_especialista: porEspecialista,
    rows,
  };
}

/** Tratativa de uma avaliação (detrator ou neutro): o que foi feito com o cliente. Conclui a tarefa de tratar o NPS. */
function treatNps(db, user, id, data) {
  const n = db.prepare('SELECT * FROM nps_surveys WHERE id = ?').get(Number(id));
  if (!n) throw notFound('Pesquisa não encontrada.');
  loadContact(db, user, n.contact_id, { write: true });
  if (!n.answered_at) throw badRequest('Só é possível registrar a tratativa de uma pesquisa respondida.');
  const notes = clean(data.notes);
  if (!notes || notes.length < 10) throw badRequest('Descreva a tratativa: o que foi conversado e combinado com o cliente (mínimo de 10 caracteres).');
  const reason = clean(data.reason);
  if (reason && !db.prepare("SELECT 1 FROM options WHERE list = 'motivo_insatisfacao' AND value = ?").get(reason)) throw badRequest('Motivo inválido.');
  const feedback = clean(data.feedback);
  if (feedback && feedback.length > 2000) throw badRequest('Retorno ao cliente: use até 2.000 caracteres.');
  const now = nowIso();
  tx(db, () => {
    db.prepare('UPDATE nps_surveys SET treated_at = ?, treated_by = ?, treatment_notes = ?, treatment_feedback = ?, dissatisfaction_reason = COALESCE(?, dissatisfaction_reason) WHERE id = ?').run(now, user.id, notes, feedback ?? null, reason ?? null, n.id);
    db.prepare("UPDATE tasks SET status = 'concluida', completed_at = ?, completed_by = ?, updated_at = ? WHERE contact_id = ? AND status = 'pendente' AND type = 'pos_venda' AND title LIKE ?").run(now, user.id, now, n.contact_id, `Tratar avaliação NPS ${n.code}%`);
    insertActivity(db, { contact_id: n.contact_id, type: 'pos_venda', notes: `Tratativa da pesquisa ${n.code} (nota ${n.score}): ${notes}${feedback ? ` Retorno ao cliente: ${feedback}` : ''}`, user_id: user.id });
    audit(db, user, 'nps', n.id, 'tratativa_registrada', { motivo: reason }, n.contact_id);
  });
}

/** Cartas (produtos contratados) com a estratégia de lance atual e o histórico de alterações. */
function bidBoard(db, user, q = {}) {
  const sc = contactScope(db, user, 'c');
  const params = [...sc.params];
  let extra = '';
  if (q.q) {
    extra += ' AND (c.name LIKE ? OR c.code = ? OR k.code = ?)';
    params.push(`%${q.q}%`, String(q.q).toUpperCase(), String(q.q).toUpperCase());
  }
  if (q.situacao === 'sem') extra += ' AND b.id IS NULL';
  if (q.situacao === 'com') extra += ' AND b.id IS NOT NULL';
  if (q.bid_type) {
    extra += ' AND b.bid_type = ?';
    params.push(q.bid_type);
  }
  if (q.fgts === '1') extra += ' AND b.use_fgts = 1';
  if (q.postsale_owner_id) {
    extra += ' AND COALESCE(c.postsale_owner_id, c.owner_id) = ?';
    params.push(Number(q.postsale_owner_id));
  }
  const rows = db
    .prepare(`SELECT k.id, k.code, k.contact_id, k.credit_value, k.category, k.administrator, k.group_code, k.quota_code, k.contracted_at, k.status,
      c.name AS contact_name, c.code AS contact_code, COALESCE(c.postsale_owner_id, c.owner_id) AS postsale_id, b.will_bid, b.bid_type, b.bid_pct, b.embedded_pct,
      b.use_embedded, b.use_fgts, b.notes, b.attachment_id, a.filename AS attachment_name, b.updated_at, u.name AS updated_by_name,
      (SELECT COUNT(*) FROM bid_strategy_history h WHERE h.contract_id = k.id) AS changes
      FROM contracts k JOIN contacts c ON c.id = k.contact_id LEFT JOIN bid_strategies b ON b.contract_id = k.id LEFT JOIN users u ON u.id = b.updated_by
      LEFT JOIN attachments a ON a.id = b.attachment_id
      WHERE ${sc.sql} AND k.status <> 'cancelado' AND c.merged_into_id IS NULL${extra} ORDER BY b.id IS NOT NULL, k.contracted_at DESC LIMIT 500`)
    .all(...params);
  const userName = db.prepare('SELECT name FROM users WHERE id = ?');
  const names = new Map();
  for (const r of rows) {
    if (r.postsale_id && !names.has(r.postsale_id)) names.set(r.postsale_id, userName.get(r.postsale_id)?.name || null);
    r.postsale_name = r.postsale_id ? names.get(r.postsale_id) : null;
  }
  return {
    rows,
    types: Object.entries(record.BID_TYPES).map(([value, label]) => ({ value, label })),
    summary: {
      cartas: rows.length,
      sem_estrategia: rows.filter((r) => r.bid_type == null && r.will_bid == null).length,
      por_tipo: Object.entries(record.BID_TYPES).map(([k, label]) => ({ type: k, label, n: rows.filter((r) => r.bid_type === k).length })),
      sem_lance: rows.filter((r) => r.will_bid === 0).length,
      com_fgts: rows.filter((r) => r.use_fgts === 1).length,
      com_recibo: rows.filter((r) => r.attachment_id).length,
    },
  };
}

function bidHistory(db, user, contractId) {
  const k = db.prepare('SELECT id, contact_id, code, administrator, category, group_code, quota_code, credit_value FROM contracts WHERE id = ?').get(Number(contractId));
  if (!k) throw notFound('Produto contratado não encontrado.');
  const c = loadContact(db, user, k.contact_id);
  return { contract: { ...k, contact_name: c.name, category_label: optionLabel(db, 'categoria_credito', k.category) }, history: record.bidHistory(db, k.id) };
}

/** Define o responsável pós-venda do cliente (administrador ou líder). */
function setOwner(db, user, contactId, data) {
  requireManager(user);
  const c = loadContact(db, user, contactId, { write: true });
  const to = data.user_id ? Number(data.user_id) : null;
  if (to) assertAssignable(db, user, to);
  db.prepare('UPDATE contacts SET postsale_owner_id = ?, updated_at = ? WHERE id = ?').run(to, nowIso(), c.id);
  const name = to ? db.prepare('SELECT name FROM users WHERE id = ?').get(to)?.name : null;
  insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Responsável pós-venda: ${name || 'o especialista responsável pelo cliente'}.`, user_id: user.id });
  audit(db, user, 'contact', c.id, 'responsavel_pos_venda', { para: to }, c.id);
  if (to) require('./notifications').notify(db, to, { kind: 'pos_venda', title: `Você é o responsável pós-venda de ${c.name}`, link: `#/clientes/${c.id}`, exclude: user.id });
}

/**
 * Topo da tela do pós-venda: Funil, NPS, Estratégia de lance, Inadimplência e Indicações (cada um leva à sua aba).
 */
function dashboard(db, user, q = {}) {
  const ov = overview(db, user, { status: '', postsale_owner_id: q.postsale_owner_id });
  const nb = npsBoard(db, user, { months: 12, postsale_owner_id: q.postsale_owner_id });
  const bb = bidBoard(db, user, { postsale_owner_id: q.postsale_owner_id });
  const del = require('./delinquency').board(db, user, { postsale_owner_id: q.postsale_owner_id });
  const ref = require('./referral-collect').board(db, user, { postsale_owner_id: q.postsale_owner_id });
  return {
    funil: { clientes: ov.summary.clientes, em_andamento: ov.summary.incompletos, atrasados: ov.summary.atrasados, concluidos: ov.summary.concluidos },
    nps: { nps: nb.summary.nps, score: nb.summary.score, respondidas: nb.summary.respondidas, alertas: nb.summary.sem_tratativa, a_enviar: nb.summary.a_enviar },
    lances: { cotas: bb.summary.cartas, sem_estrategia: bb.summary.sem_estrategia, com_recibo: bb.summary.com_recibo },
    inadimplencia: del.summary,
    indicacoes: ref.summary,
  };
}

module.exports = { overview, npsBoard, treatNps, bidBoard, bidHistory, setOwner, timeline, syncTimeline, timelineSweep, setItem, postsaleDays, dashboard, referralRule, npsAllows, lastNps, STEP_DESC };
