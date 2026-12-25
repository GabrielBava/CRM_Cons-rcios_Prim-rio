'use strict';
// Engenharia de Vendas › Instagram conectado: conectar, buscar comentários e DMs, enviar o que foi aprovado. A Meta é simulada; só dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { getSetting, setSetting } = require('../server/db');
const instagram = require('../server/services/instagram');
const { sha256 } = require('../server/util');

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const API = '/api/engenharia';
const TOKEN = `EAAB${'x'.repeat(180)}`;
const ME = { user_id: '17841400000000001', username: 'vero.teste', name: 'Vero Teste', followers_count: 120 };
const meta = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, '+0000');

let server;
let db;
let base;
const sessions = {};
const realFetch = globalThis.fetch;
/** Meta de mentira: posts, comentários, conversas e o que foi enviado. `fail` devolve o erro pedido na próxima chamada do caminho. */
const ig = { token: TOKEN, posts: [], comments: {}, chats: [], calls: [], sent: [], fail: null, flat: false, accounts: [{ id: ME.user_id, username: ME.username }], debug: { expires_at: 0, scopes: ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments'] } };
let seq = 0;
const person = (n) => ({ id: `99000000000${n}`, username: `pessoa${n}.t` });
const [ana1, bia2, caio3, davi4, eva5, fabi6, gil7] = [1, 2, 3, 4, 5, 6, 7].map(person);
const post = (id, comments) => (ig.posts.push({ id, permalink: `https://www.instagram.com/p/${id}/`, timestamp: meta(Date.now() - 2 * DAY) }), (ig.comments[id] = comments));
const comment = (from, text, ago = 10 * MIN, replies = []) => ({ id: `17900000${String(++seq).padStart(9, '0')}`, text, timestamp: meta(Date.now() - ago), username: from.username, from, ...(replies.length ? { replies: { data: replies } } : {}) });
const chat = (who) => ig.chats.find((c) => c.who.id === who.id) || (ig.chats.push({ id: `chat-${who.id}`, who, messages: [] }), ig.chats.at(-1));
/** Códigos de mensagem iguais nas primeiras 100 letras, como os de verdade. */
const mid = () => `${'aWdfZAG1f'.repeat(14)}${++seq}`;
const dm = (who, text, { ago = 5 * MIN, ours = false, id = mid() } = {}) => {
  chat(who).messages.unshift({ id, created_time: meta(Date.now() - ago), message: text, from: ours ? { id: ME.user_id, username: ME.username } : who, to: { data: [ours ? who : { id: ME.user_id, username: ME.username }] } });
  chat(who).updated = meta(Date.now() + ++seq * 1000);
  return id;
};

globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  if (u.host !== 'graph.facebook.com') return realFetch(url, opts);
  const path = u.pathname.replace('/v27.0', '');
  const q = Object.fromEntries(u.searchParams);
  const body = opts.body ? JSON.parse(opts.body) : null;
  ig.calls.push({ path, method: opts.method || 'GET', q, body });
  const reply = (status, data) => new Response(JSON.stringify(data), { status });
  const token = q.access_token || String(opts.headers?.Authorization || '').replace('Bearer ', '');
  if (ig.fail?.path.test(path)) {
    const { error, status = 400, network } = ig.fail;
    if (!ig.fail.stay) ig.fail = null;
    if (network) throw new TypeError('fetch failed');
    return reply(status, { error });
  }
  if (token !== ig.token) return reply(400, { error: { message: 'Invalid OAuth access token - Cannot parse access token', type: 'OAuthException', code: 190 } });
  if (path === '/debug_token') return ig.debug ? reply(200, { data: ig.debug }) : reply(400, { error: { message: '(#100) You must provide an app access token', code: 100 } });
  if (path === '/me/assigned_instagram_accounts') return reply(200, { data: ig.accounts });
  if (path === `/${ME.user_id}`) return reply(200, { id: ME.user_id, name: ME.name, followers_count: ME.followers_count });
  if (path === `/${ME.user_id}/media`) return reply(200, { data: ig.posts.map((p) => ({ ...p, comments_count: ig.comments[p.id].reduce((a, c) => a + 1 + (c.replies?.data.length || 0), 0) })) });
  if (path.endsWith('/comments')) return reply(200, { data: ig.hide ? [] : ig.comments[path.split('/')[1]], paging: {} });
  if (path === `/${ME.user_id}/conversations`) return reply(200, { data: ig.chats.map((c) => ({ id: c.id, updated_time: c.updated })) });
  if (path === `/${ME.user_id}/messages`) return (ig.sent.push(body), reply(200, { recipient_id: body.recipient.id || ig.who.id, message_id: `mid-${ig.sent.length}` }));
  if (path.endsWith('/replies')) return (ig.sent.push({ path, ...body }), reply(200, { id: `1791${ig.sent.length}` }));
  const c = ig.chats.find((x) => path === `/${x.id}`);
  if (c) return reply(200, { id: c.id, messages: { data: c.messages.map((m) => (ig.flat ? { id: m.id, created_time: m.created_time } : m)) } });
  const m = ig.chats.flatMap((x) => x.messages).find((x) => path === `/${x.id}`);
  return m ? reply(200, m) : reply(400, { error: { message: 'Unsupported get request', code: 100 } });
};

async function call(who, method, url, body) {
  const h = { 'X-Requested-With': 'crm' };
  if (sessions[who]) h.Cookie = sessions[who];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await realFetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null), cookie: res.headers.get('set-cookie') };
}
const ok = async (method, url, body) => {
  const r = await call('admin', method, API + url, body);
  assert.equal(r.status, 200, `${method} ${url}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const fails = async (status, re, method, url, body) => {
  const r = await call('admin', method, API + url, body);
  assert.equal(r.status, status, `${method} ${url}: ${JSON.stringify(r.data)}`);
  assert.match(JSON.stringify(r.data), re);
};
const one = (sql, ...a) => db.prepare(sql).get(...a);
const num = (sql, ...a) => Number(Object.values(one(sql, ...a))[0]);
const fetchIg = () => ok('POST', '/instagram/buscar', {});
const eventOf = async (who) => (await ok('GET', `/interacao?busca=${who.username}`)).rows[0];
const message = async (who, channel) => (await eventOf(who)).mensagens.find((m) => m.channel === channel);
const approve = (id) => ok('POST', `/mensagens/${id}/aprovar`, {});

before(async () => {
  const pgUrl = process.env.TEST_DATABASE_URL;
  if (pgUrl) {
    const tmp = require('../server/pg').openPg(pgUrl);
    tmp.execRaw(`DROP SCHEMA IF EXISTS ${tmp.schema} CASCADE`);
    tmp.close();
  }
  ({ server, db } = createApp({ dbFile: pgUrl || ':memory:' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  sessions.admin = (await call('admin', 'POST', '/api/setup', { name: 'Gabriel', email: 'admin@t.com', password: 'senha1234' })).cookie.split(';')[0];
  for (const role of ['gestor', 'consultor']) {
    await call('admin', 'POST', '/api/usuarios', { name: role, email: `${role}@t.com`, role, password: 'senha1234', modules: { add: ['engenharia'], remove: [] } });
    sessions[role] = (await call(role, 'POST', '/api/login', { email: `${role}@t.com`, password: 'senha1234' })).cookie?.split(';')[0];
  }
  await ok('POST', '/interacao/gatilhos', { name: 'Palavra CASA', kind: 'comentario', keywords: 'casa', public_reply: 'Te chamei no direct!', dm_body: 'Oi! Aqui é a Ana, assistente virtual da Vero. Para quando você pensa na {tema}?', front: 'imovel' });
  await ok('PUT', '/interacao/etapas', { resposta: true, triagem: true });
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

test('conectar: só o administrador, com o código conferido na Meta, guardado cifrado e nunca devolvido', async () => {
  for (const who of ['gestor', 'consultor']) {
    assert.equal((await call(who, 'GET', `${API}/instagram`)).status, 403);
    assert.equal((await call(who, 'POST', `${API}/instagram/conectar`, { token: TOKEN })).status, 403);
    assert.ok(!JSON.stringify((await call(who, 'GET', '/api/integracoes/painel')).data).includes('"instagram"'));
  }
  assert.deepEqual(await ok('GET', '/instagram'), { conectado: false });
  await fails(400, /Cole o código/, 'POST', '/instagram/conectar', {});
  await fails(400, /não parece ser o código/, 'POST', '/instagram/conectar', { token: 'curto' });
  await fails(400, /não aceitou este código/, 'POST', '/instagram/conectar', { token: 'z'.repeat(60) });
  await fails(400, /login antigo do Instagram/, 'POST', '/instagram/conectar', { token: `IGAA${'x'.repeat(60)}` });
  ig.fail = { path: /assigned_instagram_accounts$/, error: { message: '(#100) Tried accessing nonexisting field (assigned_instagram_accounts) on node type (User)', code: 100 } };
  await fails(400, /outro tipo de acesso.*login unificado/, 'POST', '/instagram/conectar', { token: TOKEN });
  const own = ig.accounts;
  ig.accounts = [];
  await fails(400, /nenhuma conta do Instagram/, 'POST', '/instagram/conectar', { token: TOKEN });
  // Mais de uma conta no mesmo código: pergunta antes, e nada fica conectado
  ig.accounts = [{ id: '17841400000000009', username: 'outra.teste' }, ...own];
  const ask = await ok('POST', '/instagram/conectar', { token: TOKEN });
  assert.deepEqual([ask.conectado, ask.escolher], [false, [{ id: '17841400000000009', usuario: 'outra.teste' }, { id: ME.user_id, usuario: 'vero.teste' }]]);
  assert.equal((await ok('GET', '/instagram')).conectado, false);
  const card = async () => (await call('admin', 'GET', '/api/integracoes/painel')).data.groups.flatMap((g) => g.cards).find((c) => c.key === 'instagram');
  assert.equal((await card()).status, 'disponivel');

  // A captura liga junto; as outras etapas ficam como estavam
  const st = await ok('POST', '/instagram/conectar', { token: ` ${TOKEN}\n`, conta: ME.user_id });
  ig.accounts = own;
  assert.deepEqual([st.conectado, st.captura, st.conta.usuario, st.conta.seguidores, st.comentarios, st.dms, st.vence, st.avisos], [true, true, 'vero.teste', 120, true, true, null, []]);
  const i = await ok('GET', '/interacao');
  assert.deepEqual(i.etapas.map((e) => e.ligada), [true, true, true, false]);
  assert.equal(i.instagram.conectado, true);
  assert.deepEqual([(await card()).status, (await card()).label], ['ativo', 'Conectado · @vero.teste']);
  assert.ok(!JSON.stringify([st, i, await card()]).includes(TOKEN));
  assert.ok(!db.prepare('SELECT value FROM settings').all().some((r) => String(r.value).includes(TOKEN)), 'o código não fica legível no banco');
  assert.match((await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P3').motor, /Instagram conectado \(@vero\.teste\)/);
});

test('comentários: entram com o gatilho, sem repetir, sem os nossos, e o registrado à mão não duplica', async () => {
  await ok('POST', '/interacao/eventos', { tipo: 'comentario', usuario: bia2.username, texto: 'Quanto fica a parcela?' });
  const old = comment(davi4, 'casa', 9 * DAY);
  post('POSTA', [comment(ana1, 'CASA'), comment(bia2, 'Quanto fica a parcela?', 20 * MIN), comment({ id: ME.user_id, username: ME.username }, 'Obrigado a todos'), comment(caio3, '👏👏', 30 * MIN, [comment(gil7, 'Também quero saber da casa', 25 * MIN)]), old]);
  post('POSTB', []);
  const r = await fetchIg();
  assert.deepEqual([r.buscou, r.comentarios, r.dms, r.faltou], [true, 2, 0, false]);
  assert.equal(num('SELECT COUNT(*) FROM ev_events'), 4, 'Ana, Bia (já registrada), Caio (ruído) e Gil');
  assert.equal(num("SELECT COUNT(*) FROM ev_events WHERE username IN ('vero.teste', ?)", davi4.username), 0, 'os nossos e os de mais de 7 dias ficam fora');
  const e = await eventOf(ana1);
  assert.deepEqual([e.etapa, e.gatilho, e.post, e.mensagens.map((m) => m.channel).sort()], ['novo', 'Palavra CASA', 'https://www.instagram.com/p/POSTA/', ['comentario', 'direct']]);
  assert.equal(one('SELECT ig_id FROM ev_profiles WHERE username = ?', ana1.username).ig_id, ana1.id);
  assert.deepEqual({ ...one('SELECT source, ig_id FROM ev_events WHERE username = ?', bia2.username) }, { source: 'integracao', ig_id: ig.comments.POSTA[1].id });
  // Sem novidade, nem abre os posts
  ig.calls.length = 0;
  assert.equal((await fetchIg()).comentarios, 0);
  assert.equal(ig.calls.filter((c) => c.path.endsWith('/comments')).length, 0);
  assert.equal(num('SELECT COUNT(*) FROM ev_events'), 4);
});

test('enviar: só o aprovado, uma vez, pela resposta pública e por uma DM por comentário', async () => {
  const pub = await message(ana1, 'comentario');
  const priv = await message(ana1, 'direct');
  await fails(409, /Só a mensagem aprovada/, 'POST', `/mensagens/${priv.id}/enviar`, {});
  assert.equal(ig.sent.length, 0);
  assert.equal((await approve(pub.id)).envio.pode, true);
  await approve(priv.id);
  ig.who = ana1;
  assert.equal((await ok('POST', `/mensagens/${pub.id}/enviar`, {})).status, 'enviada');
  // Dois cliques ao mesmo tempo: só um sai
  const twice = await Promise.all([call('admin', 'POST', `${API}/mensagens/${priv.id}/enviar`, {}), call('admin', 'POST', `${API}/mensagens/${priv.id}/enviar`, {})]);
  assert.deepEqual(twice.map((x) => x.status).sort(), [200, 409]);
  const id = ig.comments.POSTA[0].id;
  assert.deepEqual(ig.sent, [{ path: `/${id}/replies`, message: 'Te chamei no direct!' }, { recipient: { comment_id: id }, message: { text: priv.body } }]);
  const e = await eventOf(ana1);
  assert.equal(e.etapa, 'respondido');
  // A segunda DM só depois que a pessoa responder
  await ok('POST', `/interacao/eventos/${e.id}/responder`, { canal: 'direct', persona: 'pessoa', texto: 'Conseguiu ver a mensagem?' });
  const extra = (await eventOf(ana1)).mensagens.find((m) => m.status === 'rascunho');
  assert.match((await approve(extra.id)).envio.motivo, /só permite uma DM por comentário/);
  await fails(400, /uma DM por comentário/, 'POST', `/mensagens/${extra.id}/enviar`, {});
  // A busca vê a nossa resposta pública e não cria outra
  ig.comments.POSTA[0].replies = { data: [{ ...comment({ id: ME.user_id, username: ME.username }, 'Te chamei no direct!', 0), id: '17911' }] };
  const before = num('SELECT COUNT(*) FROM ev_messages');
  await fetchIg();
  assert.equal(num('SELECT COUNT(*) FROM ev_messages'), before);
  // Quem comentou há mais de 7 dias não pode receber DM por aqui
  db.prepare('UPDATE ev_events SET occurred_at = ? WHERE username = ?').run(new Date(Date.now() - 8 * DAY).toISOString(), bia2.username);
  const b = await eventOf(bia2);
  await ok('POST', `/interacao/eventos/${b.id}/responder`, { canal: 'direct', persona: 'pessoa', texto: 'Oi! Posso te ajudar?' });
  assert.match((await approve((await message(bia2, 'direct')).id)).envio.motivo, /mais de 7 dias/);
});

test('DMs: a resposta continua a mesma conversa, fica esperando a nossa e sai dentro das 24 horas', async () => {
  dm(ana1, (await message(ana1, 'direct')).body, { ago: 8 * MIN, ours: true, id: 'mid-2' });
  dm(ana1, 'Para o ano que vem', { ago: 0 });
  dm(ana1, 'Quanto fica a parcela?', { ago: 0 });
  assert.equal((await fetchIg()).dms, 2);
  const e = await eventOf(ana1);
  assert.equal(num('SELECT COUNT(*) FROM ev_events WHERE username = ?', ana1.username), 1, 'não vira outra interação');
  assert.deepEqual([e.etapa, e.sinal, e.chegaram.map((d) => d.texto), e.atrasado], ['em_triagem', 'quente', ['Para o ano que vem', 'Quanto fica a parcela?'], false]);
  const sent = e.mensagens.find((m) => m.channel === 'direct' && m.sent_at);
  assert.deepEqual([sent.status, sent.reply_body, sent.reply_ref, sent.outcome], ['enviada', 'Para o ano que vem', true, null], 'a resposta fica anotada; o resultado, quem diz é uma pessoa');
  // Passados 15 minutos sem a nossa resposta, avisa na tela e no Radar
  db.prepare('UPDATE ev_events SET waiting_since = ? WHERE id = ?').run(new Date(Date.now() - 20 * MIN).toISOString(), e.id);
  assert.equal((await eventOf(ana1)).atrasado, true);
  const row = (await ok('GET', `/radar?busca=${ana1.username}`)).rows[0];
  assert.deepEqual([row.dm.n, row.dm.retornos, row.publicas, row.cor], [1, 2, 1, 'vermelho']);
  // Agora que ela falou, o rascunho que esperava pode sair, como DM comum
  const extra = e.mensagens.find((m) => m.status === 'aprovada');
  assert.equal(extra.envio.pode, true);
  await ok('POST', `/mensagens/${extra.id}/enviar`, {});
  assert.deepEqual(ig.sent.at(-1), { recipient: { id: ana1.id }, message: { text: 'Conseguiu ver a mensagem?' } });
  assert.equal((await eventOf(ana1)).atrasado, false);
  assert.deepEqual([(await fetchIg()).dms, num('SELECT COUNT(*) FROM ev_dms')], [0, 2]);
  // Classificar usa o texto que chegou
  const done = await ok('POST', `/mensagens/${sent.id}/resposta`, { desfecho: 'interesse' });
  assert.deepEqual([done.status, done.reply_body], ['respondida', 'Para o ano que vem']);
  assert.equal((await eventOf(ana1)).etapa, 'qualificado');
});

test('DMs: conversa nova entra com o texto buscado mensagem a mensagem; depois de 24 horas, só pelo aplicativo', async () => {
  ig.flat = true;
  dm(eva5, 'Oi', { ago: 2 * MIN });
  dm(eva5, '', { ago: 1 * MIN });
  assert.equal((await fetchIg()).dms, 2);
  ig.flat = false;
  const e = await eventOf(eva5);
  assert.deepEqual([e.kind, e.etapa, e.texto], ['dm', 'novo', 'Oi']);
  assert.match(e.chegaram[0].texto, /Enviou foto, vídeo/);
  await ok('POST', `/interacao/eventos/${e.id}/responder`, { canal: 'direct', persona: 'pessoa', texto: 'Oi! Como posso ajudar?' });
  const m = await message(eva5, 'direct');
  assert.equal((await approve(m.id)).envio.pode, true);
  const old = new Date(Date.now() - 25 * HOUR).toISOString();
  db.prepare('UPDATE ev_events SET occurred_at = ? WHERE id = ?').run(old, e.id);
  db.prepare('UPDATE ev_dms SET occurred_at = ? WHERE event_id = ?').run(old, e.id);
  await fails(400, /mais de 24 horas/, 'POST', `/mensagens/${m.id}/enviar`, {});
});

test('aplicativo: o que foi respondido por lá é reconhecido, e o rascunho que sobrou sai da fila', async () => {
  // O texto aprovado aqui, enviado pelo aplicativo
  dm(eva5, 'Oi!  Como posso ajudar?', { ours: true, ago: -1000 });
  // E outro escrito direto lá, para quem ainda tinha rascunho
  ig.comments.POSTB.push(comment(fabi6, 'casa', 3 * MIN));
  await fetchIg();
  assert.equal((await eventOf(fabi6)).mensagens.length, 2);
  dm(fabi6, 'Oi, Fabi! Aqui é o Gabriel, me conta mais.', { ours: true, ago: -1000 });
  await fetchIg();
  assert.deepEqual([(await message(eva5, 'direct')).status, (await eventOf(eva5)).etapa], ['enviada', 'respondido']);
  const e = await eventOf(fabi6);
  assert.equal(e.etapa, 'respondido');
  assert.deepEqual(e.mensagens.map((m) => [m.channel, m.status, m.agent]).sort(), [['comentario', 'rascunho', 'P3'], ['direct', 'enviada', 'equipe'], ['direct', 'recusada', 'P3']]);
  const total = num('SELECT COUNT(*) FROM ev_messages');
  setSetting(db, 'instagram_busca', {});
  await fetchIg();
  assert.equal(num('SELECT COUNT(*) FROM ev_messages'), total, 'refazer a busca do zero não repete nada');
});

test('Caçador: a DM aprovada e enviada pelo aplicativo conta sozinha, e a resposta continua sendo resultado dele', async () => {
  const frio = person(8);
  await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: [{ id: 'g1', ownerUsername: frio.username, text: 'Quanto custa a parcela do carro?', postUrl: 'https://www.instagram.com/p/OUTRO1/' }] });
  const p = (await ok('GET', `/garimpo/pessoas?busca=${frio.username}`)).rows[0];
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [p.id], acao: 'separar' });
  await ok('POST', '/garimpo/pessoas/fila', { ids: [p.id] });
  const m = (await ok('GET', '/outbound')).rows.find((x) => x.pessoa.username === frio.username);
  assert.equal((await approve(m.id)).envio, null, 'contato frio não tem botão de enviar');
  await fails(400, /aplicativo/, 'POST', `/mensagens/${m.id}/enviar`, {});
  dm(frio, m.body, { ours: true, ago: -1000 });
  await fetchIg();
  assert.equal(one('SELECT status FROM ev_messages WHERE id = ?', m.id).status, 'enviada');
  assert.equal(one('SELECT status FROM ev_profiles WHERE id = ?', p.id).status, 'abordado');
  dm(frio, 'Oi, quero sim', { ago: -2000 });
  await fetchIg();
  assert.deepEqual({ ...one('SELECT status, source FROM ev_profiles WHERE id = ?', p.id) }, { status: 'respondeu', source: 'garimpo' });
  assert.equal(one('SELECT reply_body FROM ev_messages WHERE id = ?', m.id).reply_body, 'Oi, quero sim');
});

test('envio sem confirmação: não manda duas vezes, e a busca resolve quando a mensagem aparece', async () => {
  const g = await eventOf(gil7);
  const m = g.mensagens.find((x) => x.channel === 'direct');
  await approve(m.id);
  ig.fail = { path: /messages$/, network: true };
  await fails(502, /não confirmou o envio/, 'POST', `/mensagens/${m.id}/enviar`, {});
  assert.deepEqual([(await message(gil7, 'direct')).envio.enviando, (await message(gil7, 'direct')).envio.duvida], [true, true]);
  await fails(409, /já está sendo enviada/, 'POST', `/mensagens/${m.id}/enviar`, {});
  await fails(409, /Confira antes/, 'POST', `/mensagens/${m.id}/editar`, { body: 'Outro texto?' });
  await fails(409, /Espere um minuto/, 'POST', `/mensagens/${m.id}/nao_saiu`, {});
  dm(gil7, m.body, { ours: true, ago: -1000 });
  await fetchIg();
  assert.equal((await message(gil7, 'direct')).status, 'enviada');
  // Quando a Meta recusa, a mensagem volta para a fila com o motivo
  const pub = g.mensagens.find((x) => x.channel === 'comentario');
  await approve(pub.id);
  ig.fail = { path: /replies$/, error: { message: '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.', code: 200 } };
  await fails(400, /Permitir acesso às mensagens/, 'POST', `/mensagens/${pub.id}/enviar`, {});
  const again = await message(gil7, 'comentario');
  assert.deepEqual([again.status, again.envio.pode], ['aprovada', true]);
  assert.match(again.envio.erro, /Ferramentas conectadas/);
  assert.equal((await ok('POST', `/mensagens/${pub.id}/enviar`, {})).status, 'enviada');
});

test('enviar agora: o que a pessoa escreve e assina sai na hora; o da Ana espera aprovação', async () => {
  const [hugo, iris, joao] = [11, 12, 13].map(person);
  ig.comments.POSTB.push(comment(hugo, 'casa', 3 * MIN));
  dm(iris, 'Oi, vocês atendem em Canoas?', { ago: 2 * MIN });
  dm(joao, 'Oi', { ago: 2 * MIN });
  await fetchIg();
  const id = (await eventOf(hugo)).id;
  const url = `/interacao/eventos/${id}/enviar`;
  const can = (await ok('GET', `/interacao/eventos/${id}`)).envio;
  assert.deepEqual([can.direct.pode, can.comentario.pode], [true, true]);
  const state = () => [ig.sent.length, num('SELECT COUNT(*) FROM ev_messages')];
  const start = state();
  // Nada fica guardado quando não pode sair
  await fails(400, /passa pela aprovação/, 'POST', url, { canal: 'direct', persona: 'ana', texto: 'Oi! Tudo bem?' });
  await fails(400, /no máximo uma pergunta/, 'POST', url, { canal: 'direct', texto: 'Oi! Tudo bem? Quer ajuda?' });
  await fails(400, /Não prometa contemplação/, 'POST', url, { canal: 'direct', texto: 'Contemplação garantida!' });
  await fails(400, /Escreva a mensagem/, 'POST', url, { canal: 'direct', texto: ' ' });
  assert.equal((await call('consultor', 'POST', API + url, { canal: 'direct', texto: 'Oi!' })).status, 403);
  assert.deepEqual(state(), start);
  // Resposta pública: sai, tira da fila só o rascunho da Ana no mesmo canal, e o clique repetido não manda de novo
  assert.deepEqual(await ok('POST', url, { canal: 'comentario', texto: 'Oi, Hugo! Te respondo por aqui.' }), { enviada: true });
  assert.deepEqual(ig.sent.at(-1), { path: `/${ig.comments.POSTB.at(-1).id}/replies`, message: 'Oi, Hugo! Te respondo por aqui.' });
  await fails(409, /acabou de escrever esta mesma resposta/, 'POST', url, { canal: 'comentario', texto: 'Oi, Hugo! Te respondo por aqui.' });
  assert.deepEqual(state(), [start[0] + 1, start[1] + 1]);
  const list = async (who) => (await eventOf(who)).mensagens.map((m) => [m.channel, m.persona, m.status]).sort();
  assert.deepEqual(await list(hugo), [['comentario', 'ana', 'recusada'], ['comentario', 'pessoa', 'enviada'], ['direct', 'ana', 'rascunho']]);
  // DM a quem comentou: uma só. Quem assina é uma pessoa, então pode dizer que é
  ig.who = hugo;
  assert.deepEqual(await ok('POST', url, { canal: 'direct', texto: 'Aqui é o Gabriel, não sou robô. Posso te ajudar?' }), { enviada: true });
  await fails(400, /só permite uma DM por comentário/, 'POST', url, { canal: 'direct', texto: 'Viu a minha mensagem?' });
  assert.deepEqual((await list(hugo)).filter(([c]) => c === 'direct'), [['direct', 'ana', 'recusada'], ['direct', 'pessoa', 'enviada']]);
  assert.match((await ok('GET', `/interacao/eventos/${id}`)).envio.direct.motivo, /uma DM por comentário/);
  // O Instagram recusou: a resposta fica no cartão com o motivo, pronta para tentar de novo
  const i = (await eventOf(iris)).id;
  ig.fail = { path: /messages$/, error: { message: '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.', code: 200 } };
  const no = await ok('POST', `/interacao/eventos/${i}/enviar`, { canal: 'direct', texto: 'Oi! Atendemos sim.' });
  assert.deepEqual([no.enviada, /Permitir acesso às mensagens/.test(no.erro)], [false, true]);
  const kept = await message(iris, 'direct');
  assert.deepEqual([kept.status, kept.envio.pode], ['aprovada', true]);
  assert.equal((await ok('POST', `/mensagens/${kept.id}/enviar`, {})).status, 'enviada');
  // Sem confirmação: não repete, espera alguém conferir
  const j = (await eventOf(joao)).id;
  ig.fail = { path: /messages$/, network: true };
  assert.equal((await ok('POST', `/interacao/eventos/${j}/enviar`, { canal: 'direct', texto: 'Oi, João! Como posso ajudar?' })).enviada, false);
  assert.equal((await message(joao, 'direct')).envio.duvida, true);
  await fails(409, /mesma resposta/, 'POST', `/interacao/eventos/${j}/enviar`, { canal: 'direct', texto: 'Oi, João! Como posso ajudar?' });
  // Depois de 24 horas, só pelo aplicativo
  const old = new Date(Date.now() - 25 * HOUR).toISOString();
  db.prepare('UPDATE ev_events SET occurred_at = ? WHERE id = ?').run(old, i);
  db.prepare('UPDATE ev_dms SET occurred_at = ? WHERE event_id = ?').run(old, i);
  await fails(400, /mais de 24 horas/, 'POST', `/interacao/eventos/${i}/enviar`, { canal: 'direct', texto: 'Conseguiu ver?' });
});

test('pediu para sair e dados apagados: não volta, nem com outro @', async () => {
  const e = await eventOf(fabi6);
  await ok('POST', `/interacao/eventos/${e.id}/sair`, {});
  dm(fabi6, 'Mudei de ideia');
  ig.comments.POSTB.push(comment(fabi6, 'casa de novo', 1 * MIN));
  const before = num('SELECT COUNT(*) FROM ev_events');
  await fetchIg();
  assert.deepEqual([num('SELECT COUNT(*) FROM ev_events'), num('SELECT COUNT(*) FROM ev_dms WHERE event_id = ?', e.id)], [before, 0]);
  const p = one('SELECT id FROM ev_profiles WHERE username = ?', ana1.username);
  await ok('DELETE', `/garimpo/pessoas/${p.id}`);
  assert.equal(num('SELECT COUNT(*) FROM ev_dms d JOIN ev_events x ON x.id = d.event_id WHERE x.profile_id = ?', p.id), 0);
  assert.ok(!one('SELECT ig_id FROM ev_profiles WHERE id = ?', p.id).ig_id.includes(ana1.id));
  ig.comments.POSTB.push(comment({ ...ana1, username: 'ana.nova.t' }, 'casa', 1 * MIN));
  await fetchIg();
  assert.equal(num("SELECT COUNT(*) FROM ev_events WHERE username = 'ana.nova.t'"), 0);
  // Quem só trocou de @ continua a mesma pessoa
  ig.comments.POSTB.push(comment({ ...bia2, username: 'bia.nova.t' }, 'Quero a casa', 1 * MIN));
  await fetchIg();
  assert.equal(num("SELECT COUNT(*) FROM ev_profiles WHERE username IN ('bia.nova.t', ?)", bia2.username), 1);
});

test('avisos: permissão que falta, comentários que a Meta não entrega, limite e acesso encerrado', async () => {
  ig.fail = { path: /conversations$/, error: { message: '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.', code: 200 } };
  assert.match((await fetchIg()).instagram.avisos.join(), /^DMs: .*Permitir acesso às mensagens/);
  assert.deepEqual((await fetchIg()).instagram.avisos, []);
  ig.hide = true;
  ig.comments.POSTB.push(comment(davi4, 'Como funciona?', 1 * MIN));
  assert.match((await fetchIg()).instagram.avisos.join(), /modo de desenvolvimento/);
  assert.match((await fetchIg()).instagram.avisos.join(), /modo de desenvolvimento/, 'o aviso não some só porque nada mudou');
  ig.hide = false;
  ig.comments.POSTB.push(comment(davi4, 'Vale a pena?', 1 * MIN));
  const r = await fetchIg();
  assert.deepEqual([r.instagram.avisos, r.comentarios], [[], 2]);

  ig.fail = { path: /media$/, status: 429, error: { message: 'Application request limit reached', code: 4 } };
  assert.ok((await fetchIg()).instagram.esperando_ate);
  assert.deepEqual([(await fetchIg()).buscou, (await fetchIg()).motivo], [false, 'esperar']);
  setSetting(db, 'instagram', { ...getSetting(db, 'instagram'), pause_until: null });

  // Código com data para vencer: avisa uma semana antes, uma vez só
  ig.debug = { expires_at: Math.round((Date.now() + 60 * DAY) / 1000), scopes: ['instagram_basic', 'instagram_manage_messages'] };
  const st = await ok('POST', '/instagram/conectar', { token: TOKEN });
  assert.ok(Math.abs(Date.parse(st.vence) - (Date.now() + 60 * DAY)) < HOUR);
  assert.match(st.avisos.join(), /^Comentários: .*sem a permissão instagram_manage_comments/);
  assert.equal(num("SELECT COUNT(*) FROM notifications WHERE kind = 'instagram_prazo'"), 0);
  setSetting(db, 'instagram', { ...getSetting(db, 'instagram'), expires_at: new Date(Date.now() + 5 * DAY).toISOString() });
  assert.match((await fetchIg()).instagram.avisos.join(), /vence em \d\d\/\d\d\/\d{4}/);
  await fetchIg();
  assert.equal(num("SELECT COUNT(*) FROM notifications WHERE kind = 'instagram_prazo'"), 1);
  // A Meta pode não informar a validade: conecta do mesmo jeito
  ig.debug = null;
  assert.equal('vence' in (await ok('POST', '/instagram/conectar', { token: TOKEN })), false);

  ig.token = 'revogado';
  assert.equal((await fetchIg()).instagram.reconectar, true);
  assert.equal((await fetchIg()).motivo, 'desconectado');
  assert.equal(num("SELECT COUNT(*) FROM notifications WHERE kind = 'instagram'"), 1);
  assert.match((await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P3').motor, /perdeu a conexão/);
  ig.token = TOKEN;
  const since = getSetting(db, 'instagram').since;
  assert.equal((await ok('POST', '/instagram/conectar', { token: TOKEN })).reconectar, false);
  assert.equal(getSetting(db, 'instagram').since, since, 'a mesma conta continua de onde parou');
});

test('busca 24 horas: só com a chave do relógio, só busca, e não repete o que a tela acabou de fazer', async () => {
  const call24 = async (key) => {
    const r = await realFetch(`${base}/api/rotinas/instagram`, { headers: key ? { 'x-crm-rotina': key } : {} });
    return [r.status, await r.json()];
  };
  assert.equal((await call24('chave-de-teste'))[0], 401, 'desligada: ninguém entra');
  setSetting(db, 'instagram_relogio', { hash: sha256('chave-de-teste'), desde: new Date().toISOString() });
  assert.equal((await call24())[0], 401);
  assert.equal((await call24('outra'))[0], 401);
  assert.equal(getSetting(db, 'instagram_relogio').ultima, undefined);
  const late = person(14);
  const before = getSetting(db, 'instagram').synced_at;
  dm(late, 'Oi, vi vocês agora de noite', { ago: MIN });
  setSetting(db, 'instagram', { ...getSetting(db, 'instagram'), synced_at: new Date(Date.now() - 10 * MIN).toISOString() });
  ig.calls.length = 0;
  assert.deepEqual(await call24('chave-de-teste'), [200, { ok: true, buscou: true }]);
  assert.ok(ig.calls.length > 0 && ig.calls.every((c) => c.method === 'GET'), 'só busca, nunca envia');
  assert.equal((await eventOf(late)).texto, 'Oi, vi vocês agora de noite');
  assert.ok(getSetting(db, 'instagram_relogio').ultima);
  // Acabou de buscar: só dá sinal
  ig.calls.length = 0;
  assert.deepEqual(await call24('chave-de-teste'), [200, { ok: true, buscou: false }]);
  assert.equal(ig.calls.length, 0);
  setSetting(db, 'instagram', { ...getSetting(db, 'instagram'), synced_at: before });
  // Ligar pela tela: só o administrador, só no CRM publicado
  assert.equal((await call('consultor', 'PATCH', `${API}/instagram`, { sempre: true })).status, 403);
  const st = await ok('GET', '/instagram');
  if (!db.isPostgres) {
    assert.equal(st.sempre, null, 'no servidor fixo a opção não aparece');
    await fails(400, /já roda sozinha/, 'PATCH', '/instagram', { sempre: true });
  } else {
    assert.deepEqual([st.sempre.ligado, st.sempre.parado], [true, false]);
    await fails(400, /endereço publicado/, 'PATCH', '/instagram', { sempre: true });
    setSetting(db, 'instagram_relogio', { ...getSetting(db, 'instagram_relogio'), ultima: new Date(Date.now() - HOUR).toISOString() });
    assert.match((await ok('GET', '/instagram')).avisos.join(' '), /24 horas parou de dar sinal/);
    const url = process.env.PUBLIC_URL;
    process.env.PUBLIC_URL = 'https://crm.teste.local';
    await fails(400, /pg_cron em Integrations/, 'PATCH', '/instagram', { sempre: true });
    if (url === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = url;
    await ok('PATCH', '/instagram', { sempre: false });
    assert.equal((await call24('chave-de-teste'))[0], 401);
    setSetting(db, 'instagram_relogio', { hash: sha256('chave-de-teste') });
  }
});

test('rotina, opções e desconectar', async () => {
  await ok('PUT', '/interacao/etapas', { captura: false });
  assert.equal((await fetchIg()).motivo, 'captura_desligada');
  await ok('PUT', '/interacao/etapas', { captura: true });
  await ok('PATCH', '/instagram', { dms: false });
  ig.calls.length = 0;
  const quiet = await ok('POST', '/instagram/buscar', { quieta: true });
  assert.equal(quiet.buscou, true);
  assert.equal((await ok('POST', '/instagram/buscar', { quieta: true })).motivo, 'recente');
  assert.ok(!ig.calls.some((c) => c.path.endsWith('/conversations')));
  // Um erro qualquer não derruba a rotina de 5 minutos, e a trava é solta
  ig.fail = { path: /media$/, network: true };
  assert.equal((await instagram.tick(db)).buscou, true);
  assert.equal((await Promise.all([instagram.sync(db), instagram.sync(db)])).filter((r) => r.buscou).length, 1, 'uma busca por vez');
  assert.ok(ig.calls.every((c) => c.method === 'GET'), 'buscar nunca envia nada');
  const st = await ok('POST', '/instagram/desconectar', {});
  assert.deepEqual(st, { conectado: false });
  assert.equal(getSetting(db, 'instagram').token, undefined);
  assert.equal(getSetting(db, 'instagram_relogio').hash, undefined, 'desconectar desliga a busca 24 horas');
  assert.equal((await instagram.tick(db)).motivo, 'desconectado');
  await fails(400, /Conecte o Instagram/, 'POST', `/mensagens/${(await message(davi4, 'direct'))?.id || 1}/enviar`, {});
  const last = one('SELECT MAX(id) AS id FROM ev_events').id;
  assert.equal((await ok('GET', `/interacao/eventos/${last}`)).envio.direct, null, 'sem conexão, a tela não oferece o envio');
  await fails(400, /Conecte o Instagram/, 'POST', `/interacao/eventos/${last}/enviar`, { canal: 'direct', texto: 'Oi!' });
});
