'use strict';
/**
 * Blocos complementares da ficha do lead/cliente: endereços (com busca por CEP), sócios e representantes,
 * anexos, checklist obrigatório para a venda, link para o cliente atualizar os próprios dados e pós-venda.
 */
const { loadContact, audit, requireManager, isManager, optionLabel } = require('../core');
const { HttpError, badRequest, notFound, clean, digits, isValidCPF, normalizeEmail, isValidEmail, normalizePhone, randomToken, sha256, toDateOnly, nowIso } = require('../util');
const { tx, getSetting } = require('../db');
const { insertActivity } = require('./activities');

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const assertList = (db, list, value, label) => {
  if (value && !db.prepare('SELECT 1 FROM options WHERE list = ? AND value = ?').get(list, value)) throw badRequest(`Valor inválido para ${label}.`);
};

/* ------------------------- Endereços ------------------------- */

function normalizeCep(v) {
  const d = digits(v);
  if (!d) return null;
  if (d.length !== 8) throw badRequest('CEP deve ter 8 dígitos.');
  return d;
}

/** Consulta o CEP no ViaCEP (serviço público e gratuito). */
async function lookupCep(cep) {
  const d = normalizeCep(cep);
  if (!d) throw badRequest('Informe o CEP.');
  let data;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    throw new HttpError(502, 'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.');
  }
  if (data.erro) throw notFound('CEP não encontrado. Confira os números ou preencha manualmente.');
  return { cep: d, street: data.logradouro || '', district: data.bairro || '', city: data.localidade || '', state: data.uf || '', ibge: data.ibge || '', complement: data.complemento || '' };
}

function syncPrimaryCity(db, contactId) {
  const a = db.prepare('SELECT city, state FROM addresses WHERE contact_id = ? ORDER BY is_primary DESC, id LIMIT 1').get(contactId);
  if (a && (a.city || a.state)) db.prepare('UPDATE contacts SET city = COALESCE(?, city), state = COALESCE(?, state) WHERE id = ?').run(a.city || null, a.state || null, contactId);
}

function normalizeAddress(db, data) {
  const o = {};
  if (data.type !== undefined) {
    o.type = clean(data.type) || 'residencial';
    assertList(db, 'tipo_endereco', o.type, 'tipo de endereço');
  }
  if (data.cep !== undefined) o.cep = normalizeCep(data.cep);
  for (const f of ['street', 'number', 'complement', 'district', 'city', 'ibge', 'notes']) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (data.state !== undefined) {
    const st = clean(data.state);
    if (st && !UFS.includes(st.toUpperCase())) throw badRequest('Estado (UF) inválido.');
    o.state = st ? st.toUpperCase() : null;
  }
  if (data.is_primary !== undefined) o.is_primary = data.is_primary ? 1 : 0;
  return o;
}

function saveAddress(db, user, contactId, data, { system = false } = {}) {
  const c = system ? db.prepare('SELECT * FROM contacts WHERE id = ?').get(Number(contactId)) : loadContact(db, user, contactId, { write: true });
  const o = normalizeAddress(db, data);
  const now = nowIso();
  return tx(db, () => {
    const count = db.prepare('SELECT COUNT(*) AS n FROM addresses WHERE contact_id = ?').get(c.id).n;
    if (!data.id && count === 0) o.is_primary = 1;
    if (o.is_primary) db.prepare('UPDATE addresses SET is_primary = 0 WHERE contact_id = ?').run(c.id);
    let id;
    if (data.id) {
      const a = db.prepare('SELECT * FROM addresses WHERE id = ? AND contact_id = ?').get(Number(data.id), c.id);
      if (!a) throw notFound('Endereço não encontrado.');
      const keys = Object.keys(o);
      if (keys.length) db.prepare(`UPDATE addresses SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), now, a.id);
      id = a.id;
      audit(db, system ? null : user, 'address', id, 'alterado', o, c.id);
    } else {
      const row = { type: 'residencial', ...o, contact_id: c.id, created_by: system ? null : user.id, created_at: now, updated_at: now };
      const cols = Object.keys(row);
      id = Number(db.prepare(`INSERT INTO addresses (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((k) => row[k] ?? null)).lastInsertRowid);
      audit(db, system ? null : user, 'address', id, 'criado', o, c.id);
    }
    syncPrimaryCity(db, c.id);
    return id;
  });
}

function deleteAddress(db, user, id) {
  const a = db.prepare('SELECT * FROM addresses WHERE id = ?').get(Number(id));
  if (!a) throw notFound('Endereço não encontrado.');
  loadContact(db, user, a.contact_id, { write: true });
  tx(db, () => {
    db.prepare('DELETE FROM addresses WHERE id = ?').run(a.id);
    if (a.is_primary) {
      const next = db.prepare('SELECT id FROM addresses WHERE contact_id = ? ORDER BY id LIMIT 1').get(a.contact_id);
      if (next) db.prepare('UPDATE addresses SET is_primary = 1 WHERE id = ?').run(next.id);
    }
    audit(db, user, 'address', a.id, 'removido', { cep: a.cep, logradouro: a.street }, a.contact_id);
  });
}

/* ------------------------- Sócios e representantes (PJ) ------------------------- */

function savePartner(db, user, contactId, data) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.kind !== 'PJ') throw badRequest('Sócios e representantes só se aplicam a pessoa jurídica.');
  const name = clean(data.name);
  if (!name) throw badRequest('Informe o nome.');
  const doc = digits(data.doc) || null;
  if (doc && !isValidCPF(doc)) throw badRequest('CPF inválido.');
  const relation = clean(data.relation) || 'socio';
  assertList(db, 'relacao_socio', relation, 'vínculo');
  const email = normalizeEmail(data.email);
  if (email && !isValidEmail(email)) throw badRequest('E-mail inválido.');
  const phone = clean(data.phone);
  if (phone && !normalizePhone(phone)) throw badRequest('Telefone inválido.');
  let share = data.share_pct === '' || data.share_pct == null ? null : Number(String(data.share_pct).replace(',', '.'));
  if (share != null && (!Number.isFinite(share) || share < 0 || share > 100)) throw badRequest('Participação deve estar entre 0 e 100%.');
  const row = { name, doc, relation, share_pct: share, email, phone: phone || null, is_legal_rep: data.is_legal_rep ? 1 : 0, active: data.active === false ? 0 : 1 };
  const now = nowIso();
  if (data.id) {
    const p = db.prepare('SELECT * FROM partners WHERE id = ? AND contact_id = ?').get(Number(data.id), c.id);
    if (!p) throw notFound('Registro não encontrado.');
    const keys = Object.keys(row);
    db.prepare(`UPDATE partners SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => row[k]), now, p.id);
    audit(db, user, 'partner', p.id, 'alterado', { nome: name }, c.id);
    return p.id;
  }
  const r = db
    .prepare('INSERT INTO partners (contact_id, name, doc, relation, share_pct, email, phone, is_legal_rep, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(c.id, name, doc, relation, share, email, row.phone, row.is_legal_rep, row.active, user.id, now, now);
  audit(db, user, 'partner', Number(r.lastInsertRowid), 'criado', { nome: name }, c.id);
  return Number(r.lastInsertRowid);
}

/* ------------------------- Anexos ------------------------- */

const MAX_FILE = 8 * 1024 * 1024;
const ALLOWED_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'gif', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'odt', 'ods'];
const MIME_BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', txt: 'text/plain', csv: 'text/csv' };

/** Normaliza a lista de vendas (negócios) às quais o anexo se aplica; todas precisam ser do mesmo cadastro. */
function attachmentOpps(db, contactId, v) {
  if (v === undefined || v === null || v === '') return [];
  const ids = [...new Set((Array.isArray(v) ? v : String(v).split(',')).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  for (const id of ids) {
    if (!db.prepare('SELECT 1 FROM opportunities WHERE id = ? AND contact_id = ?').get(id, contactId)) throw badRequest('A venda vinculada ao anexo não pertence a este cadastro.');
  }
  return ids;
}

function setAttachmentOpps(db, attachmentId, ids) {
  db.prepare('DELETE FROM attachment_opportunities WHERE attachment_id = ?').run(attachmentId);
  const ins = db.prepare('INSERT OR IGNORE INTO attachment_opportunities (attachment_id, opportunity_id) VALUES (?, ?)');
  for (const id of ids) ins.run(attachmentId, id);
}

/**
 * Grava o arquivo. Enviado pela equipe: já entra aprovado. Enviado pelo cliente (link): entra como "recebido"
 * e aguarda a validação do vendedor.
 */
function insertAttachment(db, contactId, data, { userId = null, source = 'equipe' } = {}) {
  const filename = clean(data.filename);
  if (!filename) throw badRequest('Informe o arquivo.');
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) throw badRequest(`Tipo de arquivo não permitido (.${ext}). Envie PDF, imagem ou documento de escritório.`);
  const b64 = String(data.content_base64 || '').replace(/^data:[^,]*,/, '');
  if (!b64) throw badRequest('Arquivo vazio.');
  const content = Buffer.from(b64, 'base64');
  if (!content.length) throw badRequest('Arquivo vazio.');
  if (content.length > MAX_FILE) throw badRequest('Arquivo maior que 8 MB.');
  const docType = clean(data.doc_type) || 'outro';
  assertList(db, 'tipo_documento', docType, 'tipo de documento');
  const refs = {};
  for (const [f, table] of [['proposal_id', 'proposals'], ['contract_id', 'contracts'], ['finance_entry_id', 'finance_entries']]) {
    if (data[f]) {
      const ok = db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND contact_id = ?`).get(Number(data[f]), contactId);
      if (!ok) throw badRequest('Vínculo do anexo não pertence a este cadastro.');
      refs[f] = Number(data[f]);
    }
  }
  const opps = attachmentOpps(db, contactId, data.opportunity_ids);
  const team = source === 'equipe';
  const now = nowIso();
  const r = db
    .prepare(
      `INSERT INTO attachments (contact_id, proposal_id, contract_id, finance_entry_id, doc_type, filename, mime, size, content, status, valid_until, notes, description, purpose, source, uploaded_by, reviewed_by, reviewed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(contactId, refs.proposal_id ?? null, refs.contract_id ?? null, refs.finance_entry_id ?? null, docType, filename.slice(0, 200),
      MIME_BY_EXT[ext] || clean(data.mime) || 'application/octet-stream', content.length, content, team ? 'aprovado' : 'recebido',
      toDateOnly(data.valid_until) ?? null, clean(data.notes) ?? null, clean(data.description)?.slice(0, 300) ?? null, clean(data.purpose)?.slice(0, 300) ?? null, source, userId, team ? userId : null, team ? now : null, now);
  const id = Number(r.lastInsertRowid);
  setAttachmentOpps(db, id, opps);
  return id;
}

function uploadAttachment(db, user, contactId, data) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at) throw badRequest('Cadastro anonimizado.');
  return tx(db, () => {
    const id = insertAttachment(db, c.id, data, { userId: user.id });
    insertActivity(db, { contact_id: c.id, type: 'cadastro', notes: `Arquivo anexado: ${clean(data.filename)} (${optionLabel(db, 'tipo_documento', clean(data.doc_type) || 'outro')}).`, user_id: user.id, ref_type: 'attachment', ref_id: id });
    audit(db, user, 'attachment', id, 'anexado', { arquivo: clean(data.filename), tipo: clean(data.doc_type) || 'outro' }, c.id);
    return id;
  });
}

const ATTACH_META = 'id, contact_id, proposal_id, contract_id, finance_entry_id, doc_type, filename, mime, size, status, valid_until, notes, description, purpose, source, uploaded_by, reviewed_by, reviewed_at, created_at';

function listAttachments(db, contactId) {
  return db
    .prepare(`SELECT ${ATTACH_META.split(', ').map((c) => `a.${c}`).join(', ')}, u.name AS uploaded_by_name, r.name AS reviewed_by_name,
        (SELECT GROUP_CONCAT(opportunity_id) FROM attachment_opportunities ao WHERE ao.attachment_id = a.id) AS opp_ids
      FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by LEFT JOIN users r ON r.id = a.reviewed_by
      WHERE a.contact_id = ? AND a.status <> 'removido' ORDER BY a.created_at DESC`)
    .all(contactId)
    .map(({ opp_ids, ...a }) => ({ ...a, opportunity_ids: opp_ids ? String(opp_ids).split(',').map(Number) : [] }));
}

function getAttachment(db, user, id) {
  const a = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(id));
  if (!a || a.status === 'removido') throw notFound('Arquivo não encontrado.');
  loadContact(db, user, a.contact_id);
  audit(db, user, 'attachment', a.id, 'baixado', { arquivo: a.filename }, a.contact_id);
  return a;
}

function reviewAttachment(db, user, id, data) {
  const a = db.prepare(`SELECT ${ATTACH_META} FROM attachments WHERE id = ?`).get(Number(id));
  if (!a || a.status === 'removido') throw notFound('Arquivo não encontrado.');
  loadContact(db, user, a.contact_id, { write: true });
  const upd = {};
  if (data.status !== undefined) {
    if (!['pendente', 'recebido', 'aprovado', 'recusado', 'removido'].includes(data.status)) throw badRequest('Situação inválida.');
    // Remoção: liderança e administrador; quem anexou pode remover o próprio arquivo (aba Arquivos do painel)
    if (data.status === 'removido' && !isManager(user) && !(a.source === 'equipe' && a.uploaded_by === user.id)) throw badRequest('Apenas quem anexou, líderes de equipe e administradores removem arquivos.');
    upd.status = data.status;
    if (data.status === 'recusado' && !clean(data.notes)) throw badRequest('Informe o motivo da reprovação.');
    if (['aprovado', 'recusado'].includes(data.status)) {
      upd.reviewed_by = user.id;
      upd.reviewed_at = nowIso();
    }
  }
  if (data.doc_type !== undefined) {
    assertList(db, 'tipo_documento', data.doc_type, 'tipo de documento');
    upd.doc_type = data.doc_type;
  }
  if (data.valid_until !== undefined) upd.valid_until = toDateOnly(data.valid_until);
  if (data.notes !== undefined) upd.notes = clean(data.notes);
  if (data.description !== undefined) upd.description = clean(data.description)?.slice(0, 300) ?? null;
  if (data.purpose !== undefined) upd.purpose = clean(data.purpose)?.slice(0, 300) ?? null;
  const opps = data.opportunity_ids !== undefined ? attachmentOpps(db, a.contact_id, data.opportunity_ids) : null;
  const keys = Object.keys(upd);
  if (!keys.length && !opps) return;
  tx(db, () => {
    if (opps) setAttachmentOpps(db, a.id, opps);
    if (!keys.length) return;
    db.prepare(`UPDATE attachments SET ${keys.map((k) => `${k} = ?`).join(', ')}${upd.status === 'removido' ? ", content = X''" : ''} WHERE id = ?`).run(...keys.map((k) => upd[k] ?? null), a.id);
    audit(db, user, 'attachment', a.id, upd.status ? `situacao_${upd.status}` : 'alterado', { arquivo: a.filename, ...upd }, a.contact_id);
    if (a.source === 'cliente' && ['aprovado', 'recusado'].includes(upd.status)) {
      insertActivity(db, {
        contact_id: a.contact_id,
        type: 'cadastro',
        notes: `Documento enviado pelo cliente ${upd.status === 'aprovado' ? 'aprovado' : `reprovado${upd.notes ? ` (${upd.notes})` : ''}`}: ${a.filename}.`,
        user_id: user.id,
        ref_type: 'attachment',
        ref_id: a.id,
      });
    }
  });
}

/* ------------------------- Checklist obrigatório para a venda ------------------------- */

const SALE_FIELDS = {
  PF: [['name', 'Nome completo'], ['doc', 'CPF'], ['rg', 'RG'], ['phone1', 'Telefone 1'], ['email', 'E-mail'], ['birthplace', 'Naturalidade'],
    ['nationality', 'Nacionalidade'], ['sex', 'Sexo'], ['marital_status', 'Estado civil'], ['birth_date', 'Data de nascimento'],
    ['mother_name', 'Nome da mãe'], ['profession', 'Profissão'], ['income_range', 'Renda mensal']],
  PJ: [['legal_name', 'Razão social'], ['doc', 'CNPJ'], ['phone1', 'Telefone 1'], ['email', 'E-mail'], ['opening_date', 'Data de abertura'],
    ['main_activity', 'Atividade / CNAE'], ['revenue_range', 'Faturamento anual']],
};

function saleChecklist(db, contact) {
  const cfg = (getSetting(db, 'field_config') || {})[contact.kind === 'PJ' ? 'contact_pj' : 'contact_pf'] || {};
  const on = (f) => cfg[f]?.sale_required !== false && cfg[f]?.visible !== false;
  const items = [];
  const add = (key, label, group, ok, tab) => items.push({ key, label, group, ok: !!ok, tab });
  for (const [f, label] of SALE_FIELDS[contact.kind]) if (on(f)) add(f, label, 'Cadastro', contact[f], 'cadastro');
  if (contact.kind === 'PF') {
    const ms = contact.marital_status && db.prepare("SELECT flags FROM options WHERE list = 'estado_civil' AND value = ?").get(contact.marital_status);
    if (ms && JSON.parse(ms.flags || '{}').conjuge) {
      if (on('property_regime')) add('property_regime', 'Regime de bens', 'Cadastro', contact.property_regime, 'cadastro');
      if (on('spouse')) add('spouse', 'Dados do cônjuge (nome e CPF)', 'Relacionamentos', contact.spouse_name && contact.spouse_doc, 'relacionamentos');
    }
  } else if (on('legal_rep')) {
    const rep = db.prepare('SELECT 1 FROM partners WHERE contact_id = ? AND active = 1 AND is_legal_rep = 1').get(contact.id);
    add('legal_rep', 'Representante legal cadastrado', 'Relacionamentos', rep, 'relacionamentos');
  }
  if (on('address')) {
    const a = db.prepare('SELECT * FROM addresses WHERE contact_id = ? ORDER BY is_primary DESC, id LIMIT 1').get(contact.id);
    add('address', 'Endereço completo (CEP, logradouro, número, bairro, cidade, UF)', 'Endereço', a && a.cep && a.street && a.number && a.district && a.city && a.state, 'endereco');
  }
  const docs = (getSetting(db, 'doc_checklist') || {})[contact.kind] || [];
  const today = new Date().toISOString().slice(0, 10);
  for (const t of docs) {
    const rows = db.prepare("SELECT status, valid_until FROM attachments WHERE contact_id = ? AND doc_type = ? AND status IN ('recebido','aprovado','recusado') ORDER BY created_at DESC").all(contact.id, t);
    const valid = rows.find((r) => r.status === 'aprovado' && (!r.valid_until || r.valid_until >= today));
    let status = 'pendente';
    if (valid) status = 'aprovado';
    else if (rows.some((r) => r.status === 'recebido')) status = 'recebido';
    else if (rows.some((r) => r.status === 'aprovado')) status = 'vencido';
    else if (rows.length) status = 'recusado';
    items.push({ key: `doc:${t}`, label: optionLabel(db, 'tipo_documento', t), group: 'Documentos', ok: !!valid, tab: 'documentos', status, doc_type: t });
  }
  const missing = items.filter((i) => !i.ok);
  return { items, missing, complete: missing.length === 0 };
}

/* ------------------------- Link para o cliente atualizar os dados ------------------------- */

// Ficha do cliente: telefone e WhatsApp (sem "telefone 2"), órgão emissor do RG, dados bancários, preferência de
// pagamento (1ª parcela e demais) e a data/horário da ligação de confirmação
const FICHA_EXTRA = ['bank_name', 'bank_agency', 'bank_account', 'pay_first_method', 'pay_method', 'confirm_call_at'];
const EXTERNAL_FIELDS = {
  PF: ['name', 'doc', 'rg', 'rg_issuer', 'phone1', 'whatsapp', 'email', 'birthplace', 'nationality', 'sex', 'marital_status', 'property_regime',
    'birth_date', 'mother_name', 'profession', 'income_range', 'spouse_name', 'spouse_doc', 'spouse_profession', 'spouse_income_range', ...FICHA_EXTRA],
  PJ: ['legal_name', 'trade_name', 'doc', 'state_registration', 'phone1', 'whatsapp', 'email', 'opening_date', 'main_activity', 'revenue_range', 'website', ...FICHA_EXTRA],
};
// Exigidos para concluir a ficha (além dos campos da conferência da venda)
const FICHA_REQUIRED = {
  PF: [['rg_issuer', 'Órgão emissor do RG']],
  PJ: [],
  both: [['bank', 'Dados bancários (banco, agência e conta com dígito)'], ['pay_first_method', 'Forma de pagamento da 1ª parcela'], ['pay_method', 'Forma de pagamento das demais parcelas'], ['confirm_call_at', 'Data e horário da ligação de confirmação']],
};
const PAY_LABELS = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão de crédito' };
const CONSENTS = { lgpd: 'Tratamento dos dados pessoais conforme a LGPD (Lei 13.709/2018)', veracidade: 'As informações e os documentos enviados são verdadeiros e de minha responsabilidade' };
const PUBLIC_LISTS = ['sexo', 'estado_civil', 'regime_bens', 'faixa_renda', 'faixa_faturamento', 'tipo_documento', 'tipo_endereco', 'relacao_socio'];

/*
 * Só existe um link ativo por cadastro. Enquanto ele vale, o token fica guardado para a equipe poder copiá-lo de novo;
 * ao revogar ou expirar, o token é apagado e sobra apenas o hash (histórico de acessos).
 */
const LINK_COLS = `l.id, l.token, l.created_at, l.expires_at, l.first_used_at, l.last_used_at, l.access_count, l.submissions, l.revoked_at, l.revoke_reason,
  u.name AS created_by_name, r.name AS revoked_by_name`;

function clearExpiredTokens(db, contactId) {
  db.prepare('UPDATE client_links SET token = NULL WHERE contact_id = ? AND token IS NOT NULL AND expires_at <= ?').run(contactId, nowIso());
}

function activeClientLink(db, contactId) {
  clearExpiredTokens(db, contactId);
  return db
    .prepare(`SELECT ${LINK_COLS} FROM client_links l LEFT JOIN users u ON u.id = l.created_by LEFT JOIN users r ON r.id = l.revoked_by
      WHERE l.contact_id = ? AND l.revoked_at IS NULL AND l.expires_at > ? ORDER BY l.id DESC LIMIT 1`)
    .get(contactId, nowIso()) || null;
}

function clientLinkHistory(db, contactId) {
  const now = nowIso();
  return db
    .prepare(`SELECT ${LINK_COLS} FROM client_links l LEFT JOIN users u ON u.id = l.created_by LEFT JOIN users r ON r.id = l.revoked_by
      WHERE l.contact_id = ? ORDER BY l.id DESC LIMIT 20`)
    .all(contactId)
    .map(({ token, ...l }) => ({ ...l, status: l.revoked_at ? 'revogado' : l.expires_at <= now ? 'expirado' : 'ativo' }));
}

function createClientLink(db, user, contactId) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at) throw badRequest('Cadastro anonimizado.');
  if (c.active === 0) throw badRequest('Cadastro inativo: reative o cadastro para gerar o link.');
  if (activeClientLink(db, c.id)) throw new HttpError(409, 'Já existe um link de cadastro ativo. Copie o link atual ou revogue-o para gerar outro.');
  if (!phoneEndings(c).length) throw badRequest('Cadastre o celular do cliente antes de gerar o link: a ficha só abre com os 4 últimos dígitos do celular.');
  const days = Number(getSetting(db, 'client_link_days')) || 7;
  const token = randomToken(32);
  const expires = new Date(Date.now() + days * 86400000).toISOString();
  db.prepare('INSERT INTO client_links (token_hash, token, contact_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(sha256(token), token, c.id, user.id, nowIso(), expires);
  insertActivity(db, { contact_id: c.id, type: 'cadastro', notes: `Link de cadastro para o cliente gerado por ${user.name} (válido até ${new Date(expires).toLocaleDateString('pt-BR')}).`, user_id: user.id });
  audit(db, user, 'client_link', null, 'criado', { expira_em: expires }, c.id);
  return { token, expires_at: expires };
}

function revokeClientLinks(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  const reason = clean(data.reason) || null;
  const n = db.prepare('UPDATE client_links SET revoked_at = ?, revoked_by = ?, revoke_reason = ?, token = NULL WHERE contact_id = ? AND revoked_at IS NULL').run(nowIso(), user.id, reason, c.id).changes;
  if (n) insertActivity(db, { contact_id: c.id, type: 'cadastro', notes: `Link de cadastro revogado por ${user.name}${reason ? `: ${reason}` : ''}.`, user_id: user.id });
  audit(db, user, 'client_link', null, 'revogados', { quantidade: n, motivo: reason }, c.id);
  return n;
}

function resolveClientLink(db, token) {
  if (!token || typeof token !== 'string') throw new HttpError(401, 'Link inválido.');
  const link = db.prepare('SELECT * FROM client_links WHERE token_hash = ?').get(sha256(token));
  if (!link || link.revoked_at) throw new HttpError(401, 'Este link não é mais válido. Peça um novo ao seu consultor.');
  if (Date.parse(link.expires_at) < Date.now()) throw new HttpError(401, 'Este link expirou. Peça um novo ao seu consultor.');
  const c = db.prepare('SELECT * FROM contacts WHERE id = ?').get(link.contact_id);
  if (!c || c.anonymized_at || c.merged_into_id || c.active === 0) throw new HttpError(410, 'Cadastro indisponível. Fale com seu consultor.');
  return { link, contact: c };
}

/* ----- Proteção da ficha: o cliente informa os 4 últimos dígitos do celular antes de ver ou editar qualquer dado ----- */

const VERIFY_HOURS = 2;
const VERIFY_MAX_FAILS = 5;
const phoneEndings = (c) => [...new Set([c.whatsapp, c.phone1, c.phone2].map((v) => String(v || '').replace(/\D/g, '')).filter((d) => d.length >= 8).map((d) => d.slice(-4)))];
/** "Olá, Nome Sobrenome": primeiro e último nome (só isso aparece antes da verificação). */
const greetingName = (c) => {
  const parts = String((c.kind === 'PJ' ? c.contact_name || c.name : c.name) || '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0] || '';
};

/** Confere os 4 dígitos e devolve a chave de acesso da sessão (2 horas). 5 erros seguidos bloqueiam por 15 minutos. */
function publicVerify(db, token, data = {}) {
  const { link, contact } = resolveClientLink(db, token);
  const now = Date.now();
  if (link.verify_locked_until && Date.parse(link.verify_locked_until) > now) {
    const min = Math.ceil((Date.parse(link.verify_locked_until) - now) / 60000);
    throw new HttpError(429, `Por segurança, o acesso foi bloqueado depois de várias tentativas. Tente de novo em ${min} minuto(s) ou fale com seu especialista.`);
  }
  const endings = phoneEndings(contact);
  if (!endings.length) throw new HttpError(409, 'Não encontramos um celular no seu cadastro para confirmar o acesso. Fale com seu especialista.');
  const typed = String(data.digits || '').replace(/\D/g, '');
  if (typed.length !== 4) throw badRequest('Informe os 4 últimos dígitos do seu celular.');
  if (!endings.includes(typed)) {
    const fails = (link.verify_fails || 0) + 1;
    const lock = fails >= VERIFY_MAX_FAILS ? new Date(now + 15 * 60000).toISOString() : null;
    db.prepare('UPDATE client_links SET verify_fails = ?, verify_locked_until = COALESCE(?, verify_locked_until) WHERE id = ?').run(lock ? 0 : fails, lock, link.id);
    if (lock) {
      insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: 'Link de cadastro bloqueado por 15 minutos: 5 tentativas com os dígitos do celular incorretos.', source: 'cliente' });
      require('./notifications').notify(db, contact.owner_id, { kind: 'seguranca', level: 'warn', title: `Tentativas de acesso à ficha de ${contact.name}`, body: '5 tentativas com os dígitos do celular incorretos. O link foi bloqueado por 15 minutos.', link: `#/leads/${contact.id}/prevenda` });
      throw new HttpError(429, 'Dígitos incorretos. Por segurança, o acesso foi bloqueado por 15 minutos.');
    }
    throw badRequest(`Os dígitos não conferem com o celular do cadastro. Você ainda tem ${VERIFY_MAX_FAILS - fails} tentativa(s).`);
  }
  const key = randomToken(24);
  db.prepare('UPDATE client_links SET verify_hash = ?, verify_expires_at = ?, verify_fails = 0, verify_locked_until = NULL, verified_at = ? WHERE id = ?')
    .run(sha256(key), new Date(now + VERIFY_HOURS * 3600000).toISOString(), nowIso(), link.id);
  return { key, expires_in_hours: VERIFY_HOURS };
}

/** Link válido e acesso confirmado pelos 4 dígitos (chave enviada pelo navegador do cliente). */
function resolveVerified(db, token, key) {
  const r = resolveClientLink(db, token);
  const ok = key && r.link.verify_hash && r.link.verify_hash === sha256(String(key)) && r.link.verify_expires_at && Date.parse(r.link.verify_expires_at) > Date.now();
  if (!ok) throw new HttpError(401, 'Por segurança, confirme os 4 últimos dígitos do seu celular para continuar.', { needs_verification: true });
  return r;
}

/** Campos obrigatórios da ficha (os mesmos da conferência da venda), para destacar o que falta. */
function requiredFields(db, contact) {
  const cfg = (getSetting(db, 'field_config') || {})[contact.kind === 'PJ' ? 'contact_pj' : 'contact_pf'] || {};
  const on = (f) => cfg[f]?.sale_required !== false && cfg[f]?.visible !== false;
  const list = SALE_FIELDS[contact.kind].map(([f]) => f).filter(on);
  const spouse = contact.kind === 'PF' ? ['property_regime', 'spouse_name', 'spouse_doc'].filter((f) => on(f === 'property_regime' ? f : 'spouse')) : [];
  const extra = [...FICHA_REQUIRED[contact.kind], ...FICHA_REQUIRED.both].map(([f]) => f).flatMap((f) => (f === 'bank' ? ['bank_name', 'bank_agency', 'bank_account'] : [f]));
  return { fields: list, spouse, address: on('address') ? ['cep', 'street', 'number', 'district', 'city', 'state'] : [], extra };
}

/** O que ainda falta na ficha além da conferência da venda (banco, pagamento, ligação de confirmação…). */
function fichaMissing(contact) {
  return [...FICHA_REQUIRED[contact.kind], ...FICHA_REQUIRED.both]
    .filter(([f]) => (f === 'bank' ? !(contact.bank_name && contact.bank_agency && contact.bank_account) : !contact[f]))
    .map(([key, label]) => ({ key, label, group: 'Ficha' }));
}

/** Resumo da proposta aceita (estratégia, tipo de pessoa, segmento, crédito, prazo, redutor e seguro) no topo da ficha. */
function fichaProposal(db, link, contact) {
  const ps = db.prepare('SELECT proposal_id FROM pre_sales WHERE client_link_id = ? AND proposal_id IS NOT NULL ORDER BY id DESC LIMIT 1').get(link.id);
  let p = ps ? db.prepare('SELECT * FROM proposals WHERE id = ?').get(ps.proposal_id) : null;
  if (!p) p = db.prepare("SELECT * FROM proposals WHERE contact_id = ? AND status = 'aprovada' ORDER BY COALESCE(accepted_at, updated_at) DESC LIMIT 1").get(contact.id);
  if (!p) return null;
  const lbl = (list, v) => (v ? optionLabel(db, list, v) || v : null);
  const plan = p.product_id ? db.prepare('SELECT name, plan_code FROM products WHERE id = ?').get(p.product_id) : null;
  const adm = p.administrator_id ? db.prepare('SELECT name FROM administrators WHERE id = ?').get(p.administrator_id) : null;
  const modPct = p.payment_modality ? require('./catalog').modalityPct(db.prepare("SELECT value, label, flags FROM options WHERE list = 'modalidade_pagamento' AND value = ?").get(p.payment_modality)) : null;
  const reducer = p.payment_modality === 'parcela_integral' || modPct === 0 ? 'Integral' : p.reducer_pct != null ? `Redutor ${Number(p.reducer_pct).toLocaleString('pt-BR')}%` : lbl('modalidade_pagamento', p.payment_modality);
  return {
    code: p.code,
    strategy: lbl('estrategia', p.strategy),
    person_type: contact.kind === 'PJ' ? 'Pessoa jurídica' : 'Pessoa física',
    segment: lbl('categoria_credito', p.category),
    credit_value: p.credit_value,
    term_months: p.term_months,
    reducer,
    insurance: p.insurance_pct != null && p.insurance_pct > 0 ? `Sim (${Number(p.insurance_pct).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}% a.m.)` : 'Não',
    administrator: adm?.name || null,
    plan: plan ? [plan.plan_code, plan.name].filter(Boolean).join(' · ') : null,
  };
}

function publicForm(db, token, key) {
  const pre = resolveClientLink(db, token);
  let verified = true;
  try {
    resolveVerified(db, token, key);
  } catch {
    verified = false;
  }
  if (!verified) {
    // Antes da confirmação: só a saudação, sem nenhum dado do cadastro
    const lockedUntil = pre.link.verify_locked_until && Date.parse(pre.link.verify_locked_until) > Date.now() ? pre.link.verify_locked_until : null;
    return { needs_verification: true, greeting: greetingName(pre.contact), company: getSetting(db, 'company_name') || '', expires_at: pre.link.expires_at, locked_until: lockedUntil, has_phone: phoneEndings(pre.contact).length > 0 };
  }
  const { link, contact } = pre;
  const now = nowIso();
  // Conta como novo acesso só depois de 30 minutos sem atividade (recarregar a página não infla a contagem)
  const newVisit = !link.last_used_at || Date.parse(now) - Date.parse(link.last_used_at) > 30 * 60000;
  db.prepare('UPDATE client_links SET last_used_at = ?, first_used_at = COALESCE(first_used_at, ?), access_count = access_count + ? WHERE id = ?').run(now, now, newVisit ? 1 : 0, link.id);
  if (!link.first_used_at) insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: 'O cliente abriu o link de cadastro pela primeira vez.', source: 'cliente' });
  require('./sales').onClientLink(db, link.id, 'access');
  const values = {};
  for (const f of EXTERNAL_FIELDS[contact.kind]) values[f] = contact[f] ?? null;
  const address = db.prepare('SELECT cep, street, number, complement, district, city, state, notes FROM addresses WHERE contact_id = ? ORDER BY is_primary DESC, id LIMIT 1').get(contact.id) || null;
  const options = {};
  for (const l of PUBLIC_LISTS) options[l] = db.prepare('SELECT value, label, flags FROM options WHERE list = ? AND active = 1 ORDER BY position').all(l).map((o) => ({ ...o, flags: JSON.parse(o.flags || '{}') }));
  const check = saleChecklist(db, contact);
  const owner = contact.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(contact.owner_id) : null;
  return {
    kind: contact.kind,
    code: contact.code,
    values,
    address,
    partners: contact.kind === 'PJ' ? db.prepare('SELECT name, relation, is_legal_rep FROM partners WHERE contact_id = ? AND active = 1').all(contact.id) : [],
    documents: check.items.filter((i) => i.group === 'Documentos').map((i) => ({ type: i.key.slice(4), label: i.label, status: i.status })),
    options,
    consultant: owner?.name || null,
    company: getSetting(db, 'company_name') || '',
    completed: !!db.prepare("SELECT 1 FROM pre_sales WHERE client_link_id = ? AND completed_at IS NOT NULL").get(link.id),
    expires_at: link.expires_at,
    required: requiredFields(db, contact),
    proposal: fichaProposal(db, link, contact),
    pay_methods: Object.entries(PAY_LABELS).map(([value, label]) => ({ value, label })),
    consents: Object.entries(CONSENTS).map(([key, label]) => ({ key, label })),
    consented_at: link.consent_at || null,
    // Rascunho salvo automaticamente: o que o cliente digitou e ainda não salvou (inclusive campos com erro)
    draft: link.draft ? safeJson(link.draft) : null,
    draft_at: link.draft_at || null,
    support: supportInfo(db, contact),
  };
}

const safeJson = (v) => {
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** Quem atende o cliente que pede suporte pela ficha (especialista e WhatsApp). */
function supportInfo(db, contact) {
  const u = contact.owner_id ? db.prepare('SELECT name, whatsapp, phone FROM users WHERE id = ?').get(contact.owner_id) : null;
  const digitsOnly = String(u?.whatsapp || u?.phone || '').replace(/\D/g, '');
  return { name: u?.name || null, whatsapp: digitsOnly.length >= 10 ? (digitsOnly.length <= 11 ? `55${digitsOnly}` : digitsOnly) : null, company: getSetting(db, 'company_name') || '' };
}

/** Rascunho automático da ficha (a cada poucos segundos): guardado sem validação, para nada do que foi digitado se perder. */
function publicDraft(db, token, body = {}) {
  const { link } = resolveVerified(db, token, body.key);
  const draft = body.draft && typeof body.draft === 'object' ? JSON.stringify({ values: body.draft.values || {}, address: body.draft.address || {} }) : null;
  if (draft && draft.length > 60000) throw badRequest('Rascunho muito grande.');
  const at = nowIso();
  db.prepare('UPDATE client_links SET draft = ?, draft_at = ? WHERE id = ?').run(draft, draft ? at : null, link.id);
  return { ok: true, draft_at: draft ? at : null };
}

/** Horário da ligação de confirmação: no futuro, em até 60 dias, de segunda a sábado entre 8h e 20h (Brasília). */
function checkConfirmCall(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw badRequest('Data e horário da ligação de confirmação inválidos.');
  if (t < Date.now() + 30 * 60000) throw badRequest('Escolha um horário para a ligação de confirmação com pelo menos 30 minutos de antecedência.');
  if (t > Date.now() + 60 * 86400000) throw badRequest('Escolha uma data para a ligação de confirmação nos próximos 60 dias.');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const hour = Number(parts.hour);
  if (parts.weekday === 'Sun' || hour < 8 || hour >= 20) throw badRequest('A ligação de confirmação acontece de segunda a sábado, das 8h às 20h.');
}

/** Agenda (ou reagenda) a ligação de confirmação como tarefa do especialista no horário escolhido pelo cliente. */
function scheduleConfirmCall(db, contact, iso) {
  const title = 'Ligação de confirmação dos dados (ficha do cliente)';
  const when = new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const open = db.prepare("SELECT id FROM tasks WHERE contact_id = ? AND status = 'pendente' AND title = ?").get(contact.id, title);
  const now = nowIso();
  if (open) db.prepare('UPDATE tasks SET due_at = ?, notes = ?, updated_at = ? WHERE id = ?').run(iso, `Horário escolhido pelo cliente na ficha: ${when}.`, now, open.id);
  else require('./sales').addTask(db, { contact_id: contact.id, type: 'ligacao', priority: 'alta', assigned_to: contact.owner_id, title, notes: `Horário escolhido pelo cliente na ficha: ${when}. Confirme os dados antes de subir a proposta.`, due_at: iso });
  insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: `O cliente agendou a ligação de confirmação dos dados para ${when}.`, source: 'cliente' });
  require('./notifications').notify(db, contact.owner_id, { kind: 'agenda', title: `${contact.name} agendou a ligação de confirmação`, body: when, link: `#/leads/${contact.id}`, dedupe: true });
}

/** Pedido de suporte pelo botão fixo da ficha: vira tarefa e aviso para o especialista (até 10 por link, 1 a cada 2 minutos). */
function publicSupport(db, token, body = {}) {
  const { link, contact } = resolveClientLink(db, token);
  const msg = clean(body.message);
  if (!msg || msg.length < 3) throw badRequest('Escreva sua dúvida para o time da Vero.');
  if (msg.length > 1000) throw badRequest('Escreva até 1.000 caracteres.');
  if ((link.support_count || 0) >= 10) throw new HttpError(429, 'Você já enviou vários pedidos de suporte. Aguarde o contato do seu especialista.');
  if (link.support_last_at && Date.now() - Date.parse(link.support_last_at) < 2 * 60000) throw new HttpError(429, 'Recebemos seu pedido há pouco. Aguarde alguns minutos para enviar outro.');
  const now = nowIso();
  return tx(db, () => {
    db.prepare('UPDATE client_links SET support_count = support_count + 1, support_last_at = ? WHERE id = ?').run(now, link.id);
    require('./sales').addTask(db, { contact_id: contact.id, type: 'retorno', priority: 'alta', assigned_to: contact.owner_id, title: 'Cliente pediu suporte na ficha cadastral', notes: msg, due_at: new Date(Date.now() + 2 * 3600000).toISOString() });
    insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: `O cliente pediu suporte na ficha cadastral: ${msg}`, source: 'cliente' });
    require('./notifications').notify(db, contact.owner_id, { kind: 'cadastro', level: 'warn', title: `${contact.name} pediu suporte na ficha`, body: msg.slice(0, 140), link: `#/leads/${contact.id}` });
    audit(db, null, 'client_link', link.id, 'suporte_solicitado', {}, contact.id);
    return { ok: true, support: supportInfo(db, contact) };
  });
}

function notifyOwner(db, contact, text) {
  const exists = db.prepare("SELECT 1 FROM tasks WHERE contact_id = ? AND status = 'pendente' AND title = ?").get(contact.id, text);
  if (exists) return;
  const now = nowIso();
  db.prepare("INSERT INTO tasks (contact_id, type, title, due_at, assigned_to, created_at, updated_at) VALUES (?, 'outra', ?, ?, ?, ?, ?)").run(
    contact.id, text, new Date(Date.now() + 86400000).toISOString(), contact.owner_id, now, now,
  );
}

function publicSubmit(db, token, body) {
  const { link, contact } = resolveVerified(db, token, body.key);
  const { updateContact } = require('./contacts');
  const system = { id: null, role: 'admin', name: 'Cliente (link)' };
  const data = {};
  for (const f of EXTERNAL_FIELDS[contact.kind]) if (body.values && body.values[f] !== undefined) data[f] = body.values[f];
  if (contact.kind === 'PJ' && data.legal_name) data.name = contact.name; // o nome de exibição continua o mesmo
  // Ligação de confirmação: o navegador envia o horário com fuso (ISO); só um horário novo passa pela regra de agenda
  if (data.confirm_call_at !== undefined) {
    if (data.confirm_call_at === '' || data.confirm_call_at == null) data.confirm_call_at = null;
    else {
      const t = Date.parse(data.confirm_call_at);
      if (!Number.isFinite(t)) throw badRequest('Data e horário da ligação de confirmação inválidos.');
      const iso = new Date(t).toISOString();
      if (iso !== contact.confirm_call_at) checkConfirmCall(iso);
      data.confirm_call_at = iso;
    }
  }
  return tx(db, () => {
    let changed = false;
    try {
      changed = updateContact(db, system, contact.id, data).changed;
    } catch (e) {
      if (e.status === 409) throw new HttpError(409, 'Algum dado informado (CPF/CNPJ, telefone ou e-mail) já consta em outro cadastro. Fale com seu consultor.');
      throw e;
    }
    if (body.address && typeof body.address === 'object') {
      const cur = db.prepare('SELECT id FROM addresses WHERE contact_id = ? ORDER BY is_primary DESC, id LIMIT 1').get(contact.id);
      const a = {};
      for (const f of ['cep', 'street', 'number', 'complement', 'district', 'city', 'state', 'notes']) if (body.address[f] !== undefined) a[f] = body.address[f];
      if (Object.values(a).some((v) => clean(v))) {
        saveAddress(db, system, contact.id, cur ? { ...a, id: cur.id } : { ...a, is_primary: true }, { system: true });
        changed = true;
      }
    }
    db.prepare('UPDATE client_links SET submissions = submissions + 1, last_used_at = ?, draft = NULL, draft_at = NULL WHERE id = ?').run(nowIso(), link.id);
    const after = db.prepare('SELECT confirm_call_at FROM contacts WHERE id = ?').get(contact.id);
    if (after.confirm_call_at && after.confirm_call_at !== contact.confirm_call_at) scheduleConfirmCall(db, { ...contact }, after.confirm_call_at);
    if (changed) {
      insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: 'O cliente atualizou os próprios dados pelo link.', source: 'cliente' });
      notifyOwner(db, contact, 'Conferir dados atualizados pelo cliente');
    }
    return { ok: true, changed };
  });
}

function publicUpload(db, token, body) {
  const { contact } = resolveVerified(db, token, body.key);
  return tx(db, () => {
    const id = insertAttachment(db, contact.id, { ...body, proposal_id: undefined, contract_id: undefined, finance_entry_id: undefined }, { source: 'cliente' });
    insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: `O cliente enviou um arquivo pelo link: ${clean(body.filename)} (${optionLabel(db, 'tipo_documento', clean(body.doc_type) || 'outro')}).`, source: 'cliente', ref_type: 'attachment', ref_id: id });
    audit(db, null, 'attachment', id, 'enviado_pelo_cliente', { arquivo: clean(body.filename) }, contact.id);
    notifyOwner(db, contact, 'Conferir documentos enviados pelo cliente');
    require('./notifications').notify(db, contact.owner_id, { kind: 'documento', title: `${contact.name} enviou um documento pelo link`, body: `${optionLabel(db, 'tipo_documento', body.doc_type) || 'Documento'}: confira e aprove ou reprove.`, link: `#/leads/${contact.id}/documentos`, dedupe: true });
    return { ok: true };
  });
}

/**
 * O cliente conclui o cadastro: dados obrigatórios preenchidos e documentos enviados (a validação dos documentos
 * continua com a equipe). Atualiza a pré-venda para "Concluído pelo cliente".
 */
function publicComplete(db, token, key, consents = {}) {
  const { link, contact } = resolveVerified(db, token, key);
  const check = saleChecklist(db, contact);
  const missing = [...check.items.filter((i) => (i.group === 'Documentos' ? !['recebido', 'aprovado'].includes(i.status) : !i.ok)), ...fichaMissing(contact)];
  const notAgreed = Object.keys(CONSENTS).filter((k) => consents?.[k] !== true && consents?.[k] !== 'true');
  if (notAgreed.length) missing.push({ key: 'consents', label: 'Aceite da LGPD e da veracidade dos dados', group: 'Conclusão' });
  if (missing.length) throw badRequest(`Ainda falta: ${missing.map((m) => m.label).join('; ')}.`, { missing: missing.map((m) => ({ key: m.key, label: m.label, group: m.group })) });
  return tx(db, () => {
    const now = nowIso();
    // Aceite registrado com data e hora (LGPD e veracidade das informações), para proteger o cadastro no futuro
    db.prepare('UPDATE client_links SET submissions = submissions + 1, last_used_at = ?, consent_at = ?, consents = ? WHERE id = ?')
      .run(now, now, JSON.stringify(Object.fromEntries(Object.entries(CONSENTS).map(([k, label]) => [k, { label, at: now }]))), link.id);
    audit(db, null, 'client_link', link.id, 'aceite_lgpd', { aceites: Object.keys(CONSENTS), em: now }, contact.id);
    insertActivity(db, { contact_id: contact.id, type: 'cadastro', notes: `O cliente concluiu o cadastro pelo link e enviou os documentos para conferência. Aceites registrados: ${Object.values(CONSENTS).join('; ')}.`, source: 'cliente' });
    require('./sales').onClientLink(db, link.id, 'complete');
    return { ok: true };
  });
}

async function publicCep(db, token, cep, key) {
  resolveVerified(db, token, key);
  return lookupCep(cep);
}

/* ------------------------- Pós-venda ------------------------- */

function postSaleItems(db, contactId) {
  const c = db.prepare('SELECT COALESCE(postsale_started_at, converted_at) AS started FROM contacts WHERE id = ?').get(contactId);
  const tl = require('./postsale').timeline(db, contactId, c?.started);
  const by = db.prepare('SELECT p.item, u.name AS done_by_name FROM post_sale_items p LEFT JOIN users u ON u.id = p.done_by WHERE p.contact_id = ? AND p.contract_id IS NULL').all(contactId);
  return tl.map((t) => ({ ...t, done_by_name: by.find((x) => x.item === t.item)?.done_by_name || null }));
}

/** Marca, desmarca ou marca como "não se aplica" (com motivo) uma etapa do pós-venda e avança o funil. */
function togglePostSale(db, user, contactId, data) {
  const c = loadContact(db, user, contactId, { write: true });
  const item = clean(data.item);
  assertList(db, 'etapa_pos_venda', item, 'etapa de pós-venda');
  const done = !!data.done || !!data.skip;
  const skipped = !!data.skip;
  if (skipped && !clean(data.notes)) throw badRequest('Informe por que esta etapa não se aplica.');
  tx(db, () => {
    require('./postsale').setItem(db, c.id, item, { done, skipped, userId: user.id, notes: clean(data.notes) ?? null });
    if (done) insertActivity(db, { contact_id: c.id, type: 'observacao', notes: `Pós-venda: ${optionLabel(db, 'etapa_pos_venda', item)}${skipped ? ' (não se aplica)' : ''}.${data.notes ? ` ${clean(data.notes)}` : ''}`, user_id: user.id });
    audit(db, user, 'post_sale', null, skipped ? 'nao_se_aplica' : done ? 'concluido' : 'reaberto', { item }, c.id);
    require('./postsale').syncTimeline(db, c.id, user.id);
  });
}

function markPostSale(db, userId, contactId, item, notes) {
  if (!db.prepare("SELECT 1 FROM options WHERE list = 'etapa_pos_venda' AND value = ? AND active = 1").get(item)) return;
  const cur = db.prepare('SELECT id, done_at FROM post_sale_items WHERE contact_id = ? AND contract_id IS NULL AND item = ?').get(contactId, item);
  if (cur?.done_at) return;
  require('./postsale').setItem(db, contactId, item, { done: true, userId, notes });
  require('./postsale').syncTimeline(db, contactId, userId);
}

/* ------------------------- Pesquisa de satisfação (NPS) por link ------------------------- */

// NPS reformulado por pilares (planilha "Pilares do NPS"): nota geral de 0 a 10 + 7 pilares de 1 a 5 com peso, meta mínima
// e ação de governança quando o pilar fica em 3 ou menos. Score dos pilares (0–100) = média ponderada × 20.
const NPS_PILLARS = [
  { key: 'marca', label: 'Empresa & Marca', weight: 0.15, goal: 4.2, owner: 'Liderança / Marca', action: 'Abrir ticket de reputação e revisar a comunicação', q: 'De 1 a 5, como você avalia a confiança e a solidez transmitidas pela {empresa}?' },
  { key: 'processo', label: 'Processo (Jornada & CRM)', weight: 0.15, goal: 4.2, owner: 'Ops / Pós-venda', action: 'Auditar o SLA de handoff e os gargalos no CRM', q: 'De 1 a 5, como você avalia a organização, os prazos e a fluidez do processo desde o fechamento?' },
  { key: 'venda', label: 'Venda (R1 / Proposta)', weight: 0.15, goal: 4.3, owner: 'Comercial / Gestão', action: 'Revisar a gravação e a proposta com o closer', q: 'De 1 a 5, o quanto a proposta apresentada na venda correspondeu ao seu objetivo e orçamento?' },
  { key: 'atendimento', label: 'Especialista & Atendimento', weight: 0.15, goal: 4.4, owner: 'Coordenação do pós-venda', action: 'Coaching individual e plano de retorno', q: 'De 1 a 5, como você avalia a clareza, a escuta e o tempo de resposta do especialista que te atendeu?' },
  { key: 'clareza', label: 'Clareza & Transparência', weight: 0.15, goal: 4.5, owner: 'Pós-venda / Compliance', action: 'Reunião de alinhamento de regras (obrigatória)', q: 'De 1 a 5, quão claras foram as explicações sobre regras, taxas, reajustes e prazos do consórcio?' },
  { key: 'onboarding', label: 'Onboarding', weight: 0.1, goal: 4.3, owner: 'Onboarding', action: 'Checklist de ativação e contato em 24 h', q: 'De 1 a 5, como foi a transição da venda para o pós-venda e a ativação inicial da sua cota?' },
  { key: 'estrategia', label: 'Estratégia de Cota', weight: 0.15, goal: 4.2, owner: 'Especialista de cota', action: 'Reunião de reavaliação estratégica', q: 'De 1 a 5, o quanto o plano de estratégia (lances, assembleias e prazos) atende ao seu momento atual?' },
];
// Perguntas abertas: "gargalo" aparece com NPS até 8 ou pilar até 3; "destaque" com NPS 9+ ou pilar 4+; "melhoria" sempre (opcional)
const NPS_OPEN = [
  { key: 'gargalo', when: 'baixo', label: 'Se houve algum ponto abaixo do esperado, em qual etapa ou pilar isso ocorreu e o que faltou?' },
  { key: 'destaque', when: 'alto', label: 'O que funcionou melhor na sua experiência até aqui?' },
  { key: 'melhoria', when: 'sempre', label: 'Se pudesse mudar uma única coisa na operação ou no atendimento hoje, o que seria?' },
];
// Compatibilidade: pares [chave, rótulo] dos pilares e rótulos das perguntas da versão anterior (pesquisas antigas)
const NPS_QUESTIONS = NPS_PILLARS.map((p) => [p.key, p.label]);
const NPS_LEGACY_LABELS = { agilidade: 'Agilidade do processo (versão anterior)', confianca: 'Confiança na empresa (versão anterior)' };

/** Score dos pilares de 0 a 100: média ponderada das notas de 1 a 5 respondidas × 20. */
function pillarScore(answers = {}) {
  let sum = 0;
  let w = 0;
  for (const p of NPS_PILLARS) {
    const v = Number(answers?.[p.key]);
    if (Number.isInteger(v) && v >= 1 && v <= 5) {
      sum += p.weight * v;
      w += p.weight;
    }
  }
  return w ? Math.round(((sum / w) * 20) * 10) / 10 : null;
}

/** Alerta de insatisfação: detrator (0–6) ou qualquer pilar em 3 ou menos, com a ação de governança de cada pilar. */
function npsAlertReasons(score, answers = {}) {
  const out = [];
  if (score != null && score <= 6) out.push({ kind: 'detrator', text: `NPS ${score} (detrator): contato em até 24 h` });
  for (const p of NPS_PILLARS) {
    const v = Number(answers?.[p.key]);
    if (Number.isInteger(v) && v <= 3) out.push({ kind: 'pilar', pillar: p.key, label: p.label, value: v, action: p.action, owner: p.owner, text: `${p.label}: ${v}/5 — ${p.action}` });
  }
  return out;
}

function npsStatus(r, now = nowIso()) {
  if (r.cancelled_at) return 'cancelada';
  if (r.answered_at) return 'respondida';
  if (r.expires_at <= now) return 'expirada';
  return 'pendente';
}

function listNps(db, contactId) {
  const now = nowIso();
  return db
    .prepare(`SELECT n.*, u.name AS created_by_name, x.name AS cancelled_by_name, k.code AS contract_code FROM nps_surveys n
      LEFT JOIN users u ON u.id = n.created_by LEFT JOIN users x ON x.id = n.cancelled_by LEFT JOIN contracts k ON k.id = n.contract_id
      WHERE n.contact_id = ? ORDER BY n.id DESC`)
    .all(contactId)
    .map(({ token_hash, ...r }) => {
      const status = npsStatus(r, now);
      return { ...r, token: status === 'pendente' ? r.token : null, answers: r.answers ? JSON.parse(r.answers) : null, open_answers: r.open_answers ? JSON.parse(r.open_answers) : null, alert_reasons: r.alert_reasons ? JSON.parse(r.alert_reasons) : [], status };
    });
}

function createNps(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at) throw badRequest('Cadastro anonimizado.');
  if (c.active === 0) throw badRequest('Cadastro inativo: reative o cadastro para enviar a pesquisa.');
  if (listNps(db, c.id).some((n) => n.status === 'pendente')) throw new HttpError(409, 'Já existe uma pesquisa aguardando resposta. Copie o link atual ou cancele-a (com justificativa) para gerar outra.');
  let contractId = null;
  if (data.contract_id) {
    const k = db.prepare('SELECT id FROM contracts WHERE id = ? AND contact_id = ?').get(Number(data.contract_id), c.id);
    if (!k) throw badRequest('Produto contratado não pertence a este cadastro.');
    contractId = k.id;
  }
  const days = Number(getSetting(db, 'nps_link_days')) || 15;
  const token = randomToken(32);
  const now = nowIso();
  const expires = new Date(Date.now() + days * 86400000).toISOString();
  const { nextCode } = require('../db');
  return tx(db, () => {
    const code = nextCode(db, 'nps', 'NPS');
    const r = db.prepare('INSERT INTO nps_surveys (code, contact_id, contract_id, token_hash, token, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(code, c.id, contractId, sha256(token), token, user.id, now, expires);
    insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Pesquisa de satisfação ${code} gerada por ${user.name} (válida até ${new Date(expires).toLocaleDateString('pt-BR')}).`, user_id: user.id });
    audit(db, user, 'nps', Number(r.lastInsertRowid), 'criada', { code, expira_em: expires }, c.id);
    return { id: Number(r.lastInsertRowid), code, token, expires_at: expires };
  });
}

/** Pesquisas nunca são excluídas: apenas canceladas, sempre com justificativa. */
function cancelNps(db, user, id, data = {}) {
  const n = db.prepare('SELECT * FROM nps_surveys WHERE id = ?').get(Number(id));
  if (!n) throw notFound('Pesquisa não encontrada.');
  loadContact(db, user, n.contact_id, { write: true });
  if (n.answered_at) throw badRequest('Pesquisa já respondida não pode ser cancelada.');
  if (n.cancelled_at) throw badRequest('Pesquisa já cancelada.');
  const reason = clean(data.reason);
  if (!reason) throw badRequest('Informe a justificativa do cancelamento.');
  tx(db, () => {
    db.prepare('UPDATE nps_surveys SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, token = NULL WHERE id = ?').run(nowIso(), user.id, reason, n.id);
    insertActivity(db, { contact_id: n.contact_id, type: 'pos_venda', notes: `Pesquisa de satisfação ${n.code} cancelada por ${user.name}: ${reason}`, user_id: user.id });
    audit(db, user, 'nps', n.id, 'cancelada', { motivo: reason }, n.contact_id);
  });
}

function resolveNps(db, token) {
  if (!token || typeof token !== 'string') throw new HttpError(401, 'Link inválido.');
  const n = db.prepare('SELECT * FROM nps_surveys WHERE token_hash = ?').get(sha256(token));
  if (!n) throw new HttpError(401, 'Link inválido.');
  const c = db.prepare('SELECT * FROM contacts WHERE id = ?').get(n.contact_id);
  if (!c || c.anonymized_at || c.merged_into_id) throw new HttpError(410, 'Pesquisa indisponível.');
  return { survey: n, contact: c };
}

function publicNpsForm(db, token) {
  const { survey, contact } = resolveNps(db, token);
  const status = npsStatus(survey);
  if (status === 'pendente') {
    const now = nowIso();
    db.prepare('UPDATE nps_surveys SET first_access_at = COALESCE(first_access_at, ?), last_access_at = ? WHERE id = ?').run(now, now, survey.id);
  }
  const owner = contact.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(contact.owner_id) : null;
  return {
    status,
    company: getSetting(db, 'company_name') || '',
    first_name: String(contact.kind === 'PJ' ? contact.trade_name || contact.name : contact.name).split(/\s+/)[0],
    consultant: owner?.name || null,
    version: 2,
    questions: NPS_PILLARS.map((p) => ({ key: p.key, label: p.q.replace('{empresa}', getSetting(db, 'company_name') || 'Vero Consórcios'), pillar: p.label })),
    open_questions: NPS_OPEN.map(({ key, label, when }) => ({ key, label, when })),
    reasons: db.prepare("SELECT value, label FROM options WHERE list = 'motivo_insatisfacao' AND active = 1 ORDER BY position").all(),
    expires_at: survey.expires_at,
  };
}

async function publicNpsSubmit(db, token, body = {}) {
  const res = npsSubmitTx(db, token, body);
  if (res.alert) {
    try {
      await sendNpsAlert(db, res.survey_id);
    } catch (e) {
      console.error('Falha ao enviar o alerta de NPS por e-mail:', e.message);
    }
  }
  return { ok: true };
}

function npsSubmitTx(db, token, body = {}) {
  const { survey, contact } = resolveNps(db, token);
  const status = npsStatus(survey);
  if (status === 'respondida') throw badRequest('Esta pesquisa já foi respondida. Obrigado!');
  if (status !== 'pendente') throw new HttpError(410, status === 'expirada' ? 'Esta pesquisa expirou.' : 'Esta pesquisa foi cancelada.');
  const score = Number(body.score);
  if (body.score === '' || body.score == null || !Number.isInteger(score) || score < 0 || score > 10) throw badRequest('Escolha uma nota de 0 a 10.');
  const answers = {};
  for (const p of NPS_PILLARS) {
    const v = body.answers?.[p.key];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw badRequest('As notas dos pilares vão de 1 a 5.');
    answers[p.key] = n;
  }
  const open = {};
  for (const q of NPS_OPEN) {
    const v = clean(body.open?.[q.key]);
    if (v) open[q.key] = v.slice(0, 1500);
  }
  const comment = clean(body.comment) ? clean(body.comment).slice(0, 2000) : null;
  const reason = clean(body.reason);
  if (reason && !db.prepare("SELECT 1 FROM options WHERE list = 'motivo_insatisfacao' AND value = ?").get(reason)) throw badRequest('Motivo inválido.');
  const now = nowIso();
  const category = score >= 9 ? 'promotor' : score >= 7 ? 'neutro' : 'detrator';
  const pScore = pillarScore(answers);
  const reasons = npsAlertReasons(score, answers);
  return tx(db, () => {
    db.prepare(`UPDATE nps_surveys SET answered_at = ?, score = ?, answers = ?, comment = ?, dissatisfaction_reason = ?, token = NULL, pillar_score = ?, open_answers = ?,
      alert = ?, alert_reasons = ?, version = 2 WHERE id = ?`)
      .run(now, score, JSON.stringify(answers), comment, score <= 8 || reasons.length ? reason ?? null : null, pScore, Object.keys(open).length ? JSON.stringify(open) : null, reasons.length ? 1 : 0, reasons.length ? JSON.stringify(reasons) : null, survey.id);
    db.prepare('UPDATE contacts SET nps_score = ?, nps_comment = ?, nps_at = ? WHERE id = ?').run(score, comment, now, contact.id);
    insertActivity(db, { contact_id: contact.id, type: 'pos_venda', notes: `Pesquisa de satisfação ${survey.code} respondida: nota ${score} (${category})${pScore != null ? `, score dos pilares ${pScore}` : ''}.${comment ? ` Observação: ${comment}` : ''}${open.gargalo ? ` Gargalo: ${open.gargalo}` : ''}`, source: 'cliente' });
    audit(db, null, 'nps', survey.id, 'respondida', { nota: score, score_pilares: pScore, alerta: reasons.length > 0 }, contact.id);
    const responsible = contact.postsale_owner_id || contact.owner_id;
    if (category === 'detrator') {
      const t = nowIso();
      db.prepare("INSERT INTO tasks (contact_id, type, title, due_at, assigned_to, priority, created_at, updated_at) VALUES (?, 'pos_venda', ?, ?, ?, 'urgente', ?, ?)").run(
        contact.id, `Tratar avaliação NPS ${survey.code} (nota ${score})`, new Date(Date.now() + 86400000).toISOString(), responsible, t, t,
      );
    } else if (reasons.length) {
      // Pilar insatisfeito (3 ou menos) mesmo com nota boa: o pós-venda registra a tratativa e dá retorno ao cliente
      const t = nowIso();
      db.prepare("INSERT INTO tasks (contact_id, type, title, notes, due_at, assigned_to, priority, created_at, updated_at) VALUES (?, 'pos_venda', ?, ?, ?, ?, 'alta', ?, ?)").run(
        contact.id, `Tratar avaliação NPS ${survey.code} (pilar insatisfeito)`, reasons.map((r) => r.text).join('\n'), new Date(Date.now() + 2 * 86400000).toISOString(), responsible, t, t,
      );
    }
    const why = reason ? ` Motivo: ${optionLabel(db, 'motivo_insatisfacao', reason)}.` : '';
    require('./notifications').notify(db, [responsible, contact.owner_id], {
      kind: 'nps',
      level: category === 'detrator' ? 'danger' : category === 'neutro' ? 'warn' : 'ok',
      title: `${contact.name} respondeu a pesquisa de satisfação: nota ${score}`,
      body: category === 'detrator' ? `Cliente insatisfeito (detrator).${why} Trate em até 24 h.` : category === 'neutro' ? `Cliente neutro.${why}` : 'Cliente promotor: bom momento para pedir indicações.',
      link: '#/posvenda?aba=nps',
    });
    // Funil de pós-venda: NPS respondido; a nota decide se as indicações serão pedidas
    require('./postsale').syncTimeline(db, contact.id, null);
    return { ok: true, alert: reasons.length > 0, survey_id: survey.id };
  });
}

/**
 * Alerta de insatisfação por e-mail para a direção (administradores e e-mails configurados) e o líder da equipe do
 * especialista: ação imediata. O especialista não recebe este e-mail (ele já tem a tarefa de tratativa no CRM).
 */
async function sendNpsAlert(db, surveyId) {
  const n = db.prepare('SELECT * FROM nps_surveys WHERE id = ?').get(surveyId);
  if (!n || !n.alert) return null;
  const c = db.prepare('SELECT id, name, code, owner_id, postsale_owner_id FROM contacts WHERE id = ?').get(n.contact_id);
  const ownerId = c.postsale_owner_id || c.owner_id;
  const owner = ownerId ? db.prepare('SELECT u.id, u.name, u.email, t.leader_id FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = ?').get(ownerId) : null;
  const leader = owner?.leader_id && owner.leader_id !== owner.id ? db.prepare('SELECT id, name, email FROM users WHERE id = ? AND active = 1').get(owner.leader_id) : null;
  const direction = db.prepare("SELECT id, email FROM users WHERE role = 'admin' AND active = 1").all();
  const extra = (getSetting(db, 'nps_alert_emails') || []).filter(Boolean);
  const to = [...new Set([...direction.map((u) => u.email), ...(leader ? [leader.email] : []), ...extra].map((e) => String(e || '').trim().toLowerCase()).filter((e) => /@/.test(e) && e !== String(owner?.email || '').toLowerCase()))];
  const reasons = JSON.parse(n.alert_reasons || '[]');
  // Aviso no CRM para a direção e o líder (o e-mail pode não estar configurado)
  require('./notifications').notify(db, [...direction.map((u) => u.id), leader?.id].filter((id) => id && id !== ownerId), {
    kind: 'nps', level: 'danger', title: `Insatisfação no NPS: ${c.name}`, body: reasons.map((r) => r.text).join(' · ').slice(0, 240), link: '#/posvenda?aba=nps',
  });
  if (!to.length) {
    db.prepare('UPDATE nps_surveys SET alert_email_status = ? WHERE id = ?').run('sem_destinatario', n.id);
    return { sent: false, reason: 'sem_destinatario' };
  }
  const company = getSetting(db, 'company_name') || 'Vero Consórcios';
  const open = n.open_answers ? JSON.parse(n.open_answers) : {};
  const lines = [
    `Cliente: ${c.name} (${c.code})`,
    `Responsável pós-venda: ${owner?.name || '—'}`,
    `Nota NPS: ${n.score}${n.pillar_score != null ? ` · Score dos pilares: ${n.pillar_score}` : ''}`,
    '',
    'Pontos de atenção:',
    ...reasons.map((r) => `- ${r.text}`),
    ...(open.gargalo ? ['', `O que o cliente disse que faltou: ${open.gargalo}`] : []),
    ...(n.comment ? ['', `Observação do cliente: ${n.comment}`] : []),
    '',
    'Ação imediata: registre a tratativa em Pós-venda › Satisfação (NPS) no CRM.',
  ];
  const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#0f1b2d"><h2 style="margin:0 0 8px">Alerta de insatisfação no NPS</h2>${lines.map((l) => (l ? `<div>${escHtml(l)}</div>` : '<br>')).join('')}</div>`;
  const subject = `[${company}] Alerta de insatisfação — ${c.name} (NPS ${n.score})`;
  const r = await require('./mailer').sendMail(db, { to: to[0], subject, text: lines.join('\n'), html });
  // Demais destinatários: um e-mail para cada (o SMTP envia para um destinatário por vez)
  for (const extraTo of to.slice(1)) {
    try {
      await require('./mailer').sendMail(db, { to: extraTo, subject, text: lines.join('\n'), html });
    } catch {
      /* segue para os próximos */
    }
  }
  const status = r.sent ? 'enviado' : r.reason === 'nao_configurado' ? 'sem_smtp' : 'erro';
  db.prepare('UPDATE nps_surveys SET alert_email_at = ?, alert_email_status = ? WHERE id = ?').run(nowIso(), status, n.id);
  audit(db, null, 'nps', n.id, 'alerta_email', { destinatarios: to.length, status }, c.id);
  return { sent: !!r.sent, status, to };
}

/* ------------------------- Estratégia de lance por produto contratado ------------------------- */

const BID_TYPES = { embutido: 'Lance embutido', fixo: 'Lance fixo', livre: 'Lance livre', fidelidade: 'Lance fidelidade', retido: 'Lance retido/troca' };

/** Histórico da estratégia da cota: sequência 1, 2, 3… com quem registrou, data, hora e o recibo anexado. */
function bidHistory(db, contractId) {
  const rows = db
    .prepare(`SELECT h.*, u.name AS created_by_name, a.filename AS attachment_name FROM bid_strategy_history h LEFT JOIN users u ON u.id = h.created_by
      LEFT JOIN attachments a ON a.id = h.attachment_id WHERE h.contract_id = ? ORDER BY h.created_at DESC, h.id DESC`)
    .all(contractId);
  return rows.map((r, i) => ({ ...r, seq: rows.length - i }));
}

function listBidStrategies(db, contactId) {
  return db
    .prepare(`SELECT b.*, u.name AS updated_by_name FROM bid_strategies b LEFT JOIN users u ON u.id = b.updated_by WHERE b.contact_id = ?`)
    .all(contactId)
    .map((b) => ({ ...b, history: bidHistory(db, b.contract_id) }));
}

const yes = (v) => v === true || v === 'sim' || v === '1' || v === 1 || v === 'true';
const pctOf = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));

/**
 * Registro de estratégia da cota (pós-venda): vai ofertar lance, FGTS, tipo de lance, % de lance embutido, recibo ou
 * comprovante do lance (PDF da administradora) e observação. Cada registro entra no histórico numerado.
 */
function saveBidStrategy(db, user, contractId, data) {
  const k = db.prepare('SELECT * FROM contracts WHERE id = ?').get(Number(contractId));
  if (!k) throw notFound('Produto contratado não encontrado.');
  const c = loadContact(db, user, k.contact_id, { write: true });
  const willBid = yes(data.will_bid);
  const row = { will_bid: willBid ? 1 : 0, bid_type: null, bid_pct: null, embedded_pct: null, use_embedded: 0, use_fgts: willBid && yes(data.use_fgts) ? 1 : 0, notes: clean(data.notes) ?? null };
  if (willBid) {
    const t = clean(data.bid_type);
    if (!BID_TYPES[t]) throw badRequest('Escolha o tipo de lance: embutido, fixo, livre, fidelidade ou retido/troca.');
    row.bid_type = t;
    const pct = pctOf(data.bid_pct);
    if (t === 'livre' && (pct == null || !Number.isFinite(pct) || pct <= 0 || pct > 100)) throw badRequest('Informe o percentual do lance livre (entre 0 e 100%).');
    if (pct != null && (!Number.isFinite(pct) || pct <= 0 || pct > 100)) throw badRequest('Percentual do lance inválido (entre 0 e 100%).');
    if (['livre', 'fixo'].includes(t)) row.bid_pct = pct;
    const emb = pctOf(data.embedded_pct);
    if (emb != null && (!Number.isFinite(emb) || emb < 0 || emb > 100)) throw badRequest('% de lance embutido inválido (entre 0 e 100%).');
    row.embedded_pct = emb;
    row.use_embedded = ['embutido', 'fidelidade'].includes(t) || yes(data.use_embedded) || (emb != null && emb > 0) ? 1 : 0;
  }
  if (row.notes && row.notes.length > 2000) throw badRequest('Observação: use até 2.000 caracteres.');
  const now = nowIso();
  return tx(db, () => {
    // Recibo ou comprovante do lance: arquivo novo (vai para os documentos do cliente, ligado à cota) ou um já anexado
    let attachmentId = null;
    if (data.receipt && data.receipt.content_base64) {
      attachmentId = insertAttachment(db, c.id, { filename: data.receipt.filename, content_base64: data.receipt.content_base64, mime: data.receipt.mime, doc_type: 'recibo_lance', contract_id: k.id, notes: `Recibo/comprovante de lance — ${k.code}` }, { userId: user.id });
    } else if (data.attachment_id) {
      const a = db.prepare("SELECT id FROM attachments WHERE id = ? AND contact_id = ? AND status <> 'removido'").get(Number(data.attachment_id), c.id);
      if (!a) throw badRequest('Anexo não encontrado neste cadastro.');
      attachmentId = a.id;
    }
    const cur = db.prepare('SELECT id, attachment_id FROM bid_strategies WHERE contract_id = ?').get(k.id);
    if (cur) {
      db.prepare('UPDATE bid_strategies SET will_bid = ?, bid_type = ?, bid_pct = ?, embedded_pct = ?, use_embedded = ?, use_fgts = ?, notes = ?, attachment_id = COALESCE(?, attachment_id), updated_by = ?, updated_at = ? WHERE id = ?')
        .run(row.will_bid, row.bid_type, row.bid_pct, row.embedded_pct, row.use_embedded, row.use_fgts, row.notes, attachmentId, user.id, now, cur.id);
    } else {
      db.prepare('INSERT INTO bid_strategies (contract_id, contact_id, will_bid, bid_type, bid_pct, embedded_pct, use_embedded, use_fgts, notes, attachment_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(k.id, c.id, row.will_bid, row.bid_type, row.bid_pct, row.embedded_pct, row.use_embedded, row.use_fgts, row.notes, attachmentId, user.id, now);
    }
    const desc = !willBid
      ? 'não vai ofertar lance (aguarda sorteio)'
      : `${BID_TYPES[row.bid_type].toLowerCase()}${row.bid_pct != null ? ` de ${row.bid_pct}%` : ''}${row.embedded_pct != null ? `, ${row.embedded_pct}% de embutido` : row.use_embedded ? ', usando embutido' : ''}${row.use_fgts ? ', usando FGTS' : ''}`;
    insertActivity(db, { contact_id: c.id, type: 'pos_venda', notes: `Estratégia de contemplação da cota ${k.code}${k.group_code ? ` (grupo ${k.group_code}, cota ${k.quota_code || '—'})` : ''}: ${desc}.${attachmentId ? ' Recibo anexado.' : ''}`, user_id: user.id });
    audit(db, user, 'bid_strategy', k.id, cur ? 'alterada' : 'registrada', { ...row, anexo: attachmentId }, c.id);
    // Histórico: cada registro fica com quem fez, data, hora e o recibo (sequência 1, 2, 3…)
    db.prepare('INSERT INTO bid_strategy_history (contract_id, contact_id, will_bid, bid_type, bid_pct, embedded_pct, use_embedded, use_fgts, notes, attachment_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(k.id, c.id, row.will_bid, row.bid_type, row.bid_pct, row.embedded_pct, row.use_embedded, row.use_fgts, row.notes, attachmentId, user.id, now);
    markPostSale(db, user.id, c.id, 'estrategia_lance', `Registrada para ${k.code}.`);
    return { attachment_id: attachmentId };
  });
}

/* ------------------------- Proposta: abrir o simulador com os dados do cliente ------------------------- */

function proposalSimulatorLink(db, user, contactId, data = {}) {
  const c = loadContact(db, user, contactId, { write: true });
  if (c.anonymized_at) throw badRequest('Cadastro anonimizado.');
  const base = getSetting(db, 'proposal_simulator_url');
  if (!base) throw new HttpError(409, 'Endereço do simulador de propostas não configurado (Configurações › Geral).');
  const name = c.kind === 'PJ' ? c.legal_name || c.name : c.name;
  const phone = c.whatsapp || c.phone1 || c.phone2 || '';
  const params = new URLSearchParams({ nome: name || '', contato: phone, origem: 'crm', cadastro: c.code, modo: 'proposta' });
  if (data.proposal_code) params.set('proposta', data.proposal_code);
  // Nova versão da proposta: o simulador abre com as condições da versão anterior e o botão "Atualizar proposta"
  for (const [k, v] of Object.entries(data.prefill || {})) if (v != null && v !== '') params.set(k, String(v));
  // O token da proposta vai só depois do "#": não aparece em registros de servidores e proxies
  const hash = new URLSearchParams(params);
  if (data.crm_token) hash.set('crm_token', data.crm_token);
  const url = `${base.split('#')[0]}${base.includes('?') ? '&' : '?'}${params}#${hash}`;
  let oppId = null;
  if (data.opportunity_id) {
    const o = db.prepare('SELECT id FROM opportunities WHERE id = ? AND contact_id = ?').get(Number(data.opportunity_id), c.id);
    if (o) oppId = o.id;
  }
  insertActivity(db, { contact_id: c.id, opportunity_id: oppId, type: 'proposta', notes: `Simulador aberto por ${user.name} para gerar proposta.`, user_id: user.id });
  return { url, name, phone };
}

module.exports = {
  normalizeCep, UFS,
  lookupCep, saveAddress, deleteAddress, savePartner, uploadAttachment, listAttachments, getAttachment, reviewAttachment,
  saleChecklist, createClientLink, revokeClientLinks, activeClientLink, clientLinkHistory, publicForm, publicSubmit, publicUpload, publicCep, publicComplete, insertAttachment,
  publicVerify, resolveVerified,
  postSaleItems, togglePostSale, markPostSale, bidHistory, BID_TYPES, NPS_QUESTIONS, NPS_PILLARS, NPS_OPEN, NPS_LEGACY_LABELS, pillarScore, npsAlertReasons, sendNpsAlert,
  npsStatus, listNps, createNps, cancelNps, publicNpsForm, publicNpsSubmit, listBidStrategies, saveBidStrategy,
  proposalSimulatorLink, EXTERNAL_FIELDS, publicDraft, publicSupport, fichaProposal, PAY_LABELS,
};
