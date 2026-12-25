'use strict';
/**
 * Base de termos das contempladas (Contemplada › Parceiros e coleta › Base de termos).
 *
 * Cada parceiro escreve a administradora e o segmento do seu jeito ("Consórcio Magalu", "Magazine Luiza", "bens móveis").
 * Para a junção, os filtros e o ranking funcionarem, o CRM grava tudo no mesmo padrão:
 * 1. Termos cadastrados: primeiro os do parceiro da carta, depois os que valem para todos ("Magazine Luiza" → "MAGALU",
 *    "bens móveis" → Veículo). "Igual" compara o nome inteiro; "contém" procura a palavra (ou as palavras) dentro do nome.
 * 2. Regra fixa: a palavra "Consórcio(s)" no começo ou no fim do nome sai ("Consórcio Magalu" → "MAGALU",
 *    "Bradesco Administradora de Consórcios Ltda." → "BRADESCO").
 * 3. Todo nome de administradora fica em caixa alta e sem espaço no começo ou no fim ("Yamaha", "YAMAHA " → "YAMAHA"), venha
 *    da coleta, do termo cadastrado ou do cadastro da administradora.
 * 4. O nome padrão é ligado à administradora cadastrada no CRM, quando houver (no coletor).
 * Acento, maiúsculas e espaços não contam na comparação.
 */
const { nowIso, badRequest, notFound, forbidden, clean } = require('../util');
const { audit, isManager } = require('../core');
const perms = require('../permissions');

const KINDS = { administradora: 'Administradora', segmento: 'Segmento' };
const MODES = { igual: 'Igual', contem: 'Contém' };
const SEGMENT_VALUES = { imovel: 'Imóvel', veiculo: 'Veículo', servico: 'Serviços' };

// Espaços repetidos viram um só e os das pontas saem, com os invisíveis que vêm dos sites (largura zero e hífen oculto)
const squash = (t) => String(t ?? '').replace(/[\u200B-\u200D\u2060\u00AD]/g, '').replace(/\s+/g, ' ').trim();
/** Nome de administradora no padrão do CRM: caixa alta e sem espaço sobrando. */
const upperAdmin = (name) => squash(name).toLocaleUpperCase('pt-BR');
const fold = (t) => squash(String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
/** Só letras e números, separados por um espaço (para comparar palavra por palavra). */
const words = (t) => fold(t).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Tira "Consórcio(s)" (e "Administradora de Consórcios", "S.A.", "Ltda.") do começo ou do fim do nome da administradora
 * e devolve em caixa alta. Se não sobrar nome, devolve o original (também em caixa alta).
 */
function cleanAdminName(name) {
  const s = squash(name);
  if (!s) return s;
  let t = s.replace(/[\s,.-]*\b(?:s\.?\s*\/?\s*a\.?|ltda\.?)$/i, '');
  t = t.replace(/^(?:administradora\s+de\s+)?cons[oó]rcios?(?:\s*[-–—:|]\s*|\s+)(?:(?:de|do|da|dos|das)\s+(?=\S+\s+\S))?/i, '');
  t = t.replace(/(?:\s*[-–—:|]\s*|\s+)(?:administradora\s+de\s+)?cons[oó]rcios?$/i, '');
  t = t.replace(/^[\s\-–—:|,.]+|[\s\-–—:|,]+$/g, '');
  return upperAdmin(t.length >= 2 ? t : s);
}

const requireManage = (user) => {
  perms.requireModule(user, 'contemplada');
  if (!isManager(user)) throw forbidden('Só o líder e o administrador alteram a base de termos.');
};

/** Regras prontas para aplicar: do parceiro antes das gerais, "igual" antes de "contém" e o termo mais longo primeiro. */
function load(db) {
  const rows = db.prepare('SELECT id, partner_id, kind, term, term_key, mode, replacement FROM cont_terms').all();
  const order = (a, b) => (b.partner_id != null) - (a.partner_id != null) || (a.mode === 'igual' ? 0 : 1) - (b.mode === 'igual' ? 0 : 1)
    || b.term_key.length - a.term_key.length || a.id - b.id;
  return {
    administradora: rows.filter((r) => r.kind === 'administradora').sort(order),
    segmento: rows.filter((r) => r.kind === 'segmento').sort(order),
  };
}

/** Primeiro termo que vale para o texto (do parceiro ou geral). */
function findTerm(list, partnerId, text) {
  const f = words(text);
  if (!f) return null;
  const padded = ` ${f} `;
  for (const r of list) {
    if (r.partner_id != null && Number(r.partner_id) !== Number(partnerId)) continue;
    if (r.mode === 'igual' ? f === r.term_key : padded.includes(` ${r.term_key} `)) return r;
  }
  return null;
}

/** Nome padrão da administradora: termo cadastrado (no nome como veio ou já sem "Consórcio") ou o nome limpo. */
function standardAdmin(rules, partnerId, raw) {
  const name = squash(raw);
  if (!name) return { name: null, term_id: null };
  const hit = findTerm(rules.administradora, partnerId, name) || findTerm(rules.administradora, partnerId, cleanAdminName(name));
  if (hit) return { name: upperAdmin(hit.replacement), term_id: hit.id };
  return { name: cleanAdminName(name), term_id: null };
}

/** Segmento pelo termo cadastrado (imovel, veiculo ou servico); sem termo, null (o coletor usa a leitura automática). */
function standardSegment(rules, partnerId, raw) {
  const hit = findTerm(rules.segmento, partnerId, raw);
  return hit ? { segment: hit.replacement, term_id: hit.id } : null;
}

/* ------------------------- Cadastro (tela) ------------------------- */

/** Nome do parceiro na tela (o fantasia, quando houver). */
const PARTNER_NAME = "COALESCE(NULLIF(p.trade_name, ''), p.name)";

const publicTerm = (r) => ({
  id: r.id, partner_id: r.partner_id, partner_name: r.partner_name || null, kind: r.kind, kind_label: KINDS[r.kind], term: r.term, mode: r.mode, mode_label: MODES[r.mode],
  replacement: r.replacement, replacement_label: r.kind === 'segmento' ? SEGMENT_VALUES[r.replacement] || r.replacement : upperAdmin(r.replacement), updated_at: r.updated_at,
});

/**
 * A base de termos e o que os parceiros escreveram no estoque (o texto lido do site → como ficou no CRM), para cadastrar
 * os termos a partir do que aparece de verdade.
 */
function overview(db, user) {
  requireManage(user);
  const terms = db.prepare(`SELECT t.*, ${PARTNER_NAME} AS partner_name FROM cont_terms t LEFT JOIN cont_partners p ON p.id = t.partner_id
    ORDER BY t.kind, p.name IS NOT NULL, p.name, t.term`).all().map(publicTerm);
  const rows = db.prepare(`SELECT l.partner_id, ${PARTNER_NAME} AS partner_name, l.raw, l.administrator_name, l.segment, a.name AS official FROM cont_letters l
    LEFT JOIN cont_partners p ON p.id = l.partner_id LEFT JOIN administrators a ON a.id = l.administrator_id
    WHERE l.origin = 'coleta' AND l.raw IS NOT NULL ORDER BY l.id DESC LIMIT 5000`).all();
  const seen = new Map();
  for (const r of rows) {
    let raw;
    try {
      raw = JSON.parse(r.raw);
    } catch {
      continue;
    }
    // "No CRM": como o painel mostra (a administradora cadastrada, quando a carta está ligada a ela)
    const adm = r.official ? cleanAdminName(r.official) : upperAdmin(r.administrator_name);
    for (const [kind, value, result] of [['administradora', raw.administradora, adm], ['segmento', raw.segmento, SEGMENT_VALUES[r.segment] || r.segment]]) {
      const v = squash(value);
      if (!v) continue;
      const k = `${kind}|${r.partner_id}|${fold(v)}`;
      const cur = seen.get(k) || { kind, partner_id: r.partner_id, partner_name: r.partner_name || null, value: v.slice(0, 120), result: result || null, linked: kind === 'administradora' && !!r.official, count: 0 };
      cur.count += 1;
      seen.set(k, cur);
    }
  }
  const list = [...seen.values()].sort((a, b) => a.kind.localeCompare(b.kind) || fold(a.result).localeCompare(fold(b.result)) || b.count - a.count || a.value.localeCompare(b.value, 'pt-BR'));
  return {
    terms,
    kinds: KINDS, modes: MODES, segments: SEGMENT_VALUES,
    partners: db.prepare(`SELECT p.id, ${PARTNER_NAME} AS name FROM cont_partners p ORDER BY p.active DESC, 2`).all(),
    administrators: db.prepare('SELECT name FROM administrators WHERE active = 1 ORDER BY name').all().map((a) => cleanAdminName(a.name)),
    seen: list.slice(0, 300),
  };
}

function termInput(db, data, before = null) {
  const m = { ...(before || {}) };
  if (data.kind !== undefined) {
    if (!KINDS[data.kind]) throw badRequest('Tipo do termo: administradora ou segmento.');
    m.kind = data.kind;
  }
  if (data.partner_id !== undefined) {
    const id = data.partner_id === '' || data.partner_id === null ? null : Number(data.partner_id);
    if (id != null && !db.prepare('SELECT 1 FROM cont_partners WHERE id = ?').get(id)) throw badRequest('Parceiro não encontrado.');
    m.partner_id = id;
  }
  if (data.term !== undefined) m.term = squash(clean(data.term) || '').slice(0, 120);
  if (data.mode !== undefined) {
    if (!MODES[data.mode]) throw badRequest('Comparação: igual ou contém.');
    m.mode = data.mode;
  }
  if (data.replacement !== undefined) m.replacement = squash(clean(data.replacement) || '').slice(0, 120);
  m.mode = m.mode || 'igual';
  m.partner_id = m.partner_id ?? null;
  if (!m.kind) throw badRequest('Escolha se o termo é de administradora ou de segmento.');
  m.term_key = words(m.term);
  if (m.term_key.length < 2) throw badRequest('Informe o termo como o parceiro escreve (ex.: Magazine Luiza).');
  if (m.kind === 'segmento') {
    const seg = Object.keys(SEGMENT_VALUES).find((k) => k === m.replacement || fold(SEGMENT_VALUES[k]) === fold(m.replacement));
    if (!seg) throw badRequest('Segmento padrão: Imóvel, Veículo ou Serviços.');
    m.replacement = seg;
  } else if (!m.replacement || m.replacement.length < 2) {
    throw badRequest('Informe o nome padrão da administradora (ex.: MAGALU).');
  } else {
    m.replacement = upperAdmin(m.replacement);
  }
  const dup = db.prepare('SELECT id FROM cont_terms WHERE kind = ? AND term_key = ? AND COALESCE(partner_id, 0) = ? AND id <> ?')
    .get(m.kind, m.term_key, m.partner_id ?? 0, before?.id ?? 0);
  if (dup) throw badRequest(`Esse termo já está na base${m.partner_id ? ' para este parceiro' : ''}.`);
  return { partner_id: m.partner_id, kind: m.kind, term: m.term, term_key: m.term_key, mode: m.mode, replacement: m.replacement };
}

function save(db, user, id, data = {}) {
  requireManage(user);
  const now = nowIso();
  if (!id) {
    const o = termInput(db, data);
    const r = db.prepare('INSERT INTO cont_terms (partner_id, kind, term, term_key, mode, replacement, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(o.partner_id, o.kind, o.term, o.term_key, o.mode, o.replacement, user.id, now, now);
    audit(db, user, 'cont_term', Number(r.lastInsertRowid), 'criado', { tipo: o.kind, termo: o.term, padrao: o.replacement, parceiro: o.partner_id });
    return { id: Number(r.lastInsertRowid) };
  }
  const before = db.prepare('SELECT * FROM cont_terms WHERE id = ?').get(Number(id));
  if (!before) throw notFound('Termo não encontrado.');
  const o = termInput(db, data, before);
  db.prepare('UPDATE cont_terms SET partner_id = ?, kind = ?, term = ?, term_key = ?, mode = ?, replacement = ?, updated_at = ? WHERE id = ?')
    .run(o.partner_id, o.kind, o.term, o.term_key, o.mode, o.replacement, now, before.id);
  audit(db, user, 'cont_term', before.id, 'alterado', { tipo: o.kind, termo: o.term, padrao: o.replacement, parceiro: o.partner_id });
  return { id: before.id };
}

function remove(db, user, id) {
  requireManage(user);
  const t = db.prepare('SELECT * FROM cont_terms WHERE id = ?').get(Number(id));
  if (!t) throw notFound('Termo não encontrado.');
  db.prepare('DELETE FROM cont_terms WHERE id = ?').run(t.id);
  audit(db, user, 'cont_term', t.id, 'removido', { tipo: t.kind, termo: t.term, padrao: t.replacement });
  return { removed: true };
}

module.exports = { KINDS, MODES, SEGMENT_VALUES, cleanAdminName, upperAdmin, load, findTerm, standardAdmin, standardSegment, overview, save, remove, requireManage, words };
