'use strict';
/**
 * Indicações (pós-venda): a coleta só é liberada para o cliente com a régua em dia — onboarding, estratégia e pesquisa
 * concluídos (bolinhas: sem cor = não realizada, amarela = em andamento, verde = concluída) — e satisfação acima do
 * mínimo (NPS e score dos pilares). A coleta é feita exclusivamente pelo WhatsApp: o CRM gera a mensagem com o nome do
 * cliente e um link onde ele cadastra várias indicações de uma vez (nome, telefone, e-mail, grau de proximidade, onde
 * conhece, aviso prévio e melhor forma de contato). As indicações entram na aba Recomendações do cliente.
 */
const { loadContact, audit, isManager } = require('../core');
const { badRequest, notFound, clean, nowIso, randomToken, sha256, normalizePhone, normalizeEmail, isValidEmail, HttpError } = require('../util');
const { tx, getSetting } = require('../db');
const { insertActivity } = require('./activities');

const STATUS = { nao_iniciada: 'Não iniciada', link_enviado: 'Link enviado', respondido: 'Respondido', sem_retorno: 'Sem retorno', concluida: 'Concluída' };
const BEST_CONTACT = { whatsapp: 'WhatsApp', ligacao: 'Ligação', email: 'E-mail' };
const MAX_PER_SEND = 10;
const MAX_PER_LINK = 50;

/** Bolinha da etapa: verde (concluída), amarela (em andamento) ou sem cor (não realizada). */
function dots(row) {
  const by = Object.fromEntries(row.checklist.map((i) => [i.item, i]));
  const done = (k) => !!by[k]?.done_at;
  const stage = row.stage;
  const onboarding = done('onboarding') && done('acesso_cliente') ? 'verde' : done('onboarding') || done('acesso_cliente') || ['onboarding', 'acesso_cliente'].includes(stage) ? 'amarela' : 'sem';
  const estrategia = done('estrategia_lance') && !row.without_strategy ? 'verde' : done('estrategia_lance') || (row.cartas && row.without_strategy < row.cartas) || stage === 'estrategia_lance' ? 'amarela' : 'sem';
  const pesquisa = done('nps') && !by.nps?.skipped ? 'verde' : row.nps_pending || stage === 'nps' ? 'amarela' : 'sem';
  return { onboarding, estrategia, pesquisa };
}

function board(db, user, q = {}) {
  const ps = require('./postsale');
  const rule = ps.referralRule(db);
  const ov = ps.overview(db, user, { status: '', q: q.q, postsale_owner_id: q.postsale_owner_id });
  const received = db.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS last_at FROM referrals WHERE contact_id = ? AND via = 'link' AND removed_at IS NULL");
  const contact = db.prepare('SELECT referral_status, referral_status_at, referral_link_sent_at, referral_link_expires_at, referral_token FROM contacts WHERE id = ?');
  const all = ov.rows.map((r) => {
    const d = dots(r);
    const nps = ps.lastNps(db, r.id, r.started_at);
    const satisfied = ps.npsAllows(nps, rule);
    const reasons = [];
    if (d.onboarding !== 'verde') reasons.push('onboarding');
    if (d.estrategia !== 'verde') reasons.push('estratégia');
    if (d.pesquisa !== 'verde') reasons.push('pesquisa');
    else if (!satisfied) reasons.push(`satisfação abaixo do mínimo (NPS ${rule.minNps}+ e ${rule.minScore}% nos pilares)`);
    const k = contact.get(r.id);
    const rec = received.get(r.id);
    const linkActive = !!(k.referral_token && k.referral_link_expires_at && k.referral_link_expires_at > nowIso());
    return {
      id: r.id, code: r.code, name: r.name, kind: r.kind, whatsapp: r.whatsapp || r.phone1 || null, postsale_name: r.postsale_name,
      segment: null,
      credit_total: r.credit_total,
      dots: d,
      nps_score: nps?.score ?? null,
      pillar_score: nps?.pillar_score ?? null,
      apto: reasons.length === 0,
      motivo: reasons.length ? `Falta: ${reasons.join(', ')}` : null,
      status: k.referral_status || 'nao_iniciada',
      status_label: STATUS[k.referral_status || 'nao_iniciada'],
      status_at: k.referral_status_at,
      link_sent_at: k.referral_link_sent_at,
      link_active: linkActive,
      received: rec.n,
      received_at: rec.last_at,
    };
  });
  // Segmento: o da carta de maior crédito do cliente
  const seg = db.prepare("SELECT category FROM contracts WHERE contact_id = ? AND COALESCE(status, '') <> 'cancelado' ORDER BY credit_value DESC LIMIT 1");
  for (const r of all) r.segment = seg.get(r.id)?.category || null;
  let rows = all;
  for (const k of ['onboarding', 'estrategia', 'pesquisa']) if (q[k]) rows = rows.filter((r) => r.dots[k] === q[k]);
  if (q.status) rows = rows.filter((r) => r.status === q.status);
  if (q.apto === '1') rows = rows.filter((r) => r.apto);
  if (q.apto === '0') rows = rows.filter((r) => !r.apto);
  return {
    rows,
    rule,
    statuses: Object.entries(STATUS).map(([value, label]) => ({ value, label })),
    summary: {
      clientes: all.length,
      aptos: all.filter((r) => r.apto).length,
      links_enviados: all.filter((r) => r.status === 'link_enviado').length,
      respondidos: all.filter((r) => ['respondido', 'concluida'].includes(r.status)).length,
      indicacoes: all.reduce((t, r) => t + r.received, 0),
    },
  };
}

/** Mensagem do WhatsApp com o nome do cliente e o link de indicações (a página monta o endereço completo). */
function message(db, c, url) {
  const first = String((c.kind === 'PJ' ? c.contact_name || c.trade_name || c.name : c.name) || '').trim().split(/\s+/)[0] || '';
  const company = getSetting(db, 'company_name') || 'Vero Consórcios';
  return `Olá, ${first}! Aqui é da ${company}. Que bom ter você com a gente e saber que a sua experiência até aqui está sendo positiva. 😊\n\n`
    + 'Se você conhece alguém que também quer conquistar um imóvel, um carro ou organizar o patrimônio com planejamento, pode indicar pelo link abaixo. '
    + 'Leva menos de 1 minuto, você indica quantas pessoas quiser e a gente cuida de cada uma com o mesmo cuidado que tivemos com você:\n\n'
    + `${url}\n\nObrigado pela confiança!`;
}

/**
 * Gera (ou reaproveita) o link de indicações do cliente e a mensagem do WhatsApp. Só para cliente apto; o líder ou o
 * administrador podem liberar com justificativa.
 */
function createLink(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at || c.active === 0) throw badRequest('Cadastro inativo ou anonimizado.');
  const row = board(db, user, {}).rows.find((r) => r.id === c.id);
  if (!row) throw badRequest('Este cliente não está no pós-venda.');
  const force = data.force === true || data.force === 'true';
  if (!row.apto) {
    if (!force) throw badRequest(`Cliente ainda não está apto para a coleta de indicações. ${row.motivo}.`, { motivo: row.motivo });
    if (!isManager(user)) throw new HttpError(403, 'Só o líder ou o administrador podem liberar a coleta antes da régua concluída.');
    if (!clean(data.reason)) throw badRequest('Informe a justificativa para liberar a coleta.');
  }
  const now = nowIso();
  let token = c.referral_token && c.referral_link_expires_at > now ? c.referral_token : null;
  return tx(db, () => {
    if (!token) {
      token = randomToken(24);
      const days = Number(getSetting(db, 'referral_link_days')) || 30;
      db.prepare('UPDATE contacts SET referral_token = ?, referral_token_hash = ?, referral_link_expires_at = ? WHERE id = ?').run(token, sha256(token), new Date(Date.now() + days * 86400000).toISOString(), c.id);
    }
    const status = ['respondido', 'concluida'].includes(c.referral_status) ? c.referral_status : 'link_enviado';
    db.prepare('UPDATE contacts SET referral_status = ?, referral_status_at = ?, referral_link_sent_at = ? WHERE id = ?').run(status, now, now, c.id);
    insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Link de indicações enviado pelo WhatsApp por ${user.name}${!row.apto ? ` (liberado antes da régua: ${clean(data.reason)})` : ''}.`, user_id: user.id });
    audit(db, user, 'contact', c.id, 'link_indicacoes', { liberado: !row.apto, motivo: clean(data.reason) || null }, c.id);
    return { token, path: `indicar/${token}`, message: message(db, c, '{link}'), whatsapp: String(c.whatsapp || c.phone1 || '').replace(/\D/g, '') };
  });
}

function setStatus(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  const st = clean(data.status);
  if (!STATUS[st]) throw badRequest('Status da coleta inválido.');
  const now = nowIso();
  db.prepare('UPDATE contacts SET referral_status = ?, referral_status_at = ? WHERE id = ?').run(st, now, c.id);
  insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Coleta de indicações: ${STATUS[st]}${clean(data.notes) ? `. ${clean(data.notes)}` : ''}.`, user_id: user.id });
  audit(db, user, 'contact', c.id, 'status_indicacoes', { status: st }, c.id);
  if (st === 'concluida') require('./record').markPostSale(db, user.id, c.id, 'indicacao', 'Coleta de indicações concluída.');
}

function resolve(db, token) {
  if (!token || typeof token !== 'string') throw new HttpError(401, 'Link inválido.');
  const c = db.prepare('SELECT * FROM contacts WHERE referral_token_hash = ?').get(sha256(token));
  if (!c || c.anonymized_at || c.merged_into_id) throw new HttpError(401, 'Link inválido.');
  if (!c.referral_link_expires_at || c.referral_link_expires_at <= nowIso()) throw new HttpError(410, 'Este link expirou. Peça um novo ao seu especialista.');
  return c;
}

const lists = (db, list) => db.prepare('SELECT value, label FROM options WHERE list = ? AND active = 1 ORDER BY position').all(list);

function publicForm(db, token) {
  const c = resolve(db, token);
  const owner = c.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(c.owner_id) : null;
  const sent = db.prepare("SELECT COUNT(*) AS n FROM referrals WHERE contact_id = ? AND via = 'link'").get(c.id).n;
  return {
    first_name: String((c.kind === 'PJ' ? c.contact_name || c.trade_name || c.name : c.name) || '').trim().split(/\s+/)[0],
    company: getSetting(db, 'company_name') || '',
    consultant: owner?.name || null,
    max_per_send: MAX_PER_SEND,
    remaining: Math.max(0, MAX_PER_LINK - sent),
    sent,
    proximity: lists(db, 'proximidade_indicacao'),
    known_from: lists(db, 'onde_conhece_indicacao'),
    best_contact: Object.entries(BEST_CONTACT).map(([value, label]) => ({ value, label })),
    expires_at: c.referral_link_expires_at,
  };
}

/** O cliente envia as indicações: cada uma vira uma linha na aba Recomendações; o especialista é avisado. */
function publicSubmit(db, token, body = {}) {
  const c = resolve(db, token);
  if (body.consent !== true && body.consent !== 'true') throw badRequest('Confirme que as pessoas indicadas podem ser contatadas pela nossa equipe.');
  const rows = (Array.isArray(body.rows) ? body.rows : []).filter((r) => r && Object.values(r).some((v) => String(v ?? '').trim()));
  if (!rows.length) throw badRequest('Informe pelo menos uma indicação.');
  if (rows.length > MAX_PER_SEND) throw badRequest(`Envie até ${MAX_PER_SEND} indicações por vez.`);
  const sent = db.prepare("SELECT COUNT(*) AS n FROM referrals WHERE contact_id = ? AND via = 'link'").get(c.id).n;
  if (sent + rows.length > MAX_PER_LINK) throw badRequest('Limite de indicações por link atingido. Fale com seu especialista.');
  const prox = new Set(lists(db, 'proximidade_indicacao').map((o) => o.value));
  const known = new Set(lists(db, 'onde_conhece_indicacao').map((o) => o.value));
  const clean2 = rows.map((r, i) => {
    const n = i + 1;
    const name = clean(r.name);
    if (!name || name.length < 3) throw badRequest(`Indicação ${n}: informe o nome completo.`);
    const phone = clean(r.phone);
    if (!phone || !normalizePhone(phone)) throw badRequest(`Indicação ${n}: informe um telefone válido com DDD.`);
    const email = clean(r.email);
    if (email && !isValidEmail(normalizeEmail(email) || '')) throw badRequest(`Indicação ${n}: e-mail inválido.`);
    const proximity = clean(r.proximity);
    if (!proximity || !prox.has(proximity)) throw badRequest(`Indicação ${n}: escolha o grau de proximidade.`);
    const from = clean(r.known_from);
    if (!from || !known.has(from)) throw badRequest(`Indicação ${n}: diga de onde você conhece.`);
    if (!['sim', 'nao'].includes(r.prior_notice)) throw badRequest(`Indicação ${n}: diga se você já avisou a pessoa.`);
    const best = clean(r.best_contact);
    if (!BEST_CONTACT[best]) throw badRequest(`Indicação ${n}: escolha a melhor forma de contato.`);
    if (best === 'email' && !email) throw badRequest(`Indicação ${n}: para contato por e-mail, informe o e-mail.`);
    return { name: name.slice(0, 120), phone, email: email ? normalizeEmail(email) : null, proximity, known_from: from, prior_notice: r.prior_notice === 'sim' ? 1 : 0, best_contact: best };
  });
  const now = nowIso();
  const labelOf = (list, v) => lists(db, list).find((o) => o.value === v)?.label || v;
  return tx(db, () => {
    let pos = db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM referrals WHERE contact_id = ?').get(c.id).p;
    for (const r of clean2) {
      const notes = `Pelo link de indicações · ${labelOf('proximidade_indicacao', r.proximity)} · conhece de: ${labelOf('onde_conhece_indicacao', r.known_from)} · ${r.prior_notice ? 'já avisado pelo cliente' : 'ainda não foi avisado'} · prefere ${BEST_CONTACT[r.best_contact]}`;
      db.prepare(`INSERT INTO referrals (contact_id, name, phone, whatsapp, email, recommended_by, notes, source, position, via, proximity, known_from, prior_notice, best_contact, consent_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, 'link', ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.id, r.name, r.phone, r.best_contact === 'whatsapp' ? r.phone : null, r.email, c.name, notes, ++pos, r.proximity, r.known_from, r.prior_notice, r.best_contact, now, now, now);
    }
    db.prepare("UPDATE contacts SET referral_status = 'respondido', referral_status_at = ? WHERE id = ?").run(now, c.id);
    insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `O cliente enviou ${clean2.length} indicação(ões) pelo link: ${clean2.map((r) => r.name).join(', ')}.`, source: 'cliente' });
    audit(db, null, 'contact', c.id, 'indicacoes_recebidas', { quantidade: clean2.length }, c.id);
    const responsible = c.postsale_owner_id || c.owner_id;
    require('./sales').addTask(db, { contact_id: c.id, type: 'pos_venda', priority: 'alta', assigned_to: responsible, title: `Cadastrar as indicações de ${c.name} (${clean2.length})`, notes: 'Abra a aba Recomendações do cliente e cadastre cada indicação como lead (botão +).', due_at: new Date(Date.now() + 86400000).toISOString() });
    require('./notifications').notify(db, [responsible, c.owner_id], { kind: 'indicacao', level: 'ok', title: `${c.name} enviou ${clean2.length} indicação(ões)`, body: clean2.map((r) => r.name).join(', ').slice(0, 200), link: `#/posvenda?aba=indicacoes&cliente=${c.id}` });
    return { ok: true, received: clean2.length };
  });
}

module.exports = { board, createLink, setStatus, publicForm, publicSubmit, STATUS, dots };
