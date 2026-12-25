'use strict';
// Engenharia de Vendas: acesso só do administrador e as contas (MQL, SQL, CAC, custo por lead, por ligação e por mensagem)
// conferidas à mão num banco limpo, com datas fixas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { ROLE_MODULES } = require('../server/permissions');

const ROLES = Object.keys(ROLE_MODULES).filter((r) => r !== 'admin');

let server;
let db;
let base;
const sessions = {};
const ids = {};
// Período de teste: 1 a 10 de março de 2026. Tudo no horário de Brasília (UTC-3).
const Q = '?periodo=data&de=2026-03-01&ate=2026-03-10';
const at = (d, h = 12, m = 0) => `2026-03-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

async function call(who, method, url, body) {
  const h = { 'X-Requested-With': 'crm' };
  if (sessions[who]) h.Cookie = sessions[who];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, cookie: res.headers.get('set-cookie') };
}
const ok = async (...a) => {
  const r = await call(...a);
  assert.equal(r.status, 200, `${a[1]} ${a[2]}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);

/** Lead fictício com a entrada, a campanha e a etapa alcançada. */
let seq = 0;
function lead(name, day, { campaign = null, utm = null, origin = 'meta_ads', contato = null, triaged = null, interesse = 'sim', qualified = null, r1 = null } = {}) {
  seq++;
  const id = run("INSERT INTO contacts (code, uid, kind, name, relationship, origin, campaign, first_contact_at, created_at, updated_at) VALUES (?, ?, 'PF', ?, 'lead', ?, ?, ?, ?, ?)",
    `EV-${seq}`, `ev-uid-${seq}`, name, origin, campaign, contato, at(day), at(day));
  if (utm) run('INSERT INTO contact_origins (contact_id, utm_campaign, received_at, created_at) VALUES (?, ?, ?, ?)', id, utm, at(day), at(day));
  const stage = db.prepare('SELECT id FROM pipeline_stages ORDER BY position LIMIT 1').get().id;
  const opp = run('INSERT INTO opportunities (code, uid, contact_id, stage_id, triage, triaged_at, qualified_at, r1_won_at, stage_entered_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    `EVO-${seq}`, `ev-opp-${seq}`, id, stage, JSON.stringify({ interesse }), triaged, qualified, r1, at(day), at(day), at(day));
  return { id, opp };
}
const sale = (contact, day, credit, status = 'confirmada') => run('INSERT INTO sales (code, contact_id, credit_value, payment_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', `EVV-${++seq}`, contact, credit, `2026-03-${String(day).padStart(2, '0')}`, status, at(day), at(day));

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
  sessions.admin = (await call('admin', 'POST', '/api/setup', { name: 'Admin', email: 'admin@t.com', password: 'senha1234' })).cookie.split(';')[0];
  for (const role of ROLES) {
    const r = await call('admin', 'POST', '/api/usuarios', { name: role, email: `${role}@t.com`, role, password: 'senha1234', modules: { add: ['engenharia'], remove: [] } });
    assert.equal(r.status, 200, `${role}: ${JSON.stringify(r.data)}`);
    sessions[role] = (await call(role, 'POST', '/api/login', { email: `${role}@t.com`, password: 'senha1234' })).cookie.split(';')[0];
  }
});
after(() => server.close());

test('acesso: só o administrador, mesmo que o módulo seja marcado para outro perfil', async () => {
  assert.ok((await ok('admin', 'GET', '/api/meta')).user.modules.includes('engenharia'));
  assert.ok(ROLES.length >= 3);
  for (const who of ROLES) {
    assert.ok(!(await ok(who, 'GET', '/api/meta')).user.modules.includes('engenharia'), who);
    for (const [m, u, b] of [['GET', 'painel'], ['GET', 'campanhas'], ['GET', 'campanhas/leads?campanha=x'], ['GET', 'agentes'], ['GET', 'config'], ['PUT', 'config', {}], ['POST', 'gastos', {}], ['PATCH', 'gastos/1', {}], ['DELETE', 'gastos/1']]) {
      assert.equal((await call(who, m, `/api/engenharia/${u}`, b)).status, 403, `${who} ${m} ${u}`);
    }
  }
});

test('banco vazio: nada quebra e nenhum custo é inventado', async () => {
  const d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.leads, 0);
  for (const k of ['cac', 'cpl', 'custo_mql', 'custo_sql', 'custo_ligacao', 'custo_mensagem', 'no_prazo']) assert.equal(d.kpis[k], null, k);
  assert.equal(d.kpis.custo_total, 0);
  assert.deepEqual((await ok('admin', 'GET', `/api/engenharia/campanhas${Q}`)).rows, []);
  assert.equal((await ok('admin', 'GET', `/api/engenharia/agentes${Q}`)).agentes.length, 6);
  const c = await ok('admin', 'GET', '/api/engenharia/config');
  assert.ok(Object.values(c.tarifas).every((v) => v === null), 'as tarifas começam vazias');
  assert.match(c.categorias_financeiro.find((x) => x.id === c.trafego).name, /Tráfego pago/);
  assert.ok(!c.categorias.includes(c.trafego));
});

test('gasto de campanha: validação, alteração e exclusão', async () => {
  const g = { campaign: 'Teste', platform: 'meta', day_from: '2026-03-01', day_to: '2026-03-02', amount: 10 };
  for (const bad of [{ campaign: '' }, { platform: 'orkut' }, { day_from: '2026-02-30' }, { day_to: '2026-02-28' }, { amount: 0 }, { amount: 'abc' }, { clicks: 1.5 }]) {
    assert.equal((await call('admin', 'POST', '/api/engenharia/gastos', { ...g, ...bad })).status, 400, JSON.stringify(bad));
  }
  const { id } = await ok('admin', 'POST', '/api/engenharia/gastos', g);
  await ok('admin', 'PATCH', `/api/engenharia/gastos/${id}`, { amount: 25.5 });
  const row = (await ok('admin', 'GET', `/api/engenharia/campanhas${Q}`)).gastos[0];
  assert.equal(row.amount, 25.5);
  assert.equal(row.campaign, 'Teste');
  await ok('admin', 'DELETE', `/api/engenharia/gastos/${id}`);
  assert.equal((await call('admin', 'DELETE', `/api/engenharia/gastos/${id}`)).status, 404);
});

test('indicadores: funil, custo por campanha e por lead, e CAC', async () => {
  // Campanha "Imóvel Março": 4 leads (a UTM chega com outra grafia), 2 MQL, 1 SQL e 1 venda
  ids.ana = lead('Lead A', 2, { utm: 'imovel marco', contato: at(2, 12, 10), triaged: at(3), qualified: at(4), r1: at(4) });
  ids.bia = lead('Lead B', 3, { utm: 'IMÓVEL  Março', contato: at(3, 13, 0), triaged: at(5) });
  ids.caio = lead('Lead C', 4, { campaign: 'Imóvel Março', contato: at(4, 12, 5), triaged: at(6), interesse: 'nao' });
  lead('Lead D', 5, { utm: 'imovel marco' });
  // Sem campanha: entrou antes do período e comprou nele (cliente novo de hoje, lead de ontem); e um cliente antigo que recomprou
  ids.edu = lead('Lead E', 1, { origin: 'indicacao' });
  db.prepare("UPDATE contacts SET created_at = '2026-02-10T12:00:00.000Z' WHERE id = ?").run(ids.edu.id);
  ids.fabi = lead('Lead F', 1, { origin: 'indicacao' });
  db.prepare("UPDATE contacts SET created_at = '2025-05-10T12:00:00.000Z' WHERE id = ?").run(ids.fabi.id);
  run("INSERT INTO sales (code, contact_id, credit_value, payment_date, status, created_at, updated_at) VALUES ('EVV-old', ?, 100000, '2025-06-01', 'confirmada', '2025-06-01T12:00:00.000Z', '2025-06-01T12:00:00.000Z')", ids.fabi.id);
  sale(ids.ana.id, 8, 200000);
  sale(ids.edu.id, 9, 150000);
  sale(ids.fabi.id, 9, 80000);
  sale(ids.bia.id, 9, 500000, 'cancelada');
  // Gasto: R$ 2.000 em 20 dias, metade fora do período → R$ 1.000 no período
  await ok('admin', 'POST', '/api/engenharia/gastos', { campaign: 'Imóvel Março', platform: 'meta', day_from: '2026-03-01', day_to: '2026-03-20', amount: 2000, clicks: 200 });

  const d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  const k = d.kpis;
  assert.equal(k.leads, 4);
  assert.equal(k.mql, 3, 'A e B pela triagem (C não tem interesse); E pela venda, com a data dela. F já era cliente desde 2025');
  assert.equal(k.sql, 2, 'A pela qualificação e E pela venda');
  assert.equal(k.clientes, 2, 'A e E: a recompra de F é expansão e a venda cancelada de B não conta');
  assert.equal(k.expansao, 1);
  assert.equal(k.credito, 430000);
  assert.equal(k.custo_total, 1000);
  assert.equal(k.cpl, 250);
  assert.equal(k.cac, 500);
  assert.equal(k.no_prazo, 50, 'A (10 min) e C (5 min) no prazo; B (60 min) e D (sem contato) fora');
  assert.deepEqual(d.funil.map((s) => s.n), [4, 3, 2, 1, 1, 1, 1], 'o funil segue só quem entrou no período');

  const camp = (await ok('admin', 'GET', `/api/engenharia/campanhas${Q}`)).rows;
  assert.equal(camp.length, 1, 'as grafias da mesma campanha viram uma linha só');
  assert.deepEqual([camp[0].gasto, camp[0].leads, camp[0].mql, camp[0].sql, camp[0].vendas], [1000, 4, 2, 1, 1]);
  assert.deepEqual([camp[0].cpl, camp[0].custo_mql, camp[0].custo_sql, camp[0].cac], [250, 500, 1000, 1000]);
  assert.equal(camp[0].cliques, 100);
});

test('ligações, mensagens e IA: sem tarifa ficam de fora e avisam; com tarifa entram no CAC e no custo de cada lead', async () => {
  const act = (type, sec) => run('INSERT INTO activities (contact_id, type, duration_seconds, occurred_at, created_at) VALUES (?, ?, ?, ?, ?)', ids.ana.id, type, sec, at(6), at(6));
  act('ligacao_realizada', 300);
  act('tentativa_sem_atendimento', 0);
  act('nota', 0);
  const conv = (channel, contact) => run('INSERT INTO wa_conversations (wa_id, contact_id, channel, created_at) VALUES (?, ?, ?, ?)', `ev-${channel}`, contact, channel, at(6));
  const msg = (c, direction, kind, status) => run('INSERT INTO wa_messages (conversation_id, direction, kind, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', c, direction, kind, 'texto', status, at(6));
  const oficial = conv('oficial', ids.ana.id);
  const lite = conv('lite', ids.bia.id);
  msg(oficial, 'out', 'template', 'entregue');
  msg(oficial, 'out', 'text', 'lida');
  msg(oficial, 'out', 'text', 'falhou');
  msg(oficial, 'in', 'text', 'recebida');
  msg(lite, 'out', 'text', 'enviada');
  run('INSERT INTO wa_agent_log (conversation_id, contact_id, action, tokens_in, tokens_out, created_at) VALUES (?, ?, ?, ?, ?, ?)', oficial, ids.ana.id, 'respondeu', 500000, 100000, at(6));

  let d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.deepEqual([d.kpis.ligacoes, d.kpis.minutos, d.kpis.mensagens, d.kpis.mensagens_lite], [2, 5, 2, 1]);
  assert.equal(d.kpis.custo_total, 1000, 'sem tarifa nada é somado');
  assert.equal(d.kpis.custo_ligacao, null);
  assert.equal(d.faltas.filter((f) => /tarifa/.test(f.texto)).length, 3);

  assert.equal((await call('admin', 'PUT', '/api/engenharia/config', { tarifas: { ligacao_minuto: -1 } })).status, 400);
  await ok('admin', 'PUT', '/api/engenharia/config', { tarifas: { ligacao_minuto: 2, msg_modelo: 0.5 } });
  d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.custo_ligacao, 5, '5 minutos a R$ 2 em 2 ligações');
  assert.equal(d.kpis.custo_mensagem, null, 'falta a tarifa da mensagem de conversa: não mostra um custo pela metade');
  await ok('admin', 'PUT', '/api/engenharia/config', { tarifas: { msg_conversa: 0, ia_entrada: 10, ia_saida: 50 } });
  d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.custo_mensagem, 0.25);
  assert.equal(d.kpis.custo_total, 1020.5, '1.000 de mídia + 10 de ligação + 0,50 de mensagem + 10 de IA');
  assert.equal(d.kpis.cac, 510.25);
  assert.equal(d.faltas.length, 0);

  const l = await ok('admin', 'GET', `/api/engenharia/campanhas/leads${Q}&campanha=${encodeURIComponent('IMÓVEL março')}`);
  assert.equal(l.leads.length, 4);
  const a = l.leads.find((x) => x.id === ids.ana.id);
  assert.deepEqual([a.midia, a.contato, a.custo, a.chegou], [250, 20.5, 270.5, 'Venda']);
  assert.equal(l.campanha.cac, 1020.5);
  assert.equal((await call('admin', 'GET', `/api/engenharia/campanhas/leads${Q}&campanha=nao-existe`)).status, 404);
});

test('Financeiro: o tráfego pago não conta duas vezes e as outras categorias entram pela configuração', async () => {
  const cad = await ok('admin', 'GET', '/api/engenharia/config');
  const cat = (re) => cad.categorias_financeiro.find((c) => re.test(c.name)).id;
  const pay = (category_id, total_value, description) => ok('admin', 'POST', '/api/financeiro/titulos', { direction: 'pagar', kind: 'pontual', description, category_id, total_value, first_due: '2026-03-05' });
  await pay(cad.trafego, 700, 'Anúncios (fatura parcial)');
  let d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.custo_total, 1020.5, 'a fatura de 700 já está dentro dos 1.000 lançados por campanha');
  await pay(cad.trafego, 500, 'Anúncios (restante)');
  d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.custo_total, 1220.5, 'fatura total de 1.200: só os 200 acima do lançado entram, como tráfego sem campanha');
  assert.equal(d.custos.find((c) => c.chave === 'sem_campanha').valor, 200);
  assert.equal(d.kpis.cpl, 250, 'o custo por lead usa só o gasto lançado na campanha');
  await pay(cat(/Compra de leads/), 100, 'Lista de contatos');
  await pay(cat(/Aluguel/), 5000, 'Aluguel');
  d = await ok('admin', 'GET', `/api/engenharia/painel${Q}`);
  assert.equal(d.kpis.custo_total, 1320.5, 'Marketing e vendas entra por padrão; aluguel não');
  await ok('admin', 'PUT', '/api/engenharia/config', { categorias: [] });
  assert.equal((await ok('admin', 'GET', `/api/engenharia/painel${Q}`)).kpis.custo_total, 1220.5);
});

test('agentes: a situação é a real e a produção vem do registro da IA', async () => {
  const { agentes } = await ok('admin', 'GET', `/api/engenharia/agentes${Q}`);
  const sit = Object.fromEntries(agentes.map((a) => [a.codigo, a.situacao]));
  assert.deepEqual(sit, { P1: 'desligado', P2: 'desligado', P3: 'assistido', P4: 'assistido', P5: 'sem_motor', P6: 'regra' });
  assert.deepEqual(agentes[1].gera[0], ['Conversas atendidas', 1]);
});
