'use strict';
/**
 * Cadastros do administrador: administradoras (contatos, portal, repasse e comissão) e planos de consórcio
 * (taxas, prazo, lances, adesão, reajuste e faixa de crédito com incremento).
 */
const { requireAdmin, audit, optionLabel } = require('../core');
const { badRequest, notFound, clean, toNumber, digits, isValidCNPJ, normalizeEmail, isValidEmail, nowIso, sealSecret, openSecret } = require('../util');
const { nextCode } = require('../db');

/* ------------------------- Tabelas de parcelas (repasse e comissão) ------------------------- */

/**
 * Tabela de pagamento em parcelas, em % do crédito vendido. Ex.: comissão de 0,6% paga em 4 vezes:
 * [{ n: 1, month_offset: 0, pct: 0.3, release_after_days: 7 }, { n: 2, month_offset: 1, pct: 0.1 }, …]
 * release_after_days: a parcela só é liberada se a cota não for cancelada nesse prazo (ex.: 7 dias do direito de arrependimento).
 */
function normalizeSchedule(v, label) {
  let arr = v;
  if (typeof v === 'string') {
    try {
      arr = JSON.parse(v || '[]');
    } catch {
      throw badRequest(`Tabela de ${label} inválida.`);
    }
  }
  if (!Array.isArray(arr)) throw badRequest(`Tabela de ${label} inválida.`);
  const out = arr
    .filter((r) => r && (r.pct !== '' && r.pct != null))
    .map((r, i) => {
      const pct = toNumber(r.pct);
      const off = r.month_offset === '' || r.month_offset == null ? i : Number(r.month_offset);
      const rel = r.release_after_days === '' || r.release_after_days == null ? 0 : Number(r.release_after_days);
      if (pct == null || pct < 0 || pct > 100) throw badRequest(`Percentual inválido na parcela ${i + 1} da tabela de ${label}.`);
      if (!Number.isInteger(off) || off < 0 || off > 120) throw badRequest(`Mês inválido na parcela ${i + 1} da tabela de ${label}.`);
      if (!Number.isInteger(rel) || rel < 0 || rel > 365) throw badRequest(`Carência inválida na parcela ${i + 1} da tabela de ${label}.`);
      return { n: i + 1, month_offset: off, pct, release_after_days: rel };
    });
  return out;
}
const scheduleTotal = (s) => Math.round(s.reduce((t, r) => t + r.pct, 0) * 10000) / 10000;
const parseJson = (v, fb) => {
  try {
    return typeof v === 'string' ? JSON.parse(v) : v ?? fb;
  } catch {
    return fb;
  }
};

/* ------------------------- Administradoras ------------------------- */

const ADM_TEXT = ['name', 'website', 'portal_url', 'portal_login', 'direct_name', 'direct_phone', 'commercial_name', 'commercial_phone',
  'manager_name', 'manager_phone', 'payout_method', 'payout_policy', 'notes'];

function decorateAdm(a) {
  const commission = parseJson(a.commission_schedule, []);
  const payout = parseJson(a.payout_schedule, []);
  // A senha do portal nunca sai na listagem: só a indicação de que existe (leitura sob demanda, auditada)
  const { portal_password_enc: enc, ...rest } = a;
  return {
    ...rest,
    portal_password_set: !!enc,
    commission_schedule: commission,
    payout_schedule: payout,
    chargeback_policy: { estornar_pagas: true, ate_dias: 365, ...parseJson(a.chargeback_policy, {}) },
    commission_total: scheduleTotal(commission),
    payout_total: scheduleTotal(payout),
  };
}

function listAdministrators(db, user) {
  const rows = db
    .prepare(`SELECT a.*, (SELECT COUNT(*) FROM products p WHERE p.administrator_id = a.id AND p.active = 1) AS plans,
      (SELECT COUNT(*) FROM sales s WHERE s.administrator_id = a.id AND s.status = 'confirmada') AS sales,
      (SELECT COUNT(*) FROM administrator_files f WHERE f.administrator_id = a.id AND f.removed_at IS NULL) AS files
      FROM administrators a ORDER BY a.active DESC, a.name`)
    .all()
    .map(decorateAdm);
  if (user.role === 'admin') return rows;
  // Demais perfis veem só o nome e as datas do grupo (para escolher o plano); contatos, portal e políticas são do administrador
  return rows.map(({ id, code, name, active, assembly_day, deadline_day }) => ({ id, code, name, active, assembly_day, deadline_day }));
}

function saveAdministrator(db, user, data) {
  requireAdmin(user);
  const o = {};
  for (const f of ADM_TEXT) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (!o.name && !data.id) throw badRequest('Informe o nome da administradora.');
  if (data.cnpj !== undefined) {
    const d = digits(data.cnpj);
    if (d && !isValidCNPJ(d)) throw badRequest('CNPJ inválido.');
    o.cnpj = d || null;
  }
  for (const f of ['direct_email', 'commercial_email', 'manager_email']) {
    if (data[f] !== undefined) {
      const e = normalizeEmail(data[f]);
      if (e && !isValidEmail(e)) throw badRequest('E-mail inválido.');
      o[f] = e;
    }
  }
  for (const f of ['website', 'portal_url']) {
    if (o[f] && !/^https?:\/\//i.test(o[f])) o[f] = `https://${o[f]}`;
  }
  if (data.payout_day !== undefined) {
    const n = data.payout_day === '' || data.payout_day == null ? null : Number(data.payout_day);
    if (n != null && (!Number.isInteger(n) || n < 1 || n > 31)) throw badRequest('Dia do repasse deve estar entre 1 e 31.');
    o.payout_day = n;
  }
  // Padrão da assembleia (dia do mês) e limite de subida (vencimento do boleto/adesão): base da régua de ações
  for (const [f, label] of [['assembly_day', 'Dia da assembleia'], ['deadline_day', 'Limite de subida']]) {
    if (data[f] !== undefined) {
      const n = data[f] === '' || data[f] == null ? null : Number(data[f]);
      if (n != null && (!Number.isInteger(n) || n < 1 || n > 31)) throw badRequest(`${label}: informe um dia entre 1 e 31.`);
      o[f] = n;
    }
  }
  if (data.commission_schedule !== undefined) o.commission_schedule = JSON.stringify(normalizeSchedule(data.commission_schedule, 'comissão'));
  if (data.payout_schedule !== undefined) o.payout_schedule = JSON.stringify(normalizeSchedule(data.payout_schedule, 'repasse'));
  if (data.chargeback_policy !== undefined) {
    const cp = parseJson(data.chargeback_policy, {});
    const dias = cp.ate_dias === '' || cp.ate_dias == null ? 365 : Number(cp.ate_dias);
    if (!Number.isInteger(dias) || dias < 0 || dias > 3650) throw badRequest('Prazo de estorno inválido.');
    o.chargeback_policy = JSON.stringify({ estornar_pagas: cp.estornar_pagas !== false && cp.estornar_pagas !== 'false', ate_dias: dias });
  }
  if (data.active !== undefined) o.active = data.active ? 1 : 0;
  const now = nowIso();
  // Senha do portal: cifrada no banco; em branco mantém a atual, "remover" apaga
  const newPassword = data.portal_password != null && String(data.portal_password) !== '' ? String(data.portal_password) : null;
  if (newPassword) {
    if (newPassword.length > 200) throw badRequest('Senha do portal muito longa.');
    o.portal_password_enc = sealSecret(newPassword);
    o.portal_password_updated_at = now;
    o.portal_password_updated_by = user.id;
  } else if (data.portal_password_clear === true || data.portal_password_clear === 'true') {
    o.portal_password_enc = null;
    o.portal_password_updated_at = now;
    o.portal_password_updated_by = user.id;
  }
  if (data.id) {
    const a = db.prepare('SELECT * FROM administrators WHERE id = ?').get(Number(data.id));
    if (!a) throw notFound('Administradora não encontrada.');
    const keys = Object.keys(o);
    if (keys.length) db.prepare(`UPDATE administrators SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), now, a.id);
    // Planos continuam mostrando o nome atualizado
    if (o.name) db.prepare('UPDATE products SET administrator = ? WHERE administrator_id = ?').run(o.name, a.id);
    audit(db, user, 'administrator', a.id, 'alterada', { campos: keys.map((k) => (k === 'portal_password_enc' ? 'senha do portal' : k)).filter((k) => !k.startsWith('portal_password_updated')) });
    return a.id;
  }
  const row = { ...o, code: nextCode(db, 'administrator', 'ADM'), created_at: now, updated_at: now };
  const cols = Object.keys(row);
  const r = db.prepare(`INSERT INTO administrators (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c] ?? null));
  audit(db, user, 'administrator', Number(r.lastInsertRowid), 'criada', { nome: o.name });
  return Number(r.lastInsertRowid);
}

/** Mostra a senha do portal (só o administrador; cada consulta fica na auditoria). */
function revealPortalPassword(db, user, id) {
  requireAdmin(user);
  const a = db.prepare('SELECT id, name, portal_password_enc FROM administrators WHERE id = ?').get(Number(id));
  if (!a) throw notFound('Administradora não encontrada.');
  if (!a.portal_password_enc) throw badRequest('Nenhuma senha cadastrada para esta administradora.');
  const password = openSecret(a.portal_password_enc);
  if (password == null) throw badRequest('Não foi possível abrir a senha: a chave de cifragem do servidor mudou. Cadastre a senha novamente.');
  audit(db, user, 'administrator', a.id, 'senha_portal_consultada', {});
  return { password };
}

/* ------------------------- Documentos da administradora ------------------------- */

const ADM_DOC_TYPES = { contrato: 'Contrato', termo: 'Termo ou aditivo', remuneracao: 'E-mail ou comunicado de remuneração', tabela: 'Tabela de comissão', outro: 'Outro' };
const ADM_FILE_MAX = 8 * 1024 * 1024;
const ADM_FILE_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', txt: 'text/plain', csv: 'text/csv',
  eml: 'message/rfc822', msg: 'application/vnd.ms-outlook', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet' };

const loadAdm = (db, id) => {
  const a = db.prepare('SELECT id, name FROM administrators WHERE id = ?').get(Number(id));
  if (!a) throw notFound('Administradora não encontrada.');
  return a;
};

function listAdministratorFiles(db, user, admId) {
  requireAdmin(user);
  const a = loadAdm(db, admId);
  return db
    .prepare(`SELECT f.id, f.doc_type, f.title, f.filename, f.mime, f.size, f.notes, f.created_at, u.name AS uploaded_by_name
      FROM administrator_files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.administrator_id = ? AND f.removed_at IS NULL ORDER BY f.created_at DESC, f.id DESC`)
    .all(a.id)
    .map((f) => ({ ...f, doc_type_label: ADM_DOC_TYPES[f.doc_type] || f.doc_type }));
}

function uploadAdministratorFile(db, user, admId, data) {
  requireAdmin(user);
  const a = loadAdm(db, admId);
  const filename = clean(data.filename);
  if (!filename) throw badRequest('Informe o arquivo.');
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (!ADM_FILE_EXT[ext]) throw badRequest(`Tipo de arquivo não permitido (.${ext}). Envie PDF, imagem, e-mail (.eml/.msg) ou documento de escritório.`);
  const content = Buffer.from(String(data.content_base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!content.length) throw badRequest('Arquivo vazio.');
  if (content.length > ADM_FILE_MAX) throw badRequest('Arquivo maior que 8 MB.');
  const docType = clean(data.doc_type) || 'outro';
  if (!ADM_DOC_TYPES[docType]) throw badRequest('Tipo de documento inválido.');
  const r = db
    .prepare('INSERT INTO administrator_files (administrator_id, doc_type, title, filename, mime, size, content, notes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(a.id, docType, clean(data.title)?.slice(0, 160) ?? null, filename.slice(0, 200), ADM_FILE_EXT[ext], content.length, content, clean(data.notes)?.slice(0, 1000) ?? null, user.id, nowIso());
  const id = Number(r.lastInsertRowid);
  audit(db, user, 'administrator', a.id, 'documento_anexado', { arquivo: filename, tipo: ADM_DOC_TYPES[docType] });
  return id;
}

function getAdministratorFile(db, user, fileId) {
  requireAdmin(user);
  const f = db.prepare('SELECT * FROM administrator_files WHERE id = ? AND removed_at IS NULL').get(Number(fileId));
  if (!f) throw notFound('Documento não encontrado.');
  audit(db, user, 'administrator', f.administrator_id, 'documento_baixado', { arquivo: f.filename });
  return f;
}

function removeAdministratorFile(db, user, fileId) {
  requireAdmin(user);
  const f = db.prepare('SELECT id, administrator_id, filename FROM administrator_files WHERE id = ? AND removed_at IS NULL').get(Number(fileId));
  if (!f) throw notFound('Documento não encontrado.');
  db.prepare('UPDATE administrator_files SET removed_at = ?, removed_by = ? WHERE id = ?').run(nowIso(), user.id, f.id);
  audit(db, user, 'administrator', f.administrator_id, 'documento_removido', { arquivo: f.filename });
}

/* ------------------------- Planos ------------------------- */

// Índices antigos (antes da lista "Índices de reajuste"): pré-fixado 5% e 6% viraram "Pré-fixado" + taxa no plano
const INDEXES = { pre5: 'Pré-fixado 5% a.a.', pre6: 'Pré-fixado 6% a.a.', ipca: 'IPCA', incc: 'INCC', inpc: 'INPC', outro: 'Outro índice' };
const LEGACY_INDEX = { pre5: ['pre_fixado', 5], pre6: ['pre_fixado', 6] };
const PERSON_TYPES = { ambas: 'PF e PJ', PF: 'Pessoa física', PJ: 'Pessoa jurídica' };
const GROUP_STATUS = { novo: 'Novo (em formação)', andamento: 'Em andamento' };
const BASES = { credito: 'Só o crédito', credito_taxas: 'Crédito + taxas' };

const pctInLabel = (label) => {
  const m = String(label || '').match(/(\d+(?:[.,]\d+)?)\s*%/);
  return m ? Number(m[1].replace(',', '.')) : null;
};
const isPre = (o) => !!o && (o.value === 'pre_fixado' || /pr[eé][\s-]*fixad/i.test(o.label || ''));

/** % de redução de uma modalidade de parcela: Integral = 0; "Redutor 50%" = 50 (marcado na opção ou lido do rótulo). */
function modalityPct(o) {
  if (!o) return null;
  const f = parseJson(o.flags, {}) || {};
  if (f.pct != null && Number.isFinite(Number(f.pct))) return Number(f.pct);
  if (o.value === 'parcela_integral') return 0;
  return pctInLabel(o.label);
}
const modalityOptions = (db) =>
  db.prepare("SELECT value, label, flags, active FROM options WHERE list = 'modalidade_pagamento' ORDER BY position, id").all().map((o) => ({ value: o.value, label: o.label, active: !!o.active, pct: modalityPct(o) }));

/** Modalidade da lista para um % de redutor: 0 = integral; senão a opção com o mesmo % (ou "Parcela reduzida" com o % na proposta). */
function modalityFor(db, pctValue) {
  const n = toNumber(pctValue);
  const list = modalityOptions(db);
  if (n == null || n === 0) return list.find((o) => o.pct === 0 && o.active)?.value || 'parcela_integral';
  return (list.find((o) => o.pct === n && o.active) || list.find((o) => o.pct === n))?.value || 'parcela_reduzida';
}

const indexOptions = (db) => db.prepare("SELECT value, label, active FROM options WHERE list = 'indice_reajuste' ORDER BY position, id").all();

/** Contexto de rótulos para decorar vários planos com uma consulta só. */
function planContext(db) {
  const lbl = (list) => Object.fromEntries(db.prepare('SELECT value, label FROM options WHERE list = ?').all(list).map((o) => [o.value, o.label]));
  return { idx: lbl('indice_reajuste'), cat: lbl('categoria_credito'), mods: Object.fromEntries(modalityOptions(db).map((o) => [o.value, o])) };
}

const fmtPctTxt = (v) => `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Próxima data (a partir de hoje) para um dia do mês; meses sem o dia (ex.: 31) usam o último dia. */
function nextMonthDay(day, from = new Date()) {
  if (!day) return null;
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let k = 0; k < 2; k++) {
    const y = today.getFullYear();
    const m = today.getMonth() + k;
    const last = new Date(y, m + 1, 0).getDate();
    const d = new Date(y, m, Math.min(day, last));
    if (d >= today) return ymd(d);
  }
  return null;
}

function decoratePlan(p, ctx = null) {
  const schedule = p.commission_schedule ? parseJson(p.commission_schedule, null) : null;
  const modes = parseJson(p.installment_modes, null);
  const idxName = p.readjustment_index === 'outro' ? p.readjustment_other || 'Outro índice' : ctx?.idx[p.readjustment_index] || INDEXES[p.readjustment_index] || p.readjustment_index || null;
  const rateTxt = p.readjustment_rate != null ? `${fmtPctTxt(p.readjustment_rate)} a.a.` : null;
  const pre = p.readjustment_index === 'pre_fixado' || /pr[eé][\s-]*fixad/i.test(idxName || '');
  const indexLabel = idxName ? (rateTxt && !(pre && pctInLabel(idxName) != null) ? `${idxName} ${pre ? rateTxt : `(${rateTxt} estimado)`}` : idxName) : null;
  const modeList = Array.isArray(modes) ? modes.map((v) => ({ value: v, label: ctx?.mods[v]?.label || v, pct: ctx?.mods[v]?.pct ?? null })) : null;
  if (modeList && p.reducer_other_pct != null) modeList.push({ value: 'outro', label: `Redutor ${fmtPctTxt(p.reducer_other_pct)} (exceção)`, pct: p.reducer_other_pct });
  const assembly = p.assembly_day ?? p.adm_assembly_day ?? null;
  const deadline = p.deadline_day ?? p.adm_deadline_day ?? null;
  return {
    ...p,
    person_type: p.person_type || 'ambas',
    person_type_label: PERSON_TYPES[p.person_type || 'ambas'],
    group_status_label: GROUP_STATUS[p.group_status] || null,
    committee: p.committee ? 1 : 0,
    commission_schedule: schedule,
    index_label: indexLabel,
    category_label: ctx?.cat[p.category] || p.category || null,
    installment_modes: Array.isArray(modes) ? modes : null,
    modes: modeList,
    reducer_base_label: BASES[p.reducer_base] || null,
    bid_base_label: BASES[p.bid_base] || null,
    assembly_day_effective: assembly,
    deadline_day_effective: deadline,
    next_assembly: nextMonthDay(assembly),
    next_deadline: nextMonthDay(deadline),
  };
}

const PLAN_SORT = {
  codigo: 'LOWER(p.plan_code)', plano: 'LOWER(p.name)', administradora: 'LOWER(a.name)', segmento: 'p.category', situacao: 'p.active',
  taxa: 'p.admin_fee_pct', fundo: 'p.reserve_fund_pct', prazo: 'p.term_months', credito_min: 'p.credit_min', credito_max: 'p.credit_max',
  novo: "CASE WHEN p.group_status = 'novo' THEN 0 WHEN p.group_status = 'andamento' THEN 1 ELSE NULL END", comite: 'p.committee',
};

/**
 * Planos com filtros (administradora, segmento, novo/andamento, situação, comitê, tipo de pessoa, faixa de crédito e busca)
 * e ordenação por qualquer coluna da lista. Faixa de crédito: planos cuja faixa cruza o intervalo pedido.
 */
function listPlans(db, q = {}) {
  const where = ['1=1'];
  const params = [];
  const eq = (col, v) => {
    where.push(`${col} = ?`);
    params.push(v);
  };
  if (q.administrator_id) eq('p.administrator_id', Number(q.administrator_id));
  if (q.active === '1') where.push('p.active = 1');
  if (q.active === '0') where.push('p.active = 0');
  if (q.category) eq('p.category', String(q.category));
  if (q.group_status === 'novo' || q.group_status === 'andamento') eq('p.group_status', q.group_status);
  if (q.committee === '1') where.push('p.committee = 1');
  if (q.committee === '0') where.push('COALESCE(p.committee, 0) = 0');
  if (q.person_type === 'PF' || q.person_type === 'PJ') {
    where.push("(p.person_type IS NULL OR p.person_type IN ('ambas', ?))");
    params.push(q.person_type);
  }
  const from = toNumber(q.credit_from);
  const to = toNumber(q.credit_to);
  if (from != null) {
    where.push('(p.credit_max IS NULL OR p.credit_max >= ?)');
    params.push(from);
  }
  if (to != null) {
    where.push('(p.credit_min IS NULL OR p.credit_min <= ?)');
    params.push(to);
  }
  const text = clean(q.q);
  if (text) {
    where.push("(p.name LIKE ? OR COALESCE(p.plan_code, '') LIKE ? OR COALESCE(p.group_code, '') LIKE ? OR COALESCE(a.name, '') LIKE ?)");
    params.push(...Array(4).fill(`%${text}%`));
  }
  const col = PLAN_SORT[q.sort];
  const dir = q.dir === 'desc' ? 'DESC' : 'ASC';
  const order = col ? `(${col}) IS NULL, ${col} ${dir}, LOWER(p.name)` : 'p.active DESC, LOWER(a.name), LOWER(p.plan_code), LOWER(p.name)';
  const ctx = planContext(db);
  return db
    .prepare(`SELECT p.*, a.name AS administrator_name, a.code AS administrator_code, a.assembly_day AS adm_assembly_day, a.deadline_day AS adm_deadline_day
      FROM products p LEFT JOIN administrators a ON a.id = p.administrator_id
      WHERE ${where.join(' AND ')} ORDER BY ${order}`)
    .all(...params)
    .map((p) => decoratePlan(p, ctx));
}

const pct = (v, label) => {
  const n = toNumber(v);
  if (n != null && (n < 0 || n > 100)) throw badRequest(`${label}: informe um percentual entre 0 e 100.`);
  return n;
};
const flag = (v) => (v && v !== 'false' && v !== '0' ? 1 : 0);
const dayOfMonth = (v, label) => {
  const n = v === '' || v == null ? null : Number(v);
  if (n != null && (!Number.isInteger(n) || n < 1 || n > 31)) throw badRequest(`${label}: informe um dia entre 1 e 31.`);
  return n;
};

function savePlan(db, user, data) {
  requireAdmin(user);
  const cur = data.id ? db.prepare('SELECT * FROM products WHERE id = ?').get(Number(data.id)) : null;
  if (data.id && !cur) throw notFound('Plano não encontrado.');
  const o = {};
  for (const f of ['name', 'plan_code', 'description', 'notes', 'readjustment_other', 'term_options', 'group_code']) if (data[f] !== undefined) o[f] = clean(data[f]);
  if (!data.id && !o.name) throw badRequest('Informe o nome do plano.');
  if (o.group_code && o.group_code.length > 40) throw badRequest('Grupo: use até 40 caracteres.');
  if (data.category !== undefined) {
    o.category = clean(data.category);
    if (o.category && !db.prepare("SELECT 1 FROM options WHERE list = 'categoria_credito' AND value = ?").get(o.category)) throw badRequest('Segmento inválido.');
  }
  if (data.administrator_id !== undefined) {
    o.administrator_id = data.administrator_id ? Number(data.administrator_id) : null;
    const a = o.administrator_id && db.prepare('SELECT name FROM administrators WHERE id = ?').get(o.administrator_id);
    if (o.administrator_id && !a) throw badRequest('Administradora inválida.');
    o.administrator = a ? a.name : null;
  }
  if (data.person_type !== undefined) {
    o.person_type = clean(data.person_type) || 'ambas';
    if (!PERSON_TYPES[o.person_type]) throw badRequest('Tipo de pessoa: PF, PJ ou ambas.');
  } else if (!cur) o.person_type = 'ambas';
  if (data.committee !== undefined) o.committee = flag(data.committee);
  if (data.group_status !== undefined) {
    o.group_status = clean(data.group_status);
    if (o.group_status && !GROUP_STATUS[o.group_status]) throw badRequest('Grupo: novo (em formação) ou em andamento.');
  }
  if (data.admin_fee_pct !== undefined) o.admin_fee_pct = pct(data.admin_fee_pct, 'Taxa de administração');
  if (data.reserve_fund_pct !== undefined) o.reserve_fund_pct = pct(data.reserve_fund_pct, 'Fundo de reserva');
  if (data.insurance_pct !== undefined) o.insurance_pct = pct(data.insurance_pct, 'Seguro prestamista');
  if (data.term_months !== undefined) {
    const n = toNumber(data.term_months);
    if (n != null && (!Number.isInteger(n) || n < 1 || n > 420)) throw badRequest('Prazo deve ser um número inteiro de meses (até 420).');
    o.term_months = n;
  }
  if (o.term_options) {
    const opts = o.term_options.split(/[;, ]+/).filter(Boolean).map(Number);
    if (opts.some((n) => !Number.isInteger(n) || n < 1 || n > 420)) throw badRequest('Prazos disponíveis: informe meses separados por vírgula (ex.: 180, 200, 220).');
    o.term_options = opts.join(', ');
  }
  const term = o.term_months !== undefined ? o.term_months : cur?.term_months;
  for (const [flg, field, label] of [['embedded_bid', 'embedded_bid_pct', 'Lance embutido'], ['fixed_bid', 'fixed_bid_pct', 'Lance fixo'], ['adhesion', 'adhesion_pct', 'Adesão'], ['fidelity_bid', 'fidelity_pct', 'Lance fidelidade']]) {
    if (data[flg] !== undefined) o[flg] = flag(data[flg]);
    if (data[field] !== undefined) o[field] = pct(data[field], label);
    if (o[flg] === 1 && (o[field] ?? (data[field] === undefined ? cur?.[field] : null)) == null) throw badRequest(`${label}: informe o percentual.`);
    if (o[flg] === 0) o[field] = null;
  }
  if (data.adhesion_months !== undefined) {
    const n = toNumber(data.adhesion_months);
    if (n != null && (!Number.isInteger(n) || n < 1 || n > 120)) throw badRequest('Diluição da adesão: informe o número de meses.');
    o.adhesion_months = o.adhesion === 0 ? null : n;
  }
  // Lance fidelidade: % de embutido liberado a partir de um mês do grupo (ex.: Porto Seguro)
  if (data.fidelity_month !== undefined) {
    const n = toNumber(data.fidelity_month);
    if (n != null && (!Number.isInteger(n) || n < 1 || n > 420)) throw badRequest('Lance fidelidade: informe a partir de qual mês (número inteiro).');
    if (n != null && term && n > term) throw badRequest('Lance fidelidade: o mês não pode passar do prazo do plano.');
    o.fidelity_month = o.fidelity_bid === 0 ? null : n;
  }
  const fidelityOn = o.fidelity_bid !== undefined ? o.fidelity_bid === 1 : !!cur?.fidelity_bid;
  if (fidelityOn && (o.fidelity_month !== undefined ? o.fidelity_month : cur?.fidelity_month) == null) throw badRequest('Lance fidelidade: informe a partir de qual mês.');
  // Reajuste: modelo da lista "Índices de reajuste" + % (taxa do pré-fixado ou estimativa dos demais)
  if (data.readjustment_index !== undefined) {
    let idx = clean(data.readjustment_index);
    if (idx && LEGACY_INDEX[idx]) {
      if (data.readjustment_rate === undefined || data.readjustment_rate === '' || data.readjustment_rate == null) data.readjustment_rate = LEGACY_INDEX[idx][1];
      idx = LEGACY_INDEX[idx][0];
    }
    if (idx && !indexOptions(db).some((x) => x.value === idx && (x.active || x.value === cur?.readjustment_index))) throw badRequest('Índice de reajuste inválido.');
    o.readjustment_index = idx;
    if (idx !== 'outro') o.readjustment_other = null;
  }
  if (data.readjustment_rate !== undefined) {
    o.readjustment_rate = toNumber(data.readjustment_rate);
    if (o.readjustment_rate != null && (o.readjustment_rate < -50 || o.readjustment_rate > 100)) throw badRequest('Reajuste: informe um percentual ao ano válido.');
  }
  const idxNow = o.readjustment_index !== undefined ? o.readjustment_index : cur?.readjustment_index;
  const idxOpt = idxNow ? indexOptions(db).find((x) => x.value === idxNow) : null;
  const rateNow = o.readjustment_rate !== undefined ? o.readjustment_rate : cur?.readjustment_rate;
  if ((data.readjustment_index !== undefined || data.readjustment_rate !== undefined) && isPre(idxOpt) && rateNow == null) {
    if (pctInLabel(idxOpt.label) != null) o.readjustment_rate = pctInLabel(idxOpt.label);
    else throw badRequest('Reajuste pré-fixado: informe o percentual ao ano.');
  }
  // Modalidades de parcela aceitas (Integral, Redutor 50%, Redutor 25%... da lista) + redutor de exceção (ex.: 30%)
  if (data.installment_modes !== undefined) {
    const raw = Array.isArray(data.installment_modes) ? data.installment_modes : String(data.installment_modes || '').split(',');
    const vals = [...new Set(raw.map((v) => String(v).trim()).filter(Boolean))];
    const known = new Set(modalityOptions(db).map((x) => x.value));
    for (const v of vals) if (!known.has(v)) throw badRequest('Modalidade de parcela inválida.');
    o.installment_modes = vals.length ? JSON.stringify(vals) : null;
  }
  if (data.reducer_other_pct !== undefined) {
    o.reducer_other_pct = toNumber(data.reducer_other_pct);
    if (o.reducer_other_pct != null && (o.reducer_other_pct <= 0 || o.reducer_other_pct >= 100)) throw badRequest('Redutor de exceção: informe um percentual maior que 0 e menor que 100.');
  }
  for (const [f, label] of [['reducer_base', 'Base do redutor'], ['bid_base', 'Base do lance']]) {
    if (data[f] !== undefined) {
      o[f] = clean(data[f]);
      if (o[f] && !BASES[o[f]]) throw badRequest(`${label}: crédito ou crédito + taxas.`);
    }
  }
  if (data.assembly_day !== undefined) o.assembly_day = dayOfMonth(data.assembly_day, 'Dia da assembleia');
  if (data.deadline_day !== undefined) o.deadline_day = dayOfMonth(data.deadline_day, 'Limite de subida');
  for (const f of ['credit_min', 'credit_max', 'credit_step']) {
    if (data[f] !== undefined) {
      o[f] = toNumber(data[f]);
      if (o[f] != null && o[f] <= 0) throw badRequest('Valores de crédito devem ser maiores que zero.');
    }
  }
  const min = o.credit_min !== undefined ? o.credit_min : cur?.credit_min ?? null;
  const max = o.credit_max !== undefined ? o.credit_max : cur?.credit_max ?? null;
  const step = o.credit_step !== undefined ? o.credit_step : cur?.credit_step ?? null;
  if (min != null && max != null && min > max) throw badRequest('O crédito mínimo não pode ser maior que o máximo.');
  if (step != null && min != null && max != null && Math.round((max - min) * 100) % Math.round(step * 100) !== 0) {
    throw badRequest('O intervalo entre crédito mínimo e máximo precisa ser múltiplo do incremento.');
  }
  if (data.commission_schedule !== undefined) {
    const sch = data.commission_schedule === null || data.commission_schedule === '' ? [] : normalizeSchedule(data.commission_schedule, 'comissão');
    o.commission_schedule = sch.length ? JSON.stringify(sch) : null;
  }
  if (data.active !== undefined) o.active = data.active && data.active !== 'false' ? 1 : 0;
  const now = nowIso();
  // Código do plano: identifica o plano na proposta e no simulador (único por administradora)
  if (o.plan_code) {
    const admId = o.administrator_id !== undefined ? o.administrator_id : cur?.administrator_id;
    const dup = db.prepare('SELECT id, plan_code FROM products WHERE plan_code = ? COLLATE NOCASE AND COALESCE(administrator_id, 0) = COALESCE(?, 0) AND id <> ?').get(o.plan_code, admId ?? null, Number(data.id) || 0);
    if (dup) throw badRequest(`Já existe um plano com o código ${dup.plan_code} nesta administradora.`);
  }
  if (cur) {
    const keys = Object.keys(o);
    if (keys.length) db.prepare(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => o[k] ?? null), now, cur.id);
    audit(db, user, 'product', cur.id, 'alterado', { campos: keys });
    return cur.id;
  }
  const row = { ...o, created_at: now, updated_at: now };
  const cols = Object.keys(row);
  const r = db.prepare(`INSERT INTO products (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c] ?? null));
  audit(db, user, 'product', Number(r.lastInsertRowid), 'criado', { nome: o.name });
  return Number(r.lastInsertRowid);
}

/** Índice do CRM → índice do simulador (INCC, IPCA, INPC, pré-fixado com taxa ou "outro" com o nome). */
function simulatorIndex(p, opt) {
  const v = p.readjustment_index;
  if (!v) return { indice: null };
  if (['incc', 'ipca', 'inpc'].includes(v)) return { indice: v.toUpperCase(), indiceTaxa: p.readjustment_rate ?? null };
  if (isPre(opt || { value: v })) return { indice: 'pre', indiceTaxa: p.readjustment_rate ?? pctInLabel(opt?.label), indiceNome: opt?.label || 'Pré-fixado' };
  return { indice: 'outro', indiceTaxa: p.readjustment_rate ?? null, indiceNome: v === 'outro' ? p.readjustment_other || 'Outro índice' : opt?.label || v };
}

/** Modalidades do plano no formato do simulador: integral, r50, r25 ou outro (com o %). */
function simulatorModes(p, mods) {
  const list = parseJson(p.installment_modes, null);
  if (!Array.isArray(list) && p.reducer_other_pct == null) return null;
  const out = [];
  for (const v of Array.isArray(list) ? list : []) {
    const m = mods[v];
    const n = m ? m.pct : null;
    if (n === 0) out.push({ codigo: 'integral', pct: 0, nome: m.label });
    else if (n === 50) out.push({ codigo: 'r50', pct: 50, nome: m.label });
    else if (n === 25) out.push({ codigo: 'r25', pct: 25, nome: m.label });
    else if (n != null) out.push({ codigo: 'outro', pct: n, nome: m.label });
  }
  if (p.reducer_other_pct != null) out.push({ codigo: 'outro', pct: p.reducer_other_pct, nome: `Redutor de ${fmtPctTxt(p.reducer_other_pct)} (exceção do plano)` });
  return out;
}

/**
 * Planos para o simulador de propostas: só administradoras e planos ativos (guia Planos). O simulador mostra as
 * administradoras do CRM e, em cada uma, os planos pelo código + a opção "Outros" (condições livres). Com o plano
 * escolhido, o simulador preenche tudo (taxas, seguro, adesão, reajuste, modalidades, lances, fidelidade e faixa de
 * crédito): o especialista informa só o crédito e a estratégia.
 */
function simulatorPlans(db) {
  const adms = db.prepare('SELECT id, name, code, assembly_day, deadline_day FROM administrators WHERE active = 1 ORDER BY name').all();
  const plans = db.prepare(`SELECT p.*, a.name AS adm_name, a.assembly_day AS adm_assembly_day, a.deadline_day AS adm_deadline_day FROM products p
    JOIN administrators a ON a.id = p.administrator_id WHERE p.active = 1 AND a.active = 1 ORDER BY a.name, p.plan_code, p.name`).all();
  const ctx = planContext(db);
  const idxOpts = Object.fromEntries(indexOptions(db).map((o) => [o.value, o]));
  return {
    administradoras: adms.map((a) => ({ id: a.id, nome: a.name, codigo: a.code, assembleia: a.assembly_day, limiteSubida: a.deadline_day })),
    estrategias: db.prepare("SELECT value, label FROM options WHERE list = 'estrategia' AND active = 1 ORDER BY position, id").all().map((o) => ({ valor: o.value, nome: o.label })),
    planos: plans.map((p) => ({
      id: String(p.id), codigo: p.plan_code || null, administradora: p.adm_name, administradora_id: p.administrator_id,
      nome: [p.plan_code, p.name].filter(Boolean).join(' · '), categoria: p.category, grupo: p.group_code || null,
      tipoPessoa: p.person_type || 'ambas', comite: !!p.committee, situacaoGrupo: p.group_status || null,
      creditoMinimo: p.credit_min, creditoMaximo: p.credit_max, incremento: p.credit_step, prazo: p.term_months, prazos: p.term_options,
      taxaAdm: p.admin_fee_pct, fundoReserva: p.reserve_fund_pct, seguro: p.insurance_pct,
      aceitaEmbutido: !!p.embedded_bid, embutidoPct: p.embedded_bid ? p.embedded_bid_pct : null,
      aceitaFixo: !!p.fixed_bid, fixoPct: p.fixed_bid ? p.fixed_bid_pct : null,
      fidelidade: p.fidelity_bid ? { mes: p.fidelity_month, pct: p.fidelity_pct } : null,
      baseLance: p.bid_base || null, redutorBase: p.reducer_base || null, modalidades: simulatorModes(p, ctx.mods),
      adesao: !!p.adhesion, adesaoPct: p.adhesion ? p.adhesion_pct : null, adesaoMeses: p.adhesion ? p.adhesion_months : null,
      ...simulatorIndex(p, idxOpts[p.readjustment_index]),
      assembleia: p.assembly_day ?? p.adm_assembly_day ?? null, limiteSubida: p.deadline_day ?? p.adm_deadline_day ?? null,
      observacoes: p.notes || null,
    })),
  };
}

/**
 * Confere se o valor de crédito é permitido no plano (faixa e incremento).
 * Ex.: HS de R$ 100 mil a R$ 180 mil, de 10 em 10 mil: R$ 125 mil não é permitido.
 */
function creditError(plan, value) {
  if (!plan || value == null) return null;
  const fmt = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  if (plan.credit_min != null && value < plan.credit_min) return `O plano ${plan.name} aceita crédito a partir de ${fmt(plan.credit_min)}.`;
  if (plan.credit_max != null && value > plan.credit_max) return `O plano ${plan.name} aceita crédito até ${fmt(plan.credit_max)}. Acima disso, use outro plano.`;
  if (plan.credit_step) {
    const base = plan.credit_min ?? 0;
    if (Math.round((value - base) * 100) % Math.round(plan.credit_step * 100) !== 0) {
      return `No plano ${plan.name} o crédito vai de ${fmt(plan.credit_step)} em ${fmt(plan.credit_step)}${plan.credit_min != null ? ` a partir de ${fmt(plan.credit_min)}` : ''}.`;
    }
  }
  return null;
}

/** Tabela de comissão aplicável: a do plano, se houver; senão a da administradora. */
function commissionScheduleFor(db, planId, administratorId) {
  const p = planId ? db.prepare('SELECT commission_schedule, administrator_id FROM products WHERE id = ?').get(planId) : null;
  const own = p?.commission_schedule ? parseJson(p.commission_schedule, []) : [];
  if (own.length) return { schedule: own, source: 'plano' };
  const admId = administratorId || p?.administrator_id;
  const a = admId ? db.prepare('SELECT commission_schedule, chargeback_policy FROM administrators WHERE id = ?').get(admId) : null;
  return { schedule: a ? parseJson(a.commission_schedule, []) : [], source: 'administradora' };
}

function chargebackPolicy(db, administratorId) {
  const a = administratorId ? db.prepare('SELECT chargeback_policy FROM administrators WHERE id = ?').get(administratorId) : null;
  return { estornar_pagas: true, ate_dias: 365, ...parseJson(a?.chargeback_policy, {}) };
}

module.exports = {
  simulatorPlans, modalityPct, modalityFor, PERSON_TYPES, GROUP_STATUS, BASES, ADM_DOC_TYPES,
  listAdministratorFiles, uploadAdministratorFile, getAdministratorFile, removeAdministratorFile,
  INDEXES, normalizeSchedule, scheduleTotal, listAdministrators, saveAdministrator, listPlans, savePlan, creditError, commissionScheduleFor, chargebackPolicy, decoratePlan, revealPortalPassword,
};
