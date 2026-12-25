'use strict';
/**
 * Engenharia de Vendas › captação social (só o administrador): Garimpo Social (P3), Interação do Perfil (P3) e Caçador Outbound (P4).
 *
 * O que este arquivo garante:
 *  - Nada é enviado sozinho: o agente escreve o rascunho e uma pessoa aprova. Com o Instagram conectado (instagram.js), o que foi
 *    aprovado na Interação sai pelo botão "Enviar"; sem ele, e sempre no Caçador, a pessoa envia pelo aplicativo e marca como enviado.
 *  - O que foi enviado ou respondido direto no aplicativo do Instagram é reconhecido na busca e entra na mesma conversa.
 *  - Contato frio (Caçador) e quem nos procurou (Interação) têm filas separadas (ev_messages.flow) e regras próprias.
 *  - O ruído (elogio, marcação, vendedor, recusa) não é guardado: só fica o dado de quem mostrou interesse ou ficou em dúvida.
 *  - Uma pessoa é uma linha em ev_profiles (pelo @). Vira cadastro do CRM quando responde com interesse ou por decisão do administrador,
 *    para o contato frio sem resposta não inflar a contagem de leads.
 *  - Quem pediu para sair não recebe mais nada, em nenhuma fila, mesmo que volte em outra planilha.
 */
const { tx, getSetting, setSetting } = require('../db');
const { audit } = require('../core');
const { badRequest, conflict, notFound, clean, nowIso, isValidEmail, normalizePhone, sha256 } = require('../util');
const { insertActivity, optouts } = require('./activities');
const { guard, FRONT_OF } = require('./engenharia');
const R = require('./engenharia-regras');

const MIN = 60000;
const DAY = 86400000;
const PAGE = 30;
const HEAT = { quente: 3, morno: 2, revisar: 1 };
const DISCARD = { vendedor: 'É vendedor ou concorrente', sem_interesse: 'Não tem interesse', fora_do_tema: 'Fora do tema', repetido: 'Já é nosso contato', pediu_para_sair: 'Pediu para sair', ignorado: 'Interação ignorada', outro: 'Outro motivo' };
const REFUSE = { tom: 'Tom errado', repetitiva: 'Repetitiva', informacao: 'Informação errada', pessoa: 'Não é a pessoa certa', outro: 'Outro motivo' };
const STAGES = {
  captura: ['Captura', 'Traz os comentários dos nossos posts e as DMs do Instagram conectado.'],
  resposta: ['Resposta automática', 'Quando um gatilho combina, prepara a resposta pública e a DM para você aprovar.'],
  triagem: ['Triagem', 'Classifica o interesse e separa o que é ruído.'],
  encaminhamento: ['Encaminhamento', 'Assim que a pessoa é qualificada, cria o lead no CRM.'],
};
const n = (v) => Number(v) || 0;
const text = (v, max) => {
  const s = clean(v);
  return s == null ? null : String(s).slice(0, max);
};
const parse = (s, d) => {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};

/* ------------------------- Configuração ------------------------- */

function settings(db) {
  const s = getSetting(db, 'engenharia_social') || {};
  return {
    etapas: Object.fromEntries(Object.keys(STAGES).map((k) => [k, !!s.etapas?.[k]])),
    outbound: { limite_dia: 20, intervalo_min: 2, intervalo_max: 6, ...(s.outbound || {}) },
  };
}
function saveStages(db, user, body = {}) {
  guard(user);
  const s = settings(db);
  for (const k of Object.keys(STAGES)) if (body[k] !== undefined) s.etapas[k] = !!body[k];
  setSetting(db, 'engenharia_social', s);
  audit(db, user, 'settings', null, 'interacao_etapas', s.etapas);
  return s.etapas;
}
function saveOutboundRules(db, user, body = {}) {
  guard(user);
  const s = settings(db);
  const int = (k, min, max, label) => {
    if (body[k] === undefined || body[k] === '') return;
    const v = Number(body[k]);
    if (!Number.isInteger(v) || v < min || v > max) throw badRequest(`${label}: informe um número inteiro de ${min} a ${max}.`);
    s.outbound[k] = v;
  };
  int('limite_dia', 1, 50, 'Limite por dia');
  int('intervalo_min', 1, 60, 'Intervalo mínimo');
  int('intervalo_max', 1, 120, 'Intervalo máximo');
  if (s.outbound.intervalo_max < s.outbound.intervalo_min) throw badRequest('O intervalo máximo não pode ser menor que o mínimo.');
  setSetting(db, 'engenharia_social', s);
  audit(db, user, 'settings', null, 'outbound_regras', s.outbound);
  return s.outbound;
}

/* ------------------------- Apoio ------------------------- */

const log = (db, user, { profile = null, event = null }, action, detail = null) => db.prepare('INSERT INTO ev_log (profile_id, event_id, action, detail, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
  .run(profile, event, action, detail == null ? null : String(detail).slice(0, 500), user?.id ?? null, nowIso());

const setRow = (db, table, id, fields) => {
  const f = { ...fields, updated_at: nowIso() };
  const cols = Object.keys(f);
  db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => f[c] ?? null), id);
};
const insert = (db, table, row) => {
  const cols = Object.keys(row);
  return Number(db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c] ?? null)).lastInsertRowid);
};
const load = (db, table, id, label) => {
  const r = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
  if (!r) throw notFound(`${label} não encontrado.`);
  return r;
};
/** O @ de quem teve os dados apagados fica só como código: a pessoa não volta por outra planilha. */
const hidden = (u) => `apagado_${sha256(u).slice(0, 20)}`;
/** Procura primeiro pelo código da pessoa no Instagram, que não muda quando ela troca o @. */
function findProfile(db, u, igId = null) {
  const p = igId ? db.prepare('SELECT * FROM ev_profiles WHERE ig_id IN (?, ?) ORDER BY id LIMIT 1').get(igId, hidden(igId)) : null;
  return p || db.prepare('SELECT * FROM ev_profiles WHERE username IN (?, ?)').get(u, hidden(u));
}
const isBlocked = (p) => !!p && (!!p.opted_out_at || p.username.startsWith('apagado_'));
/** Código externo: os das DMs passam de 100 letras e só mudam no fim, por isso entram resumidos, nunca cortados. */
const extId = (v) => {
  const s = clean(v);
  return s && String(s).length > 80 ? sha256(String(s)) : s;
};
/** Códigos da Meta são só números: qualquer outra coisa é descartada, porque eles entram no endereço do envio. */
const metaId = (v) => (/^\d{3,40}$/.test(String(v ?? '')) ? String(v) : null);
const sameText = (a, b) => R.flat(a).replace(/\s+/g, ' ').trim() === R.flat(b).replace(/\s+/g, ' ').trim();

const enrichmentOf = (p) => ((p.phone_norm || p.email_norm) && p.name && p.front ? 'completo' : p.name || p.phone_norm || p.email_norm || p.city || p.bio ? 'parcial' : 'pendente');

/** Conferência humana de uma decisão do agente: a última vale. verdict nulo apaga. */
function review(db, user, agent, refType, refId, verdict, note = null) {
  db.prepare('DELETE FROM ev_reviews WHERE agent = ? AND ref_type = ? AND ref_id = ?').run(agent, refType, refId);
  if (verdict) insert(db, 'ev_reviews', { agent, ref_type: refType, ref_id: refId, verdict, note: text(note, 300), user_id: user.id, created_at: nowIso() });
}

function optedOut(db, { profile, contactId }) {
  if (profile?.opted_out_at) return true;
  const id = contactId || profile?.contact_id;
  if (!id) return false;
  const c = db.prepare('SELECT optouts, anonymized_at FROM contacts WHERE id = ?').get(id);
  return !c || !!c.anonymized_at || optouts(c).includes('todos');
}

/* ------------------------- Garimpo: importação ------------------------- */

const LIMIT_ROWS = 1000;

function importRows(db, user, body = {}) {
  guard(user);
  const kind = body.tipo;
  const rows = Array.isArray(body.linhas) ? body.linhas : null;
  if (!['posts', 'comentarios', 'perfis'].includes(kind)) throw badRequest('Escolha o que a planilha traz: posts, comentários ou perfis.');
  if (!rows?.length) throw badRequest('A planilha está vazia.');
  if (rows.length > LIMIT_ROWS) throw badRequest(`Envie até ${LIMIT_ROWS} linhas por vez.`);
  const mapped = rows.map((r) => R.mapRow(kind, r));
  const need = { posts: ['code', 'url'], comentarios: ['username', 'text'], perfis: ['username'] }[kind];
  const seen = new Set(mapped.flatMap((r) => Object.keys(r)));
  if (kind === 'posts' ? !need.some((k) => seen.has(k)) : need.some((k) => !seen.has(k))) {
    throw badRequest({ posts: 'Não achei a coluna com o link ou o código do post.', comentarios: 'Não achei as colunas com o usuário e o texto do comentário.', perfis: 'Não achei a coluna com o usuário do Instagram.' }[kind]);
  }
  const out = tx(db, () => ({ posts: importPosts, comentarios: importComments, perfis: importProfiles })[kind](db, user, mapped));
  audit(db, user, 'ev_import', null, 'garimpo_importado', { tipo: kind, ...out });
  return out;
}

function importPosts(db, user, rows) {
  const out = { lidos: rows.length, novos: 0, atualizados: 0, sem_link: 0, sorteio: 0, fora_do_tema: 0 };
  const now = nowIso();
  const addTag = db.prepare('INSERT INTO ev_post_tags (post_id, tag) VALUES (?, ?) ON CONFLICT(post_id, tag) DO NOTHING');
  for (const r of rows) {
    const code = R.postCode(r.code) || R.postCode(r.url);
    if (!code) {
      out.sem_link++;
      continue;
    }
    const tags = R.hashtagsOf(r.hashtags, r.caption);
    const kind = R.postKind(r.caption, tags);
    if (kind !== 'valido') out[kind]++;
    const row = {
      url: r.url && /instagram\.com/i.test(r.url) ? text(r.url, 300) : `https://www.instagram.com/p/${code}/`, owner: R.username(r.owner), caption: text(r.caption, 1500), kind,
      comments: R.toInt(r.comments), likes: R.toInt(r.likes), asked_word: R.askedWord(r.caption), posted_at: R.isoOf(r.at),
    };
    let post = db.prepare('SELECT id FROM ev_posts WHERE code = ?').get(code);
    if (post) {
      setRow(db, 'ev_posts', post.id, Object.fromEntries(Object.entries(row).filter(([, v]) => v != null)));
      out.atualizados++;
    } else {
      post = { id: insert(db, 'ev_posts', { code, ...row, created_at: now, updated_at: now }) };
      out.novos++;
    }
    for (const t of tags.slice(0, 40)) addTag.run(post.id, t);
  }
  return out;
}

const activePatterns = (db) => db.prepare('SELECT * FROM ev_patterns WHERE active = 1 ORDER BY id').all();

/** Atualiza a nota do perfil com o melhor comentário dele. */
function refreshProfile(db, id) {
  const list = db.prepare('SELECT c.*, p.caption FROM ev_comments c LEFT JOIN ev_posts p ON p.id = c.post_id WHERE c.profile_id = ?').all(id);
  const p = db.prepare('SELECT front FROM ev_profiles WHERE id = ?').get(id);
  const heat = list.map((c) => c.signal).sort((a, b) => n(HEAT[b]) - n(HEAT[a]))[0];
  setRow(db, 'ev_profiles', id, {
    suggested: list.some((c) => c.fit) ? 1 : 0, score: Math.max(0, ...list.map((c) => c.score)), temperature: ['quente', 'morno'].includes(heat) ? heat : null,
    front: p.front || R.detectFront(...list.map((c) => c.body), ...list.map((c) => c.caption)),
  });
}

function importComments(db, user, rows) {
  const out = { lidos: rows.length, aderentes: 0, em_duvida: 0, ruido: 0, repetidos: 0, bloqueados: 0, invalidos: 0, perfis_novos: 0 };
  const patterns = activePatterns(db);
  const now = nowIso();
  const posts = new Map();
  const touched = new Set();
  const postOf = (code) => {
    if (!code) return null;
    if (!posts.has(code)) {
      let p = db.prepare('SELECT * FROM ev_posts WHERE code = ?').get(code);
      // Post que não veio na planilha de posts: fica registrado, mas fora do ranking (não sabemos a legenda)
      if (!p) p = { id: insert(db, 'ev_posts', { code, url: `https://www.instagram.com/p/${code}/`, kind: 'sem_dados', collected_at: now, created_at: now, updated_at: now }), owner: null, caption: null, asked_word: null };
      else if (!p.collected_at) db.prepare('UPDATE ev_posts SET collected_at = ? WHERE id = ?').run(now, p.id);
      posts.set(code, p);
    }
    return posts.get(code);
  };
  for (const r of rows) {
    const u = R.username(r.username);
    const body = text(r.text, 1000);
    if (!u || !body) {
      out.invalidos++;
      continue;
    }
    const code = R.postCode(r.url) || R.postCode(r.code);
    const ext = `ig:${text(r.id, 60) || sha256(`${u}|${code || ''}|${R.flat(body)}`).slice(0, 32)}`;
    if (db.prepare('SELECT 1 FROM ev_comments WHERE external_id = ?').get(ext)) {
      out.repetidos++;
      continue;
    }
    const post = postOf(code);
    const j = R.judge(body, patterns, { asked: post?.asked_word, ownerIsAuthor: !!post?.owner && post.owner === u });
    if (!j.fit && j.signal === 'ruido') {
      out.ruido++;
      continue;
    }
    let p = findProfile(db, u);
    if (isBlocked(p)) {
      out.bloqueados++;
      continue;
    }
    if (!p) {
      p = { id: insert(db, 'ev_profiles', { username: u, name: text(r.name, 120), created_at: now, updated_at: now }) };
      out.perfis_novos++;
      log(db, user, { profile: p.id }, 'extraido', `Comentário em post de @${post?.owner || 'autor não informado'}`);
    }
    insert(db, 'ev_comments', { external_id: ext, profile_id: p.id, post_id: post?.id, pattern_id: j.pattern?.id, body, signal: j.signal, reason: j.reason, score: j.score, fit: j.fit ? 1 : 0, commented_at: R.isoOf(r.at), created_at: now });
    out[j.fit ? 'aderentes' : 'em_duvida']++;
    touched.add(p.id);
  }
  for (const id of touched) refreshProfile(db, id);
  return out;
}

function importProfiles(db, user, rows) {
  const out = { lidos: rows.length, completados: 0, fora_do_garimpo: 0, bloqueados: 0 };
  for (const r of rows) {
    const u = R.username(r.username);
    const p = u && findProfile(db, u);
    if (!p) out.fora_do_garimpo++;
    else if (isBlocked(p)) out.bloqueados++;
    else {
      // Só completa o que está vazio: o que uma pessoa digitou não é trocado pela planilha
      const found = R.contactFromBio(r.bio, r.link);
      const phone = R.phoneOf(r.phone) || found.phone;
      const email = r.email && isValidEmail(String(r.email).toLowerCase()) ? String(r.email).toLowerCase() : found.email;
      const next = { name: text(r.name, 120), bio: text(r.bio, 600), link: text(r.link, 300), city: text(r.city, 80), phone, phone_norm: phone, email, email_norm: email };
      const fields = Object.fromEntries(Object.entries(next).filter(([k, v]) => v && !p[k]));
      if (Object.keys(fields).length) {
        setRow(db, 'ev_profiles', p.id, { ...fields, enriched_at: nowIso() });
        log(db, user, { profile: p.id }, 'enriquecido', `Planilha: ${Object.keys(fields).filter((k) => !k.endsWith('_norm')).join(', ')}`);
        out.completados++;
      }
    }
  }
  return out;
}

/* ------------------------- Garimpo: hashtags e comentário padrão ------------------------- */

function hashtags(db, user) {
  guard(user);
  const rows = db.prepare(`SELECT t.tag, COUNT(*) AS posts, COALESCE(SUM(p.comments), 0) AS comentarios, COUNT(DISTINCT p.owner) AS perfis,
      (SELECT COUNT(DISTINCT c.profile_id) FROM ev_comments c JOIN ev_post_tags t2 ON t2.post_id = c.post_id WHERE t2.tag = t.tag AND c.fit = 1) AS aderentes
    FROM ev_post_tags t JOIN ev_posts p ON p.id = t.post_id WHERE p.kind = 'valido' GROUP BY t.tag ORDER BY COALESCE(SUM(p.comments), 0) DESC, COUNT(*) DESC, t.tag LIMIT 40`).all()
    .map((r) => ({ ...r, media: r.posts ? Math.round(r.comentarios / r.posts) : 0 }));
  const kinds = Object.fromEntries(db.prepare('SELECT kind, COUNT(*) AS n FROM ev_posts GROUP BY kind').all().map((r) => [r.kind, n(r.n)]));
  // Onde vale coletar os comentários: tema certo, recente (o peso cai pela metade a cada 30 dias) e no máximo 3 posts por perfil
  const since = new Date(Date.now() - 90 * DAY).toISOString();
  const perOwner = {};
  const targets = db.prepare("SELECT id, code, url, owner, caption, comments, posted_at, asked_word FROM ev_posts WHERE kind = 'valido' AND collected_at IS NULL AND comments >= 5 AND posted_at >= ?").all(since)
    .map((p) => ({ ...p, caption: String(p.caption || '').slice(0, 140), nota: Math.min(p.comments, 200) * 0.5 ** ((Date.now() - Date.parse(p.posted_at)) / DAY / 30) }))
    .sort((a, b) => b.nota - a.nota)
    .filter((p) => (perOwner[p.owner || p.code] = n(perOwner[p.owner || p.code]) + 1) <= 3)
    .slice(0, 25);
  return { hashtags: rows, posts: kinds, alvos: targets };
}

const patternView = (p, usage) => ({ ...p, active: !!p.active, usos: n(usage?.usos), certos: n(usage?.certos), conferidos: n(usage?.conferidos) });
function patterns(db, user) {
  guard(user);
  const usage = new Map(db.prepare(`SELECT c.pattern_id AS id, COUNT(DISTINCT c.profile_id) AS usos, COUNT(DISTINCT CASE WHEN r.verdict = 'certo' THEN c.profile_id END) AS certos, COUNT(DISTINCT CASE WHEN r.verdict IS NOT NULL THEN c.profile_id END) AS conferidos
    FROM ev_comments c LEFT JOIN ev_reviews r ON r.agent = 'P3' AND r.ref_type = 'perfil' AND r.ref_id = c.profile_id WHERE c.pattern_id IS NOT NULL GROUP BY c.pattern_id`).all().map((r) => [r.id, r]));
  return { padroes: db.prepare('SELECT * FROM ev_patterns ORDER BY active DESC, id').all().map((p) => patternView(p, usage.get(p.id))), prontos: R.READY_PATTERNS.length };
}
/** Com o filtro novo, quem ainda não foi conferido é avaliado de novo. O que uma pessoa já decidiu não muda. */
function rescore(db) {
  const list = activePatterns(db);
  const rows = db.prepare("SELECT c.id, c.body, c.profile_id, p.asked_word FROM ev_comments c JOIN ev_profiles f ON f.id = c.profile_id LEFT JOIN ev_posts p ON p.id = c.post_id WHERE f.status = 'novo' AND f.source = 'garimpo'").all();
  const up = db.prepare('UPDATE ev_comments SET pattern_id = ?, signal = ?, reason = ?, score = ?, fit = ? WHERE id = ?');
  for (const c of rows) {
    const j = R.judge(c.body, list, { asked: c.asked_word });
    up.run(j.pattern?.id ?? null, j.signal, j.reason, j.score, j.fit ? 1 : 0, c.id);
  }
  for (const id of new Set(rows.map((r) => r.profile_id))) refreshProfile(db, id);
}
function savePattern(db, user, id, body = {}) {
  guard(user);
  const cur = id ? load(db, 'ev_patterns', id, 'Comentário padrão') : { min_score: 60, active: 1 };
  const row = {
    name: body.name === undefined ? cur.name : text(body.name, 80), example: body.example === undefined ? cur.example : text(body.example, 1000), required: body.required === undefined ? cur.required : text(body.required, 300),
    excluded: body.excluded === undefined ? cur.excluded : text(body.excluded, 300), min_score: body.min_score === undefined || body.min_score === '' ? cur.min_score : Number(body.min_score), active: body.active === undefined ? cur.active : body.active ? 1 : 0,
  };
  if (!row.name) throw badRequest('Dê um nome ao comentário padrão.');
  if (!row.example) throw badRequest('Escreva pelo menos um exemplo de comentário.');
  if (!Number.isInteger(row.min_score) || row.min_score < 30 || row.min_score > 100) throw badRequest('A semelhança mínima vai de 30 a 100.');
  return tx(db, () => {
    const now = nowIso();
    const saved = id ? (setRow(db, 'ev_patterns', cur.id, row), cur.id) : insert(db, 'ev_patterns', { ...row, created_by: user.id, created_at: now, updated_at: now });
    rescore(db);
    audit(db, user, 'ev_pattern', saved, id ? 'alterado' : 'criado', { nome: row.name });
    return { id: saved };
  });
}
function readyPatterns(db, user) {
  guard(user);
  return tx(db, () => {
    const have = new Set(db.prepare('SELECT name FROM ev_patterns').all().map((r) => r.name));
    const now = nowIso();
    const add = R.READY_PATTERNS.filter((p) => !have.has(p.name));
    for (const p of add) insert(db, 'ev_patterns', { ...p, created_by: user.id, created_at: now, updated_at: now });
    rescore(db);
    return { criados: add.length };
  });
}
function removePattern(db, user, id) {
  guard(user);
  const p = load(db, 'ev_patterns', id, 'Comentário padrão');
  tx(db, () => {
    db.prepare('UPDATE ev_comments SET pattern_id = NULL WHERE pattern_id = ?').run(p.id);
    db.prepare('DELETE FROM ev_patterns WHERE id = ?').run(p.id);
    rescore(db);
    audit(db, user, 'ev_pattern', p.id, 'excluido', { nome: p.name });
  });
}
function testComment(db, user, body = {}) {
  guard(user);
  const t = text(body.texto, 1000);
  if (!t) throw badRequest('Cole um comentário para testar.');
  const list = activePatterns(db);
  const j = R.judge(t, list);
  return { aproveita: j.fit, sinal: j.signal, motivo: R.REASONS[j.reason] || j.reason, padroes: list.map((p) => ({ nome: p.name, nota: R.patternScore(p, t), minimo: p.min_score })).sort((a, b) => b.nota - a.nota) };
}

/* ------------------------- Garimpo: pessoas ------------------------- */

const STEP_STATUS = { perfis: ['novo'], enriquecer: ['separado'], fila: ['na_fila', 'abordado', 'respondeu', 'no_crm'], descartados: ['descartado'] };
const marks = (list) => list.map(() => '?').join(',');

function steps(db) {
  const c = Object.fromEntries(db.prepare("SELECT status, COUNT(*) AS n FROM ev_profiles WHERE source = 'garimpo' GROUP BY status").all().map((r) => [r.status, n(r.n)]));
  const sum = (list) => list.reduce((a, s) => a + n(c[s]), 0);
  return {
    hashtags: n(db.prepare("SELECT COUNT(DISTINCT t.tag) AS n FROM ev_post_tags t JOIN ev_posts p ON p.id = t.post_id WHERE p.kind = 'valido'").get().n), padroes: n(db.prepare('SELECT COUNT(*) AS n FROM ev_patterns WHERE active = 1').get().n),
    ...Object.fromEntries(Object.entries(STEP_STATUS).map(([k, list]) => [k, sum(list)])),
  };
}
/** Comentário que melhor representa a pessoa, com o post e as hashtags de onde ela veio. */
function originOf(db, profileId) {
  const c = db.prepare(`SELECT c.*, p.url AS post_url, p.owner AS post_owner, p.id AS pid, t.name AS padrao FROM ev_comments c LEFT JOIN ev_posts p ON p.id = c.post_id LEFT JOIN ev_patterns t ON t.id = c.pattern_id
    WHERE c.profile_id = ? ORDER BY c.fit DESC, c.score DESC, c.id DESC LIMIT 1`).get(profileId);
  if (!c) return null;
  const tags = c.pid ? db.prepare('SELECT tag FROM ev_post_tags WHERE post_id = ? ORDER BY tag LIMIT 4').all(c.pid).map((r) => r.tag) : [];
  return { texto: c.body, nota: c.score, motivo: R.REASONS[c.reason] || c.reason, padrao: c.padrao, em: c.commented_at || c.created_at, post: c.post_url, dono: c.post_owner, hashtags: tags, comentarios: n(db.prepare('SELECT COUNT(*) AS n FROM ev_comments WHERE profile_id = ?').get(profileId).n) };
}
const personView = (db, p) => ({
  id: p.id, username: p.username, source: p.source, status: p.status, suggested: !!p.suggested, score: p.score, temperature: p.temperature, front: p.front, front_label: R.FRONTS[p.front] || null, name: p.name, bio: p.bio, link: p.link,
  phone: p.phone, email: p.email, city: p.city, notes: p.notes, discard_reason: DISCARD[p.discard_reason] || p.discard_reason, contact_id: p.contact_id, opted_out: !!p.opted_out_at, created_at: p.created_at, updated_at: p.updated_at,
  enrichment: enrichmentOf(p), seller: R.looksSeller(`${p.username.replace(/[._]/g, ' ')} ${p.name || ''} ${p.bio || ''}`), origem: originOf(db, p.id),
});
function people(db, user, q = {}) {
  guard(user);
  const step = STEP_STATUS[q.etapa] ? q.etapa : 'perfis';
  const where = [`source = 'garimpo'`, `status IN (${marks(STEP_STATUS[step])})`];
  const params = [...STEP_STATUS[step]];
  if (q.busca) {
    where.push('(username LIKE ? OR name LIKE ?)');
    params.push(`%${String(q.busca).replace(/^@/, '')}%`, `%${q.busca}%`);
  }
  if (q.so === 'sugeridos') where.push('suggested = 1');
  if (q.so === 'duvida') where.push('suggested = 0');
  const total = n(db.prepare(`SELECT COUNT(*) AS n FROM ev_profiles WHERE ${where.join(' AND ')}`).get(...params).n);
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const rows = db.prepare(`SELECT * FROM ev_profiles WHERE ${where.join(' AND ')} ORDER BY ${step === 'perfis' ? "suggested DESC, CASE temperature WHEN 'quente' THEN 0 WHEN 'morno' THEN 1 ELSE 2 END, score DESC, id DESC" : 'updated_at DESC, id DESC'} LIMIT ? OFFSET ?`).all(...params, PAGE, (page - 1) * PAGE);
  return { etapa: step, passos: steps(db), total, page, limit: PAGE, rows: rows.map((p) => personView(db, p)), motivos: DISCARD, frentes: R.FRONTS };
}
const idsOf = (body) => {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [body.ids]).map(Number).filter(Number.isInteger))];
  if (!ids.length) throw badRequest('Escolha pelo menos uma pessoa.');
  if (ids.length > 200) throw badRequest('Escolha até 200 pessoas por vez.');
  return ids;
};
/** Separar confirma a sugestão do P3; descartar uma sugestão conta como erro dele. É daqui que sai o acerto do agente. */
function decide(db, user, body = {}) {
  guard(user);
  const { acao, motivo } = body;
  if (!['separar', 'descartar', 'voltar'].includes(acao)) throw badRequest('Ação inválida.');
  if (acao === 'descartar' && !DISCARD[motivo]) throw badRequest('Escolha o motivo do descarte.');
  return tx(db, () => {
    let done = 0;
    for (const id of idsOf(body)) {
      const p = load(db, 'ev_profiles', id, 'Perfil');
      const from = { separar: ['novo'], descartar: ['novo', 'separado'], voltar: ['descartado', 'separado'] }[acao];
      if (!from.includes(p.status) || p.opted_out_at) continue;
      if (acao === 'descartar' && motivo === 'pediu_para_sair') {
        optOut(db, user, { profile: p });
        done++;
        continue;
      }
      setRow(db, 'ev_profiles', p.id, { status: { separar: 'separado', descartar: 'descartado', voltar: 'novo' }[acao], discard_reason: acao === 'descartar' ? motivo : null });
      if (p.suggested) review(db, user, 'P3', 'perfil', p.id, { separar: 'certo', descartar: 'errado', voltar: null }[acao], acao === 'descartar' ? DISCARD[motivo] : null);
      log(db, user, { profile: p.id }, { separar: 'separado', descartar: 'descartado', voltar: 'reaberto' }[acao], acao === 'descartar' ? DISCARD[motivo] : null);
      done++;
    }
    return { feitos: done };
  });
}

/** Cadastros do CRM com o mesmo telefone ou e-mail. */
const crmMatches = (db, p) => (p.phone_norm || p.email_norm ? require('./contacts').findDuplicates(db, { phones: [p.phone_norm], email: p.email_norm }).map((d) => ({ id: d.id, name: d.name, reasons: d.reasons })) : []);

function savePerson(db, user, id, body = {}) {
  guard(user);
  const p = load(db, 'ev_profiles', id, 'Perfil');
  if (p.opted_out_at) throw badRequest('Esta pessoa pediu para sair. Os dados dela não podem ser alterados.');
  const f = {};
  for (const [k, max] of [['name', 120], ['bio', 600], ['link', 300], ['city', 80], ['notes', 500]]) if (body[k] !== undefined) f[k] = text(body[k], max);
  if (body.front !== undefined) {
    if (body.front && !R.FRONTS[body.front]) throw badRequest('Frente inválida.');
    f.front = body.front || null;
  }
  if (body.phone !== undefined) {
    const norm = clean(body.phone) ? R.phoneOf(body.phone) : null;
    if (clean(body.phone) && !norm) throw badRequest('Telefone inválido: confira o DDD e a quantidade de números.');
    Object.assign(f, { phone: norm, phone_norm: norm });
  }
  if (body.email !== undefined) {
    const e = text(body.email, 160)?.toLowerCase() || null;
    if (e && !isValidEmail(e)) throw badRequest('E-mail inválido.');
    Object.assign(f, { email: e, email_norm: e });
  }
  // O que a própria pessoa publicou na bio completa o que ficou em branco
  const found = R.contactFromBio(f.bio ?? p.bio, f.link ?? p.link);
  const doBio = [];
  if (found.phone && !(f.phone ?? (body.phone === undefined ? p.phone : null))) (Object.assign(f, { phone: found.phone, phone_norm: found.phone }), doBio.push('telefone'));
  if (found.email && !(f.email ?? (body.email === undefined ? p.email : null))) (Object.assign(f, { email: found.email, email_norm: found.email }), doBio.push('e-mail'));
  setRow(db, 'ev_profiles', p.id, { ...f, enriched_at: nowIso() });
  log(db, user, { profile: p.id }, 'enriquecido', doBio.length ? `Da bio: ${doBio.join(' e ')}` : null);
  const next = load(db, 'ev_profiles', p.id, 'Perfil');
  return { ...personView(db, next), da_bio: doBio, no_crm: crmMatches(db, next) };
}

function person(db, user, id) {
  guard(user);
  const p = load(db, 'ev_profiles', id, 'Perfil');
  return { ...personView(db, p), no_crm: p.contact_id ? [] : crmMatches(db, p), trilha: trail(db, { profile: p.id }) };
}
/** Trilha da pessoa ou de uma interação (com o que valeu para a pessoa toda: ida ao CRM e pedido para sair). */
function trail(db, { profile, event }) {
  const person = profile ? null : db.prepare('SELECT profile_id FROM ev_events WHERE id = ?').get(event)?.profile_id;
  return db.prepare(`SELECT l.action, l.detail, l.created_at, u.name AS user_name FROM ev_log l LEFT JOIN users u ON u.id = l.user_id WHERE ${profile ? 'l.profile_id = ?' : "l.event_id = ? OR (l.profile_id = ? AND l.event_id IS NULL AND l.action IN ('no_crm', 'pediu_para_sair'))"} ORDER BY l.id DESC LIMIT 100`).all(...(profile ? [profile] : [event, person || 0]));
}

/* ------------------------- Mensagens ------------------------- */

const recent = (db) => db.prepare("SELECT skeleton FROM ev_messages WHERE flow = 'outbound' AND status <> 'recusada' ORDER BY id DESC LIMIT 90").all().map((r) => r.skeleton).filter(Boolean);
const personName = (db, m) => (m.profile_id ? db.prepare('SELECT name FROM ev_profiles WHERE id = ?').get(m.profile_id)?.name : m.contact_id ? db.prepare('SELECT name FROM contacts WHERE id = ?').get(m.contact_id)?.name : null) || '';

function newMessage(db, user, row) {
  const now = nowIso();
  return insert(db, 'ev_messages', { persona: 'ana', status: 'rascunho', ...row, body_original: row.body, skeleton: R.skeleton(row.body, R.firstName(personName(db, row))), created_by: user?.id ?? null, created_at: now, updated_at: now });
}
const cancelPending = (db, where, params, why) => db.prepare(`UPDATE ev_messages SET status = 'recusada', refuse_reason = ?, updated_at = ? WHERE status IN ('rascunho', 'aprovada') AND ${where}`).run(why, nowIso(), ...params);

/** Leva a pessoa do garimpo para a fila do Caçador, já com o rascunho da primeira mensagem. */
function enqueue(db, user, body = {}) {
  guard(user);
  const channel = body.canal === 'whatsapp' ? 'whatsapp' : 'direct';
  return tx(db, () => {
    const out = { na_fila: 0, ja_no_crm: 0, sem_telefone: 0, ignorados: 0 };
    for (const id of idsOf(body)) {
      const p = load(db, 'ev_profiles', id, 'Perfil');
      if (p.status !== 'separado' || optedOut(db, { profile: p })) {
        out.ignorados++;
        continue;
      }
      const match = crmMatches(db, p);
      if (match.length) {
        // Já é cadastro: quem atende continua, e a pessoa não recebe mensagem fria
        setRow(db, 'ev_profiles', p.id, { status: 'no_crm', contact_id: match.length === 1 ? match[0].id : null, discard_reason: null });
        log(db, user, { profile: p.id }, 'ja_no_crm', match.map((m) => `${m.name} (${m.reasons.join(', ')})`).join('; '));
        if (match.length === 1) mirrorProfile(db, user, p.id, match[0].id);
        out.ja_no_crm++;
        continue;
      }
      if (channel === 'whatsapp' && !p.phone_norm) {
        out.sem_telefone++;
        continue;
      }
      const text2 = R.draft({ name: p.name, front: p.front, comment: true, seed: p.id, recent: recent(db) });
      newMessage(db, user, { flow: 'outbound', channel, agent: 'P4', profile_id: p.id, body: text2 });
      setRow(db, 'ev_profiles', p.id, { status: 'na_fila' });
      log(db, user, { profile: p.id }, 'na_fila', channel === 'whatsapp' ? 'WhatsApp' : 'DM');
      out.na_fila++;
    }
    return out;
  });
}

/** Leads importados ou de prospecção que ninguém chamou ainda: entram na mesma fila, pelo WhatsApp da Ana. */
function pullLeads(db, user, body = {}) {
  guard(user);
  const limit = Math.min(50, Math.max(1, parseInt(body.quantidade, 10) || 10));
  const origins = Object.entries(FRONT_OF).filter(([, f]) => f === 'outbound').map(([k]) => k);
  const rows = db.prepare(`SELECT c.id, c.name, c.optouts, COALESCE(c.whatsapp_norm, c.phone1_norm) AS phone,
      (SELECT o.credit_category FROM opportunities o WHERE o.contact_id = c.id AND o.credit_category IS NOT NULL ORDER BY o.id DESC LIMIT 1) AS categoria
    FROM contacts c WHERE c.merged_into_id IS NULL AND c.anonymized_at IS NULL AND c.relationship <> 'cliente' AND c.first_contact_at IS NULL AND c.optouts = '[]' AND c.origin IN (${marks(origins)})
      AND COALESCE(c.whatsapp_norm, c.phone1_norm) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ev_messages m WHERE m.contact_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM wa_conversations w WHERE w.contact_id = c.id) ORDER BY c.created_at DESC, c.id DESC LIMIT ?`).all(...origins, limit * 3);
  return tx(db, () => {
    let done = 0;
    for (const c of rows) {
      const phone = R.phoneOf(c.phone);
      if (done >= limit || phone?.length !== 11) continue; // só celular recebe WhatsApp
      const front = R.detectFront(c.categoria);
      newMessage(db, user, { flow: 'outbound', channel: 'whatsapp', agent: 'P4', contact_id: c.id, body: R.draft({ name: c.name, front, seed: c.id, recent: recent(db) }) });
      done++;
    }
    if (done) audit(db, user, 'ev_message', null, 'outbound_leads_do_crm', { quantidade: done });
    return { na_fila: done };
  });
}

/* Fuso do lead pelo DDD (horas atrás de UTC) */
const ZONE = { 65: 4, 66: 4, 67: 4, 68: 5, 69: 4, 92: 4, 95: 4, 97: 4 };
/** Janela do contato frio: segunda a sexta das 8h às 20h, sábado das 9h às 13h, no horário do lead. */
function windowOf(phone, now = Date.now()) {
  const local = new Date(now - (ZONE[String(phone || '').slice(0, 2)] || 3) * 3600000);
  const h = local.getUTCHours();
  const d = local.getUTCDay();
  return d >= 1 && d <= 5 ? h >= 8 && h < 20 : d === 6 && h >= 9 && h < 13;
}
/** Ritmo de cada canal: quanto já saiu hoje e quando pode sair o próximo, com intervalo variado. */
function rhythm(db, now = Date.now()) {
  const rules = settings(db).outbound;
  const today = new Date(Math.floor((now - 3 * 3600000) / DAY) * DAY + 3 * 3600000).toISOString();
  const channels = Object.fromEntries(['direct', 'whatsapp'].map((ch) => {
    const r = db.prepare("SELECT COUNT(*) AS n, MAX(sent_at) AS last, MAX(id) AS id FROM ev_messages WHERE flow = 'outbound' AND channel = ? AND sent_at >= ?").get(ch, today);
    const gap = rules.intervalo_min + ((n(r.id) * 7) % (rules.intervalo_max - rules.intervalo_min + 1));
    const next = r.last ? Date.parse(r.last) + gap * MIN : null;
    return [ch, { hoje: n(r.n), limite: rules.limite_dia, proximo: next && next > now ? new Date(next).toISOString() : null }];
  }));
  return { regras: rules, janela_aberta: windowOf(null, now), canais: channels };
}

function messageView(db, m) {
  const p = m.profile_id ? db.prepare('SELECT * FROM ev_profiles WHERE id = ?').get(m.profile_id) : null;
  const c = m.contact_id ? db.prepare('SELECT id, name, whatsapp, phone1, whatsapp_norm, phone1_norm, origin FROM contacts WHERE id = ?').get(m.contact_id) : null;
  const name = p?.name || c?.name || '';
  const phone = p?.phone_norm || c?.whatsapp_norm || c?.phone1_norm || null;
  const kind = m.channel === 'comentario' ? 'publica' : m.flow === 'outbound' ? 'abertura' : 'conversa';
  const pending = ['rascunho', 'aprovada'].includes(m.status);
  const rec = pending && m.flow === 'outbound' ? db.prepare("SELECT skeleton FROM ev_messages WHERE flow = 'outbound' AND status <> 'recusada' AND id < ? ORDER BY id DESC LIMIT 90").all(m.id).map((r) => r.skeleton) : [];
  return {
    id: m.id, flow: m.flow, channel: m.channel, agent: m.agent, persona: m.persona, status: m.status, body: m.body, editada: m.body !== m.body_original, refuse_reason: REFUSE[m.refuse_reason] || m.refuse_reason, approved_at: m.approved_at, sent_at: m.sent_at,
    reply_body: m.reply_body, reply_at: m.reply_at, reply_ref: !!m.reply_ref, outcome: m.outcome, created_at: m.created_at, envio: m.status === 'aprovada' ? require('./instagram').sendInfo(db, m) : null, erros: pending ? R.checkMessage(m.body, { name: R.firstName(name), recent: rec, kind }).filter((e) => e !== 'humano' || m.persona === 'ana').map((e) => R.ERRORS[e]) : [],
    pessoa: { profile_id: p?.id || null, contact_id: c?.id || p?.contact_id || null, username: p?.username || null, nome: name || null, telefone: phone, frente: R.FRONTS[p?.front] || null, temperatura: p?.temperature || null },
    origem: p ? originOf(db, p.id) : null, janela_aberta: m.channel === 'whatsapp' ? windowOf(phone) : windowOf(null),
  };
}
const OUT_STATUS = ['rascunho', 'aprovada', 'enviada', 'respondida', 'recusada'];
function outbound(db, user, q = {}) {
  guard(user);
  const status = OUT_STATUS.includes(q.status) ? q.status : 'rascunho';
  const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) AS n FROM ev_messages WHERE flow = 'outbound' GROUP BY status").all().map((r) => [r.status, n(r.n)]));
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const rows = db.prepare(`SELECT * FROM ev_messages WHERE flow = 'outbound' AND status = ? ORDER BY ${['rascunho', 'aprovada'].includes(status) ? 'id' : 'updated_at DESC, id DESC'} LIMIT ? OFFSET ?`).all(status, PAGE, (page - 1) * PAGE);
  const sent = n(counts.enviada) + n(counts.respondida);
  const conv = n(db.prepare("SELECT COUNT(*) AS n FROM ev_messages WHERE flow = 'outbound' AND outcome = 'interesse'").get().n);
  return { status, contagem: Object.fromEntries(OUT_STATUS.map((s) => [s, n(counts[s])])), total: n(counts[status]), page, limit: PAGE, rows: rows.map((m) => messageView(db, m)), ritmo: rhythm(db), resultado: { enviadas: sent, responderam: n(counts.respondida), interesse: conv }, motivos: REFUSE };
}

/** Copia para o histórico do cadastro a DM ou o WhatsApp já enviado e a resposta (uma vez só, pelo código da mensagem). */
function mirror(db, user, m) {
  if (!m.contact_id || !m.sent_at) return;
  const put = (type, direction, notes, at, ext) => {
    if (db.prepare("SELECT 1 FROM activities WHERE source = 'engenharia' AND external_id = ?").get(ext)) return;
    insertActivity(db, { contact_id: m.contact_id, type, channel: { direct: 'direct', whatsapp: 'whatsapp' }[m.channel], direction, notes, occurred_at: at, source: 'engenharia', external_id: ext, ref_type: 'ev_message', ref_id: m.id, user_id: m.sent_by || user?.id || null });
  };
  if (m.channel === 'comentario') put('observacao', null, `Resposta pública no Instagram: ${m.body}`, m.sent_at, `ev:${m.id}:out`);
  else put(m.channel === 'direct' ? 'direct_enviado' : 'mensagem_enviada', 'saida', m.body, m.sent_at, `ev:${m.id}:out`);
  // Resposta que chegou pela busca do Instagram já entra como DM recebida (mirrorEvent)
  if (m.reply_at && !m.reply_ref) put(m.channel === 'whatsapp' ? 'mensagem_recebida' : 'direct_recebido', 'entrada', m.reply_body || 'Respondeu (texto não registrado).', m.reply_at, `ev:${m.id}:in`);
}
function mirrorEvent(db, e) {
  if (!e.contact_id) return;
  const put = (dm, notes, at, ext) => {
    if (db.prepare("SELECT 1 FROM activities WHERE source = 'engenharia' AND external_id = ?").get(ext)) return;
    insertActivity(db, { contact_id: e.contact_id, type: dm ? 'direct_recebido' : 'observacao', channel: dm ? 'direct' : null, direction: dm ? 'entrada' : null, notes, occurred_at: at, source: 'engenharia', external_id: ext, ref_type: 'ev_event', ref_id: e.id });
  };
  put(e.kind === 'dm', e.kind === 'dm' ? e.body : `Comentou no nosso Instagram: ${e.body || ''}`, e.occurred_at, `ev-evento:${e.id}`);
  for (const d of db.prepare('SELECT * FROM ev_dms WHERE event_id = ? ORDER BY occurred_at, id').all(e.id)) put(true, d.body, d.occurred_at, `ev-dm:${d.id}`);
}
/** A pessoa virou (ou já era) cadastro: tudo o que ela trocou conosco vai para o histórico dele. */
function mirrorProfile(db, user, profileId, contactId) {
  db.prepare('UPDATE ev_messages SET contact_id = ? WHERE profile_id = ?').run(contactId, profileId);
  db.prepare('UPDATE ev_events SET contact_id = ? WHERE profile_id = ?').run(contactId, profileId);
  for (const e of db.prepare("SELECT * FROM ev_events WHERE profile_id = ? AND stage <> 'ignorado' ORDER BY occurred_at, id").all(profileId)) mirrorEvent(db, e);
  for (const m of db.prepare('SELECT * FROM ev_messages WHERE profile_id = ? ORDER BY sent_at, id').all(profileId)) mirror(db, user, m);
}

/** Cria o lead no CRM (ou liga ao que já existe com o mesmo telefone ou e-mail) levando a origem e as conversas. */
function createLead(db, user, profileId) {
  guard(user);
  return tx(db, () => {
    const p = load(db, 'ev_profiles', profileId, 'Perfil');
    if (p.contact_id) return { contact_id: p.contact_id, existente: true };
    if (p.opted_out_at) throw badRequest('Esta pessoa pediu para sair.');
    const inbound = p.source === 'interacao';
    const contacts = require('./contacts');
    const match = crmMatches(db, p);
    if (match.length > 1) throw conflict('O telefone e o e-mail são de cadastros diferentes do CRM. Confira os dados antes de criar o lead.', { duplicates: match });
    const from = originOf(db, p.id);
    const origin = inbound ? 'instagram' : 'prospeccao_propria';
    const details = { origin, campaign_name: inbound ? 'Interação do Perfil' : 'Garimpo Social', platform: 'instagram', utm_content: from?.hashtags?.[0], other_params: { usuario: p.username, post: from?.post || null, hashtags: from?.hashtags || [], comentario: from?.texto || null }, source_ref: `ev_profile:${p.id}` };
    let id = match[0]?.id;
    if (id) contacts.insertOrigin(db, user, id, details);
    else {
      const notes = [`Instagram: @${p.username}`, from ? `Comentou em post de @${from.dono || 'outro perfil'}: "${from.texto}"` : null, p.bio ? `Bio: ${p.bio}` : null, p.notes].filter(Boolean).join('\n');
      id = contacts.createContact(db, user, {
        kind: 'PF', name: p.name || `@${p.username}`, whatsapp: p.phone || undefined, email: p.email || undefined, city: p.city || undefined, origin, campaign: details.campaign_name, initial_notes: notes,
        credit_category: { imovel: 'imovel', auto: 'veiculo' }[p.front], origin_details: details,
      }, { skipDuplicateCheck: true, source: 'engenharia', sourceLabel: details.campaign_name, sourceRef: details.source_ref }).id;
    }
    setRow(db, 'ev_profiles', p.id, { status: 'no_crm', contact_id: id });
    db.prepare("UPDATE ev_events SET stage = 'no_crm', waiting_since = NULL, closed_at = ?, updated_at = ? WHERE profile_id = ? AND stage NOT IN ('ignorado', 'sem_interesse')").run(nowIso(), nowIso(), p.id);
    mirrorProfile(db, user, p.id, id);
    log(db, user, { profile: p.id }, 'no_crm', match.length ? 'Ligado ao cadastro que já existia' : 'Lead criado no CRM');
    audit(db, user, 'contact', id, 'engenharia_lead', { origem: details.campaign_name, usuario: p.username }, id);
    return { contact_id: id, existente: !!match.length };
  });
}

/** Pediu para sair: para tudo, em todas as filas, e registra a oposição no cadastro. */
function optOut(db, user, { profile = null, contactId = null }) {
  const now = nowIso();
  const contact = contactId || profile?.contact_id;
  if (profile) {
    setRow(db, 'ev_profiles', profile.id, { status: profile.contact_id ? 'no_crm' : 'descartado', discard_reason: 'pediu_para_sair', opted_out_at: now });
    cancelPending(db, 'profile_id = ?', [profile.id], 'Pediu para sair');
    db.prepare("UPDATE ev_events SET stage = 'sem_interesse', waiting_since = NULL, closed_at = ?, updated_at = ? WHERE profile_id = ? AND stage NOT IN ('ignorado', 'no_crm')").run(now, now, profile.id);
    log(db, user, { profile: profile.id }, 'pediu_para_sair');
  }
  if (contact) {
    cancelPending(db, 'contact_id = ?', [contact], 'Pediu para sair');
    require('./contacts').recordConsent(db, user, contact, { channel: 'todos', status: 'oposicao', source: 'Engenharia de Vendas (resposta à abordagem)' });
  }
}

const SENT_AS = { direct: 'DM', whatsapp: 'WhatsApp', comentario: 'Resposta pública' };
/** A mensagem saiu: pelo botão Enviar, marcada à mão ou reconhecida na busca do Instagram (sem usuário). */
function markSent(db, user, m, { at = nowIso(), ext = null, via = null } = {}) {
  setRow(db, 'ev_messages', m.id, { status: 'enviada', sent_by: user?.id ?? null, sent_at: at, external_id: ext ? extId(ext) : m.external_id, sending_at: null, send_error: null });
  if (m.flow === 'outbound' && m.profile_id) db.prepare("UPDATE ev_profiles SET status = 'abordado', updated_at = ? WHERE id = ?").run(nowIso(), m.profile_id);
  if (m.event_id) answered(db, m.event_id, m.channel);
  log(db, user, { profile: m.profile_id, event: m.event_id }, 'mensagem_enviada', [SENT_AS[m.channel], via].filter(Boolean).join(', '));
  mirror(db, user, load(db, 'ev_messages', m.id, 'Mensagem'));
}
/** Respondemos: sai de "Chegou" e, se foi DM, a pessoa deixa de estar esperando. */
function answered(db, eventId, channel) {
  db.prepare("UPDATE ev_events SET stage = 'respondido', updated_at = ? WHERE id = ? AND stage = 'novo'").run(nowIso(), eventId);
  if (channel !== 'comentario') db.prepare('UPDATE ev_events SET waiting_since = NULL WHERE id = ?').run(eventId);
}

const OUTCOMES = ['interesse', 'conversa', 'sem_interesse', 'sair'];
/** aprovar, editar, refazer, recusar, enviada, nao_saiu ou resposta. Devolve a mensagem atualizada. */
function messageAction(db, user, id, action, body = {}) {
  guard(user);
  return tx(db, () => {
    const m = load(db, 'ev_messages', id, 'Mensagem');
    const profile = m.profile_id ? db.prepare('SELECT * FROM ev_profiles WHERE id = ?').get(m.profile_id) : null;
    const name = R.firstName(personName(db, m));
    const outboundFlow = m.flow === 'outbound';
    const need = (...st) => {
      if (!st.includes(m.status)) throw conflict('Esta mensagem já mudou de situação. Atualize a tela.');
    };
    const blocked = () => {
      if (optedOut(db, { profile, contactId: m.contact_id })) throw badRequest('Esta pessoa pediu para sair. A mensagem não pode ser usada.');
    };
    // Envio sem confirmação do Instagram: primeiro alguém confere se saiu, para a pessoa não receber duas vezes
    const settled = () => {
      if (m.sending_at) throw conflict('Confira antes no Instagram se esta mensagem saiu.');
    };
    const judgeAgent = (verdict, note) => outboundFlow && review(db, user, 'P4', 'mensagem', m.id, verdict, note);
    const save = (fields) => setRow(db, 'ev_messages', m.id, fields);
    const track = (a, detail) => log(db, user, { profile: m.profile_id, event: m.event_id }, a, detail);
    if (action === 'editar') {
      need('rascunho', 'aprovada');
      settled();
      const t = text(body.body, 1000);
      if (!t) throw badRequest(R.ERRORS.vazia);
      save({ body: t, skeleton: R.skeleton(t, name), status: 'rascunho', approved_by: null, approved_at: null });
      if (m.status === 'aprovada') judgeAgent(null);
    } else if (action === 'refazer') {
      need('rascunho');
      if (!outboundFlow) throw badRequest('Só a mensagem do Caçador pode ser refeita. Edite o texto ou o gatilho.');
      const front = profile?.front || null;
      const t = R.draft({ name: personName(db, m), front, comment: !!profile, seed: m.id + Date.now() % 997, recent: recent(db), avoid: m.body });
      save({ body: t, body_original: t, skeleton: R.skeleton(t, name) });
    } else if (action === 'aprovar') {
      need('rascunho');
      blocked();
      const view = messageView(db, m);
      if (view.erros.length) throw badRequest(view.erros.join(' '));
      save({ status: 'aprovada', approved_by: user.id, approved_at: nowIso() });
      judgeAgent(m.body === m.body_original ? 'certo' : 'ajustado');
      track('mensagem_aprovada');
    } else if (action === 'recusar') {
      need('rascunho', 'aprovada');
      settled();
      if (!REFUSE[body.motivo]) throw badRequest('Escolha o motivo da recusa.');
      save({ status: 'recusada', refuse_reason: body.motivo });
      judgeAgent('errado', REFUSE[body.motivo]);
      track('mensagem_recusada', REFUSE[body.motivo]);
      // Sem mensagem, a pessoa volta para o enriquecimento e pode entrar na fila de novo
      if (outboundFlow && profile?.status === 'na_fila') setRow(db, 'ev_profiles', profile.id, { status: 'separado' });
    } else if (action === 'enviada') {
      need('aprovada');
      if (!m.sending_at) blocked();
      markSent(db, user, m, { at: m.sending_at || nowIso() });
    } else if (action === 'nao_saiu') {
      need('aprovada');
      if (!m.sending_at) throw conflict('Esta mensagem já mudou de situação. Atualize a tela.');
      if (Date.now() - Date.parse(m.sending_at) < MIN) throw conflict('O envio acabou de começar. Espere um minuto e confira de novo.');
      save({ sending_at: null, send_error: null });
      track('envio_liberado', 'Conferido no Instagram: não saiu');
    } else if (action === 'resposta') {
      need('enviada');
      if (!OUTCOMES.includes(body.desfecho)) throw badRequest('Diga como a pessoa respondeu.');
      save({ status: 'respondida', reply_body: text(body.texto, 1000) || m.reply_body, reply_at: m.reply_at || nowIso(), outcome: body.desfecho });
      track('respondeu', { interesse: 'Tem interesse', conversa: 'Respondeu, ainda em conversa', sem_interesse: 'Sem interesse', sair: 'Pediu para sair' }[body.desfecho]);
      if (m.event_id && body.desfecho !== 'sair') db.prepare("UPDATE ev_events SET stage = ?, updated_at = ? WHERE id = ? AND stage IN ('novo', 'respondido', 'em_triagem')").run({ interesse: 'qualificado', conversa: 'em_triagem', sem_interesse: 'sem_interesse' }[body.desfecho], nowIso(), m.event_id);
      if (profile && !profile.contact_id && body.desfecho !== 'sair') setRow(db, 'ev_profiles', profile.id, body.desfecho === 'sem_interesse' ? { status: 'descartado', discard_reason: 'sem_interesse' } : { status: 'respondeu' });
    } else throw badRequest('Ação inválida.');
    const after = load(db, 'ev_messages', m.id, 'Mensagem');
    mirror(db, user, after);
    let lead = null;
    if (action === 'resposta') {
      if (body.desfecho === 'sair') optOut(db, user, { profile, contactId: m.contact_id });
      // Contato frio que respondeu com interesse vira lead na hora; na Interação, só com a etapa de encaminhamento ligada
      else if (body.desfecho === 'interesse' && profile && !profile.contact_id && (outboundFlow || settings(db).etapas.encaminhamento)) lead = createLead(db, user, profile.id);
    }
    return { ...messageView(db, load(db, 'ev_messages', m.id, 'Mensagem')), lead };
  });
}

/* ------------------------- Interação do Perfil ------------------------- */

const EVENT_STAGES = { novo: 'Chegou', respondido: 'Respondido', em_triagem: 'Em triagem', qualificado: 'Qualificado', no_crm: 'No CRM', sem_interesse: 'Sem interesse', ignorado: 'Ignorado' };
const triggerFor = (list, kind, code, body) => {
  const s = R.flat(body);
  // O gatilho de um post específico vale mais que o geral; sem palavra-chave, qualquer texto serve
  return list.filter((t) => t.kind === kind && (!t.post_code || t.post_code === code) && (!R.terms(t.keywords).length || R.terms(t.keywords).some((k) => R.hasTerm(s, k)))).sort((a, b) => (b.post_code ? 1 : 0) - (a.post_code ? 1 : 0) || (b.keywords ? 1 : 0) - (a.keywords ? 1 : 0) || a.id - b.id)[0] || null;
};
/** Prepara a resposta pública e a DM do gatilho. As respostas públicas têm variações (uma por linha) para não repetir a mesma frase. */
function draftReplies(db, user, event, trigger, profile) {
  const ctx = { name: profile?.name, topic: R.TOPIC[event.front] };
  const base = { flow: 'interacao', agent: 'P3', profile_id: profile?.id, contact_id: profile?.contact_id, event_id: event.id };
  const lines = String(trigger.public_reply || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const turn = n(db.prepare('SELECT COUNT(*) AS n FROM ev_events WHERE trigger_id = ? AND id < ?').get(trigger.id, event.id).n);
  let made = 0;
  if (event.kind === 'comentario' && lines.length) (newMessage(db, user, { ...base, channel: 'comentario', body: R.fill(lines[turn % lines.length], ctx) }), made++);
  if (clean(trigger.dm_body)) (newMessage(db, user, { ...base, channel: 'direct', body: R.fill(trigger.dm_body, ctx) }), made++);
  return made;
}

/** Entrada única dos eventos: integração (automática), planilha ou registro à mão. */
function ingest(db, user, data = {}, { auto = false } = {}) {
  const cfg = settings(db).etapas;
  if (auto && !cfg.captura) return { registrado: false, motivo: 'captura_desligada' };
  const u = R.username(data.usuario);
  const kind = data.tipo === 'dm' ? 'dm' : 'comentario';
  const body = text(data.texto, 1000);
  if (!u) throw badRequest('Informe o usuário do Instagram.');
  if (!body) throw badRequest('Informe o que a pessoa escreveu.');
  const code = R.postCode(data.post);
  const at = R.isoOf(data.em) || nowIso();
  if (Date.parse(at) > Date.now() + 5 * MIN) throw badRequest('A data da interação está no futuro.');
  const ig = metaId(data.ig_id);
  const ext = `${kind}:${extId(data.id) || sha256(`${u}|${code || ''}|${R.flat(body)}|${at.slice(0, 10)}`).slice(0, 32)}`;
  const again = db.prepare('SELECT id FROM ev_events WHERE external_id = ?').get(ext);
  if (again) return { registrado: false, motivo: 'repetido', id: again.id };
  // O que já tinha sido registrado à mão ou por planilha recebe o código do Instagram, em vez de entrar duas vezes
  const known = auto && data.id && db.prepare("SELECT id, body, profile_id FROM ev_events WHERE kind = ? AND username = ? AND source <> 'integracao' AND occurred_at >= ? AND occurred_at <= ?")
    .all(kind, u, new Date(Date.parse(at) - DAY).toISOString(), new Date(Date.parse(at) + 7 * DAY).toISOString()).find((e) => sameText(e.body, body));
  if (known) {
    return tx(db, () => {
      setRow(db, 'ev_events', known.id, { external_id: ext, ig_id: kind === 'comentario' ? metaId(data.comentario_id) : null, source: 'integracao', occurred_at: at });
      const p = known.profile_id && load(db, 'ev_profiles', known.profile_id, 'Perfil');
      if (p && !isBlocked(p)) renamed(db, p, u, ig, data.nome);
      return { registrado: false, motivo: 'repetido', id: known.id };
    });
  }
  return tx(db, () => {
    const now = nowIso();
    let p = findProfile(db, u, ig);
    if (isBlocked(p)) return { registrado: false, motivo: 'pediu_para_sair' };
    // Quem está respondendo a uma mensagem nossa não recebe a apresentação do gatilho
    const trigger = data.resposta ? null : triggerFor(db.prepare('SELECT * FROM ev_triggers WHERE active = 1').all(), kind, code, body);
    const sig = cfg.triagem ? R.signalOf(body) : { signal: null, reason: null };
    const noise = cfg.triagem && sig.signal === 'ruido' && (!trigger || R.HARD_NOISE.has(sig.reason)) && kind === 'comentario';
    const signal = trigger && ['ruido', 'revisar'].includes(sig.signal) && !noise ? 'morno' : sig.signal;
    const front = trigger?.front || R.detectFront(body) || p?.front || null;
    if (!noise) {
      if (!p) {
        p = { id: insert(db, 'ev_profiles', { username: u, ig_id: ig, source: 'interacao', name: text(data.nome, 120), front, temperature: ['quente', 'morno'].includes(signal) ? signal : null, created_at: now, updated_at: now }) };
        log(db, user, { profile: p.id }, 'chegou', kind === 'dm' ? 'Mandou DM' : 'Comentou em post próprio');
      } else if (p.source === 'garimpo' && !p.contact_id && db.prepare("SELECT 1 FROM ev_messages WHERE profile_id = ? AND flow = 'outbound' AND sent_at IS NOT NULL").get(p.id)) {
        // Resposta ao contato frio: continua sendo resultado do Caçador
        setRow(db, 'ev_profiles', p.id, { status: 'respondeu', discard_reason: null, front });
      } else if (p.source === 'garimpo' && !p.contact_id) {
        // Quem nos procurou deixa de ser contato frio: a fila do Caçador para e a Interação assume
        cancelPending(db, "flow = 'outbound' AND profile_id = ?", [p.id], 'A pessoa nos procurou');
        setRow(db, 'ev_profiles', p.id, { source: 'interacao', status: 'novo', discard_reason: null, front });
        log(db, user, { profile: p.id }, 'passou_para_interacao', 'Nos procurou no perfil');
      } else if (p.status === 'descartado') setRow(db, 'ev_profiles', p.id, { status: 'novo', discard_reason: null });
      p = findProfile(db, u, ig);
      renamed(db, p, u, ig, data.nome);
    }
    const id = insert(db, 'ev_events', {
      external_id: ext, ig_id: kind === 'comentario' ? metaId(data.comentario_id) : null, kind, username: u, profile_id: noise ? null : p.id, contact_id: noise ? null : p.contact_id, trigger_id: trigger?.id, post_code: code, body, signal: noise ? 'ruido' : signal, reason: trigger && !noise && sig.reason && !['intencao_direta', 'duvida_ou_comparacao'].includes(sig.reason) ? 'gatilho' : sig.reason,
      front, stage: noise ? 'ignorado' : 'novo', source: auto ? 'integracao' : data.origem === 'planilha' ? 'planilha' : 'manual', occurred_at: at, closed_at: noise ? now : null, created_at: now, updated_at: now,
    });
    log(db, user, { event: id }, 'registrado', { integracao: 'Pela integração', planilha: 'Pela planilha', manual: 'À mão' }[auto ? 'integracao' : data.origem === 'planilha' ? 'planilha' : 'manual']);
    const ev = load(db, 'ev_events', id, 'Interação');
    const drafts = !noise && trigger && cfg.resposta && !optedOut(db, { profile: p }) ? draftReplies(db, user, ev, trigger, p) : 0;
    if (drafts) log(db, user, { event: id }, 'resposta_preparada', `Gatilho: ${trigger.name}`);
    if (ev.contact_id) mirrorEvent(db, ev);
    return { registrado: true, id, etapa: ev.stage, gatilho: trigger?.name || null, rascunhos: drafts };
  });
}
const addEvent = (db, user, body) => (guard(user), ingest(db, user, { ...body, ig_id: null, comentario_id: null, resposta: false }));

/* ------------------------- Conversas vindas do Instagram conectado ------------------------- */

/** Guarda o código da pessoa e acompanha a troca de @ (se o @ novo já não for de outra). */
function renamed(db, p, u, ig, name) {
  const f = {};
  if (ig && !p.ig_id) f.ig_id = ig;
  if (p.username !== u && !db.prepare('SELECT 1 FROM ev_profiles WHERE username = ?').get(u)) f.username = u;
  if (!p.name && clean(name)) f.name = text(name, 120);
  if (Object.keys(f).length) setRow(db, 'ev_profiles', p.id, f);
}
const OPEN = "('novo', 'respondido', 'em_triagem', 'qualificado')";
/** Conversa em andamento com a pessoa: a DM aberta ou o comentário que já respondemos por DM. */
const openThread = (db, profileId) => db.prepare(`SELECT * FROM ev_events e WHERE e.profile_id = ? AND e.stage IN ${OPEN} AND (e.kind = 'dm' OR EXISTS (SELECT 1 FROM ev_messages m WHERE m.event_id = e.id AND m.channel = 'direct' AND m.sent_at IS NOT NULL))
  ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1`).get(profileId);

/** DM que chegou. Continua a conversa aberta ou abre uma interação nova. */
function receiveDm(db, d) {
  const ext = `dm:${extId(d.id)}`;
  if (db.prepare('SELECT 1 FROM ev_events WHERE external_id = ? UNION ALL SELECT 1 FROM ev_dms WHERE external_id = ?').get(ext, ext)) return { registrado: false, motivo: 'repetido' };
  const u = R.username(d.usuario);
  if (!u) return { registrado: false, motivo: 'sem_usuario' };
  return tx(db, () => {
    let p = findProfile(db, u, d.ig_id);
    if (isBlocked(p)) return { registrado: false, motivo: 'pediu_para_sair' };
    const body = text(d.texto, 1000);
    // A última mensagem nossa que esperava resposta: a resposta fica anotada nela, e uma pessoa diz se há interesse (a hora da Meta não tem milésimos)
    const sent = p && db.prepare("SELECT * FROM ev_messages WHERE profile_id = ? AND channel = 'direct' AND status = 'enviada' AND reply_at IS NULL AND sent_at <= ? ORDER BY sent_at DESC, id DESC LIMIT 1").get(p.id, new Date(Date.parse(d.em) + 2000).toISOString());
    const e = p && openThread(db, p.id);
    let out;
    if (e) {
      insert(db, 'ev_dms', { external_id: ext, event_id: e.id, body, occurred_at: d.em, created_at: nowIso() });
      renamed(db, p, u, d.ig_id, d.nome);
      const cfg = settings(db).etapas;
      const sig = cfg.triagem ? R.signalOf(body) : {};
      const better = n(HEAT[sig.signal]) > n(HEAT[e.signal]);
      // A primeira DM costuma ser só um "oi": o gatilho e o interesse valem também para o que vem logo depois
      const trigger = e.stage === 'novo' && !e.trigger_id && !sent ? triggerFor(db.prepare('SELECT * FROM ev_triggers WHERE active = 1').all(), 'dm', null, body) : null;
      const front = e.front || trigger?.front || R.detectFront(body) || null;
      setRow(db, 'ev_events', e.id, { stage: e.stage === 'respondido' ? 'em_triagem' : e.stage, waiting_since: e.stage === 'novo' ? null : e.waiting_since || d.em, front, trigger_id: e.trigger_id || trigger?.id, signal: better ? sig.signal : e.signal, reason: better ? sig.reason : e.reason });
      setRow(db, 'ev_profiles', p.id, { front: p.front || front, temperature: better && sig.signal !== 'revisar' ? sig.signal : p.temperature });
      log(db, null, { event: e.id }, 'registrado', 'Nova DM na conversa');
      const now = load(db, 'ev_events', e.id, 'Interação');
      p = load(db, 'ev_profiles', p.id, 'Perfil');
      if (trigger && cfg.resposta && !optedOut(db, { profile: p }) && draftReplies(db, null, now, trigger, p)) log(db, null, { event: e.id }, 'resposta_preparada', `Gatilho: ${trigger.name}`);
      mirrorEvent(db, now);
      out = { registrado: true, id: e.id, continua: true };
    } else out = ingest(db, null, { id: d.id, tipo: 'dm', usuario: u, ig_id: d.ig_id, nome: d.nome, texto: body, em: d.em, resposta: !!sent }, { auto: true });
    if (sent && out.registrado) {
      setRow(db, 'ev_messages', sent.id, { reply_body: body, reply_at: d.em, reply_ref: ext });
      if (p.status === 'abordado') setRow(db, 'ev_profiles', p.id, { status: 'respondeu' });
      log(db, null, { profile: p.id, event: sent.event_id }, 'respondeu', 'Pelo Instagram, falta classificar');
    }
    return out;
  });
}

/**
 * Mensagem ou resposta pública nossa vista no Instagram. Se é um texto aprovado aqui, ele vira "enviado"; se foi escrita direto no
 * aplicativo, entra na conversa como da equipe. Nos dois casos ninguém precisa marcar nada, e o rascunho que sobrou sai da fila.
 */
function sawOurs(db, { canal, id, texto, em, profileId = null, eventId = null }) {
  const ext = extId(id);
  if (db.prepare('SELECT 1 FROM ev_messages WHERE external_id = ?').get(ext)) return false;
  return tx(db, () => {
    const list = db.prepare(`SELECT * FROM ev_messages WHERE channel = ? AND ${eventId ? 'event_id' : 'profile_id'} = ? AND status IN ('aprovada', 'enviada', 'respondida') ORDER BY id DESC LIMIT 40`).all(canal, eventId || profileId).filter((m) => sameText(m.body, texto));
    const done = list.find((m) => m.status !== 'aprovada' && Math.abs(Date.parse(m.sent_at) - Date.parse(em)) < DAY);
    if (done) {
      if (!done.external_id) db.prepare('UPDATE ev_messages SET external_id = ? WHERE id = ?').run(ext, done.id);
      return false;
    }
    const ready = list.find((m) => m.status === 'aprovada' && Date.parse(m.created_at) <= Date.parse(em) + MIN);
    if (ready) {
      markSent(db, null, ready, { at: em, ext: id, via: 'vista no Instagram' });
      return true;
    }
    const e = eventId ? load(db, 'ev_events', eventId, 'Interação') : openThread(db, profileId) || db.prepare(`SELECT * FROM ev_events WHERE profile_id = ? AND stage IN ${OPEN} ORDER BY occurred_at DESC, id DESC LIMIT 1`).get(profileId);
    const p = db.prepare('SELECT * FROM ev_profiles WHERE id = ?').get(profileId || e?.profile_id || 0);
    if (!p || isBlocked(p)) return false;
    const msg = newMessage(db, null, { flow: 'interacao', channel: canal, agent: 'equipe', persona: 'pessoa', profile_id: p.id, contact_id: p.contact_id, event_id: e?.id, body: text(texto, 1000), status: 'aprovada' });
    if (e) cancelPending(db, 'event_id = ? AND channel = ? AND id <> ? AND sending_at IS NULL AND (created_by IS NULL OR created_at <= ?)', [e.id, canal, msg, em], 'Respondida pelo aplicativo do Instagram');
    markSent(db, null, load(db, 'ev_messages', msg, 'Mensagem'), { at: em, ext: id, via: 'escrita no aplicativo' });
    return true;
  });
}
/** Confirmação do botão Enviar: guarda o código da mensagem e o da pessoa (vem na resposta privada a um comentário). */
function confirmSent(db, user, id, { ext, igId }) {
  return tx(db, () => {
    const m = load(db, 'ev_messages', id, 'Mensagem');
    // A busca pode ter visto a mensagem antes desta confirmação
    if (m.status === 'aprovada') markSent(db, user, m, { ext, via: 'pelo CRM' });
    else if (!m.sent_by) db.prepare('UPDATE ev_messages SET sent_by = ? WHERE id = ?').run(user.id, m.id);
    if (metaId(igId) && m.profile_id) db.prepare('UPDATE ev_profiles SET ig_id = ? WHERE id = ? AND ig_id IS NULL').run(metaId(igId), m.profile_id);
    return messageView(db, load(db, 'ev_messages', id, 'Mensagem'));
  });
}
function importEvents(db, user, body = {}) {
  guard(user);
  const rows = Array.isArray(body.linhas) ? body.linhas.slice(0, LIMIT_ROWS + 1) : [];
  if (!rows.length) throw badRequest('A planilha está vazia.');
  if (rows.length > LIMIT_ROWS) throw badRequest(`Envie até ${LIMIT_ROWS} linhas por vez.`);
  const mapped = rows.map((r) => R.mapRow('comentarios', r));
  if (!mapped.some((r) => r.username && r.text)) throw badRequest('Não achei as colunas com o usuário e o texto do comentário.');
  const out = { lidos: rows.length, registrados: 0, ignorados: 0, repetidos: 0, bloqueados: 0, invalidos: 0 };
  tx(db, () => {
    for (const r of mapped) {
      if (!R.username(r.username) || !clean(r.text)) {
        out.invalidos++;
        continue;
      }
      const x = ingest(db, user, { id: r.id, tipo: 'comentario', usuario: r.username, nome: r.name, texto: r.text, post: r.url || r.code, em: R.isoOf(r.at), origem: 'planilha' });
      out[x.registrado ? (x.etapa === 'ignorado' ? 'ignorados' : 'registrados') : x.motivo === 'repetido' ? 'repetidos' : 'bloqueados']++;
    }
  });
  audit(db, user, 'ev_import', null, 'interacao_importada', out);
  return out;
}
/** Aviso do n8n (mesmo token do agente do WhatsApp). Só registra e prepara rascunho: não envia nada. */
function receive(db, req, body = {}) {
  require('./n8n').authenticate(db, req);
  const list = Array.isArray(body.eventos) ? body.eventos.slice(0, 200) : [body];
  return { resultados: list.map((e) => {
    try {
      return ingest(db, null, { ...e, resposta: false }, { auto: true });
    } catch (err) {
      if (!err.status || err.status >= 500) throw err;
      return { registrado: false, motivo: err.message };
    }
  }) };
}

const eventView = (db, e, triggers) => ({
  id: e.id, kind: e.kind, username: e.username, profile_id: e.profile_id, contact_id: e.contact_id, nome: e.profile_id ? db.prepare('SELECT name FROM ev_profiles WHERE id = ?').get(e.profile_id)?.name || null : null, post: e.post_code ? `https://www.instagram.com/p/${e.post_code}/` : null,
  texto: e.body, sinal: e.signal, motivo: R.REASONS[e.reason] || null, frente: R.FRONTS[e.front] || null, front: e.front, etapa: e.stage, etapa_nome: EVENT_STAGES[e.stage], gatilho: triggers.get(e.trigger_id) || null, origem: e.source, em: e.occurred_at,
  atrasado: Date.now() - Date.parse((e.stage === 'novo' ? e.occurred_at : ['respondido', 'em_triagem', 'qualificado'].includes(e.stage) && e.waiting_since) || nowIso()) > 15 * MIN,
  chegaram: db.prepare('SELECT id, body AS texto, occurred_at AS em FROM ev_dms WHERE event_id = ? ORDER BY occurred_at, id').all(e.id),
  mensagens: db.prepare('SELECT * FROM ev_messages WHERE event_id = ? ORDER BY id').all(e.id).map((m) => messageView(db, m)),
});
function interaction(db, user, q = {}) {
  guard(user);
  const triggers = db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM ev_events e WHERE e.trigger_id = t.id) AS usos, (SELECT COUNT(*) FROM ev_events e WHERE e.trigger_id = t.id AND e.stage IN ('qualificado', 'no_crm')) AS qualificados FROM ev_triggers t ORDER BY t.active DESC, t.id`).all().map((t) => ({ ...t, active: !!t.active, usos: n(t.usos), qualificados: n(t.qualificados) }));
  const names = new Map(triggers.map((t) => [t.id, t.name]));
  const counts = Object.fromEntries(db.prepare('SELECT stage, COUNT(*) AS n FROM ev_events GROUP BY stage').all().map((r) => [r.stage, n(r.n)]));
  const where = [];
  const params = [];
  if (EVENT_STAGES[q.etapa]) (where.push('stage = ?'), params.push(q.etapa));
  else where.push("stage <> 'ignorado'");
  if (['comentario', 'dm'].includes(q.tipo)) (where.push('kind = ?'), params.push(q.tipo));
  if (q.busca) (where.push('(username LIKE ? OR body LIKE ?)'), params.push(`%${String(q.busca).replace(/^@/, '')}%`, `%${q.busca}%`));
  const total = n(db.prepare(`SELECT COUNT(*) AS n FROM ev_events WHERE ${where.join(' AND ')}`).get(...params).n);
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const rows = db.prepare(`SELECT * FROM ev_events WHERE ${where.join(' AND ')} ORDER BY CASE WHEN stage = 'novo' OR waiting_since IS NOT NULL THEN 0 WHEN stage = 'qualificado' THEN 1 WHEN stage = 'em_triagem' THEN 2 ELSE 3 END, COALESCE(waiting_since, occurred_at) DESC, id DESC LIMIT ? OFFSET ?`).all(...params, PAGE, (page - 1) * PAGE);
  const cfg = settings(db).etapas;
  const drafts = n(db.prepare("SELECT COUNT(*) AS n FROM ev_messages WHERE flow = 'interacao' AND status IN ('rascunho', 'aprovada')").get().n);
  const done = (...s) => s.reduce((a, k) => a + n(counts[k]), 0);
  const numbers = { captura: [done(...Object.keys(EVENT_STAGES)), 'interações registradas'], resposta: [drafts, 'respostas para aprovar ou enviar'], triagem: [done('em_triagem', 'qualificado'), 'em triagem ou qualificadas'], encaminhamento: [done('no_crm'), 'levadas ao CRM'] };
  return {
    etapas: Object.entries(STAGES).map(([k, [nome, faz]]) => ({ chave: k, nome, faz, ligada: cfg[k], numero: numbers[k][0], rotulo: numbers[k][1] })), contagem: counts, nomes: EVENT_STAGES,
    total, page, limit: PAGE, rows: rows.map((e) => eventView(db, e, names)), gatilhos: triggers, frentes: R.FRONTS, motivos_recusa: REFUSE, instagram: require('./instagram').status(db),
  };
}
function eventAction(db, user, id, action, body = {}) {
  guard(user);
  return tx(db, () => {
    const e = load(db, 'ev_events', id, 'Interação');
    let p = e.profile_id ? load(db, 'ev_profiles', e.profile_id, 'Perfil') : null;
    const stage = (s, closed = false) => setRow(db, 'ev_events', e.id, { stage: s, waiting_since: null, closed_at: closed ? nowIso() : null });
    const track = (a, d) => log(db, user, { event: e.id, profile: p?.id }, a, d);
    if (e.stage === 'no_crm') throw conflict('Esta interação já está no CRM.');
    if (action === 'responder') {
      if (!p) throw badRequest('Reabra a interação antes de responder.');
      if (optedOut(db, { profile: p })) throw badRequest('Esta pessoa pediu para sair.');
      const t = text(body.texto, 1000);
      if (!t) throw badRequest(R.ERRORS.vazia);
      newMessage(db, user, { flow: 'interacao', channel: body.canal === 'comentario' && e.kind === 'comentario' ? 'comentario' : 'direct', agent: 'P3', persona: body.persona === 'pessoa' ? 'pessoa' : 'ana', profile_id: p.id, contact_id: p.contact_id, event_id: e.id, body: t });
      track('resposta_preparada', 'Escrita à mão');
    } else if (action === 'qualificar') {
      if (!p) throw badRequest('Reabra a interação antes de qualificar.');
      if (body.front && !R.FRONTS[body.front]) throw badRequest('Frente inválida.');
      setRow(db, 'ev_events', e.id, { stage: 'qualificado', front: body.front || e.front });
      setRow(db, 'ev_profiles', p.id, { front: body.front || p.front, status: p.contact_id ? 'no_crm' : 'respondeu' });
      if (e.signal) review(db, user, 'P3', 'evento', e.id, ['quente', 'morno'].includes(e.signal) ? 'certo' : 'errado');
      track('qualificado', R.FRONTS[body.front || e.front] || null);
      if (settings(db).etapas.encaminhamento) createLead(db, user, p.id);
    } else if (action === 'crm') {
      if (!p) throw badRequest('Reabra a interação antes de levar ao CRM.');
      const lead = createLead(db, user, p.id);
      stage('no_crm', true);
      return { ...eventOf(db, e.id), lead };
    } else if (['ignorar', 'sem_interesse'].includes(action)) {
      stage(action === 'ignorar' ? 'ignorado' : 'sem_interesse', true);
      cancelPending(db, 'event_id = ?', [e.id], action === 'ignorar' ? 'Interação ignorada' : 'Sem interesse');
      if (e.signal && action === 'ignorar') review(db, user, 'P3', 'evento', e.id, e.signal === 'ruido' ? 'certo' : 'errado');
      // Sem outra interação aberta, a pessoa sai do Radar
      if (p && !p.contact_id && !db.prepare("SELECT 1 FROM ev_events WHERE profile_id = ? AND id <> ? AND stage NOT IN ('ignorado', 'sem_interesse')").get(p.id, e.id)) setRow(db, 'ev_profiles', p.id, { status: 'descartado', discard_reason: action === 'ignorar' ? 'ignorado' : 'sem_interesse' });
      track(action === 'ignorar' ? 'ignorado' : 'sem_interesse');
    } else if (action === 'reabrir') {
      if (!['ignorado', 'sem_interesse'].includes(e.stage)) throw conflict('Esta interação já está aberta.');
      const now = nowIso();
      p = p || findProfile(db, e.username);
      if (p?.opted_out_at) throw badRequest('Esta pessoa pediu para sair.');
      if (!p) p = { id: insert(db, 'ev_profiles', { username: e.username, source: 'interacao', front: e.front, created_at: now, updated_at: now }) };
      else if (p.status === 'descartado') setRow(db, 'ev_profiles', p.id, { status: 'novo', discard_reason: null });
      setRow(db, 'ev_events', e.id, { stage: 'novo', closed_at: null, profile_id: p.id });
      // O agente separou como ruído e não era: conta como erro dele
      if (e.stage === 'ignorado' && e.signal === 'ruido') review(db, user, 'P3', 'evento', e.id, 'errado', 'Não era ruído');
      track('reaberto');
    } else if (action === 'sair') {
      if (!p) throw badRequest('Esta interação não tem pessoa ligada.');
      optOut(db, user, { profile: p });
      stage('sem_interesse', true);
    } else throw badRequest('Ação inválida.');
    return eventOf(db, e.id);
  });
}
const eventOf = (db, id) => {
  const e = load(db, 'ev_events', id, 'Interação');
  const t = e.trigger_id ? db.prepare('SELECT id, name FROM ev_triggers WHERE id = ?').get(e.trigger_id) : null;
  return { ...eventView(db, e, new Map(t ? [[t.id, t.name]] : [])), trilha: trail(db, { event: e.id }) };
};
/** Com a interação aberta para responder, diz também se cada canal pode sair daqui agora (nulo: Instagram não conectado). */
function event(db, user, id) {
  guard(user);
  const e = eventOf(db, id);
  const can = (channel) => require('./instagram').sendInfo(db, { flow: 'interacao', channel, event_id: e.id, profile_id: e.profile_id });
  return { ...e, envio: { direct: can('direct'), comentario: e.kind === 'comentario' ? can('comentario') : null } };
}
/**
 * "Enviar agora": quem escreve e assina também aprova, no mesmo clique. Passa pelas mesmas travas; se algo impede o envio, nada fica guardado.
 * A mensagem da Ana não entra por aqui: ela sempre espera aprovação.
 */
function readyReply(db, user, id, body = {}) {
  guard(user);
  if (body.persona === 'ana') throw badRequest('A resposta da Ana passa pela aprovação. Guarde para aprovar.');
  return tx(db, () => {
    const e = eventAction(db, user, id, 'responder', { ...body, persona: 'pessoa' });
    const m = db.prepare('SELECT * FROM ev_messages WHERE event_id = ? ORDER BY id DESC LIMIT 1').get(e.id);
    // Clique repetido ou resposta perdida no caminho: a pessoa não recebe o mesmo texto duas vezes
    if (db.prepare("SELECT 1 FROM ev_messages WHERE event_id = ? AND channel = ? AND id <> ? AND body = ? AND persona = 'pessoa' AND status IN ('aprovada', 'enviada') AND created_at >= ?").get(e.id, m.channel, m.id, m.body, new Date(Date.now() - 5 * MIN).toISOString())) throw conflict('Você acabou de escrever esta mesma resposta. Feche e confira no cartão se ela saiu.');
    const v = messageAction(db, user, m.id, 'aprovar');
    if (!v.envio?.pode) throw badRequest(v.envio?.motivo || 'Esta mensagem sai pelo aplicativo do Instagram.');
    return m.id;
  });
}
/** A pessoa da equipe respondeu: o rascunho que o agente tinha deixado no mesmo canal sai da fila. */
function dropDrafts(db, messageId) {
  const m = load(db, 'ev_messages', messageId, 'Mensagem');
  cancelPending(db, 'event_id = ? AND channel = ? AND id <> ? AND created_by IS NULL AND sending_at IS NULL', [m.event_id, m.channel, m.id], 'A equipe respondeu com outro texto');
}

function saveTrigger(db, user, id, body = {}) {
  guard(user);
  const cur = id ? load(db, 'ev_triggers', id, 'Gatilho') : { kind: 'comentario', active: 1 };
  const pick = (k, max) => (body[k] === undefined ? cur[k] ?? null : text(body[k], max));
  const row = { name: pick('name', 80), kind: body.kind === undefined ? cur.kind : body.kind === 'dm' ? 'dm' : 'comentario', keywords: pick('keywords', 300), public_reply: pick('public_reply', 1000), dm_body: pick('dm_body', 600), front: body.front === undefined ? cur.front ?? null : body.front || null, active: body.active === undefined ? cur.active : body.active ? 1 : 0, post_code: cur.post_code ?? null };
  if (body.post !== undefined) {
    row.post_code = clean(body.post) ? R.postCode(body.post) : null;
    if (clean(body.post) && !row.post_code) throw badRequest('Link do post inválido. Copie o endereço do post no Instagram.');
  }
  if (!row.name) throw badRequest('Dê um nome ao gatilho.');
  if (row.front && !R.FRONTS[row.front]) throw badRequest('Frente inválida.');
  if (!row.dm_body && !(row.kind === 'comentario' && row.public_reply)) throw badRequest('Escreva a DM ou a resposta pública do gatilho.');
  const bad = (label, t, kind) => {
    const e = R.checkMessage(R.fill(t, { name: 'Marina' }), { name: 'Marina', kind });
    if (e.length) throw badRequest(`${label}: ${e.map((k) => R.ERRORS[k]).join(' ')}`);
  };
  if (row.dm_body) bad('DM', row.dm_body, 'conversa');
  if (row.kind === 'comentario') for (const l of String(row.public_reply || '').split('\n').filter((x) => x.trim())) bad('Resposta pública', l, 'publica');
  const now = nowIso();
  const saved = id ? (setRow(db, 'ev_triggers', cur.id, row), cur.id) : insert(db, 'ev_triggers', { ...row, created_by: user.id, created_at: now, updated_at: now });
  audit(db, user, 'ev_trigger', saved, id ? 'alterado' : 'criado', { nome: row.name, ativo: !!row.active });
  return { id: saved };
}
function removeTrigger(db, user, id) {
  guard(user);
  const t = load(db, 'ev_triggers', id, 'Gatilho');
  tx(db, () => {
    db.prepare('UPDATE ev_events SET trigger_id = NULL WHERE trigger_id = ?').run(t.id);
    db.prepare('DELETE FROM ev_triggers WHERE id = ?').run(t.id);
    audit(db, user, 'ev_trigger', t.id, 'excluido', { nome: t.name });
  });
}

/* ------------------------- Privacidade ------------------------- */

/** Apaga os dados da pessoa e guarda só um código do @, para ela não voltar por outra planilha. */
function erase(db, p) {
  const now = nowIso();
  if (!p.username.startsWith('apagado_')) db.prepare('UPDATE ev_profiles SET username = ?, ig_id = ? WHERE id = ?').run(hidden(p.username), p.ig_id ? hidden(p.ig_id) : null, p.id);
  setRow(db, 'ev_profiles', p.id, { status: 'descartado', discard_reason: 'pediu_para_sair', opted_out_at: p.opted_out_at || now, name: null, bio: null, link: null, phone: null, phone_norm: null, email: null, email_norm: null, city: null, notes: null });
  cancelPending(db, 'profile_id = ?', [p.id], 'Dados apagados');
  db.prepare('DELETE FROM ev_comments WHERE profile_id = ?').run(p.id);
  db.prepare('DELETE FROM ev_dms WHERE event_id IN (SELECT id FROM ev_events WHERE profile_id = ?)').run(p.id);
  db.prepare("UPDATE ev_events SET username = 'apagado', body = NULL, updated_at = ? WHERE profile_id = ?").run(now, p.id);
  db.prepare("UPDATE ev_messages SET body = '[conteúdo removido]', body_original = NULL, reply_body = NULL, updated_at = ? WHERE profile_id = ?").run(now, p.id);
  db.prepare('UPDATE ev_log SET detail = NULL WHERE profile_id = ?').run(p.id);
}
function erasePerson(db, user, id) {
  guard(user);
  const p = load(db, 'ev_profiles', id, 'Perfil');
  if (p.contact_id) throw badRequest('Esta pessoa já é cadastro do CRM. Anonimize pela ficha dela: os dados daqui são apagados junto.');
  tx(db, () => {
    erase(db, p);
    audit(db, user, 'ev_profile', p.id, 'dados_apagados');
  });
}
/** Chamada pela anonimização do cadastro (contacts.js), dentro da mesma transação. */
function anonymize(db, contactId) {
  for (const p of db.prepare('SELECT * FROM ev_profiles WHERE contact_id = ?').all(contactId)) erase(db, p);
  cancelPending(db, 'contact_id = ?', [contactId], 'Dados apagados');
  db.prepare("UPDATE ev_messages SET body = '[conteúdo removido]', body_original = NULL, reply_body = NULL WHERE contact_id = ?").run(contactId);
  db.prepare('DELETE FROM ev_dms WHERE event_id IN (SELECT id FROM ev_events WHERE contact_id = ?)').run(contactId);
  db.prepare("UPDATE ev_events SET username = 'apagado', body = NULL WHERE contact_id = ?").run(contactId);
}

module.exports = {
  settings, saveStages, saveOutboundRules, importRows, hashtags, patterns, savePattern, readyPatterns, removePattern, testComment, people, decide, savePerson, person, enqueue, pullLeads, createLead, erasePerson,
  outbound, messageAction, interaction, addEvent, importEvents, receive, event, eventAction, readyReply, dropDrafts, saveTrigger, removeTrigger, anonymize, review, originOf, trail, receiveDm, sawOurs, confirmSent, ingest, optedOut, windowOf, rhythm, STAGES, EVENT_STAGES, DISCARD,
};
