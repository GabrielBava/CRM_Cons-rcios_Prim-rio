'use strict';
// Engenharia de Vendas: Radar de Leads, Garimpo Social, Interação do Perfil e Caçador Outbound. Só dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { ROLE_MODULES } = require('../server/permissions');
const { windowOf } = require('../server/services/engenharia-social');
const R = require('../server/services/engenharia-regras');

let server;
let db;
let base;
const sessions = {};
const ids = {};
const API = '/api/engenharia';
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const HOUR = 60;

async function call(who, method, url, body, headers = {}) {
  const h = { 'X-Requested-With': 'crm', ...headers };
  if (sessions[who]) h.Cookie = sessions[who];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, cookie: res.headers.get('set-cookie') };
}
const ok = async (method, url, body) => {
  const r = await call('admin', method, url.startsWith('/api') ? url : API + url, body);
  assert.equal(r.status, 200, `${method} ${url}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const fails = async (status, re, method, url, body) => {
  const r = await call('admin', method, API + url, body);
  assert.equal(r.status, status, `${method} ${url}: ${JSON.stringify(r.data)}`);
  assert.match(JSON.stringify(r.data), re);
};
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const num = (sql, ...a) => Number(Object.values(one(sql, ...a))[0]);

let seq = 0;
const contact = (name, { origin = 'site', created = ago(10 * 24 * HOUR), whatsapp = null, relationship = 'lead' } = {}) => run(
  "INSERT INTO contacts (code, uid, kind, name, relationship, origin, whatsapp, whatsapp_norm, created_at, updated_at) VALUES (?, ?, 'PF', ?, ?, ?, ?, ?, ?, ?)",
  `RS-${++seq}`, `rs-uid-${seq}`, name, relationship, origin, whatsapp, whatsapp, created, created);
const activity = (contactId, type, min, extra = {}) => run('INSERT INTO activities (contact_id, type, channel, direction, result, notes, occurred_at, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  contactId, type, extra.channel ?? null, extra.direction ?? null, extra.result ?? null, extra.notes ?? null, ago(min), extra.user ?? ids.gabriel, ago(min));
const radar = async (q = '') => ok('GET', `/radar${q}`);
const rowOf = async (name, q = '') => (await radar(q || `?busca=${encodeURIComponent(name)}`)).rows.find((r) => r.nome === name);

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
  ids.gabriel = Number(one('SELECT id FROM users LIMIT 1').id);
  for (const role of Object.keys(ROLE_MODULES).filter((r) => r !== 'admin')) {
    await call('admin', 'POST', '/api/usuarios', { name: role, email: `${role}@t.com`, role, password: 'senha1234', modules: { add: ['engenharia'], remove: [] } });
    sessions[role] = (await call(role, 'POST', '/api/login', { email: `${role}@t.com`, password: 'senha1234' })).cookie.split(';')[0];
  }
});
after(() => server.close());

test('regras: a saudação fica certa com e sem nome', () => {
  assert.equal(R.fill('Oi, {nome}! Aqui é a Ana.', { name: 'ana maria' }), 'Oi, Ana! Aqui é a Ana.');
  assert.equal(R.fill('Oi, {nome}! Aqui é a Ana.', {}), 'Oi! Aqui é a Ana.');
  assert.equal(R.fill('{nome}, tudo bem? Vi sobre {tema} .', {}), 'tudo bem? Vi sobre consórcio.');
});

test('acesso: todas as telas novas são só do administrador', async () => {
  const routes = [['GET', 'radar'], ['GET', 'radar/cadastro/1'], ['PUT', 'radar/regras'], ['POST', 'conferir'], ['POST', 'garimpo/importar'], ['GET', 'garimpo/hashtags'], ['GET', 'garimpo/padroes'], ['POST', 'garimpo/padroes'], ['POST', 'garimpo/padroes/prontos'],
    ['POST', 'garimpo/padroes/testar'], ['PATCH', 'garimpo/padroes/1'], ['DELETE', 'garimpo/padroes/1'], ['GET', 'garimpo/pessoas'], ['POST', 'garimpo/pessoas/decidir'], ['POST', 'garimpo/pessoas/fila'], ['GET', 'garimpo/pessoas/1'], ['PATCH', 'garimpo/pessoas/1'],
    ['POST', 'garimpo/pessoas/1/crm'], ['DELETE', 'garimpo/pessoas/1'], ['GET', 'interacao'], ['PUT', 'interacao/etapas'], ['POST', 'interacao/gatilhos'], ['PATCH', 'interacao/gatilhos/1'], ['DELETE', 'interacao/gatilhos/1'], ['POST', 'interacao/eventos'],
    ['POST', 'interacao/importar'], ['GET', 'interacao/eventos/1'], ['POST', 'interacao/eventos/1/crm'], ['GET', 'outbound'], ['POST', 'outbound/leads'], ['PUT', 'outbound/regras'], ['POST', 'mensagens/1/aprovar']];
  for (const who of Object.keys(sessions).filter((r) => r !== 'admin')) {
    for (const [m, u] of routes) assert.equal((await call(who, m, `${API}/${u}`, m === 'GET' || m === 'DELETE' ? undefined : {})).status, 403, `${who} ${m} ${u}`);
  }
});

test('garimpo: posts entram uma vez, o ranking é por comentários e deixa de fora sorteio e o que não é do tema', async () => {
  const day = (d) => ago(d * 24 * HOUR);
  const linhas = [
    { shortCode: 'AAAAA1', url: 'https://www.instagram.com/p/AAAAA1/', ownerUsername: 'pagina.um', caption: 'Carta contemplada vale a pena? #consorcio #casapropria', commentsCount: 120, timestamp: day(2) },
    { shortCode: 'AAAAA2', ownerUsername: 'pagina.dois', caption: 'Consórcio de carro sem juros #consorcio', commentsCount: 40, timestamp: day(5) },
    { shortCode: 'AAAAA3', ownerUsername: 'pagina.dois', caption: 'Sorteio de um iPhone! Marque dois amigos #consorcio', commentsCount: 9000, timestamp: day(1) },
    { shortCode: 'AAAAA4', ownerUsername: 'pagina.tres', caption: 'Bolo de cenoura #receita', commentsCount: 800, timestamp: day(1) },
    { shortCode: 'AAAAA5', ownerUsername: 'pagina.um', caption: 'Financiamento ou consórcio? #casapropria', commentsCount: 300, timestamp: day(200) },
    { legenda: 'sem link' },
  ];
  const a = await ok('POST', '/garimpo/importar', { tipo: 'posts', linhas });
  assert.deepEqual([a.novos, a.sem_link, a.sorteio, a.fora_do_tema], [5, 1, 1, 1]);
  const b = await ok('POST', '/garimpo/importar', { tipo: 'posts', linhas });
  assert.deepEqual([b.novos, b.atualizados], [0, 5]);
  const h = await ok('GET', '/garimpo/hashtags');
  assert.deepEqual(h.hashtags.map((x) => [x.tag, x.posts, x.comentarios, x.media]), [['casapropria', 2, 420, 210], ['consorcio', 2, 160, 80]]);
  // Post de 200 dias não entra na lista de onde coletar; o mais comentado e recente vem primeiro
  assert.deepEqual(h.alvos.map((x) => x.code), ['AAAAA1', 'AAAAA2']);
  await fails(400, /link ou o código/, 'POST', '/garimpo/importar', { tipo: 'posts', linhas: [{ coluna: 'x' }] });
  await fails(400, /usuário e o texto/, 'POST', '/garimpo/importar', { tipo: 'comentarios', linhas: [{ usuario: 'x' }] });
  await fails(400, /Escolha o que/, 'POST', '/garimpo/importar', { tipo: 'x', linhas: [{}] });
});

const comments = [
  { id: 'c1', ownerUsername: 'ana.teste', text: 'Quanto fica a parcela de uma casa de 300 mil?', postUrl: 'https://www.instagram.com/p/AAAAA1/' },
  { id: 'c2', ownerUsername: 'bruno_teste', text: 'O banco recusou meu financiamento de novo', postUrl: 'https://www.instagram.com/p/AAAAA1/' },
  { id: 'c3', ownerUsername: 'carla.t', text: 'Top demais 👏', postUrl: 'https://www.instagram.com/p/AAAAA1/' },
  { id: 'c4', ownerUsername: 'vendedor.x', text: 'Tenho carta contemplada, chama no meu zap', postUrl: 'https://www.instagram.com/p/AAAAA1/' },
  { id: 'c5', ownerUsername: 'pagina.um', text: 'Qual valor você procura?', postUrl: 'https://www.instagram.com/p/AAAAA1/' },
  { id: 'c6', ownerUsername: 'davi.t', text: 'Minha irmã passou por isso no ano passado e foi complicado', postUrl: 'https://www.instagram.com/p/AAAAA2/' },
  { id: 'c7', ownerUsername: 'ana.teste', text: 'Como funciona o lance?', postUrl: 'https://www.instagram.com/p/AAAAA2/' },
  { id: 'c8', ownerUsername: 'elisa.t', text: 'Tenho interesse, quero uma simulação de carro', postUrl: 'https://www.instagram.com/p/AAAAA2/' },
  { id: 'c9', text: 'sem usuário' },
];

test('garimpo: comentário padrão separa quem interessa; ruído não é guardado e nada entra duas vezes', async () => {
  assert.equal((await ok('POST', '/garimpo/padroes/prontos')).criados, R.READY_PATTERNS.length);
  assert.equal((await ok('POST', '/garimpo/padroes/prontos')).criados, 0);
  const a = await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: comments });
  assert.deepEqual([a.aderentes, a.em_duvida, a.ruido, a.invalidos, a.perfis_novos], [4, 1, 3, 1, 4]);
  const b = await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: comments });
  assert.deepEqual([b.aderentes, b.repetidos, b.perfis_novos], [0, 5, 0]);
  assert.equal(num("SELECT COUNT(*) FROM ev_profiles WHERE username IN ('carla.t', 'vendedor.x', 'pagina.um')"), 0);
  const p = await ok('GET', '/garimpo/pessoas');
  assert.deepEqual(p.rows.map((r) => r.username).sort(), ['ana.teste', 'bruno_teste', 'davi.t', 'elisa.t']);
  assert.equal(p.rows.at(-1).username, 'davi.t', 'quem ficou em dúvida vem por último');
  const ana = p.rows.find((r) => r.username === 'ana.teste');
  assert.deepEqual([ana.suggested, ana.temperature, ana.front, ana.enrichment, ana.origem.comentarios], [true, 'quente', 'imovel', 'pendente', 2]);
  assert.equal(ana.origem.dono, 'pagina.um');
  assert.deepEqual(ana.origem.hashtags, ['casapropria', 'consorcio']);
  assert.match(ana.origem.texto, /parcela/);
  for (const r of p.rows) ids[r.username] = r.id;
  // O post já lido sai da lista de onde coletar, e a hashtag mostra quanta gente rendeu
  const h = await ok('GET', '/garimpo/hashtags');
  assert.deepEqual(h.alvos, []);
  assert.equal(h.hashtags.find((x) => x.tag === 'consorcio').aderentes, 3);
  // Testar um comentário não grava nada
  const t = await ok('POST', '/garimpo/padroes/testar', { texto: 'qual o valor?' });
  assert.equal(t.aproveita, true);
  assert.equal((await ok('POST', '/garimpo/padroes/testar', { texto: '👏👏' })).aproveita, false);
});

test('garimpo: mudar o comentário padrão reavalia só quem ainda não foi conferido', async () => {
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['elisa.t']], acao: 'separar' });
  const { padroes } = await ok('GET', '/garimpo/padroes');
  for (const p of padroes) await ok('PATCH', `/garimpo/padroes/${p.id}`, { active: false });
  const { id } = await ok('POST', '/garimpo/padroes', { name: 'Só banco', example: 'O banco recusou meu crédito', min_score: 60 });
  let people = (await ok('GET', '/garimpo/pessoas')).rows;
  assert.deepEqual(people.filter((r) => r.suggested).map((r) => r.username), ['bruno_teste']);
  assert.equal(num('SELECT suggested FROM ev_profiles WHERE id = ?', ids['elisa.t']), 1);
  await fails(400, /30 a 100/, 'POST', '/garimpo/padroes', { name: 'x', example: 'y', min_score: 5 });
  await fails(400, /exemplo/, 'POST', '/garimpo/padroes', { name: 'x' });
  await ok('DELETE', `/garimpo/padroes/${id}`);
  for (const p of padroes) await ok('PATCH', `/garimpo/padroes/${p.id}`, { active: true });
  people = (await ok('GET', '/garimpo/pessoas')).rows;
  assert.equal(people.filter((r) => r.suggested).length, 2);
});

test('garimpo: separar e descartar medem o acerto do P3; enriquecimento usa a bio e valida o que é digitado', async () => {
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['ana.teste'], ids['bruno_teste']], acao: 'separar' });
  await fails(400, /motivo/, 'POST', '/garimpo/pessoas/decidir', { ids: [ids['davi.t']], acao: 'descartar' });
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['davi.t']], acao: 'descartar', motivo: 'fora_do_tema' });
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['elisa.t']], acao: 'descartar', motivo: 'vendedor' });
  const p3 = async () => (await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P3').acerto;
  // davi.t não era sugestão: não conta. 2 certas e 1 errada
  assert.deepEqual(await p3(), { conferidos: 3, certos: 2, ajustados: 0, errados: 1, pct: 66.7 });
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['elisa.t']], acao: 'voltar' });
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [ids['elisa.t']], acao: 'separar' });
  assert.equal((await p3()).pct, 100);

  const e = await ok('PATCH', `/garimpo/pessoas/${ids['ana.teste']}`, { name: 'Ana Teste', bio: 'Mãe do Léo | Contato (51) 99999-0001 | ana@exemplo.com' });
  assert.deepEqual([e.phone, e.email, e.enrichment, e.da_bio], ['51999990001', 'ana@exemplo.com', 'completo', ['telefone', 'e-mail']]);
  await fails(400, /Telefone inválido/, 'PATCH', `/garimpo/pessoas/${ids['ana.teste']}`, { phone: '123' });
  await fails(400, /E-mail inválido/, 'PATCH', `/garimpo/pessoas/${ids['ana.teste']}`, { email: 'x@' });
  // Planilha de perfis só completa o que está vazio e ignora quem não é do garimpo
  const i = await ok('POST', '/garimpo/importar', { tipo: 'perfis', linhas: [{ username: 'ana.teste', fullName: 'Outro Nome', city: 'Porto Alegre' }, { username: 'bruno_teste', fullName: 'Bruno Teste' }, { username: 'ninguem', fullName: 'X' }] });
  assert.deepEqual([i.completados, i.fora_do_garimpo], [2, 1]);
  assert.deepEqual([one('SELECT name, city FROM ev_profiles WHERE id = ?', ids['ana.teste'])].map((r) => [r.name, r.city])[0], ['Ana Teste', 'Porto Alegre']);
});

test('caçador: fila com aprovação, edição, envio marcado e resposta; interesse vira lead com origem e histórico', async () => {
  // Bruno já é cadastro do CRM (mesmo telefone): não recebe mensagem fria
  ids.brunoCrm = contact('Bruno no CRM', { whatsapp: '51999990002' });
  await ok('PATCH', `/garimpo/pessoas/${ids['bruno_teste']}`, { phone: '(51) 99999-0002' });
  const q = await ok('POST', '/garimpo/pessoas/fila', { ids: [ids['ana.teste'], ids['bruno_teste'], ids['elisa.t']], canal: 'direct' });
  assert.deepEqual([q.na_fila, q.ja_no_crm], [2, 1]);
  assert.equal(num('SELECT contact_id FROM ev_profiles WHERE id = ?', ids['bruno_teste']), ids.brunoCrm);
  const out = await ok('GET', '/outbound');
  assert.equal(out.total, 2);
  const m = out.rows.find((r) => r.pessoa.username === 'ana.teste');
  const m2 = out.rows.find((r) => r.pessoa.username === 'elisa.t');
  assert.match(m.body, /assistente virtual da Vero/);
  assert.deepEqual([m.erros, m.persona, m.channel], [[], 'ana', 'direct']);
  assert.notEqual(R.skeleton(m.body, 'Ana'), R.skeleton(m2.body, ''));
  const act = (id, a, b = {}) => ok('POST', `/mensagens/${id}/${a}`, b);

  // Sem aprovar não marca como enviada; texto fora da regra não é aprovado
  await fails(409, /mudou de situação/, 'POST', `/mensagens/${m.id}/enviada`, {});
  await act(m2.id, 'editar', { body: 'Contemplação garantida em 30 dias! Quer?' });
  await fails(400, /Não prometa/, 'POST', `/mensagens/${m2.id}/aprovar`, {});
  await act(m2.id, 'editar', { body: 'Oi! Aqui é a Ana, assistente virtual da Vero.\nVi seu comentário. Para quando você quer o carro?' });
  await act(m2.id, 'aprovar');
  await act(m.id, 'aprovar');
  const p4 = async () => (await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P4').acerto;
  assert.deepEqual(await p4(), { conferidos: 2, certos: 1, ajustados: 1, errados: 0, pct: 50 });
  await act(m.id, 'enviada');
  await act(m2.id, 'enviada');
  const sent = await ok('GET', '/outbound?status=enviada');
  assert.equal(sent.ritmo.canais.direct.hoje, 2);
  assert.ok(sent.ritmo.canais.direct.proximo, 'o próximo envio espera o intervalo');

  // No Radar antes de virar cadastro: amarelo (dentro do prazo), 1 DM, pela Ana
  let r = await rowOf('Ana Teste');
  assert.deepEqual([r.tipo, r.origem, r.dm.cor, r.dm.n, r.persona, r.retorno, r.cor, r.total], ['perfil', 'Outbound/P3', 'amarelo', 1, 'Ana', false, 'amarelo', 1]);

  // Resposta com interesse: cria o lead, com origem, campanha e as duas pontas da conversa
  const res = await act(m.id, 'resposta', { texto: 'Quero sim, me explica', desfecho: 'interesse' });
  ids.anaCrm = res.lead.contact_id;
  const c = one('SELECT * FROM contacts WHERE id = ?', ids.anaCrm);
  assert.deepEqual([c.name, c.origin, c.whatsapp_norm || c.phone1_norm, c.email_norm, c.lead_status], ['Ana Teste', 'prospeccao_propria', '51999990001', 'ana@exemplo.com', 'em_contato']);
  assert.match(c.initial_notes, /@ana\.teste/);
  assert.equal(one('SELECT utm_content FROM contact_origins WHERE contact_id = ?', c.id).utm_content, 'casapropria');
  assert.deepEqual(db.prepare("SELECT type FROM activities WHERE contact_id = ? AND ref_type = 'ev_message' ORDER BY occurred_at, id").all(c.id).map((a) => a.type), ['direct_enviado', 'direct_recebido']);
  r = await rowOf('Ana Teste');
  assert.deepEqual([r.tipo, r.id, r.origem, r.dm.cor, r.dm.n, r.persona, r.retorno, r.cor, r.total], ['cadastro', c.id, 'Outbound/P3', 'verde', 1, 'Ana', true, 'verde', 1]);
  assert.equal((await radar('?busca=ana.teste')).total, 1, 'a mesma pessoa aparece uma vez só');
  // Chamar de novo não duplica
  assert.equal((await ok('POST', `/garimpo/pessoas/${ids['ana.teste']}/crm`)).existente, true);

  // Pediu para sair: não volta para nenhuma fila, nem por outra planilha
  await act(m2.id, 'resposta', { texto: 'Não me chame mais', desfecho: 'sair' });
  const again = await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: [{ id: 'c50', ownerUsername: 'elisa.t', text: 'Quero uma simulação', postUrl: 'https://www.instagram.com/p/AAAAA2/' }] });
  assert.equal(again.bloqueados, 1);
  await fails(400, /pediu para sair/, 'PATCH', `/garimpo/pessoas/${ids['elisa.t']}`, { name: 'x' });
  await fails(400, /pediu para sair/, 'POST', `/garimpo/pessoas/${ids['elisa.t']}/crm`);
  const out2 = (await radar('?busca=elisa.t')).rows[0];
  assert.deepEqual([out2.cor, out2.motivo, out2.saiu], ['vermelho', 'Pediu para sair', true]);
});

test('caçador: puxa leads importados que ninguém chamou, sem repetir, e respeita quem pediu para sair', async () => {
  ids.imp1 = contact('Importado Um', { origin: 'importacao', whatsapp: '51988880001' });
  const fixo = contact('Só Telefone Fixo', { origin: 'importacao', whatsapp: '5133330000' });
  const saiu = contact('Já Saiu', { origin: 'importacao', whatsapp: '51988880003' });
  await ok('POST', `/api/cadastros/${saiu}/consentimentos`, { channel: 'todos', status: 'oposicao', source: 'teste' }).catch(() => db.prepare("UPDATE contacts SET optouts = '[\"todos\"]' WHERE id = ?").run(saiu));
  const inbound = contact('Veio do Site', { origin: 'site', whatsapp: '51988880004' });
  assert.equal((await ok('POST', '/outbound/leads', { quantidade: 10 })).na_fila, 1);
  assert.equal((await ok('POST', '/outbound/leads', { quantidade: 10 })).na_fila, 0);
  for (const id of [fixo, saiu, inbound]) assert.equal(num('SELECT COUNT(*) FROM ev_messages WHERE contact_id = ?', id), 0);
  const m = (await ok('GET', '/outbound')).rows.find((x) => x.pessoa.contact_id === ids.imp1);
  assert.equal(m.channel, 'whatsapp');
  assert.doesNotMatch(m.body, /comentário/i, 'não cita um gatilho que não existiu');
  await fails(400, /motivo/, 'POST', `/mensagens/${m.id}/recusar`, {});
  await ok('POST', `/mensagens/${m.id}/aprovar`, {});
  await ok('POST', `/mensagens/${m.id}/enviada`, {});
  const r = await rowOf('Importado Um');
  assert.deepEqual([r.origem, r.whatsapp.n, r.whatsapp.cor, r.persona, r.mensagens], ['Outbound/P4', 1, 'amarelo', 'Ana', 1]);
  assert.ok(r.whatsapp.ultimo);
  // Resposta "sair" de um cadastro registra a oposição nele
  await ok('POST', `/mensagens/${m.id}/resposta`, { texto: 'Parem', desfecho: 'sair' });
  assert.match(one('SELECT optouts FROM contacts WHERE id = ?', ids.imp1).optouts, /todos/);
  await fails(400, /1 a 50/, 'PUT', '/outbound/regras', { limite_dia: 500 });
  await fails(400, /menor que o mínimo/, 'PUT', '/outbound/regras', { intervalo_min: 10, intervalo_max: 3 });
  assert.equal((await ok('PUT', '/outbound/regras', { limite_dia: 30 })).limite_dia, 30);
});

test('caçador: a janela do contato frio segue o horário do lead', () => {
  const t = (iso) => Date.parse(iso);
  assert.equal(windowOf('51999990001', t('2026-03-04T11:30:00Z')), true); // quarta 8h30
  assert.equal(windowOf('68999990001', t('2026-03-04T11:30:00Z')), false); // no Acre ainda são 6h30
  assert.equal(windowOf('51999990001', t('2026-03-04T23:30:00Z')), false); // 20h30
  assert.equal(windowOf('51999990001', t('2026-03-07T15:00:00Z')), true); // sábado 12h
  assert.equal(windowOf('51999990001', t('2026-03-07T17:00:00Z')), false); // sábado 14h
  assert.equal(windowOf('51999990001', t('2026-03-08T15:00:00Z')), false); // domingo
});

test('interação: etapas começam desligadas e cada uma liga sozinha', async () => {
  const i = await ok('GET', '/interacao');
  assert.deepEqual(i.etapas.map((e) => [e.chave, e.ligada]), [['captura', false], ['resposta', false], ['triagem', false], ['encaminhamento', false]]);
  await fails(400, /Escreva a DM/, 'POST', '/interacao/gatilhos', { name: 'Vazio', kind: 'comentario' });
  await fails(400, /Não publique telefone/, 'POST', '/interacao/gatilhos', { name: 'Fone', kind: 'comentario', public_reply: 'Chama no 51 99999-0000' });
  ids.gatilho = (await ok('POST', '/interacao/gatilhos', { name: 'Palavra CASA', kind: 'comentario', keywords: 'casa, imóvel', public_reply: 'Te chamei no direct!\nMandei no seu direct, dá uma olhada.', dm_body: 'Oi, {nome}! Aqui é a Ana, assistente virtual da Vero. Para quando você pensa na {tema}?', front: 'imovel' })).id;
  // Só com a captura à mão: registra, sem classificar e sem preparar resposta
  const a = await ok('POST', '/interacao/eventos', { tipo: 'comentario', usuario: '@fabio.t', texto: 'CASA', post: 'https://www.instagram.com/p/NOSSO1/' });
  assert.deepEqual([a.registrado, a.gatilho, a.rascunhos], [true, 'Palavra CASA', 0]);
  await ok('PUT', '/interacao/etapas', { resposta: true, triagem: true });
  const b = await ok('POST', '/interacao/eventos', { tipo: 'comentario', usuario: 'gabi.t', nome: 'Gabi Teste', texto: 'casa', post: 'https://www.instagram.com/p/NOSSO1/' });
  assert.equal(b.rascunhos, 2);
  assert.equal((await ok('POST', '/interacao/eventos', { tipo: 'comentario', usuario: 'gabi.t', texto: 'casa', post: 'https://www.instagram.com/p/NOSSO1/' })).motivo, 'repetido');
  assert.equal((await ok('POST', '/interacao/eventos', { tipo: 'comentario', usuario: 'helio.t', texto: '👏👏👏' })).etapa, 'ignorado');
  const ev = (await ok('GET', '/interacao?busca=gabi.t')).rows[0];
  assert.deepEqual(ev.mensagens.map((m) => m.channel).sort(), ['comentario', 'direct']);
  assert.match(ev.mensagens.find((m) => m.channel === 'direct').body, /^Oi, Gabi! .*compra de imóvel\?$/);
  ids.evGabi = ev.id;
  ids.msgGabi = ev.mensagens;
});

test('interação: aprovar, enviar, qualificar e levar ao CRM; ruído separado errado conta contra o agente', async () => {
  for (const m of ids.msgGabi) {
    await ok('POST', `/mensagens/${m.id}/aprovar`, {});
    await ok('POST', `/mensagens/${m.id}/enviada`, {});
  }
  assert.equal((await ok('GET', `/interacao/eventos/${ids.evGabi}`)).etapa, 'respondido');
  const dm = ids.msgGabi.find((m) => m.channel === 'direct');
  const r = await ok('POST', `/mensagens/${dm.id}/resposta`, { texto: 'Para o ano que vem', desfecho: 'interesse' });
  assert.equal(r.lead, null, 'com o encaminhamento desligado, o lead não é criado sozinho');
  assert.equal((await ok('GET', `/interacao/eventos/${ids.evGabi}`)).etapa, 'qualificado');
  let row = await rowOf('Gabi Teste');
  assert.deepEqual([row.tipo, row.origem, row.dm.n, row.dm.cor, row.publicas, row.total], ['perfil', 'Inbound/P3', 1, 'verde', 1, 2]);
  const done = await ok('POST', `/interacao/eventos/${ids.evGabi}/crm`, {});
  const c = one('SELECT * FROM contacts WHERE id = ?', done.lead.contact_id);
  assert.deepEqual([c.name, c.origin, c.campaign], ['Gabi Teste', 'instagram', 'Interação do Perfil']);
  assert.equal(done.etapa, 'no_crm');
  row = await rowOf('Gabi Teste');
  assert.deepEqual([row.tipo, row.origem, row.dm.n, row.publicas, row.total], ['cadastro', 'Inbound/P3', 1, 1, 2]);

  // Com o encaminhamento ligado, qualificar já cria o lead
  await ok('PUT', '/interacao/etapas', { encaminhamento: true });
  const fabio = (await ok('GET', '/interacao?busca=fabio.t')).rows[0];
  await ok('POST', `/interacao/eventos/${fabio.id}/qualificar`, { front: 'imovel' });
  const fim = await ok('GET', `/interacao/eventos/${fabio.id}`);
  assert.equal(fim.etapa, 'no_crm');
  assert.ok(fim.trilha.some((t) => t.action === 'no_crm'));
  await fails(409, /já está no CRM/, 'POST', `/interacao/eventos/${fabio.id}/ignorar`, {});

  const before = (await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P3').acerto;
  const helio = (await ok('GET', '/interacao?etapa=ignorado')).rows.find((x) => x.username === 'helio.t');
  await ok('POST', `/interacao/eventos/${helio.id}/reabrir`, {});
  const after = (await ok('GET', '/agentes')).agentes.find((a) => a.codigo === 'P3').acerto;
  assert.equal(after.errados, before.errados + 1);
});

test('interação: quem estava na fila fria e nos procurou sai da fila do Caçador', async () => {
  await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: [{ id: 'c70', ownerUsername: 'igor.t', text: 'Quanto custa a parcela do carro?', postUrl: 'https://www.instagram.com/p/AAAAA2/' }] });
  const p = (await ok('GET', '/garimpo/pessoas?busca=igor.t')).rows[0];
  await ok('POST', '/garimpo/pessoas/decidir', { ids: [p.id], acao: 'separar' });
  await ok('POST', '/garimpo/pessoas/fila', { ids: [p.id] });
  assert.equal(num("SELECT COUNT(*) FROM ev_messages WHERE profile_id = ? AND status = 'rascunho'", p.id), 1);
  await ok('POST', '/interacao/eventos', { tipo: 'dm', usuario: 'igor.t', texto: 'Oi, vi o perfil de vocês. Como funciona?' });
  assert.equal(num("SELECT COUNT(*) FROM ev_messages WHERE profile_id = ? AND flow = 'outbound' AND status IN ('rascunho', 'aprovada')", p.id), 0);
  assert.equal(one('SELECT source FROM ev_profiles WHERE id = ?', p.id).source, 'interacao');
  assert.equal((await radar('?busca=igor.t')).rows[0].origem, 'Inbound/P3');
});

test('integração: exige o token do n8n, respeita a captura desligada e só prepara rascunho', async () => {
  const url = '/api/integracoes/n8n/instagram';
  const body = { id: 'x1', tipo: 'dm', usuario: 'julia.t', texto: 'Quero saber sobre casa' };
  assert.equal((await call('ninguem', 'POST', url, body)).status, 401);
  assert.equal((await call('ninguem', 'POST', url, body, { Authorization: 'Bearer errado' })).status, 401);
  const { token } = await ok('POST', '/api/whatsapp/agente/n8n/token');
  const send = async (b) => {
    const r = await call('ninguem', 'POST', url, b, { Authorization: `Bearer ${token}` });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.resultados;
  };
  assert.deepEqual((await send(body))[0], { registrado: false, motivo: 'captura_desligada' });
  await ok('PUT', '/interacao/etapas', { captura: true });
  const r = await send({ eventos: [body, body, { tipo: 'dm', usuario: '' }] });
  assert.deepEqual([r[0].registrado, r[1].motivo, r[2].registrado], [true, 'repetido', false]);
  assert.equal(num("SELECT COUNT(*) FROM ev_messages WHERE status = 'enviada' AND event_id = ?", r[0].id), 0);
});

test('radar: cores, quantidade, persona, filtros e ordem', async () => {
  const c = {
    verde: contact('Cor Verde'), amarelo: contact('Cor Amarela', { origin: 'importacao' }), vermelho: contact('Cor Vermelha', { origin: 'importacao' }), tentativas: contact('Três Tentativas', { origin: 'indicacao' }),
    novo: contact('Recém Chegado', { created: ago(5) }), parado: contact('Ninguém Chamou', { created: ago(60) }), importado: contact('Importado Parado', { origin: 'importacao' }),
  };
  activity(c.verde, 'ligacao_realizada', 5 * 24 * HOUR, { result: 'nao_atendeu' });
  activity(c.verde, 'ligacao_realizada', 4 * 24 * HOUR, { result: 'atendida' });
  activity(c.verde, 'mensagem_enviada', 60, { channel: 'whatsapp', direction: 'saida' });
  activity(c.amarelo, 'mensagem_enviada', 60, { channel: 'whatsapp', direction: 'saida' });
  activity(c.vermelho, 'mensagem_enviada', 72 * HOUR, { channel: 'whatsapp', direction: 'saida' });
  activity(c.vermelho, 'mensagem_enviada', 60 * HOUR, { channel: 'whatsapp', direction: 'saida' });
  for (const m of [30, 60, 90]) activity(c.tentativas, 'tentativa_sem_atendimento', m);
  const look = async (name) => {
    const r = await rowOf(name);
    return [r.origem, r.ligacao.cor, r.ligacao.n, r.whatsapp.cor, r.whatsapp.n, r.retorno, r.cor];
  };
  assert.deepEqual(await look('Cor Verde'), ['Inbound/P1', 'verde', 2, 'amarelo', 1, true, 'verde']);
  assert.deepEqual(await look('Cor Amarela'), ['Outbound/P4', 'nenhum', 0, 'amarelo', 1, false, 'amarelo']);
  assert.deepEqual(await look('Cor Vermelha'), ['Outbound/P4', 'nenhum', 0, 'vermelho', 2, false, 'vermelho']);
  assert.deepEqual(await look('Três Tentativas'), ['Indicação/P5', 'vermelho', 3, 'nenhum', 0, false, 'amarelo']);
  assert.deepEqual(await look('Recém Chegado'), ['Inbound/P1', 'nenhum', 0, 'nenhum', 0, false, 'nenhum']);
  assert.deepEqual(await look('Ninguém Chamou'), ['Inbound/P1', 'nenhum', 0, 'nenhum', 0, false, 'vermelho']);
  assert.deepEqual(await look('Importado Parado'), ['Outbound/P4', 'nenhum', 0, 'nenhum', 0, false, 'nenhum']);
  assert.equal((await rowOf('Cor Verde')).persona, 'Gabriel');

  const names = async (q) => (await radar(q)).rows.map((r) => r.nome);
  assert.ok((await names('?canal=ligacao')).every((x) => ['Cor Verde', 'Três Tentativas'].includes(x)));
  assert.deepEqual(await names('?canal=ligacao&status=vermelho'), ['Três Tentativas']);
  assert.ok((await names('?persona=Ana')).includes('Ana Teste') && !(await names('?persona=Ana')).includes('Cor Verde'));
  assert.ok(!(await names('?resposta=nao')).includes('Cor Verde') && (await names('?resposta=sim')).includes('Cor Verde'));
  assert.ok((await names('?agente=P5')).every((x) => x === 'Três Tentativas'));
  assert.equal((await names('?ordem=ligacao'))[0], 'Três Tentativas');
  const all = await radar();
  assert.equal(all.resumo.verde + all.resumo.amarelo + all.resumo.vermelho + all.resumo.nenhum, all.total);
  assert.ok(all.personas.includes('Ana') && all.personas.includes('Gabriel'));
  assert.equal(all.agentes.length, 6);
  // O prazo é ajustável: com 100 horas, quem está há 60 sem responder volta a amarelo
  await ok('PUT', '/radar/regras', { horas_sem_retorno: 100 });
  assert.equal((await rowOf('Cor Vermelha')).cor, 'amarelo');
  await fails(400, /1 a 720/, 'PUT', '/radar/regras', { horas_sem_retorno: 0 });
  await ok('PUT', '/radar/regras', { horas_sem_retorno: 48, tentativas_ligacao: 3 });
});

test('radar: lead esperando resposta há mais de 15 minutos fica vermelho; mensagem da IA conta como Ana', async () => {
  const id = contact('Espera Resposta', { whatsapp: '51977770001' });
  const conv = run("INSERT INTO wa_conversations (wa_id, contact_id, status, unread, last_message_at, last_inbound_at, created_at) VALUES ('5551977770001', ?, 'aberta', 1, ?, ?, ?)", id, ago(20), ago(20), ago(60));
  const msg = run("INSERT INTO wa_messages (conversation_id, direction, body, wamid, status, ai, created_at) VALUES (?, 'out', 'Oi', 'w1', 'entregue', 1, ?)", conv, ago(60));
  run("INSERT INTO activities (contact_id, type, channel, direction, notes, occurred_at, source, external_id, ref_type, ref_id, created_at) VALUES (?, 'mensagem_enviada', 'whatsapp', 'saida', 'Oi', ?, 'whatsapp', 'w1', 'wa_message', ?, ?)", id, ago(60), msg, ago(60));
  activity(id, 'mensagem_recebida', 20, { channel: 'whatsapp', direction: 'entrada', notes: 'Olá, quero saber mais' });
  let r = await rowOf('Espera Resposta');
  assert.deepEqual([r.cor, r.whatsapp.cor, r.persona, r.retorno, r.via], ['vermelho', 'vermelho', 'Ana', true, 'Número oficial']);
  assert.match(r.motivo, /15 min/);
  assert.equal((await radar('?ordem=atencao')).rows[0].motivo, r.motivo);
  db.prepare('UPDATE wa_conversations SET unread = 0 WHERE id = ?').run(conv);
  r = await rowOf('Espera Resposta');
  assert.deepEqual([r.cor, r.whatsapp.cor], ['verde', 'verde']);
  const d = await ok('GET', `/radar/cadastro/${id}`);
  assert.deepEqual(d.historico.map((h) => [h.canal, h.saida, h.quem]), [['whatsapp', false, null], ['whatsapp', true, 'Ana']]);
  assert.equal((await call('admin', 'GET', `${API}/radar/cadastro/999999`)).status, 404);
});

test('radar: conferir o agente por ali é a mesma conferência das outras telas', async () => {
  const d = await ok('GET', `/radar/cadastro/${ids.anaCrm}`);
  assert.deepEqual(d.agentes, [{ codigo: 'P3', nome: 'Radar Social', resultado: 'certo' }, { codigo: 'P4', nome: 'Caçador Outbound', resultado: 'certo' }]);
  assert.match(d.captacao.texto, /parcela/);
  assert.ok(d.trilha.length >= 4);
  const total = num("SELECT COUNT(*) FROM ev_reviews WHERE agent = 'P4'");
  await ok('POST', '/conferir', { agente: 'P4', tipo: 'cadastro', id: ids.anaCrm, resultado: 'errado' });
  assert.equal(num("SELECT COUNT(*) FROM ev_reviews WHERE agent = 'P4'"), total, 'não conta duas vezes');
  assert.equal((await ok('GET', `/radar/cadastro/${ids.anaCrm}`)).agentes[1].resultado, 'errado');
  await fails(400, /não trabalhou/, 'POST', '/conferir', { agente: 'P4', tipo: 'cadastro', id: ids.brunoCrm, resultado: 'certo' });
});

test('campanhas: lead do garimpo aparece na campanha própria, sem gasto', async () => {
  const g = (await ok('GET', '/campanhas?periodo=dia')).rows.find((x) => x.nome === 'Garimpo Social');
  assert.deepEqual([g.leads, g.gasto], [1, null]);
});

test('mesclar leva a captação junto; anonimizar apaga os dados e a pessoa não volta', async () => {
  const dest = contact('Destino', { whatsapp: '51966660001' });
  await ok('POST', `/api/cadastros/${dest}/mesclar`, { source_id: ids.anaCrm });
  assert.equal(num('SELECT contact_id FROM ev_profiles WHERE id = ?', ids['ana.teste']), dest);
  await ok('POST', `/api/cadastros/${dest}/anonimizar`, { reason: 'pedido do titular' });
  const p = one('SELECT * FROM ev_profiles WHERE id = ?', ids['ana.teste']);
  assert.match(p.username, /^apagado_/);
  assert.deepEqual([p.name, p.phone, p.email, p.bio], [null, null, null, null]);
  assert.equal(num('SELECT COUNT(*) FROM ev_comments WHERE profile_id = ?', p.id), 0);
  assert.equal(num("SELECT COUNT(*) FROM ev_messages WHERE profile_id = ? AND (body LIKE '%Ana%' OR reply_body IS NOT NULL)", p.id), 0);
  const back = await ok('POST', '/garimpo/importar', { tipo: 'comentarios', linhas: [{ id: 'c90', ownerUsername: 'ana.teste', text: 'Quanto fica a parcela?' }] });
  assert.equal(back.bloqueados, 1);
  // Direto pela tela, para quem ainda não é cadastro
  await ok('DELETE', `/garimpo/pessoas/${ids['davi.t']}`);
  assert.match(one('SELECT username FROM ev_profiles WHERE id = ?', ids['davi.t']).username, /^apagado_/);
});
