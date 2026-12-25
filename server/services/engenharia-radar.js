'use strict';
/**
 * Engenharia de Vendas › Radar de Leads (só o administrador): uma linha por pessoa, com tudo o que foi feito em cada canal.
 *
 * De onde vem: os cadastros do CRM (ligações, WhatsApp, Direct e e-mail do histórico) e as pessoas da captação social que ainda
 * não viraram cadastro. Depois que viram, a linha delas passa a ser a do cadastro: ninguém aparece duas vezes.
 *
 * Cores de cada canal (os limites são ajustáveis na tela):
 *   verde     a pessoa respondeu ou atendeu
 *   amarelo   houve contato e o prazo de resposta ainda corre
 *   vermelho  passou do prazo sem resposta, a pessoa está esperando a gente há mais de 15 minutos ou pediu para sair
 *   sem cor   nenhum contato no canal
 */
const { tx, getSetting, setSetting } = require('../db');
const { audit } = require('../core');
const { badRequest, notFound, clean } = require('../util');
const { guard, FRONT_OF } = require('./engenharia');

const SLA_MIN = 15;
const PAGE = 50;
const n = (v) => Number(v) || 0;
const COLORS = ['nenhum', 'verde', 'amarelo', 'vermelho'];
const AGENTS = { P1: 'Triagem Inbound', P2: 'Atendimento WhatsApp', P3: 'Radar Social', P4: 'Caçador Outbound', P5: 'Reativação e Indicações', P6: 'Orquestrador Validador' };
const FRONT_LABEL = { inbound: 'Inbound', outbound: 'Outbound', indicacao: 'Indicação', outras: 'Outras' };

function rules(db) {
  return { horas_sem_retorno: 48, tentativas_ligacao: 3, ...(getSetting(db, 'engenharia_radar') || {}) };
}
function saveRules(db, user, body = {}) {
  guard(user);
  const r = rules(db);
  const h = Number(body.horas_sem_retorno ?? r.horas_sem_retorno);
  const t = Number(body.tentativas_ligacao ?? r.tentativas_ligacao);
  if (!Number.isInteger(h) || h < 1 || h > 720) throw badRequest('Prazo de resposta: informe de 1 a 720 horas.');
  if (!Number.isInteger(t) || t < 1 || t > 20) throw badRequest('Tentativas de ligação: informe de 1 a 20.');
  setSetting(db, 'engenharia_radar', { horas_sem_retorno: h, tentativas_ligacao: t });
  audit(db, user, 'settings', null, 'radar_regras', { horas_sem_retorno: h, tentativas_ligacao: t });
  return rules(db);
}

const quote = (list) => list.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(',');
const originsOf = (front) => quote(Object.entries(FRONT_OF).filter(([, f]) => f === front).map(([k]) => k));

/**
 * Consulta única (cadastros + pessoas da captação social), com as cores já calculadas, para filtrar, ordenar e paginar no banco.
 * Parâmetros, nesta ordem: limite sem retorno (×6) e limite do SLA (×2), montados em `params`.
 */
function base(db) {
  const r = rules(db);
  const limit = new Date(Date.now() - r.horas_sem_retorno * 3600000).toISOString();
  const sla = new Date(Date.now() - SLA_MIN * 60000).toISOString();
  const good = db.prepare("SELECT value, flags FROM options WHERE list = 'resultado_ligacao'").all().filter((o) => /"efetivo":\s*true/.test(o.flags || '')).map((o) => o.value);
  const spoke = `(a.type = 'ligacao_recebida' OR (a.type = 'ligacao_realizada' AND (a.result IN (${quote(good.length ? good : ['atendida'])}) OR (a.result IS NULL AND COALESCE(a.duration_seconds, 0) > 0))))`;
  const is = (cond) => `SUM(CASE WHEN ${cond} THEN 1 ELSE 0 END)`;
  const last = (cond) => `MAX(CASE WHEN ${cond} THEN a.occurred_at END)`;
  const wOut = "a.type = 'mensagem_enviada' AND COALESCE(a.channel, 'whatsapp') = 'whatsapp'";
  const wIn = "a.type = 'mensagem_recebida' AND COALESCE(a.channel, 'whatsapp') = 'whatsapp'";
  const dOut = "(a.type = 'direct_enviado' OR (a.type = 'mensagem_enviada' AND a.channel = 'direct'))";
  const dIn = "(a.type = 'direct_recebido' OR (a.type = 'mensagem_recebida' AND a.channel = 'direct'))";
  const calls = "a.type IN ('ligacao_realizada', 'tentativa_sem_atendimento')";
  const met = "a.type IN ('conversa_presencial', 'conversa_video', 'reuniao_realizada')";
  const mOut = (ch) => `m.channel = '${ch}' AND m.sent_at IS NOT NULL`;
  const sql = `WITH act AS (
      SELECT a.contact_id, ${is(calls)} AS lig, ${is(spoke)} AS lig_ok, ${last(calls)} AS lig_ult, ${is(wOut)} AS wa, ${is(wIn)} AS wa_in, ${last(wOut)} AS wa_ult, ${is(dOut)} AS dm, ${is(dIn)} AS dm_in, ${last(dOut)} AS dm_ult,
        ${is("a.type = 'email_enviado'")} AS em, ${is("a.type = 'email_recebido'")} AS em_in, ${is(met)} AS enc,
        MAX(CASE WHEN ${calls} OR ${wOut} OR ${dOut} OR a.type = 'email_enviado' THEN a.occurred_at END) AS ult_saida, MAX(CASE WHEN ${spoke} OR ${wIn} OR ${dIn} OR a.type = 'email_recebido' OR ${met} THEN a.occurred_at END) AS ult_retorno,
        MAX(CASE WHEN ${wOut} OR ${dOut} THEN a.id END) AS msg_id
      FROM activities a GROUP BY a.contact_id),
    espera AS (SELECT w.contact_id, MIN(w.last_inbound_at) AS desde FROM wa_conversations w WHERE w.contact_id IS NOT NULL AND w.status = 'aberta' AND w.unread > 0 GROUP BY w.contact_id),
    pub AS (SELECT m.contact_id, COUNT(*) AS com FROM ev_messages m WHERE m.contact_id IS NOT NULL AND ${mOut('comentario')} GROUP BY m.contact_id),
    social AS (SELECT p.contact_id, MIN(p.username) AS username, MIN(p.source) AS source FROM ev_profiles p WHERE p.contact_id IS NOT NULL GROUP BY p.contact_id),
    falas AS (SELECT m.profile_id, SUM(CASE WHEN ${mOut('direct')} THEN 1 ELSE 0 END) AS dm, SUM(CASE WHEN ${mOut('whatsapp')} THEN 1 ELSE 0 END) AS wa, SUM(CASE WHEN ${mOut('comentario')} THEN 1 ELSE 0 END) AS com,
        SUM(CASE WHEN m.channel = 'direct' AND m.reply_at IS NOT NULL AND m.reply_ref IS NULL THEN 1 ELSE 0 END) AS dm_in, SUM(CASE WHEN m.channel = 'whatsapp' AND m.reply_at IS NOT NULL THEN 1 ELSE 0 END) AS wa_in,
        MAX(CASE WHEN ${mOut('direct')} THEN m.sent_at END) AS dm_ult, MAX(CASE WHEN ${mOut('whatsapp')} THEN m.sent_at END) AS wa_ult, MAX(m.sent_at) AS ult_saida, MAX(m.reply_at) AS ult_retorno, MAX(CASE WHEN m.sent_at IS NOT NULL AND m.channel <> 'comentario' THEN m.id END) AS msg_id
      FROM ev_messages m WHERE m.profile_id IS NOT NULL AND m.contact_id IS NULL GROUP BY m.profile_id),
    chegou AS (SELECT e.profile_id, SUM(CASE WHEN e.kind = 'dm' THEN 1 ELSE 0 END + COALESCE(x.n, 0)) AS dm_in, MAX(COALESCE(x.ult, CASE WHEN e.kind = 'dm' THEN e.occurred_at END)) AS ult, MIN(CASE WHEN e.stage = 'novo' THEN e.occurred_at WHEN e.stage IN ('respondido', 'em_triagem', 'qualificado') THEN e.waiting_since END) AS desde FROM ev_events e
      LEFT JOIN (SELECT d.event_id, COUNT(*) AS n, MAX(d.occurred_at) AS ult FROM ev_dms d GROUP BY d.event_id) x ON x.event_id = e.id WHERE e.profile_id IS NOT NULL AND e.stage <> 'ignorado' GROUP BY e.profile_id),
    linhas AS (
      SELECT 'cadastro' AS tipo, c.id, c.name AS nome, s.username, COALESCE(c.whatsapp, c.phone1, c.phone2) AS telefone, c.email, c.origin AS origem_valor, c.relationship AS relacao, c.created_at AS entrou, CASE WHEN c.optouts LIKE '%todos%' THEN 1 ELSE 0 END AS saiu,
        CASE WHEN s.source = 'interacao' OR c.origin IN (${originsOf('inbound')}) THEN 'inbound' WHEN s.source = 'garimpo' OR c.origin IN (${originsOf('outbound')}) THEN 'outbound' WHEN c.origin IN (${originsOf('indicacao')}) THEN 'indicacao' ELSE 'outras' END AS frente,
        CASE WHEN s.source IS NOT NULL THEN 'P3' WHEN c.origin IN (${originsOf('inbound')}) THEN 'P1' WHEN c.origin IN (${originsOf('outbound')}) THEN 'P4' WHEN c.origin IN (${originsOf('indicacao')}) THEN 'P5' END AS agente,
        COALESCE(a.lig, 0) AS lig, COALESCE(a.lig_ok, 0) AS lig_ok, a.lig_ult, COALESCE(a.wa, 0) AS wa, COALESCE(a.wa_in, 0) AS wa_in, a.wa_ult, COALESCE(a.dm, 0) AS dm, COALESCE(a.dm_in, 0) AS dm_in, a.dm_ult, COALESCE(a.em, 0) AS em, COALESCE(a.em_in, 0) AS em_in, COALESCE(a.enc, 0) AS enc, COALESCE(p.com, 0) AS com,
        a.ult_saida, a.ult_retorno, e.desde AS esperando,
        CASE WHEN a.msg_id IS NULL THEN NULL WHEN wm.ai = 1 OR em.persona = 'ana' THEN 'Ana' ELSE COALESCE(mu.name, su.name, iu.name, 'Equipe') END AS persona, COALESCE(wi.name, CASE WHEN wc.channel = 'oficial' THEN 'Número oficial' END) AS via
      FROM contacts c LEFT JOIN act a ON a.contact_id = c.id LEFT JOIN espera e ON e.contact_id = c.id LEFT JOIN pub p ON p.contact_id = c.id LEFT JOIN social s ON s.contact_id = c.id
        LEFT JOIN activities ma ON ma.id = a.msg_id LEFT JOIN users mu ON mu.id = ma.user_id LEFT JOIN wa_messages wm ON ma.ref_type = 'wa_message' AND wm.id = ma.ref_id LEFT JOIN wa_conversations wc ON wc.id = wm.conversation_id
        LEFT JOIN wa_instances wi ON wi.id = wc.instance_id LEFT JOIN users iu ON iu.id = wi.owner_id LEFT JOIN ev_messages em ON ma.ref_type = 'ev_message' AND em.id = ma.ref_id LEFT JOIN users su ON su.id = em.sent_by
      WHERE c.merged_into_id IS NULL AND c.anonymized_at IS NULL
      UNION ALL
      SELECT 'perfil', p.id, COALESCE(p.name, p.username), p.username, p.phone, p.email, p.source, 'perfil', p.created_at, CASE WHEN p.opted_out_at IS NULL THEN 0 ELSE 1 END, CASE WHEN p.source = 'interacao' THEN 'inbound' ELSE 'outbound' END, 'P3',
        0, 0, NULL, COALESCE(f.wa, 0), COALESCE(f.wa_in, 0), f.wa_ult, COALESCE(f.dm, 0), COALESCE(f.dm_in, 0) + COALESCE(g.dm_in, 0), f.dm_ult, 0, 0, 0, COALESCE(f.com, 0), f.ult_saida, CASE WHEN COALESCE(g.ult, '') > COALESCE(f.ult_retorno, '') THEN g.ult ELSE f.ult_retorno END, g.desde,
        CASE WHEN f.msg_id IS NULL THEN NULL WHEN pm.persona = 'ana' THEN 'Ana' ELSE COALESCE(pu.name, 'Equipe') END, NULL
      FROM ev_profiles p LEFT JOIN falas f ON f.profile_id = p.id LEFT JOIN chegou g ON g.profile_id = p.id LEFT JOIN ev_messages pm ON pm.id = f.msg_id LEFT JOIN users pu ON pu.id = pm.sent_by
      WHERE p.contact_id IS NULL AND (p.status IN ('na_fila', 'abordado', 'respondeu') OR (p.source = 'interacao' AND p.status = 'novo') OR (p.opted_out_at IS NOT NULL AND f.msg_id IS NOT NULL AND p.username NOT LIKE 'apagado%'))),
    cores AS (
      SELECT l.*, l.lig + l.wa + l.dm + l.em + l.com AS total, l.wa + l.dm AS mensagens, CASE WHEN l.lig_ok + l.wa_in + l.dm_in + l.em_in + l.enc > 0 THEN 1 ELSE 0 END AS retorno, CASE WHEN l.esperando IS NOT NULL AND l.esperando < ? THEN 1 ELSE 0 END AS atrasado,
        CASE WHEN l.lig + l.lig_ok = 0 THEN 0 WHEN l.lig_ok > 0 THEN 1 WHEN l.lig >= ${Number(r.tentativas_ligacao)} OR l.lig_ult < ? THEN 3 ELSE 2 END AS c_lig,
        CASE WHEN l.wa + l.wa_in = 0 THEN 0 WHEN l.tipo = 'cadastro' AND l.esperando IS NOT NULL AND l.esperando < ? THEN 3 WHEN l.wa_in > 0 THEN 1 WHEN l.wa_ult < ? THEN 3 ELSE 2 END AS c_wa,
        CASE WHEN l.dm + l.dm_in = 0 THEN 0 WHEN l.dm_in > 0 THEN 1 WHEN l.dm_ult < ? THEN 3 ELSE 2 END AS c_dm
      FROM linhas l),
    radar AS (
      SELECT k.*, CASE WHEN k.saiu = 1 OR k.atrasado = 1 THEN 3 WHEN k.retorno = 1 THEN 1 WHEN k.total = 0 THEN (CASE WHEN k.frente = 'inbound' AND k.relacao <> 'cliente' AND k.entrou < ? THEN 3 ELSE 0 END) WHEN k.ult_saida < ? THEN 3 ELSE 2 END AS cor,
        CASE WHEN COALESCE(k.ult_saida, '') > COALESCE(k.ult_retorno, '') THEN k.ult_saida ELSE k.ult_retorno END AS ultimo
      FROM cores k)`;
  return { sql, params: [sla, limit, sla, limit, limit, sla, limit], rules: r };
}

const CHANNEL_COLOR = { ligacao: 'c_lig', whatsapp: 'c_wa', dm: 'c_dm' };
const SORTS = { recente: "COALESCE(ultimo, entrou) DESC", nome: 'nome COLLATE NOCASE ASC', pontos: 'total DESC', ligacao: 'lig DESC', whatsapp: 'wa DESC', dm: 'dm DESC', envio: "COALESCE(wa_ult, '') DESC", entrou: 'entrou DESC', atencao: 'atrasado DESC, CASE cor WHEN 3 THEN 0 WHEN 2 THEN 1 WHEN 1 THEN 2 ELSE 3 END, COALESCE(ultimo, entrou) DESC' };

function filters(q) {
  const where = [];
  const params = [];
  const add = (sql, ...p) => (where.push(sql), params.push(...p));
  const color = COLORS.indexOf(q.status);
  // Cor + canal: a cor daquele canal. Só a cor: o termômetro geral. Só o canal: quem teve contato por ele
  if (CHANNEL_COLOR[q.canal]) add(color >= 0 ? `${CHANNEL_COLOR[q.canal]} = ?` : `${CHANNEL_COLOR[q.canal]} > ?`, color >= 0 ? color : 0);
  else if (color >= 0) add('cor = ?', color);
  if (q.resposta === 'sim' || q.resposta === 'nao') add('retorno = ?', q.resposta === 'sim' ? 1 : 0);
  if (q.persona) add('persona = ?', String(q.persona));
  if (FRONT_LABEL[q.frente]) add('frente = ?', q.frente);
  if (AGENTS[q.agente]) add('agente = ?', q.agente);
  if (clean(q.busca)) {
    const t = String(q.busca).trim().replace(/^@/, '');
    const d = t.replace(/\D/g, '');
    const parts = ['nome LIKE ?', 'username LIKE ?', 'email LIKE ?'];
    params.push(`%${t}%`, `%${t}%`, `%${t}%`);
    if (d.length >= 4) {
      parts.push("replace(replace(replace(replace(replace(COALESCE(telefone, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '') LIKE ?");
      params.push(`%${d}%`);
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/** Por que a linha está com aquela cor, em uma frase. */
function reason(r, rl) {
  if (r.saiu) return 'Pediu para sair';
  if (r.atrasado) return `Espera nossa resposta há +${SLA_MIN} min`;
  if (r.retorno) return 'Já respondeu ou atendeu';
  if (!r.total) return r.cor === 3 ? 'Ninguém chamou ainda' : 'Nenhum contato ainda';
  return r.cor === 3 ? `Sem resposta há +${rl.horas_sem_retorno}h` : 'Contato feito, aguardando resposta';
}
const row = (r, rl) => ({
  tipo: r.tipo, id: r.id, nome: r.nome, username: r.username, telefone: r.telefone, email: r.email, relacao: r.relacao, frente: r.frente, agente: r.agente, origem: [FRONT_LABEL[r.frente], r.agente].filter(Boolean).join('/'), entrou: r.entrou, saiu: !!r.saiu,
  ligacao: { cor: COLORS[n(r.c_lig)], n: n(r.lig), retornos: n(r.lig_ok), ultimo: r.lig_ult }, whatsapp: { cor: COLORS[n(r.c_wa)], n: n(r.wa), retornos: n(r.wa_in), ultimo: r.wa_ult }, dm: { cor: COLORS[n(r.c_dm)], n: n(r.dm), retornos: n(r.dm_in), ultimo: r.dm_ult },
  emails: n(r.em), publicas: n(r.com), total: n(r.total), mensagens: n(r.mensagens), persona: r.persona, via: r.via, retorno: !!n(r.retorno), cor: COLORS[n(r.cor)], motivo: reason({ ...r, saiu: n(r.saiu), atrasado: n(r.atrasado), retorno: n(r.retorno), total: n(r.total), cor: n(r.cor) }, rl), ultimo: r.ultimo,
});

function list(db, user, q = {}) {
  guard(user);
  const b = base(db);
  const f = filters(q);
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const sum = db.prepare(`${b.sql} SELECT COUNT(*) AS total, SUM(CASE WHEN cor = 1 THEN 1 ELSE 0 END) AS verde, SUM(CASE WHEN cor = 2 THEN 1 ELSE 0 END) AS amarelo, SUM(CASE WHEN cor = 3 THEN 1 ELSE 0 END) AS vermelho, SUM(CASE WHEN cor = 0 THEN 1 ELSE 0 END) AS nenhum,
    SUM(atrasado) AS atrasados, SUM(retorno) AS retornos, SUM(CASE WHEN total > 0 THEN 1 ELSE 0 END) AS contatados, SUM(lig) AS ligacoes, SUM(wa) AS whatsapp, SUM(dm) AS dm, SUM(total) AS pontos FROM radar ${f.sql}`).get(...b.params, ...f.params);
  const rows = db.prepare(`${b.sql} SELECT * FROM radar ${f.sql} ORDER BY ${SORTS[q.ordem] || SORTS.recente}, tipo, id DESC LIMIT ? OFFSET ?`).all(...b.params, ...f.params, PAGE, (page - 1) * PAGE);
  const personas = db.prepare(`${b.sql} SELECT persona, COUNT(*) AS n FROM radar WHERE persona IS NOT NULL GROUP BY persona ORDER BY COUNT(*) DESC, persona`).all(...b.params).map((r) => r.persona);
  const resumo = Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, n(v)]));
  return { em: new Date().toISOString(), total: resumo.total, page, limit: PAGE, resumo, rows: rows.map((r) => row(r, b.rules)), personas, frentes: FRONT_LABEL, agentes: agentStrip(db, user), regras: b.rules };
}

/* ------------------------- Acerto dos agentes ------------------------- */

/** Acerto = decisões certas ÷ decisões conferidas por uma pessoa. "Ajustado" (o texto foi corrigido antes de sair) não conta como certo. */
function accuracy(db, { from = null, to = null } = {}) {
  const rows = db.prepare(`SELECT agent, COUNT(*) AS conferidos, SUM(CASE WHEN verdict = 'certo' THEN 1 ELSE 0 END) AS certos, SUM(CASE WHEN verdict = 'ajustado' THEN 1 ELSE 0 END) AS ajustados, SUM(CASE WHEN verdict = 'errado' THEN 1 ELSE 0 END) AS errados
    FROM ev_reviews ${from ? 'WHERE created_at >= ? AND created_at < ?' : ''} GROUP BY agent`).all(...(from ? [from, to] : []));
  return Object.fromEntries(rows.map((r) => [r.agent, { conferidos: n(r.conferidos), certos: n(r.certos), ajustados: n(r.ajustados), errados: n(r.errados), pct: n(r.conferidos) ? Math.round((n(r.certos) / n(r.conferidos)) * 1000) / 10 : null }]));
}
const agentStrip = (db, user) => require('./engenharia').agents(db, user, { periodo: 'mes' }).agentes.map((a) => ({ codigo: a.codigo, nome: a.nome, situacao: a.situacao, acerto: a.acerto }));

/**
 * O que é conferido de cada agente naquele lead: a sugestão do Garimpo ou a última interação (P3), a última mensagem fria enviada (P4)
 * ou o atendimento do lead (P1, P2). É a mesma decisão conferida nas outras telas, para não contar duas vezes.
 */
function decisionOf(db, agent, tipo, id) {
  const col = tipo === 'perfil' ? 'id' : 'contact_id';
  if (agent === 'P3') {
    const p = db.prepare(`SELECT id, source FROM ev_profiles WHERE ${col} = ? ORDER BY id LIMIT 1`).get(id);
    if (!p) return null;
    const e = p.source === 'interacao' ? db.prepare("SELECT id FROM ev_events WHERE profile_id = ? AND stage <> 'ignorado' ORDER BY id DESC LIMIT 1").get(p.id) : null;
    return e ? ['evento', e.id] : ['perfil', p.id];
  }
  if (agent === 'P4') {
    const m = db.prepare(`SELECT id FROM ev_messages WHERE flow = 'outbound' AND sent_at IS NOT NULL AND ${tipo === 'perfil' ? 'profile_id' : 'contact_id'} = ? ORDER BY id DESC LIMIT 1`).get(id);
    return m ? ['mensagem', m.id] : null;
  }
  return [tipo, id];
}
/** Uma pessoa confere se o agente acertou com aquele lead. */
function verify(db, user, body = {}) {
  guard(user);
  if (!AGENTS[body.agente]) throw badRequest('Agente inválido.');
  if (![null, '', undefined, 'certo', 'errado'].includes(body.resultado)) throw badRequest('Marque se o agente acertou ou errou.');
  const table = { cadastro: 'contacts', perfil: 'ev_profiles' }[body.tipo];
  if (!table || !db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(Number(body.id))) throw notFound('Lead não encontrado.');
  const ref = decisionOf(db, body.agente, body.tipo, Number(body.id));
  if (!ref) throw badRequest('Este agente não trabalhou com este lead.');
  tx(db, () => require('./engenharia-social').review(db, user, body.agente, ...ref, body.resultado || null, body.nota));
  return { acerto: accuracy(db)[body.agente] || null };
}

/* ------------------------- Histórico de uma pessoa ------------------------- */

const KIND = {
  ligacao_realizada: ['ligacao', 'Ligação'], tentativa_sem_atendimento: ['ligacao', 'Ligação sem atendimento'], ligacao_recebida: ['ligacao', 'Ligação recebida'], mensagem_enviada: ['whatsapp', 'Mensagem enviada'], mensagem_recebida: ['whatsapp', 'Mensagem recebida'],
  direct_enviado: ['dm', 'DM enviada'], direct_recebido: ['dm', 'DM recebida'], email_enviado: ['email', 'E-mail enviado'], email_recebido: ['email', 'E-mail recebido'], conversa_presencial: ['outro', 'Conversa presencial'], conversa_video: ['outro', 'Conversa por vídeo'], reuniao_realizada: ['outro', 'Reunião realizada'],
};
function detail(db, user, tipo, id) {
  guard(user);
  if (!['cadastro', 'perfil'].includes(tipo)) throw notFound('Lead não encontrado.');
  const b = base(db);
  const r = db.prepare(`${b.sql} SELECT * FROM radar WHERE tipo = ? AND id = ?`).get(...b.params, tipo, Number(id));
  if (!r) throw notFound('Lead não encontrado no Radar.');
  const lead = row(r, b.rules);
  const social = require('./engenharia-social');
  const profile = tipo === 'perfil' ? { id: r.id } : db.prepare('SELECT id FROM ev_profiles WHERE contact_id = ? ORDER BY id LIMIT 1').get(r.id);
  let hist = [];
  if (tipo === 'cadastro') {
    const label = new Map(db.prepare("SELECT value, label FROM options WHERE list IN ('resultado_ligacao', 'resultado_mensagem')").all().map((o) => [o.value, o.label]));
    hist = db.prepare(`SELECT a.id, a.type, a.channel, a.direction, a.result, a.duration_seconds, a.notes, a.occurred_at, a.source, u.name AS user_name, m.ai, m.status AS wa_status, w.channel AS wa_channel, i.name AS inst_name, i.phone AS inst_phone, iu.name AS inst_owner, em.persona, em.agent AS ev_agent, su.name AS sent_name
      FROM activities a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN wa_messages m ON a.ref_type = 'wa_message' AND m.id = a.ref_id LEFT JOIN wa_conversations w ON w.id = m.conversation_id LEFT JOIN wa_instances i ON i.id = w.instance_id LEFT JOIN users iu ON iu.id = i.owner_id
        LEFT JOIN ev_messages em ON a.ref_type = 'ev_message' AND em.id = a.ref_id LEFT JOIN users su ON su.id = em.sent_by
      WHERE a.contact_id = ? AND (a.type IN (${quote(Object.keys(KIND))}) OR (a.type = 'observacao' AND a.source = 'engenharia')) ORDER BY a.occurred_at DESC, a.id DESC LIMIT 300`).all(r.id).map((a) => {
      const [canal, titulo] = KIND[a.type] || ['dm', a.direction ? 'Direct' : 'Comentário no Instagram'];
      const out = a.direction === 'saida' || ['ligacao_realizada', 'tentativa_sem_atendimento'].includes(a.type) || /^Resposta pública/.test(a.notes || '');
      return {
        canal: a.type.startsWith('mensagem') && a.channel === 'direct' ? 'dm' : canal, titulo, saida: out, texto: a.notes, em: a.occurred_at, quem: out ? (a.ai || a.persona === 'ana' ? 'Ana' : a.user_name || a.sent_name || a.inst_owner || 'Equipe') : null, agente: (a.ev_agent !== 'equipe' && a.ev_agent) || (a.ai ? 'P2' : null),
        resultado: label.get(a.result) || null, segundos: n(a.duration_seconds) || null, situacao: a.wa_status || null, numero: a.wa_channel ? (a.wa_channel === 'oficial' ? 'Número oficial' : [a.inst_name, a.inst_phone].filter(Boolean).join(' · ')) : null,
      };
    });
  } else {
    const names = { direct: ['dm', 'DM enviada'], whatsapp: ['whatsapp', 'Mensagem enviada'], comentario: ['dm', 'Resposta pública'] };
    for (const m of db.prepare('SELECT m.*, u.name AS sent_name FROM ev_messages m LEFT JOIN users u ON u.id = m.sent_by WHERE m.profile_id = ? AND m.sent_at IS NOT NULL').all(r.id)) {
      hist.push({ canal: names[m.channel][0], titulo: names[m.channel][1], saida: true, texto: m.body, em: m.sent_at, quem: m.persona === 'ana' ? 'Ana' : m.sent_name || 'Equipe', agente: m.agent === 'equipe' ? null : m.agent });
      if (m.reply_at && !m.reply_ref) hist.push({ canal: names[m.channel][0], titulo: 'Resposta', saida: false, texto: m.reply_body || 'Respondeu (texto não registrado).', em: m.reply_at });
    }
    for (const e of db.prepare("SELECT * FROM ev_events WHERE profile_id = ? AND stage <> 'ignorado'").all(r.id)) hist.push({ canal: 'dm', titulo: e.kind === 'dm' ? 'DM recebida' : 'Comentou no nosso post', saida: false, texto: e.body, em: e.occurred_at });
    for (const d of db.prepare('SELECT d.body, d.occurred_at FROM ev_dms d JOIN ev_events e ON e.id = d.event_id WHERE e.profile_id = ?').all(r.id)) hist.push({ canal: 'dm', titulo: 'DM recebida', saida: false, texto: d.body, em: d.occurred_at });
    hist.sort((x, y) => y.em.localeCompare(x.em));
  }
  // Quais agentes mexeram com esta pessoa: só esses podem ser conferidos
  const ran = new Set();
  if (tipo === 'cadastro') {
    for (const g of db.prepare('SELECT DISTINCT g.action FROM wa_agent_log g JOIN wa_conversations w ON w.id = g.conversation_id WHERE w.contact_id = ?').all(r.id)) {
      if (['novo_lead', 'qualificou', 'sem_fit'].includes(g.action)) ran.add('P1');
      if (['respondeu', 'agendou_r1', 'transferiu'].includes(g.action)) ran.add('P2');
    }
  }
  if (profile) ran.add('P3');
  if (db.prepare(`SELECT 1 FROM ev_messages WHERE flow = 'outbound' AND sent_at IS NOT NULL AND ${tipo === 'perfil' ? 'profile_id' : 'contact_id'} = ?`).get(r.id)) ran.add('P4');
  const agentes = [...ran].sort().map((codigo) => {
    const ref = decisionOf(db, codigo, tipo, r.id);
    return { codigo, nome: AGENTS[codigo], resultado: (ref && db.prepare('SELECT verdict FROM ev_reviews WHERE agent = ? AND ref_type = ? AND ref_id = ?').get(codigo, ...ref)?.verdict) || null };
  });
  const waiting = db.prepare(`SELECT COUNT(*) AS n FROM ev_messages WHERE status IN ('rascunho', 'aprovada') AND ${tipo === 'perfil' ? 'profile_id' : 'contact_id'} = ?`).get(r.id);
  return { ...lead, historico: hist, captacao: profile ? social.originOf(db, profile.id) : null, trilha: profile ? social.trail(db, { profile: profile.id }) : [], agentes, pendentes: n(waiting?.n) };
}

module.exports = { list, detail, verify, accuracy, saveRules, rules, AGENTS };
