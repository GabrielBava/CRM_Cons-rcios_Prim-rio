'use strict';
/**
 * Instagram conectado à Engenharia de Vendas (só o administrador).
 *
 * Usa a API oficial da Meta com login unificado (graph.facebook.com), a única liberada para aplicativos novos, sem custo. Como a conta é
 * da própria empresa, basta o código de acesso gerado no painel da Meta: não há login de terceiros nem a análise de aplicativo. O código
 * fica cifrado e nunca volta para a tela. A validade depende da configuração escolhida na Meta; se houver data, o CRM avisa antes.
 *
 * O que ele faz:
 *  - Busca comentários dos nossos posts e DMs (a cada 5 minutos com o CRM em uso, ao abrir a tela, no botão "Buscar agora" e, com a
 *    busca 24 horas ligada, também com o CRM fechado: server/services/relogio.js) e entrega
 *    para a Interação do Perfil, com as mesmas regras de gatilho, triagem e pedido para sair.
 *  - Envia só o que uma pessoa aprovou e mandou enviar. A Meta não permite DM para quem nunca nos procurou, então o Caçador e o
 *    Garimpo continuam pelo aplicativo.
 *
 * O aviso instantâneo da Meta (webhook) exige aplicativo publicado, acesso avançado e empresa verificada; a busca não exige.
 */
const { getSetting, setSetting } = require('../db');
const { audit } = require('../core');
const { HttpError, badRequest, conflict, notFound, nowIso, sealSecret, openSecret } = require('../util');
const { guard } = require('./engenharia');
const relogio = require('./relogio');

const HOST = 'https://graph.facebook.com';
const VERSION = 'v27.0';
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const LOOKBACK = 7 * DAY; // o que a primeira busca traz do passado
const POSTS = 50;
const EXPIRES_SOON = 7 * DAY;
const WHERE = 'No painel da Meta, use "Configuração da API com login unificado" › "Gerar tokens de acesso".';
const NO_TEXT = 'Enviou foto, vídeo, áudio, figurinha ou reação. Abra o Instagram para ver.';
const iso = (ms) => new Date(ms).toISOString();
const when = (v) => (/^\d{9,11}$/.test(String(v)) ? Number(v) * 1000 : Date.parse(v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------- Configuração ------------------------- */

const load = (db) => getSetting(db, 'instagram') || {};
/** Lê de novo antes de gravar: a busca demora alguns segundos e não pode desfazer o que mudou enquanto isso. */
const patch = (db, fields) => setSetting(db, 'instagram', { ...load(db), ...fields });
const connected = (c) => !!c.token && !!c.user_id;
/** Até onde olhar para trás: dois dias antes da última busca completa (ou o começo, se ainda não houve). O que já entrou não repete. */
const sinceOf = (c, ok) => Math.max(Date.parse(c.since), ok ? ok - 2 * DAY : 0);
/** Sem o @ (a Meta às vezes não informa), a pessoa entra pelo código e recebe o @ quando ele aparecer. */
const nameOf = (f) => f?.username || (/^\d+$/.test(String(f?.id ?? '')) ? `ig_${f.id}` : null);

/* ------------------------- Chamadas à Meta ------------------------- */

class MetaError extends Error {
  constructor(kind, message, info = {}) {
    super(message);
    this.kind = kind; // token, permissao, limite, janela, campo, rede ou outro
    Object.assign(this, info);
  }
}
/** Traduz o erro da Meta para o que a pessoa precisa fazer. */
function explain(status, err = {}) {
  const { code, error_subcode: sub } = err;
  const msg = String(err.error_user_msg || err.message || '').slice(0, 200);
  if (code === 190 || (status === 401 && !code)) return new MetaError('token', 'O Instagram encerrou este acesso. Gere um código novo no painel da Meta e conecte outra vez.');
  if (/disabled access to Instagram Direct Messaging/i.test(msg)) return new MetaError('permissao', 'O acesso às mensagens está desligado no aplicativo. No Instagram, abra Configurações › Mensagens e respostas ao story › Controles de mensagem › Ferramentas conectadas e ligue "Permitir acesso às mensagens".');
  if (/account type is not business or creator/i.test(msg)) return new MetaError('permissao', 'Esta conta do Instagram é pessoal. Mude para conta profissional (Empresa ou Criador de conteúdo) e conecte outra vez.');
  if (sub === 2534022 || /outside (of )?(the )?allowed window/i.test(msg)) return new MetaError('janela', 'Passou o prazo do Instagram para responder esta pessoa por aqui. Responda pelo aplicativo.');
  if ([4, 17, 32, 613, 80002, 80006].includes(code) || status === 429) return new MetaError('limite', 'O Instagram pediu para esperar antes de buscar de novo.');
  if (code === 10 || code === 3 || (code >= 200 && code < 300)) return new MetaError('permissao', `O Instagram não liberou este acesso. Confira as permissões do aplicativo no painel da Meta${msg ? ` (${msg})` : ''}.`);
  if (code === 100 && /field|nonexisting/i.test(msg)) return new MetaError('campo', msg);
  return new MetaError(status >= 500 ? 'rede' : 'outro', msg ? `O Instagram recusou o pedido: ${msg}` : 'O Instagram não respondeu como esperado. Tente de novo em alguns minutos.');
}
/** GET leva o código como parâmetro e POST no cabeçalho, como na documentação. O endereço nunca é registrado, porque contém o código. */
async function api(token, path, { params = {}, body = null, timeout = 8000 } = {}) {
  const url = new URL(`${HOST}/${VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!body) url.searchParams.set('access_token', token);
  let res;
  let data;
  try {
    res = await fetch(url, body ? { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) } : { signal: AbortSignal.timeout(timeout) });
    data = await res.json();
  } catch {
    // Sem resposta que dê para ler: num envio, não dá para saber se saiu
    throw new MetaError('rede', 'O Instagram não respondeu a tempo. Tente de novo em alguns minutos.', { unsure: true });
  }
  if (!res.ok || data?.error) {
    const e = explain(res.status, data?.error);
    e.unsure = res.status >= 500 && !data?.error;
    throw e;
  }
  return data;
}
/** Pede os campos completos e, se a conta não tiver algum, repete só com o básico. */
async function withFields(token, path, params, full, basic) {
  try {
    return await api(token, path, { params: { ...params, fields: full } });
  } catch (e) {
    if (e.kind !== 'campo') throw e;
    return api(token, path, { params: { ...params, fields: basic } });
  }
}
const http = (e) => (e instanceof MetaError ? new HttpError(e.kind === 'rede' ? 502 : 400, e.message) : e);

/* ------------------------- Conectar ------------------------- */

/** Validade e permissões do código. A Meta pode não responder para este tipo de acesso: aí a data fica desconhecida. */
async function inspect(token) {
  const d = (await api(token, 'debug_token', { params: { input_token: token } }).catch(() => null))?.data;
  return { expires: d?.expires_at === undefined ? undefined : Number(d.expires_at) ? iso(Number(d.expires_at) * 1000) : null, scopes: Array.isArray(d?.scopes) ? d.scopes : null };
}
async function connect(db, user, body = {}) {
  guard(user);
  const token = String(body.token || '').replace(/\s+/g, '');
  if (!token) throw badRequest('Cole o código de acesso gerado no painel da Meta.');
  if (/^IG/.test(token)) throw badRequest(`Este código é do login antigo do Instagram. ${WHERE}`);
  if (!/^[A-Za-z0-9_.|-]{40,2000}$/.test(token)) throw badRequest('Este não parece ser o código de acesso. Copie de novo, inteiro, no painel da Meta.');
  let accounts;
  try {
    accounts = ((await api(token, 'me/assigned_instagram_accounts', { params: { fields: 'id,username' } })).data || []).filter((x) => x.id && x.username);
  } catch (e) {
    if (e.kind === 'token') throw badRequest('A Meta não aceitou este código. Gere um novo no painel dela e copie inteiro.');
    if (e.kind === 'campo') throw badRequest(`Este código é de outro tipo de acesso. ${WHERE}`);
    throw http(e);
  }
  if (!accounts.length) throw badRequest('Este código não dá acesso a nenhuma conta do Instagram. Gere outro e, na tela da Meta, marque a conta da Vero.');
  // O código pode trazer mais de uma conta: a tela pergunta qual é a da empresa
  const me = accounts.length === 1 ? accounts[0] : accounts.find((x) => String(x.id) === String(body.conta));
  if (!me) return { ...status(db), escolher: accounts.map((x) => ({ id: String(x.id), usuario: x.username })) };
  // Testa cada permissão agora, para o problema aparecer aqui e não daqui a uma semana
  const test = (path, params) => api(token, path, { params }).then(() => null, (e) => e.message);
  const [info, about, media, chats] = await Promise.all([inspect(token), api(token, String(me.id), { params: { fields: 'name,followers_count' } }).catch(() => ({})), test(`${me.id}/media`, { fields: 'id,comments_count', limit: 1 }), test(`${me.id}/conversations`, { platform: 'instagram', limit: 1 })]);
  const lacks = (scope) => (info.scopes && !info.scopes.includes(scope) ? `o código veio sem a permissão ${scope}. Inclua na configuração do aplicativo e gere outro.` : null);
  const posts = media || lacks('instagram_manage_comments');
  const dms = chats || lacks('instagram_manage_messages');
  const old = load(db);
  const same = String(old.user_id) === String(me.id);
  const now = nowIso();
  setSetting(db, 'instagram', {
    token: sealSecret(token), user_id: String(me.id), username: String(me.username).toLowerCase(), name: about.name || null, followers: about.followers_count ?? null,
    comentarios: body.comentarios !== false, dms: body.dms !== false, connected_at: now, connected_by: user.id, expires_at: info.expires, since: same && old.since ? old.since : iso(Date.now() - LOOKBACK), problems: { posts, dms },
  });
  if (!same) setSetting(db, 'instagram_busca', {});
  // Conectar sem captura não teria efeito: a etapa 1 liga junto. As outras continuam como estão
  const social = require('./engenharia-social');
  if (!social.settings(db).etapas.captura) social.saveStages(db, user, { captura: true });
  audit(db, user, 'settings', null, 'instagram_conectado', { conta: me.username });
  return status(db);
}
function disconnect(db, user) {
  guard(user);
  const c = load(db);
  // O ponto da última busca fica: se a mesma conta voltar, continua de onde parou
  setSetting(db, 'instagram', { user_id: c.user_id, username: c.username, since: c.since });
  relogio.off(db);
  audit(db, user, 'settings', null, 'instagram_desconectado', { conta: c.username });
  return status(db);
}
function saveOptions(db, user, body = {}, base = null) {
  guard(user);
  if (!connected(load(db))) throw badRequest('Conecte o Instagram primeiro.');
  const f = {};
  for (const k of ['comentarios', 'dms']) if (body[k] !== undefined) f[k] = !!body[k];
  patch(db, f);
  if (body.sempre !== undefined) {
    if (body.sempre) relogio.on(db, base);
    else relogio.off(db);
    f.sempre = !!body.sempre;
  }
  audit(db, user, 'settings', null, 'instagram_opcoes', f);
  return status(db);
}
const soon = (c) => !!c.expires_at && Date.parse(c.expires_at) - Date.now() < EXPIRES_SOON;
const day = (v) => new Date(v).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
/** Situação para as telas. Nunca inclui o código de acesso. */
/** "Enviar agora" da Interação. Se o Instagram recusa, a resposta fica no cartão com o motivo, pronta para tentar de novo. */
async function reply(db, user, eventId, body) {
  guard(user);
  const c = load(db);
  if (!connected(c) || c.broken) throw badRequest('Conecte o Instagram antes de enviar por aqui.');
  const social = require('./engenharia-social');
  const id = social.readyReply(db, user, eventId, body);
  try {
    await send(db, user, id);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return { enviada: false, erro: e.message };
  }
  social.dropDrafts(db, id);
  return { enviada: true };
}
function status(db) {
  const c = load(db);
  if (!connected(c)) return { conectado: false };
  const on = require('./engenharia-social').settings(db).etapas.captura;
  const notes = [];
  const always = relogio.state(db);
  if (!c.broken) {
    if (always?.parado) notes.push('A busca 24 horas parou de dar sinal. Em Gerenciar, desmarque e marque a opção de novo. Com o CRM aberto, a busca continua.');
    if (c.comentarios && c.problems?.posts) notes.push(`Comentários: ${c.problems.posts}`);
    if (c.dms && c.problems?.dms) notes.push(`DMs: ${c.problems.dms}`);
    if (c.comentarios && c.problems?.empty) notes.push(`Os posts mostram ${c.problems.empty} comentário(s), mas a Meta não entregou nenhum. O aplicativo da Meta pode estar em modo de desenvolvimento: publique-o no painel da Meta e busque de novo.`);
    if (c.problems?.last) notes.push(c.problems.last);
    if (soon(c)) notes.push(`O código de acesso vence em ${day(c.expires_at)}. Gere outro no painel da Meta e use "Trocar o código" para não parar.`);
  }
  return {
    conectado: true, reconectar: !!c.broken, captura: on, conta: { usuario: c.username, nome: c.name, seguidores: c.followers }, comentarios: !!c.comentarios, dms: !!c.dms, conectado_em: c.connected_at, desde: c.since, vence: c.expires_at,
    ultima_busca: c.synced_at || null, esperando_ate: c.pause_until && c.pause_until > nowIso() ? c.pause_until : null, sempre: always, avisos: notes,
  };
}
const view = (db, user) => (guard(user), status(db));

/* ------------------------- Busca ------------------------- */

/** Uma busca por vez, mesmo com vários servidores: quem conseguir atualizar a marca segue. */
function lock(db) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('instagram_trava', '\"\"') ON CONFLICT(key) DO NOTHING").run();
  return db.prepare("UPDATE settings SET value = ? WHERE key = 'instagram_trava' AND value < ?").run(JSON.stringify(iso(Date.now() + MIN)), JSON.stringify(nowIso())).changes > 0;
}
const unlock = (db) => setSetting(db, 'instagram_trava', '');

const COMMENT = 'id,text,timestamp,username,from{id,username}';
async function syncComments(db, c, token, state, left) {
  const social = require('./engenharia-social');
  const out = { novos: 0, vistos: 0, anonimos: 0 };
  const start = Date.now();
  const since = sinceOf(c, state.posts_ok);
  const mine = (x) => x.username === c.username || String(x.from?.id) === c.user_id;
  const list = (await api(token, `${c.user_id}/media`, { params: { fields: 'id,permalink,timestamp,comments_count', limit: POSTS } })).data || [];
  const seen = state.posts || {};
  state.posts = Object.fromEntries(list.filter((m) => seen[m.id]).map((m) => [m.id, seen[m.id]]));
  // Só abre o post em que o número de comentários mudou; nos da última semana, confere de hora em hora mesmo sem mudar
  const due = list.filter((m) => {
    const [count, at] = seen[m.id] || [0, 0];
    return m.comments_count !== undefined && m.comments_count !== null ? Number(m.comments_count) !== count || (count > 0 && Date.now() - when(m.timestamp) < 7 * DAY && Date.now() - at > HOUR) : Date.now() - at > 10 * MIN;
  });
  let delivered = 0;
  const readPost = async (m) => {
    const rows = [];
    let after = null;
    for (let page = 0; page < 5; page++) {
      const r = await withFields(token, `${m.id}/comments`, { limit: 50, ...(after ? { after } : {}) }, `${COMMENT},replies{${COMMENT}}`, 'id,text,timestamp,username,replies{id,text,timestamp,username}');
      const data = r.data || [];
      rows.push(...data);
      after = r.paging?.cursors?.after;
      if (!r.paging?.next || !after || !data.length || when(data[data.length - 1].timestamp) < since) break;
    }
    delivered += rows.length;
    const flat = rows.flatMap((x) => [{ ...x, parent: null }, ...(x.replies?.data || []).map((y) => ({ ...y, parent: x.id }))]).filter((x) => when(x.timestamp) >= since).sort((a, b) => when(a.timestamp) - when(b.timestamp));
    for (const x of flat) {
      const em = iso(when(x.timestamp));
      const user = x.username || nameOf(x.from);
      if (mine(x)) {
        // Resposta nossa: vale para o comentário respondido
        const e = x.parent && db.prepare('SELECT id FROM ev_events WHERE ig_id = ?').get(String(x.parent));
        if (e && x.text) social.sawOurs(db, { canal: 'comentario', id: x.id, texto: x.text, em, eventId: e.id });
      } else if (user && x.text) {
        out.vistos++;
        try {
          const r = social.ingest(db, null, { id: x.id, comentario_id: x.id, tipo: 'comentario', usuario: user, ig_id: x.from?.id, texto: x.text, post: m.permalink, em }, { auto: true });
          if (r.registrado && r.etapa !== 'ignorado') out.novos++;
        } catch (e) {
          if (!e.status || e.status >= 500) throw e;
        }
      } else if (x.text) out.anonimos++;
    }
    state.posts[m.id] = [Number(m.comments_count) || rows.length, Date.now()];
  };
  let i = 0;
  while (i < due.length && left() > 0) {
    await Promise.all(due.slice(i, i + 4).map(readPost));
    i += 4;
  }
  const shown = due.slice(0, i).reduce((a, m) => a + (Number(m.comments_count) || 0), 0);
  // Há comentários na contagem e nenhum foi entregue: a tela explica o que conferir
  out.vazio = delivered ? 0 : shown || null;
  out.faltou = i < due.length;
  if (!out.faltou) state.posts_ok = start;
  return out;
}

async function syncDms(db, c, token, state, left) {
  const social = require('./engenharia-social');
  const out = { novos: 0 };
  const start = Date.now();
  const since = sinceOf(c, state.chats_ok);
  const list = ((await api(token, `${c.user_id}/conversations`, { params: { platform: 'instagram', limit: 50 } })).data || []).filter((x) => x.id);
  const seen = state.chats || {};
  const due = list.filter((x) => (x.updated_time ? when(x.updated_time) >= since && String(x.updated_time) !== seen[x.id] : true));
  state.chats = Object.fromEntries(list.filter((x) => seen[x.id]).map((x) => [x.id, seen[x.id]]));
  const me = (f) => String(f?.id) === c.user_id || (!!f?.username && f.username.toLowerCase() === c.username);
  for (const chat of due) {
    if (left() <= 0) {
      out.faltou = true;
      break;
    }
    const r = await withFields(token, encodeURIComponent(chat.id), {}, 'messages{id,created_time,from,to,message}', 'messages');
    const msgs = [];
    for (const m of (r.messages?.data || []).slice(0, 20)) {
      if (when(m.created_time) < since) continue;
      // A documentação garante só o código e a hora na lista; o texto pode exigir uma consulta por mensagem (até 2 por segundo)
      if (m.from) msgs.push(m);
      else {
        await wait(500);
        msgs.push(await api(token, encodeURIComponent(m.id), { params: { fields: 'id,created_time,from,to,message' } }));
      }
    }
    msgs.reverse().sort((a, b) => when(a.created_time) - when(b.created_time));
    for (const m of msgs) {
      const em = iso(when(m.created_time));
      const other = me(m.from) ? m.to?.data?.[0] : m.from;
      if (!other?.username && !other?.id) continue;
      if (!me(m.from)) {
        const x = social.receiveDm(db, { id: m.id, usuario: nameOf(other), ig_id: /^\d+$/.test(String(other.id)) ? String(other.id) : null, texto: m.message || NO_TEXT, em });
        if (x.registrado) out.novos++;
      } else if (m.message) {
        const p = db.prepare('SELECT id FROM ev_profiles WHERE ig_id = ? OR username = ? ORDER BY CASE WHEN ig_id = ? THEN 0 ELSE 1 END LIMIT 1').get(String(other.id), String(other.username || '').toLowerCase(), String(other.id));
        if (p) social.sawOurs(db, { canal: 'direct', id: m.id, texto: m.message, em, profileId: p.id });
      }
    }
    if (chat.updated_time) state.chats[chat.id] = String(chat.updated_time);
    await wait(500);
  }
  if (!out.faltou) state.chats_ok = start;
  return out;
}

/** Busca o que chegou. `budget` é o tempo que ela pode tomar; o que não couber continua na próxima. */
async function sync(db, { budget = 5000 } = {}) {
  const c = load(db);
  if (!connected(c) || c.broken) return { buscou: false, motivo: 'desconectado' };
  if (!require('./engenharia-social').settings(db).etapas.captura) return { buscou: false, motivo: 'captura_desligada' };
  if (c.pause_until && c.pause_until > nowIso()) return { buscou: false, motivo: 'esperar' };
  if (!lock(db)) return { buscou: false, motivo: 'em_andamento' };
  const start = Date.now();
  const left = () => budget - (Date.now() - start);
  const out = { buscou: true, comentarios: 0, dms: 0, faltou: false };
  const problems = {};
  const state = getSetting(db, 'instagram_busca') || {};
  const fields = {};
  const fail = (e, part) => {
    if (!(e instanceof MetaError)) throw e;
    if (e.kind === 'token') fields.broken = true;
    else if (e.kind === 'limite') fields.pause_until = iso(Date.now() + 30 * MIN);
    if (e.kind !== 'token') problems[e.kind === 'permissao' ? part : 'last'] = e.message;
  };
  try {
    const token = openSecret(c.token);
    if (!token) fields.broken = true; // a chave que protege os segredos do CRM mudou
    const stop = () => fields.broken || fields.pause_until;
    if (c.comentarios && !stop()) {
      try {
        const r = await syncComments(db, c, token, state, left);
        out.comentarios = r.novos;
        out.faltou = r.faltou;
        // Sem post para conferir desta vez, vale o que já se sabia
        problems.empty = r.vazio ?? (r.vistos ? 0 : c.problems?.empty || 0);
        if (r.anonimos) problems.posts = 'a Meta não informou quem comentou. Confira se a permissão instagram_manage_comments está na configuração do aplicativo.';
      } catch (e) {
        fail(e, 'posts');
      }
    }
    if (c.dms && !stop() && left() > 0) {
      try {
        const r = await syncDms(db, c, token, state, left);
        out.dms = r.novos;
        out.faltou = out.faltou || !!r.faltou;
      } catch (e) {
        fail(e, 'dms');
      }
    } else if (c.dms && c.problems?.dms) problems.dms = c.problems.dms;
  } finally {
    unlock(db);
    // Desconectou ou trocou de conta durante a busca: não grava por cima
    if (load(db).user_id === c.user_id && load(db).connected_at === c.connected_at) {
      setSetting(db, 'instagram_busca', state);
      patch(db, { ...fields, problems, synced_at: nowIso() });
      if (fields.broken) warn(db);
      else if (soon(c) && !c.warned) {
        patch(db, { warned: true });
        warn(db, { kind: 'instagram_prazo', level: 'warn', title: 'O acesso do Instagram está perto de vencer', body: `O código vence em ${day(c.expires_at)}. Gere outro no painel da Meta e troque no CRM para os comentários e as DMs não pararem.` });
      }
    }
  }
  return out;
}
function warn(db, text = { kind: 'instagram', level: 'danger', title: 'O Instagram foi desconectado', body: 'Os comentários e as DMs pararam de chegar no CRM. Gere um código novo no painel da Meta e conecte outra vez.' }) {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().map((u) => u.id);
  require('./notifications').notify(db, admins, { ...text, link: '#/engenharia/interacao', dedupe: true });
}
/** Chamada do relógio (busca 24 horas): só busca, e pula se a tela aberta acabou de buscar. Nulo: chave errada ou busca desligada. */
async function clock(db, key) {
  if (!relogio.accept(db, key)) return null;
  if (Date.now() - Date.parse(load(db).synced_at || 0) < 3 * MIN) return { ok: true, buscou: false };
  const r = await tick(db);
  return { ok: !!r, buscou: !!r?.buscou };
}
/** Botão "Buscar agora" e a tela aberta (`quieta`: só se a última já tem 2 minutos). */
async function syncNow(db, user, body = {}) {
  guard(user);
  const last = Date.parse(load(db).synced_at || 0);
  const r = body.quieta && Date.now() - last < 2 * MIN ? { buscou: false, motivo: 'recente' } : await sync(db, { budget: body.quieta ? 8000 : 20000 });
  return { ...r, instagram: status(db) };
}
/** Rotina de 5 minutos: nunca derruba as outras. */
async function tick(db) {
  try {
    return await sync(db);
  } catch (e) {
    console.error('Falha na busca do Instagram:', e.message);
    return null;
  }
}

/* ------------------------- Envio (só mensagem aprovada) ------------------------- */

/** Por onde a mensagem pode sair, conforme as regras da Meta, ou por que não pode. */
function route(db, m) {
  if (m.flow !== 'interacao' || !['direct', 'comentario'].includes(m.channel)) return { motivo: null };
  const e = m.event_id ? db.prepare('SELECT * FROM ev_events WHERE id = ?').get(m.event_id) : null;
  if (!e) return { motivo: 'Esta mensagem não está ligada a uma interação: envie pelo aplicativo.' };
  if (m.channel === 'comentario') return e.ig_id ? { path: `${e.ig_id}/replies`, body: { message: m.body } } : { motivo: 'Este comentário não veio do Instagram conectado: responda pelo aplicativo.' };
  const p = m.profile_id ? db.prepare('SELECT * FROM ev_profiles WHERE id = ?').get(m.profile_id) : null;
  const last = p && db.prepare(`SELECT MAX(em) AS em FROM (SELECT occurred_at AS em FROM ev_events WHERE profile_id = ? AND kind = 'dm' AND source = 'integracao'
    UNION ALL SELECT d.occurred_at AS em FROM ev_dms d JOIN ev_events x ON x.id = d.event_id WHERE x.profile_id = ?) t`).get(p.id, p.id)?.em;
  if (p?.ig_id && last && Date.now() - Date.parse(last) < DAY) return { path: `${load(db).user_id}/messages`, body: { recipient: { id: p.ig_id }, message: { text: m.body } }, ate: iso(Date.parse(last) + DAY) };
  if (e.kind === 'comentario' && e.ig_id) {
    const used = db.prepare("SELECT 1 FROM ev_messages WHERE event_id = ? AND channel = 'direct' AND sent_at IS NOT NULL").get(e.id);
    if (!used && Date.now() - Date.parse(e.occurred_at) < 7 * DAY) return { path: `${load(db).user_id}/messages`, body: { recipient: { comment_id: e.ig_id }, message: { text: m.body } }, ate: iso(Date.parse(e.occurred_at) + 7 * DAY) };
    return { motivo: used ? 'O Instagram só permite uma DM por comentário até a pessoa responder. Para insistir, use o aplicativo.' : 'O comentário tem mais de 7 dias: o Instagram só permite DM pelo aplicativo.' };
  }
  if (last) return { motivo: 'A última mensagem da pessoa tem mais de 24 horas: o Instagram só permite responder pelo aplicativo.' };
  return { motivo: 'Esta conversa não veio do Instagram conectado: responda pelo aplicativo.' };
}
/** O que o cartão da mensagem mostra. Nulo quando não há conexão ou a mensagem não é do Instagram conectado. */
function sendInfo(db, m) {
  if (m.sending_at) return { duvida: Date.now() - Date.parse(m.sending_at) >= MIN || !!m.send_error, enviando: true, erro: m.send_error };
  const c = load(db);
  if (!connected(c) || c.broken || m.flow !== 'interacao') return null;
  const r = route(db, m);
  return { pode: !!r.path, motivo: r.motivo || null, ate: r.ate || null, erro: m.send_error };
}
async function send(db, user, id) {
  guard(user);
  const social = require('./engenharia-social');
  const c = load(db);
  if (!connected(c) || c.broken) throw badRequest('Conecte o Instagram antes de enviar por aqui.');
  const m = db.prepare('SELECT * FROM ev_messages WHERE id = ?').get(Number(id));
  if (!m) throw notFound('Mensagem não encontrada.');
  if (m.status !== 'aprovada') throw conflict('Só a mensagem aprovada pode ser enviada. Atualize a tela.');
  const profile = m.profile_id ? db.prepare('SELECT * FROM ev_profiles WHERE id = ?').get(m.profile_id) : null;
  if (social.optedOut(db, { profile, contactId: m.contact_id })) throw badRequest('Esta pessoa pediu para sair. A mensagem não pode ser usada.');
  const r = route(db, m);
  if (!r.path) throw badRequest(r.motivo || 'Esta mensagem sai pelo aplicativo do Instagram.');
  const token = openSecret(c.token);
  if (!token) throw badRequest('O acesso guardado não pôde ser lido. Conecte o Instagram outra vez.');
  // Só um clique segue: o segundo encontra a mensagem em envio
  const now = nowIso();
  if (!db.prepare("UPDATE ev_messages SET sending_at = ?, send_error = NULL, updated_at = ? WHERE id = ? AND status = 'aprovada' AND sending_at IS NULL").run(now, now, m.id).changes) throw conflict('Esta mensagem já está sendo enviada.');
  let sent;
  try {
    sent = await api(token, r.path, { body: r.body, timeout: 20000 });
  } catch (e) {
    const err = e instanceof MetaError ? e : new MetaError('rede', 'Não foi possível falar com o Instagram.', { unsure: true });
    const text = err.unsure ? 'O Instagram não confirmou o envio. Abra a conversa e confira se a mensagem está lá antes de tentar de novo.' : err.message;
    db.prepare(`UPDATE ev_messages SET send_error = ?, ${err.unsure ? '' : 'sending_at = NULL, '}updated_at = ? WHERE id = ? AND status = 'aprovada'`).run(text, nowIso(), m.id);
    if (err.kind === 'token') {
      patch(db, { broken: true });
      warn(db);
    }
    throw new HttpError(err.unsure ? 502 : 400, text);
  }
  audit(db, user, 'ev_message', m.id, 'instagram_enviado', { canal: m.channel });
  return social.confirmSent(db, user, m.id, { ext: sent.message_id || sent.id, igId: sent.recipient_id });
}

module.exports = { connect, disconnect, saveOptions, status, view, sync, syncNow, tick, clock, sendInfo, send, reply };
