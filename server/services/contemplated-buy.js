'use strict';
/**
 * Compras de cartas contempladas (Contemplada › Compras): a Vero compra cotas contempladas de quem quer vender.
 * Fica separado das propostas de venda.
 * - Entrada manual (equipe) ou pela LP de compra. A da LP fica "aguardando aprovação": o aprovador recebe um e-mail com
 *   Aprovar e Recusar. Só depois de aprovada a compra entra no painel (sem aprovação, nada cai no CRM).
 * - Leitor de extrato: o extrato da cota (PDF ou foto) é lido pela IA do CRM, ou o texto colado é lido por padrões,
 *   e preenche os dados da cota. Sem dados pessoais.
 * - Proposta de compra por link (sem PDF): a oferta, a validade e como funciona a compra; o vendedor aceita on-line.
 */
const { getSetting, tx, nextCode } = require('../db');
const { nowIso, badRequest, notFound, forbidden, HttpError, clean, toNumber, normalizePhone, normalizeEmail, isValidEmail, randomToken, sha256, safeEqual } = require('../util');
const { audit } = require('../core');
const perms = require('../permissions');
const cont = require('./contemplated');

const STATUS = {
  pendente: 'Aguardando aprovação', recusada: 'Recusada', em_analise: 'Em análise', proposta: 'Proposta enviada', negociacao: 'Em negociação',
  comprada: 'Comprada', perdida: 'Perdida',
};
const FLOW = ['em_analise', 'proposta', 'negociacao', 'comprada', 'perdida'];
const STEPS = [
  ['Análise do extrato e da cota', 'Conferimos o extrato, a situação do grupo e da cota na administradora.'],
  ['Proposta e aceite', 'Você recebe a nossa oferta por este link e aceita on-line. Um especialista da Vero fala com você para combinar os próximos passos.'],
  ['Transferência da cota', 'A cessão da cota é formalizada na administradora, com a documentação das duas partes.'],
  ['Pagamento', 'O valor combinado é pago a você conforme as condições da proposta, com a transferência formalizada na administradora.'],
];
const MIMES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_FILE = 3 * 1024 * 1024;
const APPROVAL_DAYS = 15;
// Dados da LP de venda além da carta (situação, origem, contato), só com valores conhecidos: o texto livre do formulário não
// vai para o e-mail do vendedor nem para o grupo do WhatsApp
const SITUACOES = { contemplada: 'Contemplada', em_andamento: 'Em andamento', cancelada: 'Cancelada', nao_informada: 'Não informada (a triagem confirma pelo extrato)' };
const ORIGENS = { propria: 'Carta própria', intermediacao: 'Intermediação' };
const CONTATOS = { whatsapp: 'WhatsApp', 'ligação': 'ligação', ligacao: 'ligação', 'e-mail': 'e-mail', email: 'e-mail' };
const HORARIOS = { 'manhã': 'pela manhã', manha: 'pela manhã', tarde: 'à tarde', noite: 'à noite' };
// Confirmações para o mesmo e-mail em 24 horas: o formulário é público, então o CRM não vira um disparador de e-mails a terceiros
const CONFIRM_MAX = 3;

const requireBuy = (user) => perms.requireModule(user, 'contemplada_compras');
const parseJson = (v, d) => {
  if (v == null || v === '') return d;
  try {
    return JSON.parse(v);
  } catch {
    return d;
  }
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
/** Primeiro nome para mensagens fora do CRM: só letras (um "nome" com link ou e-mail vira saudação sem nome). */
const safeFirstName = (n) => {
  const f = firstName(n);
  return /^\p{L}[\p{L}'’-]{0,29}$/u.test(f) ? f : '';
};
const oneLine = (v, max = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Nome digitado no formulário só se for texto simples (letras e espaços, até 40 caracteres: sem telefone, link nem e-mail). */
const plainName = (v) => {
  const t = oneLine(v, 40);
  return /^\p{L}[\p{L} &'’-]{1,39}$/u.test(t) ? t : null;
};
/** Valor de UTM ou da origem para o WhatsApp: só letras, números, "_" e "-" (o WhatsApp transforma "site.com" em link). */
const slug = (v, max = 40) => String(v ?? '').trim().replace(/[^\w-]+/g, '').slice(0, max) || null;
const loose = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return require('./contemplated-collect').parseMoney(v);
};

/* ------------------------- Dados da compra ------------------------- */

/** Arquivo do extrato (PDF ou imagem, até 3 MB), conferindo o conteúdo pelo começo do arquivo. */
function fileInput(f) {
  if (!f || typeof f !== 'object') throw badRequest('Arquivo do extrato inválido.');
  let b64 = String(f.base64 || f.data || '');
  const m = /^data:([^;,]+);base64,([\s\S]*)$/.exec(b64);
  const mime = String(f.tipo || f.type || f.mime || (m && m[1]) || '').toLowerCase();
  if (m) b64 = m[2];
  b64 = b64.replace(/\s+/g, '');
  if (!MIMES[mime]) throw badRequest('Extrato: envie um PDF ou uma foto (JPG, PNG ou WEBP).');
  if (!b64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw badRequest('Extrato: arquivo inválido.');
  const size = Math.floor((b64.length * 3) / 4);
  if (size > MAX_FILE) throw badRequest('Extrato: o arquivo passa de 3 MB. Envie uma versão menor (ou uma foto).');
  const head = Buffer.from(b64.slice(0, 16), 'base64');
  const ok = mime === 'application/pdf' ? head.subarray(0, 4).toString('latin1') === '%PDF'
    : mime === 'image/png' ? head[0] === 0x89 && head[1] === 0x50
      : mime === 'image/jpeg' ? head[0] === 0xff && head[1] === 0xd8
        : head.subarray(0, 4).toString('latin1') === 'RIFF';
  if (!ok) throw badRequest('Extrato: o conteúdo do arquivo não corresponde ao tipo informado.');
  const name = (clean(f.nome || f.name) || `extrato.${MIMES[mime]}`).replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);
  return { name, mime, base64: b64, size };
}

const NUM_FIELDS = [['credit', 'crédito'], ['installment', 'parcela'], ['balance', 'saldo devedor'], ['paid_amount', 'valor pago'], ['asking_price', 'valor pedido'], ['offered_price', 'valor da oferta']];

/** Campos da compra (tela ou LP). lenient: valores da LP com texto livre viram número quando possível. */
function purchaseInput(db, data, before = null, { lenient = false } = {}) {
  const o = {};
  if (data.seller_name !== undefined) o.seller_name = clean(data.seller_name)?.slice(0, 120) || null;
  if (data.seller_phone !== undefined) {
    const raw = clean(data.seller_phone);
    o.seller_phone = raw ? normalizePhone(raw) || (lenient ? null : (() => { throw badRequest('Telefone do vendedor inválido.'); })()) : null;
  }
  if (data.seller_email !== undefined) {
    const e = clean(data.seller_email) ? normalizeEmail(data.seller_email) : null;
    if (clean(data.seller_email) && (!e || !isValidEmail(e))) {
      if (!lenient) throw badRequest('E-mail do vendedor inválido.');
    }
    o.seller_email = e && isValidEmail(e) ? e : null;
  }
  if (data.administrator_id !== undefined && data.administrator_id !== null && data.administrator_id !== '') {
    const a = db.prepare('SELECT id, name FROM administrators WHERE id = ?').get(Number(data.administrator_id));
    if (!a) throw badRequest('Administradora não encontrada.');
    o.administrator_id = a.id;
    o.administrator_name = a.name;
  } else if (data.administrator_name !== undefined) {
    o.administrator_name = clean(data.administrator_name)?.slice(0, 80) || null;
    o.administrator_id = o.administrator_name ? cont.matchAdministrator(db, o.administrator_name)?.id ?? null : null;
  }
  if (data.segment !== undefined) {
    const seg = data.segment ? (cont.SEGMENTS[data.segment] ? data.segment : require('./contemplated-collect').parseSegment(data.segment)) : null;
    if (data.segment && !seg && !lenient) throw badRequest('Segmento inválido.');
    o.segment = seg || null;
  }
  for (const f of ['group_code', 'quota']) if (data[f] !== undefined) o[f] = clean(data[f])?.slice(0, 30) || null;
  if (data.notes !== undefined) o.notes = clean(data.notes)?.slice(0, 3000) || null;
  if (data.contemplated !== undefined) o.contemplated = data.contemplated === false || data.contemplated === 'false' || data.contemplated === 0 || data.contemplated === 'nao' ? 0 : 1;
  for (const [f, label] of NUM_FIELDS) {
    if (data[f] === undefined) continue;
    let v;
    if (lenient) v = loose(data[f]);
    else v = data[f] === '' || data[f] === null ? null : toNumber(data[f]);
    if (v != null && (v < 0 || v > 1e9)) throw badRequest(`Valor de ${label} inválido.`);
    o[f] = v;
  }
  for (const [f, label] of [['paid_installments', 'parcelas pagas'], ['remaining_installments', 'parcelas restantes']]) {
    if (data[f] === undefined) continue;
    const v = data[f] === '' || data[f] === null ? null : lenient ? (String(data[f]).match(/\d{1,3}/) ? Number(String(data[f]).match(/\d{1,3}/)[0]) : null) : toNumber(data[f]);
    if (v != null && (!Number.isInteger(v) || v < 0 || v > 600)) throw badRequest(`Número de ${label} inválido.`);
    o[f] = v;
  }
  if (data.offer_valid_until !== undefined) {
    const d = clean(data.offer_valid_until);
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw badRequest('Validade da oferta: use uma data.');
    o.offer_valid_until = d || null;
  }
  if (data.owner_id !== undefined) {
    const id = data.owner_id ? Number(data.owner_id) : null;
    if (id && !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id)) throw badRequest('Responsável não encontrado.');
    o.owner_id = id;
  }
  if (data.contact_id !== undefined) {
    const id = data.contact_id ? Number(data.contact_id) : null;
    if (id && !db.prepare('SELECT 1 FROM contacts WHERE id = ?').get(id)) throw badRequest('Cadastro não encontrado.');
    o.contact_id = id;
  }
  const m = { ...(before || {}), ...o };
  if (!m.seller_name || m.seller_name.length < 3) throw badRequest('Informe o nome do vendedor.');
  return o;
}

function event(db, purchaseId, kind, note, userId = null) {
  db.prepare('INSERT INTO cont_purchase_events (purchase_id, kind, note, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(purchaseId, kind, note || null, userId, nowIso());
}

const LIST_COLS = `p.id, p.code, p.origin, p.status, p.seller_name, p.seller_phone, p.seller_email, p.administrator_name, p.administrator_id, p.segment, p.group_code,
  p.quota, p.contemplated, p.credit, p.paid_installments, p.remaining_installments, p.installment, p.balance, p.paid_amount, p.asking_price, p.offered_price,
  p.offer_valid_until, p.public_token, p.link_views, p.link_opened_at, p.accepted_at, p.owner_id, p.contact_id, p.created_at, p.updated_at,
  p.decided_at, p.decided_via, p.decline_reason, p.extract_name, CASE WHEN p.extract_file IS NULL THEN 0 ELSE 1 END AS has_extract, u.name AS owner_name`;

const approverEmails = (db) => {
  const cfg = cont.config(db);
  const list = (cfg.aprovadores || []).filter(isValidEmail);
  return list.length ? list : db.prepare("SELECT email FROM users WHERE role = 'admin' AND active = 1").all().map((r) => r.email).filter(Boolean);
};
const canApprove = (db, user) => user.role === 'admin' || approverEmails(db).map((e) => e.toLowerCase()).includes(String(user.email || '').toLowerCase());

/** Painel de compras: funil (em análise → proposta → negociação → comprada/perdida) e, para quem aprova, as da LP aguardando. */
function list(db, user, q = {}) {
  requireBuy(user);
  const approver = canApprove(db, user);
  const where = [];
  const args = [];
  if (q.status === 'pendente' || q.status === 'recusada') {
    if (!approver) throw forbidden('Só quem aprova as compras vê as que aguardam aprovação.');
    where.push('p.status = ?');
    args.push(q.status);
  } else if (q.status && STATUS[q.status]) {
    where.push('p.status = ?');
    args.push(q.status);
  } else where.push("p.status NOT IN ('pendente','recusada')");
  if (q.origem === 'lp' || q.origem === 'manual') {
    where.push('p.origin = ?');
    args.push(q.origem);
  }
  const text = clean(q.q);
  if (text) {
    where.push('(LOWER(p.seller_name) LIKE ? OR LOWER(p.code) LIKE ? OR LOWER(COALESCE(p.administrator_name, \'\')) LIKE ? OR COALESCE(p.group_code, \'\') LIKE ?)');
    const like = `%${text.toLowerCase()}%`;
    args.push(like, like, like, like);
  }
  const rows = db.prepare(`SELECT ${LIST_COLS} FROM cont_purchases p LEFT JOIN users u ON u.id = p.owner_id WHERE ${where.join(' AND ')} ORDER BY p.updated_at DESC, p.id DESC LIMIT 300`).all(...args)
    .map((r) => ({ ...r, has_link: !!r.public_token, public_token: undefined, status_label: STATUS[r.status] }));
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM cont_purchases GROUP BY status').all()) counts[r.status] = r.n;
  if (!approver) {
    delete counts.pendente;
    delete counts.recusada;
  }
  // Oferta da Vero e o valor pedido pelo vendedor (quando ainda não há oferta) somados à parte
  const sums = db.prepare(`SELECT status, SUM(COALESCE(offered_price, 0)) AS ofertado, SUM(CASE WHEN offered_price IS NULL THEN COALESCE(asking_price, 0) ELSE 0 END) AS pedido,
    SUM(COALESCE(credit, 0)) AS credito FROM cont_purchases WHERE status IN ('em_analise','proposta','negociacao','comprada') GROUP BY status`).all();
  return { rows, counts, sums, status: STATUS, flow: FLOW, can_approve: approver, steps: STEPS };
}

/** Compra com o histórico e o link da proposta. */
function get(db, user, id, { req } = {}) {
  requireBuy(user);
  const p = db.prepare(`SELECT ${LIST_COLS}, p.notes, p.extract_data, p.extract_mime, p.meta, p.decided_by, p.created_by FROM cont_purchases p
    LEFT JOIN users u ON u.id = p.owner_id WHERE p.id = ?`).get(Number(id));
  if (!p) throw notFound('Compra não encontrada.');
  if (['pendente', 'recusada'].includes(p.status) && !canApprove(db, user)) throw notFound('Compra não encontrada.');
  const events = db.prepare(`SELECT e.kind, e.note, e.created_at, u.name AS user_name FROM cont_purchase_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.purchase_id = ? ORDER BY e.id DESC LIMIT 80`).all(p.id);
  const contact = p.contact_id ? db.prepare('SELECT id, code, name FROM contacts WHERE id = ?').get(p.contact_id) : null;
  const meta = parseJson(p.meta, {});
  return {
    ...p, public_token: undefined, status_label: STATUS[p.status], extract_data: parseJson(p.extract_data, null), meta: { utm: meta.utm || null, pagina: meta.pagina || null, lp: meta.lp || null },
    contact, events, link: p.public_token ? linkUrl(db, req, p.public_token) : null, steps: STEPS, can_approve: canApprove(db, user),
  };
}

function insertPurchase(db, full) {
  const cols = Object.keys(full);
  const r = db.prepare(`INSERT INTO cont_purchases (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => full[c] ?? null));
  return Number(r.lastInsertRowid);
}

/** Compra cadastrada pela equipe (entra direto em análise). */
function create(db, user, data = {}) {
  requireBuy(user);
  const o = purchaseInput(db, data);
  const file = data.extrato ? fileInput(data.extrato) : null;
  const now = nowIso();
  return tx(db, () => {
    const code = nextCode(db, 'cont_purchase', 'CP');
    const id = insertPurchase(db, {
      contemplated: 1, ...o, code, origin: 'manual', status: 'em_analise', owner_id: o.owner_id ?? user.id,
      ...(file ? { extract_file: file.base64, extract_name: file.name, extract_mime: file.mime } : {}),
      extract_data: data.dados_extrato ? JSON.stringify(cleanExtract(db, data.dados_extrato)) : null, created_by: user.id, created_at: now, updated_at: now,
    });
    event(db, id, 'entrada', 'Cadastrada pela equipe.', user.id);
    audit(db, user, 'cont_purchase', id, 'criada', { code, origem: 'manual' });
    return { id, code };
  });
}

/** Alteração dos dados (vendedor, cota, valores, validade, responsável). */
function update(db, user, id, data = {}) {
  requireBuy(user);
  const before = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(Number(id));
  if (!before || (['pendente', 'recusada'].includes(before.status) && !canApprove(db, user))) throw notFound('Compra não encontrada.');
  const o = purchaseInput(db, data, before);
  if (data.extrato) {
    const f = fileInput(data.extrato);
    Object.assign(o, { extract_file: f.base64, extract_name: f.name, extract_mime: f.mime });
  }
  if (data.dados_extrato !== undefined) o.extract_data = data.dados_extrato ? JSON.stringify(cleanExtract(db, data.dados_extrato)) : null;
  const changed = Object.keys(o).filter((k) => (before[k] ?? null) !== (o[k] ?? null));
  if (!changed.length) return { ok: true };
  db.prepare(`UPDATE cont_purchases SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => o[k] ?? null), nowIso(), before.id);
  const labels = changed.map((k) => (k === 'extract_file' ? 'extrato' : k)).filter((k) => !['extract_name', 'extract_mime'].includes(k));
  event(db, before.id, 'alterada', `Campos alterados: ${labels.join(', ')}.`, user.id);
  audit(db, user, 'cont_purchase', before.id, 'alterada', { campos: labels });
  return { ok: true };
}

/** Mudança de etapa do funil de compra (comprada pede o valor; perdida pede o motivo). */
function setStage(db, user, id, data = {}) {
  requireBuy(user);
  const p = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(Number(id));
  if (!p) throw notFound('Compra não encontrada.');
  if (['pendente', 'recusada'].includes(p.status)) throw badRequest('Aprove a compra antes de movê-la no funil.');
  const status = data.status;
  if (!FLOW.includes(status)) throw badRequest('Etapa inválida.');
  if (status === p.status) return { ok: true };
  const set = { status };
  if (status === 'comprada') {
    const v = data.offered_price !== undefined && data.offered_price !== '' ? toNumber(data.offered_price) : p.offered_price;
    if (!(v > 0)) throw badRequest('Informe o valor da compra.');
    set.offered_price = v;
  }
  if (status === 'perdida' && !clean(data.motivo)) throw badRequest('Informe o motivo da perda.');
  if (status === 'proposta' && !(p.offered_price > 0)) throw badRequest('Informe o valor da oferta antes de enviar a proposta.');
  const keys = Object.keys(set);
  db.prepare(`UPDATE cont_purchases SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => set[k]), nowIso(), p.id);
  const note = [`${STATUS[p.status]} → ${STATUS[status]}`, clean(data.motivo) && `Motivo: ${clean(data.motivo)}`, clean(data.nota)].filter(Boolean).join('. ');
  event(db, p.id, 'etapa', note, user.id);
  audit(db, user, 'cont_purchase', p.id, 'etapa', { de: p.status, para: status });
  return { ok: true };
}

/* ------------------------- Aprovação (LP) ------------------------- */

/** Aprova ou recusa (pelo e-mail ou pela tela de quem aprova). Aprovada: entra no painel em análise. */
function applyDecision(db, p, acao, { userId = null, via, email = null, motivo = null }) {
  const now = nowIso();
  const cfg = cont.config(db);
  const approverId = userId || (email ? db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND active = 1').get(String(email).toLowerCase())?.id : null) || null;
  if (acao === 'recusar') {
    db.prepare("UPDATE cont_purchases SET status = 'recusada', decided_by = ?, decided_at = ?, decided_via = ?, decline_reason = ?, updated_at = ? WHERE id = ?")
      .run(approverId, now, via, clean(motivo) || null, now, p.id);
    event(db, p.id, 'recusada', `Recusada${email ? ` por ${email}` : ''} (${via === 'email' ? 'pelo e-mail' : 'no CRM'})${clean(motivo) ? `. Motivo: ${clean(motivo)}` : ''}.`, approverId);
    return { status: 'recusada' };
  }
  const owner = cfg.compras_responsavel && db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(cfg.compras_responsavel) ? cfg.compras_responsavel
    : approverId || db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1").get()?.id || null;
  // Cadastro já existente com o mesmo telefone ou e-mail: liga a compra a ele (não cria cadastro novo)
  let contactId = p.contact_id;
  if (!contactId) {
    const dups = require('./contacts').findDuplicates(db, { phones: [p.seller_phone].filter(Boolean), email: p.seller_email || null });
    contactId = dups[0]?.id || null;
  }
  tx(db, () => {
    db.prepare("UPDATE cont_purchases SET status = 'em_analise', decided_by = ?, decided_at = ?, decided_via = ?, owner_id = COALESCE(owner_id, ?), contact_id = ?, updated_at = ? WHERE id = ?")
      .run(approverId, now, via, owner, contactId, now, p.id);
    event(db, p.id, 'aprovada', `Aprovada${email ? ` por ${email}` : ''} (${via === 'email' ? 'pelo e-mail' : 'no CRM'}). Entrou no painel de compras.`, approverId);
    if (contactId) {
      require('./activities').insertActivity(db, {
        contact_id: contactId, type: 'observacao', source: 'contemplada', ref_type: 'cont_purchase', ref_id: p.id,
        notes: `Oferta de venda de carta contemplada (compra ${p.code}): ${p.administrator_name || 'administradora não informada'}${p.credit ? `, crédito ${cont.BRL(p.credit)}` : ''}.`,
      });
    }
  });
  const target = db.prepare('SELECT owner_id FROM cont_purchases WHERE id = ?').get(p.id).owner_id;
  if (target) {
    require('./notifications').notify(db, [target], {
      kind: 'contemplada_compra', title: `Nova compra para análise: ${p.code}`, body: `${p.seller_name} · ${p.administrator_name || 'administradora não informada'}${p.credit ? ` · ${cont.BRL(p.credit)}` : ''}`,
      link: `#/contemplada/compras/${p.id}`, level: 'info', exclude: approverId,
    });
  }
  return { status: 'em_analise' };
}

/** Decisão na tela (só quem aprova). */
function decide(db, user, id, { acao, motivo } = {}) {
  requireBuy(user);
  if (!canApprove(db, user)) throw forbidden('Só quem aprova as compras da LP pode decidir.');
  if (!['aprovar', 'recusar'].includes(acao)) throw badRequest('Escolha aprovar ou recusar.');
  const p = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(Number(id));
  if (!p) throw notFound('Compra não encontrada.');
  if (p.status !== 'pendente') throw badRequest(`Esta compra já foi decidida (${STATUS[p.status]}).`);
  const r = applyDecision(db, p, acao, { userId: user.id, via: 'crm', motivo });
  audit(db, user, 'cont_purchase', p.id, acao === 'aprovar' ? 'aprovada' : 'recusada', { via: 'crm' });
  return r;
}

function byApprovalToken(db, token) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{20,64})$/.exec(String(token || ''));
  if (!m) throw notFound('Link de aprovação inválido.');
  const p = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(Number(m[1]));
  if (!p) throw notFound('Link de aprovação inválido.');
  const h = sha256(String(token));
  const who = parseJson(p.approval_tokens, []).find((t) => safeEqual(t.hash, h));
  if (!who) throw notFound('Link de aprovação inválido.');
  return { p, email: who.email };
}

/** Página de decisão do e-mail: o resumo da carta oferecida (o link é pessoal de quem aprova). */
function decisionInfo(db, token) {
  const { p, email } = byApprovalToken(db, token);
  const decider = p.decided_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(p.decided_by)?.name : null;
  return {
    codigo: p.code, status: p.status, status_label: STATUS[p.status], aprovador: email, expirado: p.status === 'pendente' && p.approval_expires_at < nowIso(),
    decidido: p.status !== 'pendente', decidido_em: p.decided_at, decidido_por: decider, decidido_via: p.decided_via,
    vendedor: { nome: p.seller_name, telefone: p.seller_phone, email: p.seller_email },
    carta: {
      administradora: p.administrator_name, segmento: cont.SEGMENTS[p.segment] || null, grupo: p.group_code, cota: p.quota, contemplada: !!p.contemplated,
      credito: p.credit, parcelas_pagas: p.paid_installments, parcelas_restantes: p.remaining_installments, parcela: p.installment, saldo: p.balance,
      valor_pago: p.paid_amount, valor_desejado: p.asking_price,
    },
    observacoes: p.notes, extrato: p.extract_name || null, recebida_em: p.created_at, empresa: getSetting(db, 'company_name') || 'Vero Consórcios',
  };
}

/** Aprovar ou Recusar pelo link do e-mail. Repetir o clique só mostra a decisão já tomada. */
function decideByToken(db, { token, acao, motivo } = {}) {
  const { p, email } = byApprovalToken(db, token);
  if (!['aprovar', 'recusar'].includes(acao)) throw badRequest('Escolha aprovar ou recusar.');
  if (p.status !== 'pendente') return { ok: true, ja_decidida: true, status: p.status, status_label: STATUS[p.status] };
  if (p.approval_expires_at < nowIso()) throw badRequest('Este link expirou. A compra pode ser aprovada pelo administrador dentro do CRM (Contemplada › Compras).');
  const r = applyDecision(db, p, acao, { via: 'email', email, motivo });
  audit(db, { id: null, role: 'admin', name: email }, 'cont_purchase', p.id, acao === 'aprovar' ? 'aprovada' : 'recusada', { via: 'email', aprovador: email });
  return { ok: true, status: r.status, status_label: STATUS[r.status] };
}

/* ------------------------- Entrada pela LP ------------------------- */

const hits = new Map();
function rateLimit(ip, max = 6, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) throw new HttpError(429, 'Muitos envios em pouco tempo. Tente de novo em alguns minutos.');
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
}

function approvalEmail(db, p, url) {
  const company = getSetting(db, 'company_name') || 'Vero Consórcios';
  const rows = [
    ['Vendedor', p.seller_name], ['Telefone', p.seller_phone], ['E-mail', p.seller_email], ['Administradora', p.administrator_name],
    ['Segmento', cont.SEGMENTS[p.segment]], ['Grupo / cota', [p.group_code, p.quota].filter(Boolean).join(' / ')], ['Contemplada', p.contemplated ? 'Sim' : 'Não'],
    ['Crédito', p.credit != null ? cont.BRL(p.credit) : null], ['Parcelas pagas', p.paid_installments], ['Parcelas restantes', p.remaining_installments],
    ['Valor da parcela', p.installment != null ? cont.BRL(p.installment) : null], ['Saldo devedor', p.balance != null ? cont.BRL(p.balance) : null],
    ['Valor já pago', p.paid_amount != null ? cont.BRL(p.paid_amount) : null], ['Quanto quer receber', p.asking_price != null ? cont.BRL(p.asking_price) : null],
    ['Extrato', p.extract_name ? `${p.extract_name} (anexo)` : 'não enviado'], ['Observações', p.notes],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');
  const subject = `${company} · Carta contemplada oferecida pela LP (${p.code}): aprovar?`;
  const btn = (label, href, primary) => `<a href="${esc(href)}" style="display:inline-block;margin:0 6px 10px;${primary ? 'background:#0D1B2A;color:#ffffff;' : 'background:#ffffff;color:#0D1B2A;border:2px solid #0D1B2A;'}text-decoration:none;font-weight:600;font-size:15px;padding:13px 30px;border-radius:999px">${label}</a>`;
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#E0E1DD;font-family:Poppins,'Segoe UI',Arial,sans-serif;color:#0D1B2A">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#E0E1DD;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden">
  <tr><td style="background:#0D1B2A;background-image:linear-gradient(135deg,#0D1B2A,#1B263B);padding:28px 34px">
    <div style="font-size:22px;letter-spacing:4px;color:#E0E1DD;margin-bottom:18px">VERO <span style="font-size:11px;letter-spacing:6px;color:#A9B8CB">CONSÓRCIOS</span></div>
    <div style="font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#778DA9">Compra de carta contemplada · ${esc(p.code)}</div>
    <h1 style="margin:8px 0 6px;font-size:22px;line-height:1.3;color:#ffffff;font-weight:600">Nova carta oferecida pela LP de compra</h1>
    <p style="margin:0;color:#A9B8CB;font-size:14px;line-height:1.6">Se aprovar, a compra entra no CRM (Contemplada › Compras) para análise. Se recusar (ou não responder em ${APPROVAL_DAYS} dias), nada entra no CRM.</p>
  </td></tr>
  <tr><td style="padding:24px 34px 6px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px;line-height:1.5">
      ${rows.map(([k, v]) => `<tr><td style="padding:7px 0;color:#778DA9;width:44%;border-bottom:1px solid #EEF0EC">${esc(k)}</td><td style="padding:7px 0;color:#0D1B2A;font-weight:500;border-bottom:1px solid #EEF0EC">${esc(v)}</td></tr>`).join('')}
    </table>
  </td></tr>
  <tr><td align="center" style="padding:22px 34px 8px">
    ${btn('Aprovar', `${url}&acao=aprovar`, true)}${btn('Recusar', `${url}&acao=recusar`, false)}
    <p style="margin:6px 0 0;font-size:12px;color:#778DA9">O link é pessoal e vale por ${APPROVAL_DAYS} dias. Ao clicar, uma página confirma a sua decisão.</p>
  </td></tr>
  <tr><td style="padding:18px 34px 26px;font-size:12px;color:#778DA9;line-height:1.5">Recebida em ${esc(new Date(p.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }))} pela LP de compra de cartas contempladas.</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nAprovar: ${url}&acao=aprovar\nRecusar: ${url}&acao=recusar\n\nSe aprovar, a compra entra no CRM para análise. Se recusar (ou não responder em ${APPROVAL_DAYS} dias), nada entra no CRM.`;
  return { subject, html, text };
}

/** O que a LP de venda informa além da carta (situação, origem, contato, extrato e aceite da privacidade). */
function lpInfo(body, hasFile) {
  const key = (v) => String(v ?? '').trim().toLowerCase();
  const token = (v, max) => String(v ?? '').trim().replace(/[^\w.-]+/g, '').slice(0, max) || null;
  const sit = key(body.situacao_carta);
  const at = Date.parse(body.timestamp);
  return {
    situacao: SITUACOES[sit] ? sit : sit === 'nao_sei' ? 'nao_informada' : null,
    origem_carta: ORIGENS[key(body.origem_carta)] ? key(body.origem_carta) : null,
    contato: CONTATOS[key(body.preferencia_contato)] || null,
    horario: HORARIOS[key(body.melhor_horario)] || null,
    origem_lp: slug(body.origem_lp, 60),
    sem_extrato: !hasFile,
    termo: token(body.versao_termo, 12),
    aceite_em: Number.isFinite(at) ? new Date(at).toISOString() : null,
  };
}

/**
 * Administradora para mensagens fora do CRM: o nome do cadastro quando o informado foi reconhecido; senão o informado,
 * só se for texto simples (letras e espaços, até 40 caracteres: sem número de telefone, link nem e-mail).
 */
function knownAdministrator(db, p) {
  const a = db && p.administrator_id ? db.prepare('SELECT name FROM administrators WHERE id = ?').get(p.administrator_id) : null;
  if (a) return require('./contemplated-terms').cleanAdminName(a.name) || a.name;
  return plainName(p.administrator_name);
}

/** Endereço público do CRM para as imagens dos e-mails, ou null: um "localhost" não abre na caixa de entrada do cliente. */
const publicBase = (base) => {
  const b = String(base || '').replace(/\/+$/, '');
  return /^https?:\/\/[^\s"'<>]+$/.test(b) && !/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(b) ? b : null;
};

/**
 * E-mail ao vendedor confirmando o recebimento: o logo da Vero, o código do envio, o que ele mandou, os próximos passos,
 * o e-mail da Vero para dúvidas (a caixa que recebe as respostas ao noreply) e, no rodapé, as redes sociais e o site.
 * Sem links de ação e sem eco do texto livre do formulário (só o primeiro nome, com letras), para o formulário público
 * não virar um disparador de mensagens. O logo e os ícones das redes saem do próprio CRM (`base`/img): fora de um
 * endereço público (localhost), o logo vira texto e as redes ficam só com o nome.
 */
function sellerEmail(db, p, lp, base = null) {
  const mailer = require('./mailer');
  const company = getSetting(db, 'company_name') || 'Vero Consórcios';
  const contactEmail = mailer.replyTo(db);
  const img = publicBase(base);
  const nome = safeFirstName(p.seller_name);
  const contato = [lp.contato && (lp.contato === 'WhatsApp' ? 'pelo WhatsApp' : `por ${lp.contato}`), lp.horario].filter(Boolean).join(', ');
  const rows = [
    ['Código do envio', p.code], ['Situação da carta', SITUACOES[lp.situacao]], ['Origem', ORIGENS[lp.origem_carta]],
    ['Administradora', knownAdministrator(db, p)], ['Quanto você quer receber', p.asking_price != null ? cont.BRL(p.asking_price) : null],
    ['Extrato', p.extract_name ? 'recebido' : 'não enviado'], ['Retorno', contato ? contato.charAt(0).toUpperCase() + contato.slice(1) : null],
  ].filter(([, v]) => v);
  const steps = [
    ['Triagem da carta', p.extract_name ? 'O time da Vero avalia a carta a partir dos dados e do extrato.'
      : 'O time da Vero avalia a carta a partir dos dados enviados. Sem o extrato, a análise é manual e pode levar mais tempo: se puder, tenha o extrato atualizado em mãos para quando o especialista falar com você.'],
    ['Retorno da análise', `Um especialista fala com você${contato ? ` ${contato},` : ''} com o resultado: se a Vero compra a carta e em quais condições.`],
  ];
  const when = new Date(p.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const subject = `${company} · Recebemos a sua carta (${p.code})`;
  const preheader = `Recebemos a sua carta. Guarde o código ${p.code}: ele identifica o seu envio.`;
  const note = 'O envio não é uma proposta de compra: a compra depende da análise do extrato, das regras da administradora e da validação documental.';
  const duvidas = `Dúvidas? Fale com a ${company} pelo e-mail ${contactEmail}, informando o código ${p.code}.`;
  const automatico = 'Este é um e-mail automático: para falar com a Vero, use o endereço acima.';
  const footer = `Você recebeu este e-mail porque os dados de uma carta de consórcio foram enviados com este endereço pela página da ${company}, em ${when}. Se não foi você, desconsidere esta mensagem. Os dados são usados só para analisar a compra da carta, conforme a Política de Privacidade.`;
  const site = mailer.VERO_SITE;
  const siteLabel = site.replace(/^https?:\/\//, '').replace(/\/$/, '');
  // Logo da Vero (versão azul e branca, para fundo escuro); sem endereço público, o mesmo logo em texto
  const logo = img
    ? `<img src="${esc(img)}/img/vero-logo-dark.png" width="174" height="50" alt="${esc(company)}" style="display:block;width:174px;height:50px;border:0;outline:none;text-decoration:none;margin:0 0 22px;color:#E0E1DD;font-size:18px;letter-spacing:3px">`
    : `<div style="margin:0 0 22px;color:#E0E1DD;line-height:1"><div style="font-size:26px;letter-spacing:5px">VERO</div><div style="margin-top:5px;font-size:9px;letter-spacing:6px;color:#A9B8CB">CONSÓRCIOS</div></div>`;
  const social = mailer.VERO_SOCIAL.map(([key, label, url]) => `<a href="${esc(url)}" target="_blank" style="display:inline-block;margin:0 3px 8px;padding:8px 14px;border:1px solid #415A77;border-radius:999px;color:#E0E1DD;text-decoration:none;font-size:13px;line-height:16px">${img ? `<img src="${esc(img)}/img/redes/${key}.png" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;vertical-align:middle;border:0;margin:0 6px 2px 0">` : ''}${esc(label)}</a>`).join('');
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#E0E1DD;font-family:Poppins,'Segoe UI',Arial,sans-serif;color:#0D1B2A">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#E0E1DD;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden">
  <tr><td style="background:#0D1B2A;background-image:linear-gradient(135deg,#0D1B2A,#1B263B);padding:30px 34px">
    ${logo}
    <div style="font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#778DA9">Venda da sua carta · ${esc(p.code)}</div>
    <h1 style="margin:8px 0 6px;font-size:22px;line-height:1.3;color:#ffffff;font-weight:600">Recebemos a sua carta${nome ? `, ${esc(nome)}` : ''}!</h1>
    <p style="margin:0;color:#A9B8CB;font-size:14px;line-height:1.6">Obrigado por enviar a sua carta para a ${esc(company)}. Guarde o código ${esc(p.code)}: ele identifica o seu envio.</p>
  </td></tr>
  <tr><td style="padding:24px 34px 6px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px;line-height:1.5">
      ${rows.map(([k, v]) => `<tr><td style="padding:7px 0;color:#778DA9;width:44%;border-bottom:1px solid #EEF0EC">${esc(k)}</td><td style="padding:7px 0;color:#0D1B2A;font-weight:500;border-bottom:1px solid #EEF0EC">${esc(v)}</td></tr>`).join('')}
    </table>
  </td></tr>
  <tr><td style="padding:22px 34px 4px">
    <div style="font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#778DA9;margin-bottom:10px">Próximos passos</div>
    ${steps.map(([t, d], i) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#0D1B2A"><strong>${i + 1}. ${esc(t)}.</strong> ${esc(d)}</p>`).join('')}
    <p style="margin:4px 0 0;font-size:13px;line-height:1.6;color:#415A77">${esc(note)}</p>
  </td></tr>
  <tr><td style="padding:20px 34px 28px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5F2;border:1px solid #E6E8E3;border-radius:14px"><tr><td style="padding:16px 20px;font-size:14px;line-height:1.6;color:#0D1B2A">
      <strong>Dúvidas?</strong> Fale com a ${esc(company)} pelo e-mail <a href="mailto:${esc(contactEmail)}" style="color:#1B263B;font-weight:600">${esc(contactEmail)}</a>, informando o código ${esc(p.code)}.
      <div style="margin-top:6px;font-size:12px;line-height:1.5;color:#778DA9">${esc(automatico)}</div>
    </td></tr></table>
  </td></tr>
  <tr><td align="center" style="background:#0D1B2A;background-image:linear-gradient(135deg,#1B263B,#0D1B2A);padding:28px 26px 26px;text-align:center">
    <div style="font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#E0E1DD;margin-bottom:6px">Acompanhe a Vero nas redes sociais</div>
    <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#A9B8CB">Conteúdo sobre consórcio, cartas contempladas e planejamento: @veroconsorcios</p>
    <div>${social}</div>
    <a href="${esc(site)}" target="_blank" style="display:inline-block;margin-top:10px;padding:11px 24px;border-radius:999px;background:#E0E1DD;color:#0D1B2A;text-decoration:none;font-size:14px;font-weight:600">Visite o site da Vero</a>
    <div style="margin-top:10px;font-size:12px"><a href="${esc(site)}" target="_blank" style="color:#A9B8CB;text-decoration:none">${esc(siteLabel)}</a></div>
  </td></tr>
</table>
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%"><tr><td style="padding:16px 34px 0;font-size:11px;color:#415A77;line-height:1.6">${esc(footer)}</td></tr></table>
</td></tr></table></body></html>`;
  const text = `${subject}\n\nOlá${nome ? `, ${nome}` : ''}! Obrigado por enviar a sua carta para a ${company}. Guarde o código ${p.code}: ele identifica o seu envio.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nPróximos passos\n${steps.map(([t, d], i) => `${i + 1}. ${t}. ${d}`).join('\n')}\n\n${note}\n\n${duvidas}\n${automatico}\n\nAcompanhe a Vero nas redes sociais (@veroconsorcios)\n${mailer.VERO_SOCIAL.map(([, label, url]) => `${label}: ${url}`).join('\n')}\nSite: ${site}\n\n${footer}`;
  return { subject, html, text };
}

/** Confirmação ao vendedor (quando ele informou o e-mail). Devolve se foi enviada e a nota do histórico da compra. */
async function confirmSeller(db, p, lp, base = null) {
  if (!p.seller_email) return { sent: false, note: 'Sem e-mail do vendedor: confirmação não enviada.' };
  // Mesmo endereço: sem diferença de maiúsculas nem o "+apelido" (vendedor+1@…), que cai na mesma caixa.
  const same = (e) => String(e || '').trim().toLowerCase().replace(/\+[^@]*(?=@)/, '');
  const since = new Date(Date.now() - 864e5).toISOString();
  const recent = db.prepare("SELECT seller_email FROM cont_purchases WHERE origin = 'lp' AND seller_email IS NOT NULL AND created_at >= ?").all(since)
    .filter((r) => same(r.seller_email) === same(p.seller_email)).length;
  if (recent > CONFIRM_MAX) return { sent: false, note: `Confirmação ao vendedor não enviada: o mesmo e-mail já recebeu ${CONFIRM_MAX} confirmações nas últimas 24 horas.` };
  const r = await require('./mailer').sendMail(db, { to: p.seller_email, ...sellerEmail(db, p, lp, base) }).catch((e) => ({ sent: false, reason: 'erro', error: e.message }));
  if (r.sent) return { sent: true, note: `Confirmação enviada ao vendedor por e-mail (${p.seller_email}).` };
  return { sent: false, note: r.reason === 'nao_configurado' ? 'Confirmação ao vendedor não enviada: e-mail do CRM não configurado.' : `Confirmação ao vendedor não enviada (${oneLine(r.error || 'erro no envio', 160)}).` };
}

/**
 * Aviso da carta no grupo do WhatsApp (equipe): sem telefone nem e-mail do vendedor, com o link para aprovar no CRM. O texto
 * livre do formulário só entra se for simples (sem link): o resto a equipe vê no CRM.
 */
function noticeText(p, lp, meta, base, db = null) {
  const utm = meta?.utm || {};
  const camp = [utm.utm_source, utm.utm_campaign].map((v) => slug(v)).filter(Boolean).join(' / ');
  const adm = knownAdministrator(db, p) || (p.administrator_name ? 'informada (confira no CRM)' : null);
  const nome = safeFirstName(p.seller_name);
  const contato = [lp.contato, lp.horario].filter(Boolean).join(', ');
  const lines = [
    `📥 *CARTA OFERECIDA PELA LP* · ${p.code}`, '',
    lp.situacao ? `*Situação:* ${SITUACOES[lp.situacao]}` : null,
    lp.origem_carta ? `*Origem:* ${ORIGENS[lp.origem_carta].toLowerCase()}` : null,
    adm ? `*Administradora:* ${adm}` : null,
    p.credit != null ? `*Crédito:* ${cont.BRL(p.credit)}` : null,
    p.asking_price != null ? `*Quer receber:* ${cont.BRL(p.asking_price)}` : null,
    p.extract_name ? '*Extrato:* anexado ao e-mail de aprovação' : '⚠️ *Sem extrato:* triagem manual',
    `*Vendedor:* ${nome || 'nome no CRM'}${contato ? ` · prefere ${contato}` : ''}`,
    lp.origem_lp || camp ? `*Origem do envio:* ${[lp.origem_lp, camp].filter(Boolean).join(' · ')}` : null,
    '', `Aprovar ou recusar: pelo e-mail dos aprovadores ou no CRM, em Contemplada › Compras: ${base}/#/contemplada/compras?status=pendente`,
  ];
  return lines.filter((l) => l !== null).join('\n');
}

/**
 * Aviso no grupo do WhatsApp escolhido em Contemplada › Configuração: entra na fila de avisos por WhatsApp e sai na hora;
 * se falhar, a fila tenta de novo (até 3 vezes em 6 horas). Devolve a nota do histórico da compra (null: aviso desligado).
 */
async function groupNotice(db, p, lp, meta, base) {
  const cfg = cont.config(db).aviso_lp;
  if (!cfg.ativo || !cfg.instance_id || !cfg.group_jid) return null;
  const waauto = require('./waautomation');
  const group = cfg.group_name ? `no grupo "${cfg.group_name}"` : 'no grupo';
  const id = waauto.enqueueChat(db, 'compra_lp', cfg.group_jid, noticeText(p, lp, meta, base, db));
  if (!id) return { ok: false, note: 'Aviso no WhatsApp não entrou na fila de envio.' };
  await waauto.flush(db).catch((e) => console.error('Falha ao enviar os avisos por WhatsApp:', e.message));
  const row = db.prepare('SELECT status, error FROM wa_automation_log WHERE id = ?').get(id) || {};
  if (row.status === 'enviada' || row.status === 'simulada') return { ok: true, note: `Aviso enviado ${group} do WhatsApp${row.status === 'simulada' ? ' (modo de teste)' : ''}.` };
  if (row.status === 'falhou') return { ok: false, note: `Aviso ${group} do WhatsApp falhou (${oneLine(row.error, 160)}). O CRM tenta de novo até 3 vezes nas próximas 6 horas (Integrações › Avisos por WhatsApp).` };
  if (row.status === 'sem_canal') return { ok: false, note: `Aviso ${group} do WhatsApp não enviado: ${oneLine(row.error, 160)}` };
  return { ok: true, note: `Aviso ${group} do WhatsApp na fila de envio.` };
}

/** Teste do aviso das cartas da LP: manda uma mensagem no grupo (o reconhecido na tela, mesmo sem salvar, ou o salvo). */
async function noticeTest(db, user, body = {}) {
  if (user.role !== 'admin') throw forbidden('Só o administrador testa o aviso das cartas da LP.');
  const cfg = cont.config(db).aviso_lp;
  const instanceId = body.instance_id ? Number(body.instance_id) : cfg.instance_id;
  const jid = String(body.group_jid || cfg.group_jid || '').trim();
  if (!instanceId) throw badRequest('Escolha o número do WhatsApp Lite.');
  if (!/^[\d-]+@g\.us$/.test(jid)) throw badRequest('Reconheça o grupo pelo link de convite antes de testar.');
  const text = '✅ *Teste do aviso das cartas da LP*\n\nA partir de agora, cada carta oferecida pela LP de venda de carta contemplada chega neste grupo: situação, administradora, valores, se veio o extrato e o link para aprovar no CRM.';
  const r = await require('./walite').sendToChat(db, instanceId, jid, text);
  db.prepare('INSERT INTO wa_automation_log (kind, phone, body, status, wamid, attempts, created_at, sent_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
    .run('compra_lp_teste', jid, text, r.simulated ? 'simulada' : 'enviada', r.wamid || null, nowIso(), nowIso());
  audit(db, user, 'contemplada_config', null, 'aviso_lp_teste', { grupo: body.group_name || cfg.group_name || jid });
  return { ok: true, simulated: !!r.simulated };
}

/**
 * Formulário da LP de compra (público): grava a oferta como "aguardando aprovação" e manda o e-mail de aprovação a cada
 * aprovador (link pessoal). Armadilha para robôs (campo "website"), aceite da privacidade e limite de envios por IP.
 * Depois: a confirmação ao vendedor por e-mail e o aviso no grupo do WhatsApp (quando configurado).
 */
async function lpIntake(db, body, { ip, req } = {}) {
  rateLimit(ip || 'local');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Envio inválido.');
  if (clean(body.website)) return { ok: true };
  if (body.aceite_privacidade !== true && body.aceite_privacidade !== 'true') throw badRequest('É preciso aceitar a Política de Privacidade.');
  const o = purchaseInput(db, {
    seller_name: body.nome, seller_phone: body.telefone ?? body.whatsapp, seller_email: body.email, administrator_name: body.administradora,
    segment: body.segmento, group_code: body.grupo, quota: body.cota, contemplated: body.contemplada, credit: body.credito, paid_installments: body.parcelas_pagas,
    remaining_installments: body.parcelas_restantes, installment: body.valor_parcela, balance: body.saldo_devedor, paid_amount: body.valor_pago,
    asking_price: body.valor_desejado, notes: body.observacoes,
  }, null, { lenient: true });
  if (!o.seller_phone && !o.seller_email) throw badRequest('Informe um telefone ou e-mail para contato.');
  const file = body.extrato ? fileInput(body.extrato) : null;
  if (!o.credit && !o.administrator_name && !file) throw badRequest('Informe a administradora e o crédito da carta, ou envie o extrato.');
  const utm = body.utm && typeof body.utm === 'object' ? Object.fromEntries(Object.entries(body.utm).slice(0, 12).map(([k, v]) => [String(k).slice(0, 30), String(v ?? '').slice(0, 200)])) : null;
  const lp = lpInfo(body, !!file);
  const meta = { utm, pagina: clean(body.pagina)?.slice(0, 300) || null, ip: ip ? sha256(String(ip)).slice(0, 16) : null, lp };
  const now = nowIso();
  const expires = new Date(Date.now() + APPROVAL_DAYS * 864e5).toISOString();
  const approvers = approverEmails(db);
  const res = tx(db, () => {
    const code = nextCode(db, 'cont_purchase', 'CP');
    const id = insertPurchase(db, {
      contemplated: 1, ...o, code, origin: 'lp', status: 'pendente', meta: JSON.stringify(meta),
      ...(file ? { extract_file: file.base64, extract_name: file.name, extract_mime: file.mime } : {}),
      extract_data: body.dados_extrato && typeof body.dados_extrato === 'object' ? JSON.stringify(cleanExtract(db, body.dados_extrato)) : null,
      approval_expires_at: expires, created_at: now, updated_at: now,
    });
    const tokens = approvers.map((email) => ({ email, token: `${id}.${randomToken(24)}` }));
    db.prepare('UPDATE cont_purchases SET approval_tokens = ? WHERE id = ?').run(JSON.stringify(tokens.map((t) => ({ email: t.email, hash: sha256(t.token) }))), id);
    event(db, id, 'entrada_lp', `Recebida pela LP de compra. Aprovação pedida por e-mail a ${approvers.length} aprovador(es).`);
    return { id, code, tokens };
  });
  const p = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(res.id);
  const base = require('./meetings').publicUrl(db, req);
  const mailer = require('./mailer');
  let sent = 0;
  for (const t of res.tokens) {
    const mail = approvalEmail(db, p, `${base}/compra/decisao.html?t=${encodeURIComponent(t.token)}`);
    const r = await mailer.sendMail(db, { to: t.email, ...mail, attachments: file ? [{ filename: file.name, mime: file.mime, content: Buffer.from(file.base64, 'base64') }] : [] })
      .catch((e) => ({ sent: false, error: e.message }));
    if (r.sent) sent++;
  }
  event(db, res.id, 'email_aprovacao', sent ? `E-mail de aprovação enviado a ${sent} aprovador(es).` : 'E-mail de aprovação não enviado (e-mail do CRM não configurado ou com erro): aprove pela tela do CRM.');
  // Confirmação ao vendedor e aviso no grupo do WhatsApp: nenhum dos dois impede a entrada da carta
  const [conf, aviso] = await Promise.all([
    confirmSeller(db, p, lp, base).catch((e) => ({ sent: false, note: `Confirmação ao vendedor não enviada (${oneLine(e.message, 160)}).` })),
    groupNotice(db, p, lp, meta, base).catch((e) => ({ ok: false, note: `Aviso no WhatsApp não enviado (${oneLine(e.message, 160)}).` })),
  ]);
  event(db, res.id, 'email_vendedor', conf.note);
  if (aviso) event(db, res.id, 'whatsapp_aviso', aviso.note);
  // Aviso interno só para os administradores (quem aprova), para não depender só do e-mail
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().map((r) => r.id);
  require('./notifications').notify(db, admins, {
    kind: 'contemplada_compra', title: `Carta oferecida pela LP aguardando aprovação (${res.code})`,
    body: `${firstName(p.seller_name)} · ${p.administrator_name || 'administradora não informada'}${p.credit ? ` · ${cont.BRL(p.credit)}` : ''}`, link: '#/contemplada/compras?status=pendente', level: 'info',
  });
  if (aviso && !aviso.ok) {
    require('./notifications').notify(db, admins, { kind: 'contemplada_compra', title: `Aviso da carta ${res.code} no WhatsApp não saiu`, body: aviso.note, link: '#/contemplada/compras?status=pendente', level: 'warn' });
  }
  return { ok: true, codigo: res.code, confirmacao_email: conf.sent === true };
}

/* ------------------------- Proposta de compra (link) ------------------------- */

const linkUrl = (db, req, token) => `${require('./meetings').publicUrl(db, req)}/compra/${token}`;

/** Link da proposta de compra (exige o valor da oferta). Em análise passa para "Proposta enviada". */
function ensureLink(db, user, id, { renew = false, req } = {}) {
  requireBuy(user);
  const p = db.prepare('SELECT * FROM cont_purchases WHERE id = ?').get(Number(id));
  if (!p) throw notFound('Compra não encontrada.');
  if (!['em_analise', 'proposta', 'negociacao'].includes(p.status)) throw badRequest('O link da proposta é para compras em análise, com proposta ou em negociação.');
  if (!(p.offered_price > 0)) throw badRequest('Informe o valor da oferta antes de gerar o link.');
  let token = p.public_token;
  const now = nowIso();
  if (!token || renew) {
    token = randomToken(24);
    db.prepare('UPDATE cont_purchases SET public_token = ?, link_created_at = ?, link_views = 0, link_opened_at = NULL, updated_at = ? WHERE id = ?').run(token, now, now, p.id);
    event(db, p.id, 'link', renew && p.public_token ? 'Link da proposta renovado (o anterior deixou de valer).' : 'Link da proposta gerado.', user.id);
  }
  if (p.status === 'em_analise') {
    db.prepare("UPDATE cont_purchases SET status = 'proposta', updated_at = ? WHERE id = ?").run(now, p.id);
    event(db, p.id, 'etapa', 'Em análise → Proposta enviada', user.id);
  }
  return { url: linkUrl(db, req, token), token };
}

function byPublicToken(db, token) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token || ''))) throw notFound('Proposta não encontrada.');
  const p = db.prepare('SELECT * FROM cont_purchases WHERE public_token = ?').get(String(token));
  if (!p || ['pendente', 'recusada'].includes(p.status)) throw notFound('Proposta não encontrada.');
  return p;
}

/**
 * Página pública da proposta de compra: a cota, a oferta, a validade e os passos. Registra a visita do vendedor; a
 * visualização da equipe (?equipe=1, botão "Ver a página" no CRM) não conta como abertura.
 */
function publicOffer(db, token, { team = false } = {}) {
  const p = byPublicToken(db, token);
  if (!team) {
    db.prepare('UPDATE cont_purchases SET link_views = link_views + 1, link_opened_at = COALESCE(link_opened_at, ?) WHERE id = ?').run(nowIso(), p.id);
    if (!p.link_opened_at) event(db, p.id, 'link_aberto', 'O vendedor abriu a proposta.');
  }
  const owner = p.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(p.owner_id) : null;
  const today = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  return {
    empresa: getSetting(db, 'company_name') || 'Vero Consórcios', codigo: p.code, nome: firstName(p.seller_name),
    carta: {
      administradora: p.administrator_name, segmento: cont.SEGMENTS[p.segment] || null, grupo: p.group_code, cota: p.quota, credito: p.credit,
      parcelas_pagas: p.paid_installments, parcelas_restantes: p.remaining_installments, parcela: p.installment, saldo: p.balance,
    },
    oferta: { valor: p.offered_price, validade: p.offer_valid_until, expirada: !!(p.offer_valid_until && p.offer_valid_until < today) },
    status: p.status, aceita: !!p.accepted_at, aceita_em: p.accepted_at, encerrada: ['comprada', 'perdida'].includes(p.status),
    especialista: owner ? firstName(owner.name) : null, passos: STEPS,
  };
}

/** Aceite on-line do vendedor: a compra vai para negociação e o responsável é avisado. */
function acceptOffer(db, { token } = {}) {
  const p = byPublicToken(db, token);
  if (p.accepted_at) return { ok: true, ja_aceita: true };
  if (['comprada', 'perdida'].includes(p.status)) throw badRequest('Esta proposta foi encerrada. Fale com a Vero para uma nova proposta.');
  const today = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  if (p.offer_valid_until && p.offer_valid_until < today) throw badRequest('Esta proposta expirou. Fale com a Vero para receber uma proposta atualizada.');
  const now = nowIso();
  db.prepare("UPDATE cont_purchases SET accepted_at = ?, status = CASE WHEN status IN ('em_analise','proposta') THEN 'negociacao' ELSE status END, updated_at = ? WHERE id = ?").run(now, now, p.id);
  event(db, p.id, 'aceite', `O vendedor aceitou a proposta de ${cont.BRL(p.offered_price)} pelo link.`);
  const to = [p.owner_id, ...require('./notifications').managersOf(db, p.owner_id)].filter(Boolean);
  require('./notifications').notify(db, [...new Set(to)], {
    kind: 'contemplada_compra', title: `Proposta de compra aceita: ${p.code}`, body: `${p.seller_name} aceitou ${cont.BRL(p.offered_price)} (${p.administrator_name || 'carta contemplada'}).`,
    link: `#/contemplada/compras/${p.id}`, level: 'ok',
  });
  return { ok: true };
}

/* ------------------------- Extrato ------------------------- */

/** Arquivo do extrato para baixar na tela. */
function extractFile(db, user, id) {
  requireBuy(user);
  const p = db.prepare('SELECT status, extract_file, extract_name, extract_mime FROM cont_purchases WHERE id = ?').get(Number(id));
  if (!p || !p.extract_file || (['pendente', 'recusada'].includes(p.status) && !canApprove(db, user))) throw notFound('Extrato não encontrado.');
  return { name: p.extract_name || 'extrato', mime: p.extract_mime || 'application/octet-stream', buffer: Buffer.from(p.extract_file, 'base64') };
}

const EXTRACT_SYSTEM = `Você lê extratos de cota de consórcio de administradoras brasileiras (PDF, foto ou texto) e devolve SOMENTE um objeto JSON, sem comentários nem markdown, com estas chaves (null quando não encontrar):
administradora (nome da administradora), segmento ("imovel", "veiculo" ou "servico"), grupo, cota, credito (valor do crédito ou da carta, atualizado), parcelas_pagas, parcelas_restantes (parcelas a pagar), valor_parcela (valor da parcela atual ou da próxima), saldo_devedor, valor_pago (total já pago), contemplada (true ou false), data_contemplacao (AAAA-MM-DD), observacao (até 200 caracteres, só sobre a cota: lance, atraso, reajuste).
Valores em reais como número (ex.: 250000.5). Nunca inclua nome, CPF, RG, endereço, telefone, e-mail, conta bancária ou qualquer dado pessoal.`;

const ALLOWED = ['administradora', 'segmento', 'grupo', 'cota', 'credito', 'parcelas_pagas', 'parcelas_restantes', 'valor_parcela', 'saldo_devedor', 'valor_pago', 'contemplada', 'data_contemplacao', 'observacao'];

/** Só os campos da cota, com números e textos limpos (nada de dado pessoal). */
function cleanExtract(db, d) {
  if (!d || typeof d !== 'object') return {};
  const out = {};
  for (const k of ALLOWED) {
    const v = d[k];
    if (v === undefined || v === null || v === '') continue;
    if (['credito', 'valor_parcela', 'saldo_devedor', 'valor_pago'].includes(k)) {
      const n = loose(v);
      if (n != null && n >= 0 && n < 1e9) out[k] = n;
    } else if (['parcelas_pagas', 'parcelas_restantes'].includes(k)) {
      const n = Number(String(v).match(/\d{1,3}/)?.[0]);
      if (Number.isInteger(n) && n <= 600) out[k] = n;
    } else if (k === 'contemplada') out[k] = v === true || /^(true|sim|s|yes)$/i.test(String(v));
    else if (k === 'segmento') out[k] = cont.SEGMENTS[v] ? v : require('./contemplated-collect').parseSegment(v);
    else if (k === 'data_contemplacao') {
      const s = String(v).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out[k] = s;
    } else out[k] = String(v).replace(/\s+/g, ' ').trim().slice(0, k === 'observacao' ? 200 : 60);
  }
  if (out.administradora) {
    const a = cont.matchAdministrator(db, out.administradora);
    if (a) {
      out.administradora = a.name;
      out.administrator_id = a.id;
    }
  }
  return out;
}

/** Leitura por padrões do texto colado do extrato (sem IA). */
function textExtract(db, text) {
  const t = String(text || '').replace(/\u00a0/g, ' ');
  const val = '(R?\\$?\\s*-?\\d[\\d.,]*(?:\\s*mil)?)';
  // Primeiro o padrão "rótulo: valor"; depois "valor rótulo" (na mesma linha)
  const grab = (...res) => {
    for (const re of res) {
      const m = re.exec(t);
      if (m) return m.slice(1).find((x) => x != null);
    }
    return null;
  };
  const d = {
    credito: grab(new RegExp(`(?:cr[eé]dito(?:\\s+atualizado)?|valor\\s+(?:do\\s+)?(?:bem|cr[eé]dito|da\\s+carta)|carta\\s+de\\s+cr[eé]dito)[^\\d\\n]{0,40}${val}`, 'i')),
    grupo: grab(/grupo[^\w\n]{0,6}(\d{2,7})/i),
    cota: grab(/cota[^\w\n]{0,6}(\d{1,5}(?:-\d{1,2})?)/i),
    parcelas_pagas: grab(/parcelas?[ \t]+pagas?[ \t]*[:=-][ \t]*(\d{1,3})\b/i, /(?:^|[^\d.,])(\d{1,3})[ \t]+parcelas?[ \t]+pagas\b/i),
    parcelas_restantes: grab(/(?:parcelas?[ \t]+)?(?:restantes|a[ \t]+pagar|a[ \t]+vencer)[ \t]*[:=-][ \t]*(\d{1,3})\b/i, /(?:^|[^\d.,])(\d{1,3})[ \t]+(?:parcelas?[ \t]+)?(?:restantes|a[ \t]+pagar|a[ \t]+vencer)\b/i),
    valor_parcela: grab(new RegExp(`(?:valor\\s+da\\s+parcela|parcela\\s+(?:atual|mensal)|pr[oó]xima\\s+parcela)[^\\d\\n]{0,30}${val}`, 'i')),
    saldo_devedor: grab(new RegExp(`saldo\\s+devedor[^\\d\\n]{0,30}${val}`, 'i')),
    valor_pago: grab(new RegExp(`(?:valor|total)\\s+(?:j[aá]\\s+)?pago[^\\d\\n]{0,30}${val}`, 'i')),
    contemplada: /n[aã]o\s+contemplad/i.test(t) ? false : /contemplad[ao]/i.test(t) ? true : null,
    segmento: require('./contemplated-collect').parseSegment(t),
  };
  const admins = db.prepare('SELECT id, name FROM administrators WHERE active = 1').all();
  const ft = cont.fold(t);
  const adm = admins.find((a) => cont.fold(a.name).length >= 3 && ft.includes(cont.fold(a.name)));
  if (adm) d.administradora = adm.name;
  else {
    const m = /administradora[:\s]+([A-Za-zÀ-ú0-9 .&-]{3,40})/i.exec(t);
    if (m) d.administradora = m[1].trim();
  }
  return cleanExtract(db, d);
}

const jsonIn = (s) => {
  const m = String(s || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
};

/**
 * Leitor de extrato: arquivo (PDF ou foto) lido pela IA do CRM (Claude ou Gemini, o que estiver escolhido) ou texto colado
 * (IA, se ativa; senão, padrões). Devolve os campos da cota para preencher a compra.
 */
async function readExtract(db, user, body = {}) {
  perms.requireModule(user, 'contemplada_compras');
  const text = clean(body.texto)?.slice(0, 20000) || null;
  const file = body.arquivo ? fileInput(body.arquivo) : null;
  if (!file && !text) throw badRequest('Envie o extrato (PDF ou foto) ou cole o texto do extrato.');
  const cfg = require('./assistant').llmConfig(db);
  if (cfg.enabled && cfg.ready) {
    const blocks = [];
    if (file) blocks.push(file.mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: file.mime, data: file.base64 } }
      : { type: 'image', source: { type: 'base64', media_type: file.mime, data: file.base64 } });
    blocks.push({ type: 'text', text: text ? `Texto do extrato:\n${text}\n\nDevolva o JSON.` : 'Leia o extrato e devolva o JSON.' });
    try {
      const r = await require('./llm').run(db, { provider: cfg.provider, model: cfg.model, system: EXTRACT_SYSTEM, messages: [{ role: 'user', content: blocks }], maxTokens: 1200, deadline: Date.now() + 45000 });
      const data = jsonIn(r.text);
      if (data) {
        audit(db, user, 'cont_purchase', null, 'extrato_lido', { via: 'ia', provedor: cfg.provider, arquivo: !!file });
        return { ok: true, via: 'ia', provider: cfg.provider, fields: cleanExtract(db, data) };
      }
      if (!text) return { ok: false, reason: 'A IA não conseguiu ler este extrato. Cole o texto do extrato ou preencha os campos.' };
    } catch (e) {
      if (!text) return { ok: false, reason: `A IA não conseguiu ler o extrato (${e.message}). Cole o texto do extrato ou preencha os campos.` };
    }
  }
  if (text) return { ok: true, via: 'texto', fields: textExtract(db, text) };
  return {
    ok: false,
    reason: cfg.enabled ? `A IA do CRM não está pronta (${cfg.reason || 'confira a chave em Integrações › IA'}). Cole o texto do extrato ou preencha os campos.`
      : 'A leitura de arquivos usa a IA do CRM (Integrações › IA). Ative a IA ou cole o texto do extrato.',
  };
}

module.exports = {
  STATUS, FLOW, STEPS, list, get, create, update, setStage, decide, decisionInfo, decideByToken, lpIntake, ensureLink, publicOffer, acceptOffer,
  extractFile, readExtract, textExtract, cleanExtract, fileInput, noticeTest, sellerEmail, noticeText, lpInfo,
};
