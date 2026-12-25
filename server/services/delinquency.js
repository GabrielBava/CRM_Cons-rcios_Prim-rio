'use strict';
/**
 * Inadimplência (pós-venda): painel com todas as cotas ativas e a parcela da competência (mês/ano) — cliente,
 * administradora, segmento, grupo/cota, crédito, meio de pagamento, situação, meses ativos (desde a adesão),
 * vencimento (dia base) e valor da parcela. Cada cota tem um menu para registrar a baixa (com comprovante ou com a
 * dupla validação do time de pós-venda), anexar o comprovante da competência, registrar o contato (ligação, WhatsApp
 * ou e-mail) e observações. Tudo fica no histórico: data da confirmação, quem conferiu e observação.
 */
const { contactScope, loadContact, audit, optionLabel, requireManager } = require('../core');
const { badRequest, notFound, clean, toNumber, toDateOnly, nowIso } = require('../util');
const { tx } = require('../db');
const { insertActivity } = require('./activities');

const PAY = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão de crédito', debito: 'Débito automático' };
const CHANNELS = { ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail' };
const STATUS = { pago: 'Pago', aguardando_validacao: 'Aguardando 2ª validação', em_atraso: 'Em atraso', vence_hoje: 'Vence hoje', a_vencer: 'A vencer', sem_vencimento: 'Sem dia de vencimento' };
const EVENTS = { baixa: 'Baixa registrada', validacao: 'Baixa validada (2ª conferência)', comprovante: 'Comprovante anexado', contato: 'Contato de cobrança', observacao: 'Observação', meio_pagamento: 'Meio de pagamento alterado', reabertura: 'Baixa desfeita' };

/** Data de hoje em Brasília (YYYY-MM-DD): o servidor pode estar em UTC. */
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const competenceOk = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''));
const pad = (n) => String(n).padStart(2, '0');

/** Vencimento da parcela na competência: o dia base do contrato (ou da 1ª parcela/adesão); meses curtos usam o último dia. */
function dueDateOf(k, competence) {
  const base = k.due_day || (k.first_due_date ? Number(String(k.first_due_date).slice(8, 10)) : null);
  if (!base) return null;
  const [y, m] = competence.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${competence}-${pad(Math.min(base, last))}`;
}

/** Meses ativos desde a adesão (ou da contratação). */
function activeMonths(k, today) {
  const start = String(k.adhesion_date || k.contracted_at || k.first_due_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = today.split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const addMonths = (competence, n) => {
  const [y, m] = competence.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
};

/** Parcela paga na competência: baixa do pós-venda ou lançamento pago no financeiro do cliente. */
function paidIn(db, contractId, competence) {
  const rec = db.prepare('SELECT * FROM installment_records WHERE contract_id = ? AND competence = ?').get(contractId, competence);
  const fin = db.prepare("SELECT status, paid_at FROM finance_entries WHERE contract_id = ? AND type = 'parcela' AND substr(due_date, 1, 7) = ? ORDER BY id DESC LIMIT 1").get(contractId, competence);
  return { rec, fin, paid: rec?.status === 'pago' || fin?.status === 'pago' };
}

/**
 * Competências anteriores ainda em aberto (vencidas e sem baixa): da parcela seguinte à 1ª (paga na venda) até o mês
 * anterior ao escolhido, olhando no máximo 12 meses para trás.
 */
function lateBefore(db, k, competence, today) {
  const first = String(k.first_due_date || k.adhesion_date || k.contracted_at || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(first)) return [];
  let start = k.first_due_date ? addMonths(first, 1) : first;
  const floor = addMonths(competence, -12);
  if (start < floor) start = floor;
  const out = [];
  for (let c = start; c < competence; c = addMonths(c, 1)) {
    const due = dueDateOf(k, c);
    if (!due || due >= today) continue;
    if (paidIn(db, k.id, c).paid) continue;
    out.push({ competence: c, due_date: due });
  }
  return out;
}

function decorate(db, k, competence, today) {
  // Parcela paga no financeiro do cliente (lançamento da mesma competência) também conta como paga
  const { rec, fin } = paidIn(db, k.id, competence);
  const due = dueDateOf(k, competence);
  let status;
  if (rec?.status === 'pago' || fin?.status === 'pago') status = 'pago';
  else if (rec?.status === 'aguardando_validacao') status = 'aguardando_validacao';
  else if (!due) status = 'sem_vencimento';
  else if (due < today) status = 'em_atraso';
  else if (due === today) status = 'vence_hoje';
  else status = 'a_vencer';
  const value = k.installment_value ?? k.installment_initial ?? null;
  const previous = lateBefore(db, k, competence, today);
  const lateCount = previous.length + (status === 'em_atraso' ? 1 : 0);
  return {
    ...k,
    competence,
    due_date: due,
    status,
    status_label: STATUS[status],
    // Inadimplente: a competência escolhida em atraso e/ou competências anteriores sem baixa
    late_before: previous,
    late_count: lateCount,
    late_total: value != null ? Math.round(lateCount * value * 100) / 100 : null,
    delinquent: lateCount > 0,
    days_late: status === 'em_atraso' ? daysBetween(due, today) : 0,
    days_to_due: due && ['a_vencer', 'vence_hoje'].includes(status) ? daysBetween(today, due) : null,
    active_months: activeMonths(k, today),
    installment: value,
    pay_method: k.payment_method || k.contact_pay_method || null,
    pay_label: PAY[k.payment_method || k.contact_pay_method] || null,
    category_label: optionLabel(db, 'categoria_credito', k.category) || k.category || null,
    record: rec ? { status: rec.status, paid_at: rec.paid_at, amount: rec.amount, first_at: rec.first_at, validated_at: rec.validated_at, attachment_id: rec.attachment_id, notes: rec.notes } : null,
    paid_via: rec?.status === 'pago' ? 'pos_venda' : fin?.status === 'pago' ? 'financeiro' : null,
  };
}

/** Painel de controle: cotas ativas na competência escolhida, com filtros e totais. */
function board(db, user, q = {}) {
  const sc = contactScope(db, user, 'c');
  const today = todayBr();
  const competence = competenceOk(q.competence) ? q.competence : today.slice(0, 7);
  const params = [...sc.params];
  let extra = '';
  if (q.q) {
    extra += ' AND (c.name LIKE ? OR c.code = ? OR k.code = ? OR k.group_code = ?)';
    params.push(`%${q.q}%`, String(q.q).toUpperCase(), String(q.q).toUpperCase(), String(q.q));
  }
  if (q.administrator) {
    extra += ' AND k.administrator = ?';
    params.push(q.administrator);
  }
  if (q.postsale_owner_id) {
    extra += ' AND COALESCE(c.postsale_owner_id, c.owner_id) = ?';
    params.push(Number(q.postsale_owner_id));
  }
  const contracts = db
    .prepare(`SELECT k.id, k.code, k.contact_id, k.administrator, k.category, k.group_code, k.quota_code, k.credit_value, k.installment_value, k.installment_initial,
      k.due_day, k.first_due_date, k.adhesion_date, k.contracted_at, k.payment_method, k.status AS contract_status,
      c.name AS contact_name, c.code AS contact_code, c.pay_method AS contact_pay_method, c.whatsapp, c.phone1, c.email,
      COALESCE(c.postsale_owner_id, c.owner_id) AS postsale_id, u.name AS postsale_name,
      (SELECT MAX(e.created_at) FROM installment_events e WHERE e.contract_id = k.id AND e.kind = 'contato') AS last_contact_at
      FROM contracts k JOIN contacts c ON c.id = k.contact_id LEFT JOIN users u ON u.id = COALESCE(c.postsale_owner_id, c.owner_id)
      WHERE ${sc.sql} AND COALESCE(k.status, 'ativo') NOT IN ('cancelado', 'quitado') AND c.merged_into_id IS NULL AND c.anonymized_at IS NULL${extra}
      ORDER BY c.name LIMIT 1000`)
    .all(...params);
  const all = contracts.map((k) => decorate(db, k, competence, today));
  let rows = all;
  if (q.status === 'em_atraso') rows = rows.filter((r) => r.delinquent);
  else if (q.status === 'pendente') rows = rows.filter((r) => r.status !== 'pago');
  else if (q.status) rows = rows.filter((r) => r.status === q.status);
  if (q.pay_method) rows = rows.filter((r) => r.pay_method === q.pay_method);
  const days = Number(q.due_in);
  if (Number.isFinite(days) && days > 0) rows = rows.filter((r) => r.days_to_due != null && r.days_to_due <= days);
  const num = (v) => (v === '' || v == null ? null : toNumber(v));
  const [imin, imax, cmin, cmax] = [num(q.installment_min), num(q.installment_max), num(q.credit_min), num(q.credit_max)];
  if (imin != null) rows = rows.filter((r) => (r.installment ?? 0) >= imin);
  if (imax != null) rows = rows.filter((r) => (r.installment ?? 0) <= imax);
  if (cmin != null) rows = rows.filter((r) => (r.credit_value ?? 0) >= cmin);
  if (cmax != null) rows = rows.filter((r) => (r.credit_value ?? 0) <= cmax);
  const order = { em_atraso: 0, aguardando_validacao: 1, vence_hoje: 2, a_vencer: 3, sem_vencimento: 4, pago: 5 };
  rows.sort((a, b) => Number(b.delinquent) - Number(a.delinquent) || order[a.status] - order[b.status] || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.contact_name.localeCompare(b.contact_name));
  const late = all.filter((r) => r.delinquent);
  const due = all.filter((r) => r.due_date && r.due_date <= today);
  return {
    competence,
    today,
    rows,
    options: { pay_methods: Object.entries(PAY).map(([value, label]) => ({ value, label })), channels: Object.entries(CHANNELS).map(([value, label]) => ({ value, label })), statuses: Object.entries(STATUS).map(([value, label]) => ({ value, label })) },
    administrators: [...new Set(all.map((r) => r.administrator).filter(Boolean))].sort(),
    summary: {
      cotas: all.length,
      em_atraso: late.length,
      valor_em_atraso: Math.round(late.reduce((t, r) => t + (r.late_total || 0), 0) * 100) / 100,
      parcelas_em_atraso: late.reduce((t, r) => t + r.late_count, 0),
      vence_7d: all.filter((r) => r.days_to_due != null && r.days_to_due <= 7).length,
      aguardando_validacao: all.filter((r) => r.status === 'aguardando_validacao').length,
      pagas: all.filter((r) => r.status === 'pago').length,
      adimplencia: due.length ? Math.round((due.filter((r) => r.status === 'pago').length / due.length) * 100) : null,
    },
  };
}

function loadContract(db, user, contractId, write) {
  const k = db.prepare('SELECT * FROM contracts WHERE id = ?').get(Number(contractId));
  if (!k) throw notFound('Cota não encontrada.');
  const c = loadContact(db, user, k.contact_id, { write });
  return { k, c };
}

function receipt(db, user, c, k, competence, file) {
  if (!file || !file.content_base64) return null;
  return require('./record').insertAttachment(db, c.id, { filename: file.filename, content_base64: file.content_base64, mime: file.mime, doc_type: 'comprovante_parcela', contract_id: k.id, notes: `Comprovante da parcela ${competence.split('-').reverse().join('/')} — ${k.code}` }, { userId: user.id });
}

/** Marca a parcela do financeiro do cliente da mesma competência como paga (quando existir). */
function syncFinance(db, user, k, competence, paidAt, method) {
  const e = db.prepare("SELECT id FROM finance_entries WHERE contract_id = ? AND type = 'parcela' AND substr(due_date, 1, 7) = ? AND status = 'a_vencer' ORDER BY id LIMIT 1").get(k.id, competence);
  if (e) db.prepare("UPDATE finance_entries SET status = 'pago', paid_at = ?, payment_method = COALESCE(payment_method, ?), updated_at = ? WHERE id = ?").run(paidAt, method ?? null, nowIso(), e.id);
}

/**
 * Ações do menu da cota: baixa (com comprovante = paga; sem comprovante = aguarda a 2ª validação de outra pessoa do
 * time), validação, comprovante da competência, contato de cobrança, observação, meio de pagamento e reabertura.
 */
function action(db, user, contractId, data = {}) {
  const { k, c } = loadContract(db, user, contractId, true);
  const act = clean(data.action);
  if (!EVENTS[act]) throw badRequest('Ação inválida.');
  const competence = competenceOk(data.competence) ? data.competence : todayBr().slice(0, 7);
  const notes = clean(data.notes);
  if (notes && notes.length > 2000) throw badRequest('Observação: use até 2.000 caracteres.');
  const now = nowIso();
  const label = `parcela ${competence.split('-').reverse().join('/')} da cota ${k.code}`;
  return tx(db, () => {
    const rec = db.prepare('SELECT * FROM installment_records WHERE contract_id = ? AND competence = ?').get(k.id, competence);
    const event = (kind, extra = {}) => db.prepare('INSERT INTO installment_events (contract_id, contact_id, competence, kind, channel, notes, attachment_id, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(k.id, c.id, competence, kind, extra.channel ?? null, extra.notes ?? notes ?? null, extra.attachment_id ?? null, user.id, now);
    let result = {};
    if (act === 'baixa') {
      if (rec?.status === 'pago') throw badRequest('Esta parcela já está paga.');
      const paidAt = toDateOnly(data.paid_at) || todayBr();
      if (paidAt > todayBr()) throw badRequest('A data do pagamento não pode estar no futuro.');
      const amount = data.amount === '' || data.amount == null ? k.installment_value ?? k.installment_initial ?? null : toNumber(data.amount);
      if (amount != null && (!Number.isFinite(amount) || amount <= 0)) throw badRequest('Valor pago inválido.');
      const att = receipt(db, user, c, k, competence, data.receipt);
      // Com comprovante, a baixa vale na hora; sem comprovante, precisa da conferência de outra pessoa do time
      const status = att ? 'pago' : 'aguardando_validacao';
      if (rec) {
        db.prepare('UPDATE installment_records SET status = ?, amount = ?, paid_at = ?, attachment_id = COALESCE(?, attachment_id), first_by = ?, first_at = ?, validated_by = ?, validated_at = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?')
          .run(status, amount, paidAt, att, user.id, now, att ? user.id : null, att ? now : null, notes ?? null, now, rec.id);
      } else {
        db.prepare('INSERT INTO installment_records (contract_id, contact_id, competence, status, amount, paid_at, attachment_id, first_by, first_at, validated_by, validated_at, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(k.id, c.id, competence, status, amount, paidAt, att, user.id, now, att ? user.id : null, att ? now : null, notes ?? null, now, now);
      }
      event('baixa', { attachment_id: att });
      if (status === 'pago') syncFinance(db, user, k, competence, paidAt, k.payment_method);
      insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Baixa da ${label}${att ? ' com comprovante' : ' sem comprovante (aguarda a 2ª validação do time)'}.`, user_id: user.id });
      result = { status };
    } else if (act === 'validacao') {
      if (!rec || rec.status !== 'aguardando_validacao') throw badRequest('Não há baixa aguardando validação nesta competência.');
      if (rec.first_by === user.id) throw badRequest('A 2ª validação precisa ser feita por outra pessoa do time de pós-venda.');
      db.prepare("UPDATE installment_records SET status = 'pago', validated_by = ?, validated_at = ?, updated_at = ? WHERE id = ?").run(user.id, now, now, rec.id);
      event('validacao');
      syncFinance(db, user, k, competence, rec.paid_at || todayBr(), k.payment_method);
      insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Baixa da ${label} validada por ${user.name} (dupla conferência).`, user_id: user.id });
      result = { status: 'pago' };
    } else if (act === 'comprovante') {
      const att = receipt(db, user, c, k, competence, data.receipt);
      if (!att) throw badRequest('Escolha o arquivo do comprovante.');
      if (rec) {
        const paid = rec.status === 'aguardando_validacao';
        db.prepare(`UPDATE installment_records SET attachment_id = ?, ${paid ? "status = 'pago', validated_by = ?, validated_at = ?," : ''} updated_at = ? WHERE id = ?`).run(...(paid ? [att, user.id, now, now, rec.id] : [att, now, rec.id]));
        if (paid) syncFinance(db, user, k, competence, rec.paid_at || todayBr(), k.payment_method);
        result = { status: paid ? 'pago' : rec.status };
      }
      event('comprovante', { attachment_id: att });
      insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Comprovante anexado à ${label}.`, user_id: user.id });
    } else if (act === 'contato') {
      const ch = clean(data.channel);
      if (!CHANNELS[ch]) throw badRequest('Escolha o meio de contato: ligação, WhatsApp ou e-mail.');
      if (!notes) throw badRequest('Descreva o contato: o que foi falado e combinado com o cliente.');
      event('contato', { channel: ch });
      insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Contato de cobrança (${CHANNELS[ch]}) sobre a ${label}: ${notes}`, user_id: user.id });
    } else if (act === 'observacao') {
      if (!notes) throw badRequest('Escreva a observação.');
      event('observacao');
    } else if (act === 'meio_pagamento') {
      const m = clean(data.pay_method);
      if (m && !PAY[m]) throw badRequest('Meio de pagamento inválido.');
      db.prepare('UPDATE contracts SET payment_method = ?, updated_at = ? WHERE id = ?').run(m ?? null, now, k.id);
      event('meio_pagamento', { notes: `${PAY[k.payment_method] || 'não informado'} → ${PAY[m] || 'não informado'}${notes ? `. ${notes}` : ''}` });
    } else if (act === 'reabertura') {
      requireManager(user);
      if (!rec) throw badRequest('Não há baixa registrada nesta competência.');
      if (!notes) throw badRequest('Informe o motivo para desfazer a baixa.');
      db.prepare('DELETE FROM installment_records WHERE id = ?').run(rec.id);
      event('reabertura');
      insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Baixa da ${label} desfeita por ${user.name}: ${notes}`, user_id: user.id });
      result = { status: 'reaberta' };
    }
    audit(db, user, 'installment', k.id, act, { competencia: competence, ...result }, c.id);
    return { ok: true, ...result };
  });
}

/** Histórico da cota: cada ação com data, hora, quem fez, canal, observação e comprovante; e as baixas por competência. */
function history(db, user, contractId) {
  const { k, c } = loadContract(db, user, contractId, false);
  const events = db
    .prepare(`SELECT e.*, u.name AS user_name, a.filename AS attachment_name FROM installment_events e LEFT JOIN users u ON u.id = e.user_id
      LEFT JOIN attachments a ON a.id = e.attachment_id WHERE e.contract_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 300`)
    .all(k.id)
    .map((e) => ({ ...e, kind_label: EVENTS[e.kind] || e.kind, channel_label: CHANNELS[e.channel] || null }));
  const records = db
    .prepare(`SELECT r.*, f.name AS first_by_name, v.name AS validated_by_name, a.filename AS attachment_name FROM installment_records r
      LEFT JOIN users f ON f.id = r.first_by LEFT JOIN users v ON v.id = r.validated_by LEFT JOIN attachments a ON a.id = r.attachment_id
      WHERE r.contract_id = ? ORDER BY r.competence DESC`)
    .all(k.id);
  return { contract: { id: k.id, code: k.code, group_code: k.group_code, quota_code: k.quota_code, administrator: k.administrator, contact_id: c.id, contact_name: c.name, payment_method: k.payment_method }, events, records };
}

module.exports = { board, action, history, PAY, CHANNELS, STATUS, todayBr, dueDateOf, activeMonths };
