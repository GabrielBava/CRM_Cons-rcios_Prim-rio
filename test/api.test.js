'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');

let server;
let appDb;
let base;
const sessions = {};

/** Triagem completa (6 perguntas) do negócio aberto do contato: libera a R1. */
async function triage(who, contactId, extra = {}) {
  const c = (await call(who, 'GET', `/api/cadastros/${contactId}`)).data;
  const opp = c.opportunities.find((o) => o.status === 'aberta') || c.opportunities[0];
  return call(who, 'PUT', `/api/oportunidades/${opp.id}/triagem`, { interesse: 'sim', dor: 'sim', impacto: 'curto', decisor: 'sim', faixa_investimento: '1000_2000', faixa_renda: '6k_10k', ...extra });
}

async function call(who, method, url, body, headers = {}) {
  const h = { 'X-Requested-With': 'crm', ...headers };
  if (who && sessions[who]) h.Cookie = sessions[who];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  const cookie = res.headers.get('set-cookie');
  return { status: res.status, data, cookie };
}
const login = async (who, email, password) => {
  const r = await call(null, 'POST', '/api/login', { email, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  sessions[who] = r.cookie.split(';')[0];
};
const integ = (token) => ({ Authorization: `Bearer ${token}` });
/** Ficha do cliente: confirma os 4 últimos dígitos do celular e devolve a chave de acesso. */
async function fichaKey(token, phone) {
  const r = await call(null, 'POST', '/api/publico/ficha/verificar', { token, digits: String(phone).replace(/\D/g, '').slice(-4) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.key;
}

before(async () => {
  // Com TEST_DATABASE_URL (Postgres/Supabase), a suíte roda no Postgres num schema limpo
  const pgUrl = process.env.TEST_DATABASE_URL;
  if (pgUrl) {
    const tmp = require('../server/pg').openPg(pgUrl);
    tmp.execRaw(`DROP SCHEMA IF EXISTS ${tmp.schema} CASCADE`);
    tmp.close();
  }
  ({ server, db: appDb } = createApp({ dbFile: pgUrl || ':memory:' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await call(null, 'POST', '/api/setup', { name: 'Admin', email: 'admin@t.com', password: 'senha1234' });
  sessions.admin = r.cookie.split(';')[0];
  const team = await call('admin', 'POST', '/api/equipes', { name: 'Equipe A' });
  for (const [name, email, role, team_id] of [
    ['Gestor', 'gestor@t.com', 'gestor', team.data.id],
    ['Cons 1', 'c1@t.com', 'consultor', team.data.id],
    ['Cons 2', 'c2@t.com', 'consultor', null],
    ['Leitor', 'l@t.com', 'leitura', team.data.id],
  ]) {
    const u = await call('admin', 'POST', '/api/usuarios', { name, email, role, team_id, password: 'senha1234', require_password_change: false, onboarding: false, dialer_agent_ref: email === 'c1@t.com' ? 'ramal-1' : undefined });
    assert.equal(u.status, 200, JSON.stringify(u.data));
  }
  await login('gestor', 'gestor@t.com', 'senha1234');
  await login('c1', 'c1@t.com', 'senha1234');
  await login('c2', 'c2@t.com', 'senha1234');
  await login('leitor', 'l@t.com', 'senha1234');
});
after(() => server.close());


const PDF = Buffer.from('%PDF-1.4 teste').toString('base64');
async function completeForSale(id, who = 'c1') {
  const u = await call(who, 'PATCH', `/api/cadastros/${id}`, {
    doc: '529.982.247-25', rg: '123456', email: `venda${id}@x.com`, birthplace: 'Santos/SP', nationality: 'Brasileira', sex: 'feminino',
    marital_status: 'solteiro', birth_date: '1990-01-01', mother_name: 'Mãe Teste', profession: 'Engenheira', income_range: '6k_10k', confirm_duplicate: true,
  });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  const a = await call(who, 'POST', `/api/cadastros/${id}/enderecos`, { cep: '01001-000', street: 'Praça da Sé', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP' });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  for (const t of ['identificacao', 'comprovante_endereco', 'comprovante_renda', 'comprovante_estado_civil']) {
    const r = await call(who, 'POST', `/api/cadastros/${id}/anexos`, { doc_type: t, filename: `${t}.pdf`, content_base64: PDF });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
}


const todayStr = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
let testPlan = null;
/** Administradora com comissão 0,3% (carência de 7 dias) + 0,1% + 0,1% + 0,1% e plano HS de 100 a 300 mil, de 10 em 10 mil. */
async function ensurePlan() {
  if (testPlan) return testPlan;
  const a = await call('admin', 'POST', '/api/administradoras', {
    name: 'Adm Teste',
    commercial_name: 'Comercial',
    commission_schedule: [{ month_offset: 0, pct: 0.3, release_after_days: 7 }, { month_offset: 1, pct: 0.1 }, { month_offset: 2, pct: 0.1 }, { month_offset: 3, pct: 0.1 }],
    chargeback_policy: { estornar_pagas: true, ate_dias: 365 },
  });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const p = await call('admin', 'POST', '/api/planos', { administrator_id: a.data.id, name: 'HS Imóvel', category: 'imovel', admin_fee_pct: 18, reserve_fund_pct: 2, term_months: 200, credit_min: 100000, credit_max: 300000, credit_step: 10000, adhesion: true, adhesion_pct: 1, adhesion_months: 3, readjustment_index: 'incc' });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  testPlan = { administrator_id: a.data.id, id: p.data.id };
  return testPlan;
}
/**
 * Fluxo completo de venda: pré-venda → conferência → termo de adesão (cotas) → contrato assinado → pagamento enviado
 * → comprovante (cria a venda aguardando alocação) → especialista informa a alocação → líder confirma a venda.
 */
let quotaSeq = 0;
async function sellViaFlow(who, oppId, credit = 200000, extra = {}) {
  const plan = await ensurePlan();
  const ps = await call(who, 'POST', '/api/pre-vendas', { opportunity_id: oppId });
  assert.equal(ps.status, 200, JSON.stringify(ps.data));
  quotaSeq++;
  const quotas = extra.quotas || [{ credit_value: credit, group_code: extra.group_code || `G${quotaSeq}`, quota_code: extra.quota_code || String(100 + quotaSeq), contract_number: `CTR-${quotaSeq}` }];
  let sale = null;
  for (const [step, body] of [
    ['conferido', {}],
    ['termo_adesao', { plan_id: plan.id, credit_value: credit, adhesion_number: `ADE-${quotaSeq}`, quotas }],
    ['contrato_assinado', {}],
    ['pagamento_enviado', { payment_method: 'boleto', boleto_value: 1500, boleto_due: todayStr() }],
    ['pagamento_comprovado', { payment_date: extra.payment_date || todayStr(), filename: 'comprovante.pdf', mime: 'application/pdf', content_base64: PDF }],
  ]) {
    const r = await call(who, 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step, ...body });
    assert.equal(r.status, 200, `${step}: ${JSON.stringify(r.data)}`);
    if (r.data.sale) sale = r.data.sale;
  }
  if (extra.stop === 'venda') return { pre_sale: ps.data, sale };
  const s = (await call(who, 'GET', `/api/vendas/${sale.id}`)).data;
  const a = await call(who, 'POST', `/api/vendas/${sale.id}/alocacao`, { quotas: s.quotas.map((q) => ({ id: q.id, allocated: true })) });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const c = await call(extra.confirmer || 'gestor', 'POST', `/api/vendas/${sale.id}/confirmar`, { pref_channel: 'whatsapp' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  return { pre_sale: ps.data, sale, confirm: c.data };
}

test('setup só pode ser feito uma vez e rotas exigem sessão', async () => {
  const r = await call(null, 'POST', '/api/setup', { name: 'X', email: 'x@t.com', password: 'senha1234' });
  assert.equal(r.status, 403);
  assert.equal((await call(null, 'GET', '/api/cadastros')).status, 401);
});

test('requisições de sessão sem cabeçalho de segurança são recusadas (CSRF)', async () => {
  const res = await fetch(`${base}/api/cadastros`, { method: 'POST', headers: { Cookie: sessions.c1, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(res.status, 403);
});

test('cadastro rápido salva só com nome e detecta duplicidade por telefone/e-mail/CPF', async () => {
  const a = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Sem Dados' });
  assert.equal(a.status, 200);
  const b = await call('c1', 'POST', '/api/cadastros', { name: 'João', phone1: '(11) 91111-2222', email: 'joao@x.com', doc: '529.982.247-25' });
  assert.equal(b.status, 200);
  const dup = await call('c1', 'POST', '/api/cadastros', { name: 'Outro', phone1: '+55 11 91111-2222' });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.details.duplicates[0].code, b.data.code);
  const dupDoc = await call('c1', 'POST', '/api/cadastros', { name: 'Outro', doc: '52998224725' });
  assert.equal(dupDoc.status, 409);
  // outro consultor recebe alerta sem ver os dados do cadastro alheio
  const other = await call('c2', 'POST', '/api/cadastros', { name: 'Outro', email: 'JOAO@x.com' });
  assert.equal(other.status, 409);
  assert.equal(other.data.details.duplicates[0].visible, false);
  assert.equal(other.data.details.duplicates[0].name, undefined);
  const forced = await call('c1', 'POST', '/api/cadastros', { name: 'Homônimo', phone1: '11911112222', confirm_duplicate: true });
  assert.equal(forced.status, 200);
  const bad = await call('c1', 'POST', '/api/cadastros', { name: 'CPF errado', doc: '111.111.111-11' });
  assert.equal(bad.status, 400);
});

test('permissões: consultor vê só os próprios, gestor vê a equipe, leitura não edita', async () => {
  const mine = await call('c2', 'POST', '/api/cadastros', { name: 'Lead do C2', phone1: '21 99999-0000' });
  const list1 = await call('c1', 'GET', '/api/cadastros');
  assert.ok(!list1.data.rows.some((r) => r.id === mine.data.id));
  assert.equal((await call('c1', 'GET', `/api/cadastros/${mine.data.id}`)).status, 404);
  assert.equal((await call('c1', 'PATCH', `/api/cadastros/${mine.data.id}`, { city: 'X' })).status, 404);
  const gl = await call('gestor', 'GET', '/api/cadastros');
  assert.ok(gl.data.rows.some((r) => r.name === 'João'));
  assert.ok(!gl.data.rows.some((r) => r.id === mine.data.id), 'C2 não pertence à equipe do gestor');
  const lr = await call('leitor', 'GET', '/api/cadastros');
  assert.ok(lr.data.rows.length > 0);
  assert.equal((await call('leitor', 'POST', '/api/cadastros', { name: 'x' })).status, 403);
  assert.equal((await call('leitor', 'GET', '/api/exportar/cadastros')).status, 403);
  assert.equal((await call('c1', 'POST', '/api/usuarios', { name: 'x', email: 'y@t.com', role: 'admin', password: '12345678' })).status, 403);
  // consultor não transfere responsável
  const jid = (await call('c1', 'GET', '/api/cadastros?q=Jo%C3%A3o')).data.rows[0].id;
  assert.equal((await call('c1', 'PATCH', `/api/cadastros/${jid}`, { owner_id: 1 })).status, 403);
});

test('funil: perda exige motivo; venda só pelo pagamento confirmado, converte em cliente e mantém histórico', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Funil', phone1: '31 98888-7777' });
  const detail = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  const opp = detail.opportunities[0];
  const meta = (await call('c1', 'GET', '/api/meta')).data;
  const lost = meta.stages.find((s) => s.kind === 'perdido');
  const won = meta.stages.find((s) => s.kind === 'ganho');
  const r1 = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: lost.id });
  assert.equal(r1.status, 400);
  // Não se move para "Venda" pelo funil
  const blocked = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: won.id });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /pagamento/);
  // Conferência da pré-venda bloqueada enquanto a ficha estiver incompleta
  const ps = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  const conf = await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'conferido' });
  assert.equal(conf.status, 400);
  assert.ok(conf.data.details.missing.some((m) => m.key === 'doc:identificacao'));
  await completeForSale(c.data.id);
  await sellViaFlow('c1', opp.id, 100000);
  const after = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(after.relationship, 'cliente');
  assert.equal(after.lead_status, 'convertido');
  assert.equal(after.contracts.length, 1);
  const o = (await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data;
  assert.equal(o.status, 'ganha');
  assert.equal(o.stage_history.at(-1).to_stage_name, won.name);
  const hist = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/historico`)).data.rows;
  assert.ok(hist.some((a) => a.type === 'mudanca_etapa'));
  // segundo contrato não sobrescreve o primeiro
  await call('c1', 'POST', '/api/contratos', { contact_id: c.data.id, credit_value: 50000 });
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.contracts.length, 2);
});

test('oposição a contato bloqueia registro de contato ativo e sai da lista da discadora', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Não Ligue', phone1: '41 97777-6666' });
  const r = await call('c1', 'POST', `/api/cadastros/${c.data.id}/consentimentos`, { channel: 'ligacao', status: 'oposicao', source: 'pedido na ligação' });
  assert.equal(r.status, 200);
  const act = await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'ligacao_realizada' });
  assert.equal(act.status, 409);
  const ok = await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'ligacao_recebida', result: 'atendida' });
  assert.equal(ok.status, 200);
  const csv = await call('c1', 'GET', '/api/exportar/lista_discadora');
  assert.ok(!String(csv.data).includes('Não Ligue'));
});

test('discadora: pendente recusa, ID externo evita duplicidade, fila sem vínculo e reprocessamento', async () => {
  let r = await call(null, 'POST', '/api/integracoes/discadora/eventos', { id_chamada: '1' }, integ('x'));
  assert.equal(r.status, 401);
  const tok = (await call('admin', 'POST', '/api/integracoes/discadora/token')).data.token;
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', { id_chamada: '1' }, integ(tok));
  assert.equal(r.status, 503, 'integração pendente não recebe eventos');
  assert.equal((await call('admin', 'PATCH', '/api/integracoes/discadora', { status: 'ativa' })).status, 400, 'não pode ativar sem evento validado');
  await call('admin', 'PATCH', '/api/integracoes/discadora', { status: 'em_teste', result_map: { ANSWER: 'atendida', NOANSWER: 'nao_atendida' } });

  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Discado', phone1: '51 96666-5555' });
  const ev = { id_chamada: 'call-100', telefone: '5551966665555', inicio: '2026-09-01T12:00:00Z', fim: '2026-09-01T12:03:00Z', agente: 'ramal-1', resultado: 'ANSWER' };
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', ev, integ(tok));
  assert.equal(r.data.resultados[0].status, 'vinculado');
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', ev, integ(tok));
  assert.equal(r.data.resultados[0].status, 'duplicado');
  const acts = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/historico`)).data.rows.filter((a) => a.source === 'discadora');
  assert.equal(acts.length, 1);
  assert.equal(acts[0].duration_seconds, 180);
  assert.equal(acts[0].result, 'atendida');
  assert.equal(acts[0].user_name, 'Cons 1');

  // sem resultado informado -> não inventa sucesso
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', { id_chamada: 'call-101', id_lead: c.data.code }, integ(tok));
  assert.equal(r.data.resultados[0].status, 'vinculado');
  const a2 = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/historico`)).data.rows.find((a) => a.external_id === 'call-101');
  assert.equal(a2.result, 'nao_informado');

  // telefone desconhecido -> fila sem vínculo -> vínculo manual
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', { eventos: [{ id_chamada: 'call-200', telefone: '11900000000', resultado: 'NOANSWER' }, { telefone: 'x' }] }, integ(tok));
  assert.equal(r.data.resultados[0].status, 'sem_vinculo');
  assert.equal(r.data.resultados[1].status, 'erro');
  const q = (await call('gestor', 'GET', '/api/discadora/eventos?status=sem_vinculo')).data;
  assert.equal(q.rows.length, 1);
  assert.equal((await call('c1', 'GET', '/api/discadora/eventos')).status, 403);
  r = await call('gestor', 'POST', `/api/discadora/eventos/${q.rows[0].id}/vincular`, { contact_id: c.data.id });
  assert.equal(r.data.status, 'vinculado');

  // erro de mapeamento -> corrige mapeamento -> reprocessa
  r = await call(null, 'POST', '/api/integracoes/discadora/eventos', { call: { uuid: 'nested-1' }, telefone: '51966665555' }, integ(tok));
  assert.equal(r.data.resultados[0].status, 'erro');
  await call('admin', 'PATCH', '/api/integracoes/discadora', { mapping: { external_call_id: 'call.uuid' } });
  r = await call('gestor', 'POST', `/api/discadora/eventos/${r.data.resultados[0].event_id}/reprocessar`);
  assert.equal(r.data.status, 'vinculado');
  assert.equal((await call('admin', 'PATCH', '/api/integracoes/discadora', { status: 'ativa' })).status, 200);
});

test('simulador: token temporário por lead, contexto sem CPF, vínculo validado e versões', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Simulado', phone1: '61 95555-4444', email: 's@x.com', doc: '529.982.247-25', confirm_duplicate: true });
  const other = await call('c1', 'POST', '/api/cadastros', { name: 'Outro Lead', phone1: '61 95555-1111' });
  assert.equal((await call('c1', 'POST', '/api/simulacoes/link', { contact_id: c.data.id })).status, 409, 'botão desativado enquanto pendente');
  const tok = (await call('admin', 'POST', '/api/integracoes/simulador/token')).data.token;
  await call('admin', 'PATCH', '/api/integracoes/simulador', { base_url: 'https://simulador.exemplo/nova', status: 'em_teste' });
  const link = await call('c1', 'POST', '/api/simulacoes/link', { contact_id: c.data.id });
  assert.equal(link.status, 200);
  const url = new URL(link.data.url);
  const t = url.searchParams.get('crm_token');
  assert.ok(t && !link.data.url.includes('52998224725'));
  const ctx = await call(null, 'GET', `/api/integracoes/simulador/contexto?token=${encodeURIComponent(t)}`, undefined, integ(tok));
  assert.equal(ctx.status, 200);
  assert.equal(ctx.data.nome, 'Simulado');
  assert.ok(!JSON.stringify(ctx.data).includes('52998224725'));
  assert.equal((await call(null, 'GET', `/api/integracoes/simulador/contexto?token=${encodeURIComponent(t)}`)).status, 401, 'exige token da integração');

  const otherUid = (await call('c1', 'GET', `/api/cadastros/${other.data.id}`)).data.uid;
  let r = await call(null, 'POST', '/api/integracoes/simulador/simulacoes', { token: t, id_simulacao: 'S1', id_lead: otherUid, credito: 100000 }, integ(tok));
  assert.equal(r.status, 409, 'não grava em outro lead');
  r = await call(null, 'POST', '/api/integracoes/simulador/simulacoes', { token: t, id_simulacao: 'S1', credito: 100000, prazo_meses: 200, parcela: 700, status: 'salva' }, integ(tok));
  assert.equal(r.status, 200);
  assert.equal(r.data.versao, 1);
  r = await call(null, 'POST', '/api/integracoes/simulador/simulacoes', { token: t, id_simulacao: 'S1', credito: 120000, prazo_meses: 200, parcela: 800 }, integ(tok));
  assert.equal(r.data.versao, 2);
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.simulations.length, 1);
  const s = (await call('c1', 'GET', `/api/simulacoes/${d.simulations[0].id}`)).data;
  assert.equal(s.versions.length, 1);
  assert.equal(s.versions[0].snapshot.credit_value, 100000);
  r = await call(null, 'POST', '/api/integracoes/simulador/simulacoes', { token: 'invalido', id_simulacao: 'S9', credito: 1 }, integ(tok));
  assert.equal(r.status, 401);
});

test('propostas: versões preservadas e condições travadas após apresentação', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Proposta', phone1: '71 94444-3333' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const p1 = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 200000, term_months: 180, admin_fee_pct: 16, status: 'apresentada' });
  assert.equal(p1.status, 200);
  assert.equal((await call('c1', 'PATCH', `/api/propostas/${p1.data.id}`, { credit_value: 1 })).status, 400);
  const p2 = await call('c1', 'POST', `/api/propostas/${p1.data.id}/nova-versao`, { credit_value: 210000 });
  assert.equal(p2.data.version, 2);
  const old = (await call('c1', 'GET', `/api/propostas/${p1.data.id}`)).data;
  assert.equal(old.status, 'substituida');
  assert.equal(old.credit_value, 200000);
  assert.equal(old.versions.length, 2);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p1.data.id}/nova-versao`, {})).status, 400);
});

test('API de leads: ID da plataforma e dados de contato não duplicam cadastros', async () => {
  const tok = (await call('admin', 'POST', '/api/integracoes/api_leads/token')).data.token;
  await call('admin', 'PATCH', '/api/integracoes/api_leads', { status: 'em_teste' });
  const lead = { id_lead_plataforma: 'L-1', plataforma: 'meta_ads', nome: 'Lead Meta', telefone: '81 93333-2222', id_campanha: 'CMP', id_anuncio: 'AD' };
  let r = await call(null, 'POST', '/api/integracoes/leads', lead, integ(tok));
  assert.equal(r.data.resultados[0].status, 'criado');
  r = await call(null, 'POST', '/api/integracoes/leads', lead, integ(tok));
  assert.equal(r.data.resultados[0].status, 'duplicado');
  r = await call(null, 'POST', '/api/integracoes/leads', { ...lead, id_lead_plataforma: 'L-2' }, integ(tok));
  assert.equal(r.data.resultados[0].status, 'existente');
  const list = (await call('admin', 'GET', '/api/cadastros?q=Lead%20Meta')).data.rows;
  assert.equal(list.length, 1);
  const det = (await call('admin', 'GET', `/api/cadastros/${list[0].id}`)).data;
  assert.equal(det.origins.length, 2);
  assert.equal(det.origins[0].campaign_id, 'CMP');
  assert.equal(det.origins[0].adset_id, null);
});

test('importação CSV: prévia, duplicidade no arquivo e no banco, erros por linha', async () => {
  const csv = 'Nome;Telefone;E-mail;UF\nImport A;11 92222-1111;a@imp.com;SP\nImport B;11 92222-1111;b@imp.com;SP\nImport C;123;c@imp.com;XX\nJoão;11 91111-2222;;SP\n';
  const pv = await call('c1', 'POST', '/api/importacao/previa', { csv });
  assert.equal(pv.status, 200);
  assert.equal(pv.data.total, 4);
  assert.equal(pv.data.valid, 1);
  assert.equal(pv.data.duplicates, 2);
  assert.equal(pv.data.errors, 1);
  const r = await call('c1', 'POST', '/api/importacao', { csv, filename: 't.csv' });
  assert.equal(r.data.created, 1);
  assert.equal(r.data.errors.length, 1);
  assert.equal(r.data.errors[0].line, 4);
});

test('mesclagem preserva histórico e oportunidades', async () => {
  const a = await call('gestor', 'POST', '/api/cadastros', { name: 'Merge A', phone1: '91 91111-0000', owner_id: undefined });
  const b = await call('gestor', 'POST', '/api/cadastros', { name: 'Merge B', email: 'mb@x.com' });
  await call('gestor', 'POST', '/api/atividades', { contact_id: b.data.id, type: 'observacao', notes: 'nota B' });
  const r = await call('gestor', 'POST', `/api/cadastros/${a.data.id}/mesclar`, { source_id: b.data.id });
  assert.equal(r.status, 200);
  const d = (await call('gestor', 'GET', `/api/cadastros/${a.data.id}`)).data;
  assert.equal(d.email, 'mb@x.com');
  assert.equal(d.opportunities.length, 2);
  const h = (await call('gestor', 'GET', `/api/cadastros/${a.data.id}/historico`)).data.rows;
  assert.ok(h.some((x) => x.notes === 'nota B'));
  assert.equal((await call('c1', 'POST', `/api/cadastros/${a.data.id}/mesclar`, { source_id: b.data.id })).status, 403);
});

test('painel e todos os relatórios respondem com definições', async () => {
  const d = await call('admin', 'GET', '/api/dashboard');
  assert.equal(d.status, 200);
  assert.ok(d.data.kpis.every((k) => k.def));
  const list = (await call('admin', 'GET', '/api/relatorios')).data;
  assert.ok(list.reports.length >= 25);
  for (const { key } of list.reports) {
    const r = await call('admin', 'GET', `/api/relatorios/${key}`);
    assert.equal(r.status, 200, key);
    assert.ok(r.data.definition.length > 0, key);
    const csv = await call('admin', 'GET', `/api/relatorios/${key}/csv`);
    assert.equal(csv.status, 200, key);
  }
  const gl = (await call('gestor', 'GET', '/api/relatorios')).data;
  for (const { key } of gl.reports.filter((r) => r.group === 'Comercial')) assert.equal((await call('gestor', 'GET', `/api/relatorios/${key}`)).status, 200, key);
  const tc = (await call('admin', 'GET', '/api/relatorios/taxa_contato')).data;
  assert.ok(tc.rows.length >= 1);
});

test('anexos: download respeita o escopo e o tipo de arquivo é validado', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Com Anexo', phone1: '11 95555-0001' });
  const bad = await call('c1', 'POST', `/api/cadastros/${c.data.id}/anexos`, { doc_type: 'outro', filename: 'virus.exe', content_base64: PDF });
  assert.equal(bad.status, 400);
  const ok = await call('c1', 'POST', `/api/cadastros/${c.data.id}/anexos`, { doc_type: 'identificacao', filename: 'rg ção.pdf', content_base64: PDF });
  assert.equal(ok.status, 200);
  const res = await fetch(`${base}/api/anexos/${ok.data.id}`, { headers: { Cookie: sessions.c1 } });
  assert.equal(res.status, 200);
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), '%PDF-1.4 teste');
  assert.equal((await fetch(`${base}/api/anexos/${ok.data.id}`, { headers: { Cookie: sessions.c2 } })).status, 404);
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.attachments.length, 1);
  assert.equal(d.attachments[0].content, undefined, 'lista não traz o conteúdo do arquivo');
});

test('link do cliente: atualiza dados externos, recebe documentos e pode ser revogado', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Link', phone1: '11 95555-0002' });
  const l = await call('c1', 'POST', `/api/cadastros/${c.data.id}/link-cliente`);
  assert.equal(l.status, 200);
  const tok = l.data.token;
  // Antes dos 4 dígitos do celular: só a saudação, nenhum dado
  const gate = await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(tok)}`);
  assert.equal(gate.status, 200);
  assert.equal(gate.data.needs_verification, true);
  assert.equal(gate.data.greeting, 'Cliente Link');
  assert.equal(gate.data.values, undefined, 'nenhum dado antes da verificação');
  assert.equal((await call(null, 'POST', '/api/publico/ficha', { token: tok, values: { rg: '1' } })).status, 401, 'não grava sem a verificação');
  const wrong = await call(null, 'POST', '/api/publico/ficha/verificar', { token: tok, digits: '1234' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /4 tentativa/);
  const key = await fichaKey(tok, '11 95555-0002');
  const form = await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(tok)}`, undefined, { 'X-Ficha-Key': key });
  assert.equal(form.status, 200);
  assert.equal(form.data.values.name, 'Cliente Link');
  assert.ok(form.data.values.initial_notes === undefined, 'só campos externos');
  assert.ok(form.data.required.fields.includes('doc'));
  assert.deepEqual(form.data.documents.map((x) => x.type), ['identificacao', 'comprovante_endereco'], 'só identificação e comprovante de endereço');
  const sub = await call(null, 'POST', '/api/publico/ficha', { token: tok, key, values: { rg: '998877', mother_name: 'Mãe do Cliente', owner_id: 1 }, address: { cep: '20040020', street: 'Av. Rio Branco', number: '10', district: 'Centro', city: 'Rio de Janeiro', state: 'RJ' } });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  const up = await call(null, 'POST', '/api/publico/ficha/anexo', { token: tok, key, doc_type: 'identificacao', filename: 'rg.jpg', mime: 'image/jpeg', content_base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString('base64') });
  assert.equal(up.status, 200);
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.rg, '998877');
  assert.equal(d.owner_name, 'Cons 1', 'cliente não altera campos internos');
  assert.equal(d.addresses[0].city, 'Rio de Janeiro');
  assert.equal(d.attachments[0].source, 'cliente');
  assert.ok(d.tasks.some((t) => t.title === 'Conferir dados atualizados pelo cliente'));
  await call('c1', 'POST', `/api/cadastros/${c.data.id}/link-cliente/revogar`);
  assert.equal((await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(tok)}`)).status, 401);
  assert.equal((await call(null, 'GET', '/api/publico/ficha?token=invalido')).status, 401);
});

test('proposta: aceite exige canal e abre a ficha de pré-venda; recusa exige motivo', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Aceite', phone1: '11 95555-0003' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const p = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 100000, status: 'apresentada' });
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'aprovada' })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'aprovada', accepted_channel: 'whatsapp' })).status, 200);
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.proposals[0].accepted_channel, 'whatsapp');
  assert.ok(d.tasks.some((t) => t.type === 'pre_venda'));
  const p2 = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 90000, status: 'apresentada' });
  assert.equal((await call('c1', 'POST', `/api/propostas/${p2.data.id}/status`, { status: 'recusada' })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p2.data.id}/status`, { status: 'recusada', refusal_reason: 'parcela_alta' })).status, 200);
});

test('financeiro: gera parcelas, baixa pagamento, alerta atraso e respeita escopo', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Financeiro', phone1: '11 95555-0004' });
  const k = await call('c1', 'POST', '/api/contratos', { contact_id: c.data.id, credit_value: 200000, installment_value: 1500, due_day: 10, term_months: 12, contract_number: 'ADM-1', sale_value: 0 });
  assert.equal(k.status, 200);
  const past = new Date(Date.now() - 70 * 86400000).toISOString().slice(0, 10);
  const g = await call('c1', 'POST', `/api/contratos/${k.data.id}/gerar-parcelas`, { first_due_date: past });
  assert.equal(g.data.created, 12);
  assert.equal((await call('c1', 'POST', `/api/contratos/${k.data.id}/gerar-parcelas`, { first_due_date: past })).data.created, 0, 'não duplica');
  let fin = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/financeiro`)).data;
  assert.equal(fin.entries.length, 12);
  assert.ok(fin.summary.qtd_atrasado >= 2);
  const first = fin.entries.find((e) => e.installment_number === 1);
  assert.equal((await call('c1', 'PATCH', `/api/financeiro/${first.id}`, { action: 'pagar', payment_method: 'pix' })).status, 200);
  fin = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/financeiro`)).data;
  assert.equal(fin.entries.find((e) => e.id === first.id).display_status, 'pago');
  assert.equal(fin.summary.pago, 1500);
  // alerta de atraso vira tarefa (a rotina roda ao criar o app e periodicamente; aqui chamamos pela rota de rotina interna)
  require('../server/services/finance').overdueSweep(appDb);
  const tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
  assert.ok(tasks.some((t) => t.type === 'financeiro'));
  assert.equal((await call('c2', 'GET', `/api/cadastros/${c.data.id}/financeiro`)).status, 404);
  assert.equal((await call('c2', 'GET', '/api/financeiro')).data.rows.filter((r) => r.contact_id === c.data.id).length, 0);
  const rep = await call('gestor', 'GET', '/api/relatorios/financeiro?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z');
  assert.equal(rep.status, 200);
  assert.ok(rep.data.rows.length > 0);
});

test('link de cadastro: um ativo por vez, registra acessos e é revogado ao inativar o cadastro', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Link Único', phone1: '11 95555-0101' });
  const id = c.data.id;
  const l = await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`);
  assert.equal(l.status, 200);
  assert.equal((await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`)).status, 409, 'não gera outro com um ativo');
  const k1 = await fichaKey(l.data.token, '11 95555-0101');
  await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(l.data.token)}`, undefined, { 'X-Ficha-Key': k1 });
  await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(l.data.token)}`, undefined, { 'X-Ficha-Key': k1 });
  let d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.client_link.token, l.data.token, 'a equipe pode copiar o link ativo novamente');
  assert.equal(d.client_link.access_count, 1, 'recarregar em seguida não conta novo acesso');
  assert.ok(d.client_link.first_used_at);
  // revogado com o cadastro ativo: pode gerar outro
  await call('c1', 'POST', `/api/cadastros/${id}/link-cliente/revogar`, { reason: 'Enviado ao número errado' });
  const l2 = await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`);
  assert.equal(l2.status, 200);
  // inativar revoga automaticamente e bloqueia novos links
  assert.equal((await call('c1', 'PATCH', `/api/cadastros/${id}`, { active: false, inactive_reason: 'Sem interesse' })).status, 200);
  assert.equal((await call(null, 'GET', `/api/publico/ficha?token=${encodeURIComponent(l2.data.token)}`)).status, 401);
  assert.equal((await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`)).status, 400);
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.active, 0);
  assert.equal(d.client_link, null);
  assert.equal(d.client_links.length, 2);
  assert.ok(d.client_links.every((x) => x.status === 'revogado' && x.token === undefined));
  const inactive = (await call('c1', 'GET', '/api/cadastros?active=0')).data.rows;
  assert.ok(inactive.some((r) => r.id === id));
  assert.equal((await call('c1', 'PATCH', `/api/cadastros/${id}`, { active: true })).status, 200);
  assert.equal((await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`)).status, 200, 'reativado volta a gerar link');
});

test('documentos: equipe aprova direto, cliente aguarda validação, reprovação exige motivo e anexo vale para várias vendas', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Docs Vendas', phone1: '11 95555-0102' });
  const id = c.data.id;
  const o2 = await call('c1', 'POST', '/api/oportunidades', { contact_id: id, credit_value: 50000 });
  assert.equal(o2.status, 200, JSON.stringify(o2.data));
  let d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  const oppIds = d.opportunities.map((o) => o.id);
  assert.equal(oppIds.length, 2);
  const team = await call('c1', 'POST', `/api/cadastros/${id}/anexos`, { doc_type: 'comprovante_endereco', filename: 'luz.pdf', content_base64: PDF, opportunity_ids: oppIds });
  assert.equal(team.status, 200);
  const other = await call('c2', 'POST', '/api/cadastros', { name: 'Outro Dono', phone1: '11 95555-0103' });
  const foreignOpp = (await call('c2', 'GET', `/api/cadastros/${other.data.id}`)).data.opportunities[0].id;
  assert.equal((await call('c1', 'POST', `/api/cadastros/${id}/anexos`, { doc_type: 'outro', filename: 'x.pdf', content_base64: PDF, opportunity_ids: [foreignOpp] })).status, 400);
  const l = await call('c1', 'POST', `/api/cadastros/${id}/link-cliente`);
  const lk = await fichaKey(l.data.token, d.phone1 || d.whatsapp);
  await call(null, 'POST', '/api/publico/ficha/anexo', { token: l.data.token, key: lk, doc_type: 'identificacao', filename: 'rg.pdf', content_base64: PDF });
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  const fromTeam = d.attachments.find((a) => a.id === team.data.id);
  const fromClient = d.attachments.find((a) => a.source === 'cliente');
  assert.equal(fromTeam.status, 'aprovado');
  assert.deepEqual(fromTeam.opportunity_ids.sort(), [...oppIds].sort());
  assert.equal(fromClient.status, 'recebido');
  const idItem = d.sale_checklist.items.find((i) => i.key === 'doc:identificacao');
  assert.equal(idItem.ok, false, 'documento do cliente só conta depois de aprovado');
  assert.equal(idItem.status, 'recebido');
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${fromClient.id}`, { status: 'recusado' })).status, 400);
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${fromClient.id}`, { status: 'recusado', notes: 'Foto ilegível' })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.sale_checklist.items.find((i) => i.key === 'doc:identificacao').status, 'recusado');
  const again = await call(null, 'POST', '/api/publico/ficha/anexo', { token: l.data.token, key: lk, doc_type: 'identificacao', filename: 'rg2.pdf', content_base64: PDF });
  assert.equal(again.status, 200);
  const newest = (await call('c1', 'GET', `/api/cadastros/${id}`)).data.attachments.find((a) => a.filename === 'rg2.pdf');
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${newest.id}`, { status: 'aprovado' })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.sale_checklist.items.find((i) => i.key === 'doc:identificacao').ok, true);
  // Documentos obrigatórios: só identificação e comprovante de endereço
  assert.deepEqual(d.sale_checklist.items.filter((i) => i.group === 'Documentos').map((i) => i.key), ['doc:identificacao', 'doc:comprovante_endereco']);
  // vencido não conta
  const old = d.attachments.find((a) => a.id === team.data.id);
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${old.id}`, { valid_until: '2020-01-01' })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.sale_checklist.items.find((i) => i.key === 'doc:comprovante_endereco').status, 'vencido');
});

test('pós-venda: pesquisa NPS por link com histórico, cancelamento justificado e estratégia de lance', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Pós', phone1: '11 95555-0104' });
  const id = c.data.id;
  await completeForSale(id);
  let d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  await sellViaFlow('c1', d.opportunities[0].id, 200000, { group_code: 'G1', quota_code: '10' });
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  // Régua de onboarding (kanban): Onboarding (kit), Acessos, Estratégia, Satisfação, Indicações e Relacionamento
  assert.deepEqual(d.post_sale.map((p) => p.item), ['onboarding', 'acesso_cliente', 'estrategia_lance', 'nps', 'indicacao', 'relacionamento']);
  assert.deepEqual(d.post_sale.map((p) => p.label), ['Onboarding (kit)', 'Acessos', 'Estratégia', 'Satisfação', 'Indicações', 'Relacionamento']);
  assert.equal(d.post_sale.find((p) => p.item === 'nps').days, 45, 'NPS oficial em D+45');
  const k = d.contracts[0];
  // NPS
  const n1 = await call('c1', 'POST', `/api/cadastros/${id}/nps`, { contract_id: k.id });
  assert.equal(n1.status, 200, JSON.stringify(n1.data));
  assert.equal((await call('c1', 'POST', `/api/cadastros/${id}/nps`, {})).status, 409, 'uma pesquisa pendente por vez');
  assert.equal((await call('c1', 'POST', `/api/nps/${n1.data.id}/cancelar`, {})).status, 400, 'cancelamento exige justificativa');
  assert.equal((await call('c1', 'POST', `/api/nps/${n1.data.id}/cancelar`, { reason: 'Cliente pediu para responder depois' })).status, 200);
  assert.equal((await call(null, 'GET', `/api/publico/nps?token=${n1.data.token}`)).data.status, 'cancelada');
  const n2 = await call('c1', 'POST', `/api/cadastros/${id}/nps`, {});
  const form = await call(null, 'GET', `/api/publico/nps?token=${n2.data.token}`);
  assert.equal(form.status, 200);
  assert.equal(form.data.status, 'pendente');
  assert.equal(form.data.questions.length, 7, '7 pilares');
  assert.deepEqual(form.data.open_questions.map((x) => x.key), ['gargalo', 'destaque', 'melhoria']);
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n2.data.token, score: 11 })).status, 400);
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n2.data.token, score: 5, answers: { atendimento: 3 }, comment: 'Demorou' })).status, 200);
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n2.data.token, score: 9 })).status, 400, 'não responde duas vezes');
  assert.equal((await call('c1', 'POST', `/api/nps/${n2.data.id}/cancelar`, { reason: 'x' })).status, 400, 'respondida não é cancelada');
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.deepEqual(d.nps_surveys.map((n) => n.status), ['respondida', 'cancelada'], 'nada é excluído');
  assert.equal(d.nps_score, 5);
  assert.ok(d.nps_surveys[0].first_access_at);
  assert.ok(d.tasks.some((t) => t.type === 'pos_venda' && /NPS/.test(t.title)), 'detrator gera tarefa');
  // Estratégia de lance
  assert.equal((await call('c1', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'livre' })).status, 400, 'livre exige percentual');
  assert.equal((await call('c1', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'livre', bid_pct: 30, use_embedded: true, use_fgts: true })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${id}`)).data;
  assert.equal(d.bid_strategies[0].bid_pct, 30);
  assert.equal(d.bid_strategies[0].use_fgts, 1);
  assert.ok(d.post_sale.find((p) => p.item === 'estrategia_lance').done_at, 'marca o item do checklist');
  assert.equal((await call('c2', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: false })).status, 404, 'fora do escopo');
});

test('simulação registra data, hora e autor; proposta abre o simulador com nome e contato', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Maria Simulada', phone1: '11 95555-0105', whatsapp: '11 95555-0106' });
  const s = await call('c1', 'POST', `/api/cadastros/${c.data.id}/simulacao-rapida`, {});
  assert.equal(s.status, 200);
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.simulations[0].code, s.data.code);
  assert.equal(d.simulations[0].user_name, 'Cons 1');
  assert.equal(d.simulations[0].credit_value, null);
  const p = await call('c1', 'POST', `/api/cadastros/${c.data.id}/simulador-proposta`, {});
  assert.equal(p.status, 200);
  const u = new URL(p.data.url, 'http://localhost');
  assert.equal(u.searchParams.get('nome'), 'Maria Simulada');
  assert.equal(u.searchParams.get('contato').replace(/\D/g, ''), '11955550106', 'usa o WhatsApp do cliente');
  assert.equal((await call('leitor', 'POST', `/api/cadastros/${c.data.id}/simulador-proposta`, {})).status, 403);
});

const userId = async (email) => (await call('admin', 'GET', '/api/usuarios')).data.find((u) => u.email === email).id;

test('funil: passagem sequencial com critérios de entrada; voltar exige motivo; administrador força com justificativa', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Regras Funil', phone1: '11 94444-1001', origin: 'indicacao', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const st = (k) => stages.find((s) => s.key === k);
  assert.equal(opp.stage_id, st('lead').id, 'lead com contato entra em "Lead"');
  // Pular etapas não é permitido
  const skip = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('negociacao').id });
  assert.equal(skip.status, 400);
  assert.match(skip.data.error, /pular etapas/);
  // Lead → Tentativa de contato: exige ao menos uma tentativa registrada; registrar a atividade já avança o lead
  const crit = await call('c1', 'GET', `/api/oportunidades/${opp.id}/criterios`);
  assert.equal(crit.data.next_stage.key, 'tentativa');
  assert.deepEqual(crit.data.criteria.map((c) => c.key), ['tentativa_registrada']);
  const t0 = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('tentativa').id });
  assert.equal(t0.status, 400);
  assert.deepEqual(t0.data.details.missing.map((m) => m.key), ['tentativa_registrada']);
  assert.equal((await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'linkedin_enviado', notes: 'DM no LinkedIn' })).status, 200);
  assert.equal((await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data.stage_id, st('tentativa').id, 'atividade de contato leva o lead para Tentativa');
  // Tentativa → Qualificação: só com a triagem concluída (6 perguntas, com interesse); a qualificação detalhada é opcional
  const q = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('qualificado').id });
  assert.equal(q.status, 400);
  assert.deepEqual(q.data.details.missing.map((m) => m.key), ['triagem_concluida']);
  assert.match(q.data.details.missing[0].label, /Triagem concluída/);
  const part = await call('c1', 'PUT', `/api/oportunidades/${opp.id}/triagem`, { interesse: 'sim', dor: 'sim' });
  assert.equal(part.data.done, false);
  assert.equal(part.data.missing.length, 4);
  assert.equal((await call('c1', 'PUT', `/api/oportunidades/${opp.id}/triagem`, { impacto: 'xyz' })).status, 400, 'opção inválida');
  const cq = await call('c1', 'PUT', `/api/oportunidades/${opp.id}/triagem`, { impacto: 'curto', decisor: 'compartilhado', faixa_investimento: '1000_2000', faixa_renda: '6k_10k' });
  assert.equal(cq.status, 200, JSON.stringify(cq.data));
  assert.equal(cq.data.done, true);
  assert.equal(cq.data.moved, 'qualificado');
  assert.ok(cq.data.triaged_at);
  // A qualificação detalhada continua disponível (opcional)
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/concluir-qualificacao`, { fields: { objective_type: 'aquisicao', urgency: 'medio' } })).status, 200);
  // Voltar exige motivo
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('lead').id })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('lead').id, reason: 'Registrado por engano' })).status, 200);
  // Especialista não força; administrador força com justificativa (auditado)
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('r1').id, force: true, reason: 'x' })).status, 400);
  assert.equal((await call('admin', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('r1').id, force: true })).status, 400, 'forçar exige justificativa');
  const f = await call('admin', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('r1').id, force: true, reason: 'Migração de lead antigo com R1 marcada fora do CRM' });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  // Nutrição exige motivo e data de retorno
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('nutricao').id })).status, 400);
});

test('pipeline 0–7: Prospect vai direto para Tentativa; Ganho agenda a R1 e leva o lead para a coluna R1', async () => {
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const st = (k) => stages.find((s) => s.key === k);
  assert.deepEqual(stages.filter((s) => ['aberta', 'ganho'].includes(s.kind)).map((s) => s.key), ['prospect', 'lead', 'tentativa', 'qualificado', 'r1', 'r2', 'negociacao', 'venda']);
  assert.equal(st('qualificado').name, 'Qualificação');
  assert.ok(st('nutricao') && st('perdido'), 'Nutrição futura e Perdido (arquivados)');
  assert.ok(!st('r1_bolo') && !st('follow_up'), 'R1 bolo e Follow-up saíram do pipeline');
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Prospect Direto', phone1: '11 94444-1010', origin: 'indicacao', relationship: 'prospect' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  assert.equal(opp.stage_id, st('prospect').id);
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('tentativa').id })).status, 400, 'Prospect → Tentativa só com tentativa registrada');
  assert.equal((await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'tentativa_sem_atendimento', notes: 'Não atendeu' })).status, 200);
  assert.equal((await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data.stage_id, st('tentativa').id, 'Prospect vai direto para Tentativa ao registrar o contato');
  // Sem R1 agendada não entra em R1; pular etapas sem o "Ganho" não é permitido
  const noR1 = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('r1').id });
  assert.equal(noR1.status, 400);
  assert.match(noR1.data.error, /pular etapas/);
  // Contexto do pop-up: R1 com 30 minutos, R2 com 60
  const ctx = await call('c1', 'GET', `/api/r1/contexto?contact_id=${c.data.id}`);
  assert.equal(ctx.status, 200, JSON.stringify(ctx.data));
  assert.equal(ctx.data.title, '[R1] Prospect Direto | Vero Consórcios');
  assert.equal(ctx.data.duration_min, 30);
  assert.equal(ctx.data.google.configured, false);
  const ctx2 = await call('c1', 'GET', `/api/r1/contexto?contact_id=${c.data.id}&kind=r2`);
  assert.equal(ctx2.data.title, '[R2] Prospect Direto | Vero Consórcios');
  assert.equal(ctx2.data.duration_min, 60);
  const start = new Date(Date.now() + 2 * 86400000);
  start.setUTCHours(17, 0, 0, 0);
  const bad = await call('c1', 'POST', '/api/r1/agendar', { contact_id: c.data.id, start_at: start.toISOString(), end_at: start.toISOString() });
  assert.equal(bad.status, 400, 'término depois do início');
  const r1Body = { kind: 'r1', contact_id: c.data.id, opportunity_id: opp.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60000).toISOString(), email: 'prospect.direto@exemplo.com', video: true, move_to_stage: true };
  // Sem a triagem (6 perguntas), a R1 não é agendada
  const noTri = await call('c1', 'POST', '/api/reunioes/agendar', r1Body);
  assert.equal(noTri.status, 400);
  assert.match(noTri.data.error, /triagem/);
  // Triagem sem interesse também não libera a R1
  await triage('c1', c.data.id, { interesse: 'nao' });
  assert.match((await call('c1', 'POST', '/api/reunioes/agendar', r1Body)).data.error, /não demonstrou interesse/);
  // Triagem concluída com interesse: o lead vai para Qualificação e o "Ganho" agenda a R1 e leva o lead para a coluna R1
  const tri = await triage('c1', c.data.id);
  assert.equal(tri.data.moved, 'qualificado');
  const g1 = await call('c1', 'POST', '/api/reunioes/agendar', r1Body);
  assert.equal(g1.status, 200, JSON.stringify(g1.data));
  assert.equal(g1.data.kind, 'r1');
  assert.equal(g1.data.moved, true);
  assert.equal(g1.data.google.reason, 'nao_configurado');
  assert.match(g1.data.calendar_link, /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.match(g1.data.calendar_link, /add=prospect.direto%40exemplo.com/);
  const after = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(after.email, 'prospect.direto@exemplo.com', 'e-mail informado no agendamento completa o cadastro');
  assert.equal(after.opportunities[0].stage_id, st('r1').id);
  const full = (await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data;
  assert.ok(full.r1_won_at, 'data do ganho (R1) registrada');
  assert.equal(full.meetings.r1.state, 'agendada');
  const task = after.tasks.find((t) => t.id === g1.data.task_id);
  assert.equal(task.type, 'reuniao');
  assert.equal(task.meeting_kind, 'r1');
  assert.equal(Date.parse(task.ends_at) - Date.parse(task.due_at), 30 * 60000);
  // Pop-up direto na Qualificação → R1 (outro lead): agendar move junto
  const c2 = await call('c1', 'POST', '/api/cadastros', { name: 'Ganho Direto', phone1: '11 94445-2011', origin: 'site', relationship: 'lead' });
  const o2 = (await call('c1', 'GET', `/api/cadastros/${c2.data.id}`)).data.opportunities[0];
  await call('c1', 'POST', '/api/atividades', { contact_id: c2.data.id, type: 'mensagem_enviada', notes: 'WhatsApp' });
  await call('c1', 'POST', `/api/oportunidades/${o2.id}/concluir-qualificacao`, { fields: { objective_type: 'aquisicao', credit_value: 90000, urgency: 'medio', business_area: 'planejamento' } });
  const cq2 = await triage('c1', c2.data.id);
  assert.equal(cq2.data.moved, 'qualificado', 'Lead → (Tentativa) → Qualificação pela triagem');
  const g2 = await call('c1', 'POST', '/api/r1/agendar', { contact_id: c2.data.id, opportunity_id: o2.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60000).toISOString(), email: 'ganho.direto@exemplo.com', move_to_r1: true });
  assert.equal(g2.data.moved, true, 'Qualificação → R1 ao agendar');
  // Modelo da R1 em HTML: nome, foto e contato do especialista + nome do cliente
  await call('c1', 'PATCH', '/api/perfil', { whatsapp: '51 98912-1113', job_title: 'Especialista em consórcios' });
  const page = await fetch(`${base}/api/r1/modelo?task_id=${g1.data.task_id}`, { headers: { Cookie: sessions.c1 } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const htmlText = await page.text();
  assert.match(htmlText, /Cons 1/);
  assert.match(htmlText, /Prospect Direto/);
  assert.match(htmlText, /\(51\) 98912-1113/);
  assert.match(htmlText, /https:\/\/wa\.me\/5551989121113/);
  assert.match(htmlText, /data:image\/svg\+xml;base64/, 'sem foto: iniciais');
  assert.doesNotMatch(htmlText, /\{\{especialista_/);
  const js = await call('c1', 'GET', `/api/r1/modelo?task_id=${g1.data.task_id}&formato=json`);
  assert.equal(js.data.specialist, 'Cons 1');
  // Modelo personalizado pelo administrador
  assert.equal((await call('c1', 'PUT', '/api/r1/modelo-config', { html: '<html>x</html>' })).status, 403);
  assert.equal((await call('admin', 'PUT', '/api/r1/modelo-config', { html: 'sem tag' })).status, 400);
  assert.equal((await call('admin', 'PUT', '/api/r1/modelo-config', { html: '<html><body>{{especialista_nome}} · {{cliente_nome}} <script>alert(1)</script></body></html>' })).status, 200);
  const custom = await call('c1', 'GET', `/api/r1/modelo?task_id=${g1.data.task_id}&formato=json`);
  assert.match(custom.data.html, /Cons 1 · Prospect Direto/);
  assert.equal((await call('admin', 'PUT', '/api/r1/modelo-config', { html: '' })).data.custom, false);
  // Link da reunião informado à mão
  assert.equal((await call('c1', 'PATCH', `/api/tarefas/${task.id}/link`, { meeting_url: 'http://x' })).status, 400);
  assert.equal((await call('c1', 'PATCH', `/api/tarefas/${task.id}/link`, { meeting_url: 'https://meet.google.com/abc-defg-hij' })).status, 200);
});

test('R1 e R2: Não compareceu (NS), Remarcar (R), confirmar presença, Concluir e R2 realizada leva para Negociação', async () => {
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const st = (k) => stages.find((s) => s.key === k).id;
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Reuniões', phone1: '11 94445-2020', email: 'reunioes@exemplo.com', origin: 'indicacao', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'ligacao_realizada', notes: 'Conversa inicial' });
  await call('c1', 'POST', `/api/oportunidades/${opp.id}/concluir-qualificacao`, { fields: { objective_type: 'aquisicao', credit_category: 'imovel', credit_value: 250000, urgency: 'curto' } });
  const at = (days, h = 15) => {
    const d = new Date(Date.now() + days * 86400000);
    d.setUTCHours(h, 0, 0, 0);
    return { start_at: d.toISOString(), end_at: new Date(d.getTime() + 30 * 60000).toISOString() };
  };
  await triage('c1', c.data.id);
  const r1 = await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r1', contact_id: c.data.id, opportunity_id: opp.id, ...at(1), move_to_stage: true });
  assert.equal(r1.data.moved, true);
  const card = async () => (await call('c1', 'GET', `/api/funil?q=${encodeURIComponent('Cliente Reuniões')}`)).data.stages.flatMap((s) => s.cards).find((x) => x.id === opp.id);
  let k = await card();
  assert.equal(k.stage_key, 'r1');
  assert.equal(k.meetings.r1.state, 'agendada');
  assert.equal(k.meetings.r2, null, 'R2 ainda não agendada');
  assert.equal(typeof k.score, 'number');
  assert.ok(k.score >= 50 && k.score <= 100, `score ${k.score}`);
  assert.ok(['ok', 'atencao', 'estourado'].includes(k.sla.level));
  assert.equal(k.business_area, 'consorcio');
  // Cliente faltou: NS no cartão, que continua na coluna R1
  assert.equal((await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/resultado`, { result: 'xyz' })).status, 400);
  const ns = await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/resultado`, { result: 'nao_compareceu', notes: 'Não entrou na chamada' });
  assert.equal(ns.status, 200, JSON.stringify(ns.data));
  k = await card();
  assert.equal(k.stage_key, 'r1');
  assert.equal(k.meetings.r1.state, 'no_show');
  assert.equal(k.meetings.r1.no_shows, 1);
  assert.equal((await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/resultado`, { result: 'realizada' })).status, 400, 'reunião já encerrada');
  // Remarcar depois do no-show: nova reunião ligada à anterior (marca R)
  assert.equal((await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/remarcar`, at(-3))).status, 400, 'nova data no futuro');
  const re1 = await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/remarcar`, at(2));
  assert.equal(re1.status, 200, JSON.stringify(re1.data));
  k = await card();
  assert.equal(k.meetings.r1.state, 'remarcada');
  assert.equal(k.meetings.r1.task_id, re1.data.task_id);
  // Remarcar de novo, com motivo (a anterior fica como "remarcada")
  const re2 = await call('c1', 'POST', `/api/reunioes/${re1.data.task_id}/remarcar`, { ...at(3), reason: 'Cliente pediu outro horário' });
  assert.equal(re2.status, 200);
  const old = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.tasks.find((t) => t.id === re1.data.task_id);
  assert.equal(old.outcome, 'remarcada');
  k = await card();
  assert.equal(k.meetings.r1.reschedules, 2);
  // Presença confirmada pelo cliente
  assert.equal((await call('c1', 'POST', `/api/reunioes/${re2.data.task_id}/confirmar`, {})).status, 200);
  assert.equal((await card()).meetings.r1.confirmed, true);
  // R2 só depois da R1 realizada
  const r2early = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('r2') });
  assert.equal(r2early.status, 400);
  assert.deepEqual(r2early.data.details.missing.map((m) => m.key), ['r1_realizada', 'r2_agendada']);
  assert.equal((await call('c1', 'POST', `/api/reunioes/${re2.data.task_id}/resultado`, { result: 'realizada' })).status, 200);
  assert.equal((await card()).meetings.r1.state, 'realizada');
  const r2 = await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r2', contact_id: c.data.id, opportunity_id: opp.id, start_at: at(4).start_at, end_at: new Date(Date.parse(at(4).start_at) + 60 * 60000).toISOString(), move_to_stage: true });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  assert.equal(r2.data.kind, 'r2');
  assert.equal(r2.data.moved, true);
  assert.match(r2.data.title, /^\[R2\] Cliente Reuniões/);
  k = await card();
  assert.equal(k.stage_key, 'r2');
  assert.equal(k.meetings.r2.state, 'agendada');
  // Negociação só com proposta gerada (qualquer área): concluir a R2 sem proposta mantém o negócio em R2 com o aviso
  const neg0 = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('negociacao') });
  assert.equal(neg0.status, 400);
  assert.ok(neg0.data.details.missing.some((m) => m.key === 'proposta_gerada'));
  const done = await call('c1', 'POST', `/api/reunioes/${r2.data.task_id}/resultado`, { result: 'realizada', notes: 'Cliente gostou' });
  assert.equal(done.status, 200);
  assert.ok(!done.data.moved);
  assert.match(done.data.hint, /Gere a proposta/);
  assert.equal((await card()).stage_key, 'r2');
  // Proposta de seguros (sem plano de consórcio): exige descrição; ao gerar, o negócio vai para Negociação
  assert.equal((await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, area: 'seguros', credit_value: 1200 })).status, 400);
  assert.equal((await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, area: 'xyz', description: 'x' })).status, 400);
  const pr = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, area: 'seguros', description: 'Seguro de vida — capital R$ 500 mil, prêmio mensal R$ 180', credit_value: 500000 });
  assert.equal(pr.status, 200, JSON.stringify(pr.data));
  assert.equal(pr.data.moved, 'negociacao');
  assert.equal((await card()).stage_key, 'negociacao');
  const props = (await call('c1', 'GET', `/api/propostas?contact_id=${c.data.id}&area=seguros`)).data;
  const listed = props.rows.find((p) => p.id === pr.data.id);
  assert.ok(listed, 'aparece em Propostas');
  assert.equal(listed.area, 'seguros');
  // Outro usuário (leitura) não registra resultado
  assert.equal((await call('leitor', 'POST', `/api/reunioes/${r2.data.task_id}/confirmar`, {})).status, 403);
});

test('Perdido: só com ao menos uma atividade registrada e motivo MP (9 categorias); Direct conta como atividade', async () => {
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const lostId = stages.find((s) => s.kind === 'perdido').id;
  const mp = (await call('c1', 'GET', '/api/meta')).data.options.motivo_perda.filter((o) => o.active !== 0).map((o) => o.value);
  assert.deepEqual(mp, ['preco', 'momento', 'empresa', 'perfil', 'tempo', 'processo', 'cadastro', 'decisor', 'sem_contato']);
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Perdido', phone1: '11 94445-2030', origin: 'instagram', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const r = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: lostId, lost_reason: 'preco' });
  assert.equal(r.status, 400);
  assert.equal(r.data.details.needs_activity, true);
  assert.equal((await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'direct_enviado', notes: 'Direct pelo Instagram' })).status, 200);
  const ok = await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: lostId, lost_reason: 'sem_contato', lost_notes: 'Não respondeu em 7 dias' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const o = (await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data;
  assert.equal(o.status, 'perdida');
  assert.equal(o.lost_reason, 'sem_contato');
  // Administrador pode forçar (com justificativa) mesmo sem atividade
  const c2 = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Duplicado', phone1: '11 94445-2031', origin: 'site', relationship: 'lead' });
  const o2 = (await call('c1', 'GET', `/api/cadastros/${c2.data.id}`)).data.opportunities[0];
  assert.equal((await call('admin', 'POST', `/api/oportunidades/${o2.id}/etapa`, { stage_id: lostId, lost_reason: 'cadastro', force: true, reason: 'Cadastro duplicado' })).status, 200);
});

test('gestão do time: organograma e dashboard da squad para líder e administrador; especialista sem acesso', async () => {
  assert.equal((await call('c1', 'GET', '/api/time/organograma')).status, 403);
  assert.equal((await call('c1', 'GET', '/api/time/squad')).status, 403);
  const org = await call('gestor', 'GET', '/api/time/organograma');
  assert.equal(org.status, 200, JSON.stringify(org.data));
  const team = org.data.teams.find((t) => t.name === 'Equipe A');
  assert.ok(team, 'time do líder');
  assert.ok(team.members.some((m) => m.email === 'c1@t.com' || m.name === 'Cons 1'));
  assert.ok(['abertos', 'r1_mes', 'vendas_mes'].every((k) => k in team.totals));
  const sq = await call('admin', 'GET', '/api/time/squad');
  assert.equal(sq.status, 200, JSON.stringify(sq.data));
  const c1row = sq.data.rows.find((r) => r.nome === 'Cons 1');
  assert.ok(c1row, 'especialista na tabela');
  assert.ok(c1row.r1_agendadas >= 1);
  assert.ok(c1row.r1_no_show >= 1, 'no-show contado');
  assert.ok(c1row.r1_remarcadas >= 2, 'remarcações contadas');
  assert.ok(c1row.r2_realizadas >= 1);
  assert.ok(sq.data.funnel.some((f) => f.key === 'r2'), 'pipeline da squad com a coluna R2');
  assert.ok(sq.data.lost.some((l) => l.motivo === 'sem_contato'), 'motivos de perda (MP)');
});

test('Google Agenda: configuração pelo administrador, conexão do especialista e R1 com Google Meet e convite ao cliente', async () => {
  assert.equal((await call('c1', 'PUT', '/api/google/config', { client_id: 'x.apps.googleusercontent.com', client_secret: 's' })).status, 403);
  assert.equal((await call('admin', 'PUT', '/api/google/config', { client_id: 'abc' })).status, 400);
  const cfg = await call('admin', 'PUT', '/api/google/config', { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'segredo', public_url: 'https://crm.vero.test' });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.equal(cfg.data.configured, true);
  assert.equal(cfg.data.redirect_uri, 'https://crm.vero.test/api/google/retorno');
  const st = await call('c1', 'GET', '/api/google/status');
  assert.equal(st.data.client_id, undefined, 'especialista não vê o ID do cliente OAuth');
  assert.equal(st.data.connected, false);
  const con = await call('c1', 'POST', '/api/google/conectar');
  const authUrl = new URL(con.data.url);
  assert.equal(authUrl.host, 'accounts.google.com');
  assert.match(authUrl.searchParams.get('scope'), /calendar\.events/);
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  // Google simulado: troca do código, token de acesso e criação do evento com Meet
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      seen.push(['token', String(opts.body)]);
      const idt = `x.${Buffer.from(JSON.stringify({ email: 'consultor@gmail.com' })).toString('base64url')}.y`;
      return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, id_token: idt }), { status: 200 });
    }
    if (u.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
      seen.push([opts.method, u, opts.body ? JSON.parse(opts.body) : null]);
      return new Response(JSON.stringify({ id: 'evt1', hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc', htmlLink: 'https://calendar.google.com/event?eid=1' }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  try {
    const cb = await fetch(`${base}/api/google/retorno?code=abc&state=${authUrl.searchParams.get('state')}`, { redirect: 'manual' });
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), '/#/meu-cadastro?google=ok');
    const st2 = await call('c1', 'GET', '/api/google/status');
    assert.equal(st2.data.connected, true);
    assert.equal(st2.data.google_email, 'consultor@gmail.com');
    const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Meet', phone1: '11 94444-1020', email: 'cliente.meet@exemplo.com', origin: 'indicacao' });
    const start = new Date(Date.now() + 3 * 86400000);
    start.setUTCHours(17, 15, 0, 0);
    await triage('c1', c.data.id);
    const r = await call('c1', 'POST', '/api/r1/agendar', { contact_id: c.data.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 45 * 60000).toISOString(), video: true });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.google.synced, true);
    assert.equal(r.data.google.invited, true);
    assert.equal(r.data.meeting_url, 'https://meet.google.com/aaa-bbbb-ccc');
    const [method, url, ev] = seen.find((x) => x[0] === 'POST');
    assert.match(url, /conferenceDataVersion=1&sendUpdates=all/);
    assert.equal(ev.summary, '[R1] Cliente Meet | Vero Consórcios');
    assert.equal(ev.attendees[0].email, 'cliente.meet@exemplo.com');
    assert.equal(ev.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');
    assert.equal(Date.parse(ev.end.dateTime) - Date.parse(ev.start.dateTime), 45 * 60000);
    const task = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.tasks.find((t) => t.id === r.data.task_id);
    assert.equal(task.meeting_url, 'https://meet.google.com/aaa-bbbb-ccc');
    assert.equal(task.google_event_id, 'evt1');
    // Reagendar no CRM leva a mudança ao Google (mantém a duração)
    const later = new Date(start.getTime() + 86400000).toISOString();
    const up = await call('c1', 'PATCH', `/api/tarefas/${task.id}`, { due_at: later });
    assert.equal(up.data.google.synced, true);
    const patchCall = seen.find((x) => x[0] === 'PATCH');
    assert.match(patchCall[1], /events\/evt1/);
    assert.equal(Date.parse(patchCall[2].end.dateTime) - Date.parse(patchCall[2].start.dateTime), 45 * 60000);
    // Cancelar a R1 remove o evento (e o Google avisa o cliente)
    await call('c1', 'PATCH', `/api/tarefas/${task.id}`, { action: 'cancelar' });
    assert.ok(seen.some((x) => x[0] === 'DELETE' && /sendUpdates=all/.test(x[1])));
    assert.equal((await call('c1', 'POST', '/api/google/desconectar')).status, 200);
    assert.equal((await call('c1', 'GET', '/api/google/status')).data.connected, false);
  } finally {
    globalThis.fetch = realFetch;
    await call('admin', 'PUT', '/api/google/config', { client_id: '', client_secret: '', public_url: '' });
  }
});

/** Servidor SMTP de teste (local): guarda as linhas recebidas em got. */
async function fakeSmtp() {
  const net = require('node:net');
  const got = [];
  const server = net.createServer((sock) => {
    let data = false;
    let buf = '';
    sock.write('220 teste ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            sock.write('250 OK queued\r\n');
          } else got.push(line);
          continue;
        }
        got.push(line);
        if (/^EHLO/.test(line)) sock.write('250-teste\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH PLAIN/.test(line)) sock.write('235 ok\r\n');
        else if (/^(MAIL|RCPT)/.test(line)) sock.write('250 ok\r\n');
        else if (line === 'DATA') {
          data = true;
          sock.write('354 go\r\n');
        } else if (line === 'QUIT') sock.end('221 bye\r\n');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { got, port: server.address().port, close: () => server.close() };
}

test('R1 pelo Google Meet: link automático, confirmação por e-mail (noreply@) e "R1 feita" só quando alguém de fora da empresa entra', async () => {
  await call('admin', 'PUT', '/api/google/config', { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'segredo', public_url: 'https://crm.vero.test' });
  const smtp = await fakeSmtp();
  await call('admin', 'PUT', '/api/email/config', { host: '127.0.0.1', port: smtp.port, security: 'none', user: 'noreply@veroconsorciosbr.com.br', password: 'segredo' });
  const con = await call('c1', 'POST', '/api/google/conectar', { popup: true });
  const state = new URL(con.data.url).searchParams.get('state');
  assert.match(new URL(con.data.url).searchParams.get('scope'), /meetings\.space\.readonly/);
  const me = (await call('c1', 'GET', '/api/perfil')).data;
  let room = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      const idt = `x.${Buffer.from(JSON.stringify({ email: 'especialista@gmail.com', sub: '1001' })).toString('base64url')}.y`;
      return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, id_token: idt, scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/meetings.space.readonly openid email' }), { status: 200 });
    }
    if (u.startsWith('https://www.googleapis.com/calendar/v3/')) return new Response(JSON.stringify({ id: 'evt9', hangoutLink: 'https://meet.google.com/xyz-abcd-efg', htmlLink: 'https://calendar.google.com/e' }), { status: 200 });
    if (u.startsWith('https://meet.googleapis.com/v2/conferenceRecords?')) {
      assert.match(decodeURIComponent(u), /space\.meeting_code = "xyz-abcd-efg"/);
      return new Response(JSON.stringify(room.length ? { conferenceRecords: [{ name: 'conferenceRecords/r1' }] } : {}), { status: 200 });
    }
    if (u.startsWith('https://meet.googleapis.com/v2/conferenceRecords/r1/participants')) return new Response(JSON.stringify({ participants: room }), { status: 200 });
    return realFetch(url, opts);
  };
  try {
    const cb = await fetch(`${base}/api/google/retorno?code=abc&state=${state}`, { redirect: 'manual' });
    assert.equal(cb.headers.get('location'), '/#/meu-cadastro?google=ok&fechar=1', 'aberta pelo pop-up: a guia se fecha sozinha');
    const st = (await call('c1', 'GET', '/api/google/status')).data;
    assert.equal(st.meet_access, true);
    assert.equal(st.needs_reconnect, false);
    const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Presença', phone1: '11 94444-7070', email: 'cliente.presenca@exemplo.com', origin: 'indicacao' });
    const start = new Date(Date.now() + 10 * 60000);
    await triage('c1', c.data.id);
    const r = await call('c1', 'POST', '/api/r1/agendar', { contact_id: c.data.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60000).toISOString(), video: true, logo_url: 'https://crm.vero.test/img/vero-logo-dark.png' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.meeting_url, 'https://meet.google.com/xyz-abcd-efg', 'link do Meet salvo na R1 sem segundo passo');
    // Confirmação por e-mail para o cliente, remetente noreply@
    assert.equal(r.data.confirmation.sent, true, JSON.stringify(r.data.confirmation));
    assert.ok(smtp.got.includes('MAIL FROM:<noreply@veroconsorciosbr.com.br>'));
    assert.ok(smtp.got.includes('RCPT TO:<cliente.presenca@exemplo.com>'));
    const mailHtml = Buffer.from(smtp.got.join('\n').split('Content-Type: text/html; charset=utf-8')[1].split('\n\n')[1].split('--vero')[0].replace(/\s/g, ''), 'base64').toString('utf8');
    assert.match(mailHtml, /Entrar na reunião/);
    assert.match(mailHtml, /meet\.google\.com\/xyz-abcd-efg/);
    // Modelo da R1 liberado para baixar
    const dl = await fetch(`${base}/api/r1/modelo?task_id=${r.data.task_id}&baixar=1`, { headers: { Cookie: sessions.c1, 'X-Requested-With': 'crm' } });
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="R1 - Cliente Presenca\.html"/);
    const page = await dl.text();
    assert.match(page, /Cliente Presença/);
    assert.match(page, new RegExp(me.name));
    assert.ok(!/\{\{\s*especialista_nome\s*\}\}/.test(page));
    const presenca = () => call('c1', 'POST', `/api/tarefas/${r.data.task_id}/presenca`);
    // Ninguém na sala; depois só o especialista; depois o especialista e um colega da empresa: não conta
    assert.equal((await presenca()).data.status, 'aguardando');
    const t0 = new Date(start.getTime() + 60000).toISOString();
    room = [{ signedinUser: { user: 'users/1001', displayName: 'Outro Nome Na Conta' }, earliestStartTime: t0 }];
    assert.equal((await presenca()).data.status, 'aguardando', 'especialista sozinho não conta');
    room.push({ signedinUser: { user: 'users/2002', displayName: 'Administrador Teste' }, earliestStartTime: t0 });
    const adminName = (await call('admin', 'GET', '/api/perfil')).data.name;
    room[1].signedinUser.displayName = adminName;
    const p2 = (await presenca()).data;
    assert.equal(p2.status, 'aguardando', 'só pessoas da empresa não contam');
    assert.ok(p2.participants.every((p) => p.internal));
    // O cliente entra (convidado sem conta Google): R1 feita, no horário em que entrou
    const t1 = new Date(start.getTime() + 4 * 60000).toISOString();
    room.push({ anonymousUser: { displayName: 'Cliente Presença' }, earliestStartTime: t1 });
    room[2].anonymousUser.displayName = 'Cliente (celular)';
    const p3 = (await presenca()).data;
    assert.equal(p3.status, 'r1_feita', JSON.stringify(p3));
    assert.equal(p3.attended_at, t1);
    const rec = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
    const task = rec.tasks.find((t) => t.id === r.data.task_id);
    assert.equal(task.status, 'concluida');
    assert.equal(task.outcome, 'realizada');
    assert.equal(task.attendance_status, 'r1_feita');
    assert.equal(task.completed_at, t1);
    assert.ok(rec.activities?.some?.((a) => a.type === 'reuniao_realizada') ?? true);
    // Regra da etapa "R1 realizada" passa a valer para o negócio
    const opp = rec.opportunities[0];
    const chk = await call('c1', 'GET', `/api/oportunidades/${opp.id}`);
    assert.equal(chk.status, 200);
  } finally {
    globalThis.fetch = realFetch;
    smtp.close();
    await call('c1', 'POST', '/api/google/desconectar');
    await call('admin', 'PUT', '/api/google/config', { client_id: '', client_secret: '', public_url: '' });
    await call('admin', 'PUT', '/api/email/config', { host: '', user: '', password: '', clear_password: true });
  }
});

test('presença no Meet: classificação dos participantes e decisão', () => {
  const { DatabaseSync } = require('node:sqlite');
  const m = require('../server/services/meetings');
  assert.equal(m.meetCode('https://meet.google.com/abc-defg-hij?authuser=0'), 'abc-defg-hij');
  assert.equal(m.meetCode('https://zoom.us/j/1'), null);
  const one = [{ name: 'A', internal: true, joined_at: '2026-01-01T10:00:00Z' }];
  assert.equal(m.decideAttendance(one).status, 'aguardando');
  assert.equal(m.decideAttendance([...one, { name: 'B', internal: true, joined_at: '2026-01-01T10:01:00Z' }]).status, 'aguardando');
  const d = m.decideAttendance([{ name: 'A', internal: true, joined_at: '2026-01-01T10:05:00Z' }, { name: 'C', internal: false, joined_at: '2026-01-01T10:02:00Z' }]);
  assert.deepEqual(d, { status: 'r1_feita', at: '2026-01-01T10:05:00Z' }, 'vale o momento em que os dois estavam na sala');
  assert.equal(m.decideAttendance([{ name: 'C', internal: false, joined_at: 'x' }, { name: 'D', internal: false, joined_at: 'y' }]).status, 'r1_feita', 'dois de fora da empresa também contam');
  void DatabaseSync;
});

test('planos e administradoras: faixa de crédito com incremento, comissão em parcelas e visão restrita ao administrador', async () => {
  const plan = await ensurePlan();
  const chk = async (v) => (await call('c1', 'GET', `/api/planos/${plan.id}/verificar-credito?valor=${v}`)).data.error;
  assert.equal(await chk(150000), null);
  assert.match(await chk(155000), /de R\$/);
  assert.match(await chk(350000), /até/);
  assert.equal((await call('admin', 'POST', '/api/planos', { name: 'X', credit_min: 100000, credit_max: 185000, credit_step: 10000 })).status, 400, 'faixa precisa ser múltipla do incremento');
  assert.equal((await call('c1', 'POST', '/api/planos', { name: 'Y' })).status, 403);
  const admView = (await call('admin', 'GET', '/api/administradoras')).data.find((a) => a.id === plan.administrator_id);
  assert.equal(admView.commission_total, 0.6);
  const consView = (await call('c1', 'GET', '/api/administradoras')).data.find((a) => a.id === plan.administrator_id);
  assert.equal(consView.commercial_name, undefined, 'especialista não vê contatos e políticas');
  assert.equal(consView.name, 'Adm Teste');
});

test('venda: comissão em parcelas com carência, cancelamento com motivo concreto, estorno e índice por especialista', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Comissão', phone1: '11 94444-2002' });
  await completeForSale(c.data.id);
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  // Crédito fora do incremento do plano é recusado no termo de adesão
  const plan = await ensurePlan();
  const ps = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'conferido' })).status, 200);
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'contrato_assinado' })).status, 400, 'segue a sequência');
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'termo_adesao', plan_id: plan.id, quotas: [{ credit_value: 205000, group_code: 'G9', quota_code: '1', contract_number: 'X1' }] })).status, 400, 'crédito fora do incremento');
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'termo_adesao', plan_id: plan.id, quotas: [{ credit_value: 200000 }] })).status, 400, 'grupo, cota e contrato obrigatórios');
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'cancelar' })).status, 400);
  await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/cancelar`, { reason: 'refazer no teste' });
  const { sale } = await sellViaFlow('c1', opp.id, 200000);
  const s = (await call('c1', 'GET', `/api/vendas/${sale.id}`)).data;
  assert.equal(s.status, 'confirmada');
  assert.match(s.code, /^VD-/);
  // Comissões: 0,3% em carência de 7 dias + 3 parcelas de 0,1%
  const comm = (await call('c1', 'GET', '/api/comissoes')).data.rows.filter((r) => r.sale_id === sale.id);
  assert.deepEqual(comm.map((r) => r.amount).sort((a, b) => a - b), [200, 200, 200, 600]);
  const first = comm.find((r) => r.installment_no === 1);
  assert.equal(first.status, 'prevista');
  assert.equal((await call('admin', 'POST', '/api/comissoes/pagar', { ids: [first.id] })).status, 400, 'prevista não é paga');
  assert.equal((await call('c2', 'GET', '/api/comissoes')).data.rows.filter((r) => r.sale_id === sale.id).length, 0, 'outro especialista não vê');
  // Libera a primeira parcela (simula fim da carência) e paga
  appDb.prepare("UPDATE commission_entries SET release_on = '2000-01-01' WHERE id = ?").run(first.id);
  appDb.prepare("UPDATE commission_entries SET status = 'liberada' WHERE id = ?").run(first.id);
  assert.equal((await call('admin', 'POST', '/api/comissoes/pagar', { ids: [first.id] })).status, 200);
  // Cancelamento: especialista não registra; motivo concreto obrigatório
  assert.equal((await call('c1', 'POST', `/api/vendas/${sale.id}/cancelamento`, { reason: 'dificuldade_financeira', description: 'Perdeu o emprego no mês seguinte' })).status, 403);
  assert.equal((await call('gestor', 'POST', `/api/vendas/${sale.id}/cancelamento`, { reason: 'dificuldade_financeira', description: 'curto' })).status, 400);
  const cn = await call('gestor', 'POST', `/api/vendas/${sale.id}/cancelamento`, { reason: 'dificuldade_financeira', description: 'Cliente perdeu o emprego e pediu o cancelamento', responsible_id: await userId('c1@t.com') });
  assert.equal(cn.status, 200, JSON.stringify(cn.data));
  assert.equal(cn.data.chargeback, 600, 'estorna a parcela já paga');
  const after = (await call('c1', 'GET', '/api/comissoes')).data.rows.filter((r) => r.sale_id === sale.id);
  assert.ok(after.filter((r) => r.kind === 'comissao' && r.status !== 'paga').every((r) => r.status === 'cancelada'));
  assert.ok(after.some((r) => r.kind === 'estorno' && r.amount === -600));
  const ind = (await call('gestor', 'GET', '/api/cancelamentos/indicadores')).data.rows.find((r) => r.name === 'Cons 1');
  assert.ok(ind.cancelamentos >= 1 && ind.taxa > 0);
  assert.equal((await call('c1', 'GET', '/api/cancelamentos')).data.length >= 1, true);
});

test('proposta enviada inicia a régua de follow-up (Dia 0, 2, 5, 7 e 14); resposta negativa cria tarefa de revisão; aceite para a régua', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Esteira', phone1: '11 94444-3003' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const p = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 150000 });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'apresentada', sent_channel: 'whatsapp' })).status, 200);
  let tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows.filter((t) => t.type === 'follow_up_proposta');
  assert.deepEqual(tasks.map((t) => t.cadence_step).sort(), ['D0', 'D14', 'D2', 'D5', 'D7']);
  assert.ok(tasks.some((t) => t.cadence_step === 'D14' && t.priority === 'alta' && /Encerramento/.test(t.title)), 'o Dia 14 encerra o ciclo');
  // Dias corridos: nenhum passo cai no fim de semana (horário de Brasília)
  for (const t of tasks) assert.ok(![0, 6].includes(new Date(Date.parse(t.due_at) - 3 * 3600000).getUTCDay()), `${t.cadence_step} em dia útil`);
  const pan = (await call('c1', 'GET', '/api/propostas-panorama')).data;
  const row = pan.rows.find((r) => r.id === p.data.id);
  assert.ok(row.probability >= 5 && row.probability <= 95);
  assert.ok(row.next_followup);
  assert.equal(row.regua.length, 5);
  assert.equal(row.cadence_stage, row.next_step, 'a coluna do Kanban é o próximo passo da régua');
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/resposta`, { response: 'negativa' })).status, 200);
  tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
  assert.ok(tasks.some((t) => t.type === 'revisar_proposta'));
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'aprovada', accepted_channel: 'whatsapp' })).status, 200);
  tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
  assert.equal(tasks.filter((t) => t.type === 'follow_up_proposta').length, 0, 'aceite encerra a esteira');
  assert.ok((await call('c1', 'GET', '/api/pre-vendas')).data.rows.some((r) => r.proposal_id === p.data.id), 'aceite abre a pré-venda');
  // Nova proposta exige cadastro com nome e contato
  const semTel = await call('c1', 'POST', '/api/cadastros', { name: 'Sem Telefone', email: 'semtel@x.com' });
  assert.equal((await call('c1', 'POST', '/api/propostas/iniciar', { contact_id: semTel.data.id })).status, 400);
  const ini = await call('c1', 'POST', '/api/propostas/iniciar', { contact_id: c.data.id });
  assert.equal(ini.status, 200, JSON.stringify(ini.data));
  assert.match(ini.data.url, /nome=/);
});

test('distribuição: fila só para quem tem o módulo, roleta alterna especialistas e cria tarefa de primeiro contato', async () => {
  assert.equal((await call('c1', 'GET', '/api/distribuicao')).status, 403);
  const ids = [await userId('c1@t.com'), await userId('c2@t.com')];
  assert.equal((await call('gestor', 'PATCH', '/api/distribuicao/roleta', { participants: [] })).status, 400, 'só o administrador configura');
  const rr = await call('admin', 'PATCH', '/api/distribuicao/roleta', { mode: 'sequencial', participants: ids.map((user_id) => ({ user_id, active: true, weight: 1 })), first_contact_hours: 1 });
  assert.equal(rr.status, 200, JSON.stringify(rr.data));
  const leads = [];
  for (const n of [1, 2]) leads.push((await call('admin', 'POST', '/api/cadastros', { name: `Sem dono ${n}`, phone1: `11 93333-00${n}0`, owner_id: '' })).data.id);
  const q = (await call('admin', 'GET', '/api/distribuicao')).data;
  assert.ok(leads.every((id) => q.rows.some((r) => r.id === id)));
  const d = await call('admin', 'POST', '/api/distribuicao', { contact_ids: leads, method: 'roleta' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.deepEqual(d.data.result.map((r) => r.user_id).sort(), ids.slice().sort(), 'um para cada especialista');
  const t = (await call('admin', 'GET', `/api/tarefas?contact_id=${leads[0]}`)).data.rows;
  assert.ok(t.some((x) => x.type === 'primeiro_contato'));
});

test('metas por especialista e equipe; realizado considera vendas confirmadas; só o administrador cadastra', async () => {
  const month = todayStr().slice(0, 7);
  const c1 = await userId('c1@t.com');
  assert.equal((await call('c1', 'POST', '/api/metas', { month, items: [] })).status, 403);
  const r = await call('admin', 'POST', '/api/metas', { month, items: [{ scope: 'user', user_id: c1, target_credit: 1000000, target_sales: 5 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = (await call('c1', 'GET', `/api/metas?month=${month}`)).data;
  const me = b.people.find((p) => p.id === c1);
  assert.equal(me.target_credit, 1000000);
  assert.ok(me.realized_credit >= 200000, 'vendas confirmadas no mês contam');
  assert.equal(me.missing_credit, 1000000 - me.realized_credit);
  assert.equal(b.can_edit, false);
  const home = (await call('c1', 'GET', '/api/inicio')).data;
  assert.equal(home.goal.target_credit, 1000000);
  assert.ok(Array.isArray(home.actions));
});

test('permissões por módulo: perfil define o padrão e o administrador inclui ou retira telas por usuário', async () => {
  const c2 = await userId('c2@t.com');
  const u = (await call('admin', 'GET', '/api/usuarios')).data.find((x) => x.id === c2);
  assert.ok(!u.effective_modules.includes('distribuicao'));
  assert.equal((await call('c2', 'GET', '/api/distribuicao')).status, 403);
  const save = await call('admin', 'POST', '/api/usuarios', { ...u, id: c2, modules: { add: ['distribuicao', 'usuarios'], remove: ['metas'] } });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  const meta = (await call('c2', 'GET', '/api/meta')).data;
  assert.ok(meta.user.modules.includes('distribuicao'));
  assert.ok(!meta.user.modules.includes('metas'));
  assert.ok(!meta.user.modules.includes('usuarios'), 'Usuários é exclusivo do administrador');
  assert.equal((await call('c2', 'GET', '/api/distribuicao')).status, 200);
  assert.equal((await call('c2', 'GET', '/api/permissoes')).status, 403);
  const m = (await call('admin', 'GET', '/api/permissoes')).data;
  assert.equal(m.roles.find((r) => r.key === 'gestor').label, 'Líder de equipe');
  await call('admin', 'POST', '/api/usuarios', { ...u, id: c2, modules: { add: [], remove: [] } });
});

test('treinamentos: material com questionário, nota mínima, obrigatório por perfil e acompanhamento', async () => {
  const t = await call('admin', 'POST', '/api/treinamentos', {
    title: 'Como funciona o lance embutido', category: 'lances', kind: 'texto', content: 'O lance embutido usa parte da carta…', required_roles: ['consultor'], pass_score: 100,
    quiz: [{ question: 'O lance embutido usa…', options: ['recursos próprios', 'parte do crédito'], correct: 1 }],
  });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal((await call('c1', 'POST', '/api/treinamentos', { title: 'x' })).status, 403);
  const list = (await call('c1', 'GET', '/api/treinamentos')).data;
  assert.ok(list.summary.obrigatorios_pendentes >= 1);
  const open = (await call('c1', 'GET', `/api/treinamentos/${t.data.id}`)).data;
  assert.equal(open.quiz[0].correct, undefined, 'gabarito não vai para o especialista');
  assert.equal((await call('c1', 'POST', `/api/treinamentos/${t.data.id}/concluir`, { answers: [0] })).data.passed, false);
  assert.equal((await call('c1', 'POST', `/api/treinamentos/${t.data.id}/concluir`, { answers: [1] })).data.passed, true);
  const tr = (await call('admin', 'GET', '/api/treinamentos/acompanhamento')).data;
  const row = tr.users.find((x) => x.name === 'Cons 1');
  assert.equal(row.cells.find((c) => c.training_id === t.data.id).status, 'concluido');
  assert.equal((await call('c1', 'GET', '/api/treinamentos/acompanhamento')).status, 403);
});

test('ficha do cliente: acesso e conclusão pelo link atualizam a pré-venda; conclusão exige ficha completa', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Link PV', phone1: '11 94444-4004' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const ps = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  let d = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}`)).data;
  assert.equal(d.status, 'link_gerado');
  const token = d.link_url.split('/ficha/')[1];
  const key = await fichaKey(token, '11 94444-4004');
  assert.equal((await call(null, 'GET', `/api/publico/ficha?token=${token}`, undefined, { 'X-Ficha-Key': key })).status, 200);
  d = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}`)).data;
  assert.equal(d.status, 'acessado');
  const inc = await call(null, 'POST', '/api/publico/ficha/concluir', { token, key });
  assert.equal(inc.status, 400, 'ficha incompleta');
  const miss = inc.data.details.missing.map((m) => m.key);
  assert.ok(miss.includes('doc'), 'lista os campos que faltam (destacados em vermelho na ficha)');
  for (const k of ['rg_issuer', 'bank', 'pay_first_method', 'pay_method', 'confirm_call_at', 'consents']) assert.ok(miss.includes(k), `exige ${k}`);
  await completeForSale(c.data.id);
  const ficha = async () => (await call(null, 'GET', `/api/publico/ficha?token=${token}`, undefined, { 'X-Ficha-Key': key })).data;
  let f = await ficha();
  assert.ok(!('phone2' in f.values), 'ficha sem telefone 2');
  assert.ok(['rg_issuer', 'bank_name', 'bank_agency', 'bank_account', 'pay_first_method', 'pay_method', 'confirm_call_at'].every((k) => k in f.values));
  assert.deepEqual(f.pay_methods.map((m) => m.value), ['pix', 'boleto', 'cartao']);
  // Rascunho automático: guardado sem validação e devolvido quando o cliente volta
  assert.equal((await call(null, 'POST', '/api/publico/ficha/rascunho', { token, draft: { values: {} } })).status, 401, 'rascunho exige a confirmação dos 4 dígitos');
  assert.equal((await call(null, 'POST', '/api/publico/ficha/rascunho', { token, key, draft: { values: { bank_name: 'Banco Rascunho', bank_account: '12' }, address: { cep: '01310' } } })).status, 200);
  f = await ficha();
  assert.equal(f.draft.values.bank_name, 'Banco Rascunho');
  assert.ok(f.draft_at);
  // Travas: conta sem dígito, forma de pagamento fora da lista e ligação fora do horário
  assert.equal((await call(null, 'POST', '/api/publico/ficha', { token, key, values: { bank_account: 'abc' } })).status, 400);
  assert.equal((await call(null, 'POST', '/api/publico/ficha', { token, key, values: { pay_method: 'cheque' } })).status, 400);
  const at = (days, utcHour) => {
    const t = new Date(Date.now() + days * 86400000);
    t.setUTCHours(utcHour, 0, 0, 0);
    while (new Date(t.getTime() - 3 * 3600000).getUTCDay() === 0) t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString();
  };
  assert.equal((await call(null, 'POST', '/api/publico/ficha', { token, key, values: { confirm_call_at: at(2, 2) } })).status, 400, '23h: fora do horário');
  assert.equal((await call(null, 'POST', '/api/publico/ficha', { token, key, values: { confirm_call_at: at(90, 17) } })).status, 400, 'mais de 60 dias');
  const slot = at(2, 17);
  const ok = await call(null, 'POST', '/api/publico/ficha', { token, key, values: { rg_issuer: 'ssp/sp', bank_name: 'Banco Teste', bank_agency: '1234', bank_account: '12345-6', pay_first_method: 'pix', pay_method: 'boleto', confirm_call_at: slot } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  f = await ficha();
  assert.equal(f.values.rg_issuer, 'SSP/SP');
  assert.equal(f.values.confirm_call_at, slot);
  assert.equal(f.draft, null, 'salvar limpa o rascunho');
  let cd = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  const callTask = cd.tasks.find((t) => t.status === 'pendente' && /Ligação de confirmação/.test(t.title));
  assert.ok(callTask && callTask.due_at === slot, 'ligação de confirmação agendada para o especialista');
  // Conclusão: aceites da LGPD e da veracidade são obrigatórios e ficam registrados
  const noConsent = await call(null, 'POST', '/api/publico/ficha/concluir', { token, key });
  assert.equal(noConsent.status, 400);
  assert.deepEqual(noConsent.data.details.missing.map((m) => m.key), ['consents']);
  assert.equal((await call(null, 'POST', '/api/publico/ficha/concluir', { token, key, consents: { lgpd: true, veracidade: true } })).status, 200);
  f = await ficha();
  assert.ok(f.consented_at, 'aceite registrado com data e hora');
  d = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}`)).data;
  assert.equal(d.status, 'preenchido');
  // Suporte pelo botão fixo da página: tarefa e aviso para o especialista; um pedido a cada 2 minutos
  assert.equal((await call(null, 'POST', '/api/publico/ficha/suporte', { token, message: '' })).status, 400);
  const sup = await call(null, 'POST', '/api/publico/ficha/suporte', { token, message: 'Não sei qual comprovante de endereço enviar.' });
  assert.equal(sup.status, 200, JSON.stringify(sup.data));
  assert.equal((await call(null, 'POST', '/api/publico/ficha/suporte', { token, message: 'De novo' })).status, 429);
  cd = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.ok(cd.tasks.some((t) => t.status === 'pendente' && t.title === 'Cliente pediu suporte na ficha cadastral'));
});

test('meu cadastro: dados do próprio usuário, foto validada e e-mail mantido pelo administrador', async () => {
  const p = await call('c1', 'GET', '/api/perfil');
  assert.equal(p.status, 200);
  assert.equal(p.data.role_label, 'Especialista');
  const r = await call('c1', 'PATCH', '/api/perfil', { name: 'Cons 1', job_title: 'Especialista imobiliário', phone: '(11) 98888-0000', email: 'hack@x.com', specialties: ['imovel', 'invalida'], bio: 'Ajudo famílias a planejar a casa própria.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.email, 'c1@t.com', 'e-mail não muda pelo próprio usuário');
  assert.deepEqual(r.data.specialties, ['imovel']);
  assert.equal((await call('c1', 'PATCH', '/api/perfil', { phone: '123' })).status, 400);
  assert.equal((await call('c1', 'POST', '/api/perfil/foto', { photo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 400);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await call('c1', 'POST', '/api/perfil/foto', { photo: png })).status, 200);
  const meta = (await call('c1', 'GET', '/api/meta')).data;
  assert.equal(meta.user.photo, png);
  assert.equal(meta.user.job_title, 'Especialista imobiliário');
});

test('alterar senha: confere a atual, exige confirmação e política mínima e encerra as outras sessões', async () => {
  await call('admin', 'POST', '/api/usuarios', { name: 'Senha Teste', email: 'senha@t.com', role: 'consultor', password: 'inicial123' });
  await login('pw1', 'senha@t.com', 'inicial123');
  await login('pw2', 'senha@t.com', 'inicial123');
  assert.equal((await call('pw1', 'POST', '/api/me/senha', { current: 'errada123', password: 'NovaSenha2026', confirm: 'NovaSenha2026' })).status, 400);
  assert.equal((await call('pw1', 'POST', '/api/me/senha', { current: 'inicial123', password: 'NovaSenha2026', confirm: 'Outra2026' })).status, 400, 'confirmação diferente');
  assert.equal((await call('pw1', 'POST', '/api/me/senha', { current: 'inicial123', password: 'somenteletras', confirm: 'somenteletras' })).status, 400, 'precisa de números');
  assert.equal((await call('pw1', 'POST', '/api/me/senha', { current: 'inicial123', password: 'senha2026x', confirm: 'senha2026x' })).status, 400, 'não pode conter o e-mail');
  const ok = await call('pw1', 'POST', '/api/me/senha', { current: 'inicial123', password: 'Casa-Propria-2027', confirm: 'Casa-Propria-2027' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.sessions_ended, 1);
  assert.equal((await call('pw1', 'GET', '/api/me')).status, 200, 'sessão atual continua');
  assert.equal((await call('pw2', 'GET', '/api/me')).status, 401, 'outra sessão encerrada');
  assert.equal((await call(null, 'POST', '/api/login', { email: 'senha@t.com', password: 'inicial123' })).status, 401);
  const n = (await call('pw1', 'GET', '/api/notificacoes')).data;
  assert.ok(n.rows.some((x) => x.kind === 'seguranca'));
});

test('novo especialista: troca obrigatória da senha provisória, trilha de integração e treinamento de consórcios liberado no fim', async () => {
  const cr = await call('admin', 'POST', '/api/usuarios', { name: 'Novo Especialista', email: 'novo.esp@t.com', role: 'consultor', password: 'provisoria1' });
  assert.equal(cr.status, 200, JSON.stringify(cr.data));
  await login('novo', 'novo.esp@t.com', 'provisoria1');
  const meta = (await call('novo', 'GET', '/api/meta')).data;
  assert.equal(meta.user.must_change_password, true);
  const blocked = await call('novo', 'GET', '/api/funil');
  assert.equal(blocked.status, 403, 'plataforma bloqueada até trocar a senha');
  assert.equal(blocked.data.details.code, 'troca_senha');
  let st = (await call('novo', 'GET', '/api/integracao')).data;
  assert.equal(st.active, true);
  assert.equal(st.steps[0].key, 'senha');
  assert.equal(st.steps[0].done, false);
  const ch = await call('novo', 'POST', '/api/me/senha', { current: 'provisoria1', password: 'Vero-Consorcio-2026', confirm: 'Vero-Consorcio-2026' });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
  assert.equal((await call('novo', 'GET', '/api/funil')).status, 200, 'liberado depois da troca');
  st = (await call('novo', 'GET', '/api/integracao')).data;
  assert.deepEqual(st.steps.map((x) => [x.key, x.done]), [['senha', true], ['perfil', false], ['marca', false], ['configuracao', false], ['consorcios', false]]);
  assert.equal(st.trainings_unlocked, false);
  // Treinamento de consórcios oculto até concluir as etapas 1 a 4
  const before = (await call('novo', 'GET', '/api/treinamentos')).data.items;
  assert.ok(!before.some((t) => t.track === 'consorcios'));
  assert.equal(st.trainings.length, 7);
  assert.equal((await call('novo', 'POST', '/api/integracao/marca/concluir')).status, 400, 'etapas em ordem: falta Meu cadastro');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await call('novo', 'POST', '/api/perfil/foto', { photo: png });
  await call('novo', 'PATCH', '/api/perfil', { whatsapp: '(51) 98888-7777', job_title: 'Especialista em consórcios' });
  assert.equal((await call('novo', 'POST', '/api/integracao/marca/concluir')).status, 200);
  assert.equal((await call('novo', 'POST', '/api/integracao/senha/concluir')).status, 400, 'etapa automática');
  st = (await call('novo', 'POST', '/api/integracao/configuracao/concluir')).data;
  assert.equal(st.trainings_unlocked, true);
  const after = (await call('novo', 'GET', '/api/treinamentos')).data.items.filter((t) => t.track === 'consorcios');
  assert.equal(after.length, 7);
  assert.ok(after.every((t) => t.required), 'obrigatórios para especialistas');
  // Conclui a trilha: notifica a liderança
  for (const t of after) {
    const full = (await call('novo', 'GET', `/api/treinamentos/${t.id}`)).data;
    const quiz = (await call('admin', 'GET', `/api/treinamentos/${t.id}`)).data.quiz;
    const r = await call('novo', 'POST', `/api/treinamentos/${t.id}/concluir`, { answers: quiz.map((q) => q.correct) });
    assert.equal(r.data.passed, true, full.title);
  }
  st = (await call('novo', 'GET', '/api/integracao')).data;
  assert.equal(st.complete, true);
  const n = (await call('admin', 'GET', '/api/notificacoes')).data.rows;
  assert.ok(n.some((x) => /Novo Especialista concluiu a integração/.test(x.title)));
  // Usuário antigo (sem trilha) vê os treinamentos normalmente
  assert.ok((await call('c1', 'GET', '/api/treinamentos')).data.items.some((t) => t.track === 'consorcios'));
});

test('notificações: lead distribuído avisa o especialista; leitura individual e geral', async () => {
  const c = await call('admin', 'POST', '/api/cadastros', { name: 'Lead Notificado', phone1: '11 94444-5005', owner_id: '' });
  const c1 = await userId('c1@t.com');
  await call('admin', 'POST', '/api/distribuicao', { contact_ids: [c.data.id], method: 'manual', user_id: c1 });
  const n = (await call('c1', 'GET', '/api/notificacoes')).data;
  const item = n.rows.find((x) => x.kind === 'lead_distribuido' && x.link === `#/leads/${c.data.id}`);
  assert.ok(item, 'notificação criada');
  assert.ok(n.unread >= 1);
  await call('c1', 'POST', '/api/notificacoes/lidas', { ids: [item.id] });
  assert.ok((await call('c1', 'GET', '/api/notificacoes')).data.rows.find((x) => x.id === item.id).read_at);
  await call('c1', 'POST', '/api/notificacoes/lidas', { all: true });
  assert.equal((await call('c1', 'GET', '/api/notificacoes')).data.unread, 0);
  assert.equal((await call('c2', 'POST', '/api/notificacoes/lidas', { ids: [item.id] })).data.updated, 0, 'não marca a de outro usuário');
});

test('funil: valor pela proposta, busca por telefone/e-mail, categoria e ações em massa (etapa e responsável)', async () => {
  const a = await call('c1', 'POST', '/api/cadastros', { name: 'Massa Um', phone1: '21 97777-1234', email: 'massa.um@x.com', relationship: 'lead', origin: 'site', credit_category: 'imovel' });
  const b = await call('c1', 'POST', '/api/cadastros', { name: 'Massa Dois', phone1: '21 97777-5678', relationship: 'lead', origin: 'site' });
  const oa = (await call('c1', 'GET', `/api/cadastros/${a.data.id}`)).data.opportunities[0];
  const ob = (await call('c1', 'GET', `/api/cadastros/${b.data.id}`)).data.opportunities[0];
  await call('c1', 'POST', '/api/propostas', { opportunity_id: oa.id, credit_value: 230000 });
  const f = (await call('c1', 'GET', '/api/funil?q=977771234')).data;
  const card = f.stages.flatMap((s) => s.cards).find((x) => x.id === oa.id);
  assert.ok(card, 'busca por telefone');
  assert.equal(card.deal_value, 230000);
  assert.equal(card.deal_value_source, 'proposta');
  assert.ok((await call('c1', 'GET', '/api/funil?q=massa.um@x')).data.stages.some((s) => s.cards.some((x) => x.id === oa.id)), 'busca por e-mail');
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const st = (k) => stages.find((s) => s.key === k).id;
  const noWork = await call('c1', 'POST', '/api/oportunidades/lote', { ids: [oa.id, ob.id], action: 'etapa', stage_id: st('perdido'), lost_reason: 'momento' });
  assert.equal(noWork.data.failed, 2, 'perdido exige ao menos uma atividade');
  for (const x of [a, b]) await call('c1', 'POST', '/api/atividades', { contact_id: x.data.id, type: 'tentativa_sem_atendimento' });
  const lost = await call('c1', 'POST', '/api/oportunidades/lote', { ids: [oa.id, ob.id], action: 'etapa', stage_id: st('perdido'), lost_reason: 'momento' });
  assert.equal(lost.status, 200, JSON.stringify(lost.data));
  assert.equal(lost.data.done, 2);
  const skip = await call('c1', 'POST', '/api/oportunidades/lote', { ids: [oa.id], action: 'etapa', stage_id: st('negociacao'), reason: 'teste' });
  assert.equal(skip.data.failed, 1, 'regras do funil valem na ação em massa');
  assert.equal((await call('c1', 'POST', '/api/oportunidades/lote', { ids: [ob.id], action: 'responsavel', owner_id: await userId('gestor@t.com') })).status, 403);
  const c2 = await userId('c2@t.com');
  assert.equal((await call('gestor', 'POST', '/api/oportunidades/lote', { ids: [ob.id], action: 'responsavel', owner_id: c2 })).status, 403, 'fora da equipe do líder');
  const tr = await call('admin', 'POST', '/api/oportunidades/lote', { ids: [ob.id], action: 'responsavel', owner_id: c2, stage_id: st('lead'), reason: 'Redistribuição' });
  assert.equal(tr.status, 200, JSON.stringify(tr.data));
  assert.equal(tr.data.done, 1, JSON.stringify(tr.data));
  const moved = (await call('admin', 'GET', `/api/oportunidades/${ob.id}`)).data;
  assert.equal(moved.owner_id, c2);
  assert.equal(moved.stage_id, st('lead'));
  assert.equal((await call('admin', 'GET', `/api/cadastros/${b.data.id}`)).data.owner_id, c2, 'cadastro acompanha');
  assert.ok((await call('c2', 'GET', '/api/notificacoes')).data.rows.some((x) => x.kind === 'transferencia'));
});

test('exportação CSV só para o administrador; lista da discadora continua liberada', async () => {
  assert.equal((await call('gestor', 'GET', '/api/exportar/oportunidades')).status, 403);
  assert.equal((await call('c1', 'GET', '/api/exportar/propostas')).status, 403);
  assert.equal((await call('admin', 'GET', '/api/exportar/oportunidades')).status, 200);
  assert.equal((await call('c1', 'GET', '/api/exportar/lista_discadora')).status, 200);
});

test('propostas: recusa exige motivo, agenda a retomada e alimenta os motivos de recusa', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Recusa Motivo', phone1: '11 94444-6006' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const p = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 120000, status: 'apresentada' });
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'recusada' })).status, 400);
  const past = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'recusada', refusal_reason: 'nao_e_momento', retake_at: past })).status, 400, 'retomada no futuro');
  const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'recusada', refusal_reason: 'nao_e_momento', refusal_notes: 'Volta em um mês', retake_at: future })).status, 200);
  const t = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
  assert.ok(t.some((x) => x.type === 'retorno' && x.due_at.startsWith(future)));
  const pan = (await call('c1', 'GET', '/api/propostas-panorama?status=recusada')).data;
  const reason = pan.summary.recusas_por_motivo.find((r) => r.reason === 'nao_e_momento');
  assert.ok(reason && reason.count >= 1 && reason.recuperavel);
  assert.equal(pan.rows.find((r) => r.id === p.data.id).refusal_notes, 'Volta em um mês');
});

test('clientes: colunas, responsável pós-venda e filtros por situação, PF/PJ e categoria', async () => {
  const r = (await call('c1', 'GET', '/api/clientes')).data;
  assert.ok(r.rows.length >= 1);
  const row = r.rows[0];
  for (const k of ['code', 'name', 'active', 'postsale_name', 'seller_name', 'cartas', 'credit_total', 'categories', 'next_action', 'last_activity']) assert.ok(k in row, k);
  assert.ok(r.rows.every((x) => x.seller_name === 'Cons 1' || x.postsale_name), 'especialista vê só os próprios');
  const all = (await call('admin', 'GET', '/api/clientes')).data.total;
  assert.ok(all >= r.total);
  assert.ok((await call('admin', 'GET', '/api/clientes?category=so_imovel')).data.rows.every((x) => x.categories.length === 1 && x.categories[0] === 'imovel'));
  assert.ok((await call('admin', 'GET', '/api/clientes?category=ambas')).data.rows.every((x) => x.categories.length > 1));
  assert.equal((await call('admin', 'GET', '/api/clientes?kind=PJ')).data.rows.filter((x) => x.kind !== 'PJ').length, 0);
  assert.equal((await call('admin', 'GET', '/api/clientes?active=0')).data.rows.filter((x) => x.active).length, 0);
});

test('pós-venda: checklist automático, responsável, NPS com motivo e tratativa, estratégia de lance com histórico', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente PosVenda', phone1: '11 94444-7007' });
  await completeForSale(c.data.id);
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const { sale } = await sellViaFlow('c1', opp.id, 150000);
  let ov = (await call('c1', 'GET', '/api/pos-venda?status=')).data;
  let row = ov.rows.find((x) => x.id === c.data.id);
  assert.ok(row, 'cliente entra no pós-venda após o pagamento');
  assert.equal(row.checklist[0].item, 'onboarding', 'régua começa no onboarding (kit)');
  assert.ok(row.checklist.every((i) => i.desc), 'cada etapa tem a descrição da régua');
  assert.equal(row.postsale_name, 'Cons 1', 'padrão: especialista da venda');
  const g = await userId('gestor@t.com');
  assert.equal((await call('c1', 'POST', `/api/pos-venda/${c.data.id}/responsavel`, { user_id: g })).status, 403);
  assert.equal((await call('gestor', 'POST', `/api/pos-venda/${c.data.id}/responsavel`, { user_id: g })).status, 200);
  // NPS detrator com motivo → alerta, tarefa urgente e tratativa
  const n = (await call('c1', 'POST', `/api/cadastros/${c.data.id}/nps`, {})).data;
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n.token, score: 3, reason: 'motivo_inexistente' })).status, 400);
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n.token, score: 3, reason: 'demora', comment: 'Demoraram a responder' })).status, 200);
  let nb = (await call('c1', 'GET', '/api/pos-venda/nps')).data;
  assert.ok(nb.alerts.some((a) => a.kind === 'detrator' && a.survey_id === n.id));
  assert.ok(nb.summary.motivos.some((m) => m.reason === 'demora'));
  assert.equal((await call('c1', 'POST', `/api/pos-venda/nps/${n.id}/tratativa`, { notes: 'curta' })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/pos-venda/nps/${n.id}/tratativa`, { notes: 'Liguei, pedi desculpas e combinei retorno semanal.' })).status, 200);
  nb = (await call('c1', 'GET', '/api/pos-venda/nps')).data;
  assert.ok(!nb.alerts.some((a) => a.kind === 'detrator' && a.survey_id === n.id));
  assert.ok(nb.rows.find((x) => x.id === n.id).treated_by_name);
  // Estratégia de lance: cada alteração vai para o histórico
  const k = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.contracts[0];
  await call('c1', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'embutido' });
  await call('c1', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'livre', bid_pct: 20 });
  const h = (await call('c1', 'GET', `/api/pos-venda/lances/${k.id}/historico`)).data.history;
  assert.equal(h.length, 2);
  assert.equal(h[0].bid_type, 'livre');
  assert.deepEqual(h.map((x) => x.seq), [2, 1], 'histórico numerado');
  assert.ok(h[0].created_by_name && h[0].created_at);
  const lb = (await call('c1', 'GET', '/api/pos-venda/lances')).data;
  assert.equal(lb.rows.find((x) => x.id === k.id).changes, 2);
  ov = (await call('c1', 'GET', '/api/pos-venda?status=')).data;
  row = ov.rows.find((x) => x.id === c.data.id);
  assert.ok(row.checklist.find((i) => i.item === 'estrategia_lance').done_at);
  assert.equal((await call('c2', 'GET', `/api/pos-venda/lances/${k.id}/historico`)).status, 404, 'fora do escopo');
  assert.ok(sale.id);
});

test('pré-venda com 4 cotas: termo com grupo/cota/contrato, comprovante leva para Vendas, só o time confirma, 4 produtos no mesmo ID de venda', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Quatro Cotas', phone1: '11 93333-4004' });
  await completeForSale(c.data.id);
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const quotas = [1, 2, 3, 4].map((i) => ({ credit_value: 250000, group_code: `Q${i}`, quota_code: `${40 + i}`, contract_number: `CT-Q${i}` }));
  // Soma divergente do crédito informado é recusada
  const plan = await ensurePlan();
  const ps0 = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  await call('c1', 'POST', `/api/pre-vendas/${ps0.data.id}/avancar`, { step: 'conferido' });
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps0.data.id}/avancar`, { step: 'termo_adesao', plan_id: plan.id, credit_value: 900000, quotas })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps0.data.id}/avancar`, { step: 'termo_adesao', plan_id: plan.id, credit_value: 1000000, quotas: [...quotas.slice(0, 3), { ...quotas[0] }] })).status, 400, 'cota repetida');
  await call('c1', 'POST', `/api/pre-vendas/${ps0.data.id}/cancelar`, { reason: 'refazer com as 4 cotas' });
  const { sale } = await sellViaFlow('c1', opp.id, 1000000, { quotas, stop: 'venda' });
  let s = (await call('c1', 'GET', `/api/vendas/${sale.id}`)).data;
  assert.equal(s.status, 'aguardando_alocacao', 'comprovante leva para Vendas, aguardando a alocação');
  assert.equal(s.quotas.length, 4);
  assert.equal(s.credit_value, 1000000);
  assert.ok(s.payment_attachment, 'comprovante anexado');
  // Especialista não confirma a venda; o time confirma depois da alocação
  assert.equal((await call('c1', 'POST', `/api/vendas/${sale.id}/confirmar`, {})).status, 403);
  const part = await call('c1', 'POST', `/api/vendas/${sale.id}/alocacao`, { quotas: s.quotas.slice(0, 2).map((q) => ({ id: q.id, allocated: true })) });
  assert.equal(part.data.all_allocated, false, 'alocação parcial');
  const all = await call('c1', 'POST', `/api/vendas/${sale.id}/alocacao`, { quotas: s.quotas.map((q) => ({ id: q.id, allocated: true })) });
  assert.equal(all.data.all_allocated, true);
  const conf = await call('gestor', 'POST', `/api/vendas/${sale.id}/confirmar`, {});
  assert.equal(conf.status, 200, JSON.stringify(conf.data));
  assert.equal(conf.data.contracts.length, 4);
  s = (await call('c1', 'GET', `/api/vendas/${sale.id}`)).data;
  assert.equal(s.status, 'confirmada');
  assert.deepEqual(s.contracts.map((k) => `${k.group_code}/${k.quota_code}/${k.contract_number}`), quotas.map((q) => `${q.group_code}/${q.quota_code}/${q.contract_number}`));
  assert.ok(s.formalization.by_seller, 'especialista anexou o comprovante e informou a alocação no prazo');
  const d = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.equal(d.contracts.filter((k) => k.status !== 'cancelado').length, 4, 'os 4 produtos ficam no cliente');
  assert.equal(d.relationship, 'cliente');
});

test('ordem configurável (pagamento antes do contrato) e bônus de formalização para o especialista no prazo', async () => {
  assert.equal((await call('admin', 'PATCH', '/api/configuracoes', { presale_payment_first: true, formalization_bonus_pct: 0.05, formalization_sla_days: 5 })).status, 200);
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Paga Antes', phone1: '11 93333-5005' });
  await completeForSale(c.data.id);
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const plan = await ensurePlan();
  const ps = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  const pv = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}`)).data;
  assert.deepEqual(pv.steps.slice(5).map(([k]) => k), ['pagamento_enviado', 'pagamento_comprovado', 'contrato_assinado', 'concluida']);
  const steps = [
    ['conferido', {}],
    ['termo_adesao', { plan_id: plan.id, quotas: [{ credit_value: 200000, group_code: 'P1', quota_code: '7', contract_number: 'CP-1' }] }],
    ['pagamento_enviado', { payment_method: 'pix', boleto_value: 1800 }],
    ['pagamento_comprovado', { payment_date: todayStr(), filename: 'pix.pdf', mime: 'application/pdf', content_base64: PDF }],
  ];
  for (const [step, body] of steps) assert.equal((await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step, ...body })).status, 200, step);
  const last = await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/avancar`, { step: 'contrato_assinado' });
  assert.ok(last.data.sale, 'a última etapa (contrato) conclui a pré-venda');
  const s = (await call('c1', 'GET', `/api/vendas/${last.data.sale.id}`)).data;
  await call('c1', 'POST', `/api/vendas/${s.id}/alocacao`, { quotas: s.quotas.map((q) => ({ id: q.id, allocated: true })) });
  const conf = await call('admin', 'POST', `/api/vendas/${s.id}/confirmar`, {});
  assert.equal(conf.status, 200, JSON.stringify(conf.data));
  assert.equal(conf.data.bonus, 100, '0,05% de R$ 200 mil');
  const comm = (await call('c1', 'GET', '/api/comissoes')).data.rows.filter((r) => r.sale_id === s.id);
  assert.ok(comm.some((r) => r.kind === 'bonus' && r.amount === 100));
  await call('admin', 'PATCH', '/api/configuracoes', { presale_payment_first: false, formalization_bonus_pct: 0 });
});

test('pós-venda em funil: linha do tempo D+N, tarefa da próxima etapa e indicação só para promotor', async () => {
  const mk = async (name, phone) => {
    const c = await call('c1', 'POST', '/api/cadastros', { name, phone1: phone });
    await completeForSale(c.data.id);
    const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
    await sellViaFlow('c1', opp.id, 200000);
    return c.data.id;
  };
  const a = await mk('Cliente Promotor', '11 93333-6006');
  let d = (await call('c1', 'GET', `/api/cadastros/${a}`)).data;
  const byItem = Object.fromEntries(d.post_sale.map((p) => [p.item, p]));
  assert.equal(byItem.onboarding.days, 1);
  assert.equal(byItem.acesso_cliente.days, 5);
  assert.equal(byItem.indicacao.status, 'aguardando_nps');
  assert.ok(d.tasks.some((t) => t.status === 'pendente' && /Pós-venda \(D\+1\): fazer o onboarding/.test(t.title)), 'tarefa da próxima etapa');
  // Concluir o onboarding cria a tarefa da etapa seguinte
  assert.equal((await call('c1', 'POST', `/api/cadastros/${a}/pos-venda`, { item: 'onboarding', done: true })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${a}`)).data;
  assert.ok(d.tasks.some((t) => t.status === 'pendente' && /D\+5/.test(t.title)));
  assert.ok(!d.tasks.some((t) => t.status === 'pendente' && /onboarding/.test(t.title)));
  // "Não se aplica" exige motivo
  assert.equal((await call('c1', 'POST', `/api/cadastros/${a}/pos-venda`, { item: 'acesso_cliente', skip: true })).status, 400);
  // NPS promotor libera a indicação; detrator dispensa
  const n = await call('c1', 'POST', `/api/cadastros/${a}/nps`, {});
  assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n.data.token, score: 10, answers: { atendimento: 5, clareza: 5, agilidade: 5, confianca: 5 } })).status, 200);
  d = (await call('c1', 'GET', `/api/cadastros/${a}`)).data;
  assert.equal(d.post_sale.find((p) => p.item === 'nps').status, 'feito');
  assert.ok(['pendente', 'atrasado'].includes(d.post_sale.find((p) => p.item === 'indicacao').status));
  const b = await mk('Cliente Detrator', '11 93333-7007');
  const n2 = await call('c1', 'POST', `/api/cadastros/${b}/nps`, {});
  await call(null, 'POST', '/api/publico/nps', { token: n2.data.token, score: 5, reason: 'atendimento', answers: { atendimento: 2, clareza: 3, agilidade: 2, confianca: 2 } });
  d = (await call('c1', 'GET', `/api/cadastros/${b}`)).data;
  const ind = d.post_sale.find((p) => p.item === 'indicacao');
  assert.equal(ind.status, 'nao_se_aplica', 'detrator: indicação não é pedida');
  const ov = (await call('c1', 'GET', '/api/pos-venda')).data;
  const row = ov.rows.find((r) => r.id === a);
  assert.ok(row.sales[0].code.startsWith('VD-'), 'código da venda no pós-venda');
  assert.ok(ov.summary.por_item.some((i) => i.item === 'indicacao'));
});

test('qualificação: preenchimento pela R1 completa só os campos vazios; proposta com divisão de cotas e observação sempre editável', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Qualificação', phone1: '11 93333-8008' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  assert.equal((await call('c1', 'PATCH', `/api/oportunidades/${opp.id}`, { credit_value: 300000, urgency: 'curto', had_consortium: 'sim', existing_consortium_admin: 'Adm X', existing_consortium_value: 80000, installment_min: 3000, installment_max: 2000 })).status, 400, 'parcela ideal acima da máxima');
  assert.equal((await call('c1', 'PATCH', `/api/oportunidades/${opp.id}`, { credit_value: 300000, urgency: 'curto', had_consortium: 'sim', existing_consortium_admin: 'Adm X' })).status, 200);
  const r1 = await call('c1', 'POST', `/api/oportunidades/${opp.id}/qualificacao`, { source: 'r1_transcricao', fields: { credit_value: 500000, decision_maker: 'conjuge', installment_min: 2500, installment_max: 3500, credit_purpose_type: 'moradia' } });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.deepEqual(r1.data.filled.sort(), ['credit_purpose_type', 'decision_maker', 'installment_max', 'installment_min']);
  assert.ok(r1.data.ignored.includes('credit_value'), 'crédito já preenchido fica como está');
  const o = (await call('c1', 'GET', `/api/oportunidades/${opp.id}`)).data;
  assert.equal(o.credit_value, 300000);
  assert.equal(o.existing_products, 'consorcio');
  assert.ok(o.qualification.filled >= 7);
  // Proposta: divisão das cotas precisa somar o crédito
  const plan = await ensurePlan();
  const bad = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, product_id: plan.id, credit_value: 300000, quota_split_strategy: 'iguais', quota_values: '150000; 100000' });
  assert.equal(bad.status, 400);
  const p = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, product_id: plan.id, credit_value: 300000, quota_split_strategy: 'grupos_diferentes', quota_values: '150000; 150000', quota_split_notes: 'Duas cotas em grupos diferentes' });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  let pr = (await call('c1', 'GET', `/api/propostas/${p.data.id}`)).data;
  assert.equal(pr.quotas, 2);
  assert.equal(pr.has_adhesion, 1, 'adesão vem do plano');
  assert.equal(pr.adhesion_pct, 1);
  assert.equal(pr.adhesion_months, 3);
  await call('c1', 'POST', `/api/propostas/${p.data.id}/status`, { status: 'recusada', refusal_reason: 'nao_e_momento' });
  assert.equal((await call('c1', 'PATCH', `/api/propostas/${p.data.id}`, { notes: 'Cliente pediu retorno em março.' })).status, 200, 'observação editável mesmo encerrada');
  assert.equal((await call('c1', 'PATCH', `/api/propostas/${p.data.id}`, { credit_value: 200000 })).status, 400);
  pr = (await call('c1', 'GET', `/api/propostas/${p.data.id}`)).data;
  assert.equal(pr.notes, 'Cliente pediu retorno em março.');
});

test('financeiro: cadastros prontos, despesa parcelada, atraso com motivo, baixa com comprovante e visão geral só do administrador', async () => {
  const cad = (await call('admin', 'GET', '/api/financeiro/cadastros')).data;
  assert.ok(cad.categorias.filter((c) => c.direction === 'pagar').length >= 20, 'categorias de despesa prontas');
  assert.ok(cad.categorias.some((c) => c.direction === 'receber' && /Comissão de venda/.test(c.name)));
  assert.deepEqual(cad.formas.map((f) => f.name), ['Boleto', 'TED', 'Dinheiro']);
  assert.ok(cad.centros.length >= 5 && cad.contas.length >= 1);
  const cat = (dir, re) => cad.categorias.find((c) => c.direction === dir && re.test(c.name)).id;
  const acc = cad.contas[0].id;
  const boleto = cad.formas.find((f) => f.name === 'Boleto').id;
  const c1 = await userId('c1@t.com');
  // Especialista sem o módulo não lança nem vê a visão geral
  assert.equal((await call('c1', 'GET', '/api/financeiro/visao-geral')).status, 403);
  assert.equal((await call('c1', 'POST', '/api/financeiro/titulos', { direction: 'pagar' })).status, 403);
  // Cadastro de parceiro e despesa parcelada
  const forn = await call('admin', 'POST', '/api/financeiro/cadastros/parceiros', { name: 'Imobiliária Centro', kind: 'fornecedor', doc: '12.345.678/0001-90' });
  assert.equal(forn.status, 200, JSON.stringify(forn.data));
  const yesterday = new Date(Date.now() - 27 * 3600000).toISOString().slice(0, 10);
  const parc = await call('admin', 'POST', '/api/financeiro/titulos', { direction: 'pagar', kind: 'parcelada', description: 'Notebooks da equipe', category_id: cat('pagar', /Equipamentos/), cost_center_id: cad.centros[0].id, payment_method_id: boleto, account_id: acc, installments: 3, total_value: 1000, first_due: yesterday, responsible_id: c1 });
  assert.equal(parc.status, 200, JSON.stringify(parc.data));
  assert.equal(parc.data.installments, 3);
  let t = (await call('admin', 'GET', `/api/financeiro/titulos/${parc.data.id}`)).data;
  assert.deepEqual(t.items.map((i) => i.amount), [333.33, 333.33, 333.34], 'a última parcela fecha o total');
  assert.equal(t.items[0].situation, 'atrasado');
  // Rotina avisa o responsável; ele vê o próprio lançamento (sem o módulo), informa o motivo e paga com comprovante
  require('../server/services/treasury').sweep(appDb);
  const nots = (await call('c1', 'GET', '/api/notificacoes')).data;
  assert.ok(nots.rows.some((n) => /atrasado: Notebooks/.test(n.title)));
  const mine = (await call('c1', 'GET', '/api/financeiro/lancamentos?direcao=pagar&status=atrasado')).data;
  assert.equal(mine.rows.length, 1, 'responsável vê só o que é dele');
  const inst = mine.rows[0];
  assert.equal((await call('c1', 'POST', `/api/financeiro/parcelas/${inst.id}/atraso`, { reason: 'ok' })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/financeiro/parcelas/${inst.id}/atraso`, { reason: 'Boleto chegou com a data errada; pedi um novo ao fornecedor.' })).status, 200);
  assert.ok((await call('admin', 'GET', '/api/notificacoes')).data.rows.some((n) => /Motivo do atraso/.test(n.title)));
  // Novo boleto: mudar o vencimento exige explicação
  const next = t.items[1];
  assert.equal((await call('admin', 'PATCH', `/api/financeiro/parcelas/${next.id}`, { due_date: '2030-01-10' })).status, 400);
  assert.equal((await call('admin', 'PATCH', `/api/financeiro/parcelas/${next.id}`, { due_date: '2030-01-10', reason: 'Novo boleto emitido com a data correta' })).status, 200);
  const pay = await call('c1', 'POST', `/api/financeiro/parcelas/${inst.id}/baixa`, { paid_at: yesterday, filename: 'comprovante.pdf', content_base64: PDF });
  assert.equal(pay.status, 200, JSON.stringify(pay.data));
  t = (await call('admin', 'GET', `/api/financeiro/titulos/${parc.data.id}`)).data;
  assert.equal(t.items[0].status, 'pago');
  assert.ok(t.items[0].file_id, 'comprovante anexado');
  assert.ok(t.history.some((n) => n.kind === 'atraso') && t.history.some((n) => n.kind === 'alteracao'), 'histórico de observações');
  assert.equal((await call('admin', 'GET', `/api/financeiro/arquivos/${t.items[0].file_id}`)).status, 200);
  const ov = (await call('admin', 'GET', '/api/financeiro/visao-geral')).data;
  assert.equal(ov.accounts.find((a) => a.id === acc).saidas, 333.33);
  assert.ok(ov.pagar.recentes.some((r) => r.title_id === parc.data.id));
  assert.equal((await call('gestor', 'GET', '/api/financeiro/visao-geral')).status, 403);
});

test('financeiro: assinatura com renovação, recorrente anual e conta a receber com rateio por competência', async () => {
  const cad = (await call('admin', 'GET', '/api/financeiro/cadastros')).data;
  const cat = (dir, re) => cad.categorias.find((c) => c.direction === dir && re.test(c.name)).id;
  const first = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const sub = await call('admin', 'POST', '/api/financeiro/titulos', { direction: 'pagar', kind: 'assinatura', description: 'CRM e discadora', category_id: cat('pagar', /Software/), periodicity: 'mensal', installment_value: 450, first_due: first, auto_renew: true });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.installments, 12, 'mensal: 12 meses à frente');
  let s = (await call('admin', 'GET', `/api/financeiro/titulos/${sub.data.id}`)).data;
  assert.ok(s.renewal_date > first, 'ciclo de renovação definido');
  // Sem renovação automática: ocorrências param antes da renovação
  assert.equal((await call('admin', 'PATCH', `/api/financeiro/titulos/${sub.data.id}`, { auto_renew: false, renewal_date: new Date(Date.now() + 70 * 86400000).toISOString().slice(0, 10) })).status, 200);
  s = (await call('admin', 'GET', `/api/financeiro/titulos/${sub.data.id}`)).data;
  assert.ok(s.items.filter((i) => i.status === 'aberto').length <= 3);
  const yearly = await call('admin', 'POST', '/api/financeiro/titulos', { direction: 'pagar', kind: 'recorrente', description: 'Anuidade da associação', category_id: cat('pagar', /Associações/), periodicity: 'anual', installment_value: 1200, first_due: first });
  assert.equal(yearly.data.installments, 1);
  // Receita: nota da administradora com rateio por competência
  const adm = await call('admin', 'POST', '/api/financeiro/cadastros/parceiros', { name: 'Administradora XP (pagadora)', kind: 'pagador' });
  const rec = await call('admin', 'POST', '/api/financeiro/titulos', { direction: 'receber', kind: 'pontual', description: 'Nota de comissões', partner_id: adm.data.id, category_id: cat('receber', /Comissão de venda/), total_value: 100000, first_due: first, invoice_number: 'NF-1001', invoice_date: first, account_id: cad.contas[0].id });
  assert.equal(rec.status, 200, JSON.stringify(rec.data));
  const bad = await call('admin', 'POST', `/api/financeiro/titulos/${rec.data.id}/rateio`, { allocations: [{ competence: '2026-10', amount: 40000 }, { competence: '2026-09', amount: 30000 }] });
  assert.equal(bad.status, 400, 'rateio precisa fechar o total');
  const ok = await call('admin', 'POST', `/api/financeiro/titulos/${rec.data.id}/rateio`, { allocations: [{ competence: '2026-10', amount: 40000 }, { competence: '2026-09', amount: 30000 }, { competence: '2026-08', amount: 20000 }, { competence: '2026-07', amount: 10000 }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const comp = (await call('admin', 'GET', '/api/financeiro/competencia?de=2026-07&ate=2026-10')).data;
  assert.deepEqual(comp.months.map((m) => [m.competence, m.total]), [['2026-10', 40000], ['2026-09', 30000], ['2026-08', 20000], ['2026-07', 10000]]);
  // Recebido: entra no saldo da conta
  const item = (await call('admin', 'GET', `/api/financeiro/titulos/${rec.data.id}`)).data.items[0];
  assert.equal((await call('admin', 'POST', `/api/financeiro/parcelas/${item.id}/baixa`, {})).status, 200);
  const ov = (await call('admin', 'GET', '/api/financeiro/visao-geral')).data;
  assert.ok(ov.mes.entradas >= 100000);
  // Cancelamento exige motivo
  assert.equal((await call('admin', 'POST', `/api/financeiro/titulos/${yearly.data.id}/cancelar`, {})).status, 400);
  assert.equal((await call('admin', 'POST', `/api/financeiro/titulos/${yearly.data.id}/cancelar`, { reason: 'Saímos da associação' })).status, 200);
});

test('leads: formulário entra em Tentativa e a roleta distribui na hora; importação valida e remove duplicados', async () => {
  const c1 = await userId('c1@t.com');
  assert.equal((await call('admin', 'PATCH', '/api/distribuicao/roleta', { mode: 'sequencial', auto: true, first_contact_hours: 1, participants: [{ user_id: c1, active: true, weight: 1 }] })).status, 200);
  const n = await call('admin', 'POST', '/api/cadastros', { name: 'Lead da Landing', phone1: '11 96666-0101', email: 'landing@ex.com', origin: 'landing_page', relationship: 'lead', owner_id: '' });
  assert.equal(n.status, 200, JSON.stringify(n.data));
  const c = (await call('admin', 'GET', `/api/cadastros/${n.data.id}`)).data;
  assert.equal(c.owner_id, c1, 'distribuído na entrada, sem esperar a rotina');
  assert.equal(c.opportunities[0].stage_name, 'Tentativa de contato');
  assert.ok(c.tasks?.some?.((t) => t.type === 'primeiro_contato') ?? true);
  // Importação: valida contato e remove duplicados (existente e repetido no arquivo)
  const csv = 'Nome;Telefone;E-mail;Origem;Crédito desejado\nNovo A;11 96666-0201;;Meta Ads;R$ 200.000,00\nRepetido;11 96666-0201;;Site;\nSem contato;;;Site;\nJá existe;11 96666-0101;;Site;';
  const pv = (await call('admin', 'POST', '/api/importacao/previa', { csv, filename: 'base.csv' })).data;
  assert.equal(pv.valid, 1);
  assert.equal(pv.duplicates, 2);
  assert.equal(pv.errors, 1);
  assert.equal(pv.duplicate_rows.length, 2);
  const imp = (await call('admin', 'POST', '/api/importacao', { csv, filename: 'base.csv', owner_id: 'roleta' })).data;
  assert.equal(imp.created, 1);
  assert.equal(imp.distributed, 1);
});

test('negócio: temperatura quente/morno/frio, campos novos e transcrição da R1 completando só os vazios', async () => {
  const n = await call('c1', 'POST', '/api/cadastros', { name: 'Temperatura Teste', phone1: '11 96666-0301', origin: 'indicacao', relationship: 'lead' });
  let o = (await call('c1', 'GET', `/api/cadastros/${n.data.id}`)).data.opportunities[0];
  assert.equal((await call('c1', 'GET', `/api/oportunidades/${o.id}`)).data.temperature, 'frio');
  await call('c1', 'PATCH', `/api/oportunidades/${o.id}`, { objective_type: 'aquisicao', credit_value: 300000, credit_category: 'imovel', housing_purpose: 'morar', has_property: 'sim', property_type: 'apartamento', property_value: 400000, property_free_liens: 'sim', pays_rent: 'nao' });
  let d = (await call('c1', 'GET', `/api/oportunidades/${o.id}`)).data;
  assert.equal(d.temperature, 'morno');
  assert.equal(d.property_type, 'apartamento');
  assert.ok(d.temperature_info.missing.length);
  // Transcrição: identifica os campos e completa só os vazios (crédito já preenchido não muda)
  const t = await call('c1', 'POST', `/api/oportunidades/${o.id}/transcricoes`, { filename: 'r1.txt', text: 'R1\nCrédito desejado: R$ 500.000,00\nPrazo desejado: curto\nParcela máxima: 3.200\nOrigem do lance: FGTS\nFator decisor: com cônjuge' });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.ok(t.data.items.find((i) => i.key === 'credit_value' && !i.will_fill), 'crédito já estava preenchido');
  assert.ok(t.data.items.find((i) => i.key === 'urgency' && i.value === 'curto' && i.will_fill));
  const ap = await call('c1', 'POST', `/api/oportunidades/${o.id}/transcricoes/${t.data.id}/aplicar`);
  assert.ok(ap.data.filled.includes('installment_max'));
  d = (await call('c1', 'GET', `/api/oportunidades/${o.id}`)).data;
  assert.equal(d.credit_value, 300000);
  assert.equal(d.temperature, 'quente', 'prazo curto + valor + parcela');
  assert.equal(d.transcripts.length, 1);
  assert.equal((await call('c1', 'GET', `/api/cadastros/${n.data.id}`)).data.temperature, 'quente', 'cadastro acompanha o negócio');
  // Planilha modelo (Campo | Valor)
  const t2 = await call('c1', 'POST', `/api/oportunidades/${o.id}/transcricoes`, { filename: 'r1.csv', text: 'Campo;Descrição;Valor\npays_rent;Paga aluguel hoje?;sim\nrent_value;Valor do aluguel;2.500,00' });
  assert.deepEqual(t2.data.items.map((i) => [i.key, i.value]), [['pays_rent', 'sim'], ['rent_value', 2500]]);
});

test('administradora: senha do portal cifrada, visível só ao administrador; contrato com parcela inicial/atual e contemplação', async () => {
  const a = await call('admin', 'POST', '/api/administradoras', { name: 'Adm Senha', portal_url: 'portal.ex.com', portal_login: 'user1', portal_password: 'S3nh@!' });
  assert.equal(a.status, 200);
  const raw = appDb.prepare('SELECT portal_password_enc FROM administrators WHERE id = ?').get(a.data.id).portal_password_enc;
  assert.ok(raw && !raw.includes('S3nh@!'), 'guardada cifrada');
  const list = (await call('admin', 'GET', '/api/administradoras')).data;
  assert.ok(list.find((x) => x.id === a.data.id).portal_password_set);
  assert.ok(!JSON.stringify(list).includes('portal_password_enc'));
  assert.equal((await call('admin', 'POST', `/api/administradoras/${a.data.id}/senha`)).data.password, 'S3nh@!');
  assert.equal((await call('gestor', 'POST', `/api/administradoras/${a.data.id}/senha`)).status, 403);
  // Produto contratado
  const n = await call('admin', 'POST', '/api/cadastros', { name: 'Cliente Contrato', phone1: '11 96666-0401', origin: 'indicacao', relationship: 'lead', create_opportunity: false });
  const k = await call('admin', 'POST', '/api/contratos', { contact_id: n.data.id, credit_value: 200000, installment_value: 1100, contract_number: 'CT-77', contracted_at: '2026-09-01', adhesion_date: '2026-09-10', next_readjustment_date: '2027-09-10' });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  let row = appDb.prepare('SELECT * FROM contracts WHERE id = ?').get(k.data.id);
  assert.equal(row.installment_initial, 1100);
  assert.equal(row.available_credit, 200000);
  assert.equal((await call('admin', 'PATCH', `/api/contratos/${k.data.id}`, { installment_value: 1150, contemplated_at: '2026-10-01', contemplation_type: 'lance_retido', contemplation_credit: 205000, net_to_pay: 180000, client_choice: 'venda' })).status, 200);
  row = appDb.prepare('SELECT * FROM contracts WHERE id = ?').get(k.data.id);
  assert.equal(row.installment_initial, 1100);
  assert.equal(row.installment_value, 1150);
  assert.equal(row.client_choice, 'venda');
  assert.equal((await call('admin', 'PATCH', `/api/contratos/${k.data.id}`, { client_choice: 'outra' })).status, 400);
});

test('landing page: simulador (aquisição ou alavancagem) e mecanismo de alavancagem criam lead em Tentativa; proposta do simulador volta ao CRM', async () => {
  const c1 = await userId('c1@t.com');
  await call('admin', 'PATCH', '/api/distribuicao/roleta', { mode: 'sequencial', auto: true, first_contact_hours: 1, participants: [{ user_id: c1, active: true, weight: 1 }] });
  const pub = async (body) => {
    const r = await fetch(`${base}/api/publico/lp/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://lp.exemplo.com' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json(), cors: r.headers.get('access-control-allow-origin') };
  };
  const a = await pub({ nome: 'Lia Veículo', email: 'lia.lp@ex.com', celular: '11955551001', categoria: 'Veículo', modo: 'parcela', credito: 100000, parcela: 1500, prazo: 80, preferencia_contato: 'WhatsApp', melhor_horario: 'Manhã', aceite_privacidade: true });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.objetivo, 'aquisicao');
  assert.equal(a.cors, '*');
  const b = await pub({ nome: 'Ivo Investe', email: 'ivo.lp@ex.com', celular: '11955551002', categoria: 'Investimento', credito: 1000000, aceite_privacidade: true });
  assert.equal(b.data.objetivo, 'alavancagem');
  const m = await pub({ tipo: 'alavancagem_financeira', nome: 'Mel Alavanca', telefone: '11955551003', email: 'mel.lp@ex.com', credito: 500000, inicio: 'De imediato', preferencia_contato: 'Ligação', melhor_horario: 'Noite', aceite_privacidade: true });
  assert.equal(m.data.objetivo, 'alavancagem');
  assert.equal((await pub({ nome: 'Sem Aceite', email: 'sa@ex.com' })).status, 400);
  const found = (await call('admin', 'GET', `/api/cadastros?q=${m.data.codigo}`)).data;
  const mel = (await call('admin', 'GET', `/api/cadastros/${(found.rows || found)[0].id}`)).data;
  assert.equal(mel.owner_id, c1, 'distribuído na hora');
  assert.equal(mel.opportunities[0].stage_name, 'Tentativa de contato');
  assert.equal(mel.opportunities[0].objective_type, 'alavancagem');
  assert.equal(mel.opportunities[0].urgency, 'curto');
  assert.equal(mel.pref_channel, 'ligacao');
  // Mesmo telefone com outro objetivo: sem duplicar o cadastro, abre outro negócio
  const again = await pub({ nome: 'Lia Veículo', email: 'lia.lp@ex.com', celular: '11955551001', categoria: 'Investimento', credito: 800000, aceite_privacidade: true });
  assert.equal(again.data.status, 'existente');
  const lia = (await call('admin', 'GET', `/api/cadastros/${(((await call('admin', 'GET', `/api/cadastros?q=${a.data.codigo}`)).data).rows || [])[0].id}`)).data;
  assert.deepEqual(lia.opportunities.map((o) => o.objective_type).sort(), ['alavancagem', 'aquisicao']);
  // Proposta: o CRM abre o simulador com um token; o simulador devolve valores e PDF
  const st = await call('admin', 'POST', '/api/propostas/iniciar', { contact_id: lia.id });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  const token = new URLSearchParams(new URL(st.data.url, 'http://x').hash.slice(1)).get('crm_token');
  assert.ok(token && !new URL(st.data.url, 'http://x').search.includes('crm_token'), 'token só no #');
  const send = async (b) => { const r = await fetch(`${base}/api/publico/simulador/proposta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, data: await r.json() }; };
  assert.equal((await send({ token: 'invalido' })).status, 401);
  const ok = await send({ token, credito: 120000, prazo: 80, parcela_inicial: 1780.5, taxa_adm_pct: 15, fundo_reserva_pct: 2, modalidade: 'integral', pdf_nome: 'Proposta.pdf', pdf_base64: Buffer.from('%PDF-1.4 x').toString('base64') });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.pdf_anexado);
  const pr = appDb.prepare('SELECT * FROM proposals WHERE code = ?').get(st.data.code);
  assert.equal(pr.credit_value, 120000);
  assert.equal(pr.initial_installment, 1780.5);
  assert.ok(pr.generated_at && pr.pdf_attachment_id);
});

test('LPs: planejamento e LPs futuras (área + respostas) com origem LP, nota do formulário, UTM e rastreio; tela LPs e rastreio', async () => {
  let ip = 10;
  const pub = async (body) => {
    const r = await fetch(`${base}/api/publico/lp/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${ip++}` }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const contactOf = async (code) => (await call('admin', 'GET', `/api/cadastros/${appDb.prepare('SELECT id FROM contacts WHERE code = ?').get(code).id}`)).data;
  // LP de planejamento (formato da LP) com o rastreio do vero-rastreio.js
  const plan = await pub({
    tipo: 'planejamento_financeiro', nome: 'Nina Planeja', email: 'nina.lp@ex.com', celular: '51990001111', preferencia_contato: 'WhatsApp', melhor_horario: 'Noite',
    objetivo: 'Sair das dívidas', prazo: 'Até 6 meses', renda_familiar: 'De R$ 7.000 a R$ 10.000', consegue_guardar: 'Não', aceite_privacidade: true, aceite_contato: true,
    origem: 'LP Planejamento · popup_jornada', pagina: 'https://veroconsorciosbr.com.br/lp-planejamento.html?utm_source=google',
    utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'planejamento_dividas_2026-11', utm_term: 'sair-das-dividas', gclid: 'G-123' },
    rastreio: { lp: 'planejamento', area: 'planejamento', visitas: 2, primeiro_toque: { utm: { utm_source: 'meta', utm_medium: 'pago_social', utm_campaign: 'consorcio_imovel_2026-10' }, data: '2026-10-30T12:00:00.000Z' }, ultimo_toque: { utm: { utm_source: 'google', utm_medium: 'cpc' } } },
  });
  assert.equal(plan.status, 200, JSON.stringify(plan.data));
  assert.deepEqual([plan.data.status, plan.data.lp, plan.data.area, plan.data.formulario], ['criado', 'planejamento', 'planejamento', 'planejamento']);
  const nina = await contactOf(plan.data.codigo);
  assert.equal(nina.origin, 'landing_page');
  assert.equal(nina.opportunities[0].business_area, 'planejamento');
  assert.equal(nina.opportunities[0].stage_name, 'Tentativa de contato');
  assert.match(nina.initial_notes, /Objetivo financeiro: Sair das dívidas/);
  assert.match(nina.initial_notes, /Renda familiar mensal: De R\$ 7\.000 a R\$ 10\.000/);
  const note = appDb.prepare("SELECT notes FROM activities WHERE contact_id = ? AND ref_type = 'lp_form'").get(nina.id).notes;
  assert.match(note, /pop-up do botão "jornada"/);
  assert.match(note, /Primeiro contato com a Vero: meta \/ pago_social/);
  const og = appDb.prepare("SELECT * FROM contact_origins WHERE contact_id = ? AND source_ref LIKE 'lp:%'").get(nina.id);
  assert.equal(og.source_ref, 'lp:planejamento:planejamento');
  assert.deepEqual([og.utm_source, og.utm_medium, og.utm_campaign, og.utm_term], ['google', 'cpc', 'planejamento_dividas_2026-11', 'sair-das-dividas']);
  const extra = JSON.parse(og.other_params);
  assert.equal(extra.gclid, 'G-123');
  assert.equal(extra.primeiro_toque.utm.utm_source, 'meta');
  assert.equal(appDb.prepare("SELECT label FROM options WHERE list = 'origem' AND value = 'landing_page'").get().label, 'LP (landing page)');
  // LP futura (seguros): área + respostas livres; campos desconhecidos também ficam registrados
  const seg = await pub({ lp: 'seguros-vida', area: 'seguros', formulario: 'cotacao_vida', nome: 'Caio Seguro', celular: '51990002222', aceite_privacidade: true,
    respostas: { 'Tem dependentes?': 'Sim', 'Idade': 42 }, profissao: 'Engenheiro', utm: { utm_source: 'instagram', utm_medium: 'organico' } });
  assert.equal(seg.status, 200, JSON.stringify(seg.data));
  assert.equal(seg.data.area, 'seguros');
  const caio = await contactOf(seg.data.codigo);
  assert.equal(caio.opportunities[0].business_area, 'seguros');
  assert.match(caio.initial_notes, /Tem dependentes\?: Sim/);
  assert.match(caio.initial_notes, /Idade: 42/);
  assert.match(caio.initial_notes, /Profissao: Engenheiro/);
  // Mesmo telefone pela LP de consórcio: sem duplicar o cadastro, abre o negócio de consórcio ao lado do de planejamento
  const again = await pub({ nome: 'Nina Planeja', celular: '51990001111', categoria: 'Imóvel', credito: 300000, aceite_privacidade: true });
  assert.equal(again.data.status, 'existente');
  assert.equal(again.data.area, 'consorcio');
  const nina2 = await contactOf(plan.data.codigo);
  assert.deepEqual(nina2.opportunities.map((o) => o.business_area).sort(), ['consorcio', 'planejamento']);
  assert.equal(appDb.prepare("SELECT COUNT(*) AS n FROM activities WHERE contact_id = ? AND ref_type = 'lp_form'").get(nina.id).n, 2);
  // Tela LPs e rastreio
  assert.equal((await call('c1', 'GET', '/api/lps')).status, 403, 'especialista não acessa');
  const lps = await call('admin', 'GET', '/api/lps');
  assert.equal(lps.status, 200);
  assert.deepEqual(lps.data.pages.map((p) => p.slug), ['consorcios', 'planejamento']);
  assert.ok(lps.data.padrao.fontes.some(([v]) => v === 'meta') && lps.data.padrao.midias.some(([v]) => v === 'cpc'));
  assert.equal((await call('gestor', 'PUT', '/api/lps', { pages: [] })).status, 403, 'só o administrador edita');
  assert.equal((await call('admin', 'PUT', '/api/lps', { pages: [...lps.data.pages, { nome: 'LP Seguros', slug: 'seguros-vida', area: 'outra' }] })).status, 400);
  const saved = await call('admin', 'PUT', '/api/lps', { pages: [...lps.data.pages, { nome: 'LP Seguros de vida', slug: 'Seguros Vida', area: 'seguros', url: 'https://veroconsorciosbr.com.br/lp-seguros.html' }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.pages[2].slug, 'seguros-vida');
  const perf = (await call('admin', 'GET', '/api/lps/desempenho?dias=30&por=lp')).data;
  assert.ok(perf.rows.find((r) => r.chave === 'LP Planejamento').entradas >= 1);
  assert.ok(perf.rows.find((r) => r.chave === 'LP Seguros de vida').cadastros >= 1);
  const byArea = (await call('admin', 'GET', '/api/lps/desempenho?por=area')).data.rows.map((r) => r.chave);
  assert.ok(byArea.includes('Seguros') && byArea.includes('Planejamento financeiro'));
  const bySource = (await call('admin', 'GET', '/api/lps/desempenho?por=fonte')).data.rows.map((r) => r.chave);
  assert.ok(bySource.includes('google') && bySource.includes('instagram'));
  // Arquivo da LP para a hospedagem: já com o endereço do CRM
  const file = await fetch(`${base}/api/lps/planejamento/arquivo`, { headers: { Cookie: sessions.admin } });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /lp-planejamento\.html/);
  const htmlTxt = await file.text();
  assert.ok(htmlTxt.includes(`window.VERO_LP={crm:"${base}",lp:"planejamento",area:"planejamento"}`), 'endereço do CRM no arquivo');
  assert.ok(htmlTxt.includes('leadEndpoint:window.VeroLP?VeroLP.endpoint():""'));
  assert.equal((await fetch(`${base}/api/lps/seguros-vida/arquivo`, { headers: { Cookie: sessions.admin } })).status, 404, 'LP sem arquivo no CRM');
  // Preparar uma LP nova: embute o rastreio uma vez só e liga o leadEndpoint
  const { prepare } = require('../scripts/preparar-lp.js');
  const once = prepare('<html><head><title>x</title></head><body><script>var c={leadEndpoint:""}</script></body></html>', { lp: 'seguros-vida', area: 'seguros', crm: 'https://crm.exemplo.com' });
  assert.ok(once.wired);
  const twice = prepare(once.html, { lp: 'seguros-vida', area: 'seguros', crm: 'https://crm.exemplo.com' });
  assert.equal(twice.html.split('vero-lp:inicio').length, 2, 'sem duplicar o bloco');
  assert.throws(() => prepare('<html><head></head></html>', { lp: 'X Y', area: 'seguros' }));
});

test('Supabase: cópia de teste em schema próprio, sem sessões, senhas, tokens e configurações com segredo; domínio fora dos buscadores', async () => {
  const { buildSql } = require('../scripts/supabase-sync.js');
  // A cópia parte do banco SQLite; rodando a suíte no Postgres, só o domínio é testado
  if (appDb.isPostgres) {
    const rb = await fetch(`${base}/robots.txt`);
    assert.match(await rb.text(), /Disallow: \//);
    return;
  }
  const out = buildSql(appDb, { schema: 'crm_teste' });
  const sql = out.blocks.join('\n');
  assert.ok(out.tables > 50 && out.rows > 0);
  assert.match(sql, /DROP SCHEMA IF EXISTS "crm_teste" CASCADE;/);
  assert.ok(!/CREATE TABLE "crm_teste"\."sessions"/.test(sql), 'sessões ficam de fora');
  const hash = appDb.prepare('SELECT password_hash FROM users WHERE password_hash IS NOT NULL LIMIT 1').get().password_hash;
  assert.ok(!sql.includes(hash), 'hash de senha não vai para o Supabase');
  assert.ok(!/'smtp'|'google_client_secret_enc'/.test(sql), 'configurações com segredo ficam de fora');
  assert.match(sql, /"id" bigint GENERATED BY DEFAULT AS IDENTITY/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REFERENCES "crm_teste"\."contacts" \("id"\) NOT VALID/);
  assert.throws(() => buildSql(appDb, { schema: 'Crm Teste' }));
  const onlySchema = buildSql(appDb, { data: false });
  assert.equal(onlySchema.rows, 0);
  // CRM fora dos buscadores
  const r = await fetch(`${base}/robots.txt`);
  assert.match(await r.text(), /Disallow: \//);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('Postgres (Supabase): tradução do SQL do SQLite, schema gerado e entrada da Vercel', async () => {
  const { translate } = require('../server/pg/translate');
  const tr = (s) => translate(s).sql.replace(/\s+/g, ' ').trim();
  assert.equal(tr("SELECT * FROM t WHERE a = ? AND b LIKE ? AND c = 'x?y'"), "SELECT * FROM t WHERE a = $1 AND b ILIKE $2 AND c = 'x?y'");
  assert.equal(tr('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'), 'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING');
  assert.equal(tr('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1'), 'INSERT INTO counters (name, value) VALUES ($1, 1) ON CONFLICT(name) DO UPDATE SET value = counters.value + 1');
  assert.match(tr("SELECT SUM(o.status = 'ganha') AS g FROM o"), /SUM\(CASE WHEN o\.status = 'ganha' THEN 1 ELSE 0 END\)/);
  assert.match(tr('UPDATE p SET s = MAX(s, ?) WHERE id = ?'), /GREATEST\(s, \$1\)/);
  assert.match(tr("SELECT julianday('now') - julianday(x) FROM t"), /EXTRACT\(EPOCH FROM now\(\)\)/);
  assert.match(tr("SELECT GROUP_CONCAT(DISTINCT a) FROM t"), /string_agg\(DISTINCT CAST\(a AS text\), ','\)/);
  assert.match(tr('SELECT 1 FROM t WHERE x IS ? AND (? IS NULL OR y = ?)'), /x IS NOT DISTINCT FROM \$1 AND \(\$2::text IS NULL OR y = \$3\)/);
  assert.match(tr('SELECT * FROM t WHERE name = ? COLLATE NOCASE ORDER BY c.name COLLATE NOCASE'), /lower\(name\) = lower\(\$1\) ORDER BY lower\(c\.name\)/);
  // Schema gerado: idempotente e com as tabelas do CRM
  const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'pg', 'schema.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "contacts"/);
  assert.match(sql, /ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users" \(lower\("email"\)\)/);
  const fresh = require('../scripts/pg-schema.js').buildSchema();
  assert.equal(fresh.sql, sql, 'server/pg/schema.sql atualizado (rode npm run pg:schema)');
  // Verificação da publicação (sem login)
  const saude = await (await fetch(`${base}/api/saude`)).json();
  assert.equal(saude.ok, true);
  assert.equal(saude.tipo, process.env.TEST_DATABASE_URL ? 'postgres' : 'sqlite');
  // Vercel: rotinas pelo /api/cron só com o segredo
  assert.equal((await fetch(`${base}/api/cron`)).status, 401);
});

test('planos na proposta: só administradoras e planos ativos (pelo código) ou "Outros"; nova versão abre o simulador e atualiza a mesma proposta (v2)', async () => {
  const plan = await ensurePlan();
  // Código do plano único por administradora
  assert.equal((await call('admin', 'POST', '/api/planos', { id: plan.id, plan_code: 'HS1' })).status, 200);
  const dup = await call('admin', 'POST', '/api/planos', { administrator_id: plan.administrator_id, name: 'Outro HS', plan_code: 'hs1' });
  assert.equal(dup.status, 400);
  assert.match(dup.data.error, /código HS1/);
  const inactive = await call('admin', 'POST', '/api/planos', { administrator_id: plan.administrator_id, name: 'Imóvel 400', plan_code: 'HS2', category: 'imovel', admin_fee_pct: 21, reserve_fund_pct: 1, active: false });
  assert.equal(inactive.status, 200, JSON.stringify(inactive.data));
  assert.equal((await call('admin', 'GET', '/api/planos?active=0')).data.some((p) => p.id === inactive.data.id), true);
  // Simulador: só administradoras e planos ativos
  const sp = (await call('c1', 'GET', '/api/simulador/planos')).data;
  assert.ok(sp.administradoras.some((a) => a.nome === 'Adm Teste'));
  const hs1 = sp.planos.find((p) => p.id === String(plan.id));
  assert.equal(hs1.nome, 'HS1 · HS Imóvel');
  assert.equal(hs1.taxaAdm, 18);
  assert.equal(hs1.indice, 'INCC');
  assert.ok(!sp.planos.some((p) => p.id === String(inactive.data.id)), 'plano inativo fora do simulador');
  // Proposta com plano inativo é recusada; plano de outra administradora também
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Planos', phone1: '11 94444-3030', origin: 'indicacao', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const bad = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, product_id: inactive.data.id, credit_value: 200000 });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /inativo/);
  // Plano cadastrado: taxa e fundo de reserva seguem o plano
  const ok = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, administrator_id: plan.administrator_id, product_id: plan.id, credit_value: 200000, admin_fee_pct: 12, reserve_fund_pct: 9 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  let pr = (await call('c1', 'GET', `/api/propostas/${ok.data.id}`)).data;
  assert.equal(pr.admin_fee_pct, 18);
  assert.equal(pr.reserve_fund_pct, 2);
  assert.equal(pr.administrator_name, 'Adm Teste');
  // "Outros": condições livres, com a administradora
  assert.equal((await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, product_id: 'outros', administrator_id: '', credit_value: 150000 })).status, 400);
  const other = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, product_id: 'outros', administrator_id: plan.administrator_id, credit_value: 155000, admin_fee_pct: 20, reserve_fund_pct: 2 });
  assert.equal(other.status, 200, JSON.stringify(other.data));
  pr = (await call('c1', 'GET', `/api/propostas/${other.data.id}`)).data;
  assert.equal(pr.plan_other, 1);
  assert.equal(pr.admin_fee_pct, 20);
  assert.equal(pr.product_id, null);
  // Nova versão: mesmo código com a versão, simulador com as condições e "Atualizar proposta"
  const nv = await call('c1', 'POST', `/api/propostas/${ok.data.id}/nova-versao`, {});
  assert.equal(nv.status, 200, JSON.stringify(nv.data));
  assert.equal(nv.data.version, 2);
  assert.equal(nv.data.code, `${pr.code.replace(/-v\d+$/, '').replace(/.*/, (x) => x)}`.length ? nv.data.code : '');
  const v1 = (await call('c1', 'GET', `/api/propostas/${ok.data.id}`)).data;
  assert.equal(nv.data.code, `${v1.code}-v2`);
  assert.equal(v1.status, 'substituida');
  const u = new URL(nv.data.url, 'http://localhost');
  const q = u.searchParams;
  assert.equal(q.get('acao'), 'atualizar');
  assert.equal(q.get('plano'), String(plan.id));
  assert.equal(q.get('credito'), '200000');
  assert.equal(q.get('taxa_adm'), '18');
  const token = new URLSearchParams(u.hash.slice(1)).get('crm_token');
  assert.ok(token);
  // O simulador devolve os novos valores na mesma proposta (versão 2)
  const r = await fetch(`${base}/api/publico/simulador/proposta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, plano_id: String(plan.id), administradora: 'Adm Teste', credito: 250000, prazo: 200, parcela_inicial: 1500, taxa_adm_pct: 18, fundo_reserva_pct: 2, pdf_nome: 'v2.pdf', pdf_base64: PDF }) });
  assert.equal(r.status, 200, await r.text());
  const v2 = (await call('c1', 'GET', `/api/propostas/${nv.data.id}`)).data;
  assert.equal(v2.version, 2);
  assert.equal(v2.credit_value, 250000);
  assert.equal(v2.product_id, plan.id);
  assert.ok(v2.pdf_attachment_id);
  assert.ok(Date.parse(v2.created_at) >= Date.parse(v1.created_at));
  // Simulador com "Outros"
  const st = await call('c1', 'POST', '/api/propostas/iniciar', { contact_id: c.data.id });
  const t2 = new URLSearchParams(new URL(st.data.url, 'http://localhost').hash.slice(1)).get('crm_token');
  const r2 = await fetch(`${base}/api/publico/simulador/proposta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t2, plano_outros: true, administradora: 'Adm Teste', credito: 180000, prazo: 180, taxa_adm_pct: 22, fundo_reserva_pct: 1 }) });
  assert.equal(r2.status, 200, await r2.text());
  const p3 = (await call('c1', 'GET', `/api/propostas/${st.data.id}`)).data;
  assert.equal(p3.plan_other, 1);
  assert.equal(p3.admin_fee_pct, 22);
  assert.equal(p3.administrator_name, 'Adm Teste');
});

test('ficha por e-mail: modelo da Vero enviado pelo SMTP (remetente noreply@veroconsorciosbr.com.br) ou devolvido pronto sem SMTP', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Email Ficha', phone1: '11 94321-6006', email: 'cliente.ficha@exemplo.com' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const ps = await call('c1', 'POST', '/api/pre-vendas', { opportunity_id: opp.id });
  // Sem SMTP: devolve o e-mail pronto (HTML com o passo a passo e o botão) e o link mailto
  const off = await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/enviar-email`, { base: 'https://crm.vero.test/' });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal(off.data.sent, false);
  assert.equal(off.data.reason, 'nao_configurado');
  assert.equal(off.data.from, 'noreply@veroconsorciosbr.com.br');
  assert.match(off.data.html, /Acessar minha ficha/);
  assert.match(off.data.html, /4 últimos dígitos do seu celular/);
  assert.match(off.data.html, /https:\/\/crm\.vero\.test\/#\/ficha\//);
  assert.match(off.data.mailto, /^mailto:cliente\.ficha@exemplo\.com\?subject=/);
  // WhatsApp segue o modelo (4 dígitos e documentos)
  const pv = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}?base=https://crm.vero.test/`)).data;
  assert.match(pv.message.text, /4 últimos dígitos do seu celular/);
  assert.match(pv.message.text, /comprovante de endereço/);
  assert.match(pv.message.whatsapp_url, /^https:\/\/wa\.me\/5511943216006\?text=/);
  // SMTP de teste (servidor local)
  const net = require('node:net');
  const got = [];
  const smtp = net.createServer((sock) => {
    let data = false;
    let buf = '';
    sock.write('220 teste ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            sock.write('250 OK queued\r\n');
          } else got.push(line);
          continue;
        }
        got.push(line);
        if (/^EHLO/.test(line)) sock.write('250-teste\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH PLAIN/.test(line)) sock.write('235 ok\r\n');
        else if (/^(MAIL|RCPT)/.test(line)) sock.write('250 ok\r\n');
        else if (line === 'DATA') {
          data = true;
          sock.write('354 go\r\n');
        } else if (line === 'QUIT') sock.end('221 bye\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  try {
    assert.equal((await call('c1', 'PUT', '/api/email/config', { host: '127.0.0.1' })).status, 403);
    const cfg = await call('admin', 'PUT', '/api/email/config', { host: '127.0.0.1', port: smtp.address().port, security: 'none', user: 'noreply@veroconsorciosbr.com.br', password: 'segredo', from_name: 'Vero Consórcios' });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.configured, true);
    assert.equal(cfg.data.from_email, 'noreply@veroconsorciosbr.com.br');
    // "Responder para": padrão no admin@; endereço inválido (ou com quebra de linha) é recusado; vazio volta ao padrão
    assert.equal(cfg.data.reply_to, 'admin@veroconsorciosbr.com.br');
    assert.equal((await call('admin', 'PUT', '/api/email/config', { reply_to: 'sem arroba' })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/email/config', { reply_to: 'a@b.com\r\nBcc: x@y.com' })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/email/config', { reply_to: ' Time@Vero.test ' })).data.reply_to, 'time@vero.test');
    assert.equal((await call('admin', 'PUT', '/api/email/config', { reply_to: '' })).data.reply_to, 'admin@veroconsorciosbr.com.br');
    const sent = await call('c1', 'POST', `/api/pre-vendas/${ps.data.id}/enviar-email`, { base: 'https://crm.vero.test/' });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.equal(sent.data.sent, true, JSON.stringify(sent.data));
    assert.ok(got.includes('MAIL FROM:<noreply@veroconsorciosbr.com.br>'));
    assert.ok(got.includes('Reply-To: <admin@veroconsorciosbr.com.br>'), 'resposta do cliente cai no admin@');
    assert.ok(got.includes('RCPT TO:<cliente.ficha@exemplo.com>'));
    assert.ok(got.some((l) => /^Subject: =\?UTF-8\?B\?/.test(l)));
    const html = Buffer.from(got.join('\n').split('Content-Type: text/html; charset=utf-8')[1].split('\n\n')[1].split('--vero')[0].replace(/\s/g, ''), 'base64').toString('utf8');
    assert.match(html, /Acessar minha ficha/);
    const after = (await call('c1', 'GET', `/api/pre-vendas/${ps.data.id}`)).data;
    assert.equal(after.sent_via, 'email');
  } finally {
    smtp.close();
    await call('admin', 'PUT', '/api/email/config', { host: '', user: '', password: '', clear_password: true });
  }
});


/* ------------------------- Colaboradores, Central de documentos, Relatórios por perfil e BI ------------------------- */

const b64 = (text) => Buffer.from(text).toString('base64');

test('colaboradores: cadastro completo por modelo contratual, contratos com anexo, benefícios, situação e acesso só com o módulo', async () => {
  assert.equal((await call('c1', 'GET', '/api/colaboradores')).status, 403, 'especialista não acessa o RH');
  assert.equal((await call('gestor', 'GET', '/api/colaboradores')).status, 403);
  assert.equal((await call('admin', 'POST', '/api/colaboradores', { full_name: 'Ana CPF Errado', cpf: '111.111.111-11' })).status, 400);
  assert.equal((await call('admin', 'POST', '/api/colaboradores', { full_name: 'Bruno PJ', contract_type: 'pj' })).status, 400, 'PJ exige razão social e CNPJ');
  const lider = await call('admin', 'POST', '/api/colaboradores', { full_name: 'Carla Líder', job_title: 'Gerente comercial', contract_type: 'socio', partner_share_pct: 50, pay_model: 'fixa', base_salary: '15000', admission_date: '2021-03-01' });
  assert.equal(lider.status, 200, JSON.stringify(lider.data));
  assert.match(lider.data.code, /^COL-/);
  const e = await call('admin', 'POST', '/api/colaboradores', {
    full_name: 'Daniel Especialista', cpf: '529.982.247-25', rg: '1234567', birth_date: '1995-06-10', phone: '51 99999-0000', personal_email: 'daniel@gmail.com', corporate_email: 'daniel@veroconsorciosbr.com.br',
    cep: '90000-000', street: 'Rua A', number: '10', city: 'Porto Alegre', state: 'RS', emergency_name: 'Maria', emergency_relation: 'Mãe', emergency_phone: '51 98888-0000',
    job_title: 'Especialista em consórcios', job_function: 'Vendas consultivas', leader_id: lider.data.id, admission_date: '2025-01-15',
    contract_type: 'clt', work_schedule: 'Seg a sex, 9h-18h', weekly_hours: 44, daily_hours: 8, break_minutes: 60,
    pay_model: 'hibrida', base_salary: '3000', variable_description: '0,6% do crédito vendido', variable_target: '2000',
  });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal((await call('admin', 'POST', '/api/colaboradores', { full_name: 'Duplicado', cpf: '52998224725' })).status, 400, 'CPF único');
  const id = e.data.id;
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/beneficios`, { kind: 'beneficio', type: 'vale_refeicao', amount: 800, company_cost: 800 })).status, 200);
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/beneficios`, { kind: 'beneficio', type: 'plano_saude', description: 'Unimed', amount: 450 })).status, 200);
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/beneficios`, { kind: 'desconto', type: 'desconto_vt', value_type: 'percentual', amount: 6 })).status, 200);
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/beneficios`, { kind: 'desconto', type: 'inexistente' })).status, 400);
  const k = await call('admin', 'POST', `/api/colaboradores/${id}/contratos`, { title: 'Contrato de trabalho CLT', start_date: '2025-01-15', end_date: '2025-04-14', filename: 'contrato.pdf', content_base64: b64('%PDF-1.4 contrato') });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/contratos`, { title: 'X', start_date: '2025-02-01', end_date: '2025-01-01' })).status, 400, 'término antes do início');
  assert.equal((await call('admin', 'POST', `/api/colaboradores/${id}/arquivos`, { category: 'identificacao', filename: 'rg.exe', content_base64: b64('x') })).status, 400);
  const f = await call('admin', 'POST', `/api/colaboradores/${id}/arquivos`, { category: 'identificacao', filename: 'rg.png', content_base64: b64('png') });
  assert.equal(f.status, 200);
  const d = (await call('admin', 'GET', `/api/colaboradores/${id}`)).data;
  assert.equal(d.leader_name, 'Carla Líder');
  assert.equal(d.cost.fixed, 3000);
  assert.equal(d.cost.variable, 2000);
  assert.equal(d.cost.benefits, 1250);
  assert.equal(d.cost.discounts, 180, '6% do fixo');
  assert.equal(d.cost.total_cost, 6250);
  assert.equal(d.contracts[0].filename, 'contrato.pdf');
  assert.equal(d.files.length, 1);
  const dl = await fetch(`${base}/api/colaboradores-contratos/${k.data.id}/arquivo`, { headers: { Cookie: sessions.admin } });
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), '%PDF-1.4 contrato');
  // Situação: férias (data de início automática) e desligamento com data obrigatória
  assert.equal((await call('admin', 'PATCH', `/api/colaboradores/${id}`, { status: 'ferias', status_until: '2026-12-20' })).status, 200);
  assert.equal((await call('admin', 'PATCH', `/api/colaboradores/${id}`, { status: 'desligado' })).status, 400);
  assert.equal((await call('admin', 'PATCH', `/api/colaboradores/${id}`, { status: 'desligado', termination_date: '2026-09-30', termination_type: 'pedido', termination_reason: 'Nova oportunidade' })).status, 200);
  assert.equal((await call('admin', 'PATCH', `/api/colaboradores/${id}`, { base_salary: '3500' })).status, 200);
  const h = (await call('admin', 'GET', `/api/colaboradores/${id}`)).data.history;
  assert.ok(h.some((x) => x.kind === 'situacao' && /Desligado/.test(x.text)));
  assert.ok(h.some((x) => x.kind === 'remuneracao' && /3\.500/.test(x.text)));
  const list = (await call('admin', 'GET', '/api/colaboradores')).data;
  assert.ok(!list.rows.some((r) => r.id === id), 'desligado sai da lista padrão');
  assert.ok((await call('admin', 'GET', '/api/colaboradores?todos=1')).data.rows.some((r) => r.id === id));
  // Contrato vencendo gera alerta para quem tem o módulo
  const { contractSweep } = require('../server/services/people');
  await call('admin', 'PATCH', `/api/colaboradores/${id}`, { status: 'ativo', termination_date: '' });
  assert.ok(contractSweep(appDb) >= 1);
});

test('central de documentos: pastas padrão, subpastas, envio com validade, nova versão, alertas e acesso só do administrador', async () => {
  assert.equal((await call('gestor', 'GET', '/api/documentos')).status, 403);
  assert.equal((await call('c1', 'GET', '/api/documentos')).status, 403);
  const root = (await call('admin', 'GET', '/api/documentos')).data;
  assert.equal(root.folders.length, 8);
  const fiscal = root.folders.find((f) => /Fiscal/.test(f.name));
  const sub = await call('admin', 'POST', '/api/documentos/pastas', { name: 'Certidões negativas', parent_id: fiscal.id });
  assert.equal(sub.status, 200);
  assert.equal((await call('admin', 'POST', '/api/documentos/pastas', { name: 'Certidões negativas', parent_id: fiscal.id })).status, 400, 'nome repetido na mesma pasta');
  const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const doc = await call('admin', 'POST', '/api/documentos', { folder_id: sub.data.id, title: 'CND Federal', doc_number: '123', issuer: 'Receita Federal', expires_at: soon, filename: 'cnd.pdf', content_base64: b64('v1') });
  assert.equal(doc.status, 200, JSON.stringify(doc.data));
  assert.equal((await call('admin', 'POST', '/api/documentos', { folder_id: sub.data.id, filename: 'virus.exe', content_base64: b64('x') })).status, 400);
  let view = (await call('admin', 'GET', `/api/documentos?pasta=${sub.data.id}`)).data;
  assert.equal(view.documents[0].expiry, 'vencendo');
  assert.deepEqual(view.path.map((p) => p.name), [fiscal.name, 'Certidões negativas']);
  assert.ok((await call('admin', 'GET', '/api/documentos')).data.alerts.some((a) => a.id === doc.data.id));
  assert.ok((await call('admin', 'GET', '/api/documentos?q=Receita')).data.documents.some((a) => a.id === doc.data.id), 'busca em todas as pastas');
  // Nova versão: a anterior fica no histórico
  const v2 = await call('admin', 'POST', '/api/documentos', { id: doc.data.id, expires_at: '2027-12-31', filename: 'cnd-2.pdf', content_base64: b64('v2') });
  assert.equal(v2.data.version, 2);
  const det = (await call('admin', 'GET', `/api/documentos/${v2.data.id}`)).data;
  assert.equal(det.versions.length, 1);
  assert.equal(det.expiry, 'ok');
  const dl = await fetch(`${base}/api/documentos/${det.versions[0].id}/arquivo`, { headers: { Cookie: sessions.admin } });
  assert.equal(await dl.text(), 'v1');
  view = (await call('admin', 'GET', `/api/documentos?pasta=${sub.data.id}`)).data;
  assert.equal(view.documents.length, 1);
  // Pasta com arquivo não pode ser excluída; pasta principal também não
  const del = (url) => call('admin', 'DELETE', url);
  assert.equal((await del(`/api/documentos/pastas/${sub.data.id}`)).status, 400);
  assert.equal((await del(`/api/documentos/pastas/${fiscal.id}`)).status, 400);
  // Alerta de validade (uma vez por documento)
  const late = await call('admin', 'POST', '/api/documentos', { folder_id: sub.data.id, title: 'Alvará', expires_at: '2020-01-01', filename: 'alvara.pdf', content_base64: b64('a') });
  const { expirySweep } = require('../server/services/documents');
  assert.ok(expirySweep(appDb) >= 1);
  assert.equal(expirySweep(appDb), 0);
  assert.equal((await del(`/api/documentos/${late.data.id}`)).status, 200, 'arquivar');
  assert.equal((await del(`/api/documentos/${v2.data.id}?definitivo=1`)).status, 200);
  assert.equal((await del(`/api/documentos/pastas/${sub.data.id}`)).status, 400, 'ainda tem o arquivado');
  assert.equal((await del(`/api/documentos/${late.data.id}?definitivo=1`)).status, 200);
  assert.equal((await del(`/api/documentos/pastas/${sub.data.id}`)).status, 200);
});

test('relatórios por perfil: especialista só vê as próprias vendas, sem exportar; administrador exporta Excel e o pacote', async () => {
  const cat = (await call('c1', 'GET', '/api/relatorios')).data;
  assert.equal(cat.export, false);
  assert.deepEqual([...new Set(cat.reports.map((r) => r.group))], ['Meu desempenho']);
  assert.equal((await call('c1', 'GET', '/api/relatorios/leads_por_origem')).status, 403, 'sem dados de leads');
  assert.equal((await call('c1', 'GET', '/api/relatorios/fin_saldos')).status, 403);
  const mine = await call('c1', 'GET', '/api/relatorios/minhas_vendas?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z');
  assert.equal(mine.status, 200);
  assert.equal(mine.data.exportable, false);
  assert.ok(!mine.data.extra.columns.some((c) => /cliente|nome|telefone|email/i.test(c.key)), 'sem dados do cliente');
  assert.equal((await call('c1', 'GET', '/api/relatorios/minhas_vendas/csv')).status, 403);
  assert.equal((await call('c1', 'GET', '/api/relatorios/minhas_vendas/xlsx')).status, 403);
  const g = (await call('gestor', 'GET', '/api/relatorios')).data;
  assert.ok(g.reports.some((r) => r.group === 'Comercial'));
  assert.ok(!g.reports.some((r) => r.group === 'Financeiro' || r.group === 'Pessoas (RH)'));
  const a = (await call('admin', 'GET', '/api/relatorios')).data;
  assert.ok(['Vendas e operação', 'Financeiro', 'Pessoas (RH)', 'Comercial'].every((x) => a.reports.some((r) => r.group === x)));
  const x = await fetch(`${base}/api/relatorios/fin_pagar/xlsx?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z`, { headers: { Cookie: sessions.admin } });
  assert.equal(x.status, 200);
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const buf = Buffer.from(await x.arrayBuffer());
  assert.equal(buf.slice(0, 2).toString(), 'PK');
  const pk = await fetch(`${base}/api/relatorios-pacote.xlsx?grupo=Financeiro`, { headers: { Cookie: sessions.admin } });
  assert.equal(pk.status, 200);
  assert.ok((await pk.arrayBuffer()).byteLength > 1000);
  assert.equal((await fetch(`${base}/api/relatorios-pacote.xlsx`, { headers: { Cookie: sessions.gestor } })).status, 403);
  const saldo = (await call('admin', 'GET', '/api/relatorios/fin_saldos')).data;
  assert.equal(saldo.rows.length, 3, '30, 60 e 90 dias');
  assert.ok('excedente' in saldo.rows[0]);
  const rem = (await call('admin', 'GET', '/api/relatorios/rh_remuneracao')).data;
  assert.ok(rem.rows.some((r) => r.nome === 'Daniel Especialista'));
});

test('conexão BI: bases em JSON e CSV com o token da integração, sem dados pessoais sensíveis', async () => {
  assert.equal((await call(null, 'GET', '/api/bi')).status, 401);
  const t = await call('admin', 'POST', '/api/integracoes/bi/token');
  assert.equal(t.status, 200);
  const h = { Authorization: `Bearer ${t.data.token}` };
  const idx = await call(null, 'GET', '/api/bi', undefined, h);
  assert.equal(idx.status, 200, JSON.stringify(idx.data));
  assert.ok(idx.data.bases.some((b) => b.base === 'vendas'));
  for (const b of idx.data.bases) {
    const r = await call(null, 'GET', `/api/bi/${b.base}`, undefined, h);
    assert.equal(r.status, 200, `${b.base}: ${JSON.stringify(r.data)}`);
  }
  await call('admin', 'POST', '/api/colaboradores', { full_name: 'Elisa BI', cpf: '390.533.447-05', pix_key: 'elisa@pix', personal_email: 'elisa@gmail.com', job_title: 'Analista' });
  const col = (await call(null, 'GET', '/api/bi/colaboradores', undefined, h)).data;
  assert.ok(col.linhas >= 1);
  assert.ok(!Object.keys(col.dados[0]).some((k) => /^(cpf|rg|pix_key|personal_email|corporate_email|phone)$|bank|email|telefone/i.test(k)));
  assert.ok(!JSON.stringify(col.dados).includes('39053344705'));
  const csv = await fetch(`${base}/api/bi/financeiro?formato=csv&token=${encodeURIComponent(t.data.token)}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.equal((await call(null, 'GET', '/api/bi/inexistente', undefined, h)).status, 400);
  assert.equal((await fetch(`${base}/api/bi/vendas?token=errado`)).status, 401);
});

test('calendário 360: só leitura, reúne tarefas, R1/R2, atividades e o one-on-one marcado pelo líder; escopo por perfil', async () => {
  const c1 = await userId('c1@t.com');
  const c2 = await userId('c2@t.com');
  const day = (n, h = 14) => {
    const d = new Date(Date.now() + n * 86400000);
    d.setUTCHours(h, 0, 0, 0);
    return d.toISOString();
  };
  // One-on-one: só líder/administrador, só com quem é da equipe
  assert.equal((await call('c1', 'POST', '/api/time/one-on-ones', { user_id: c1, start_at: day(2), end_at: day(2, 15) })).status, 403);
  assert.equal((await call('gestor', 'POST', '/api/time/one-on-ones', { user_id: c2, start_at: day(2), end_at: day(2, 15) })).status, 403, 'fora da equipe');
  assert.equal((await call('gestor', 'POST', '/api/time/one-on-ones', { user_id: c1, start_at: day(2, 15), end_at: day(2, 14) })).status, 400);
  const oo = await call('gestor', 'POST', '/api/time/one-on-ones', { user_id: c1, start_at: day(2), end_at: day(2, 15), agenda: 'Metas do mês e pipeline' });
  assert.equal(oo.status, 200, JSON.stringify(oo.data));
  assert.ok((await call('gestor', 'GET', '/api/time/one-on-ones')).data.some((t) => t.id === oo.data.id && t.member_name === 'Cons 1'));
  // Calendário do especialista: o próprio, com o one-on-one e as atividades registradas
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Calendário', phone1: '11 93817-5501', origin: 'site', relationship: 'lead' });
  await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'ligacao_realizada', result: 'atendida' });
  await call('c1', 'POST', '/api/tarefas', { contact_id: c.data.id, type: 'ligar', title: 'Ligar de volta', due_at: day(1, 13) });
  const from = new Date(Date.now() - 86400000).toISOString();
  const to = new Date(Date.now() + 7 * 86400000).toISOString();
  const cal = await call('c1', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.equal(cal.status, 200, JSON.stringify(cal.data));
  assert.equal(cal.data.scope, 'Meu calendário');
  const kinds = new Set(cal.data.events.map((e) => e.kind));
  assert.ok(kinds.has('one_on_one') && kinds.has('atividade') && kinds.has('tarefa'), [...kinds].join(','));
  const one = cal.data.events.find((e) => e.kind === 'one_on_one');
  assert.equal(one.created_by_name, 'Gestor');
  assert.ok(one.end, 'one-on-one com término');
  assert.ok(cal.data.totals.one_on_one >= 1 && cal.data.totals.atividades >= 1);
  assert.ok(!cal.data.events.some((e) => e.user_id && e.user_id !== c1 && e.kind !== 'one_on_one'), 'só os registros do próprio especialista');
  // O líder vê o calendário dele (com o one-on-one que marcou), de alguém da equipe ou da equipe toda
  const lead = await call('gestor', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.ok(lead.data.events.some((e) => e.kind === 'one_on_one'), 'líder vê o one-on-one que marcou');
  assert.equal((await call('gestor', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&user_id=${c1}`)).data.scope, 'Calendário de Cons 1');
  assert.equal((await call('gestor', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&user_id=${c2}`)).status, 403);
  assert.equal((await call('c1', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&user_id=${c2}`)).status, 403);
  assert.equal((await call('gestor', 'GET', `/api/calendario?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&todos=1`)).data.scope, 'Toda a equipe');
  // Período inválido; o calendário não tem rota de criação
  assert.equal((await call('c1', 'GET', `/api/calendario?from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}`)).status, 400);
  assert.equal((await call('c1', 'POST', '/api/calendario', {})).status, 405);
});

test('inbox: conversa direta e em grupo, anexos, não lidas no resumo e só participantes leem', async () => {
  const c1 = await userId('c1@t.com');
  const c2 = await userId('c2@t.com');
  const gestor = await userId('gestor@t.com');
  const people = await call('c1', 'GET', '/api/inbox/pessoas');
  assert.ok(people.data.some((u) => u.id === gestor) && !people.data.some((u) => u.id === c1));
  const d = await call('c1', 'POST', '/api/inbox/conversas', { user_id: gestor });
  assert.equal(d.status, 200);
  assert.equal((await call('gestor', 'POST', '/api/inbox/conversas', { user_id: c1 })).data.id, d.data.id, 'mesma conversa direta');
  assert.equal((await call('c1', 'POST', `/api/inbox/conversas/${d.data.id}/mensagens`, {})).status, 400);
  const m1 = await call('c1', 'POST', `/api/inbox/conversas/${d.data.id}/mensagens`, { body: 'Bom dia! Pode revisar a proposta do cliente X?' });
  assert.equal(m1.status, 200, JSON.stringify(m1.data));
  const m2 = await call('c1', 'POST', `/api/inbox/conversas/${d.data.id}/mensagens`, { body: 'Segue o PDF', file: { filename: 'proposta.pdf', content_base64: PDF } });
  assert.equal(m2.data.filename, 'proposta.pdf');
  assert.equal((await call('c1', 'POST', `/api/inbox/conversas/${d.data.id}/mensagens`, { file: { filename: 'virus.exe', content_base64: PDF } })).status, 400);
  assert.equal((await call('gestor', 'GET', '/api/comunicacao/resumo')).data.inbox, 2);
  const list = (await call('gestor', 'GET', '/api/inbox/conversas')).data;
  const conv = list.find((x) => x.id === d.data.id);
  assert.equal(conv.title, 'Cons 1');
  assert.equal(conv.unread, 2);
  const msgs = await call('gestor', 'GET', `/api/inbox/conversas/${d.data.id}/mensagens`);
  assert.equal(msgs.data.rows.length, 2);
  assert.equal((await call('gestor', 'GET', '/api/comunicacao/resumo')).data.inbox, 0, 'abrir marca como lidas');
  const after = await call('gestor', 'GET', `/api/inbox/conversas/${d.data.id}/mensagens?after_id=${m1.data.id}`);
  assert.equal(after.data.rows.length, 1);
  const file = await fetch(`${base}/api/inbox/arquivos/${m2.data.id}`, { headers: { Cookie: sessions.gestor } });
  assert.equal(file.status, 200);
  assert.equal((await call('c2', 'GET', `/api/inbox/conversas/${d.data.id}/mensagens`)).status, 403, 'quem não participa não lê');
  assert.equal((await fetch(`${base}/api/inbox/arquivos/${m2.data.id}`, { headers: { Cookie: sessions.c2 } })).status, 403);
  // Grupo
  assert.equal((await call('c1', 'POST', '/api/inbox/conversas', { title: 'Sem gente', member_ids: [] })).status, 400);
  const g = await call('gestor', 'POST', '/api/inbox/conversas', { title: 'Time A', member_ids: [c1, c2] });
  assert.equal(g.status, 200);
  await call('c2', 'POST', `/api/inbox/conversas/${g.data.id}/mensagens`, { body: 'Reunião às 9h amanhã' });
  assert.ok((await call('c1', 'GET', '/api/comunicacao/resumo')).data.inbox >= 1);
  assert.equal((await call('c1', 'PATCH', `/api/inbox/conversas/${g.data.id}`, { remove_ids: [c2] })).status, 403, 'só quem criou altera');
  assert.equal((await call('c2', 'PATCH', `/api/inbox/conversas/${g.data.id}`, { leave: true })).status, 200);
  assert.equal((await call('c2', 'GET', `/api/inbox/conversas/${g.data.id}/mensagens`)).status, 403, 'saiu do grupo');
});

test('tickets: abertura com responsável e anexo, iniciar, devolver, responder, concluir, reabrir e permissões', async () => {
  const gestor = await userId('gestor@t.com');
  const c2 = await userId('c2@t.com');
  assert.equal((await call('c1', 'POST', '/api/tickets', { title: 'Arte', description: '' , assignee_id: gestor })).status, 400);
  assert.equal((await call('c1', 'POST', '/api/tickets', { title: 'Arte', description: 'x' })).status, 400, 'responsável obrigatório');
  const t = await call('c1', 'POST', '/api/tickets', {
    title: 'Arte para campanha de imóvel', description: 'Post 1080x1080 para Instagram com a taxa da campanha.', assignee_id: gestor, category: 'marketing', priority: 'alta',
    due_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), files: [{ filename: 'briefing.pdf', content_base64: PDF }],
  });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.match(t.data.code, /^T-\d{6}$/);
  assert.ok((await call('gestor', 'GET', '/api/notificacoes')).data.rows.some((n) => n.kind === 'ticket' && n.link === `#/comunicacao/tickets/${t.data.id}`));
  assert.equal((await call('gestor', 'GET', '/api/comunicacao/resumo')).data.tickets, 1);
  assert.ok((await call('gestor', 'GET', '/api/tickets?caixa=recebidos')).data.some((x) => x.id === t.data.id));
  assert.ok((await call('c1', 'GET', '/api/tickets?caixa=enviados')).data.some((x) => x.id === t.data.id));
  assert.equal((await call('c2', 'GET', `/api/tickets/${t.data.id}`)).status, 403);
  assert.equal((await call('c1', 'GET', '/api/tickets?caixa=todos')).status, 403);
  let d = (await call('gestor', 'GET', `/api/tickets/${t.data.id}`)).data;
  assert.equal(d.files.length, 1);
  assert.equal(d.can.iniciar, true);
  assert.equal(d.can.responder, false);
  // Solicitante não conclui o próprio ticket; responsável inicia, devolve (com motivo) e o solicitante responde
  assert.equal((await call('c1', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'concluir' })).status, 403);
  assert.equal((await call('gestor', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'iniciar' })).data.status, 'em_andamento');
  assert.equal((await call('gestor', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'devolver' })).status, 400, 'devolver exige o que falta');
  d = (await call('gestor', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'devolver', body: 'Qual a taxa e o prazo da campanha?' })).data;
  assert.equal(d.status, 'devolvido');
  assert.equal((await call('c1', 'GET', '/api/comunicacao/resumo')).data.tickets, 1, 'devolvido aparece para o solicitante');
  d = (await call('c1', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'responder', body: 'Taxa 15%, prazo 200 meses.', files: [{ filename: 'tabela.xlsx', content_base64: PDF }] })).data;
  assert.equal(d.status, 'em_andamento');
  d = (await call('gestor', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'concluir', body: 'Arte entregue.', files: [{ filename: 'arte-final.png', content_base64: PDF }] })).data;
  assert.equal(d.status, 'concluido');
  assert.equal(d.resolution, 'Arte entregue.');
  assert.equal(d.files.length, 3);
  assert.deepEqual(d.events.map((e) => e.kind), ['criado', 'iniciado', 'devolvido', 'respondido', 'concluido']);
  const f = await fetch(`${base}/api/tickets/arquivos/${d.files[2].id}`, { headers: { Cookie: sessions.c1 } });
  assert.equal(f.status, 200);
  // Reabrir exige motivo; transferir para outra pessoa
  assert.equal((await call('c1', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'reabrir' })).status, 400);
  assert.equal((await call('c1', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'reabrir', body: 'Faltou a versão para stories.' })).data.status, 'aberto');
  d = (await call('gestor', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'transferir', assignee_id: c2, body: 'Fica com o C2.' })).data;
  assert.equal(d.assignee_id, c2);
  assert.ok((await call('c2', 'GET', '/api/tickets?caixa=recebidos')).data.some((x) => x.id === t.data.id));
  assert.equal((await call('admin', 'GET', '/api/tickets?caixa=todos&status=abertos')).data.some((x) => x.id === t.data.id), true);
  assert.equal((await call('c1', 'POST', `/api/tickets/${t.data.id}/acao`, { action: 'cancelar', body: 'Campanha suspensa.' })).data.status, 'cancelado');
});

test('WhatsApp da empresa: webhook da Meta (verificação e assinatura), conversa ligada ao lead, janela de 24h, modelo e status', async () => {
  const crypto = require('node:crypto');
  // Sem conexão: envio recusado com a orientação
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Zap', phone1: '11 98765-4321', whatsapp: '11 98765-4321', origin: 'site', relationship: 'lead' });
  const start = await call('c1', 'POST', '/api/whatsapp/conversas', { contact_id: c.data.id });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const conv = (await call('c1', 'GET', `/api/whatsapp/conversas/${start.data.id}`)).data.conversation;
  assert.equal(conv.wa_id, '5511987654321');
  assert.equal(conv.window_open, false);
  const off = await call('c1', 'POST', `/api/whatsapp/conversas/${start.data.id}/mensagens`, { body: 'Olá' });
  assert.equal(off.status, 400);
  assert.match(off.data.error, /ainda não está conectado/);
  // Administrador conecta (token, phone number id, app secret e token de verificação)
  assert.equal((await call('c1', 'PUT', '/api/whatsapp/config', { phone_number_id: '123' })).status, 403);
  assert.equal((await call('admin', 'PUT', '/api/whatsapp/config', { phone_number_id: '1098765', token: 'EAAG-teste', app_secret: 'segredo-app', verify_token: 'verifica-vero', template_name: 'retomar_contato' })).status, 200);
  const st = (await call('admin', 'GET', '/api/whatsapp/status')).data;
  assert.equal(st.configured, true);
  assert.match(st.webhook_url, /\/api\/whatsapp\/webhook$/);
  assert.equal((await call('c1', 'GET', '/api/whatsapp/status')).data.verify_token, undefined, 'só o administrador vê o token de verificação');
  // Verificação do webhook
  const v = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verifica-vero&hub.challenge=12345`);
  assert.equal(v.status, 200);
  assert.equal(await v.text(), '12345');
  assert.equal((await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`)).status, 403);
  // Fora da janela de 24h: só o modelo
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).startsWith('https://graph.facebook.com/')) {
      sent.push([String(url), JSON.parse(opts.body), opts.headers.Authorization]);
      return new Response(JSON.stringify({ messages: [{ id: `wamid.out${sent.length}` }] }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  try {
    const noWin = await call('c1', 'POST', `/api/whatsapp/conversas/${start.data.id}/mensagens`, { body: 'Olá, tudo bem?' });
    assert.equal(noWin.status, 400);
    assert.equal(noWin.data.details.needs_template, true);
    const tpl = await call('c1', 'POST', `/api/whatsapp/conversas/${start.data.id}/mensagens`, { template: 'retomar_contato', params: ['Cliente'] });
    assert.equal(tpl.status, 200, JSON.stringify(tpl.data));
    assert.equal(tpl.data.status, 'enviada');
    assert.equal(sent[0][0], 'https://graph.facebook.com/v21.0/1098765/messages');
    assert.equal(sent[0][1].type, 'template');
    assert.equal(sent[0][1].to, '5511987654321');
    assert.equal(sent[0][2], 'Bearer EAAG-teste');
    // Mensagem do cliente pelo webhook (assinada): vira mensagem da conversa, atividade no lead e aviso ao responsável
    const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: '1098765' }, contacts: [{ wa_id: '551187654321', profile: { name: 'Zap' } }],
      messages: [{ from: '551187654321', id: 'wamid.in1', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Oi! Tenho interesse no consórcio.' } }],
      statuses: [{ id: 'wamid.out1', status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '5511987654321' }],
    } }] }] });
    const bad = await fetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=000' }, body: payload });
    assert.equal(bad.status, 401, 'assinatura inválida é recusada');
    const sig = `sha256=${crypto.createHmac('sha256', 'segredo-app').update(payload).digest('hex')}`;
    const ok = await fetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: payload });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { mensagens: 1, status: 1 });
    // Repetição do mesmo evento não duplica
    await fetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: payload });
    const list = (await call('c1', 'GET', '/api/whatsapp/conversas')).data;
    const row = list.find((x) => x.id === start.data.id);
    assert.ok(row, 'número sem o nono dígito cai na mesma conversa do cadastro');
    assert.equal(row.unread, 1);
    assert.equal(row.window_open, true);
    assert.equal((await call('c1', 'GET', '/api/comunicacao/resumo')).data.whatsapp, 1);
    const full = (await call('c1', 'GET', `/api/whatsapp/conversas/${start.data.id}`)).data;
    assert.equal(full.messages.filter((m) => m.direction === 'in').length, 1);
    assert.equal(full.messages.find((m) => m.wamid === 'wamid.out1').status, 'entregue');
    assert.ok((await call('c1', 'GET', '/api/notificacoes')).data.rows.some((n) => n.kind === 'whatsapp'));
    // Dentro da janela: texto livre; mensagens entram no histórico do lead
    const txt = await call('c1', 'POST', `/api/whatsapp/conversas/${start.data.id}/mensagens`, { body: 'Que ótimo! Posso te ligar agora?' });
    assert.equal(txt.status, 200, JSON.stringify(txt.data));
    assert.equal(sent[1][1].type, 'text');
    const hist = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/historico`)).data.rows;
    assert.ok(hist.some((a) => a.type === 'mensagem_recebida' && a.source === 'whatsapp'));
    assert.ok(hist.filter((a) => a.type === 'mensagem_enviada' && a.source === 'whatsapp').length >= 2);
    // Número desconhecido: conversa sem cadastro, avisando a gestão; outro especialista não vê
    const p2 = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '5531977776543', profile: { name: 'Desconhecido' } }], messages: [{ from: '5531977776543', id: 'wamid.in2', timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'Segue a foto' } }] } }] }] });
    await fetch(`${base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': `sha256=${crypto.createHmac('sha256', 'segredo-app').update(p2).digest('hex')}` }, body: p2 });
    const adminList = (await call('admin', 'GET', '/api/whatsapp/conversas?filtro=sem_cadastro')).data;
    const unk = adminList.find((x) => x.wa_id === '5531977776543');
    assert.ok(unk && !unk.contact_id);
    assert.equal(unk.name, 'Desconhecido');
    assert.equal((await call('c2', 'GET', `/api/whatsapp/conversas/${start.data.id}`)).status, 403);
    assert.equal((await call('leitor', 'GET', '/api/whatsapp/conversas')).status, 403, 'perfil de leitura sem WhatsApp');
    // Vincular a conversa a um cadastro
    const linked = await call('admin', 'PATCH', `/api/whatsapp/conversas/${unk.id}`, { contact_id: c.data.id, status: 'encerrada' });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal(linked.data.conversation.contact_id, c.data.id);
  } finally {
    globalThis.fetch = realFetch;
  }
  // Oposição a contato por WhatsApp bloqueia o envio
  assert.equal((await call('c1', 'POST', `/api/cadastros/${c.data.id}/consentimentos`, { channel: 'whatsapp', status: 'oposicao', source: 'pedido pelo WhatsApp' })).status, 200);
  const blocked = await call('c1', 'POST', `/api/whatsapp/conversas/${start.data.id}/mensagens`, { template: 'retomar_contato' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /oposição/);
});

test('funil de perdidos: espelho do funil com a etapa da perda e os motivos (MP); só líder e administrador', async () => {
  const stages = (await call('c1', 'GET', '/api/meta')).data.stages;
  const st = (k) => stages.find((s) => s.key === k).id;
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Perdido na Qualificação', phone1: '11 93817-5511', origin: 'site', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'mensagem_enviada', notes: 'WhatsApp' });
  await triage('c1', c.data.id);
  assert.equal((await call('c1', 'POST', `/api/oportunidades/${opp.id}/etapa`, { stage_id: st('perdido'), lost_reason: 'preco', lost_notes: 'Parcela alta' })).status, 200);
  assert.equal((await call('c1', 'GET', '/api/funil/perdidos')).status, 403, 'especialista não vê o funil de perdidos');
  const r = await call('gestor', 'GET', '/api/funil/perdidos?days=30');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!r.data.stages.some((s) => s.key === 'venda'), 'sem a coluna Venda');
  const q = r.data.stages.find((s) => s.key === 'qualificado');
  const card = q.cards.find((x) => x.id === opp.id);
  assert.ok(card, 'perdido aparece na etapa em que estava');
  assert.equal(card.lost_reason, 'preco');
  assert.ok(q.reasons.some((x) => x.value === 'preco' && x.n >= 1));
  assert.ok(r.data.reasons.some((x) => x.value === 'preco'));
  assert.equal((await call('admin', 'GET', '/api/funil/perdidos')).status, 200);
});

test('produtos do lead: quatro áreas com oportunidades, faixa de captação em investimentos e potencial somado', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Cross-sell', phone1: '11 93817-5502', origin: 'indicacao', relationship: 'lead' });
  assert.equal((await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'seguros' })).status, 400, 'oportunidade obrigatória');
  assert.equal((await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'seguros', sub_type: 'reserva_emergencia' })).status, 400, 'oportunidade de outra área');
  assert.equal((await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'seguros', sub_type: 'vida_familia', value_range: 'ate_50k' })).status, 400, 'faixa só em investimentos');
  const a = await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'seguros', sub_type: 'vida_familia', description: 'Proteção da renda', value: 300000, notes: 'Dois filhos' });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const b = await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'investimentos', sub_type: 'migracao_carteira', value_range: '200k_500k' });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  await call('c1', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'consorcio', sub_type: 'veiculo', value: 90000 });
  let l = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/produtos`)).data;
  assert.equal(l.rows.length, 3);
  assert.equal(l.totals.investimentos.potential, 350000, 'faixa usa o valor de referência');
  assert.equal(l.potential, 300000 + 350000 + 90000);
  assert.equal((await call('c1', 'PATCH', `/api/produtos-lead/${a.data.id}`, { status: 'descartado' })).status, 200);
  l = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/produtos`)).data;
  assert.equal(l.totals.seguros.count, 0, 'descartado sai do potencial');
  assert.equal((await call('c2', 'GET', `/api/cadastros/${c.data.id}/produtos`)).status, 404, 'outro especialista não vê (fora do escopo)');
  assert.equal((await call('leitor', 'POST', '/api/produtos-lead', { contact_id: c.data.id, area: 'consorcio', sub_type: 'imovel' })).status, 403);
  assert.equal((await call('c1', 'DELETE', `/api/produtos-lead/${b.data.id}`)).status, 200);
});

test('diagnóstico financeiro: abre com os dados do cliente, salva pela ferramenta, conclui e mostra o resumo no lead', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Diagnóstico', phone1: '11 93817-5503', email: 'diag@exemplo.com', origin: 'site', relationship: 'lead' });
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.current, null);
  const s = await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.match(s.data.url, /^ferramentas\/diagnostico-financeiro\.html\?crm=\d+#\/clientes\/crm-\d+$/);
  assert.equal((await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id })).data.id, s.data.id, 'retoma o que está em andamento');
  const t = await call('c1', 'GET', `/api/diagnosticos/${s.data.id}/dados`);
  assert.equal(t.data.prefill.nome, 'Cliente Diagnóstico');
  assert.equal(t.data.prefill.email, 'diag@exemplo.com');
  assert.equal(t.data.client_id, `crm-${s.data.id}`);
  assert.equal(t.data.consultant.name, 'Cons 1');
  assert.equal((await call('c2', 'GET', `/api/diagnosticos/${s.data.id}/dados`)).status, 404);
  // Salvamento automático pela ferramenta; coleta finalizada conclui
  assert.equal((await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, {})).status, 400);
  const save = await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, cadastro: { nome: 'Cliente Diagnóstico' }, objetivos: [{ titulo: 'Reserva' }], plano: [] } });
  assert.equal(save.data.status, 'em_andamento');
  const done = await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true, objetivos: [{ titulo: 'Reserva' }, { titulo: 'Imóvel' }], plano: [{ titulo: 'Montar a reserva', prazo: 'curto' }], imoveis: [{}], cartoes: [{}] } });
  assert.equal(done.data.status, 'concluido');
  const v = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.current;
  assert.equal(v.status, 'concluido');
  assert.deepEqual(v.summary.objetivos, ['Reserva', 'Imóvel']);
  assert.equal(v.summary.plano[0].titulo, 'Montar a reserva');
  assert.equal(v.summary.patrimonio_itens, 1);
  // Sem "refazer": abrir de novo devolve o mesmo diagnóstico
  const n = await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id, new: true });
  assert.equal(n.data.id, s.data.id);
  assert.equal(n.data.created, false);
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.history.length, 0);
  // Resultado da ferramenta: Nota Vero, Estrela Vero, Matriz de oportunidades e Bússola chegam ao resumo do lead
  const resultado = {
    estrela: { nota: 62, pilares: [{ id: 'organizacao', nome: 'Organização', pct: 70, status: 'ok' }, { id: 'protecao', nome: 'Proteção', pct: 30, status: 'critico' }] },
    matriz: [{ titulo: 'Seguro de vida', area: 'Proteção', produto: 'Seguro', prioridade: 'Alta', prazo: 'Curto', potencial: 9, detalhe: 'Seguro de vida com capital de R$ 500 mil.' }],
    bussola: { nota: 58, norte: { id: 'organizacao', nome: 'Organização', status: 'atencao', resumo: 'Sobra baixa.', acao: 'Montar o orçamento' }, dimensoes: [{ id: 'organizacao', nome: 'Organização', nota: 40, status: 'atencao', resumo: 'Sobra baixa.' }] },
  };
  await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true }, resultado });
  await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true, x: 2 }, resultado: { estrela: 'inválido' } });
  const sum = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.current.summary;
  assert.equal(sum.resultado.estrela.nota, 62, 'resultado inválido não apaga o anterior');
  assert.equal(sum.resultado.matriz[0].titulo, 'Seguro de vida');
  assert.equal(sum.resultado.bussola.norte.acao, 'Montar o orçamento');
  // A página da ferramenta é servida com política própria (script embutido, mesma origem)
  const page = await fetch(`${base}/ferramentas/diagnostico-financeiro.html`);
  if (page.status === 200) assert.match(page.headers.get('content-security-policy'), /script-src 'self' 'unsafe-inline' blob:/);
});

test('IA Vero: insights do lead (próximo passo, canal, BANT, objeções), chat interno, avaliação, base da equipe e IA generativa opcional', async () => {
  const assistant = require('../server/services/assistant');
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Lead da IA', phone1: '11 93817-5504', origin: 'instagram', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, type: 'ligacao_realizada', result: 'nao_atendida' });
  await call('c1', 'PATCH', `/api/oportunidades/${opp.id}`, { objective_type: 'aquisicao', credit_category: 'imovel' });
  const ins = await call('c1', 'GET', `/api/ia/leads/${c.data.id}`);
  assert.equal(ins.status, 200, JSON.stringify(ins.data));
  assert.equal(ins.data.stage.key, 'tentativa');
  assert.match(ins.data.next, /qualificação/i);
  assert.ok(ins.data.canal.channel && ins.data.canal.reason);
  assert.deepEqual(ins.data.bant.map((b) => b.key), ['B', 'A', 'N', 'T']);
  assert.equal(ins.data.bant.find((b) => b.key === 'N').ok, true);
  assert.ok(ins.data.objections.length >= 5);
  assert.ok(ins.data.questions.length >= 3);
  assert.ok(ins.data.r1_deadline, 'prazo da R1 a partir do primeiro contato');
  assert.equal((await call('c2', 'GET', `/api/ia/leads/${c.data.id}`)).status, 404);
  // Chat com o motor interno
  const st = (await call('c1', 'GET', '/api/ia/status')).data;
  assert.equal(st.generative, false);
  assert.ok(st.suggestions.length >= 5);
  const a1 = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Objeção: está caro' });
  assert.equal(a1.status, 200, JSON.stringify(a1.data));
  assert.equal(a1.data.engine, 'interna');
  assert.match(a1.data.answer, /Objeção/);
  const a2 = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Qual canal e horário tentar?' });
  assert.match(a2.data.answer, /Canal sugerido/);
  assert.equal((await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: '' })).status, 400);
  assert.equal((await call('c1', 'POST', '/api/ia/avaliar', { message_id: a1.data.id, rating: 1 })).status, 200);
  assert.notEqual(a2.data.thread, a1.data.thread, 'pergunta sem conversa aberta inicia outra conversa');
  const list = (await call('c1', 'GET', `/api/ia/leads/${c.data.id}/conversa`)).data;
  assert.equal(list.threads.length, 2, 'cada pergunta sem conversa aberta inicia uma conversa');
  assert.equal(list.messages.length, 0, 'sem conversa escolhida: Nova conversa');
  const a3 = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'O que foi combinado com o cliente?', thread: a1.data.thread });
  assert.match(a3.data.answer, /O que foi combinado/);
  assert.equal(a3.data.thread, a1.data.thread);
  const hist = (await call('c1', 'GET', `/api/ia/leads/${c.data.id}/conversa?thread=${a1.data.thread}`)).data.messages;
  assert.equal(hist.length, 4);
  assert.equal(hist.find((m) => m.id === a1.data.id).rating, 1);
  assert.match((await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Objeções' })).data.answer, /Objeções mais comuns/);
  assert.match((await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Mensagem pronta para o WhatsApp' })).data.answer, /Mensagem pronta/);
  assert.ok(ins.data.sources.some((x) => x.key === 'atividades'), 'fontes consultadas');
  // Base de conhecimento: só a liderança cadastra; o item aparece nas objeções do lead
  assert.equal((await call('c1', 'POST', '/api/ia/conhecimento', { kind: 'objecao', title: 'x', content: 'y' })).status, 403);
  const kb = await call('gestor', 'POST', '/api/ia/conhecimento', { kind: 'objecao', title: 'Vou falar com meu sócio', content: 'Claro, {nome}! Marcamos com vocês dois?' });
  assert.equal(kb.status, 200, JSON.stringify(kb.data));
  const ins2 = (await call('c1', 'GET', `/api/ia/leads/${c.data.id}`)).data;
  const fromKb = ins2.objections.find((o) => o.kb_id === kb.data.id);
  assert.equal(fromKb.response, 'Claro, Lead! Marcamos com vocês dois?');
  assert.equal((await call('c1', 'POST', '/api/ia/avaliar', { kb_id: kb.data.id, rating: -1 })).status, 200);
  // IA generativa (opcional): só o administrador liga; cliente da API simulado nos testes
  assert.equal((await call('c1', 'PUT', '/api/ia/config', { enabled: true })).status, 403);
  const seen = [];
  assistant.setClientFactory(() => ({ beta: { messages: { create: async (req) => { seen.push(req); return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text: 'Resposta da IA generativa.' }] }; } } } }));
  try {
    const cfg = await call('admin', 'PUT', '/api/ia/config', { enabled: true, provider: 'claude', api_key: 'sk-ant-teste' });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.generative, true);
    const g = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Como conduzir a próxima conversa?' });
    assert.equal(g.data.engine, 'claude');
    assert.equal(g.data.answer, 'Resposta da IA generativa.');
    assert.equal(seen[0].model, 'claude-opus-5-5');
    assert.deepEqual(seen[0].betas, ['server-side-fallback-2026-07-01']);
    assert.equal(seen[0].fallbacks, 'default');
    assert.equal(seen[0].system[0].cache_control.type, 'ephemeral');
    assert.ok(!JSON.stringify(seen[0]).includes('sk-ant-teste'), 'a chave não vai no conteúdo');
    assert.equal(seen[0].messages[seen[0].messages.length - 1].content, 'Como conduzir a próxima conversa?');
    // Recusa ou erro do modelo: responde com o motor interno
    assistant.setClientFactory(() => ({ beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } }));
    const r = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Checklist BANT' });
    assert.equal(r.data.engine, 'interna');
    assistant.setClientFactory(() => ({ beta: { messages: { create: async () => { throw new Error('rede'); } } } }));
    const e = await call('c1', 'POST', `/api/ia/leads/${c.data.id}/conversa`, { message: 'Checklist BANT' });
    assert.equal(e.data.engine, 'interna');
    assert.match(e.data.note, /motor interno/);
  } finally {
    assistant.setClientFactory(null);
    await call('admin', 'PUT', '/api/ia/config', { enabled: false, provider: 'gemini', clear_claude_key: true });
  }
});

test('pipeline: filtros de data de criação (de/até) e de valor (mínimo/máximo)', async () => {
  const mk = async (name, phone, credit) => {
    const c = await call('c1', 'POST', '/api/cadastros', { name, phone1: phone, origin: 'site', relationship: 'lead', credit_value: credit });
    return (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  };
  const a = await mk('Filtro Valor Baixo', '11 93817-5521', 80000);
  const b = await mk('Filtro Valor Alto', '11 93817-5522', 900000);
  const cards = async (q) => (await call('c1', 'GET', `/api/funil?${new URLSearchParams(q)}`)).data.stages.flatMap((s) => s.cards).map((x) => x.id);
  let ids = await cards({ value_min: 500000 });
  assert.ok(ids.includes(b.id) && !ids.includes(a.id), 'valor mínimo');
  ids = await cards({ value_max: 100000 });
  assert.ok(ids.includes(a.id) && !ids.includes(b.id), 'valor máximo');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  ids = await cards({ created_from: today, created_to: today });
  assert.ok(ids.includes(a.id) && ids.includes(b.id), 'criados hoje');
  ids = await cards({ created_to: '2020-01-01' });
  assert.ok(!ids.includes(a.id), 'data de criação até');
  const list = (await call('c1', 'GET', '/api/oportunidades?value_min=500000&limit=200')).data.rows.map((x) => x.id);
  assert.ok(list.includes(b.id) && !list.includes(a.id), 'a lista usa os mesmos filtros');
});

test('arquivos do lead: anexa com tipo, descrição, objetivo e observações; edita, baixa e quem anexou remove', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Arquivos', phone1: '11 93817-5531', origin: 'site', relationship: 'lead' });
  const meta = (await call('c1', 'GET', '/api/meta')).data.options.tipo_documento.map((o) => o.value);
  assert.ok(['extrato', 'apolice', 'carteira'].every((t) => meta.includes(t)), 'tipos novos de arquivo');
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const up = await call('c1', 'POST', `/api/cadastros/${c.data.id}/anexos`, { filename: 'extrato.pdf', content_base64: Buffer.from('%PDF-1.4 extrato').toString('base64'), doc_type: 'extrato', description: 'Extrato da carteira', purpose: 'Avaliar a migração', notes: 'Banco X', opportunity_ids: [opp.id] });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  let rows = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/anexos`)).data;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].description, 'Extrato da carteira');
  assert.equal(rows[0].purpose, 'Avaliar a migração');
  assert.deepEqual(rows[0].opportunity_ids, [opp.id]);
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${up.data.id}`, { description: 'Extrato de outubro', doc_type: 'carteira' })).status, 200);
  rows = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/anexos`)).data;
  assert.equal(rows[0].description, 'Extrato de outubro');
  assert.equal(rows[0].doc_type, 'carteira');
  const dl = await fetch(`${base}/api/anexos/${up.data.id}`, { headers: { Cookie: sessions.c1, 'X-Requested-With': 'crm' } });
  assert.equal(dl.status, 200);
  assert.equal((await call('c2', 'GET', `/api/cadastros/${c.data.id}/anexos`)).status, 404, 'fora do escopo');
  assert.equal((await call('c1', 'PATCH', `/api/anexos/${up.data.id}`, { status: 'removido' })).status, 200, 'quem anexou remove');
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/anexos`)).data.length, 0);
});

test('agendas: a R2 só é liberada depois da R1 agendada e concluída', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Trava R2', phone1: '11 93817-5541', email: 'trava.r2@exemplo.com', origin: 'site', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const at = (days) => {
    const d = new Date(Date.now() + days * 86400000);
    d.setUTCHours(15, 0, 0, 0);
    return { start_at: d.toISOString(), end_at: new Date(d.getTime() + 60 * 60000).toISOString() };
  };
  const early = await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r2', contact_id: c.data.id, opportunity_id: opp.id, ...at(3) });
  assert.equal(early.status, 400);
  assert.match(early.data.error, /R2 é liberada depois que a R1/);
  await triage('c1', c.data.id);
  const r1 = await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r1', contact_id: c.data.id, opportunity_id: opp.id, ...at(1) });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal((await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r2', contact_id: c.data.id, opportunity_id: opp.id, ...at(3) })).status, 400, 'R1 agendada mas não concluída');
  assert.equal((await call('c1', 'POST', `/api/reunioes/${r1.data.task_id}/resultado`, { result: 'realizada' })).status, 200);
  assert.equal((await call('c1', 'POST', '/api/reunioes/agendar', { kind: 'r2', contact_id: c.data.id, opportunity_id: opp.id, ...at(3) })).status, 200, 'R1 concluída libera a R2');
});

test('recomendações do lead: lista com 5+ linhas, importa do diagnóstico e o "+" cadastra a indicação no pipeline', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Indicador', phone1: '11 93817-5551', origin: 'site', relationship: 'lead' });
  // Indicações registradas no diagnóstico financeiro entram sozinhas, com "quem recomendou" = o cliente
  const s = await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id });
  await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, recomendacoes: [{ nome: 'Paula Diagnóstico', contato: 'paula.diag@exemplo.com' }, { nome: 'Rui Diagnóstico', contato: '11 93817-5552' }] } });
  let r = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).data;
  assert.equal(r.imported, 2);
  assert.equal(r.rows[0].email, 'paula.diag@exemplo.com');
  assert.equal(r.rows[1].phone, '11 93817-5552');
  assert.equal(r.rows[0].recommended_by, 'Cliente Indicador');
  assert.equal(r.rows[0].source, 'diagnostico');
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).data.imported, 0, 'não duplica');
  // Salva a lista (linhas vazias ignoradas, validação de e-mail e telefone)
  const rows = [...r.rows.map((x) => ({ id: x.id, name: x.name, phone: x.phone, email: x.email })), { name: 'Lia Manual', phone: '11 93817-5553' }, {}, {}];
  assert.equal((await call('c1', 'PUT', `/api/cadastros/${c.data.id}/recomendacoes`, { rows: [...rows, { name: 'X', email: 'invalido' }] })).status, 400);
  assert.equal((await call('c1', 'PUT', `/api/cadastros/${c.data.id}/recomendacoes`, { rows: [{ phone: '11 93817-5554' }] })).status, 400, 'nome obrigatório');
  r = (await call('c1', 'PUT', `/api/cadastros/${c.data.id}/recomendacoes`, { rows })).data;
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[2].source, 'manual');
  assert.equal((await call('c2', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).status, 404, 'fora do escopo');
  // "+": cadastra a indicação como lead, com quem indicou; a linha fica ligada ao novo lead
  const lia = r.rows[2];
  const lead = await call('c1', 'POST', '/api/cadastros', { name: lia.name, phone1: lia.phone, origin: 'indicacao', relationship: 'lead', create_opportunity: true, referral_id: lia.id, referral_note: 'Quem indicou foi o cliente na R1.' });
  assert.equal(lead.status, 200, JSON.stringify(lead.data));
  const nc = (await call('c1', 'GET', `/api/cadastros/${lead.data.id}`)).data;
  assert.equal(nc.referred_by_id, c.data.id);
  assert.equal(nc.opportunities.length, 1, 'entra no pipeline');
  r = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).data;
  assert.equal(r.registered, 1);
  assert.equal(r.rows[2].lead_contact_id, lead.data.id);
  assert.ok(r.rows[2].lead_code);
  const board = (await call('c1', 'GET', '/api/oportunidades?view=board')).data;
  const card = (board.items || board.rows || board).find?.((o) => o.contact_id === lead.data.id);
  if (card) assert.equal(card.referred_by_name, 'Cliente Indicador');
  const notes = (await call('c1', 'GET', '/api/notificacoes')).data;
  assert.ok((notes.items || notes.rows || notes).some((n) => n.kind === 'indicacao' && /Lia Manual/.test(n.title)), 'aviso de nova indicação');
  // Não cadastra duas vezes; a linha cadastrada não é apagada ao salvar a lista sem ela
  assert.equal((await call('c1', 'POST', '/api/cadastros', { name: 'Lia Outra', phone1: '11 93817-5555', referral_id: lia.id })).status, 409);
  r = (await call('c1', 'PUT', `/api/cadastros/${c.data.id}/recomendacoes`, { rows: [] })).data;
  assert.equal(r.rows.length, 1);
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).data.rows.length, 1, 'as do diagnóstico apagadas não voltam');
  assert.equal((await call('c2', 'POST', '/api/cadastros', { name: 'Intruso', phone1: '11 93817-5556', referral_id: lia.id })).status, 404, 'indicação de lead de outro consultor');
});

test('proposta on-line: link rastreável (aguardando, lido, tempo, acessos, avançar), visão da equipe e modelo do WhatsApp', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Link Proposta', phone1: '11 93817-5561', origin: 'site', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  const p = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, credit_value: 200000, initial_installment: 1500, term_months: 180 });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  let row = (await call('c1', 'GET', '/api/propostas-panorama')).data.rows.find((r) => r.id === p.data.id);
  assert.equal(row.link_status, 'sem_link');
  assert.equal((await call('leitor', 'POST', `/api/propostas/${p.data.id}/link`, {})).status, 403, 'somente leitura não gera link');
  const link = (await call('c1', 'POST', `/api/propostas/${p.data.id}/link`, {})).data;
  assert.match(link.token, /^[A-Za-z0-9_-]{20,}$/);
  assert.equal((await call('c1', 'POST', `/api/propostas/${p.data.id}/link`, {})).data.token, link.token, 'o link é o mesmo');
  assert.equal((await call('c2', 'GET', `/api/propostas/${p.data.id}/link`)).status, 404);
  row = (await call('c1', 'GET', '/api/propostas-panorama')).data.rows.find((r) => r.id === p.data.id);
  assert.equal(row.link_status, 'aguardando');
  // Visão da equipe não conta como acesso
  const pub = async (q) => {
    const r = await fetch(`${base}/api/publico/proposta?${new URLSearchParams(q)}`);
    return { status: r.status, data: await r.json() };
  };
  const team = await pub({ token: link.token, equipe: '1' });
  assert.equal(team.status, 200);
  assert.equal(team.data.view_id, null);
  assert.equal(team.data.client_first_name, 'Cliente');
  assert.equal(team.data.values.credit_value, 200000);
  assert.equal(team.data.phone, undefined, 'sem dados de contato do cliente');
  assert.equal((await pub({ token: 'x'.repeat(24) })).status, 404);
  // Cliente abre: conta o acesso, avisa o responsável e registra tempo, rolagem e seções
  const open = await pub({ token: link.token, device: 'mobile' });
  assert.ok(open.data.view_id);
  const ev = (body) => fetch(`${base}/api/publico/proposta/evento`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crm' }, body: JSON.stringify({ token: link.token, view: open.data.view_id, ...body }) });
  assert.equal((await ev({ seconds: 30, scroll: 55, sections: ['resumo', 'valores', 'hack'] })).status, 200);
  assert.equal((await ev({ seconds: 9999, scroll: 90 })).status, 200, 'tempo por evento é limitado');
  let det = (await call('c1', 'GET', `/api/propostas/${p.data.id}/link`)).data;
  assert.equal(det.views, 1);
  assert.equal(det.seconds, 150);
  assert.equal(det.max_scroll, 90);
  assert.equal(det.status, 'lido');
  assert.ok(det.first_opened_at);
  assert.deepEqual(det.views_list[0].sections, ['resumo', 'valores']);
  assert.equal(det.views_list[0].device, 'mobile');
  const notes = (await call('c1', 'GET', '/api/notificacoes')).data;
  assert.ok((notes.items || notes.rows || notes).some((n) => /abriu a proposta/.test(n.title)), 'aviso de leitura');
  // Modelos do WhatsApp por passo da régua (com o primeiro nome e o consultor)
  const wa = (await call('c1', 'GET', `/api/propostas/${p.data.id}/whatsapp`)).data;
  assert.deepEqual(wa.steps.map((x) => x.step), ['D0', 'D2', 'D5', 'D7', 'D14']);
  assert.match(wa.steps[0].text, /^Olá, Cliente!/);
  assert.match(wa.steps[0].text, /\{link\}/);
  assert.equal(wa.phone, '11938175561');
  // Novo link: o anterior deixa de abrir
  const renew = (await call('c1', 'POST', `/api/propostas/${p.data.id}/link`, { renew: true })).data;
  assert.notEqual(renew.token, link.token);
  assert.equal((await pub({ token: link.token })).status, 404);
  assert.equal((await pub({ token: renew.token, equipe: '1' })).status, 200);
  // Avançar (com o link novo): é o aceite. A proposta é aceita pelo link, a pré-venda abre e o cliente vai para a ficha
  const adv = await fetch(`${base}/api/publico/proposta/avancar`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ token: renew.token, note: 'Pode me ligar à tarde' }) });
  const advData = await adv.json();
  assert.equal(adv.status, 200, JSON.stringify(advData));
  assert.equal(advData.accepted, true);
  assert.match(advData.ficha, /\/#\/ficha\/[A-Za-z0-9_-]{20,}$/, 'endereço da ficha cadastral da pré-venda');
  det = (await call('c1', 'GET', `/api/propostas/${p.data.id}/link`)).data;
  assert.equal(det.status, 'avancar');
  assert.equal(det.advanced_note, 'Pode me ligar à tarde');
  const acc = (await call('c1', 'GET', `/api/propostas/${p.data.id}`)).data;
  assert.equal(acc.status, 'aprovada');
  assert.equal(acc.accepted_channel, 'link_proposta');
  assert.equal(acc.last_response, 'positiva');
  assert.ok((await call('c1', 'GET', '/api/pre-vendas')).data.rows.some((r) => r.proposal_id === p.data.id), 'aceite abre a pré-venda');
  const notes2 = (await call('c1', 'GET', '/api/notificacoes')).data;
  assert.ok((notes2.items || notes2.rows || notes2).some((n) => /deu o aceite/.test(n.title)), 'aviso do aceite no CRM');
  // Abrir de novo: a página traz a ficha para continuar; avançar outra vez só devolve o mesmo endereço
  const again = await pub({ token: renew.token });
  assert.equal(again.data.accepted, true);
  assert.equal(again.data.ficha, advData.ficha);
  const adv2 = await fetch(`${base}/api/publico/proposta/avancar`, { method: 'POST', body: JSON.stringify({ token: renew.token }) }).then((r) => r.json());
  assert.equal(adv2.already, true);
  assert.equal(adv2.ficha, advData.ficha);
});

test('proposta no modelo do PDF: PDF do Simulador Vero em Propostas, página on-line, site da Vero (CORS), dúvidas, PDF no histórico e aceite pelo Avançar', async () => {
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Avisos Proposta', only_known: false });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151977771111' });
  const c1 = await userId('c1@t.com');
  appDb.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').run('(51) 98888-0001', c1);
  appDb.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').run('(51) 98888-0009', await userId('admin@t.com'));
  try {
    await call('admin', 'PUT', '/api/whatsapp/avisos', { enabled: true, instance_id: inst.data.id });
    const c = await call('c1', 'POST', '/api/cadastros', { name: 'Fabio Proposta Modelo', phone1: '11 93827-6611', origin: 'site', relationship: 'lead' });
    assert.equal(c.status, 200, JSON.stringify(c.data));

    // Simulador Vero (Ferramentas): a ponte do CRM manda o PDF e o resumo da proposta, que entra em Propostas
    const pdf = Buffer.from('%PDF-1.3\n% proposta de teste\n').toString('base64');
    const snapshot = {
      issued: 'Emitido em 13/12/2026 às 17:09', title: 'Proposta de Consórcio', client: 'Fabio Proposta Modelo', ident: 'Imóvel · Porto Seguro',
      kpis: [{ label: 'Crédito', value: 'R$ 200.000,00', tone: 'dark' }, { label: 'Parcela inicial', value: 'R$ 1.016,67', tone: 'dark' }, { label: 'Total de taxas', value: '1,10%', sub: 'a.a.' }, { label: 'Prazo', value: '240 meses' }],
      blocks: [
        { kind: 'pairs', title: 'Características do Plano', items: [['Tipo do plano', 'Imóvel'], ['Tipo de pessoa', 'Física'], ['Administradora', 'Porto Seguro'], ['Taxa administrativa', '20,00%'], ['Fundo de reserva', '2,00%'], ['Fator redutor', 'Não'], ['Seguro prestamista', 'Não'], ['Adesão', 'Não'], ['Abatimento do lance', 'Parcela'], ['Projeção de contemplação', '12']] },
        { kind: 'cards', title: 'Formas de Contemplação', cards: [{ title: 'Sorteio', rows: [['Crédito contratado', 'R$ 200.000,00', 'strong'], ['Crédito disponível', 'R$ 200.000,00', 'hl']] }] },
        { kind: 'table', group: 'Cenários de venda|Panorama de Alavancagem', title: 'Alavancagem via Sorteio', head: ['Mês', 'Crédito', 'Lucro (R$)'], rows: [['1', 'R$ 200.000,00', 'R$ 38.983,33'], ['48', 'R$ 231.525,00', '-R$ 6.278,52']], tones: [['', '', 'pos'], ['', '', 'neg']] },
        { kind: 'html', title: '<script>alert(1)</script>' },
      ],
    };
    assert.equal((await call('leitor', 'POST', `/api/simulador/cliente/${c.data.id}/proposta`, { pdf_base64: pdf })).status, 403, 'somente leitura não registra');
    assert.equal((await call('c1', 'POST', `/api/simulador/cliente/${c.data.id}/proposta`, {})).status, 400, 'sem PDF');
    const t1 = await call('c1', 'POST', `/api/simulador/cliente/${c.data.id}/proposta`, { pdf_base64: pdf, pdf_nome: 'Proposta_Fabio.pdf', snapshot });
    assert.equal(t1.status, 200, JSON.stringify(t1.data));
    assert.equal(t1.data.created, true);
    assert.equal(t1.data.snapshot, true);
    let pr = (await call('c1', 'GET', `/api/propostas/${t1.data.id}`)).data;
    assert.equal(pr.status, 'rascunho');
    assert.equal(pr.credit_value, 200000);
    assert.equal(pr.initial_installment, 1016.67);
    assert.equal(pr.term_months, 240);
    assert.equal(pr.admin_fee_pct, 20);
    assert.equal(pr.reserve_fund_pct, 2);
    assert.equal(pr.contemplation_month, 12);
    assert.equal(pr.bid_deduction, 'parcela');
    assert.equal(pr.category, 'imovel');
    assert.equal(pr.has_adhesion, 0);
    assert.equal(pr.payment_modality, 'parcela_integral');
    assert.ok(pr.pdf_attachment_id, 'PDF anexado à proposta');
    assert.equal(pr.pdf_count, 1);
    assert.ok(pr.history.some((h) => h.action === 'pdf_gerado'), 'PDF gerado no histórico da proposta');
    const snap = JSON.parse(pr.sim_snapshot);
    assert.equal(snap.client, undefined, 'o nome do cliente não fica no resumo');
    assert.equal(snap.blocks.length, 3, 'bloco desconhecido descartado');
    assert.deepEqual(snap.blocks[2].tones[1], ['', '', 'neg']);
    // Gerar de novo (ainda não enviada ao cliente): atualiza a mesma proposta
    const t2 = await call('c1', 'POST', `/api/simulador/cliente/${c.data.id}/proposta`, { pdf_base64: pdf, snapshot: { ...snapshot, kpis: [{ label: 'Crédito', value: 'R$ 250.000,00' }] } });
    assert.equal(t2.data.id, t1.data.id);
    assert.equal(t2.data.created, false);
    pr = (await call('c1', 'GET', `/api/propostas/${t1.data.id}`)).data;
    assert.equal(pr.credit_value, 250000);
    assert.equal(pr.pdf_count, 2);
    assert.ok((await call('c1', 'GET', '/api/propostas-panorama')).data.rows.some((r) => r.id === t1.data.id), 'a proposta aparece em Propostas');

    // Página on-line: o mesmo conteúdo do PDF (resumo), só com o primeiro nome
    const link = (await call('c1', 'POST', `/api/propostas/${t1.data.id}/link`, {})).data;
    assert.match(link.path, /^\/proposta\/[A-Za-z0-9_-]+$/);
    const page = await fetch(`${base}/api/publico/proposta?token=${link.token}`).then((r) => r.json());
    assert.equal(page.client_first_name, 'Fabio');
    assert.equal(page.person_type, 'Física');
    assert.equal(page.snapshot.kpis[0].value, 'R$ 250.000,00');
    assert.ok(page.issued_at);
    assert.ok(!JSON.stringify(page).includes('Fabio Proposta Modelo'), 'sem o nome completo na página');
    const htmlPage = await fetch(`${base}/proposta/${link.token}`);
    assert.equal(htmlPage.status, 200, 'página servida em /proposta/<código>');
    assert.match(await htmlPage.text(), /\/proposta\/proposta\.js/);

    // Site da Vero: o domínio configurado (com e sem www) chama as rotas da proposta; outros domínios, não
    assert.equal((await call('admin', 'PATCH', '/api/configuracoes', { proposal_public_url: 'http://site.com/proposta' })).status, 400, 'https obrigatório');
    assert.equal((await call('admin', 'PATCH', '/api/configuracoes', { proposal_public_url: 'https://veroconsorcios.exemplo.com.br/proposta/' })).status, 200);
    const pre = await fetch(`${base}/api/publico/proposta/duvida`, { method: 'OPTIONS', headers: { Origin: 'https://www.veroconsorcios.exemplo.com.br' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), 'https://www.veroconsorcios.exemplo.com.br');
    const fromSite = await fetch(`${base}/api/publico/proposta?token=${link.token}&equipe=1`, { headers: { Origin: 'https://veroconsorcios.exemplo.com.br' } });
    assert.equal(fromSite.headers.get('access-control-allow-origin'), 'https://veroconsorcios.exemplo.com.br');
    const other = await fetch(`${base}/api/publico/proposta?token=${link.token}&equipe=1`, { headers: { Origin: 'https://outro.exemplo.com' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
    assert.equal((await call('c1', 'GET', `/api/propostas/${t1.data.id}/link`)).data.public_base, 'https://veroconsorcios.exemplo.com.br/proposta', 'o link do cliente usa o site');
    // Arquivo da página para o site: só a liderança, um arquivo único já apontando para o CRM
    assert.equal((await call('c1', 'GET', '/api/propostas-pagina/arquivo')).status, 403);
    const file = await call('admin', 'GET', '/api/propostas-pagina/arquivo');
    assert.equal(file.status, 200);
    assert.match(file.data, /window\.VERO_PROPOSTA = \{"api":"http/);
    assert.ok(!file.data.includes('src="/proposta/proposta.js"'), 'script embutido');
    assert.match(file.data, /data:image\/webp;base64,/);

    // Tirar dúvidas: histórico, tarefa de retorno, aviso no CRM e no WhatsApp do especialista
    const ask = (q, origin) => fetch(`${base}/api/publico/proposta/duvida`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ token: link.token, question: q }) });
    assert.equal((await ask('  ')).status, 400);
    const q1 = await ask('A parcela pode ser menor até a contemplação?', 'https://veroconsorcios.exemplo.com.br');
    assert.equal(q1.status, 200);
    assert.equal(q1.headers.get('access-control-allow-origin'), 'https://veroconsorcios.exemplo.com.br');
    pr = (await call('c1', 'GET', `/api/propostas/${t1.data.id}`)).data;
    assert.equal(pr.link_questions, 1);
    assert.equal(pr.last_response, 'duvidas');
    const tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
    assert.ok(tasks.some((t) => /Responder a dúvida/.test(t.title) && /parcela pode ser menor/.test(t.notes || '') && t.priority === 'alta'));
    const notes = (await call('c1', 'GET', '/api/notificacoes')).data;
    assert.ok((notes.items || notes.rows || notes).some((n) => /mandou uma dúvida/.test(n.title)));
    const det = (await call('c1', 'GET', `/api/propostas/${t1.data.id}/link`)).data;
    assert.equal(det.questions_list[0].text, 'A parcela pode ser menor até a contemplação?');
    assert.equal(det.pdf_list.length, 2);
    const waQ = appDb.prepare("SELECT * FROM wa_automation_log WHERE kind = 'proposta_duvida' AND contact_id = ? ORDER BY id DESC").get(c.data.id);
    assert.ok(waQ, 'aviso da dúvida no WhatsApp');
    assert.match(waQ.body, /DÚVIDA NA PROPOSTA/);
    assert.match(waQ.body, /parcela pode ser menor/);
    assert.equal(waQ.status, 'simulada', waQ.error || '');
    for (let i = 0; i < 4; i++) await ask(`Outra dúvida ${i}`);
    assert.equal((await ask('Mais uma')).status, 429, 'até 5 dúvidas por hora');

    // "Gerar PDF" no CRM (versão on-line para imprimir) e download do PDF anexado: os dois ficam no histórico
    assert.equal((await call('c1', 'POST', `/api/propostas/${t1.data.id}/pdf`, { kind: 'impressao' })).status, 200);
    assert.equal((await call('c1', 'GET', `/api/anexos/${pr.pdf_attachment_id}`)).status, 200);
    pr = (await call('c1', 'GET', `/api/propostas/${t1.data.id}`)).data;
    assert.equal(pr.pdf_count, 4);
    assert.ok(pr.history.some((h) => h.action === 'pdf_baixado'));
    const acts = appDb.prepare("SELECT notes FROM activities WHERE contact_id = ? AND notes LIKE 'PDF da proposta%'").all(c.data.id);
    assert.ok(acts.some((a) => /baixado por Cons 1/.test(a.notes)) && acts.some((a) => /gerado por Cons 1/.test(a.notes)), 'PDF no histórico do lead');

    // Avançar: aceite, pré-venda com a ficha e aviso no WhatsApp com proposta, cliente, valor e categoria
    const adv = await fetch(`${base}/api/publico/proposta/avancar`, { method: 'POST', body: JSON.stringify({ token: link.token }) }).then((r) => r.json());
    assert.equal(adv.accepted, true, JSON.stringify(adv));
    assert.ok(adv.ficha);
    const waA = appDb.prepare("SELECT * FROM wa_automation_log WHERE kind = 'proposta_avancar' AND contact_id = ?").get(c.data.id);
    assert.ok(waA, 'aviso do aceite no WhatsApp');
    assert.match(waA.body, /CLIENTE DEU ACEITE/);
    assert.ok(waA.body.includes(String(pr.code).replace(/-v\d+$/, '')));
    assert.match(waA.body, /250\.000,00/);
    assert.match(waA.body, /Consórcio · Imóvel/);
    assert.doesNotMatch(waA.body, /\{\{/);
    // Teste do aviso para o próprio WhatsApp
    const tst = await call('admin', 'POST', '/api/whatsapp/avisos/teste', { kind: 'proposta_avancar' });
    assert.equal(tst.status, 200, JSON.stringify(tst.data));
    assert.match(tst.data.body, /PR-000123/);

    // Sem celular no cadastro o aceite automático não fecha: fica a tarefa para o especialista
    const sc = await call('c1', 'POST', '/api/cadastros', { name: 'Sem Celular Proposta', email: 'semcel.proposta@x.com', origin: 'site', relationship: 'lead' });
    const so = (await call('c1', 'GET', `/api/cadastros/${sc.data.id}`)).data.opportunities[0];
    const sp = await call('c1', 'POST', '/api/propostas', { opportunity_id: so.id, credit_value: 90000 });
    const sl = (await call('c1', 'POST', `/api/propostas/${sp.data.id}/link`, {})).data;
    const sadv = await fetch(`${base}/api/publico/proposta/avancar`, { method: 'POST', body: JSON.stringify({ token: sl.token }) }).then((r) => r.json());
    assert.equal(sadv.accepted, false);
    assert.equal(sadv.ficha, null);
    assert.notEqual((await call('c1', 'GET', `/api/propostas/${sp.data.id}`)).data.status, 'aprovada');
    assert.ok((await call('c1', 'GET', `/api/tarefas?contact_id=${sc.data.id}&status=pendente`)).data.rows.some((t) => /quer avançar/.test(t.title)));
  } finally {
    await call('admin', 'PATCH', '/api/configuracoes', { proposal_public_url: '' });
    await call('admin', 'PUT', '/api/whatsapp/avisos', { enabled: false });
    await call('admin', 'DELETE', `/api/whatsapp/lite/instancias/${inst.data.id}`);
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('carta contemplada e planejamento: proposta de consórcio contemplada e proposta do planejamento a partir do diagnóstico precificado', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Contemplada', phone1: '11 93817-5571', origin: 'site', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  assert.equal((await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, area: 'consorcio', consortium_kind: 'contemplada' })).status, 400, 'crédito obrigatório');
  const k = await call('c1', 'POST', '/api/propostas', { opportunity_id: opp.id, area: 'consorcio', consortium_kind: 'contemplada', credit_value: 300000, entry_value: 60000, remaining_installments: 120, initial_installment: 2100 });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  const kp = (await call('c1', 'GET', `/api/propostas/${k.data.id}`)).data;
  assert.equal(kp.consortium_kind, 'contemplada');
  assert.equal(kp.entry_value, 60000);
  assert.equal(kp.product_id, null, 'sem plano de cota nova');
  // Planejamento: a proposta é gerada pelo botão do diagnóstico concluído, com o modelo escolhido
  const s = await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id });
  const pricing = { valor: 4800, pix_total: 4560, cartao_total: 5140.2, parcelas: 10, parcela: 514.02, condicao: 'pix' };
  await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, objetivos: [] }, precificacao: pricing });
  assert.equal((await call('c1', 'POST', `/api/diagnosticos/${s.data.id}/proposta`, { model: 'implementacao' })).status, 400, 'só com o diagnóstico concluído');
  const r = await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true }, precificacao: pricing });
  assert.equal(r.data.status, 'concluido');
  assert.equal(r.data.proposal, undefined, 'sem proposta automática');
  assert.equal((await call('c1', 'POST', `/api/diagnosticos/${s.data.id}/proposta`, {})).status, 400, 'modelo obrigatório');
  const g = await call('c1', 'POST', `/api/diagnosticos/${s.data.id}/proposta`, { model: 'implementacao' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  let pl = (await call('c1', 'GET', `/api/propostas/${g.data.id}`)).data;
  assert.equal(pl.area, 'planejamento');
  assert.equal(pl.plan_model, 'implementacao');
  assert.equal(pl.credit_value, 4800);
  assert.equal(pl.status, 'rascunho');
  assert.match(pl.description, /Pix ou boleto/);
  // Gerar de novo (antes do envio) atualiza a mesma proposta; valor ajustado recalcula à vista e cartão
  const g2 = await call('c1', 'POST', `/api/diagnosticos/${s.data.id}/proposta`, { model: 'implementacao', valor: 5200 });
  assert.equal(g2.data.id, pl.id);
  pl = (await call('c1', 'GET', `/api/propostas/${pl.id}`)).data;
  assert.equal(pl.credit_value, 5200);
  assert.ok(JSON.parse(pl.pricing).pix_total > 4560);
  const plat = await call('c1', 'POST', `/api/diagnosticos/${s.data.id}/proposta`, { model: 'plataforma' });
  assert.notEqual(plat.data.id, pl.id, 'outro modelo é outra proposta');
  const link = (await call('c1', 'POST', `/api/propostas/${plat.data.id}/link`, {})).data;
  const page = await (await fetch(`${base}/api/publico/proposta?token=${link.token}&equipe=1`)).json();
  assert.equal(page.area, 'planejamento');
  assert.equal(page.plan_model, 'plataforma');
  assert.equal(page.plan_model_label, 'Plataforma Exclusiva');
  assert.ok(page.plan_model_entregas.length >= 4);
  assert.equal(page.brand, 'Vero Planejamento');
});

test('BI do time: só líder e administrador, filtros de período, colaborador e área, indicadores, funil, MP e insights', async () => {
  assert.equal((await call('c1', 'GET', '/api/time/bi')).status, 403, 'especialista não acessa');
  const r = await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ periodo: 'mes' })}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const k = r.data.kpis;
  for (const key of ['pipeline_qtd', 'pipeline_valor', 'leads_recebidos', 'leads_movimentados', 'taxa_agendamento', 'taxa_no_show_r1', 'taxa_no_show_r2', 'taxa_realizacao_r1', 'taxa_realizacao_r2', 'tmr', 'tma', 'tme', 'duracao_ligacoes', 'ligacoes', 'tarefas_criadas', 'tarefas_concluidas', 'tarefas_atraso', 'taxa_conversao', 'win_rate', 'ganhos', 'ciclo_dias', 'receita', 'receita_credito', 'receita_planejamento', 'ticket_medio']) {
    assert.ok(key in k, `indicador ${key}`);
  }
  assert.ok(!('taxa_no_show' in k), 'no-show separado em R1 e R2');
  assert.ok(k.leads_recebidos > 0);
  // Conversão = ganhos ÷ leads recebidos; no-show por reunião; receita = crédito + planejamento
  assert.equal(k.taxa_conversao, Math.round((k.ganhos / k.leads_recebidos) * 1000) / 10);
  if (k.r1_realizadas + k.r1_no_show) assert.equal(k.taxa_no_show_r1, Math.round((k.r1_no_show / (k.r1_realizadas + k.r1_no_show)) * 1000) / 10);
  assert.equal(k.receita, k.receita_credito + k.receita_planejamento);
  // TME: leads em andamento sem atividade (em segundos, nunca negativo); TMA: tempo médio na etapa
  assert.ok(k.tme == null || k.tme >= 0);
  assert.ok(k.tma == null || k.tma >= 0);
  // Planejamento aceito entra na receita do período
  const plan = (await call('c1', 'GET', '/api/propostas?status=rascunho')).data;
  const planRow = (plan.rows || plan).find((x) => x.area === 'planejamento' && x.status === 'rascunho');
  assert.ok(planRow, 'proposta de planejamento do teste do diagnóstico');
  assert.equal((await call('c1', 'POST', `/api/propostas/${planRow.id}/status`, { status: 'aprovada', accepted_channel: 'whatsapp' })).status, 200);
  const k2 = (await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ periodo: 'mes' })}`)).data.kpis;
  assert.equal(k2.receita_planejamento, k.receita_planejamento + planRow.credit_value);
  assert.equal(k2.receita, k.receita + planRow.credit_value);
  assert.equal(k2.vendas, k.vendas + 1);
  const home = (await call('c1', 'GET', '/api/inicio?periodo=mes')).data.v360.kpis;
  assert.ok(home.receita_planejamento >= planRow.credit_value, 'painel inicial usa a mesma receita');
  assert.ok(r.data.prev && 'leads_recebidos' in r.data.prev, 'período anterior para comparação');
  assert.equal(r.data.funnel[0].pct_topo, 100);
  assert.ok(r.data.funnel.every((s, i) => i === 0 || s.n <= r.data.funnel[i - 1].n), 'funil decrescente');
  assert.ok(Array.isArray(r.data.lost) && Array.isArray(r.data.people) && r.data.insights.length);
  // Períodos
  for (const periodo of ['dia', 'semana', 'quinzena']) assert.equal((await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ periodo })}`)).status, 200, periodo);
  assert.equal((await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ periodo: 'data' })}`)).status, 400, 'data específica exige a data');
  const today = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const one = await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ periodo: 'data', de: today })}`);
  assert.equal(one.status, 200);
  assert.equal(one.data.period.kind, 'data');
  // Colaborador e área
  const c1 = await userId('c1@t.com');
  const only = await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ colaborador: c1, area: 'consorcio' })}`);
  assert.equal(only.status, 200);
  assert.equal(only.data.people.length, 1);
  assert.equal(only.data.filters.area, 'consorcio');
  const g = await call('gestor', 'GET', '/api/time/bi');
  assert.equal(g.status, 200, 'líder vê a própria squad');
  // Variante dos insights (Regenerar) muda a ordem
  const v1 = (await call('admin', 'GET', `/api/time/bi?${new URLSearchParams({ variante: 1 })}`)).data.insights;
  if (r.data.insights.length > 1) assert.notEqual(v1[0].text, r.data.insights[0].text);
});

test('painel inicial 360: período (dia, semana, quinzena, mês, data), indicadores do topo, 7 dias, calendário de 5 dias, pipeline com TMA, ranking e insights', async () => {
  for (const periodo of ['dia', 'semana', 'quinzena', 'mes']) {
    const r = await call('c1', 'GET', `/api/inicio?periodo=${periodo}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.v360.period.kind, periodo);
  }
  const today = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const v = (await call('c1', 'GET', `/api/inicio?periodo=data&de=${today}`)).data.v360;
  for (const key of ['leads_24h', 'taxa_conversao', 'tempo_resposta', 'propostas_andamento', 'vendas_valor', 'taxa_conversao_propostas', 'agendas_hoje']) assert.ok(key in v.kpis, key);
  assert.equal(v.days7.length, 7);
  assert.ok(v.days7.every((d) => 'ganhos' in d && 'perdidos' in d));
  assert.equal(v.calendar.length, 5);
  assert.equal(v.calendar[0].day, today);
  assert.ok(v.pipeline.length >= 5 && v.pipeline.every((s) => 'leads' in s && 'valor' in s && 'tma_horas' in s));
  assert.ok('leads' in v.cenario && 'valor' in v.cenario);
  assert.ok(Array.isArray(v.ranking) && Array.isArray(v.insights));
  assert.ok(v.goal);
  assert.equal((await call('c1', 'GET', '/api/inicio?periodo=data')).status, 400, 'data específica exige a data');
});

test('novo lead em blocos: área de interesse no negócio, CEP opcional e duplicidade só como alerta', async () => {
  const a = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Blocos', phone1: '11 93817-5581', email: 'blocos@exemplo.com', origin: 'site', campaign: 'Black Friday', relationship: 'prospect', business_area: 'seguros', cep: '01001-000', initial_notes: 'Quer seguro de vida', create_opportunity: true });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const c = (await call('c1', 'GET', `/api/cadastros/${a.data.id}`)).data;
  assert.equal(c.relationship, 'prospect');
  assert.equal(c.opportunities[0].business_area, 'seguros');
  assert.equal(c.addresses?.[0]?.cep ?? (await call('c1', 'GET', `/api/cadastros/${a.data.id}/enderecos`)).data?.[0]?.cep, '01001000');
  assert.equal((await call('c1', 'POST', '/api/cadastros', { name: 'CEP Ruim', cep: '123' })).status, 400);
  // Mesmo telefone: sem confirmação o servidor avisa (409); a tela envia a confirmação e o cadastro sai com o alerta
  assert.equal((await call('c1', 'POST', '/api/cadastros', { name: 'Lead Repetido', phone1: '11 93817-5581' })).status, 409);
  const b = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Repetido', phone1: '11 93817-5581', confirm_duplicate: true });
  assert.equal(b.status, 200);
  assert.ok(b.data.duplicates_confirmed.some((d) => d.id === a.data.id));
});

test('atividades e tarefas de aproximação: resultado por canal, próxima ação vira tarefa que não pode ser cancelada e concluir registra a atividade', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Aproximação', phone1: '11 93817-5591', origin: 'site', relationship: 'lead' });
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  assert.equal((await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, opportunity_id: opp.id, type: 'mensagem_enviada', result: 'xyz' })).status, 400, 'resultado inválido');
  const due = new Date(Date.now() + 86400000).toISOString();
  const a = await call('c1', 'POST', '/api/atividades', { contact_id: c.data.id, opportunity_id: opp.id, type: 'mensagem_enviada', result: 'sem_resposta', notes: 'WhatsApp de apresentação', next_action: 'Ligar novamente', return_at: due });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  let tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}&status=pendente`)).data.rows;
  const t = tasks.find((x) => x.title === 'Ligar novamente');
  assert.ok(t && t.source_activity_id, 'tarefa de aproximação');
  const cancel = await call('c1', 'PATCH', `/api/tarefas/${t.id}`, { action: 'cancelar' });
  assert.equal(cancel.status, 400);
  assert.match(cancel.data.error, /não pode ser cancelada/);
  // Concluir registrando a ligação sem atendimento e a próxima tentativa (nova tarefa de aproximação)
  const done = await call('c1', 'PATCH', `/api/tarefas/${t.id}`, { action: 'concluir', activity: { type: 'tentativa_sem_atendimento', result: 'nao_atendida', notes: 'Não atendeu', next_action: 'Nova tentativa de contato', return_at: new Date(Date.now() + 2 * 86400000).toISOString() } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  tasks = (await call('c1', 'GET', `/api/tarefas?contact_id=${c.data.id}`)).data.rows;
  assert.equal(tasks.find((x) => x.id === t.id).status, 'concluida');
  assert.ok(tasks.some((x) => x.title === 'Nova tentativa de contato' && x.status === 'pendente' && x.source_activity_id), 'nova tarefa gerada até conseguir o contato');
  const hist = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/historico?limit=50`)).data.rows;
  assert.ok(hist.some((h) => h.type === 'tentativa_sem_atendimento' && h.result === 'nao_atendida'), 'atividade registrada ao concluir');
  // Tarefa comum (sem aproximação) continua podendo ser cancelada
  const nt = await call('c1', 'POST', '/api/tarefas', { contact_id: c.data.id, title: 'Separar documentos', due_at: due, type: 'retorno' });
  assert.equal((await call('c1', 'PATCH', `/api/tarefas/${nt.data.id}`, { action: 'cancelar' })).status, 200);
});

test('Vercel: endereço do banco por DATABASE_URL ou POSTGRES_URL da integração do Supabase', () => {
  const { databaseUrl } = require('../server/app');
  const url = 'postgresql://postgres.ref:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres';
  assert.equal(databaseUrl({ DATABASE_URL: ` "${url}"\n` }), url);
  assert.equal(databaseUrl({ POSTGRES_URL: url.replace(':5432', ':6543') }), url);
  assert.equal(databaseUrl({}), null);
});

test('LP: envio simples (text/plain, sem preflight) também cria o lead e libera o CORS', async () => {
  const body = { nome: 'Lia Texto Simples', email: 'lia.texto@ex.com', celular: '11955559901', aceite_privacidade: true, lp: 'consorcios', area: 'consorcio', utm: { utm_source: 'teste' } };
  const r = await fetch(`${base}/api/publico/lp/leads`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: 'https://lp.exemplo.com' }, body: JSON.stringify(body) });
  const data = await r.json();
  assert.equal(r.status, 200, JSON.stringify(data));
  assert.equal(data.area, 'consorcio');
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const tracker = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'lp', 'vero-rastreio.js'), 'utf8');
  assert.match(tracker, /text\/plain;charset=UTF-8/, 'o rastreio envia sem preflight');
});

test('Ferramentas Vero v1: simulador recebe nome e contato do cliente; diagnóstico novo envia o resumo (Nota, Estrela, matriz, precificação)', async () => {
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Simulação', phone1: '11 93817-5601', email: 'cliente.sim@ex.com', origin: 'indicacao', relationship: 'lead' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  // Simulador: dados do cliente para preencher (só quem enxerga o lead)
  const sim = await call('c1', 'GET', `/api/simulador/cliente/${c.data.id}`);
  assert.equal(sim.status, 200, JSON.stringify(sim.data));
  assert.equal(sim.data.nome, 'Cliente Simulação');
  assert.equal(sim.data.email, 'cliente.sim@ex.com');
  assert.equal(sim.data.telefone, '(11) 93817-5601');
  assert.ok(sim.data.consultor.nome);
  assert.equal((await call('c2', 'GET', `/api/simulador/cliente/${c.data.id}`)).status, 404, 'fora do escopo');
  assert.equal((await call(null, 'GET', `/api/simulador/cliente/${c.data.id}`)).status, 401, 'exige sessão');
  // Diagnóstico Vero v1: PUT { data, resumo } vira resultado e precificação do CRM
  const s = await call('c1', 'POST', '/api/diagnosticos', { contact_id: c.data.id });
  const resumo = {
    versao: 1, nota: { valor: 58, maximo: 100, faixa: 'atencao' },
    estrela: [{ id: 'reserva', nome: 'Reserva', nota: 4, maximo: 10, pct: 40, status: 'critico' }, { id: 'protecao', nome: 'Proteção', nota: 8, maximo: 10, pct: 80, status: 'ok' }],
    oportunidades: [{ id: 'vida', titulo: 'Seguro de vida', area: 'Proteção', produto: 'Seguro', prioridade: 'alta', prazo: 'curto', potencial: 80, valor: 1200 }],
    precificacao: { valor: 4800, base: 'renda', percentual: 4, condicao: 'cartao', parcelas: 12, pixTotal: 4560, cartaoTotal: 4800, cartaoParcela: 400, validadeDias: 7 },
  };
  const put = await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true, plano: [{ acao: 'Montar a reserva', prazo: 'curto' }] }, resumo });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const cur = (await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.current;
  assert.equal(cur.summary.resultado.estrela.nota, 58);
  assert.deepEqual(cur.summary.resultado.estrela.pilares.map((p) => [p.id, p.pct, p.status]), [['reserva', 40, 'critico'], ['protecao', 80, 'ok']]);
  assert.equal(cur.summary.resultado.matriz[0].titulo, 'Seguro de vida');
  assert.match(cur.summary.resultado.matriz[0].detalhe, /1\.200/);
  assert.equal(cur.summary.plano[0].titulo, 'Montar a reserva', 'ação do plano novo (campo acao)');
  assert.equal(cur.pricing.valor, 4800);
  assert.equal(cur.pricing.pix_total, 4560);
  assert.equal(cur.pricing.parcelas, 12);
  // Resumo de versão desconhecida é ignorado (mantém o último)
  await call('c1', 'PUT', `/api/diagnosticos/${s.data.id}/dados`, { data: { id: `crm-${s.data.id}`, coletaFinalizada: true, x: 1 }, resumo: { versao: 9, nota: { valor: 1 } } });
  assert.equal((await call('c1', 'GET', `/api/cadastros/${c.data.id}/diagnostico`)).data.current.summary.resultado.estrela.nota, 58);
  // Páginas das ferramentas: diagnóstico com a trava (abre pelo lead) e simulador com a ponte do cliente
  const diag = await fetch(`${base}/ferramentas/diagnostico-financeiro.html`);
  if (diag.status === 200) {
    const txt = await diag.text();
    assert.ok(txt.includes('content="ponte-crm-1"') && txt.includes('id="vero-trava"'));
  }
  const page = await fetch(`${base}/ferramentas/simulador-consorcio.html`);
  if (page.status === 200) {
    const txt = await page.text();
    assert.ok(txt.includes('id="vero-crm"') && txt.includes('/api/simulador/cliente/'));
  }
});

test('WhatsApp Lite (QR Code): instância no servidor Evolution, conexão, mensagens, acesso dos membros, mídia e tela Integrações', async () => {
  const http = require('node:http');
  const calls = [];
  let state = 'connecting';
  let hookFound = null;
  let findRecords = [];
  // Grupos: uma comunidade (o número entra pelo link) com o grupo de avisos; o número só vira administrador depois
  const COMM = '120363111111111111@g.us';
  const AVISOS = '120363222222222222@g.us';
  let joined = false;
  let adminInAvisos = false;
  let myPhone = '';
  const fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, url: req.url, body, apikey: req.headers.apikey });
      if (req.headers.apikey === 'chave-errada') { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"status":401,"error":"Unauthorized"}'); }
      const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const u = req.url;
      if (u === '/instance/create') return send({ instance: { instanceName: body.instanceName, status: 'created' }, hash: 'tok', qrcode: { base64: 'data:image/png;base64,QUFB', code: '2@x' } });
      if (u.startsWith('/webhook/set/')) return send({ webhook: body.webhook });
      if (u.startsWith('/webhook/find/')) return send(hookFound);
      if (u.startsWith('/chat/findMessages/')) return send({ messages: { total: findRecords.length, pages: 1, currentPage: 1, records: findRecords } });
      if (u.startsWith('/instance/connect/')) return send({ base64: 'data:image/png;base64,QkJC', code: '2@y' });
      if (u.startsWith('/instance/connectionState/')) return send({ instance: { state } });
      if (u.startsWith('/instance/fetchInstances')) return send([{ ownerJid: '5551988887777@s.whatsapp.net', profileName: 'Vero Teste' }]);
      if (u.startsWith('/group/inviteInfo/')) {
        if (!u.endsWith('inviteCode=ConviteComunidade01')) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"status":404,"error":"Not Found","response":{"message":["No invite info"]}}'); }
        return send({ id: COMM, subject: 'Comunidade Teste', isCommunity: true, size: 30 });
      }
      if (u.startsWith('/group/fetchAllGroups/')) {
        const family = { id: '5511999999999-1600000000@g.us', subject: 'Família', announce: false, size: 5 };
        return send(joined ? [family, { id: COMM, subject: 'Comunidade Teste', isCommunity: true, announce: true, size: 30 }, { id: AVISOS, subject: 'Comunidade Teste', isCommunityAnnounce: true, linkedParent: COMM, announce: true, size: 30 }] : [family]);
      }
      if (u.startsWith('/group/acceptInviteCode/')) {
        joined = true;
        return send({ accepted: true, groupJid: COMM });
      }
      if (u.startsWith('/group/findGroupInfos/')) return send({ id: AVISOS, participants: [{ id: '99887766@lid', phoneNumber: `${myPhone}@s.whatsapp.net`, admin: adminInAvisos ? 'admin' : null }, { id: '5511900000000@s.whatsapp.net', admin: 'superadmin' }] });
      if (u.startsWith('/message/sendText/') && body.number === '120363999999999999@g.us') { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"status":404,"error":"Not Found","response":{"message":["Group not found"]}}'); }
      if (u.startsWith('/message/sendText/')) return send({ key: { id: `EVO-T-${calls.length}` }, status: 'PENDING' });
      if (u.startsWith('/message/sendMedia/')) return send({ key: { id: `EVO-M-${calls.length}` } });
      if (u.startsWith('/message/sendWhatsAppAudio/')) return send({ key: { id: `EVO-A-${calls.length}` } });
      if (u.startsWith('/chat/getBase64FromMediaMessage/')) return send({ base64: Buffer.from('foto-recebida').toString('base64'), mimetype: 'image/jpeg' });
      if (u.startsWith('/instance/logout/') || u.startsWith('/instance/delete/')) {
        state = 'close';
        return send({ status: 'SUCCESS' });
      }
      res.writeHead(404); res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const evoUrl = `http://127.0.0.1:${fake.address().port}`;
  try {
    // Sem servidor nem modo de teste: não cria
    assert.equal((await call('c1', 'POST', '/api/whatsapp/lite/instancias', { name: 'Meu número' })).status, 400);
    assert.equal((await call('c1', 'PUT', '/api/whatsapp/lite/config', { url: evoUrl, key: 'chave' })).status, 403, 'só o administrador configura');
    // Ao salvar, o CRM confere o conector: endereço fora do ar, chave errada e, por fim, tudo certo (salva de qualquer jeito)
    const closed = require('node:net').createServer();
    await new Promise((r) => closed.listen(0, '127.0.0.1', r));
    const closedPort = closed.address().port;
    await new Promise((r) => closed.close(r));
    const off = await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: `http://127.0.0.1:${closedPort}`, key: 'chave-global' });
    assert.equal(off.status, 200);
    assert.equal(off.data.check.ok, false);
    assert.match(off.data.check.message, /Não foi possível falar com o conector \(conexão recusada\)/);
    const wrong = await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: evoUrl, key: 'chave-errada' });
    assert.equal(wrong.data.check.ok, false);
    assert.match(wrong.data.check.message, /recusou a chave/);
    const saved = await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: evoUrl, key: 'chave-global' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.check, { ok: true, instances: 1 });
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false })).data.check, null, 'sem mudar endereço nem chave, não confere de novo');
    const same = await call('admin', 'PUT', '/api/whatsapp/lite/config', { webhook_base: evoUrl });
    assert.equal(same.status, 400, 'o endereço do conector não vai no campo do endereço do CRM');
    assert.match(same.data.error, /endereço do conector/);
    calls.length = 0;
    // Especialista cria a instância e recebe o QR Code
    const inst = await call('c1', 'POST', '/api/whatsapp/lite/instancias', { name: 'Meu número' });
    assert.equal(inst.status, 200, JSON.stringify(inst.data));
    assert.match(inst.data.qr, /^data:image\/png;base64,/);
    assert.equal(inst.data.status, 'aguardando');
    const created = calls.find((c) => c.url === '/instance/create');
    assert.equal(created.apikey, 'chave-global');
    assert.equal(created.body.integration, 'WHATSAPP-BAILEYS');
    assert.deepEqual(created.body.webhook.events.sort(), ['CONNECTION_UPDATE', 'MESSAGES_UPDATE', 'MESSAGES_UPSERT', 'QRCODE_UPDATED']);
    const token = created.body.webhook.url.match(/\/api\/whatsapp\/lite\/webhook\/([^/]+)$/)[1];
    const hook = (b) => fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.equal((await fetch(`${base}/api/whatsapp/lite/webhook/errado`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    // Conectou (evento do servidor) e o status mostra o número
    await hook({ event: 'connection.update', instance: 'x', data: { state: 'open', wuid: '5551988887777@s.whatsapp.net', profileName: 'Vero Teste' } });
    state = 'open';
    const st = await call('c1', 'GET', `/api/whatsapp/lite/instancias/${inst.data.id}`);
    assert.equal(st.data.status, 'conectado');
    assert.equal(st.data.phone, '5551988887777');
    // Mensagem de cliente do CRM entra na conversa ligada ao lead; número desconhecido é ignorado (padrão: só cadastros)
    const lead = await call('c1', 'POST', '/api/cadastros', { name: 'Lead WhatsApp Lite', phone1: '11 93817-5701', origin: 'indicacao', relationship: 'lead' });
    const up = (id, from, msg, fromMe = false) => hook({ event: 'messages.upsert', data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe, id }, pushName: 'Cliente', message: msg, messageTimestamp: Math.floor(Date.now() / 1000) } });
    assert.equal((await up('IN-1', '5511938175701', { conversation: 'Oi, quero saber do consórcio' })).data.mensagens, 1);
    assert.equal((await up('IN-1', '5511938175701', { conversation: 'repetida' })).data.mensagens, 0, 'sem duplicar');
    assert.equal((await up('IN-2', '5521977776666', { conversation: 'número pessoal' })).data.mensagens, 0, 'número fora do CRM não é registrado');
    await up('IN-3', '5511938175701', { imageMessage: { caption: 'Meu contracheque', mimetype: 'image/jpeg' } });
    await up('IN-4', '120363@g.us', { conversation: 'grupo' });
    const list = await call('c1', 'GET', '/api/whatsapp/conversas?canal=lite');
    const conv = list.data.find((x) => x.contact_id === lead.data.id);
    assert.ok(conv, 'conversa ligada ao lead');
    assert.equal(conv.channel, 'lite');
    assert.equal(conv.unread, 2);
    assert.equal(conv.owner_initials, conv.owner_name.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase(), 'iniciais do responsável');
    assert.ok(conv.stage && conv.stage.name, 'etapa do lead no pipeline');
    assert.equal(list.data.length, 1);
    assert.equal((await call('c1', 'GET', '/api/whatsapp/conversas?filtro=nao_lidas&canal=lite')).data.length, 1);
    assert.equal((await call('c2', 'GET', '/api/whatsapp/conversas?canal=lite')).data.length, 0, 'c2 sem acesso à instância');
    assert.ok((await call('gestor', 'GET', '/api/whatsapp/conversas?canal=lite')).data.some((x) => x.id === conv.id), 'líder vê');
    // O líder acompanhando não apaga o aviso de não lida do responsável
    assert.equal((await call('gestor', 'GET', `/api/whatsapp/conversas/${conv.id}`)).data.conversation.contact_visible, true);
    assert.equal((await call('c1', 'GET', '/api/whatsapp/conversas?canal=lite')).data[0].unread, 2);
    // Abrir a conversa zera as não lidas; foto recebida vem do servidor e fica guardada
    const open = await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`);
    assert.equal(open.data.can_send, true);
    const img = open.data.messages.find((m) => m.kind === 'image');
    assert.ok(img.media_url);
    const media = await fetch(base + img.media_url, { headers: { Cookie: sessions.c1 } });
    assert.equal(media.status, 200);
    assert.equal(Buffer.from(await media.arrayBuffer()).toString(), 'foto-recebida');
    await fetch(base + img.media_url, { headers: { Cookie: sessions.c1 } });
    assert.equal(calls.filter((c) => c.url.startsWith('/chat/getBase64FromMediaMessage/')).length, 1, 'segunda vez sai do CRM');
    // Envio: texto, foto e áudio pela instância
    const t = await call('c1', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { body: 'Olá! Vamos agendar?' });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    assert.equal(t.data.status, 'enviada');
    assert.deepEqual(calls.find((c) => c.url.startsWith('/message/sendText/')).body, { number: '5511938175701', text: 'Olá! Vamos agendar?' });
    const png = Buffer.from('imagem-png').toString('base64');
    const f = await call('c1', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { body: 'Simulação', attachment: { name: 'simulacao.png', mime: 'image/png', data: png } });
    assert.equal(f.data.kind, 'image');
    assert.equal(calls.find((c) => c.url.startsWith('/message/sendMedia/')).body.mediatype, 'image');
    const a = await call('c1', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { voice: true, duration: 4, attachment: { name: 'audio.webm', mime: 'audio/webm', data: png } });
    assert.equal(a.data.kind, 'audio');
    assert.ok(calls.some((c) => c.url.startsWith('/message/sendWhatsAppAudio/')));
    const sent = await fetch(base + f.data.media_url, { headers: { Cookie: sessions.c1 } });
    assert.equal(Buffer.from(await sent.arrayBuffer()).toString(), 'imagem-png', 'arquivo enviado fica no histórico');
    // Resposta dada pelo celular (fromMe) entra como enviada e marca a conversa como vista
    await up('IN-PHONE-0', '5511938175701', { conversation: 'Tudo certo?' });
    await up('OUT-PHONE-1', '5511938175701', { conversation: 'Respondi pelo celular' }, true);
    const viaPhone = (await call('gestor', 'GET', '/api/whatsapp/conversas?canal=lite')).data.find((x) => x.id === conv.id);
    assert.equal(viaPhone.unread, 0);
    assert.equal(viaPhone.last_direction || 'out', 'out');
    // Status de leitura pelo webhook
    await hook({ event: 'messages.update', data: { keyId: t.data.wamid, status: 'READ' } });
    const after = await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`);
    assert.equal(after.data.messages.find((m) => m.id === t.data.id).status, 'lida');
    // Histórico do lead
    const hist = (await call('c1', 'GET', `/api/cadastros/${lead.data.id}/historico`)).data.rows;
    assert.ok(hist.some((h) => h.source === 'whatsapp' && /quero saber do consórcio/.test(h.notes || '')), 'mensagem no histórico do lead');
    // Acesso dos membros: Só ver não envia; Ver e enviar envia
    const c2 = await userId('c2@t.com');
    const mem = await call('c1', 'PUT', `/api/whatsapp/lite/instancias/${inst.data.id}/acesso`, { user_id: c2, level: 'ver' });
    assert.equal(mem.status, 200, JSON.stringify(mem.data));
    assert.equal(mem.data.members.find((m) => m.id === c2).level, 'ver');
    assert.equal(mem.data.members[0].role_label, 'Proprietário');
    assert.equal((await call('c2', 'GET', '/api/whatsapp/conversas?canal=lite')).data.length, 1);
    const seen = (await call('c2', 'GET', `/api/whatsapp/conversas/${conv.id}`)).data;
    assert.equal(seen.can_send, false);
    assert.equal(seen.conversation.contact_visible, false, 'quem só vê o número não abre o cadastro de outro especialista');
    assert.equal((await call('c2', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { body: 'oi' })).status, 403);
    assert.equal((await call('c2', 'PUT', `/api/whatsapp/lite/instancias/${inst.data.id}/acesso`, { user_id: c2, level: 'enviar' })).status, 403, 'só o dono, o líder ou o administrador mudam o acesso');
    await call('c1', 'PUT', `/api/whatsapp/lite/instancias/${inst.data.id}/acesso`, { user_id: c2, level: 'enviar' });
    assert.equal((await call('c2', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { body: 'Sou do time da Vero' })).status, 200);
    // Endereçamento novo do WhatsApp (LID): o LID que vem junto com o número fica guardado na conversa; depois, a
    // mensagem que chega só com o LID (sem o número) entra na mesma conversa
    const raw = (id, key, text) => hook({ event: 'messages.upsert', data: { key: { id, fromMe: false, ...key }, pushName: 'Cliente', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });
    assert.equal((await raw('LID-1', { remoteJid: '5511938175701@s.whatsapp.net', remoteJidAlt: '987654321012345@lid' }, 'com número e LID')).data.mensagens, 1);
    assert.equal(appDb.prepare('SELECT lid FROM wa_conversations WHERE id = ?').get(conv.id).lid, '987654321012345');
    assert.equal((await raw('LID-2', { remoteJid: '987654321012345@lid' }, 'só com o LID')).data.mensagens, 1);
    assert.ok((await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`)).data.messages.some((m) => m.body === 'só com o LID'), 'mensagem só com o LID na conversa do lead');
    assert.equal((await raw('LID-3', { remoteJid: '5511938175701@lid', senderPn: '5511938175701@s.whatsapp.net' }, 'LID com senderPn')).data.mensagens, 1);
    // LID desconhecido e número fora do CRM não entram, mas ficam contados (com o motivo) para o administrador conferir
    assert.equal((await raw('LID-4', { remoteJid: '111122223333444@lid' }, 'LID novo')).data.mensagens, 0);
    let row = (await call('c1', 'GET', '/api/whatsapp/lite')).data.instances.find((i) => i.id === inst.data.id);
    assert.equal(row.ignored_reason, 'lid');
    assert.equal(row.ignored_count, 3, 'IN-2 e IN-4 (fora do CRM) e LID-4');
    await up('IN-6', '5521977776666', { conversation: 'de novo' });
    row = (await call('c1', 'GET', '/api/whatsapp/lite')).data.instances.find((i) => i.id === inst.data.id);
    assert.equal(row.ignored_count, 4);
    assert.equal(row.ignored_reason, 'fora_do_crm');
    assert.match(row.ignored_label, /fora do CRM/);
    assert.match(row.ignored_who, /97777-6666/);
    assert.ok(row.last_event_at);
    // Conferir recebimento: corrige o endereço de aviso cadastrado no conector e testa o CRM pelo endereço público
    hookFound = { enabled: true, url: 'https://conector.errado/api/whatsapp/lite/webhook/abcdefghijkl', events: ['MESSAGES_UPSERT'] };
    calls.length = 0;
    const chk = await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/conferir`);
    assert.equal(chk.status, 200, JSON.stringify(chk.data));
    assert.equal(chk.data.state, 'open');
    assert.equal(chk.data.fixed, true);
    assert.equal(chk.data.previous, 'https://conector.errado/api/whatsapp/lite/webhook/abcd…');
    assert.equal(chk.data.crm_ok, true, chk.data.crm_message);
    assert.equal(chk.data.instance.ignored_count, 4);
    const reset = calls.find((c) => c.url.startsWith('/webhook/set/'));
    assert.ok(reset.body.webhook.url.endsWith(`/api/whatsapp/lite/webhook/${token}`));
    assert.deepEqual(reset.body.webhook.events.sort(), ['CONNECTION_UPDATE', 'MESSAGES_UPDATE', 'MESSAGES_UPSERT', 'QRCODE_UPDATED']);
    assert.ok(!chk.data.webhook.includes(token), 'o segredo da instância não aparece na tela');
    assert.equal((await call('c1', 'GET', '/api/whatsapp/lite')).data.instances.find((i) => i.id === inst.data.id).last_event_at, row.last_event_at, 'o teste do CRM não conta como aviso do conector');
    hookFound = reset.body.webhook;
    calls.length = 0;
    assert.equal((await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/conferir`)).data.fixed, false, 'endereço certo: não recadastra');
    assert.ok(!calls.some((c) => c.url.startsWith('/webhook/set/')));
    assert.equal((await call('c2', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/conferir`)).status, 403);
    // Sem o aviso do conector (webhook fora do ar), o CRM busca no conector as respostas e os status de entrega ao
    // mostrar a conversa ou a lista, sem repetir mensagens e sem contar duas vezes as que não entram
    const out2 = await call('c1', 'POST', `/api/whatsapp/conversas/${conv.id}/mensagens`, { body: 'Conseguiu ver a simulação?' });
    const nowS = Math.floor(Date.now() / 1000);
    findRecords = [
      { key: { id: 'SYNC-OUT', remoteJid: '5511938175701@s.whatsapp.net', fromMe: true }, messageType: 'conversation', message: { conversation: 'Conseguiu ver a simulação?' }, messageTimestamp: nowS - 30, MessageUpdate: [{ status: 'DELIVERY_ACK' }, { status: 'READ' }] },
      { key: { id: out2.data.wamid, remoteJid: '5511938175701@s.whatsapp.net', fromMe: true }, messageType: 'conversation', message: { conversation: 'Conseguiu ver a simulação?' }, messageTimestamp: nowS - 20, MessageUpdate: [{ status: 'SERVER_ACK' }, { status: 'DELIVERY_ACK' }] },
      { key: { id: 'SYNC-IN-1', remoteJid: '555511938175701@lid', remoteJidAlt: '5511938175701@s.whatsapp.net', fromMe: false }, pushName: 'Cliente', messageType: 'conversation', message: { conversation: 'Vi sim, gostei!' }, messageTimestamp: nowS - 10 },
      { key: { id: 'SYNC-IN-2', remoteJid: '5521955554444@s.whatsapp.net', fromMe: false }, pushName: 'Outro', messageType: 'conversation', message: { conversation: 'número fora do CRM' }, messageTimestamp: nowS - 5 },
    ];
    const ignoredBefore = appDb.prepare('SELECT ignored_count FROM wa_instances WHERE id = ?').get(inst.data.id).ignored_count;
    appDb.prepare('UPDATE wa_instances SET synced_at = NULL WHERE id = ?').run(inst.data.id);
    const synced = (await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`)).data;
    assert.ok(calls.some((c) => c.url.startsWith('/chat/findMessages/') && c.body.where.messageTimestamp.gte && c.body.where.messageTimestamp.lte), 'busca por período');
    assert.equal(synced.messages.filter((m) => m.body === 'Vi sim, gostei!').length, 1, 'resposta do lead buscada no conector');
    assert.equal(synced.messages.find((m) => m.id === out2.data.id).status, 'entregue', 'status de entrega buscado no conector');
    assert.equal(synced.messages.filter((m) => m.body === 'Conseguiu ver a simulação?').length, 2, 'mensagem enviada pelo CRM não se repete; a enviada pelo celular entra');
    assert.equal(appDb.prepare('SELECT ignored_count FROM wa_instances WHERE id = ?').get(inst.data.id).ignored_count, ignoredBefore + 1);
    appDb.prepare('UPDATE wa_instances SET synced_at = NULL WHERE id = ?').run(inst.data.id);
    await call('c1', 'GET', '/api/whatsapp/conversas?canal=lite');
    const again = (await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`)).data;
    assert.equal(again.messages.filter((m) => m.body === 'Vi sim, gostei!').length, 1, 'sem duplicar na segunda busca');
    assert.equal(appDb.prepare('SELECT ignored_count FROM wa_instances WHERE id = ?').get(inst.data.id).ignored_count, ignoredBefore + 1, 'a mesma mensagem fora do CRM conta uma vez');
    // Intervalo mínimo entre buscas
    calls.length = 0;
    await call('c1', 'GET', `/api/whatsapp/conversas/${conv.id}`);
    assert.ok(!calls.some((c) => c.url.startsWith('/chat/findMessages/')), 'não busca de novo antes do intervalo');
    // Conferir recebimento busca na hora e aponta o aviso atrasado (a última mensagem no conector é mais nova que o último aviso)
    appDb.prepare('UPDATE wa_instances SET last_event_at = ? WHERE id = ?').run(new Date(Date.now() - 3600e3).toISOString(), inst.data.id);
    const late = (await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/conferir`)).data;
    assert.equal(late.sync_ok, true);
    assert.equal(late.webhook_late, true);
    findRecords = [];
    // Reconectar também recadastra o endereço de aviso
    calls.length = 0;
    await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/reconectar`);
    assert.ok(calls.some((c) => c.url.startsWith('/webhook/set/')));
    // Liberar todos os números (não só cadastros): a contagem de mensagens que não entraram recomeça
    await call('c1', 'PATCH', `/api/whatsapp/lite/instancias/${inst.data.id}`, { only_known: false });
    assert.equal((await call('c1', 'GET', '/api/whatsapp/lite')).data.instances.find((i) => i.id === inst.data.id).ignored_count, 0);
    assert.equal((await up('IN-5', '5521977776666', { conversation: 'número novo' })).data.mensagens, 1);
    // Comunidade das contempladas pelo link de convite: número fora da comunidade → entra pelo link → grupo de avisos;
    // enquanto não é administrador do grupo de avisos, o CRM avisa (lá só os administradores mandam mensagem)
    myPhone = appDb.prepare('SELECT phone FROM wa_instances WHERE id = ?').get(inst.data.id).phone;
    const bad = await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: 'https://chat.whatsapp.com/ConviteExpirado99' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /não reconheceu o convite/);
    const out = (await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: 'https://chat.whatsapp.com/ConviteComunidade01?mode=r' })).data;
    assert.equal(out.ok, false);
    assert.equal(out.need_join, true);
    assert.match(out.message, /ainda não está na comunidade "Comunidade Teste"/);
    assert.equal(calls.filter((c) => c.url.startsWith('/group/acceptInviteCode/')).length, 0, 'só entra quando o administrador pede');
    const inn = (await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: 'https://chat.whatsapp.com/ConviteComunidade01', entrar: true })).data;
    assert.equal(inn.ok, true);
    assert.equal(inn.joined, true);
    assert.deepEqual([inn.group.id, inn.group.kind, inn.group.label], [AVISOS, 'avisos', 'Comunidade Teste › Avisos']);
    assert.equal(inn.admin, false);
    assert.match(inn.warnings[0], /não é administrador do grupo de avisos/);
    adminInAvisos = true;
    const okAdm = (await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: 'ConviteComunidade01' })).data;
    assert.deepEqual([okAdm.ok, okAdm.joined, okAdm.admin, okAdm.warnings.length], [true, false, true, 0]);
    const lst = (await call('admin', 'GET', `/api/contempladas/comunidade/grupos?instancia=${inst.data.id}`)).data.groups;
    assert.deepEqual(lst.map((g) => `${g.kind}:${g.label}`), ['avisos:Comunidade Teste › Avisos', 'grupo:Família', 'comunidade:Comunidade Teste (comunidade)']);
    // Grupo de onde o número saiu: erro claro (não um 404 do conector)
    await assert.rejects(require('../server/services/walite').sendToChat(appDb, inst.data.id, '120363999999999999@g.us', 'Teste'), /não participa deste grupo/);
    // Tela Integrações: especialista vê as de uso pessoal; administrador vê todas
    const pc = await call('c1', 'GET', '/api/integracoes/painel');
    const keys = pc.data.groups.flatMap((g) => g.cards.map((c) => c.key));
    assert.deepEqual(keys.sort(), ['google_agenda', 'linkedin', 'whatsapp_lite'], 'o Instagram é da empresa: só o administrador');
    assert.equal(pc.data.groups.find((g) => g.key === 'mensageria').cards.find((c) => c.key === 'whatsapp_lite').status, 'ativo');
    const pa = await call('admin', 'GET', '/api/integracoes/painel');
    assert.deepEqual(pa.data.groups.map((g) => g.key), ['mensageria', 'voz', 'marketing', 'produtividade', 'sistema']);
    // Desconectar e excluir (as conversas ficam no CRM)
    assert.equal((await call('c2', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/desconectar`)).status, 403);
    assert.equal((await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/desconectar`)).data.status, 'desconectado');
    assert.equal((await call('c1', 'DELETE', `/api/whatsapp/lite/instancias/${inst.data.id}`)).status, 200);
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.startsWith('/instance/delete/')));
    assert.equal(appDb.prepare('SELECT COUNT(*) AS n FROM wa_conversations WHERE id = ?').get(conv.id).n, 1);
  } finally {
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true });
    fake.close();
  }
});

test('Agente de IA no WhatsApp: lead novo no número central, triagem, horários livres, R1 agendada e passagem ao especialista', async () => {
  const assistant = require('../server/services/assistant');
  process.env.WA_AGENT_DEBOUNCE_MS = '0';
  // Número central em modo de teste (sem servidor Evolution)
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Central Vero' });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151999990000' });
  const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
  let seq = 0;
  const say = (from, text, pushName = 'Mariana') => fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe: false, id: `AG-${++seq}` }, pushName, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } }) }).then((r) => r.json());

  // Só o administrador configura; a liderança vê; especialista não
  assert.equal((await call('c1', 'GET', '/api/whatsapp/agente')).status, 403);
  assert.equal((await call('gestor', 'PUT', '/api/whatsapp/agente', { enabled: true })).status, 403);
  assert.equal((await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true, channel: 'lite' })).status, 400, 'precisa do número central');

  // Claude simulado: responde conforme o que já aconteceu na conversa
  const seen = [];
  let fail = false;
  const toolResults = (req) => req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result') : []));
  const lastUser = (req) => { const m = req.messages[req.messages.length - 1]; return typeof m.content === 'string' ? m.content : ''; };
  const use = (name, input) => ({ stop_reason: 'tool_use', usage: { input_tokens: 900, output_tokens: 60 }, content: [{ type: 'thinking', thinking: '...' }, { type: 'tool_use', id: `tu_${name}_${seen.length}`, name, input }] });
  const say2 = (text) => ({ stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 80 }, content: [{ type: 'text', text }] });
  assistant.setClientFactory(() => ({ beta: { messages: { create: async (req) => {
    seen.push(req);
    if (fail) throw new Error('rede');
    const results = toolResults(req);
    const last = results[results.length - 1];
    if (last) {
      const data = JSON.parse(last.content);
      if (data.horarios) return say2(`Tenho estes horários: ${data.horarios.slice(0, 3).map((h) => h.rotulo).join('; ')}. Qual fica melhor?`);
      if (data.agendado) return say2(`Prontinho! Sua reunião ficou para ${data.quando} com ${data.especialista}.`);
      if (data.triagem_concluida) return use('horarios_r1', {});
      if (data.transferido) return say2('Vou chamar um especialista para continuar com você.');
      return say2('Anotado!');
    }
    const msg = lastUser(req);
    if (/apartamento/.test(msg)) return use('salvar_triagem', { interesse: 'sim', dor: 'sim', dor_descricao: 'comprar o primeiro apartamento', impacto: 'curto', decisor: 'sim', faixa_investimento: '1000_2000', faixa_renda: '10k_20k' });
    if (/primeiro horário/.test(msg)) {
      const prev = seen.slice(0, -1).reverse().flatMap((r) => toolResults(r)).map((b) => JSON.parse(b.content)).find((d) => d.horarios);
      return use('agendar_r1', { inicio: prev.horarios[0].inicio, email: 'mariana@exemplo.com' });
    }
    if (/falar com uma pessoa/.test(msg)) return use('transferir_especialista', { motivo: 'Cliente pediu um atendente' });
    return say2('Olá! Sou a Vero, assistente virtual da Vero Consórcios. Me conta: o que você quer conquistar?');
  } } } }));
  try {
    await call('admin', 'PUT', '/api/ia/config', { api_key: 'sk-ant-teste' });
    const cfg = await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true, channel: 'lite', instance_id: inst.data.id, provider: 'claude', model: 'claude-sonnet-5-5', notice_hours: 0, days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '22:00', r1_minutes: 45 });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.ready, true);
    assert.equal(appDb.prepare('SELECT only_known FROM wa_instances WHERE id = ?').get(inst.data.id).only_known, 0, 'número central registra leads novos');

    // 1) Número desconhecido escreve: vira lead (origem WhatsApp) e a IA responde
    const r1 = await say('5511977001122', 'Oi! Vi o anúncio do consórcio');
    assert.equal(r1.agente, 1, JSON.stringify(r1));
    const conv = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511977001122'").get();
    assert.ok(conv.contact_id, 'lead criado e ligado à conversa');
    assert.equal(conv.ai_status, 'ativa');
    const lead = appDb.prepare('SELECT * FROM contacts WHERE id = ?').get(conv.contact_id);
    assert.equal(lead.origin, 'whatsapp');
    assert.equal(lead.name, 'Mariana');
    const first = await call('admin', 'GET', `/api/whatsapp/conversas/${conv.id}`);
    const aiMsg = first.data.messages.find((m) => m.direction === 'out');
    assert.ok(aiMsg.ai && aiMsg.user_name === 'IA Vero', 'mensagem da IA identificada');
    assert.match(aiMsg.body, /assistente virtual/);
    assert.equal(first.data.agent.handles, true);
    assert.equal(first.data.agent.label, 'IA atendendo');
    assert.equal(seen[0].model, 'claude-sonnet-5-5');
    assert.equal(seen[0].system[0].cache_control.type, 'ephemeral');
    assert.ok(seen[0].tools.some((t) => t.name === 'agendar_r1') && seen[0].tools.some((t) => t.name === 'salvar_triagem'));
    assert.ok(!JSON.stringify(seen[0]).includes('sk-ant-teste'), 'a chave não vai no conteúdo');
    // Líder define o especialista (distribuição manual)
    const c1 = await userId('c1@t.com');
    assert.equal((await call('admin', 'PATCH', `/api/cadastros/${lead.id}`, { owner_id: c1 })).status, 200);

    // 2) Cliente conta a necessidade: triagem registrada, etapa Qualificação e horários oferecidos
    const r2 = await say('5511977001122', 'Quero comprar um apartamento em até 3 meses, consigo uns 2 mil por mês, ganho 12 mil e decido sozinha');
    assert.equal(r2.agente, 1);
    const opp = appDb.prepare("SELECT o.*, s.key AS stage_key FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.contact_id = ? AND o.status = 'aberta'").get(lead.id);
    assert.ok(opp.triaged_at, 'triagem concluída');
    assert.equal(opp.stage_key, 'qualificado');
    const offer = appDb.prepare("SELECT body FROM wa_messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").get(conv.id).body;
    assert.match(offer, /Tenho estes horários/);

    // 3) Cliente escolhe: R1 agendada na agenda do especialista e a conversa passa para ele
    const r3 = await say('5511977001122', 'Pode ser o primeiro horário');
    assert.equal(r3.agente, 1);
    const task = appDb.prepare("SELECT * FROM tasks WHERE contact_id = ? AND type = 'reuniao'").get(lead.id);
    assert.ok(task, 'R1 agendada');
    assert.equal(task.assigned_to, c1);
    assert.equal(appDb.prepare("SELECT s.key FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.id = ?").get(opp.id).key, 'r1');
    const after = appDb.prepare('SELECT ai_status, ai_reason FROM wa_conversations WHERE id = ?').get(conv.id);
    assert.equal(after.ai_status, 'humano');
    assert.match(after.ai_reason, /R1 agendada/);
    assert.match(appDb.prepare("SELECT body FROM wa_messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").get(conv.id).body, /Prontinho/);
    assert.ok((await call('c1', 'GET', '/api/notificacoes')).data.rows.some((n) => /agendou uma R1/.test(n.title)));
    // Depois da passagem, a IA não responde mais nesta conversa
    const calls = seen.length;
    const r4 = await say('5511977001122', 'Obrigada!');
    assert.ok(!r4.agente);
    assert.equal(seen.length, calls);

    // 4) Outro lead pede uma pessoa: transferência e aviso
    await say('5511977003344', 'Oi', 'Rafael');
    await say('5511977003344', 'Quero falar com uma pessoa', 'Rafael');
    const conv2 = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511977003344'").get();
    assert.equal(conv2.ai_status, 'humano');
    assert.match(conv2.ai_reason, /pediu um atendente/);
    // Devolver à IA e assumir de novo; resposta manual de uma pessoa pausa a IA
    assert.equal((await call('admin', 'POST', `/api/whatsapp/conversas/${conv2.id}/ia`, { acao: 'devolver' })).data.ai_status, 'ativa');
    assert.equal((await call('admin', 'POST', `/api/whatsapp/conversas/${conv2.id}/mensagens`, { body: 'Oi Rafael, aqui é o Admin.' })).status, 200);
    assert.equal(appDb.prepare('SELECT ai_status FROM wa_conversations WHERE id = ?').get(conv2.id).ai_status, 'pausada', 'pessoa respondeu: IA para');
    assert.equal((await call('leitor', 'POST', `/api/whatsapp/conversas/${conv2.id}/ia`, { acao: 'devolver' })).status, 403);

    // 5) IA indisponível: mensagem de cortesia e passagem ao especialista
    fail = true;
    await say('5511977005566', 'Boa tarde', 'Paula');
    const conv3 = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511977005566'").get();
    assert.equal(conv3.ai_status, 'humano');
    assert.match(appDb.prepare("SELECT body FROM wa_messages WHERE conversation_id = ? AND direction = 'out'").get(conv3.id).body, /especialista/);
    fail = false;

    // Painel do agente (liderança) e tela Integrações
    const view = await call('gestor', 'GET', '/api/whatsapp/agente');
    assert.equal(view.status, 200);
    assert.equal(view.data.can_edit, false);
    assert.ok(view.data.stats.novos_leads >= 3 && view.data.stats.r1_agendadas >= 1 && view.data.stats.transferidas >= 1);
    assert.ok(view.data.stats.tokens_in > 0);
    const keys = (who) => call(who, 'GET', '/api/integracoes/painel').then((r) => r.data.groups.flatMap((g) => g.cards.map((c) => c.key)));
    assert.ok((await keys('admin')).includes('wa_agent'));
    assert.ok(!(await keys('c1')).includes('wa_agent'));

    // Modelo mais barato (Haiku): sem o modelo reserva da Anthropic, que ele não tem
    await call('admin', 'PUT', '/api/whatsapp/agente', { model: 'claude-haiku-5-5' });
    await say('5511977001199', 'Oi', 'Caio');
    const hk = seen[seen.length - 1];
    assert.equal(hk.model, 'claude-haiku-5-5');
    assert.equal(hk.fallbacks, undefined);
    assert.equal(hk.betas, undefined);
    assert.equal(seen[0].fallbacks, 'default', 'os outros modelos usam o modelo reserva');
    // Desligado: mensagens no número central ficam só para a equipe
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false });
    const before = seen.length;
    await say('5511977007788', 'Olá', 'Bruna');
    assert.equal(seen.length, before);
    // Conversa que a equipe já atendia: ao religar o agente, a IA não entra no meio
    const conv4 = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511977007788'").get();
    if (!conv4.contact_id) {
      const lb = await call('admin', 'POST', '/api/cadastros', { name: 'Bruna Lima', phone1: '11 97700-7788', origin: 'whatsapp', relationship: 'lead' });
      await call('admin', 'PATCH', `/api/whatsapp/conversas/${conv4.id}`, { contact_id: lb.data.id });
    }
    assert.equal((await call('admin', 'POST', `/api/whatsapp/conversas/${conv4.id}/mensagens`, { body: 'Oi Bruna, tudo bem?' })).status, 200);
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true });
    await say('5511977007788', 'Tudo! Quero saber do consórcio', 'Bruna');
    assert.equal(seen.length, before, 'a IA não assume conversa já atendida por uma pessoa');
    // Ligado mas sem a chave da IA: número novo avisa a equipe (ninguém fica sem resposta)
    const savedKey = appDb.prepare("SELECT value FROM settings WHERE key = 'ai_api_key_enc'").get().value;
    appDb.prepare("UPDATE settings SET value = ? WHERE key = 'ai_api_key_enc'").run(JSON.stringify(''));
    await say('5511977009900', 'Olá, alguém aí?', 'Tiago');
    assert.equal(seen.length, before);
    assert.ok((await call('admin', 'GET', '/api/notificacoes')).data.rows.some((n) => /WhatsApp/.test(n.title) && /Tiago/.test(n.title)), 'o dono do número central é avisado');
    appDb.prepare("UPDATE settings SET value = ? WHERE key = 'ai_api_key_enc'").run(savedKey);
  } finally {
    assistant.setClientFactory(null);
    delete process.env.WA_AGENT_DEBOUNCE_MS;
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false, provider: 'gemini', model: 'claude-opus-5-5' });
    await call('admin', 'PUT', '/api/ia/config', { clear_claude_key: true });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('IA com Gemini (padrão) e troca para o Claude: agente do WhatsApp e IA Vero pela API REST do Gemini', async () => {
  const llm = require('../server/services/llm');
  const assistant = require('../server/services/assistant');
  process.env.WA_AGENT_DEBOUNCE_MS = '0';
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Central Gemini' });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151999991111' });
  const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
  let seq = 0;
  const say = (from, text, pushName = 'Gil') => fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe: false, id: `GM-${++seq}` }, pushName, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } }) }).then((r) => r.json());

  // Padrão: Gemini (sem chave ainda: o agente não fica pronto)
  const st0 = (await call('admin', 'GET', '/api/ia/status')).data;
  assert.equal(st0.provider, 'gemini');
  assert.equal(st0.model, 'gemini-3.8-flash');
  assert.equal(st0.providers.gemini.has_key, false);
  const off = await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true, channel: 'lite', instance_id: inst.data.id, notice_hours: 0, days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '22:00' });
  assert.equal(off.data.config.provider, 'gemini');
  assert.equal(off.data.ready, false);
  assert.equal(off.data.reason, 'sem_chave');

  // API do Gemini simulada no formato REST oficial
  const reqs = [];
  let mode = 'ok';
  llm.setGeminiFetch(async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    reqs.push({ url, headers: init.headers, body });
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (/\/models\?/.test(url)) {
      return json(200, { models: [
        { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      ] });
    }
    if (mode === 'limite') return json(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } });
    const usage = { usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 40, thoughtsTokenCount: 20 } };
    const last = body.contents[body.contents.length - 1];
    const fr = last.parts.find((p) => p.functionResponse);
    if (fr) return json(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Anotado! E quanto você consegue investir por mês?' }] } }], ...usage });
    if (/IA Vero/.test(body.systemInstruction.parts[0].text)) return json(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Sugestão do Gemini para o lead.' }] } }], ...usage });
    const text = last.parts[0].text || '';
    if (/apartamento/.test(text)) {
      return json(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { id: 'fc-1', name: 'salvar_triagem', args: { interesse: 'sim', dor: 'sim', dor_descricao: 'comprar apartamento', impacto: 'curto' } }, thoughtSignature: 'c2lnLTE=' }] } }], ...usage });
    }
    return json(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'pensando...', thought: true }, { text: 'Olá! Sou a Vero, assistente virtual. Como posso ajudar?' }] } }], ...usage });
  });
  try {
    // Chave do Gemini informada na própria tela do agente
    const on = await call('admin', 'PUT', '/api/whatsapp/agente', { gemini_api_key: 'AIza-teste-gemini' });
    assert.equal(on.data.ready, true, JSON.stringify(on.data.reason));
    assert.equal(on.data.llm.provider, 'gemini');
    assert.equal(on.data.llm.model, 'gemini-3.8-flash');
    const models = await call('admin', 'GET', '/api/ia/modelos-gemini');
    assert.deepEqual(models.data.models.map((m) => m.value), ['gemini-3.8-flash', 'gemini-3.5-flash-lite'], 'só modelos de texto');
    assert.equal((await call('c1', 'GET', '/api/ia/modelos-gemini')).status, 403);

    // 1) Primeira mensagem: resposta de texto (o raciocínio do modelo não vai para o cliente)
    reqs.length = 0;
    const r1 = await say('5511966001100', 'Oi');
    assert.equal(r1.agente, 1, JSON.stringify(r1));
    const g = reqs[0];
    assert.match(g.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1\/models\/gemini-3\.8-flash:generateContent$/);
    assert.equal(g.headers['x-goog-api-key'], 'AIza-teste-gemini');
    assert.ok(!JSON.stringify(g.body).includes('AIza-teste-gemini'), 'a chave vai só no cabeçalho');
    assert.match(g.body.systemInstruction.parts[0].text, /assistente virtual/);
    const decls = g.body.tools[0].functionDeclarations;
    assert.ok(decls.find((d) => d.name === 'salvar_triagem').parametersJsonSchema.properties.impacto.enum.includes('curto'));
    assert.equal(decls.find((d) => d.name === 'horarios_r1').parametersJsonSchema, undefined, 'sem parâmetros');
    assert.equal(g.body.contents[0].role, 'user');
    const conv = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511966001100'").get();
    const out1 = appDb.prepare("SELECT body, ai FROM wa_messages WHERE conversation_id = ? AND direction = 'out'").get(conv.id);
    assert.equal(out1.body, 'Olá! Sou a Vero, assistente virtual. Como posso ajudar?');
    assert.equal(out1.ai, 1);

    // 2) Chamada de função: triagem salva e o conteúdo do modelo volta igual (com a assinatura), resultado com papel "user"
    reqs.length = 0;
    await say('5511966001100', 'Quero um apartamento em até 3 meses');
    assert.equal(reqs.length, 2);
    const second = reqs[1].body.contents;
    const modelTurn = second[second.length - 2];
    assert.equal(modelTurn.role, 'model');
    assert.equal(modelTurn.parts[0].thoughtSignature, 'c2lnLTE=');
    const resp = second[second.length - 1];
    assert.equal(resp.role, 'user');
    assert.equal(resp.parts[0].functionResponse.name, 'salvar_triagem');
    assert.equal(resp.parts[0].functionResponse.id, 'fc-1');
    assert.equal(resp.parts[0].functionResponse.response.salvo, true);
    assert.equal(second.filter((x) => x.role === 'model')[0].parts[0].text, 'Olá! Sou a Vero, assistente virtual. Como posso ajudar?', 'histórico: IA = model');
    const opp = appDb.prepare("SELECT triage FROM opportunities WHERE contact_id = ? AND status = 'aberta'").get(conv.contact_id);
    assert.equal(JSON.parse(opp.triage).impacto, 'curto');
    const log = appDb.prepare("SELECT tokens_in, tokens_out FROM wa_agent_log WHERE conversation_id = ? AND action = 'respondeu' ORDER BY id DESC LIMIT 1").get(conv.id);
    assert.equal(log.tokens_in, 1600);
    assert.equal(log.tokens_out, 120);

    // 3) Limite do plano gratuito: cortesia e passagem ao especialista com o motivo
    mode = 'limite';
    await say('5511966002200', 'Olá', 'Lia');
    const conv2 = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511966002200'").get();
    assert.equal(conv2.ai_status, 'humano');
    assert.match(conv2.ai_reason, /Limite de uso/);
    mode = 'ok';

    // 4) IA Vero do painel do lead com o Gemini
    await call('admin', 'PUT', '/api/ia/config', { enabled: true });
    const lead = await call('c1', 'POST', '/api/cadastros', { name: 'Lead IA Gemini', phone1: '11 96600-3300', origin: 'site', relationship: 'lead' });
    const chat = await call('c1', 'POST', `/api/ia/leads/${lead.data.id}/conversa`, { message: 'Qual o próximo passo?' });
    assert.equal(chat.data.engine, 'gemini');
    assert.equal(chat.data.answer, 'Sugestão do Gemini para o lead.');

    // 5) Troca para o Claude a qualquer momento (mesma tela)
    const seen = [];
    assistant.setClientFactory(() => ({ beta: { messages: { create: async (req) => { seen.push(req); return { stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: 'Resposta do Claude.' }] }; } } } }));
    const sw = await call('admin', 'PUT', '/api/whatsapp/agente', { provider: 'claude', model: 'claude-haiku-5-5', api_key: 'sk-ant-teste2' });
    assert.equal(sw.data.ready, true);
    assert.equal(sw.data.llm.provider, 'claude');
    const before = reqs.length;
    await say('5511966004400', 'Oi', 'Rui');
    assert.equal(reqs.length, before, 'o Gemini não é mais chamado');
    assert.equal(seen[0].model, 'claude-haiku-5-5');
    assert.equal(appDb.prepare("SELECT body FROM wa_messages WHERE conversation_id = (SELECT id FROM wa_conversations WHERE peer = '5511966004400') AND direction = 'out'").get().body, 'Resposta do Claude.');
    // E volta para o Gemini
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/agente', { provider: 'gemini' })).data.llm.provider, 'gemini');
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/agente', { provider: 'openai' })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/ia/config', { gemini_model: 'gpt-4' })).status, 400);
  } finally {
    llm.setGeminiFetch(null);
    assistant.setClientFactory(null);
    delete process.env.WA_AGENT_DEBOUNCE_MS;
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false });
    await call('admin', 'PUT', '/api/ia/config', { enabled: false, clear_gemini_key: true, clear_claude_key: true });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Agente de IA em modo de teste (só números autorizados), especialista padrão e endereço do CRM para o webhook', async () => {
  const llm = require('../server/services/llm');
  process.env.WA_AGENT_DEBOUNCE_MS = '0';
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  // Endereço do CRM para o webhook (teste no computador com Docker)
  assert.equal((await call('admin', 'PUT', '/api/whatsapp/lite/config', { webhook_base: 'ftp://x' })).status, 400);
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { webhook_base: 'http://crm.vero.test:3000/' });
  const ov = (await call('admin', 'GET', '/api/whatsapp/lite')).data;
  assert.equal(ov.webhook_base, 'http://crm.vero.test:3000/api/whatsapp/lite/webhook/');
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { webhook_base: '' });
  assert.notEqual((await call('admin', 'GET', '/api/whatsapp/lite')).data.webhook_base, ov.webhook_base, 'vazio volta ao padrão');

  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Central Teste' });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151989203845' });
  const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
  let seq = 0;
  const say = (from, text, pushName) => fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe: false, id: `TM-${++seq}` }, pushName, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } }) }).then((r) => r.json());
  let calls = 0;
  llm.setGeminiFetch(async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Olá! Sou a Vero, assistente virtual.' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }) };
  });
  // Sem roleta automática (o especialista padrão entra quando ninguém é definido pela distribuição)
  const roletaAntes = appDb.prepare("SELECT value FROM settings WHERE key = 'roleta'").get()?.value;
  appDb.prepare("INSERT INTO settings (key, value) VALUES ('roleta', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ mode: 'sequencial', auto: false, participants: [], first_contact_hours: 1 }));
  try {
    const c2 = await userId('c2@t.com');
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/agente', { test_numbers: 'abc' })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/agente', { default_owner_id: 999999 })).status, 400);
    const cfg = await call('admin', 'PUT', '/api/whatsapp/agente', {
      enabled: true, channel: 'lite', instance_id: inst.data.id, provider: 'gemini', gemini_api_key: 'AIza-teste-2',
      test_numbers: '51 99911-2233\n(11) 98877-6655', default_owner_id: c2,
    });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.ready, true);
    assert.equal(cfg.data.test_mode, true);
    assert.ok(cfg.data.users.some((u) => u.id === c2));
    assert.equal(appDb.prepare('SELECT only_known FROM wa_instances WHERE id = ?').get(inst.data.id).only_known, 1, 'modo de teste: números pessoais não entram');
    // Número fora da lista (ex.: um amigo escrevendo para o número pessoal): nada de IA, nada de lead
    const r1 = await say('5521977770000', 'E aí, tudo bem?', 'Amigo');
    assert.ok(!r1.agente);
    assert.equal(calls, 0);
    assert.equal(appDb.prepare("SELECT COUNT(*) AS n FROM wa_conversations WHERE peer = '5521977770000'").get().n, 0, 'conversa pessoal não entra no CRM');
    // Número autorizado (com ou sem o nono dígito): vira lead do especialista padrão e a IA responde
    const r2 = await say('555199112233', 'Oi, vi o anúncio', 'Teste Lead');
    assert.equal(r2.agente, 1, JSON.stringify(r2));
    assert.equal(calls, 1);
    const conv = appDb.prepare("SELECT * FROM wa_conversations WHERE instance_id = ? AND contact_id IS NOT NULL ORDER BY id DESC LIMIT 1").get(inst.data.id);
    assert.ok(conv);
    const lead = appDb.prepare('SELECT owner_id, origin FROM contacts WHERE id = ?').get(conv.contact_id);
    assert.equal(lead.origin, 'whatsapp');
    assert.equal(lead.owner_id, c2, 'sem roleta, o especialista padrão recebe o lead');
    assert.equal(appDb.prepare("SELECT owner_id FROM opportunities WHERE contact_id = ? AND status = 'aberta'").get(conv.contact_id).owner_id, c2);
    // Sem o modo de teste, o número central volta a registrar todos os leads
    await call('admin', 'PUT', '/api/whatsapp/agente', { test_numbers: '' });
    assert.equal(appDb.prepare('SELECT only_known FROM wa_instances WHERE id = ?').get(inst.data.id).only_known, 0);
    await say('5521977770000', 'Agora quero saber de consórcio', 'Novo');
    assert.equal(calls, 2);
  } finally {
    llm.setGeminiFetch(null);
    delete process.env.WA_AGENT_DEBOUNCE_MS;
    if (roletaAntes) appDb.prepare("UPDATE settings SET value = ? WHERE key = 'roleta'").run(roletaAntes);
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false, test_numbers: '', default_owner_id: null });
    await call('admin', 'PUT', '/api/ia/config', { clear_gemini_key: true });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Avisos por WhatsApp: novo lead e R1 agendada para o responsável, pelo número do WhatsApp Lite', async () => {
  // Número que envia: WhatsApp Lite em modo de teste (o envio é registrado como simulado)
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Avisos Vero', only_known: false });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151977770000' });
  const c1 = await userId('c1@t.com');
  const adminId = await userId('admin@t.com');
  appDb.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').run('(51) 98888-0001', c1);
  appDb.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').run('(51) 98888-0009', adminId);
  const logOf = (kind, contactId) => appDb.prepare('SELECT * FROM wa_automation_log WHERE kind = ? AND contact_id = ? ORDER BY id DESC').all(kind, contactId);
  try {
    // Desligado: nada entra na fila
    const off = await call('admin', 'POST', '/api/cadastros', { name: 'Lead Sem Aviso', phone1: '11 91111-2001', origin: 'indicacao', relationship: 'lead', owner_id: c1 });
    assert.equal(logOf('novo_lead', off.data.id).length, 0);
    // Configuração: só o administrador; modelo vazio é recusado
    assert.equal((await call('c1', 'GET', '/api/whatsapp/avisos')).status, 403);
    assert.equal((await call('gestor', 'PUT', '/api/whatsapp/avisos', { enabled: true })).status, 403);
    assert.equal((await call('admin', 'PUT', '/api/whatsapp/avisos', { new_lead: { template: '  ' } })).status, 400);
    const cfg = await call('admin', 'PUT', '/api/whatsapp/avisos', { enabled: true, instance_id: inst.data.id });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.config.skip_self, false, 'por padrão o próprio responsável também recebe');
    assert.equal(cfg.data.config.r1.r2, true, 'R2 também avisa');
    assert.equal(cfg.data.recipients.find((u) => u.id === c1).number, '5551988880001');
    assert.equal(cfg.data.recipients.find((u) => u.id === c1).source, 'WhatsApp comercial');
    assert.match(cfg.data.config.new_lead.template, /NOVO LEAD NO CRM/);
    assert.match(cfg.data.config.r1.template, /NOVA R1 AGENDADA/);
    assert.ok(cfg.data.vars.novo_lead.some(([k]) => k === 'origem_campanha'));
    // Novo lead do líder para o especialista: aviso com nome, origem e campanha, enviado logo depois do cadastro
    const lead = await call('admin', 'POST', '/api/cadastros', { name: 'Paula Aviso', phone1: '11 91111-2002', origin: 'indicacao', campaign: 'Consórcio Imóvel', relationship: 'lead', owner_id: c1 });
    const [n] = logOf('novo_lead', lead.data.id);
    assert.ok(n, 'aviso de novo lead na fila');
    assert.equal(n.user_id, c1);
    assert.equal(n.phone, '5551988880001');
    assert.equal(n.status, 'simulada', n.error || '');
    assert.match(n.body, /🚨 \*NOVO LEAD NO CRM!\*/);
    assert.match(n.body, /\*Nome:\* Paula Aviso/);
    assert.match(n.body, /\*Campanha:\* Consórcio Imóvel/);
    assert.doesNotMatch(n.body, /\{\{/, 'todas as variáveis trocadas');
    // O próprio especialista cadastrando o lead dele: também recebe (padrão); com a opção marcada, fica registrado sem envio
    const own = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Do Proprio', phone1: '11 91111-2003', origin: 'indicacao', relationship: 'lead' });
    assert.equal(logOf('novo_lead', own.data.id)[0].status, 'simulada');
    await call('admin', 'PUT', '/api/whatsapp/avisos', { skip_self: true });
    const own2 = await call('c1', 'POST', '/api/cadastros', { name: 'Lead Do Proprio Dois', phone1: '11 91111-2013', origin: 'indicacao', relationship: 'lead' });
    assert.equal(logOf('novo_lead', own2.data.id)[0].status, 'ignorado');
    await call('admin', 'PUT', '/api/whatsapp/avisos', { skip_self: false });
    // WhatsApp comercial em qualquer formato (+55, 0 + DDD, espaços)
    const { waNumber } = require('../server/services/waautomation');
    assert.equal(waNumber('+55 (51) 98888-0001'), '5551988880001');
    assert.equal(waNumber('051 98888-0001'), '5551988880001');
    assert.equal(waNumber('51 8888-0001'), '555188880001');
    assert.equal(waNumber('123'), null);
    // R1 agendada pelo líder na agenda do especialista: aviso com data, horário e link
    await triage('c1', lead.data.id);
    const start = new Date(Date.now() + 3 * 86400000);
    start.setUTCHours(13, 0, 0, 0);
    const r1 = await call('admin', 'POST', '/api/reunioes/agendar', { kind: 'r1', contact_id: lead.data.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 45 * 60000).toISOString(), assigned_to: c1 });
    assert.equal(r1.status, 200, JSON.stringify(r1.data));
    const [m] = logOf('r1_agendada', lead.data.id);
    assert.ok(m, 'aviso de R1 agendada');
    assert.equal(m.task_id, r1.data.task_id);
    assert.equal(m.status, 'simulada');
    assert.match(m.body, /📅 \*NOVA R1 AGENDADA!\*/);
    assert.match(m.body, /\*Lead:\* Paula Aviso/);
    assert.match(m.body, /\*Horário:\* 10:00 às 10:45/);
    assert.match(m.body, /Link da Call:\* a definir/);
    // Responsável sem WhatsApp no perfil: fica registrado, sem envio
    const g = await userId('gestor@t.com');
    appDb.prepare('UPDATE users SET whatsapp = NULL, phone = NULL WHERE id = ?').run(g);
    const lg = await call('admin', 'POST', '/api/cadastros', { name: 'Lead Do Gestor', phone1: '11 91111-2004', origin: 'indicacao', relationship: 'lead', owner_id: g });
    assert.equal(logOf('novo_lead', lg.data.id)[0].status, 'sem_numero');
    const v = (await call('admin', 'GET', '/api/whatsapp/avisos')).data;
    assert.ok(v.users_without_number.some((u) => u.id === g));
    assert.ok(v.recent.some((r) => r.kind_label === 'R1 agendada' && r.status_label.startsWith('Enviada')));
    // Teste para o próprio WhatsApp, com dados de exemplo
    const t = await call('admin', 'POST', '/api/whatsapp/avisos/teste', { kind: 'r1_agendada' });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    assert.equal(t.data.to, '5551988880009');
    assert.match(t.data.body, /Maria Exemplo/);
    // O aviso que o conector devolve como mensagem enviada não vira conversa de lead
    const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
    const echo = await fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: '5551988880001@s.whatsapp.net', fromMe: true, id: 'AVISO-ECO-1' }, message: { conversation: n.body }, messageTimestamp: Math.floor(Date.now() / 1000) } }) }).then((r) => r.json());
    assert.equal(echo.mensagens, 0);
    assert.equal(appDb.prepare("SELECT COUNT(*) AS n FROM wa_conversations WHERE channel = 'lite' AND peer = '5551988880001'").get().n, 0);
    // Sem número conectado para enviar: fica registrado o motivo
    appDb.prepare("UPDATE wa_instances SET status = 'desconectado'").run();
    const lead2 = await call('admin', 'POST', '/api/cadastros', { name: 'Lead Sem Canal', phone1: '11 91111-2005', origin: 'indicacao', relationship: 'lead', owner_id: c1 });
    const [x] = logOf('novo_lead', lead2.data.id);
    assert.equal(x.status, 'falhou');
    assert.match(x.error, /não está conectado/);
    // Configuração salva na primeira versão (sem avisar o próprio responsável nem a R2): passa a avisar, mantendo os modelos
    appDb.prepare("UPDATE settings SET value = ? WHERE key = 'wa_automations'").run(JSON.stringify({ enabled: true, skip_self: true, r1: { enabled: true, r2: false, template: 'Modelo {{nome_lead}}' } }));
    const mig = (await call('admin', 'GET', '/api/whatsapp/avisos')).data.config;
    assert.equal(mig.skip_self, false);
    assert.equal(mig.r1.r2, true);
    assert.equal(mig.r1.template, 'Modelo {{nome_lead}}');
  } finally {
    await call('admin', 'PUT', '/api/whatsapp/avisos', { enabled: false });
    appDb.prepare("UPDATE wa_instances SET status = 'conectado' WHERE id = ?").run(inst.data.id);
    await call('admin', 'DELETE', `/api/whatsapp/lite/instancias/${inst.data.id}`);
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Central de agendas e tarefas: fila do especialista por urgência e ações que concluem cada item', async () => {
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const c1 = await userId('c1@t.com');
  const inst = await call('c1', 'POST', '/api/whatsapp/lite/instancias', { name: 'WhatsApp Central Teste', only_known: false });
  await call('c1', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151966660000' });
  try {
    const lead = await call('c1', 'POST', '/api/cadastros', { name: 'Fila Teste Silva', phone1: '11 92222-3001', origin: 'indicacao', relationship: 'lead' });
    const H = 3600e3;
    const t1 = await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'ligar', title: 'Ligar para apresentar a simulação', due_at: new Date(Date.now() - 30 * H).toISOString() });
    const t2 = await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'retorno', title: 'Retorno combinado', due_at: new Date(Date.now() - 2 * H).toISOString() });
    const t3 = await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'documentacao', title: 'Pedir documentos', due_at: new Date(Date.now() + 5 * H).toISOString() });
    // Reunião amanhã sem confirmação
    const m = await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'reuniao', title: '[R1] Fila Teste', due_at: new Date(Date.now() + 20 * H).toISOString() });
    appDb.prepare("UPDATE tasks SET meeting_kind = 'r1', ends_at = ?, meeting_url = 'https://meet.google.com/aaa-bbbb-ccc' WHERE id = ?").run(new Date(Date.now() + 21 * H).toISOString(), m.data.id);
    // Escopo: o especialista vê só a fila dele; a equipe toda é da liderança
    assert.equal((await call('c1', 'GET', '/api/central?assigned_to=todos')).status, 403);
    assert.equal((await call('c1', 'GET', `/api/central?assigned_to=${await userId('c2@t.com')}`)).status, 403);
    let d = (await call('c1', 'GET', '/api/central')).data;
    const mine = d.items.filter((i) => i.contact_id === lead.data.id);
    const k = (key) => mine.find((i) => i.key === key);
    assert.equal(k(`task:${t1.data.id}`).category, 'ligacao');
    assert.equal(k(`task:${t3.data.id}`).category, 'tarefa');
    const conf = k(`confirmacao:${m.data.id}`);
    assert.ok(conf, 'reunião a confirmar');
    // Daqui a 20 h é "amanhã" no horário de Brasília, menos de madrugada (antes das 4h ainda é "hoje")
    const dayKey = (x) => x.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const when = dayKey(new Date(Date.now() + 20 * H)) === dayKey(new Date()) ? 'hoje' : 'amanhã';
    assert.match(conf.wa_text, new RegExp(`confirmar a nossa reunião ${when}`));
    assert.match(conf.wa_text, /meet\.google\.com\/aaa-bbbb-ccc/);
    // Ordem: atrasadas primeiro, da mais estourada para a menos; depois as próximas
    const order = d.items.map((i) => i.key);
    assert.ok(order.indexOf(`task:${t1.data.id}`) < order.indexOf(`task:${t2.data.id}`), 'a mais atrasada vem antes');
    assert.ok(order.indexOf(`task:${t2.data.id}`) < order.indexOf(`task:${t3.data.id}`), 'atrasada antes da próxima');
    assert.ok(d.items.every((i, idx) => idx === 0 || !(i.overdue && !d.items[idx - 1].overdue)), 'nenhuma atrasada depois de uma em dia');
    assert.ok(d.kpis.atrasadas >= 2);
    // WhatsApp pronto enviado pela Central: vai pelo número do especialista, fica no histórico e conclui a tarefa
    const sent = await call('c1', 'POST', '/api/central/whatsapp', { contact_id: lead.data.id, body: k(`task:${t1.data.id}`).wa_text, task_id: t1.data.id });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.equal(sent.data.sent, true);
    assert.equal(appDb.prepare('SELECT status FROM tasks WHERE id = ?').get(t1.data.id).status, 'concluida');
    assert.equal(appDb.prepare('SELECT instance_id FROM wa_conversations WHERE id = ?').get(sent.data.conversation_id).instance_id, inst.data.id);
    assert.ok(appDb.prepare("SELECT 1 FROM activities WHERE contact_id = ? AND type = 'mensagem_enviada'").get(lead.data.id), 'no histórico do lead');
    // Pedido de confirmação: o item passa a "aguardando o cliente"; confirmada, vira reunião confirmada
    await call('c1', 'POST', '/api/central/whatsapp', { contact_id: lead.data.id, body: conf.wa_text, confirm_meeting_id: m.data.id });
    d = (await call('c1', 'GET', '/api/central')).data;
    assert.equal(d.items.find((i) => i.key === `confirmacao:${m.data.id}`).waiting, true);
    assert.equal(appDb.prepare('SELECT status FROM tasks WHERE id = ?').get(m.data.id).status, 'pendente', 'a reunião continua pendente');
    await call('c1', 'POST', `/api/reunioes/${m.data.id}/confirmar`, {});
    d = (await call('c1', 'GET', '/api/central')).data;
    assert.ok(d.items.some((i) => i.key === `reuniao:${m.data.id}`));
    // Reunião que já passou: registrar o resultado; não compareceu vira follow-up para remarcar
    appDb.prepare('UPDATE tasks SET due_at = ?, ends_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * H).toISOString(), new Date(Date.now() - 2 * H).toISOString(), m.data.id);
    d = (await call('c1', 'GET', '/api/central')).data;
    assert.equal(d.items.find((i) => i.key === `resultado:${m.data.id}`).overdue, true);
    await call('c1', 'PATCH', `/api/tarefas/${t2.data.id}`, { action: 'concluir', notes: 'feito' });
    await call('c1', 'PATCH', `/api/tarefas/${t3.data.id}`, { action: 'concluir', notes: 'feito' });
    await call('c1', 'POST', `/api/reunioes/${m.data.id}/resultado`, { result: 'nao_compareceu' });
    // As mensagens trocadas antes da reunião (a reunião foi "voltada no tempo" acima) ficam antes dela
    appDb.prepare('UPDATE activities SET occurred_at = ? WHERE contact_id = ?').run(new Date(Date.now() - 5 * H).toISOString(), lead.data.id);
    d = (await call('c1', 'GET', '/api/central')).data;
    const ns = d.items.find((i) => i.key === `follow:${m.data.id}`);
    assert.ok(ns, 'follow-up de quem não compareceu');
    assert.equal(ns.no_show, true);
    assert.match(ns.wa_text, /Vamos remarcar/);
    // Retorno de WhatsApp: mensagem do cliente sem resposta entra na fila; respondida, sai
    const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
    await fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: '5511922223001@s.whatsapp.net', fromMe: false, id: 'FILA-IN-1' }, pushName: 'Fila', message: { conversation: 'Desculpa, tive um imprevisto. Podemos remarcar?' }, messageTimestamp: Math.floor(Date.now() / 1000) + 3 } }) });
    d = (await call('c1', 'GET', '/api/central')).data;
    const w = d.items.find((i) => i.category === 'whatsapp' && i.contact_id === lead.data.id);
    assert.ok(w, 'WhatsApp esperando resposta');
    assert.match(w.detail, /imprevisto/);
    assert.ok(!d.items.some((i) => i.key === `follow:${m.data.id}`), 'o cliente escreveu: o follow-up da reunião sai da fila');
    await call('c1', 'POST', `/api/whatsapp/conversas/${w.conversation_id}/mensagens`, { body: 'Claro! Que tal amanhã às 10h?' });
    d = (await call('c1', 'GET', '/api/central')).data;
    assert.ok(!d.items.some((i) => i.key === w.key), 'respondida, sai da fila');
    // Mensagem pelo WhatsApp do celular (sem número no CRM): registra e conclui
    const t4 = await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'follow_up', title: 'Follow-up', due_at: new Date(Date.now() - H).toISOString() });
    assert.equal((await call('c1', 'POST', '/api/central/feito', { contact_id: lead.data.id, task_id: t4.data.id, notes: 'Mandei pelo celular' })).status, 200);
    assert.equal(appDb.prepare('SELECT status FROM tasks WHERE id = ?').get(t4.data.id).status, 'concluida');
    // Liderança vê a equipe toda
    await call('c1', 'POST', '/api/tarefas', { contact_id: lead.data.id, type: 'ligar', title: 'Ligar de novo', due_at: new Date(Date.now() + H).toISOString() });
    const team = (await call('admin', 'GET', '/api/central?assigned_to=todos')).data;
    assert.equal(team.owners, 'todos');
    assert.ok(team.items.some((i) => i.assigned_to === c1));
  } finally {
    await call('c1', 'DELETE', `/api/whatsapp/lite/instancias/${inst.data.id}`);
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Agente de IA no n8n: token próprio, mensagem repassada pelo n8n, ações do CRM, resposta enviada pelo CRM e as mesmas regras de ligar/desligar', async () => {
  process.env.WA_AGENT_DEBOUNCE_MS = '0';
  process.env.N8N_WAIT_LOCK_MS = '0';
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Central n8n' });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151970000000' });
  const row = appDb.prepare('SELECT instance_key, webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id);
  const c1 = await userId('c1@t.com');
  let seq = 0;
  const evo = (from, text, extra = {}) => ({ event: 'messages.upsert', instance: row.instance_key, data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe: false, id: `N8N-${++seq}`, ...extra }, pushName: 'Paula', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });
  let token = '';
  const n8n = (method, path, body, tk = token) => fetch(`${base}/api/integracoes/n8n${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, data: await r.json() }));
  try {
    // Provedor n8n: sem o token, o agente não fica pronto
    let cfg = await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true, channel: 'lite', instance_id: inst.data.id, provider: 'n8n', default_owner_id: c1, notice_hours: 0, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59' });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
    assert.equal(cfg.data.ready, false);
    assert.equal(cfg.data.reason, 'sem_token_n8n');
    assert.equal(cfg.data.n8n.has_token, false);
    assert.equal((await call('gestor', 'POST', '/api/whatsapp/agente/n8n/token')).status, 403);
    const tk = await call('admin', 'POST', '/api/whatsapp/agente/n8n/token');
    assert.equal(tk.status, 200);
    assert.match(tk.data.token, /^crm_n8n_/);
    token = tk.data.token;
    cfg = await call('admin', 'GET', '/api/whatsapp/agente');
    assert.equal(cfg.data.ready, true);
    assert.equal(cfg.data.llm.provider, 'n8n');
    assert.equal(cfg.data.n8n.has_token, true);
    assert.equal(cfg.data.n8n.hint, `…${token.slice(-4)}`);
    assert.ok(!('n8n_token_hash' in cfg.data.config), 'o hash do token não sai do servidor');
    assert.ok(!JSON.stringify(cfg.data).includes(token));

    // Token: sem ou errado, 401; certo, a conferência mostra o agente
    assert.equal((await n8n('GET', '/status', null, '')).status, 401);
    assert.equal((await n8n('GET', '/status', null, 'crm_n8n_errado')).status, 401);
    const st = await n8n('GET', '/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.agente.provedor, 'n8n');
    assert.equal(st.data.agente.pronto, true);
    assert.equal(st.data.agente.numero_central.conectado, true);
    assert.ok((await call('admin', 'GET', '/api/whatsapp/agente')).data.n8n.last_call_at, 'último contato do n8n registrado');

    // O aviso do próprio CRM chega: registra a mensagem, mas quem responde é o n8n (o agente do CRM não entra)
    const m1 = evo('5511932170001', 'Oi, quero saber do consórcio de imóvel');
    const hook = await fetch(`${base}/api/whatsapp/lite/webhook/${row.webhook_token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m1) }).then((r) => r.json());
    assert.equal(hook.mensagens, 1);
    assert.ok(!hook.agente);
    // Eventos que não são mensagem e números que o CRM não conhece
    assert.equal((await n8n('POST', '/mensagem', { event: 'messages.update', instance: row.instance_key, data: {} })).data.motivo, 'evento_ignorado');
    assert.equal((await n8n('POST', '/mensagem', { ...m1, instance: 'outro' })).data.motivo, 'numero_desconhecido');
    // O n8n repassa a mesma mensagem: não duplica e a IA atende
    const t1 = await n8n('POST', '/mensagem', m1);
    assert.equal(t1.status, 200, JSON.stringify(t1.data));
    assert.equal(t1.data.atender, true, JSON.stringify(t1.data));
    assert.equal(t1.data.registradas, 0, 'já tinha chegado pelo aviso do CRM');
    const convId = t1.data.conversa_id;
    assert.equal(appDb.prepare('SELECT COUNT(*) AS n FROM wa_messages WHERE conversation_id = ?').get(convId).n, 1);
    assert.match(t1.data.mensagem, /consórcio de imóvel/);
    assert.match(t1.data.sistema, /salvar_triagem/);
    assert.match(t1.data.sistema, /base_de_conhecimento/);
    assert.match(t1.data.sistema, /Dados do lead no CRM/);
    // Roteiro de qualificação: a IA conduz etapa por etapa e sabe o que falta na triagem
    assert.match(t1.data.sistema, /Roteiro de qualificação/);
    assert.match(t1.data.sistema, /Nunca responda só agradecendo/);
    assert.match(t1.data.sistema, /"faltam_na_triagem":\["interesse","dor","impacto","decisor","faixa_investimento","faixa_renda"\]/);
    assert.match(t1.data.sistema, /"proximo_passo":"Triagem: perguntar interesse em seguir \(faltam 6 de 6\)\."/);
    assert.ok(t1.data.turno);
    assert.match(t1.data.urls.acao, /\/api\/integracoes\/n8n\/acao$/);
    let w = appDb.prepare('SELECT * FROM wa_conversations WHERE id = ?').get(convId);
    assert.ok(w.contact_id, 'número novo vira lead');
    assert.equal(w.ai_status, 'ativa');
    assert.equal(appDb.prepare('SELECT origin FROM contacts WHERE id = ?').get(w.contact_id).origin, 'whatsapp');

    // Outra mensagem durante o atendimento: a conversa está ocupada (uma resposta por vez)
    const busy = await n8n('POST', '/mensagem', evo('5511932170001', 'Moro em Porto Alegre'));
    assert.equal(busy.data.atender, false);
    assert.equal(busy.data.motivo, 'ocupada');
    assert.equal(busy.data.registradas, 1, 'a mensagem fica registrada mesmo assim');

    // Ações: turno errado é recusado; triagem e horários pelo CRM
    assert.equal((await n8n('POST', '/acao/salvar_triagem', { conversa_id: convId, turno: 'x', dados: {} })).status, 409);
    assert.equal((await n8n('POST', '/acao/apagar_tudo', { conversa_id: convId, turno: t1.data.turno })).status, 400);
    const tri = await n8n('POST', '/acao/salvar_triagem', { conversa_id: convId, turno: t1.data.turno, dados: JSON.stringify({ interesse: 'sim', dor: 'sim', dor_descricao: 'comprar o primeiro apartamento', impacto: 'curto', decisor: 'sim', faixa_investimento: '1000_2000', faixa_renda: '10k_20k' }) });
    assert.equal(tri.status, 200, JSON.stringify(tri.data));
    assert.equal(tri.data.salvo, true);
    assert.equal(tri.data.triagem_concluida, true, JSON.stringify(tri.data));
    const hrs = await n8n('POST', '/acao/horarios_r1', { conversa_id: convId, turno: t1.data.turno });
    assert.ok(hrs.data.horarios?.length, JSON.stringify(hrs.data));
    // Resposta: o CRM envia pelo WhatsApp e registra como mensagem da IA
    const rep = await n8n('POST', '/responder', { conversa_id: convId, turno: t1.data.turno, texto: `Tenho ${hrs.data.horarios[0].rotulo}. Pode ser?`, tokens_entrada: 1200, tokens_saida: 40 });
    assert.equal(rep.status, 200, JSON.stringify(rep.data));
    assert.equal(rep.data.enviado, true);
    const out = appDb.prepare("SELECT * FROM wa_messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").get(convId);
    assert.equal(out.ai, 1);
    assert.match(out.body, /Pode ser\?/);
    w = appDb.prepare('SELECT * FROM wa_conversations WHERE id = ?').get(convId);
    assert.equal(w.ai_lock_at, null, 'trava liberada');
    assert.equal(w.ai_status, 'ativa', 'a resposta da IA não conta como resposta de uma pessoa');
    assert.equal((await n8n('POST', '/responder', { conversa_id: convId, turno: t1.data.turno, texto: 'de novo' })).status, 409, 'turno encerrado');
    // A mensagem que ficou "ocupada" é atendida quando chega a próxima; o aviso repetido não gera outra resposta
    const t2 = await n8n('POST', '/mensagem', evo('5511932170001', 'Pode ser sim, no primeiro horário'));
    assert.equal(t2.data.atender, true);
    assert.match(t2.data.sistema, /"faltam_na_triagem":\[\]/, 'triagem completa');
    assert.match(t2.data.sistema, /"proximo_passo":"Triagem completa: avaliar o fit/);
    assert.match(t2.data.mensagem, /primeiro horário/);
    assert.match(t2.data.sistema, /Tenho .* Pode ser\?/, 'o histórico traz a resposta anterior da IA');
    const ag = await n8n('POST', '/acao/agendar_r1', { conversa_id: convId, turno: t2.data.turno, dados: { inicio: hrs.data.horarios[0].inicio, email: 'paula@exemplo.com' } });
    assert.equal(ag.data.agendado, true, JSON.stringify(ag.data));
    assert.equal(appDb.prepare('SELECT ai_status FROM wa_conversations WHERE id = ?').get(convId).ai_status, 'humano', 'R1 agendada: a conversa passa ao especialista');
    const rep2 = await n8n('POST', '/responder', { conversa_id: convId, turno: t2.data.turno, texto: `Prontinho! R1 marcada para ${ag.data.quando}.` });
    assert.equal(rep2.data.enviado, true, 'a confirmação ainda sai');
    assert.equal(appDb.prepare("SELECT COUNT(*) AS n FROM tasks WHERE contact_id = ? AND type = 'reuniao'").get(w.contact_id).n, 1);
    const again = await n8n('POST', '/mensagem', evo('5511932170001', 'Obrigada!'));
    assert.equal(again.data.atender, false);
    assert.equal(again.data.motivo, 'com_especialista');

    // Devolver para a IA e o especialista responder pelo CRM: a IA para (mesma regra do agente do CRM)
    assert.equal((await call('admin', 'POST', `/api/whatsapp/conversas/${convId}/ia`, { acao: 'devolver' })).status, 200);
    const t3 = await n8n('POST', '/mensagem', evo('5511932170001', 'Tenho mais uma dúvida'));
    assert.equal(t3.data.atender, true);
    await n8n('POST', '/responder', { conversa_id: convId, turno: t3.data.turno, texto: 'Claro, pode perguntar!' });
    await call('admin', 'POST', `/api/whatsapp/conversas/${convId}/mensagens`, { body: 'Oi Paula, aqui é da equipe.' });
    assert.equal(appDb.prepare('SELECT ai_status FROM wa_conversations WHERE id = ?').get(convId).ai_status, 'pausada');
    assert.equal((await n8n('POST', '/mensagem', evo('5511932170001', 'Oi'))).data.motivo, 'com_especialista');

    // Falha no n8n (modelo fora do ar): o CRM manda a mensagem padrão e passa ao especialista
    const t4 = await n8n('POST', '/mensagem', evo('5511932170002', 'Bom dia'));
    assert.equal(t4.data.atender, true, JSON.stringify(t4.data));
    const err = await n8n('POST', '/responder', { conversa_id: t4.data.conversa_id, turno: t4.data.turno, erro: 'Gemini: 429' });
    assert.equal(err.data.enviado, true);
    assert.equal(appDb.prepare('SELECT ai_status FROM wa_conversations WHERE id = ?').get(t4.data.conversa_id).ai_status, 'humano');
    assert.match(appDb.prepare("SELECT body FROM wa_messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").get(t4.data.conversa_id).body, /especialista/);
    assert.ok(appDb.prepare("SELECT 1 FROM wa_agent_log WHERE conversation_id = ? AND action = 'erro'").get(t4.data.conversa_id));
    // A tela do agente mostra a falha das últimas 24 horas (o lead recebeu só a mensagem de cortesia)
    const lastErr = (await call('admin', 'GET', '/api/whatsapp/agente')).data.last_error;
    assert.ok(lastErr && lastErr.count >= 1);
    assert.match(lastErr.detail, /Gemini: 429/);

    // Devolver para a IA com a mensagem do lead sem resposta (a cortesia não conta): o n8n retoma e a IA responde
    const conv4 = t4.data.conversa_id;
    const give = await call('admin', 'POST', `/api/whatsapp/conversas/${conv4}/ia`, { acao: 'devolver' });
    assert.equal(give.status, 200, JSON.stringify(give.data));
    assert.equal(give.data.retomada, 'n8n');
    assert.equal(give.data.pendentes, 1);
    assert.equal((await n8n('GET', '/pendentes')).data.pendentes, 1);
    const rt = await n8n('POST', '/retomar', {});
    assert.equal(rt.data.atender, true, JSON.stringify(rt.data));
    assert.equal(rt.data.conversa_id, conv4);
    assert.match(rt.data.mensagem, /Bom dia/, 'a mensagem que ficou sem resposta');
    assert.match(rt.data.sistema, /Retomada: o especialista devolveu/);
    assert.doesNotMatch(rt.data.sistema, /Obrigada pela mensagem! Um especialista/, 'a cortesia não entra no histórico');
    assert.equal((await n8n('POST', '/responder', { conversa_id: conv4, turno: rt.data.turno, texto: 'Desculpe a demora! Me conta: o que você quer conquistar?' })).data.enviado, true);
    assert.equal((await n8n('GET', '/pendentes')).data.pendentes, 0);
    assert.equal((await n8n('POST', '/retomar', {})).data.motivo, 'nada_pendente');
    // Sem mensagem pendente (a última é a resposta da IA), devolver não agenda retomada
    await call('admin', 'POST', `/api/whatsapp/conversas/${conv4}/ia`, { acao: 'assumir' });
    const give2 = await call('admin', 'POST', `/api/whatsapp/conversas/${conv4}/ia`, { acao: 'devolver' });
    assert.equal(give2.data.retomada, null);
    assert.equal((await n8n('GET', '/pendentes')).data.pendentes, 0);

    // Modo de teste e IA desligada: o n8n não responde
    await call('admin', 'PUT', '/api/whatsapp/agente', { test_numbers: '51 99999-0000' });
    // (número fora da lista nem entra no CRM: o número central só registra os autorizados)
    assert.equal((await n8n('POST', '/mensagem', evo('5511932170003', 'Olá'))).data.motivo, 'mensagem_ignorada');
    assert.equal((await n8n('POST', '/mensagem', evo('5511932170002', 'Olá de novo'))).data.motivo, 'modo_de_teste', 'conversa que já existe, fora da lista');
    await call('admin', 'PUT', '/api/whatsapp/agente', { test_numbers: '', enabled: false });
    assert.equal((await n8n('POST', '/mensagem', evo('5511932170001', 'Olá?'))).data.motivo, 'ia_desligada');
    assert.ok(appDb.prepare("SELECT 1 FROM wa_messages WHERE body = 'Olá?'").get(), 'desligada, a mensagem chega ao CRM pelo n8n do mesmo jeito');

    // Base de conhecimento: a base da IA do CRM e, se ligado, as transcrições das R1 sem dados pessoais
    appDb.prepare("INSERT INTO ai_knowledge (kind, title, content, active, created_at, updated_at) VALUES ('objecao', 'Demora da contemplação', 'Explique o lance e o planejamento.', 1, ?, ?)").run(new Date().toISOString(), new Date().toISOString());
    let kb = await n8n('GET', '/conhecimento');
    assert.equal(kb.status, 200);
    assert.ok(kb.data.documentos.some((d) => /Demora da contemplação/.test(d.texto)));
    assert.ok(kb.data.documentos.some((d) => d.id === 'crm-fit'));
    assert.equal(kb.data.transcricoes, 0);
    const opp = appDb.prepare("SELECT id FROM opportunities WHERE contact_id = ? ORDER BY id DESC LIMIT 1").get(w.contact_id).id;
    appDb.prepare('INSERT INTO r1_transcripts (opportunity_id, filename, content, created_at) VALUES (?, ?, ?, ?)').run(opp, 'r1.txt', 'Especialista: Paula, seu e-mail é paula@exemplo.com e o celular (11) 95555-0001? Cliente: sim, CPF 123.456.789-09. Quero lance embutido.', new Date().toISOString());
    await call('admin', 'PUT', '/api/whatsapp/agente', { n8n_transcripts: true });
    kb = await n8n('GET', '/conhecimento');
    assert.ok(kb.data.transcricoes >= 1);
    const tr = kb.data.documentos.find((d) => d.tipo === 'transcricao_r1' && /lance embutido/.test(d.texto)).texto;
    assert.match(tr, /lance embutido/);
    assert.doesNotMatch(tr, /Paula|paula@|95555|123\.456/);
  } finally {
    delete process.env.WA_AGENT_DEBOUNCE_MS;
    delete process.env.N8N_WAIT_LOCK_MS;
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false, provider: 'gemini', test_numbers: '', default_owner_id: null, n8n_transcripts: false });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Devolver para a IA: o agente do CRM lê o histórico e responde na hora a mensagem que ficou sem resposta (a cortesia não conta)', async () => {
  const llm = require('../server/services/llm');
  process.env.WA_AGENT_DEBOUNCE_MS = '0';
  await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
  const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Central Retomada' });
  await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5151960001111' });
  const token = appDb.prepare('SELECT webhook_token FROM wa_instances WHERE id = ?').get(inst.data.id).webhook_token;
  const c1 = await userId('c1@t.com');
  let seq = 0;
  const say = (text) => fetch(`${base}/api/whatsapp/lite/webhook/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'messages.upsert', data: { key: { remoteJid: '5511931110001@s.whatsapp.net', fromMe: false, id: `RT-${++seq}` }, pushName: 'Renata', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } }) }).then((r) => r.json());
  let fail = true;
  const seen = [];
  llm.setGeminiFetch(async (url, init) => {
    seen.push(JSON.parse(init.body));
    if (fail) return { ok: false, status: 403, json: async () => ({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Generative Language API has not been used in project 1' } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Oi, Renata! Desculpe a demora. Me conta: o que você quer conquistar com o consórcio?' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }) };
  });
  try {
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: true, channel: 'lite', instance_id: inst.data.id, provider: 'gemini', gemini_api_key: 'AIza-teste-retomada', default_owner_id: c1, test_numbers: '' });
    // A IA falha: o lead recebe a cortesia e a conversa vai para o especialista
    await say('Oi, quero saber do consórcio de carro');
    const conv = appDb.prepare("SELECT * FROM wa_conversations WHERE peer = '5511931110001'").get();
    assert.equal(conv.ai_status, 'humano');
    const last = () => appDb.prepare("SELECT body, ai FROM wa_messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").get(conv.id);
    assert.match(last().body, /Obrigada pela mensagem/);
    // Chave trocada; o especialista devolve: a IA responde na hora, lendo o histórico sem a cortesia
    fail = false;
    seen.length = 0;
    const r = await call('admin', 'POST', `/api/whatsapp/conversas/${conv.id}/ia`, { acao: 'devolver' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.retomada, 'crm');
    assert.equal(r.data.respondeu, true);
    assert.equal(r.data.ai_status, 'ativa');
    assert.match(last().body, /Desculpe a demora/);
    assert.equal(last().ai, 1);
    const sent = JSON.stringify(seen[0].contents);
    assert.match(sent, /consórcio de carro/);
    assert.doesNotMatch(sent, /Obrigada pela mensagem/, 'a cortesia não vai para a IA');
    // Devolver de novo sem nada pendente: não chama a IA
    await call('admin', 'POST', `/api/whatsapp/conversas/${conv.id}/ia`, { acao: 'assumir' });
    const n = seen.length;
    const r2 = await call('admin', 'POST', `/api/whatsapp/conversas/${conv.id}/ia`, { acao: 'devolver' });
    assert.equal(r2.data.retomada, null);
    assert.equal(seen.length, n);
  } finally {
    llm.setGeminiFetch(null);
    delete process.env.WA_AGENT_DEBOUNCE_MS;
    await call('admin', 'PUT', '/api/whatsapp/agente', { enabled: false, default_owner_id: null });
    await call('admin', 'PUT', '/api/ia/config', { clear_gemini_key: true });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
  }
});

test('Tela Consórcios: plano em blocos, filtros e ordenação, listas de seleção, administradora (assembleia e documentos) e simulador com todos os dados do plano', async () => {
  // Listas de seleção: só as opções pedidas; as antigas ficam inativas (continuam válidas nos registros antigos)
  const meta = (await call('admin', 'GET', '/api/meta')).data;
  const act = (l) => meta.options[l].filter((o) => o.active).map((o) => o.label);
  assert.deepEqual(act('estrategia'), ['Aquisição', 'Alavancagem patrimonial', 'Alavancagem financeira', 'Investimento']);
  assert.deepEqual(act('tipo_contemplacao'), ['Sorteio', 'Lance embutido', 'Lance fixo', 'Lance livre', 'Lance fidelidade', 'Lance retido/troca']);
  assert.deepEqual(act('modalidade_pagamento'), ['Integral', 'Redutor 50%', 'Redutor 25%']);
  assert.deepEqual(act('categoria_credito'), ['Imóvel', 'Veículo', 'Serviços']);
  assert.ok(meta.options.estrategia.some((o) => o.value === 'planejamento' && !o.active));
  assert.ok(meta.options.indice_reajuste.some((o) => o.value === 'pre_fixado' && o.active));
  const integral = meta.options.modalidade_pagamento.find((o) => o.value === 'parcela_integral');
  assert.equal((await call('admin', 'POST', '/api/opcoes', { id: integral.id, list: 'modalidade_pagamento', label: 'Integral', active: false })).status, 400, 'Integral não pode ser desativada');

  // Administradora: assembleia e limite de subida
  const adm = await call('admin', 'POST', '/api/administradoras', { name: 'Porto Teste', assembly_day: 20, deadline_day: 15 });
  assert.equal(adm.status, 200, JSON.stringify(adm.data));
  assert.equal((await call('admin', 'POST', '/api/administradoras', { id: adm.data.id, assembly_day: 32 })).status, 400);
  assert.equal((await call('c1', 'GET', '/api/administradoras')).data.find((a) => a.id === adm.data.id).assembly_day, 20);
  // Documentos da administradora: só o administrador
  const doc = await call('admin', 'POST', `/api/administradoras/${adm.data.id}/arquivos`, { filename: 'contrato.pdf', content_base64: PDF, doc_type: 'contrato', title: 'Contrato 2026' });
  assert.equal(doc.status, 200, JSON.stringify(doc.data));
  assert.equal((await call('admin', 'POST', `/api/administradoras/${adm.data.id}/arquivos`, { filename: 'virus.exe', content_base64: PDF })).status, 400);
  assert.equal((await call('admin', 'POST', `/api/administradoras/${adm.data.id}/arquivos`, { filename: 'email.eml', content_base64: PDF, doc_type: 'remuneracao' })).status, 200);
  assert.equal((await call('c1', 'GET', `/api/administradoras/${adm.data.id}/arquivos`)).status, 403);
  let docs = (await call('admin', 'GET', `/api/administradoras/${adm.data.id}/arquivos`)).data;
  assert.equal(docs.length, 2);
  assert.ok(docs.some((d) => d.doc_type_label === 'Contrato' && d.title === 'Contrato 2026'));
  assert.equal((await call('admin', 'GET', '/api/administradoras')).data.find((a) => a.id === adm.data.id).files, 2);
  const dl = await call('admin', 'GET', `/api/administradoras/arquivos/${doc.data.id}`);
  assert.equal(dl.status, 200);
  assert.match(String(dl.data), /%PDF/);
  assert.equal((await call('c1', 'GET', `/api/administradoras/arquivos/${doc.data.id}`)).status, 403);
  assert.equal((await call('admin', 'POST', `/api/administradoras/arquivos/${doc.data.id}/remover`)).status, 200);
  docs = (await call('admin', 'GET', `/api/administradoras/${adm.data.id}/arquivos`)).data;
  assert.equal(docs.length, 1);

  // Plano em blocos: grupo, tipo de pessoa, comitê, novo/andamento, reajuste (modelo e %), modalidades, lances e fidelidade
  const cond = { administrator_id: adm.data.id, category: 'imovel', admin_fee_pct: 17, reserve_fund_pct: 1, term_months: 200, credit_min: 100000, credit_max: 300000, credit_step: 10000 };
  const p1 = await call('admin', 'POST', '/api/planos', {
    ...cond, name: 'Porto Imóvel 200', plan_code: 'PS1', group_code: '1234', person_type: 'PF', committee: true, group_status: 'novo',
    insurance_pct: 0.038, adhesion: true, adhesion_pct: 1, adhesion_months: 3, readjustment_index: 'pre_fixado', readjustment_rate: 4,
    installment_modes: ['parcela_integral', 'redutor_50'], reducer_other_pct: 30, reducer_base: 'credito', bid_base: 'credito_taxas',
    embedded_bid: true, embedded_bid_pct: 25, fixed_bid: true, fixed_bid_pct: 40, fidelity_bid: true, fidelity_pct: 30, fidelity_month: 6, deadline_day: 10,
    notes: 'Grupo com assembleia antecipada.',
  });
  assert.equal(p1.status, 200, JSON.stringify(p1.data));
  const bad = async (b, re) => {
    const r = await call('admin', 'POST', '/api/planos', { ...cond, name: 'Plano inválido', ...b });
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.match(r.data.error, re);
  };
  await bad({ person_type: 'PX' }, /Tipo de pessoa/);
  await bad({ group_status: 'velho' }, /novo/);
  await bad({ readjustment_index: 'pre_fixado' }, /pré-fixado/i);
  await bad({ readjustment_index: 'inexistente' }, /Índice/);
  await bad({ fidelity_bid: true, fidelity_pct: 30 }, /mês/);
  await bad({ fidelity_bid: true, fidelity_pct: 30, fidelity_month: 300 }, /prazo/);
  await bad({ installment_modes: ['nada'] }, /Modalidade/);
  await bad({ reducer_other_pct: 100 }, /exceção/);
  await bad({ bid_base: 'tudo' }, /Base do lance/);
  await bad({ assembly_day: 0 }, /assembleia/);
  // Índice antigo "Pré-fixado 5%" vira o modelo Pré-fixado + 5% ao ano
  const p2 = await call('admin', 'POST', '/api/planos', { ...cond, name: 'Porto Veículo', plan_code: 'PS2', category: 'veiculo', credit_min: 50000, credit_max: 150000, credit_step: 5000, term_months: 100, readjustment_index: 'pre5', group_status: 'andamento' });
  assert.equal(p2.status, 200, JSON.stringify(p2.data));
  const all = (await call('c1', 'GET', `/api/planos?administrator_id=${adm.data.id}`)).data;
  const ps1 = all.find((p) => p.id === p1.data.id);
  const ps2 = all.find((p) => p.id === p2.data.id);
  assert.equal(ps2.readjustment_index, 'pre_fixado');
  assert.equal(ps2.readjustment_rate, 5);
  assert.equal(ps2.index_label, 'Pré-fixado 5% a.a.');
  assert.equal(ps2.person_type, 'ambas');
  assert.equal(ps1.index_label, 'Pré-fixado 4% a.a.');
  assert.equal(ps1.person_type_label, 'Pessoa física');
  assert.equal(ps1.committee, 1);
  assert.equal(ps1.group_status_label, 'Novo (em formação)');
  assert.deepEqual(ps1.installment_modes, ['parcela_integral', 'redutor_50']);
  assert.deepEqual(ps1.modes.map((m) => m.label), ['Integral', 'Redutor 50%', 'Redutor 30% (exceção)']);
  assert.equal(ps1.assembly_day_effective, 20, 'assembleia: padrão da administradora');
  assert.equal(ps1.deadline_day_effective, 10, 'limite de subida: o do plano');
  assert.match(ps1.next_assembly, /^\d{4}-\d{2}-20$/);
  // Filtros e ordenação da lista
  const q = async (qs) => (await call('c1', 'GET', `/api/planos?administrator_id=${adm.data.id}&${qs}`)).data.map((p) => p.plan_code);
  assert.deepEqual(await q('committee=1'), ['PS1']);
  assert.deepEqual(await q('committee=0'), ['PS2']);
  assert.deepEqual(await q('group_status=andamento'), ['PS2']);
  assert.deepEqual(await q('category=imovel'), ['PS1']);
  assert.deepEqual(await q('credit_from=200000&credit_to=250000'), ['PS1']);
  assert.deepEqual(await q('credit_to=60000'), ['PS2']);
  assert.deepEqual(await q('person_type=PJ'), ['PS2']);
  assert.deepEqual(await q('q=1234'), ['PS1']);
  assert.deepEqual(await q('sort=credito_min&dir=asc'), ['PS2', 'PS1']);
  assert.deepEqual(await q('sort=prazo&dir=desc'), ['PS1', 'PS2']);
  assert.deepEqual(await q('sort=novo'), ['PS1', 'PS2']);
  assert.deepEqual(await q('sort=codigo&dir=desc'), ['PS2', 'PS1']);

  // Simulador: todos os dados do plano + estratégias do CRM
  const sp = (await call('c1', 'GET', '/api/simulador/planos')).data;
  assert.deepEqual(sp.estrategias.map((e) => e.valor), ['aquisicao', 'alavancagem', 'alavancagem_financeira', 'investimento']);
  const s1 = sp.planos.find((p) => p.id === String(p1.data.id));
  assert.equal(s1.indice, 'pre');
  assert.equal(s1.indiceTaxa, 4);
  assert.deepEqual(s1.modalidades.map((m) => m.codigo), ['integral', 'r50', 'outro']);
  assert.equal(s1.modalidades[2].pct, 30);
  assert.deepEqual(s1.fidelidade, { mes: 6, pct: 30 });
  assert.equal(s1.baseLance, 'credito_taxas');
  assert.equal(s1.redutorBase, 'credito');
  assert.equal(s1.seguro, 0.038);
  assert.equal(s1.tipoPessoa, 'PF');
  assert.equal(s1.comite, true);
  assert.equal(s1.grupo, '1234');
  assert.equal(s1.assembleia, 20);
  assert.equal(s1.limiteSubida, 10);
  assert.equal(s1.creditoMaximo, 300000);
  assert.equal(s1.incremento, 10000);
  assert.equal(s1.aceitaEmbutido, true);
  assert.equal(s1.observacoes, 'Grupo com assembleia antecipada.');
  assert.equal(sp.administradoras.find((a) => a.id === adm.data.id).assembleia, 20);

  // Proposta: plano só PF recusa cliente PJ
  const pj = await call('c1', 'POST', '/api/cadastros', { kind: 'PJ', name: 'Empresa Planos Ltda', phone1: '11 93827-7711', origin: 'indicacao', relationship: 'lead' });
  assert.equal(pj.status, 200, JSON.stringify(pj.data));
  const pjOpp = (await call('c1', 'GET', `/api/cadastros/${pj.data.id}`)).data.opportunities[0];
  const refused = await call('c1', 'POST', '/api/propostas', { opportunity_id: pjOpp.id, product_id: p1.data.id, credit_value: 200000 });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /só para pessoa física/);
  // Simulador → proposta: estratégia, redutor da lista (50%) ou de exceção (30%) e reajuste do plano
  const pf = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Porto', phone1: '11 93827-7722', origin: 'indicacao', relationship: 'lead' });
  const send = async (b) => {
    const r = await fetch(`${base}/api/publico/simulador/proposta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    return { status: r.status, data: await r.json() };
  };
  const start = async () => {
    const st = await call('c1', 'POST', '/api/propostas/iniciar', { contact_id: pf.data.id });
    assert.equal(st.status, 200, JSON.stringify(st.data));
    return { code: st.data.code, token: new URLSearchParams(new URL(st.data.url, 'http://x').hash.slice(1)).get('crm_token') };
  };
  let st = await start();
  let r = await send({ token: st.token, plano_id: String(p1.data.id), administradora: 'Porto Teste', credito: 200000, prazo: 200, parcela_inicial: 600, modalidade: 'r50', redutor_pct: 50, estrategia: 'alavancagem_financeira', indice: 'pre', indice_taxa: 4 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let pr = appDb.prepare('SELECT * FROM proposals WHERE code = ?').get(st.code);
  assert.equal(pr.payment_modality, 'redutor_50');
  assert.equal(pr.reducer_pct, 50);
  assert.equal(pr.strategy, 'alavancagem_financeira');
  assert.equal(pr.readjustment_index, 'pre_fixado');
  assert.equal(pr.readjustment_rate, 4);
  assert.equal(pr.admin_fee_pct, 17);
  // Fora da faixa do plano: recusa
  st = await start();
  r = await send({ token: st.token, plano_id: String(p1.data.id), credito: 205000, prazo: 200, modalidade: 'integral' });
  assert.equal(r.status, 400);
  r = await send({ token: st.token, plano_id: String(p1.data.id), credito: 210000, prazo: 200, modalidade: 'outro', redutor_pct: 30, estrategia: 'nao_existe' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  pr = appDb.prepare('SELECT * FROM proposals WHERE code = ?').get(st.code);
  assert.equal(pr.payment_modality, 'parcela_reduzida');
  assert.equal(pr.reducer_pct, 30);
  assert.equal(pr.strategy, null, 'estratégia fora da lista é ignorada');
  // Integral zera o redutor
  const upd = await call('c1', 'PATCH', `/api/propostas/${pr.id}`, { payment_modality: 'parcela_integral' });
  assert.equal(upd.status, 200, JSON.stringify(upd.data));
  assert.equal(appDb.prepare('SELECT reducer_pct FROM proposals WHERE id = ?').get(pr.id).reducer_pct, null);
  // "Redutor 25%" da lista preenche o % sozinho
  assert.equal((await call('c1', 'PATCH', `/api/propostas/${pr.id}`, { payment_modality: 'redutor_25' })).status, 200);
  assert.equal(appDb.prepare('SELECT reducer_pct FROM proposals WHERE id = ?').get(pr.id).reducer_pct, 25);
});

test('Tela Pós-venda: resumo da proposta na ficha, estratégia por cota com recibo, NPS por pilares com alerta e e-mail, inadimplência, indicações e topo', async () => {
  // Ficha: resumo da proposta aceita (estratégia, tipo de pessoa, segmento, crédito, prazo, redutor e seguro)
  const plan = await ensurePlan();
  const pc = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Resumo Proposta', phone1: '11 93111-2209', origin: 'site', relationship: 'lead' });
  const popp = (await call('c1', 'GET', `/api/cadastros/${pc.data.id}`)).data.opportunities[0];
  const prop = await call('c1', 'POST', '/api/propostas', { opportunity_id: popp.id, product_id: plan.id, credit_value: 200000, term_months: 200, payment_modality: 'redutor_50', insurance_pct: 0.038, strategy: 'alavancagem_financeira' });
  assert.equal(prop.status, 200, JSON.stringify(prop.data));
  const plink = (await call('c1', 'POST', `/api/propostas/${prop.data.id}/link`, {})).data;
  const adv = await fetch(`${base}/api/publico/proposta/avancar`, { method: 'POST', body: JSON.stringify({ token: plink.token }) }).then((r) => r.json());
  assert.equal(adv.accepted, true, JSON.stringify(adv));
  const ftoken = adv.ficha.split('/ficha/')[1];
  const fkey = await fichaKey(ftoken, '11 93111-2209');
  const fs = (await call(null, 'GET', `/api/publico/ficha?token=${ftoken}`, undefined, { 'X-Ficha-Key': fkey })).data.proposal;
  assert.equal(fs.strategy, 'Alavancagem financeira');
  assert.equal(fs.person_type, 'Pessoa física');
  assert.equal(fs.segment, 'Imóvel');
  assert.equal(fs.credit_value, 200000);
  assert.equal(fs.term_months, 200);
  assert.equal(fs.reducer, 'Redutor 50%');
  assert.match(fs.insurance, /^Sim/);

  // Cliente vendido; o responsável pós-venda (outra pessoa) passa a enxergar as cotas dele
  const c = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Pilares', phone1: '11 93111-2201' });
  await completeForSale(c.data.id);
  const opp = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.opportunities[0];
  await sellViaFlow('c1', opp.id, 250000, { group_code: 'G77', quota_code: '321' });
  const k = (await call('c1', 'GET', `/api/cadastros/${c.data.id}`)).data.contracts[0];
  assert.ok(!(await call('c2', 'GET', '/api/pos-venda/lances')).data.rows.some((r) => r.id === k.id));
  const c2id = await userId('c2@t.com');
  assert.equal((await call('admin', 'POST', `/api/pos-venda/${c.data.id}/responsavel`, { user_id: c2id })).status, 200);
  const bb = (await call('c2', 'GET', '/api/pos-venda/lances')).data;
  const cota = bb.rows.find((r) => r.id === k.id);
  assert.ok(cota, 'responsável pós-venda vê as cotas do cliente');
  assert.equal(cota.group_code, 'G77');
  assert.equal(cota.postsale_name, 'Cons 2');
  assert.deepEqual(bb.types.map((t) => t.value), ['embutido', 'fixo', 'livre', 'fidelidade', 'retido']);

  // Estratégia de contemplação da cota: vai ofertar, FGTS, tipo, % de embutido, recibo (PDF) e observação; histórico numerado
  assert.equal((await call('c2', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'xpto' })).status, 400);
  assert.equal((await call('c2', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, bid_type: 'embutido', embedded_pct: 130 })).status, 400);
  const st = await call('c2', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: true, use_fgts: true, bid_type: 'fidelidade', embedded_pct: 30, notes: 'Ofertar na assembleia de março', receipt: { filename: 'recibo-lance.pdf', content_base64: PDF } });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  assert.ok(st.data.attachment_id);
  assert.equal((await call('c2', 'POST', `/api/contratos/${k.id}/estrategia-lance`, { will_bid: false, notes: 'Cliente prefere aguardar o sorteio' })).status, 200);
  const hist = (await call('c2', 'GET', `/api/pos-venda/lances/${k.id}/historico`)).data;
  assert.equal(hist.contract.group_code, 'G77');
  assert.equal(hist.contract.quota_code, '321');
  assert.equal(hist.contract.credit_value, 250000);
  assert.deepEqual(hist.history.map((h) => h.seq), [2, 1]);
  assert.equal(hist.history[1].bid_type, 'fidelidade');
  assert.equal(hist.history[1].embedded_pct, 30);
  assert.equal(hist.history[1].use_fgts, 1);
  assert.equal(hist.history[1].attachment_name, 'recibo-lance.pdf');
  assert.equal(hist.history[0].will_bid, 0);
  assert.ok(hist.history.every((h) => h.created_by_name === 'Cons 2' && h.created_at));
  const docs = (await call('c2', 'GET', `/api/cadastros/${c.data.id}/anexos`)).data;
  assert.ok(docs.some((a) => a.doc_type === 'recibo_lance' && a.contract_id === k.id), 'recibo nos documentos do cliente, ligado à cota');

  // NPS por pilares: nota 9, mas "Clareza" em 2 → alerta, tarefa de tratativa e e-mail para a direção (não para o especialista)
  const smtp = await fakeSmtp();
  try {
    await call('admin', 'PUT', '/api/email/config', { host: '127.0.0.1', port: smtp.port, security: 'none', user: 'noreply@veroconsorciosbr.com.br', password: 'segredo' });
    assert.equal((await call('admin', 'PATCH', '/api/configuracoes', { nps_alert_emails: 'diretoria@vero.test, x' })).status, 400);
    assert.equal((await call('admin', 'PATCH', '/api/configuracoes', { nps_alert_emails: 'diretoria@vero.test' })).status, 200);
    const n = (await call('c2', 'POST', `/api/cadastros/${c.data.id}/nps`, {})).data;
    const ans = { marca: 5, processo: 4, venda: 5, atendimento: 5, clareza: 2, onboarding: 4, estrategia: 5 };
    assert.equal((await call(null, 'POST', '/api/publico/nps', { token: n.token, score: 9, answers: { ...ans, clareza: 7 } })).status, 400, 'pilar de 1 a 5');
    const r = await call(null, 'POST', '/api/publico/nps', { token: n.token, score: 9, answers: ans, open: { gargalo: 'Não entendi o reajuste anual', destaque: 'Atendimento rápido', melhoria: 'Explicar melhor as taxas' }, comment: 'Obrigado' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const row = appDb.prepare('SELECT * FROM nps_surveys WHERE id = ?').get(n.id);
    assert.equal(row.pillar_score, 86, 'média ponderada (4,3) × 20');
    assert.equal(row.alert, 1);
    assert.equal(row.alert_email_status, 'enviado');
    assert.equal(JSON.parse(row.open_answers).gargalo, 'Não entendi o reajuste anual');
    const rcpt = smtp.got.filter((l) => /^RCPT TO/.test(l)).join(' ');
    assert.match(rcpt, /admin@t\.com/, 'direção recebe');
    assert.match(rcpt, /diretoria@vero\.test/);
    assert.doesNotMatch(rcpt, /c2@t\.com/, 'o especialista não recebe o e-mail');
    const mailText = Buffer.from(smtp.got.join('\n').split('Content-Type: text/plain; charset=utf-8')[1].split('\n\n')[1].split('--vero')[0].replace(/\s/g, ''), 'base64').toString('utf8');
    assert.match(mailText, /Clareza & Transparência: 2\/5 — Reunião de alinhamento de regras/, 'pilar e ação de governança no e-mail');
    assert.match(mailText, /Não entendi o reajuste anual/);
  } finally {
    smtp.close();
    await call('admin', 'PATCH', '/api/configuracoes', { nps_alert_emails: '' });
  }
  let d = (await call('c2', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.ok(d.tasks.some((t) => t.status === 'pendente' && /pilar insatisfeito/.test(t.title)));
  let nb = (await call('c2', 'GET', '/api/pos-venda/nps')).data;
  const sv = nb.rows.find((x) => x.contact_id === c.data.id);
  assert.ok(nb.alerts.some((a) => a.kind === 'pilar' && a.survey_id === sv.id));
  assert.equal(nb.summary.pilares.length, 7);
  assert.equal(nb.summary.pilares.find((p) => p.key === 'clareza').below, true, 'abaixo da meta (4,5)');
  assert.equal(nb.summary.pilares.find((p) => p.key === 'clareza').goal, 4.5);
  const mine = nb.por_especialista.find((x) => x.name === 'Cons 2');
  assert.ok(mine && mine.respostas >= 1 && mine.score === 86 && mine.pilares.find((p) => p.key === 'clareza').below);
  // Tratativa com o retorno dado ao cliente
  assert.equal((await call('c2', 'POST', `/api/pos-venda/nps/${sv.id}/tratativa`, { notes: 'Liguei e expliquei o reajuste pelo INCC com exemplos.', feedback: 'Cliente entendeu e agradeceu.' })).status, 200);
  nb = (await call('c2', 'GET', '/api/pos-venda/nps')).data;
  assert.ok(!nb.alerts.some((a) => a.survey_id === sv.id));
  assert.equal(nb.rows.find((x) => x.id === sv.id).treatment_feedback, 'Cliente entendeu e agradeceu.');

  // Inadimplência: cota com vencimento, valor e meio de pagamento; competência passada em atraso, próxima a vencer
  const br = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const [yy, mm] = br.split('-').map(Number);
  const prev = mm === 1 ? `${yy - 1}-12` : `${yy}-${String(mm - 1).padStart(2, '0')}`;
  const next = mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, '0')}`;
  const prev2 = mm <= 2 ? `${yy - 1}-${String(mm + 10).padStart(2, '0')}` : `${yy}-${String(mm - 2).padStart(2, '0')}`;
  assert.equal((await call('c2', 'PATCH', `/api/contratos/${k.id}`, { due_day: 10, installment_value: 1800, payment_method: 'cheque' })).status, 400);
  // 1ª parcela paga na venda (2 meses atrás); a do mês passado ficou em aberto
  assert.equal((await call('c2', 'PATCH', `/api/contratos/${k.id}`, { due_day: 10, installment_value: 1800, payment_method: 'boleto', adhesion_date: `${prev2}-05`, first_due_date: `${prev2}-10` })).status, 200);
  const board = async (qs) => (await call('c2', 'GET', `/api/pos-venda/parcelas?${qs}`)).data;
  let pb = await board(`competence=${prev}`);
  let pr = pb.rows.find((x) => x.id === k.id);
  assert.equal(pr.status, 'em_atraso');
  assert.ok(pr.days_late > 0);
  assert.equal(pr.due_date, `${prev}-10`);
  assert.equal(pr.installment, 1800);
  assert.equal(pr.pay_method, 'boleto');
  assert.equal(pr.group_code, 'G77');
  assert.ok(pr.active_months >= 1, 'meses ativos desde a adesão');
  assert.ok(pb.summary.em_atraso >= 1);
  assert.ok((await board(`competence=${prev}&status=em_atraso`)).rows.some((x) => x.id === k.id));
  assert.ok(!(await board(`competence=${prev}&pay_method=pix`)).rows.some((x) => x.id === k.id));
  assert.ok(!(await board(`competence=${prev}&installment_min=2000`)).rows.some((x) => x.id === k.id));
  assert.ok(!(await board(`competence=${prev}&credit_max=100000`)).rows.some((x) => x.id === k.id));
  const nx = (await board(`competence=${next}`)).rows.find((x) => x.id === k.id);
  assert.equal(nx.status, 'a_vencer');
  assert.deepEqual(nx.late_before.map((x) => x.competence), [prev, br.slice(0, 7)].filter((x) => `${x}-10` < br), 'competências anteriores em aberto contam como atraso');
  const act = (who, body) => call(who, 'POST', `/api/pos-venda/parcelas/${k.id}/acao`, { competence: prev, ...body });
  assert.equal((await act('c2', { action: 'contato', channel: 'fax', notes: 'x' })).status, 400);
  assert.equal((await act('c2', { action: 'contato', channel: 'whatsapp' })).status, 400, 'contato exige o que foi combinado');
  assert.equal((await act('c2', { action: 'contato', channel: 'whatsapp', notes: 'Cliente vai pagar amanhã pelo app do banco.' })).status, 200);
  // Baixa sem comprovante: aguarda a 2ª validação de outra pessoa do time
  const b1 = await act('c2', { action: 'baixa', notes: 'Cliente informou o pagamento' });
  assert.equal(b1.status, 200, JSON.stringify(b1.data));
  assert.equal(b1.data.status, 'aguardando_validacao');
  assert.equal((await act('c2', { action: 'validacao' })).status, 400, 'a mesma pessoa não valida a própria baixa');
  assert.equal((await act('gestor', { action: 'validacao' })).data.status, 'pago');
  assert.equal((await board(`competence=${prev}`)).rows.find((x) => x.id === k.id).status, 'pago');
  // Competência atual: baixa com comprovante vale na hora
  const b2 = await call('c2', 'POST', `/api/pos-venda/parcelas/${k.id}/acao`, { competence: br.slice(0, 7), action: 'baixa', receipt: { filename: 'comprovante-parcela.pdf', content_base64: PDF } });
  assert.equal(b2.data.status, 'pago');
  // Histórico: data da confirmação, quem conferiu e observação
  const ih = (await call('c2', 'GET', `/api/pos-venda/parcelas/${k.id}/historico`)).data;
  assert.deepEqual(ih.events.map((e) => e.kind).sort(), ['baixa', 'baixa', 'contato', 'validacao']);
  assert.equal(ih.events.find((e) => e.kind === 'contato').channel_label, 'WhatsApp');
  const recPrev = ih.records.find((x) => x.competence === prev);
  assert.equal(recPrev.first_by_name, 'Cons 2');
  assert.equal(recPrev.validated_by_name, 'Gestor');
  assert.ok(recPrev.validated_at);
  assert.equal(ih.records.find((x) => x.competence === br.slice(0, 7)).attachment_name, 'comprovante-parcela.pdf');
  // Desfazer a baixa: só líder ou administrador, com motivo
  assert.equal((await act('c2', { action: 'reabertura', notes: 'erro' })).status, 403);
  assert.equal((await act('gestor', { action: 'reabertura' })).status, 400);
  assert.equal((await act('gestor', { action: 'reabertura', notes: 'Baixa lançada na cota errada' })).status, 200);
  assert.equal((await board(`competence=${prev}`)).rows.find((x) => x.id === k.id).status, 'em_atraso');
  assert.equal((await call('leitor', 'POST', `/api/pos-venda/parcelas/${k.id}/acao`, { competence: prev, action: 'observacao', notes: 'x' })).status, 403);

  // Indicações: só com a régua em dia (onboarding, estratégia e pesquisa) e satisfação acima do mínimo
  const ref = async () => (await call('c2', 'GET', '/api/pos-venda/indicacoes')).data.rows.find((x) => x.id === c.data.id);
  let ir = await ref();
  assert.equal(ir.dots.pesquisa, 'verde');
  assert.equal(ir.dots.estrategia, 'verde');
  assert.notEqual(ir.dots.onboarding, 'verde');
  assert.equal(ir.apto, false);
  assert.match(ir.motivo, /onboarding/);
  assert.equal((await call('c2', 'POST', `/api/pos-venda/indicacoes/${c.data.id}/link`, {})).status, 400);
  assert.equal((await call('c2', 'POST', `/api/pos-venda/indicacoes/${c.data.id}/link`, { force: true, reason: 'x' })).status, 403, 'só líder/administrador libera antes');
  for (const item of ['onboarding', 'acesso_cliente']) assert.equal((await call('c2', 'POST', `/api/cadastros/${c.data.id}/pos-venda`, { item, done: true })).status, 200);
  ir = await ref();
  assert.equal(ir.dots.onboarding, 'verde');
  assert.equal(ir.apto, true);
  assert.equal(ir.status, 'nao_iniciada');
  const lk = await call('c2', 'POST', `/api/pos-venda/indicacoes/${c.data.id}/link`, {});
  assert.equal(lk.status, 200, JSON.stringify(lk.data));
  assert.match(lk.data.message, /Olá, Cliente!/);
  assert.match(lk.data.message, /\{link\}/);
  assert.equal(lk.data.path, `indicar/${lk.data.token}`);
  assert.equal((await ref()).status, 'link_enviado');
  const pf = await call(null, 'GET', `/api/publico/indicacoes?token=${lk.data.token}`);
  assert.equal(pf.status, 200);
  assert.equal(pf.data.first_name, 'Cliente');
  assert.ok(pf.data.proximity.length >= 5 && pf.data.known_from.length >= 5);
  assert.equal((await call(null, 'GET', '/api/publico/indicacoes?token=invalido')).status, 401);
  const rowsOk = [
    { name: 'Ana Indicada Silva', phone: '(11) 98123-4501', email: 'ana.indicada@ex.com', proximity: 'amigo', known_from: 'trabalho', prior_notice: 'sim', best_contact: 'whatsapp' },
    { name: 'Bruno Indicado', phone: '11 98123-4502', proximity: 'familia', known_from: 'familia', prior_notice: 'nao', best_contact: 'ligacao' },
  ];
  assert.equal((await call(null, 'POST', '/api/publico/indicacoes', { token: lk.data.token, rows: rowsOk })).status, 400, 'consentimento obrigatório');
  assert.equal((await call(null, 'POST', '/api/publico/indicacoes', { token: lk.data.token, consent: true, rows: [{ ...rowsOk[0], phone: '123' }] })).status, 400);
  assert.equal((await call(null, 'POST', '/api/publico/indicacoes', { token: lk.data.token, consent: true, rows: [{ ...rowsOk[1], best_contact: 'email' }] })).status, 400, 'e-mail exige o e-mail');
  const sent = await call(null, 'POST', '/api/publico/indicacoes', { token: lk.data.token, consent: true, rows: rowsOk });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.received, 2);
  const recs = (await call('c2', 'GET', `/api/cadastros/${c.data.id}/recomendacoes`)).data.rows;
  assert.ok(recs.some((x) => x.name === 'Ana Indicada Silva' && x.via === 'link' && x.proximity === 'amigo' && x.prior_notice === 1));
  // O salvamento automático da aba Recomendações (só nome e contatos) mantém os detalhes informados pelo cliente
  const linkNote = recs.find((x) => x.name === 'Ana Indicada Silva').notes;
  assert.match(linkNote, /Pelo link de indicações/);
  const kept = (await call('c2', 'PUT', `/api/cadastros/${c.data.id}/recomendacoes`, { rows: recs.map((x) => ({ id: x.id, name: x.name, phone: x.phone, whatsapp: x.whatsapp, email: x.email })) })).data.rows;
  assert.equal(kept.find((x) => x.name === 'Ana Indicada Silva').notes, linkNote);
  assert.equal(kept.find((x) => x.name === 'Ana Indicada Silva').via, 'link');
  ir = await ref();
  assert.equal(ir.status, 'respondido');
  assert.equal(ir.received, 2);
  d = (await call('c2', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.ok(d.tasks.some((t) => t.status === 'pendente' && /Cadastrar as indicações de Cliente Pilares \(2\)/.test(t.title)));
  assert.equal((await call('c2', 'POST', `/api/pos-venda/indicacoes/${c.data.id}/status`, { status: 'xpto' })).status, 400);
  assert.equal((await call('c2', 'POST', `/api/pos-venda/indicacoes/${c.data.id}/status`, { status: 'concluida' })).status, 200);
  d = (await call('c2', 'GET', `/api/cadastros/${c.data.id}`)).data;
  assert.ok(d.post_sale.find((p) => p.item === 'indicacao').done_at, 'etapa de indicações concluída');

  // Topo da tela: Funil, NPS, Estratégia de lance, Inadimplência e Indicações
  const top = (await call('c2', 'GET', '/api/pos-venda/resumo')).data;
  assert.ok(top.funil.clientes >= 1);
  assert.equal(top.nps.score, 86);
  assert.ok(top.lances.cotas >= 1 && top.lances.com_recibo >= 1);
  assert.ok(top.inadimplencia.cotas >= 1 && top.inadimplencia.em_atraso >= 1, 'mês passado em aberto continua em atraso mesmo com o mês atual pago');
  assert.ok(top.inadimplencia.valor_em_atraso >= 1800);
  assert.ok(top.indicacoes.indicacoes >= 2);
});

/* ------------------------- Tela Contemplada ------------------------- */

/** Site de parceiro simulado: login por formulário (com token escondido), estoque em páginas e API JSON com token. */
async function contPartnerSite() {
  const http = require('node:http');
  const st = { page1: ['A1', 'A2', 'A3', 'X'], page2: ['B0', 'B1', 'X'], a1Parcela: '2.100,00', down: false, hits: 0, custom: {} };
  const card = (id, adm, seg, cred, ent, n, parc, status = 'Disponível') => `<div class="carta destaque" data-id="${id}"><span class="adm">${adm}</span><span class="seg">${seg}</span>`
    + `<p class="credito">Crédito: R$ ${cred}</p><p class="entrada">Entrada: R$ ${ent}</p><p class="parcelas">${n} x R$ ${parc}</p><span class="status">${status}</span><a href="/carta/${id}">ver</a></div>`;
  const cards = {
    A1: () => card('A1', 'Porto Seguro', 'Imóvel', '300.000,00', '90.000,00', 150, st.a1Parcela),
    A2: () => card('A2', 'Porto Seguro', 'Imóvel', '200.000,00', '50.000,00', 120, '1.900,00'),
    A3: () => card('A3', 'Itaú', 'Veículo', '80.000,00', '20.000,00', 60, '1.300,00'),
    B0: () => card('B0', 'Bradesco', 'Imóvel', '100.000,00', '30.000,00', 100, '1.400,00'),
    B1: () => card('B1', 'Bradesco', 'Imóvel', '110.000,00', '31.000,00', 100, '1.400,00', 'Reservada'),
    X: () => card('X', 'Sem crédito', 'Imóvel', '', '1.000,00', 10, '10,00').replace('Crédito: R$ ', 'Crédito: consulte'),
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    st.hits++;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (status, type, text, headers = {}) => {
        res.writeHead(status, { 'Content-Type': type, ...headers });
        res.end(text);
      };
      if (st.down && u.pathname !== '/login' && u.pathname !== '/entrar') return send(503, 'text/html', 'fora do ar');
      if (u.pathname === '/login') return send(200, 'text/html', '<html><body><form action="/entrar" method="post"><input type="hidden" name="_token" value="abc123"><input name="email"><input type="password" name="senha"><button>Entrar</button></form></body></html>');
      if (u.pathname === '/entrar') {
        const f = new URLSearchParams(body);
        if (f.get('_token') === 'abc123' && f.get('email') === 'parceiro@x.com' && f.get('senha') === 'segredo') return send(302, 'text/html', '', { Location: '/estoque', 'Set-Cookie': 'sess=ok; Path=/; HttpOnly' });
        return send(200, 'text/html', '<p>Senha inválida</p><form><input type="password" name="senha"></form>');
      }
      if (u.pathname === '/estoque') {
        if (!/sess=ok/.test(req.headers.cookie || '')) return send(302, 'text/html', '', { Location: '/login' });
        const p = Number(u.searchParams.get('pagina') || 1);
        const list = p === 1 ? st.page1 : p === 2 ? st.page2 : [];
        return send(200, 'text/html', `<html><body><h1>Estoque</h1>${list.map((k) => (cards[k] ? cards[k]() : st.custom[k] || '')).join('')}${list.length ? '' : '<p>fim</p>'}</body></html>`);
      }
      if (u.pathname === '/api/login') {
        const j = JSON.parse(body || '{}');
        return send(j.usuario === 'api' && j.senha === 'k' ? 200 : 401, 'application/json', JSON.stringify({ data: { access_token: 'TK' } }));
      }
      if (u.pathname === '/api/cartas') {
        if (req.headers.authorization !== 'Bearer TK') return send(401, 'application/json', '{}');
        return send(200, 'application/json', JSON.stringify({ result: { items: [
          { id: 9, admin: 'Embracon', tipo: 'Automóvel', valores: { credito: 50000, entrada: 12000 }, prazo: 50, parcela: 1100 },
          { id: 10, admin: 'Embracon', tipo: 'Automóvel', valores: { credito: 60000, entrada: 15000 }, prazo: 40, parcela: 1500 },
          // A mesma carta A2 anunciada por outro parceiro (o painel mostra uma só)
          { id: 11, admin: 'Porto Seguro', tipo: 'Imóvel', valores: { credito: 200000, entrada: 50000 }, prazo: 120, parcela: 1900 },
        ] } }));
      }
      return send(404, 'text/plain', 'nada');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { st, card, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Texto das mensagens recebidas pelo SMTP simulado (as partes em base64 já decodificadas). */
function mailBodies(got) {
  const out = [];
  let buf = [];
  const flush = () => {
    if (buf.length) out.push(Buffer.from(buf.join(''), 'base64').toString('utf8'));
    buf = [];
  };
  for (const line of got) {
    if (/^[A-Za-z0-9+/=]{4,}$/.test(line) && !['DATA', 'QUIT', 'RSET'].includes(line)) buf.push(line);
    else flush();
  }
  flush();
  return out.join('\n');
}

const ct = {};
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} ≠ ${b}`);

test('Tela Contemplada: parceiros (login por formulário e API JSON), campos por XPath, coleta com histórico, queda brusca, falha e agendamento das 05h, painel com filtros, comissão, destaques e ranking', async () => {
  process.env.CONT_PACE = '0.01';
  const site = await contPartnerSite();
  ct.site = site;
  const P = site.url;
  const smtp = await fakeSmtp();
  try {
    // Acessos: comercial vê o painel; parceiros e coleta só líder e administrador; compras só líder e administrador
    const cfgC1 = (await call('c1', 'GET', '/api/contempladas/config')).data;
    assert.equal(cfgC1.can_manage, false);
    assert.equal(cfgC1.can_buy, false);
    assert.equal(cfgC1.settings, undefined, 'configuração só para o administrador');
    assert.deepEqual(cfgC1.commission, { pct: 3, max: 10, base: 'entrada' });
    const cfgG = (await call('gestor', 'GET', '/api/contempladas/config')).data;
    assert.equal(cfgG.can_manage, true);
    assert.equal(cfgG.can_buy, true);
    assert.equal((await call('leitor', 'GET', '/api/contempladas')).status, 200);
    assert.equal((await call('c1', 'GET', '/api/contempladas/parceiros')).status, 403);
    assert.equal((await call('c1', 'POST', '/api/contempladas/parceiros', { name: 'X' })).status, 403);
    assert.equal((await call('c1', 'GET', '/api/contempladas/compras')).status, 403);
    assert.equal((await call('leitor', 'GET', '/api/contempladas/compras')).status, 403);
    assert.equal((await call('gestor', 'PUT', '/api/contempladas/config', { comissao_pct: 5 })).status, 403);

    // Endereço da rede local é recusado (os sites dos parceiros são públicos); CONT_ALLOW_LOCAL libera para o teste
    delete process.env.CONT_ALLOW_LOCAL;
    const local = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Rede local', site: P });
    assert.equal(local.status, 400);
    assert.match(local.data.error, /rede local/);
    const meta = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Metadados', site: 'http://169.254.169.254/latest' });
    assert.equal(meta.status, 400);
    process.env.CONT_ALLOW_LOCAL = '1';

    // Administradora cadastrada no CRM: a carta coletada com o nome curto ("Itaú") é ligada a ela
    const itau = await call('admin', 'POST', '/api/administradoras', { name: 'Itaú Consórcios' });
    assert.equal(itau.status, 200, JSON.stringify(itau.data));

    // Parceiro 1: login por formulário (senha errada primeiro)
    const p1 = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Formulário', site: P, auth_mode: 'form', login_url: `${P}/login`, username: 'parceiro@x.com', password: 'errada' });
    assert.equal(p1.status, 200, JSON.stringify(p1.data));
    const fields = {
      codigo: { path: '@data-id' }, administradora: { path: './/span[@class="adm"]' }, segmento: { path: './/span[@class="seg"]' },
      credito: { path: './/p[@class="credito"]' }, entrada: { path: './/p[@class="entrada"]' }, parcelas: { path: './/p[@class="parcelas"]' },
      status: { path: './/span[@class="status"]' }, link: { path: './/a/@href' },
    };
    const srcBody = { partner_id: p1.data.id, url: `${P}/estoque?pagina={pagina}`, item_path: '//div[contains(@class,"carta")]', fields };
    const bad = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', srcBody)).data;
    assert.equal(bad.ok, false);
    assert.match(bad.error, /Login.*usuário e a senha/);
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/parceiros/${p1.data.id}`, { password: 'segredo' })).status, 200);
    // Testar acesso: com a senha digitada (sem salvar) e com a salva, abrindo a página das cotas com a sessão
    const accBad = (await call('gestor', 'POST', '/api/contempladas/parceiros/testar-acesso', { id: p1.data.id, password: 'outra' })).data;
    assert.equal(accBad.ok, false);
    assert.match(accBad.error, /usuário e a senha/);
    const accOk = (await call('gestor', 'POST', '/api/contempladas/parceiros/testar-acesso', { id: p1.data.id, test_url: `${P}/estoque` })).data;
    assert.equal(accOk.ok, true, JSON.stringify(accOk));
    assert.ok(accOk.cookies.includes('sess'));
    assert.deepEqual([accOk.page.status, accOk.page.asks_password], [200, false]);
    // Testar: abre a primeira página com o login, lê as cartas pelo XPath e não grava nada
    const t1 = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', srcBody)).data;
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 600));
    assert.equal(t1.items_found, 4);
    assert.equal(t1.rejected, 1, 'a carta sem crédito é rejeitada');
    assert.equal(t1.sample[3].reason, 'sem crédito');
    assert.deepEqual(
      [t1.sample[0].letter.administrator_name, t1.sample[0].letter.segment, t1.sample[0].letter.credit, t1.sample[0].letter.down_payment, t1.sample[0].letter.term, t1.sample[0].letter.installment],
      ['PORTO SEGURO', 'imovel', 300000, 90000, 150, 2100],
    );
    assert.equal(t1.sample[2].letter.administrator_name, 'ITAÚ', 'nome padronizado (sem "Consórcios"), ligado à administradora cadastrada');
    assert.equal(t1.sample[2].letter.administrator_id, itau.data.id);
    assert.ok(t1.log.length > 0 && t1.sample_html.includes('carta'));
    assert.equal((await call('gestor', 'GET', '/api/contempladas')).data.total, 0, 'o teste não grava cartas');
    const s1 = await call('gestor', 'POST', `/api/contempladas/parceiros/${p1.data.id}/fontes`, { name: 'Estoque', ...srcBody, max_pages: 5 });
    assert.equal(s1.status, 200, JSON.stringify(s1.data));
    ct.sourceHtml = s1.data.id;

    // Parceiro 2: API com login em JSON (token no cabeçalho) e campos por caminho no JSON
    const p2 = await call('gestor', 'POST', '/api/contempladas/parceiros', {
      name: 'API Parceira', auth_mode: 'json', login_url: `${P}/api/login`, username: 'api', password: 'k', login_user_field: 'usuario', login_pass_field: 'senha', login_token_path: 'data.access_token',
    });
    assert.equal(p2.status, 200, JSON.stringify(p2.data));
    const s2 = await call('gestor', 'POST', `/api/contempladas/parceiros/${p2.data.id}/fontes`, {
      name: 'Veículos', mode: 'json', segment: 'veiculo', url: `${P}/api/cartas`, item_path: 'result.items',
      fields: { codigo: 'id', administradora: 'admin', segmento: 'tipo', credito: 'valores.credito', entrada: 'valores.entrada', prazo: 'prazo', parcela: 'parcela' },
    });
    assert.equal(s2.status, 200, JSON.stringify(s2.data));
    // A senha nunca volta para a tela
    const ov = await call('gestor', 'GET', '/api/contempladas/parceiros');
    assert.equal(ov.status, 200);
    assert.ok(!JSON.stringify(ov.data).includes('segredo'));
    assert.equal(ov.data.partners.find((x) => x.id === p1.data.id).has_password, true);
    assert.equal(ov.data.partners.find((x) => x.id === p1.data.id).sources.length, 1);

    // Coleta de todas as configurações: normaliza, deduplica, grava com o histórico
    const col = await call('gestor', 'POST', '/api/contempladas/coletar', {});
    assert.equal(col.status, 200, JSON.stringify(col.data));
    assert.equal(col.data.done, true);
    assert.equal(col.data.summary.fontes, 2);
    assert.equal(col.data.summary.erros, 0);
    assert.equal(col.data.summary.novas, 8);
    const runs = (await call('gestor', 'GET', '/api/contempladas/coletas')).data.runs;
    assert.equal(runs.length, 2);
    assert.ok(runs.every((r) => r.status === 'ok' && r.log.length > 0));
    assert.equal(runs.find((r) => r.source_id === s1.data.id).inserted, 5);
    // A mesma carta rejeitada (sem crédito) aparece nas duas páginas: conta uma vez na coleta
    assert.equal(runs.find((r) => r.source_id === s1.data.id).rejected, 1);

    // Painel: a mesma carta em dois parceiros aparece uma vez (com o outro parceiro em also_in)
    const all = (await call('c1', 'GET', '/api/contempladas?limit=200&comissao=0')).data;
    assert.equal(all.total, 7);
    assert.deepEqual([all.counts.imovel, all.counts.veiculo, all.counts.reservada], [4, 3, 1]);
    assert.ok(all.administradoras.includes('ITAÚ') && all.administradoras.includes('BRADESCO'));
    const byExt = (k) => all.rows.find((r) => r.external_key === `c:${k}`);
    const a2 = all.rows.find((r) => r.credit === 200000);
    assert.deepEqual([a2.partner_name, ...a2.also_in].sort(), ['API Parceira', 'Parceiro Formulário']);
    const a1 = byExt('A1');
    ct.letters = { A1: a1.id, A2: a2.id, A3: byExt('A3').id, B0: byExt('B0').id, B1: byExt('B1').id, E9: byExt('9').id, E10: byExt('10').id };
    // Resumo da cota: entrada %, taxa de parcela, saldo (prazo × parcela) e % do saldo, fonte e data da extração
    near(a1.entry_pct, 30);
    near(a1.installment_rate, 0.7);
    assert.equal(a1.balance, 315000);
    near(a1.balance_pct, 105);
    near(a1.total_cost_pct, 35);
    assert.ok(a1.cet_month > 0 && a1.cet_year > a1.cet_month);
    assert.match(a1.source_url, /\/carta\/A1$/);
    assert.equal(a1.partner_name, 'Parceiro Formulário');
    assert.ok(a1.extracted_at && a1.confidence >= 80);
    assert.equal(byExt('B1').status, 'reservada');
    // Comissão (régua): padrão de 3% somado à entrada; 10% pela régua
    const c3 = (await call('c1', 'GET', '/api/contempladas?limit=200')).data.rows.find((r) => r.id === a1.id);
    assert.deepEqual([c3.commission_value, c3.down_payment, c3.down_payment_base], [2700, 92700, 90000]);
    near(c3.entry_pct, 30.9);
    const c10 = (await call('c1', 'GET', '/api/contempladas?limit=200&comissao=10')).data.rows.find((r) => r.id === a1.id);
    assert.equal(c10.down_payment, 99000);
    assert.equal((await call('c1', 'GET', '/api/contempladas?comissao=50')).data.commission.pct, 10, 'régua limitada a 10%');
    assert.equal((await call('c1', 'GET', '/api/contempladas?comissao=2.345')).data.commission.pct, 2.3, 'régua de 0,1 em 0,1');
    const c37 = (await call('c1', 'GET', '/api/contempladas?limit=200&comissao=3.7')).data.rows.find((r) => r.id === a1.id);
    assert.equal(c37.commission_value, 3330, '3,7% de R$ 90.000');
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comissao_pct: 12 })).status, 400, 'comissão padrão até 10%');
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comissao_pct: 2.5 })).data.commission.pct, 2.5);
    await call('admin', 'PUT', '/api/contempladas/config', { comissao_pct: 3 });

    // Filtros: crédito ou entrada desejada (com tolerância), segmento, administradora, status, parcela, CET e busca
    const q = async (s) => (await call('c1', 'GET', `/api/contempladas?limit=200&comissao=0&${s}`)).data.rows;
    assert.deepEqual((await q('alvo_tipo=credito&alvo=200000&tolerancia=10&segmento=imovel')).map((r) => r.credit), [200000]);
    assert.deepEqual((await q('alvo_tipo=entrada&alvo=30000&tolerancia=5')).map((r) => r.id).sort(), [ct.letters.B0, ct.letters.B1].sort());
    assert.deepEqual((await q('segmento=veiculo&parcela_max=1300')).map((r) => r.installment).sort(), [1100, 1300]);
    assert.equal((await q('administradora=bradesco')).length, 2);
    assert.deepEqual((await q('status=reservada')).map((r) => r.id), [ct.letters.B1]);
    assert.deepEqual((await q('q=embracon&ordem=credito')).map((r) => r.credit), [60000, 50000]);
    assert.deepEqual((await q('q=embracon&ordem=credito&dir=asc')).map((r) => r.credit), [50000, 60000]);
    const byCet = await q('ordem=cet');
    assert.ok(byCet.every((r, i) => i === 0 || r.cet_month == null || byCet[i - 1].cet_month <= r.cet_month));
    const cheap = await q(`cet_max=${byCet[1].cet_month}`);
    assert.equal(cheap.length, 2);
    assert.equal((await q(`parceiro=${p2.data.id}`)).length, 3);

    // Destaques do topo (imóvel e veículo) e ranking dos 10 melhores por característica
    const hl = (await call('c1', 'GET', '/api/contempladas/destaques?comissao=0')).data;
    assert.equal(hl.imovel.total, 3, 'reservada não entra nos destaques');
    assert.equal(hl.veiculo.total, 3);
    near(hl.imovel.entrada[0].entry_pct, 25);
    assert.equal(hl.veiculo.novas.length, 3);
    const rk = (await call('c1', 'GET', '/api/contempladas/ranking?segmento=veiculo&comissao=0')).data;
    assert.deepEqual(rk.lists.map((l) => l.key), ['entrada', 'taxa_parcela', 'cet', 'saldo']);
    assert.equal(rk.segment, 'veiculo');
    for (const l of rk.lists) {
      assert.ok(l.rows.length === 3 && l.rows.every((r, i) => i === 0 || l.rows[i - 1][l.field] <= r[l.field]), l.key);
    }
    near(rk.lists[0].rows[0].entry_pct, 24);

    // Carta: histórico; a coletada só muda status e observações; a manual muda tudo
    const det = (await call('c1', 'GET', `/api/contempladas/${a1.id}`)).data;
    assert.deepEqual(det.events.map((e) => e.kind), ['nova']);
    assert.equal(det.can_edit_all, false);
    assert.equal((await call('c1', 'PATCH', `/api/contempladas/${a1.id}`, { status: 'reservada' })).status, 403);
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/${ct.letters.A3}`, { notes: 'Confirmar com o parceiro', credit: 1 })).status, 200);
    const a3 = (await call('c1', 'GET', `/api/contempladas/${ct.letters.A3}`)).data;
    assert.equal(a3.credit, 80000, 'o crédito da coletada vem do site');
    assert.equal(a3.notes, 'Confirmar com o parceiro');
    assert.equal(a3.events[0].kind, 'manual');
    assert.equal((await call('c1', 'POST', '/api/contempladas', { credit: 70000, down_payment: 18000 })).status, 403);
    assert.equal((await call('gestor', 'POST', '/api/contempladas', { segment: 'veiculo', credit: 70000, down_payment: 80000 })).status, 400);
    const man = await call('gestor', 'POST', '/api/contempladas', { segment: 'veiculo', administrator_name: 'Rodobens', credit: 70000, down_payment: 18000, term: 48, installment: 1450, notes: 'Oferta recebida por WhatsApp' });
    assert.equal(man.status, 200, JSON.stringify(man.data));
    assert.match(man.data.code, /^CT/);
    ct.letters.M = man.data.id;
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/${man.data.id}`, { installment: 1400 })).status, 200);
    const md = (await call('c1', 'GET', `/api/contempladas/${man.data.id}`)).data;
    assert.equal(md.installment, 1400);
    assert.equal(md.can_edit_all, true);
    assert.equal(md.origin, 'manual');

    // Alertas da coleta só no sino (sem e-mail, mesmo com o envio de e-mail configurado): SMTP simulado para conferir
    await call('admin', 'PUT', '/api/email/config', { host: '127.0.0.1', port: smtp.port, security: 'none', user: 'noreply@veroconsorciosbr.com.br', password: 'segredo' });
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { queda_alerta_pct: 50 })).status, 200);
    assert.equal((await call('admin', 'GET', '/api/contempladas/config')).data.settings.alerta_emails, undefined, 'sem e-mails de alerta na configuração');

    // Queda brusca: o site mostra só uma carta; o estoque anterior fica como "dado desatualizado" (nada some)
    site.st.page1 = ['A1'];
    site.st.page2 = [];
    const drop = (await call('gestor', 'POST', `/api/contempladas/fontes/${s1.data.id}/coletar`, {})).data;
    assert.equal(drop.done, true);
    assert.equal(drop.summary.alertas, 1);
    const r2 = (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${s1.data.id}`)).data.runs[0];
    assert.equal(r2.status, 'alerta');
    assert.match(r2.error, /Queda brusca/);
    const afterDrop = (await call('c1', 'GET', '/api/contempladas?limit=200')).data;
    assert.equal(afterDrop.total, 8, 'nenhuma carta sumiu');
    assert.equal(afterDrop.counts.desatualizadas, 4);
    assert.equal(afterDrop.rows.find((r) => r.id === ct.letters.B0).stale, true);
    assert.equal(afterDrop.rows.find((r) => r.id === a1.id).stale, false, 'a carta vista nesta coleta não fica desatualizada');
    assert.equal((await call('c1', 'GET', '/api/contempladas/destaques')).data.imovel.total, 2, 'desatualizadas ficam fora dos destaques (fica a A1 e a mesma A2 do outro parceiro)');
    assert.ok(!smtp.got.some((l) => /^RCPT TO:/i.test(l)), 'nenhum e-mail da coleta');
    assert.doesNotMatch(mailBodies(smtp.got), /Queda brusca/);
    const notes = (await call('admin', 'GET', '/api/notificacoes')).data;
    assert.ok(JSON.stringify(notes).includes('Coleta de contempladas') && JSON.stringify(notes).includes('Queda brusca'), 'administrador avisado no sino');

    // Site fora do ar: duas tentativas (a segunda no fim da fila), erro e cartas desatualizadas
    site.st.down = true;
    const down = (await call('gestor', 'POST', `/api/contempladas/fontes/${s1.data.id}/coletar`, {})).data;
    assert.equal(down.summary.erros, 1);
    const r3 = (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${s1.data.id}`)).data.runs;
    assert.deepEqual(r3.slice(0, 2).map((r) => r.status), ['erro', 'erro'], 'segunda tentativa');
    assert.match(r3[0].error, /503/);
    assert.equal((await call('c1', 'GET', `/api/contempladas/${a1.id}`)).data.stale, true);
    site.st.down = false;

    // Coleta normal (base viva): a parcela da A1 mudou e a B1 saiu do site, então sai do estoque e do painel (com o
    // histórico dela); as que voltaram a aparecer deixam de ser desatualizadas
    site.st.page1 = ['A1', 'A2', 'A3', 'X'];
    site.st.page2 = ['B0', 'X'];
    site.st.a1Parcela = '2.150,00';
    const ok3 = (await call('gestor', 'POST', `/api/contempladas/fontes/${s1.data.id}/coletar`, {})).data;
    assert.equal(ok3.summary.erros + ok3.summary.alertas, 0, JSON.stringify(ok3.summary));
    assert.equal(ok3.summary.alteradas, 1);
    assert.equal(ok3.summary.sumiram, 1);
    const a1b = (await call('c1', 'GET', `/api/contempladas/${a1.id}`)).data;
    assert.equal(a1b.installment, 2150);
    assert.equal(a1b.stale, false);
    assert.deepEqual(a1b.events.find((e) => e.kind === 'alterada').changes.installment, { de: 2100, para: 2150 });
    assert.equal((await call('c1', 'GET', `/api/contempladas/${ct.letters.B1}`)).status, 404, 'a carta que saiu do site sai do estoque');
    const live = (await call('c1', 'GET', '/api/contempladas?limit=200&status=todas')).data;
    assert.equal(live.counts.desatualizadas, 0);
    assert.ok(!live.rows.some((r) => r.id === ct.letters.B1));
    assert.equal(live.rows.find((r) => r.id === ct.letters.M).origin, 'manual', 'a carta cadastrada à mão não muda');

    // Agendamento das 05h (cron da Vercel ou n8n) com o segredo: uma coleta por dia
    process.env.CRON_SECRET = 'cron-teste-contemplada';
    const auth = { authorization: 'Bearer cron-teste-contemplada' };
    assert.equal((await fetch(`${base}/api/cron/contempladas`)).status, 401);
    const cron = await (await fetch(`${base}/api/cron/contempladas`, { headers: auth })).json();
    assert.equal(cron.ok, true);
    assert.equal(cron.contempladas.done, true, JSON.stringify(cron));
    assert.equal(cron.contempladas.summary.trigger, 'agendada');
    assert.equal(cron.contempladas.summary.fontes, 2);
    const again = await (await fetch(`${base}/api/cron/contempladas`, { headers: auth })).json();
    assert.equal(again.contempladas.idle, true, 'a coleta do dia roda uma vez');
    const cont = await (await fetch(`${base}/api/cron/contempladas?continuar=1`, { headers: auth })).json();
    assert.equal(cont.contempladas.idle, true);
    assert.equal((await call('gestor', 'GET', '/api/contempladas/coletas')).data.runs[0].trigger, 'agendada');

    // Ativar com validação: o CRM testa no site antes de ativar; sem cartas válidas, a configuração fica desativada
    const before3 = (await call('c1', 'GET', '/api/contempladas?limit=200&status=todas')).data.total;
    const p3 = (await call('gestor', 'POST', '/api/contempladas/parceiros', {
      name: 'Parceiro Apagar', auth_mode: 'json', login_url: `${P}/api/login`, username: 'api', password: 'k', login_user_field: 'usuario', login_pass_field: 'senha', login_token_path: 'data.access_token',
    })).data;
    const apiBody = { name: 'API 3', mode: 'json', segment: 'veiculo', url: `${P}/api/cartas`, item_path: 'result.nada', fields: { codigo: 'id', administradora: 'admin', credito: 'valores.credito', entrada: 'valores.entrada', prazo: 'prazo', parcela: 'parcela' } };
    const s3 = (await call('gestor', 'POST', `/api/contempladas/parceiros/${p3.id}/fontes`, { ...apiBody, active: true })).data;
    assert.equal(s3.activated, false, JSON.stringify(s3));
    assert.match(s3.reason, /nada|carta/i);
    const ov3 = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data.partners.find((x) => x.id === p3.id).sources[0];
    assert.equal(ov3.active, false);
    assert.match(ov3.last_error, /Não ativada/);
    assert.equal((await call('gestor', 'POST', `/api/contempladas/fontes/${s3.id}/coletar`, {})).status, 400, 'desativada não coleta');
    // Caminho corrigido e "Ativa" marcada: validação no site aprovada, ativa (a tela já começa a coleta)
    const fix = (await call('gestor', 'PATCH', `/api/contempladas/fontes/${s3.id}`, { item_path: 'result.items', active: true })).data;
    assert.deepEqual([fix.activated, fix.found, fix.valid], [true, 3, 3], JSON.stringify(fix));
    const c3run = (await call('gestor', 'POST', `/api/contempladas/fontes/${s3.id}/coletar`, {})).data;
    assert.equal(c3run.done, true);
    assert.equal(c3run.summary.novas, 3);
    // Desativar: as cartas da configuração ficam como desatualizadas (fora dos destaques e do ranking)
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/fontes/${s3.id}`, { active: false })).status, 200);
    const off3 = (await call('c1', 'GET', `/api/contempladas?limit=200&parceiro=${p3.id}`)).data.rows;
    assert.ok(off3.length === 3 && off3.every((r) => r.stale), 'cartas da configuração desativada ficam desatualizadas');
    // Ativar pelo botão: valida de novo e volta a coletar
    assert.equal((await call('gestor', 'POST', `/api/contempladas/fontes/${s3.id}/ativar`, {})).data.activated, true);
    assert.equal((await call('c1', 'POST', `/api/contempladas/fontes/${s3.id}/ativar`, {})).status, 403);
    // Carta cadastrada à mão com o parceiro: fica quando o parceiro é apagado (sem o parceiro)
    const man3 = (await call('gestor', 'POST', '/api/contempladas', { segment: 'imovel', administrator_name: 'Caixa', credit: 90000, down_payment: 27000, partner_id: p3.id })).data;
    // Apagar o parceiro limpa tudo dele: cartas coletadas (e o histórico), coletas, configurações e termos
    const gone = (await call('gestor', 'DELETE', `/api/contempladas/parceiros/${p3.id}`)).data;
    assert.deepEqual(gone, { removed: true, letters: 3, manual_kept: 1 });
    assert.equal((await call('c1', 'GET', `/api/contempladas?limit=200&parceiro=${p3.id}`)).data.total, 0, 'fora do painel');
    assert.equal((await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${s3.id}`)).data.runs.length, 0);
    assert.ok(!(await call('gestor', 'GET', '/api/contempladas/parceiros')).data.partners.some((x) => x.id === p3.id));
    const kept = (await call('c1', 'GET', `/api/contempladas/${man3.id}`)).data;
    assert.deepEqual([kept.origin, kept.partner_id ?? null], ['manual', null]);
    assert.equal((await call('c1', 'GET', '/api/contempladas?limit=200&status=todas')).data.total, before3 + 1, 'só a carta manual ficou');
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/${man3.id}`, { status: 'vendida' })).status, 200);
    // Parceiro sem cartas: apagado sem nada para limpar
    const p4 = (await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Sem Cartas', site: P })).data;
    assert.deepEqual((await call('gestor', 'DELETE', `/api/contempladas/parceiros/${p4.id}`)).data, { removed: true, letters: 0, manual_kept: 0 });
  } finally {
    site.st.down = false;
    delete process.env.CRON_SECRET;
    await call('admin', 'PUT', '/api/email/config', { host: '', user: '', password: '', clear_password: true });
    smtp.close();
  }
});

test('Tela Contemplada: junção manual e automática com o fluxo das parcelas, proposta por link com o cliente, comunidade no WhatsApp e compra de cartas (LP com aprovação por e-mail, proposta, aceite e extrato)', async () => {
  const L = ct.letters;
  assert.ok(L, 'depende do teste da coleta');
  const smtp = await fakeSmtp();
  const llm = require('../server/services/llm');
  try {
    // Junção manual (carrinho): somas, valores por carta, parceiro de cada uma e o fluxo "do mês tal ao tal"
    const j = await call('c1', 'POST', '/api/contempladas/juncao', { ids: [L.A2, L.B0], comissao: 0 });
    assert.equal(j.status, 200, JSON.stringify(j.data));
    assert.deepEqual([j.data.totals.credit, j.data.totals.down_payment, j.data.totals.installment_initial, j.data.totals.term], [300000, 80000, 3300, 120]);
    assert.deepEqual(j.data.ranges, [{ from: 1, to: 100, value: 3300, count: 2 }, { from: 101, to: 120, value: 1900, count: 1 }]);
    assert.equal(j.data.totals.balance, 368000);
    assert.ok(j.data.totals.cet_month > 0);
    assert.ok(j.data.items.every((i) => i.partner_name), 'a equipe vê o parceiro de cada carta');
    assert.equal(j.data.warnings.length, 1, 'administradoras diferentes');
    const j3 = (await call('c1', 'POST', '/api/contempladas/juncao', { ids: [L.A2, L.B0], comissao: 3 })).data;
    assert.deepEqual([j3.totals.commission_value, j3.totals.down_payment], [2400, 82400]);
    assert.equal((await call('c1', 'POST', '/api/contempladas/juncao', { ids: [] })).status, 400);

    // Junção automática: crédito desejado, entrada disponível e parcela máxima
    const auto = async (b) => (await call('c1', 'POST', '/api/contempladas/juncao/automatica', { comissao: 0, segmento: 'imovel', ...b })).data;
    const o1 = await auto({ alvo: 500000, tolerancia: 5 });
    assert.equal(o1.options.length, 1);
    assert.deepEqual(o1.options[0].items.map((i) => i.id).sort(), [L.A1, L.A2].sort());
    assert.equal(o1.options[0].totals.credit, 500000);
    assert.equal(o1.options[0].ranges[0].value, 4050);
    assert.equal((await auto({ alvo: 500000, tolerancia: 5, entrada_max: 100000 })).options.length, 0, 'entrada disponível');
    assert.equal((await auto({ alvo: 500000, tolerancia: 5, parcela_max: 4000 })).options.length, 0, 'parcela máxima');
    assert.equal((await auto({ alvo_tipo: 'entrada', alvo: 140000, tolerancia: 1 })).options.length, 1);
    assert.equal((await auto({ alvo: 400000, tolerancia: 1 })).options.length, 0, 'só fecharia misturando administradoras: nunca');
    assert.equal((await call('c1', 'POST', '/api/contempladas/juncao/automatica', {})).status, 400);

    // Proposta (simulador módulo contemplado): o cliente vem antes; link sem PDF e sem o parceiro
    assert.equal((await call('c1', 'POST', '/api/contempladas/proposta', { ids: [L.A1, L.A2] })).status, 400);
    const cli = await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Carta Contemplada', phone1: '11 98123-7788', origin: 'site', relationship: 'lead' });
    assert.equal(cli.status, 200, JSON.stringify(cli.data));
    assert.equal((await call('leitor', 'POST', '/api/contempladas/proposta', { contact_id: cli.data.id, ids: [L.A1] })).status, 403);
    // A carta que saiu do site saiu do estoque (base viva): a proposta avisa para atualizar o painel
    const off = await call('c1', 'POST', '/api/contempladas/proposta', { contact_id: cli.data.id, ids: [L.B1] });
    assert.equal(off.status, 404);
    assert.match(off.data.error, /não está mais no estoque/);
    const prop = await call('c1', 'POST', '/api/contempladas/proposta', { contact_id: cli.data.id, ids: [L.A1, L.A2], comissao: 3 });
    assert.equal(prop.status, 200, JSON.stringify(prop.data));
    assert.ok(prop.data.link.token);
    assert.equal(prop.data.totals.credit, 500000);
    assert.equal(prop.data.totals.down_payment, 144200);
    const pdet = (await call('c1', 'GET', `/api/propostas/${prop.data.id}`)).data;
    assert.equal(pdet.consortium_kind, 'contemplada');
    assert.equal(pdet.credit_value, 500000);
    const pub = await call(null, 'GET', `/api/publico/proposta?token=${prop.data.link.token}`);
    assert.equal(pub.status, 200);
    const pubText = JSON.stringify(pub.data);
    assert.match(pubText, /Junção de 2 cartas contempladas/);
    assert.match(pubText, /Meses 1 a 120/);
    assert.ok(!/Parceiro Formulário|API Parceira/.test(pubText), 'o cliente não vê o parceiro');
    assert.equal((await call('c1', 'GET', `/api/contempladas/${L.A1}`)).data.events[0].kind, 'proposta');

    // Comunidade: texto editável (sem o parceiro), uma carta ou a junção
    const tx1 = (await call('c1', 'POST', '/api/contempladas/comunidade/texto', { ids: [L.A1], comissao: 0 })).data;
    assert.match(tx1.text, /R\$\s300\.000,00/);
    assert.match(tx1.text, /IMÓVEL/);
    assert.ok(!/Parceiro|API Parceira/.test(tx1.text));
    const tx2 = (await call('c1', 'POST', '/api/contempladas/comunidade/texto', { ids: [L.A1, L.A2], modo: 'juncao', comissao: 0 })).data;
    assert.equal(tx2.mode, 'juncao');
    assert.match(tx2.text, /R\$\s500\.000,00/);
    assert.match(tx2.text, /Meses 1 a 120/);
    const notCfg = (await call('c1', 'POST', '/api/contempladas/comunidade/enviar', { ids: [L.A1], text: tx1.text })).data;
    assert.equal(notCfg.sent, false);
    assert.match(notCfg.reason, /não está configurada/);
    assert.equal((await call('leitor', 'POST', '/api/contempladas/comunidade/enviar', { ids: [L.A1], text: tx1.text })).status, 403);
    // O administrador escolhe o número do WhatsApp Lite e o grupo de avisos da comunidade
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { url: '', clear_key: true, sandbox: true });
    const inst = await call('admin', 'POST', '/api/whatsapp/lite/instancias', { name: 'Comunidade Contempladas' });
    await call('admin', 'POST', `/api/whatsapp/lite/instancias/${inst.data.id}/simular-conexao`, { phone: '5511977770000' });
    assert.equal((await call('gestor', 'GET', `/api/contempladas/comunidade/grupos?instancia=${inst.data.id}`)).status, 403);
    const groups = (await call('admin', 'GET', `/api/contempladas/comunidade/grupos?instancia=${inst.data.id}`)).data.groups;
    assert.equal(groups[0].id, '120363000000000001@g.us');
    // A lista separa o grupo de avisos (recebe as cartas) da comunidade em si (não recebe mensagens)
    assert.deepEqual(groups.map((g) => g.kind), ['avisos', 'grupo', 'comunidade']);
    assert.equal(groups[0].label, 'Comunidade Vero (teste) › Avisos');
    assert.equal(groups[2].sendable, false);
    // Pelo link de convite da comunidade: o CRM acha o grupo de avisos e confere se o número participa e é administrador
    const fakeLink = 'https://chat.whatsapp.com/TesteConviteVero01';
    assert.equal((await call('gestor', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: fakeLink })).status, 403);
    assert.equal((await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: 'https://exemplo.com/grupo' })).status, 400);
    const byLink = (await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: fakeLink })).data;
    assert.equal(byLink.ok, true);
    assert.equal(byLink.link.community, true);
    assert.equal(byLink.group.id, '120363000000000001@g.us');
    assert.equal(byLink.group.kind, 'avisos');
    assert.equal(byLink.admin, true);
    assert.deepEqual(byLink.warnings, []);
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { group_jid: '120363000000000002@g.us', group_kind: 'comunidade' } })).status, 400, 'a comunidade em si não recebe mensagens');
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { group_link: 'link-quebrado' } })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { group_jid: 'grupo-invalido' } })).status, 400);
    const saved = (await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { instance_id: inst.data.id, group_jid: groups[0].id, group_name: 'Comunidade Vero', modelo: 'Oferta {codigo}: {credito} com entrada de {entrada}' } })).data;
    assert.equal(saved.community.configured, true);
    assert.equal(saved.community.instance_connected, true);
    const tx3 = (await call('c1', 'POST', '/api/contempladas/comunidade/texto', { ids: [L.A1], comissao: 0 })).data;
    assert.match(tx3.text, /^Oferta CT\S+: R\$\s300\.000,00 com entrada de R\$\s90\.000,00$/);
    const sent = (await call('c1', 'POST', '/api/contempladas/comunidade/enviar', { ids: [L.A1], text: tx3.text })).data;
    assert.deepEqual(sent, { sent: true, simulated: true, group: 'Comunidade Vero' });
    assert.equal((await call('c1', 'GET', `/api/contempladas/${L.A1}`)).data.events[0].kind, 'comunidade');
    assert.equal((await call('c1', 'POST', '/api/contempladas/comunidade/enviar', { ids: [L.A1], text: 'curto' })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { modelo: '' } })).data.templates.modelo.includes('{credito}'), true, 'modelo padrão de volta');
    // Grupo escolhido antes do link (sem o tipo): no envio, o CRM confere uma vez; a comunidade em si vira o grupo de avisos dela
    const cfgKind = (await call('admin', 'GET', '/api/contempladas/config')).data.settings.comunidade;
    assert.equal(cfgKind.group_kind, 'avisos', 'o tipo do grupo fica salvo depois do primeiro envio');
    await call('admin', 'PUT', '/api/contempladas/config', { comunidade: { group_jid: '120363000000000002@g.us', group_name: 'Comunidade Vero', group_link: fakeLink } });
    const sentFix = (await call('c1', 'POST', '/api/contempladas/comunidade/enviar', { ids: [L.A1], text: tx3.text })).data;
    assert.deepEqual(sentFix, { sent: true, simulated: true, group: 'Comunidade Vero (teste) › Avisos' });
    const cfgFix = (await call('admin', 'GET', '/api/contempladas/config')).data.settings.comunidade;
    assert.deepEqual([cfgFix.group_jid, cfgFix.group_kind, cfgFix.group_link], ['120363000000000001@g.us', 'avisos', fakeLink]);

    // Compras: LP → aprovação por e-mail (link pessoal de cada aprovador) → painel de compras
    await call('admin', 'PUT', '/api/email/config', { host: '127.0.0.1', port: smtp.port, security: 'none', user: 'noreply@veroconsorciosbr.com.br', password: 'segredo' });
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { aprovadores: 'aprova@t.com, admin@t.com' })).status, 200);
    // Aviso de cada carta da LP num grupo do WhatsApp (ex.: VERO Notificações): validações, reconhecimento pelo link e teste
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { aviso_lp: { group_jid: 'grupo-invalido' } })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { aviso_lp: { group_jid: '120363000000000002@g.us', group_kind: 'comunidade' } })).status, 400, 'a comunidade em si não recebe mensagens');
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { aviso_lp: { group_link: 'link-quebrado' } })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/contempladas/config', { aviso_lp: { instance_id: 999999 } })).status, 400);
    const avisoLink = (await call('admin', 'POST', '/api/contempladas/comunidade/convite', { instance_id: inst.data.id, link: fakeLink, destino: 'aviso' })).data;
    assert.deepEqual([avisoLink.ok, avisoLink.group.kind], [true, 'avisos']);
    assert.equal((await call('gestor', 'POST', '/api/contempladas/compras/aviso-teste', { instance_id: inst.data.id, group_jid: '120363000000000003@g.us' })).status, 403);
    assert.equal((await call('admin', 'POST', '/api/contempladas/compras/aviso-teste', { instance_id: inst.data.id })).status, 400, 'sem grupo reconhecido');
    assert.deepEqual((await call('admin', 'POST', '/api/contempladas/compras/aviso-teste', { instance_id: inst.data.id, group_jid: '120363000000000003@g.us', group_name: 'VERO Notificações' })).data, { ok: true, simulated: true });
    const avCfg = (await call('admin', 'PUT', '/api/contempladas/config', {
      aviso_lp: { ativo: true, instance_id: inst.data.id, group_jid: '120363000000000003@g.us', group_name: 'VERO Notificações', group_kind: 'grupo', group_link: 'https://chat.whatsapp.com/ConviteNotificacoes01' },
    })).data.settings.aviso_lp;
    assert.deepEqual([avCfg.ativo, avCfg.instance_id, avCfg.group_jid, avCfg.group_name, avCfg.group_kind], [true, inst.data.id, '120363000000000003@g.us', 'VERO Notificações', 'grupo']);
    const lp = (body, ip) => call(null, 'POST', '/api/publico/compra-contemplada', body, { 'X-Forwarded-For': ip });
    const offer = {
      nome: 'Vendedor Teste Silva', telefone: '(11) 91234-5678', email: 'vendedor.cota@exemplo.com', administradora: 'Porto Seguro', segmento: 'imóvel', grupo: '1234', cota: '567',
      credito: 'R$ 250.000,00', parcelas_pagas: '30', parcelas_restantes: '150', valor_parcela: '1.800,00', saldo_devedor: '270.000', valor_desejado: '45 mil',
      utm: { utm_source: 'google', utm_campaign: 'compra-contemplada' }, pagina: 'https://veroconsorciosbr.com.br/vender-carta',
    };
    const PDFB64 = Buffer.from('%PDF-1.4 extrato da cota').toString('base64');
    assert.equal((await lp(offer, '10.9.0.1')).status, 400, 'aceite da privacidade');
    const trap = await lp({ ...offer, aceite_privacidade: true, website: 'http://spam' }, '10.9.0.2');
    assert.equal(trap.status, 200);
    assert.equal(trap.data.codigo, undefined, 'robô: nada gravado');
    const venda = {
      situacao_carta: 'contemplada', origem_carta: 'propria', preferencia_contato: 'WhatsApp', melhor_horario: 'Manhã', origem_lp: 'venda-carta-contemplada',
      versao_termo: '1.0', timestamp: '2026-12-24T12:00:00.000Z', aceite_politica_lgpd: true,
    };
    const in1 = await lp({ ...offer, ...venda, aceite_privacidade: true, extrato: { nome: 'extrato.pdf', tipo: 'application/pdf', base64: PDFB64 } }, '10.9.0.3');
    assert.equal(in1.status, 200, JSON.stringify(in1.data));
    assert.match(in1.data.codigo, /^CP/);
    assert.equal(in1.data.confirmacao_email, true, 'confirmação ao vendedor por e-mail');
    for (let i = 0; i < 6; i++) await lp({ nome: 'Robô' }, '10.9.0.9');
    assert.equal((await lp({ nome: 'Robô' }, '10.9.0.9')).status, 429, 'limite de envios por IP');
    // Só quem aprova vê as que aguardam; o painel principal não mostra
    assert.equal((await call('gestor', 'GET', '/api/contempladas/compras?status=pendente')).status, 403);
    const pend = (await call('admin', 'GET', '/api/contempladas/compras?status=pendente')).data;
    assert.equal(pend.rows.length, 1);
    const pid = pend.rows[0].id;
    assert.deepEqual([pend.rows[0].credit, pend.rows[0].asking_price, pend.rows[0].segment, pend.rows[0].has_extract, pend.rows[0].origin], [250000, 45000, 'imovel', 1, 'lp']);
    assert.equal((await call('gestor', 'GET', '/api/contempladas/compras')).data.rows.some((r) => r.id === pid), false);
    assert.equal((await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).status, 404);
    // E-mails de aprovação: um por aprovador, com o extrato anexado e os botões Aprovar e Recusar
    const raw = smtp.got.join('\n');
    assert.ok(raw.includes('RCPT TO:<aprova@t.com>') && raw.includes('RCPT TO:<admin@t.com>'));
    assert.ok(raw.includes('RCPT TO:<vendedor.cota@exemplo.com>'), 'confirmação ao vendedor');
    const sellerMail = mailBodies(smtp.got).split(/(?=<!doctype html>)/i).find((b) => b.includes(`Venda da sua carta · ${in1.data.codigo}`));
    assert.ok(sellerMail, 'e-mail de confirmação');
    assert.ok(sellerMail.includes('Recebemos a sua carta, Vendedor!') && sellerMail.includes(in1.data.codigo));
    assert.ok(sellerMail.includes('Contemplada') && sellerMail.includes('Carta própria') && sellerMail.includes('Pelo WhatsApp, pela manhã'));
    assert.ok(!sellerMail.includes('decisao.html') && !sellerMail.includes('91234-5678'), 'sem links de aprovação nem telefone');
    // Contato da Vero (a caixa das respostas), redes sociais e site; num endereço local, o logo sai em texto (sem imagens)
    assert.ok(sellerMail.includes('mailto:admin@veroconsorciosbr.com.br') && sellerMail.includes('Acompanhe a Vero nas redes sociais'), 'contato e redes');
    assert.ok(['https://www.instagram.com/veroconsorcios/', 'https://www.facebook.com/profile.php?id=61595209915390', 'https://www.linkedin.com/company/veroconsorcios',
      'https://www.youtube.com/@veroconsorcios', 'https://veroconsorciosbr.com.br/'].every((u) => sellerMail.includes(`href="${u}"`)), 'links das redes e do site');
    assert.ok(!sellerMail.includes('<img'), 'endereço local: sem imagens que não abririam na caixa de entrada');
    const avisos = (await call('admin', 'GET', '/api/whatsapp/avisos')).data.recent;
    assert.deepEqual([avisos[0].kind, avisos[0].status, avisos[0].user_name], ['compra_lp', 'simulada', 'grupo "VERO Notificações"']);
    assert.equal(avisos[1].kind, 'compra_lp_teste');
    assert.ok(raw.includes('filename="extrato.pdf"'));
    const tokens = [...new Set([...mailBodies(smtp.got).matchAll(/compra\/decisao\.html\?t=([A-Za-z0-9._-]+)/g)].map((m) => m[1]))];
    assert.equal(tokens.length, 2, 'link pessoal de cada aprovador');
    const info = (await call(null, 'GET', `/api/publico/compra-contemplada/decisao?token=${tokens[0]}`)).data;
    assert.equal(info.status, 'pendente');
    assert.equal(info.carta.credito, 250000);
    assert.equal(info.extrato, 'extrato.pdf');
    assert.ok(['aprova@t.com', 'admin@t.com'].includes(info.aprovador));
    assert.equal((await call(null, 'GET', '/api/publico/compra-contemplada/decisao?token=1.xxxxxxxxxxxxxxxxxxxxxxxxxxxx')).status, 404);
    const csrf = await fetch(`${base}/api/publico/compra-contemplada/decisao`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tokens[0], acao: 'aprovar' }) });
    assert.equal(csrf.status, 403, 'a página manda o cabeçalho do CRM');
    const dec = (await call(null, 'POST', '/api/publico/compra-contemplada/decisao', { token: tokens[0], acao: 'aprovar' })).data;
    assert.deepEqual([dec.ok, dec.status], [true, 'em_analise']);
    assert.equal((await call(null, 'POST', '/api/publico/compra-contemplada/decisao', { token: tokens[1], acao: 'recusar' })).data.ja_decidida, true);
    const panel = (await call('gestor', 'GET', '/api/contempladas/compras')).data;
    assert.equal(panel.rows.find((r) => r.id === pid).status, 'em_analise');
    const pd = (await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).data;
    assert.deepEqual(pd.events.map((e) => e.kind).reverse(), ['entrada_lp', 'email_aprovacao', 'email_vendedor', 'whatsapp_aviso', 'aprovada']);
    assert.match(pd.events.find((e) => e.kind === 'email_vendedor').note, /^Confirmação enviada ao vendedor/);
    assert.equal(pd.events.find((e) => e.kind === 'whatsapp_aviso').note, 'Aviso enviado no grupo "VERO Notificações" do WhatsApp (modo de teste).');
    assert.equal(pd.meta.utm.utm_campaign, 'compra-contemplada');
    assert.deepEqual(pd.meta.lp, {
      situacao: 'contemplada', origem_carta: 'propria', contato: 'WhatsApp', horario: 'pela manhã', origem_lp: 'venda-carta-contemplada', sem_extrato: false, termo: '1.0', aceite_em: '2026-12-24T12:00:00.000Z',
    });
    assert.equal(pd.steps.length, 4);
    assert.ok(pd.owner_name);
    // Recusa pelo link do e-mail (com o motivo) e decisão na tela do CRM
    const in2 = await lp({ ...offer, nome: 'Outro Vendedor', telefone: '11 93456-0001', aceite_privacidade: true }, '10.9.0.4');
    const in3 = await lp({ ...offer, nome: 'Terceiro Vendedor', telefone: '11 93456-0002', aceite_privacidade: true }, '10.9.0.5');
    assert.deepEqual([in2.status, in3.status], [200, 200]);
    const toks2 = [...new Set([...mailBodies(smtp.got).matchAll(/compra\/decisao\.html\?t=([A-Za-z0-9._-]+)/g)].map((m) => m[1]))].filter((t) => !tokens.includes(t));
    assert.equal(toks2.length, 4);
    const pend2 = (await call('admin', 'GET', '/api/contempladas/compras?status=pendente')).data.rows;
    const id2 = pend2.find((r) => r.seller_name === 'Outro Vendedor').id;
    const id3 = pend2.find((r) => r.seller_name === 'Terceiro Vendedor').id;
    const t2 = toks2.find((t) => t.startsWith(`${id2}.`));
    assert.equal((await call(null, 'POST', '/api/publico/compra-contemplada/decisao', { token: t2, acao: 'recusar', motivo: 'Valor fora do mercado' })).data.status, 'recusada');
    assert.equal((await call('admin', 'GET', '/api/contempladas/compras?status=recusada')).data.rows[0].decline_reason, 'Valor fora do mercado');
    assert.equal((await call('gestor', 'POST', `/api/contempladas/compras/${id3}/decisao`, { acao: 'aprovar' })).status, 403);
    assert.equal((await call('admin', 'POST', `/api/contempladas/compras/${id3}/decisao`, { acao: 'aprovar' })).data.status, 'em_analise');
    assert.equal((await call('admin', 'POST', `/api/contempladas/compras/${id3}/decisao`, { acao: 'aprovar' })).status, 400, 'já decidida');

    // Compra cadastrada pela equipe entra direto em análise
    assert.equal((await call('c1', 'POST', '/api/contempladas/compras', { seller_name: 'X' })).status, 403);
    const manual = await call('gestor', 'POST', '/api/contempladas/compras', { seller_name: 'Vendedor Manual', seller_phone: '11 94567-1200', administrator_name: 'Bradesco', segment: 'veiculo', credit: '90.000,00', asking_price: '20.000,00' });
    assert.equal(manual.status, 200, JSON.stringify(manual.data));
    assert.equal((await call('gestor', 'GET', `/api/contempladas/compras/${manual.data.id}`)).data.status, 'em_analise');

    // Proposta de compra: valor da oferta, link (vira "Proposta enviada"), visita da equipe não conta, aceite do vendedor
    assert.match((await call('gestor', 'POST', `/api/contempladas/compras/${pid}/link`, {})).data.error, /valor da oferta/);
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/compras/${pid}`, { offered_price: '42.000,00', offer_valid_until: '2099-01-01' })).status, 200);
    const link = (await call('gestor', 'POST', `/api/contempladas/compras/${pid}/link`, {})).data;
    assert.match(link.url, /\/compra\/[A-Za-z0-9_-]{16,64}$/);
    assert.equal((await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).data.status, 'proposta');
    const team = (await call(null, 'GET', `/api/publico/compra?token=${link.token}&equipe=1`)).data;
    assert.equal(team.oferta.valor, 42000);
    assert.equal((await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).data.link_views, 0, 'a equipe não conta como abertura');
    const seen = (await call(null, 'GET', `/api/publico/compra?token=${link.token}`)).data;
    assert.equal(seen.nome, 'Vendedor');
    assert.equal(seen.passos.length, 4);
    assert.ok(!JSON.stringify(seen).includes('91234-5678'), 'sem o telefone do vendedor na página');
    const pd2 = (await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).data;
    assert.equal(pd2.link_views, 1);
    assert.equal(pd2.events[0].kind, 'link_aberto');
    assert.equal((await call(null, 'GET', '/api/publico/compra?token=invalido')).status, 404);
    const acc = await fetch(`${base}/api/publico/compra/aceite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: link.token }) });
    assert.equal(acc.status, 403, 'a página manda o cabeçalho do CRM');
    assert.deepEqual((await call(null, 'POST', '/api/publico/compra/aceite', { token: link.token })).data, { ok: true });
    assert.equal((await call(null, 'POST', '/api/publico/compra/aceite', { token: link.token })).data.ja_aceita, true);
    assert.equal((await call('gestor', 'GET', `/api/contempladas/compras/${pid}`)).data.status, 'negociacao');
    // Etapas: perdida pede o motivo; comprada fecha a página
    assert.equal((await call('gestor', 'POST', `/api/contempladas/compras/${pid}/etapa`, { status: 'perdida' })).status, 400);
    assert.equal((await call('gestor', 'POST', `/api/contempladas/compras/${pid}/etapa`, { status: 'comprada' })).status, 200);
    assert.equal((await call(null, 'GET', `/api/publico/compra?token=${link.token}`)).data.encerrada, true);
    assert.equal((await call('gestor', 'POST', `/api/contempladas/compras/${id2}/etapa`, { status: 'proposta' })).status, 400, 'recusada não entra no funil');
    // Extrato anexado: download na tela
    const ex = await fetch(`${base}/api/contempladas/compras/${pid}/extrato`, { headers: { Cookie: sessions.gestor } });
    assert.equal(ex.status, 200);
    assert.equal(ex.headers.get('content-type'), 'application/pdf');
    assert.equal(await ex.text(), '%PDF-1.4 extrato da cota');

    // Leitor de extrato: texto colado (padrões, sem IA)
    const texto = 'Extrato da cota\nAdministradora: Porto Seguro\nSegmento: Imóvel\nGrupo: 1234 Cota: 567\nCrédito atualizado: R$ 250.000,00\nParcelas pagas: 30\nParcelas a pagar: 150\nValor da parcela: R$ 1.850,00\nSaldo devedor: R$ 277.500,00\nValor pago: R$ 55.000,00\nCota contemplada em 10/05/2026';
    assert.equal((await call('c1', 'POST', '/api/contempladas/extrato', { texto })).status, 403);
    const rx = (await call('gestor', 'POST', '/api/contempladas/extrato', { texto })).data;
    assert.equal(rx.via, 'texto');
    assert.deepEqual(rx.fields, { administradora: 'Porto Seguro', grupo: '1234', cota: '567', credito: 250000, parcelas_pagas: 30, parcelas_restantes: 150, valor_parcela: 1850, saldo_devedor: 277500, valor_pago: 55000, contemplada: true, segmento: 'imovel' });
    const noAi = (await call('gestor', 'POST', '/api/contempladas/extrato', { arquivo: { nome: 'extrato.pdf', tipo: 'application/pdf', base64: PDFB64 } })).data;
    assert.equal(noAi.ok, false);
    assert.match(noAi.reason, /IA/);
    // Arquivo (PDF) lido pela IA do CRM (Gemini simulado): só os campos da cota, nada de dado pessoal
    const seenReq = [];
    llm.setGeminiFetch(async (url, init) => {
      const body = JSON.parse(init.body);
      seenReq.push(body);
      const json = { administradora: 'Porto Seguro', segmento: 'imovel', credito: 'R$ 250.000,00', parcelas_pagas: 30, parcelas_restantes: '150 parcelas', valor_parcela: 1850.5, contemplada: 'sim', nome: 'Fulano de Tal', cpf: '123.456.789-00' };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: `\`\`\`json\n${JSON.stringify(json)}\n\`\`\`` }] } }] }) };
    });
    await call('admin', 'PUT', '/api/ia/config', { enabled: true, provider: 'gemini', gemini_api_key: 'AIza-teste-extrato' });
    const ai = (await call('gestor', 'POST', '/api/contempladas/extrato', { arquivo: { nome: 'extrato.pdf', tipo: 'application/pdf', base64: PDFB64 } })).data;
    assert.equal(ai.via, 'ia', JSON.stringify(ai));
    assert.deepEqual(ai.fields, { administradora: 'Porto Seguro', segmento: 'imovel', credito: 250000, parcelas_pagas: 30, parcelas_restantes: 150, valor_parcela: 1850.5, contemplada: true });
    assert.equal(seenReq[0].contents[0].parts[0].inlineData.mimeType, 'application/pdf');
    assert.equal((await call('gestor', 'POST', '/api/contempladas/extrato', { arquivo: { nome: 'virus.exe', tipo: 'application/x-msdownload', base64: PDFB64 } })).status, 400);

    // Confirmação ao vendedor: no máximo 3 por e-mail em 24 horas (o formulário é público); sem e-mail, só fica registrado
    const in4 = await lp({ ...offer, nome: 'Quarto Vendedor', email: 'Vendedor.Cota+4@exemplo.com', telefone: '11 93456-0003', aceite_privacidade: true }, '10.9.0.6');
    assert.deepEqual([in4.status, in4.data.confirmacao_email], [200, false]);
    const in5 = await lp({ ...offer, ...venda, situacao_carta: 'nao_sei', nome: 'Sem Email', email: '', telefone: '11 93456-0004', aceite_privacidade: true }, '10.9.0.7');
    assert.deepEqual([in5.status, in5.data.confirmacao_email], [200, false]);
    const pend5 = (await call('admin', 'GET', '/api/contempladas/compras?status=pendente')).data.rows;
    const ev = async (name) => (await call('admin', 'GET', `/api/contempladas/compras/${pend5.find((r) => r.seller_name === name).id}`)).data;
    const d4 = await ev('Quarto Vendedor');
    assert.match(d4.events.find((e) => e.kind === 'email_vendedor').note, /já recebeu 3 confirmações nas últimas 24 horas/);
    const d5 = await ev('Sem Email');
    assert.equal(d5.events.find((e) => e.kind === 'email_vendedor').note, 'Sem e-mail do vendedor: confirmação não enviada.');
    assert.deepEqual([d5.meta.lp.situacao, d5.meta.lp.sem_extrato], ['nao_informada', true]);
    // Texto do aviso no grupo: situação, valores e extrato, sem telefone nem e-mail do vendedor
    const contBuy = require('../server/services/contemplated-buy');
    const aviso = contBuy.noticeText(
      { code: 'CP-000099', seller_name: 'Maria <b>Souza</b>', seller_phone: '5511912345678', seller_email: 'maria@exemplo.com', administrator_name: 'Porto Seguro', credit: 250000, asking_price: 45000, extract_name: null },
      contBuy.lpInfo({ situacao_carta: 'em_andamento', origem_carta: 'intermediacao', preferencia_contato: 'Ligação', melhor_horario: 'Tarde', origem_lp: 'venda-carta-contemplada' }, false),
      { utm: { utm_source: 'google', utm_campaign: 'contempladas' } }, 'https://crm.vero.test',
    );
    assert.match(aviso, /^📥 \*CARTA OFERECIDA PELA LP\* · CP-000099/);
    for (const part of ['*Situação:* Em andamento', '*Origem:* intermediação', '*Administradora:* Porto Seguro', '*Crédito:* R$', '*Quer receber:* R$', '⚠️ *Sem extrato:* triagem manual',
      '*Vendedor:* Maria · prefere ligação, à tarde', '*Origem do envio:* venda-carta-contemplada · google / contempladas', 'https://crm.vero.test/#/contemplada/compras?status=pendente']) {
      assert.ok(aviso.includes(part), `aviso: ${part}`);
    }
    assert.ok(!aviso.includes('912345678') && !aviso.includes('maria@exemplo.com'), 'sem telefone nem e-mail no grupo');
    // Texto livre com link (administradora, UTM) não vira link no grupo
    const aviso2 = contBuy.noticeText(
      { code: 'CP-000098', seller_name: 'www.golpe.com', administrator_name: 'Itaú acesse golpe.com/pix', credit: null, asking_price: 1000, extract_name: 'x.pdf' },
      contBuy.lpInfo({ origem_lp: 'lp.golpe.com' }, true), { utm: { utm_source: 'http://golpe.com', utm_campaign: 'promo' } }, 'https://crm.vero.test',
    );
    assert.ok(!aviso2.includes('golpe.com') && aviso2.includes('*Administradora:* informada (confira no CRM)') && aviso2.includes('*Vendedor:* nome no CRM'), aviso2);
    // Aviso desligado não envia; um "nome" com link não vai para o e-mail do vendedor (saudação sem nome)
    await call('admin', 'PUT', '/api/contempladas/config', { aviso_lp: { ativo: false } });
    // Com o endereço público do CRM, o e-mail ao vendedor leva o logo da Vero e os ícones das redes servidos pelo CRM
    assert.equal((await call('admin', 'PUT', '/api/google/config', { client_id: '', public_url: 'https://crm.vero.test' })).status, 200);
    const in6 = await lp({ ...offer, nome: 'www.golpe.com', email: 'sexto@exemplo.com', telefone: '11 93456-0006', aceite_privacidade: true }, '10.9.0.8');
    assert.deepEqual([in6.status, in6.data.confirmacao_email], [200, true]);
    const mail6 = mailBodies(smtp.got).split(/(?=<!doctype html>)/i).find((b) => b.includes(`Venda da sua carta · ${in6.data.codigo}`));
    assert.ok(mail6 && mail6.includes('Recebemos a sua carta!') && !mail6.includes('golpe'), 'saudação sem o nome com link');
    assert.ok(mail6.includes('<img src="https://crm.vero.test/img/vero-logo-dark.png"') && mail6.includes('https://crm.vero.test/img/redes/instagram.png'), 'logo e ícones pelo endereço público');
    for (const f of ['vero-logo-dark.png', 'redes/instagram.png', 'redes/facebook.png', 'redes/linkedin.png', 'redes/youtube.png']) {
      const r = await fetch(`${base}/img/${f}`);
      assert.deepEqual([r.status, r.headers.get('content-type')], [200, 'image/png'], `imagem pública ${f}`);
    }
    const pend6 = (await call('admin', 'GET', '/api/contempladas/compras?status=pendente')).data.rows;
    const d6 = (await call('admin', 'GET', `/api/contempladas/compras/${pend6.find((r) => r.seller_name === 'www.golpe.com').id}`)).data;
    assert.equal(d6.events.some((e) => e.kind === 'whatsapp_aviso'), false, 'aviso desligado');
  } finally {
    llm.setGeminiFetch(null);
    await call('admin', 'PUT', '/api/ia/config', { enabled: false, clear_gemini_key: true });
    await call('admin', 'PUT', '/api/whatsapp/lite/config', { sandbox: false });
    await call('admin', 'PUT', '/api/email/config', { host: '', user: '', password: '', clear_password: true });
    await call('admin', 'PUT', '/api/google/config', { client_id: '', public_url: '' });
    smtp.close();
    ct.site?.close();
    delete process.env.CONT_ALLOW_LOCAL;
    delete process.env.CONT_PACE;
  }
});

test('Tela Contemplada: base de termos padroniza administradora e segmento (gerais e do parceiro), refaz o estoque e a coleta seguinte reconhece as mesmas cartas', async () => {
  const T = require('../server/services/contemplated-terms');
  // Regra fixa: "Consórcio(s)" sai do começo ou do fim do nome (e "Administradora de Consórcios", "S.A.", "Ltda.")
  assert.deepEqual(['Consórcio Magalu', 'HS Consórcios', 'Consórcio Banco do Brasil', 'Bradesco Administradora de Consórcios Ltda.', 'Itaú Consórcios S.A.', 'Consórcio', 'Embracon'].map(T.cleanAdminName),
    ['MAGALU', 'HS', 'BANCO DO BRASIL', 'BRADESCO', 'ITAÚ', 'CONSÓRCIO', 'EMBRACON']);
  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await contPartnerSite();
  const P = site.url;
  try {
    Object.assign(site.st.custom, {
      T1: site.card('T1', 'Consórcio Magalu', 'Bens Imóveis', '150.000,00', '45.000,00', 100, '1.500,00'),
      T2: site.card('T2', 'Magazine Luiza', 'bens móveis', '60.000,00', '15.000,00', 50, '1.300,00'),
      T3: site.card('T3', 'HS Consórcios', 'Imóvel', '120.000,00', '30.000,00', 80, '1.600,00'),
      T4: site.card('T4', 'Consórcio Banco do Brasil', 'Imóvel', '90.000,00', '25.000,00', 70, '1.400,00'),
      T5: site.card('T5', 'Embracon', 'Linha amarela', '200.000,00', '60.000,00', 90, '2.400,00'),
    });
    site.st.page1 = ['T1', 'T2', 'T3', 'T4', 'T5'];
    site.st.page2 = [];
    const pt = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Termos', site: P, auth_mode: 'form', login_url: `${P}/login`, username: 'parceiro@x.com', password: 'segredo' });
    assert.equal(pt.status, 200, JSON.stringify(pt.data));
    // Sem código nem link na página: a carta é reconhecida pela assinatura (que usa o nome da administradora)
    const fields = {
      administradora: { path: './/span[@class="adm"]' }, segmento: { path: './/span[@class="seg"]' }, credito: { path: './/p[@class="credito"]' },
      entrada: { path: './/p[@class="entrada"]' }, parcelas: { path: './/p[@class="parcelas"]' },
    };
    const src = await call('gestor', 'POST', `/api/contempladas/parceiros/${pt.data.id}/fontes`, { name: 'Estoque termos', url: `${P}/estoque?pagina={pagina}`, item_path: '//div[contains(@class,"carta")]', fields, max_pages: 2 });
    assert.equal(src.status, 200, JSON.stringify(src.data));
    const collect = async () => (await call('gestor', 'POST', `/api/contempladas/fontes/${src.data.id}/coletar`, {})).data;
    const first = await collect();
    assert.equal(first.done, true, JSON.stringify(first).slice(0, 400));
    const rows = async () => (await call('c1', 'GET', `/api/contempladas?parceiro=${pt.data.id}&limit=50&comissao=0&status=todas`)).data.rows;
    const byCredit = async () => Object.fromEntries((await rows()).map((r) => [r.credit, r]));
    let r = await byCredit();
    assert.equal(Object.keys(r).length, 5);
    assert.deepEqual([r[150000].administrator_name, r[60000].administrator_name, r[120000].administrator_name, r[90000].administrator_name], ['MAGALU', 'MAGAZINE LUIZA', 'HS', 'BANCO DO BRASIL']);
    assert.deepEqual([r[150000].segment, r[60000].segment, r[200000].segment], ['imovel', 'veiculo', 'imovel'], '"bens móveis" é veículo; "linha amarela" ainda não é conhecido');
    assert.ok(r[60000].external_key.startsWith('h:'));

    // Acesso: só líder e administrador
    assert.equal((await call('c1', 'GET', '/api/contempladas/termos')).status, 403);
    assert.equal((await call('c1', 'POST', '/api/contempladas/termos', { kind: 'administradora', term: 'X', replacement: 'Y' })).status, 403);
    // O que os parceiros escreveram (lido do site → como ficou no CRM)
    const ov = (await call('gestor', 'GET', '/api/contempladas/termos')).data;
    assert.deepEqual(ov.terms, []);
    const seenML = ov.seen.find((x) => x.kind === 'administradora' && x.value === 'Magazine Luiza');
    assert.deepEqual([seenML.partner_name, seenML.result, seenML.count], ['Parceiro Termos', 'MAGAZINE LUIZA', 1]);
    assert.ok(ov.seen.some((x) => x.kind === 'segmento' && x.value === 'Linha amarela' && x.result === 'Imóvel'));

    // Termo geral: "Magazine Luiza" → "Magalu"; o estoque é refeito na hora (com o evento no histórico da carta)
    const t1 = await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'administradora', term: 'magazine  luiza', replacement: 'Magalu' });
    assert.equal(t1.status, 200, JSON.stringify(t1.data));
    assert.equal(t1.data.applied.changed, 1);
    r = await byCredit();
    assert.equal(r[60000].administrator_name, 'MAGALU');
    const ev = (await call('c1', 'GET', `/api/contempladas/${r[60000].id}`)).data.events[0];
    assert.equal(ev.kind, 'padronizada');
    assert.deepEqual(ev.changes.administrator_name, { de: 'MAGAZINE LUIZA', para: 'MAGALU' });
    assert.equal((await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'administradora', term: 'Magazine Luiza', replacement: 'Outra' })).status, 400, 'termo repetido');
    assert.equal((await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'segmento', term: 'Pesados', replacement: 'Barcos' })).status, 400, 'segmento padrão: imóvel, veículo ou serviços');
    assert.equal((await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'cor', term: 'X', replacement: 'Y' })).status, 400);
    assert.equal((await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'administradora', term: 'Y', replacement: 'Z', partner_id: 999999 })).status, 400);

    // Termo do parceiro: "Linha amarela" → Veículo (só para este parceiro); "contém" acha a palavra dentro do nome
    const t2 = await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'segmento', term: 'Linha amarela', replacement: 'Veículo', partner_id: pt.data.id });
    assert.equal(t2.status, 200, JSON.stringify(t2.data));
    const t3 = await call('gestor', 'POST', '/api/contempladas/termos', { kind: 'administradora', term: 'Banco do Brasil', mode: 'contem', replacement: 'BB', partner_id: pt.data.id });
    assert.equal(t3.status, 200, JSON.stringify(t3.data));
    r = await byCredit();
    assert.deepEqual([r[200000].segment, r[90000].administrator_name], ['veiculo', 'BB']);
    const terms = (await call('gestor', 'GET', '/api/contempladas/termos')).data.terms;
    assert.deepEqual(terms.map((t) => [t.kind, t.term, t.replacement_label, t.partner_name, t.mode]).sort(), [
      ['administradora', 'Banco do Brasil', 'BB', 'Parceiro Termos', 'contem'],
      ['administradora', 'magazine luiza', 'MAGALU', null, 'igual'],
      ['segmento', 'Linha amarela', 'Veículo', 'Parceiro Termos', 'igual'],
    ]);
    // Painel e junção: "Magalu" uma vez só na lista de administradoras
    const list = (await call('c1', 'GET', `/api/contempladas?parceiro=${pt.data.id}&limit=50&comissao=0`)).data;
    assert.equal(list.administradoras.filter((a) => a === 'MAGALU').length, 1);
    assert.equal((await call('c1', 'GET', `/api/contempladas?parceiro=${pt.data.id}&administradora=Magalu&comissao=0`)).data.rows.length, 2);

    // Coleta seguinte: as mesmas cartas (nenhuma nova, nenhuma sumiu) mesmo com os nomes padronizados
    const again = await collect();
    assert.equal(again.done, true);
    const run = (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${src.data.id}`)).data.runs[0];
    assert.deepEqual([run.inserted, run.found], [0, 5], JSON.stringify(run));
    assert.equal((await rows()).length, 5);

    // Carta manual digitada com o nome do parceiro: o termo geral vale também
    const man = await call('gestor', 'POST', '/api/contempladas', { segment: 'veiculo', administrator_name: 'Consórcio Magazine Luiza', credit: 40000, down_payment: 9000, term: 40, installment: 1100 });
    assert.equal(man.status, 200, JSON.stringify(man.data));
    assert.equal((await call('c1', 'GET', `/api/contempladas/${man.data.id}`)).data.administrator_name, 'MAGALU');

    // Sem o termo, volta o nome lido do site (o original fica guardado)
    assert.equal((await call('gestor', 'DELETE', `/api/contempladas/termos/${t1.data.id}`)).data.applied.changed, 1);
    r = await byCredit();
    assert.equal(r[60000].administrator_name, 'MAGAZINE LUIZA');
    const ap = await call('gestor', 'POST', '/api/contempladas/termos/aplicar', {});
    assert.deepEqual([ap.status, ap.data.changed], [200, 0], 'já padronizado');
    await call('gestor', 'DELETE', `/api/contempladas/termos/${t2.data.id}`);
    await call('gestor', 'DELETE', `/api/contempladas/termos/${t3.data.id}`);
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/${man.data.id}`, { status: 'indisponivel' })).status, 200);
  } finally {
    site.close();
  }
});

/**
 * Site de parceiro para o scraper: tabela sem <tbody> com "Próxima" (que fica desativado na última página), vitrine com
 * "Carregar mais" (o trecho seguinte em JSON), rolagem com rel="next", página ASP.NET (__doPostBack) e botão só de JavaScript.
 */
async function scraperSite() {
  const http = require('node:http');
  const st = { hits: [] };
  const row = (adm, cred, ent, n, parc) => `<tr><td>${adm}</td><td>R$ ${cred}</td><td>R$ ${ent}</td><td>${n} x R$ ${parc}</td></tr>`;
  const table = (id, rows) => `<table id="${id}" class="gv"><tr><th>Administradora</th><th>Crédito</th><th>Entrada</th><th>Parcelas</th></tr>${rows.join('')}</table>`;
  const G1 = [row('Caixa', '150.000,00', '40.000,00', 120, '1.100,00'), row('Caixa', '160.000,00', '42.000,00', 120, '1.150,00'), row('Rodobens', '170.000,00', '45.000,00', 150, '1.000,00')];
  const G2 = [row('Rodobens', '180.000,00', '47.000,00', 150, '1.050,00'), row('Ademicon', '190.000,00', '50.000,00', 180, '980,00')];
  const card = (id, adm, cred, ent) => `<div class="carta"><b class="adm">${adm}</b><span class="cred">R$ ${cred}</span><span class="ent">R$ ${ent}</span><a href="/vitrine/carta/${id}">ver</a></div>`;
  const V = [card(1, 'Porto', '210.000,00', '60.000,00'), card(2, 'Porto', '220.000,00', '61.000,00'), card(3, 'Itaú', '230.000,00', '62.000,00'), card(4, 'Itaú', '240.000,00', '63.000,00'), card(5, 'Itaú', '250.000,00', '64.000,00'), card(6, 'Embracon', '260.000,00', '65.000,00')];
  const R = [card(11, 'Magalu', '50.000,00', '15.000,00'), card(12, 'Magalu', '51.000,00', '15.500,00'), card(13, 'Magalu', '52.000,00', '16.000,00'), card(14, 'Magalu', '53.000,00', '16.500,00')];
  const A1 = [row('Sicredi', '300.000,00', '90.000,00', 200, '1.300,00'), row('Sicredi', '310.000,00', '93.000,00', 200, '1.350,00')];
  const A2 = [row('Sicoob', '320.000,00', '96.000,00', 200, '1.400,00')];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      st.hits.push(`${req.method} ${u.pathname}`);
      const send = (status, type, text) => {
        res.writeHead(status, { 'Content-Type': type });
        res.end(text);
      };
      const page = (inner, head = '') => `<!DOCTYPE html><html><head><title>Cotas</title>${head}</head><body><h2 class="titulo">Ofertas</h2>${inner}</body></html>`;
      if (u.pathname === '/grade') {
        const p = Number(u.searchParams.get('p') || 1);
        const next = p === 1 ? '<li><a id="prox" href="/grade?p=2">Próxima ›</a></li>' : '<li class="disabled"><a id="prox" href="#">Próxima ›</a></li>';
        return send(200, 'text/html; charset=utf-8', page(`${table('grid', p === 1 ? G1 : G2)}<ul class="pagination">${next}</ul>`));
      }
      if (u.pathname === '/vitrine') return send(200, 'text/html', page(`<div id="lista">${V.slice(0, 3).join('')}</div><button id="mais" type="button" data-url="/vitrine/mais?offset=3">Carregar mais</button>`));
      if (u.pathname === '/vitrine/mais') {
        if (u.searchParams.get('offset') === '3') return send(200, 'application/json', JSON.stringify({ html: V.slice(3, 5).join(''), next: '/vitrine/mais?offset=5' }));
        return send(200, 'application/json', JSON.stringify({ html: V.slice(5).join(''), has_more: false }));
      }
      if (u.pathname === '/rolagem') {
        const p = Number(u.searchParams.get('pg') || 1);
        return send(200, 'text/html', page(`<div id="feed">${(p === 1 ? R.slice(0, 2) : R.slice(2)).join('')}</div>`, p === 1 ? '<link rel="next" href="/rolagem?pg=2">' : ''));
      }
      if (u.pathname === '/aspx') {
        const f = new URLSearchParams(body);
        const second = req.method === 'POST' && f.get('__EVENTTARGET') === 'gv$lnkProx' && f.get('__VIEWSTATE') === 'vs1' && f.get('__EVENTVALIDATION') === 'ev1';
        const pager = second ? '<a id="lnkProx" class="aspNetDisabled">Próxima</a>' : '<a id="lnkProx" href="javascript:__doPostBack(&#39;gv$lnkProx&#39;,&#39;&#39;)">Próxima</a>';
        return send(200, 'text/html', page(`<form method="post" action="./aspx" id="form1"><input type="hidden" name="__VIEWSTATE" value="${second ? 'vs2' : 'vs1'}"><input type="hidden" name="__EVENTVALIDATION" value="ev1">${table('gv', second ? A2 : A1)}${pager}</form>`));
      }
      if (u.pathname === '/js') return send(200, 'text/html', page(`${table('t', G1)}<button id="maisjs" onclick="carregar()">Carregar mais</button>`));
      return send(404, 'text/plain', 'nada');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { st, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('Tela Contemplada: scraper com o HTML da página anexado (todas as linhas da tabela, XPath copiado do navegador) e navegação da listagem (próxima página, carregar mais, rolar para baixo, __doPostBack)', async () => {
  const hx = require('../server/services/htmlxpath');
  // Leitura como o navegador: a tabela sem <tbody> ganha o tbody, a página sem <html>/<body> ganha os dois, e o caminho
  // a partir da página pode ser lido dentro da carta
  const d1 = hx.parseHtml('<table id="t"><tr><td>1</td><td>a</td></tr><tr><td>2</td><td>b</td></tr></table>');
  assert.equal(hx.xpathNodes('//*[@id="t"]/tbody/tr', d1).length, 2);
  assert.equal(hx.xpathText('/html/body/table/tbody/tr[2]/td[2]', d1), 'b');
  const row2 = hx.xpathNodes('//tr', d1)[1];
  assert.equal(hx.xpathText('//td[2]', row2), 'a', 'com "//" o caminho começa na página');
  assert.equal(hx.squash(hx.toStr(hx.xpathInside('//td[2]', row2))), 'b', 'lido dentro da carta');

  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await scraperSite();
  const S = site.url;
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Scraper', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    // Testar acesso: sem login, abre a página das cotas como visitante
    const acc = (await call('gestor', 'POST', '/api/contempladas/parceiros/testar-acesso', { id: p.data.id, test_url: `${S}/grade` })).data;
    assert.equal(acc.ok, true, JSON.stringify(acc));
    assert.deepEqual([acc.page.title, acc.page.status, acc.page.asks_password], ['Cotas', 200, false]);
    assert.equal((await call('c1', 'POST', '/api/contempladas/parceiros/testar-acesso', { id: p.data.id })).status, 403);

    // XPath copiado do Chrome (com tbody e tr[2]) numa tabela que vem sem <tbody>: todas as linhas, cada campo na sua linha
    const chrome = (n) => `//*[@id="grid"]/tbody/tr[2]/td[${n}]`;
    const gradeBody = {
      partner_id: p.data.id, name: 'Grade', url: `${S}/grade`, segment: 'imovel', item_path: '//*[@id="grid"]/tbody/tr[2]',
      fields: { administradora: { path: chrome(1) }, credito: { path: chrome(2) }, entrada: { path: chrome(3) }, parcelas: { path: chrome(4) } },
    };
    const t1 = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', gradeBody)).data;
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 800));
    assert.equal(t1.items_found, 3, 'as 3 linhas da tabela, não só a primeira');
    assert.deepEqual(t1.list.map((x) => x.credito), [150000, 160000, 170000]);
    assert.equal(t1.adjusted, true);
    assert.ok(t1.notes.some((n) => /um item só/.test(n)), t1.notes.join(' | '));
    assert.equal(t1.effective.item_path, '//*[@id="grid"]/tbody/tr[td]');
    assert.equal(t1.effective.fields.credito.path, 'td[2]');
    assert.deepEqual([t1.nav.mode, t1.nav.pages.length], ['nenhuma', 1], 'sem nenhuma ação: só a primeira página');

    // Carta = a tabela inteira e campos com "//td[n]" (que liam sempre a primeira linha): cada linha com o seu valor
    const t2 = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { ...gradeBody, item_path: '//table[@id="grid"]', fields: { credito: { path: '//td[2]' }, entrada: { path: '//td[3]' } } })).data;
    assert.deepEqual([t2.items_found, t2.list.map((x) => x.entrada)], [3, [40000, 42000, 45000]], JSON.stringify(t2.notes));
    assert.equal(t2.effective.fields.entrada.path, './/td[3]');

    // Navegação: o botão de próxima página precisa do XPath, e os botões valem só para a página HTML
    const newSrc = (b) => call('gestor', 'POST', `/api/contempladas/parceiros/${p.data.id}/fontes`, b);
    assert.equal((await newSrc({ ...gradeBody, nav_mode: 'proxima' })).status, 400, 'sem o XPath do botão');
    assert.equal((await newSrc({ ...gradeBody, nav_mode: 'pular' })).status, 400);
    assert.equal((await newSrc({ ...gradeBody, mode: 'json', item_path: 'itens', nav_mode: 'carregar_mais', nav_xpath: '//a' })).status, 400);
    const runOf = async (id) => {
      const c = (await call('gestor', 'POST', `/api/contempladas/fontes/${id}/coletar`, {})).data;
      assert.equal(c.done, true, JSON.stringify(c));
      return (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${id}`)).data.runs[0];
    };

    // Próxima página (XPath): segue o botão até ele ficar desativado
    const tn = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { ...gradeBody, nav_mode: 'proxima', nav_xpath: '//a[@id="prox"]', max_pages: 10 })).data;
    assert.deepEqual(tn.nav.pages.map((x) => [x.n, x.items, x.fresh]), [[1, 3, 3], [2, 2, 2]], JSON.stringify(tn.nav));
    assert.match(tn.nav.end, /desativado/);
    const g = await newSrc({ ...gradeBody, nav_mode: 'proxima', nav_xpath: '//a[@id="prox"]', max_pages: 10 });
    assert.equal(g.status, 200, JSON.stringify(g.data));
    let run = await runOf(g.data.id);
    assert.deepEqual([run.status, run.pages, run.found, run.inserted], ['ok', 2, 5, 5], run.log.join('\n'));
    assert.ok(run.log.some((l) => /ajustes automáticos/.test(l)));
    assert.ok(run.log.some((l) => /desativado/.test(l)));
    const ov0 = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data;
    assert.equal(ov0.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === g.data.id).nav_mode, 'proxima');
    assert.ok(ov0.nav_modes.carregar_mais);

    // Carregar mais (XPath do botão): segue o trecho seguinte (JSON com o HTML das cartas) até o site dizer que acabou
    const vitrine = {
      partner_id: p.data.id, name: 'Vitrine', url: `${S}/vitrine`, segment: 'veiculo', item_path: '//div[@class="carta"]', nav_mode: 'carregar_mais', nav_xpath: '//button[@id="mais"]', max_pages: 10,
      fields: { administradora: { path: './/b' }, credito: { path: './/span[@class="cred"]' }, entrada: { path: './/span[@class="ent"]' }, link: { path: './/a/@href' } },
    };
    const tv = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', vitrine)).data;
    assert.deepEqual(tv.nav.pages.map((x) => [x.items, x.fresh]), [[3, 3], [2, 2], [1, 1]], JSON.stringify(tv.nav));
    const v = await newSrc(vitrine);
    run = await runOf(v.data.id);
    assert.deepEqual([run.pages, run.found, run.inserted], [3, 6, 6], run.log.join('\n'));
    assert.ok(run.log.some((l) => /não há mais cartas/.test(l)), run.log.join('\n'));

    // Rolar para baixo: a página indica a próxima carga (rel="next"); sem a indicação, fim
    const r = await newSrc({ ...vitrine, name: 'Rolagem', url: `${S}/rolagem`, nav_mode: 'rolar', nav_xpath: '' });
    run = await runOf(r.data.id);
    assert.deepEqual([run.pages, run.found], [2, 4], run.log.join('\n'));
    assert.ok(run.log.some((l) => /rel="next"/.test(l)));
    // Navegação ligada sem o máximo informado: 10 páginas
    const sm = await newSrc({ ...gradeBody, name: 'Sem máximo', nav_mode: 'proxima', nav_xpath: '//a[@id="prox"]' });
    assert.equal(sm.status, 200, JSON.stringify(sm.data));
    const smRow = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === sm.data.id);
    assert.equal(smRow.max_pages, 10);

    // ASP.NET: o "Próxima" é um __doPostBack; o coletor envia o formulário da página (com o __VIEWSTATE) como o navegador
    const a = await newSrc({ ...gradeBody, name: 'ASPX', url: `${S}/aspx`, item_path: '//table[@id="gv"]//tr[td]', fields: { administradora: { path: 'td[1]' }, credito: { path: 'td[2]' }, entrada: { path: 'td[3]' } }, nav_mode: 'proxima', nav_xpath: '//a[@id="lnkProx"]', max_pages: 5 });
    assert.equal(a.status, 200, JSON.stringify(a.data));
    run = await runOf(a.data.id);
    assert.deepEqual([run.pages, run.found], [2, 3], run.log.join('\n'));
    assert.ok(site.st.hits.includes('POST /aspx'));

    // Botão que só funciona com JavaScript: o teste avisa
    const tj = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { ...gradeBody, url: `${S}/js`, item_path: '//*[@id="t"]/tbody/tr[2]', fields: { credito: { path: 'td[2]' }, entrada: { path: 'td[3]' } }, nav_mode: 'carregar_mais', nav_xpath: '//button[@id="maisjs"]', max_pages: 5 })).data;
    assert.equal(tj.items_found, 3);
    assert.match(tj.nav.end, /JavaScript/);

    // HTML da página anexado: guardado limpo (sem scripts), testado sem acessar o site e nunca devolvido na lista
    const rows = [['100.000,00', '30.000,00'], ['200.000,00', '60.000,00'], ['300.000,00', '90.000,00']].map(([c, e]) => `<tr><td>Itaú</td><td>R$ ${c}</td><td>R$ ${e}</td></tr>`).join('');
    const pageHtml = `<html><head><script>var segredo = 1;</script><style>.x { color: red }</style></head><body><table id="cotas"><tr><th>Adm</th><th>Crédito</th><th>Entrada</th></tr>${rows}</table></body></html>`;
    const tr2 = (n) => `//*[@id="cotas"]/tbody/tr[2]/td[${n}]`;
    const anexo = { partner_id: p.data.id, name: 'Anexo', url: `${S}/grade`, item_path: '//*[@id="cotas"]/tbody/tr[2]', fields: { administradora: { path: tr2(1) }, credito: { path: tr2(2) }, entrada: { path: tr2(3) } } };
    const th = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { ...anexo, html: pageHtml, html_name: 'cotas.html' })).data;
    assert.deepEqual([th.ok, th.origin, th.items_found, th.list.map((x) => x.credito)], [true, 'html', 3, [100000, 200000, 300000]], JSON.stringify(th).slice(0, 600));
    assert.ok(!th.sample_html.includes('segredo'));
    const sv = await newSrc({ ...anexo, page_html: pageHtml, page_html_name: 'cotas.html' });
    assert.equal(sv.status, 200, JSON.stringify(sv.data));
    let ov = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data;
    const saved = ov.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === sv.data.id);
    assert.equal(saved.html.name, 'cotas.html');
    assert.ok(saved.html.size > 100 && saved.html.size < pageHtml.length, 'guardado sem scripts e estilos');
    assert.ok(!JSON.stringify(ov).includes('<td>Itaú</td>'), 'o conteúdo do HTML não volta na lista');
    const ts = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { source_id: sv.data.id, use_html: true })).data;
    assert.deepEqual([ts.origin, ts.items_found, ts.rejected], ['html', 3, 0]);
    assert.ok(!ts.sample_html.includes('segredo'));
    assert.equal((await call('c1', 'POST', '/api/contempladas/fontes/testar', { source_id: sv.data.id, use_html: true })).status, 403);
    // No site, a página é outra (as cartas aparecem por JavaScript): o teste aponta a diferença
    const live = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { source_id: sv.data.id })).data;
    assert.equal(live.items_found, 0);
    assert.match(live.hint, /JavaScript/);
    // Conteúdo que não é página é recusado; remover o HTML
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/fontes/${sv.data.id}`, { page_html: 'só texto' })).status, 400);
    assert.equal((await call('gestor', 'PATCH', `/api/contempladas/fontes/${sv.data.id}`, { remove_html: true })).status, 200);
    ov = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data;
    assert.equal(ov.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === sv.data.id).html, null);
    assert.equal((await call('gestor', 'POST', '/api/contempladas/fontes/testar', { source_id: sv.data.id, use_html: true })).status, 400);
  } finally {
    site.close();
  }
});

/**
 * Site de parceiro com as cartas em cards (tudo fictício): vitrine com o nome de cada campo no card, a entrada antiga
 * riscada, o link "Ver cota" para a página de cada carta (que traz grupo, cota e saldo) e as páginas pelo número no
 * fim do endereço (?page=N); e outra vitrine sem links, com as parcelas juntas ("120x R$ 1.500,00") e uma cota em
 * negociação.
 */
async function cardsSite() {
  const http = require('node:http');
  const st = { hits: [] };
  const A = [
    { id: 1001, logo: 'porto', adm: 'PORTO', seg: 'Bens imóveis', old: '52.000,00', ent: '45.000,00', prazo: 79, parc: '3 x R$ 2.897,00 + 76 x R$ 2.059,30', cred: '147.000,00', sal: '165.197,80' },
    { id: 1002, logo: 'embracon', adm: 'EMBRACON', seg: 'Bens móveis', ent: '12.000,00', prazo: 60, parc: 'R$ 750,00', cred: '40.000,00', sal: '45.000,00' },
    { id: 1003, logo: 'itau', adm: 'ITAÚ', seg: 'Bens imóveis', ent: '90.000,00', prazo: 150, parc: 'R$ 1.900,00', cred: '300.000,00', sal: '285.000,00' },
    { id: 1004, logo: 'magalu', adm: 'MAGALU', seg: 'Bens móveis', ent: '16.000,00', prazo: 70, parc: 'R$ 820,00', cred: '55.000,00', sal: '57.400,00' },
    { id: 1005, logo: 'porto', adm: 'PORTO', seg: 'Bens imóveis', ent: '70.000,00', prazo: 160, parc: 'R$ 1.250,00', cred: '210.000,00', sal: '200.000,00' },
  ];
  const cardA = (c) => `<div id="oferta-${c.id}"><div class="oferta-box flex borda">
    <div class="logo"><img src="/logos/${c.logo}.png"><label><input type="checkbox"> Junção manual</label></div>
    <div class="meio"><div class="topo"><span class="adm-nome">${c.adm}</span><span>${c.seg}</span><span>Anúncio ${c.id}</span><span class="tag">Disponível</span><span class="sr-only">Selecionar</span></div>
      <div class="campo"><div class="rot"><span>Entrada</span></div>${c.old ? `<div class="line-through">R$ ${c.old}</div>` : ''}<div class="val"><span>R$ ${c.ent}</span> <span>(30%)</span></div></div>
      <div class="campo"><div class="rot"><span>Prazo</span></div><div class="val"><span>${c.prazo}</span></div></div>
      <div class="campo"><div class="rot"><span>Parcela</span></div><div class="val"><span>${c.parc}</span></div></div></div>
    <div class="lado"><p class="rot-cred">Crédito</p><p class="cred">R$ ${c.cred}</p>
      <div class="acoes"><a href="#" class="fav">Favoritar</a><a href="/cota/${c.id}" id="ver-${c.id}"><button type="button">Ver cota</button></a></div></div>
  </div></div>`;
  const B = [
    { cod: 'EMB-0001', adm: 'Embracon', cred: '400.000,00', ent: '150.000,00', n: 120, parc: '3.100,00' },
    { cod: 'MAG-0002', adm: 'Magalu', cred: '250.000,00', ent: '90.000,00', n: 180, parc: '1.400,00', neg: true },
    { cod: 'POR-0003', adm: 'Porto', cred: '320.000,00', ent: '110.000,00', n: 150, parc: '2.050,00' },
  ];
  const cardB = (c) => `<div class="cota-card rounded ${c.neg ? 'neg' : 'livre'}"><div class="cab"><span class="cod">#${c.cod}</span>${c.neg ? '<p class="aviso">Esta cota está em negociação.</p>' : ''}</div>
    <div class="linha"><div class="col"><span class="rotulo">Crédito</span><span class="valor">R$ ${c.cred}</span></div><div class="col"><span class="rotulo">Valor de Entrada</span><span class="valor">R$ ${c.ent}</span></div>
    <div class="col"><span class="rotulo">Parcelas</span><span class="valor">${c.n}x R$ ${c.parc}</span></div></div>
    <div class="rodape"><img alt="${c.adm}" src="/img/adm.png"><span>${c.adm}</span><span class="tipo">CONTEMPLADA</span><button type="button">Reservar</button></div></div>`;
  const page = (inner) => `<!DOCTYPE html><html><head><title>Ofertas</title></head><body><header><nav><a href="/">Início</a> <a href="https://wa.me/5500000000000">Fale conosco</a></nav></header><main>${inner}</main></body></html>`;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    st.hits.push(`${req.method} ${u.pathname}${u.search}`);
    const send = (status, text) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(text);
    };
    if (u.pathname === '/vitrine-a') {
      const p = Number(u.searchParams.get('page') || 1);
      const list = p === 1 ? A.slice(0, 3) : p === 2 ? A.slice(3) : [];
      return send(200, page(`<h1>Cotas contempladas</h1><div class="filtros"><span>Crédito</span><span>Entrada</span></div><div class="lista">${list.length ? list.map(cardA).join('') : '<p>Nenhuma oferta nesta página.</p>'}</div>`));
    }
    const m = /^\/cota\/(\d+)$/.exec(u.pathname);
    if (m && st.slow && m[1] === '1001') return setTimeout(() => send(200, page('<dl><dt>Grupo</dt><dd>3001</dd><dt>Cota</dt><dd>101</dd></dl>')), st.slow);
    if (m) {
      const i = Number(m[1]) - 1000;
      const sal = A.find((c) => c.id === Number(m[1]))?.sal || '150.000,00';
      return send(200, page(`<h1>Detalhes da oferta ${m[1]}</h1><dl><dt>Grupo</dt><dd>${3000 + i}</dd><dt>Cota</dt><dd>${100 + i}</dd><dt>Saldo devedor</dt><dd>R$ ${sal}</dd></dl>`));
    }
    if (u.pathname === '/vitrine-b') return send(200, page(`<div class="grade">${B.map(cardB).join('')}</div>`));
    return send(404, 'nada');
  });
  return new Promise((r) => {
    server.listen(0, '127.0.0.1', () => r({ st, A, B, cardA, cardB, page, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
  });
}

test('Tela Contemplada: scraper por listagem (cards achados sozinhos, campos pelos nomes, link e página de cada card), URL base com o número da página, parcela composta e crédito por segmento', async () => {
  const coll = require('../server/services/contemplated-collect');
  // Parcela composta: média ponderada pelo número de parcelas e o maior prazo
  assert.deepEqual(coll.parseParcelas('3 x R$ 2.897,00 + 76 x R$ 2.059,30'), { term: 76, installment: 2091.11, parts: [{ n: 3, value: 2897 }, { n: 76, value: 2059.3 }] });
  assert.deepEqual(coll.parseParcelas('3 X 2.656,70 +\n83 X 1.811,50'), { term: 83, installment: 1840.98, parts: [{ n: 3, value: 2656.7 }, { n: 83, value: 1811.5 }] });
  assert.deepEqual(coll.parseParcelas('120x R$ 1.500,00.'), { term: 120, installment: 1500 });
  assert.equal(coll.parseParcelas('sem parcelas'), null);
  assert.equal(coll.parseStatus('Esta cota está em negociação.'), 'reservada');

  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await cardsSite();
  const S = site.url;
  const detailHits = () => site.st.hits.filter((h) => h.startsWith('GET /cota/')).length;
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Cards', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const newSrc = (b) => call('gestor', 'POST', `/api/contempladas/parceiros/${p.data.id}/fontes`, b);
    const testar = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, ...b })).data;
    const runOf = async (id) => {
      const c = (await call('gestor', 'POST', `/api/contempladas/fontes/${id}/coletar`, {})).data;
      assert.equal(c.done, true, JSON.stringify(c));
      return (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${id}`)).data.runs[0];
    };

    // Tabela exige o XPath da carta e os campos; listagem não (os cards e os campos são reconhecidos)
    const base = { name: 'Vitrine A', url: `${S}/vitrine-a` };
    assert.equal((await newSrc(base)).status, 400);
    assert.equal((await newSrc({ ...base, page_kind: 'mosaico' })).status, 400);
    assert.equal((await newSrc({ ...base, page_kind: 'listagem', nav_mode: 'endereco' })).status, 400, 'URL base sem a URL padrão');

    // Apanhado geral: os 3 cards da página, o link de cada um (sem o "favoritar" e o WhatsApp) e os campos pelos nomes;
    // a entrada riscada (preço antigo) não conta
    const t1 = await testar({ ...base, page_kind: 'listagem' });
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 900));
    assert.equal(t1.kind, 'listagem');
    assert.deepEqual([t1.cards.count, t1.cards.links, t1.cards.how], [3, 3, 'automatico'], JSON.stringify(t1.cards));
    assert.equal(t1.cards.path, '//div[contains(@class,"oferta-box")]');
    assert.deepEqual(t1.list.map((x) => [x.codigo, x.link, x.administradora, x.segmento, x.credito, x.entrada]), [
      ['1001', `${S}/cota/1001`, 'PORTO', 'imovel', 147000, 45000],
      ['1002', `${S}/cota/1002`, 'EMBRACON', 'veiculo', 40000, 12000],
      ['1003', `${S}/cota/1003`, 'ITAÚ', 'imovel', 300000, 90000],
    ], JSON.stringify(t1.list));
    // Parcela composta: 3 x 2.897,00 + 76 x 2.059,30 → média ponderada 2.091,11 em 76 meses (o maior prazo)
    assert.deepEqual([t1.list[0].prazo, t1.list[0].parcela, t1.list[1].prazo, t1.list[1].parcela], [76, 2091.11, 60, 750]);
    assert.equal(t1.sample[0].raw.parcelas, '3 x R$ 2.897,00 + 76 x R$ 2.059,30');
    assert.ok(t1.notes.some((n) => /Cards achados sozinhos: 3/.test(n)), t1.notes.join(' | '));
    assert.equal(t1.effective.item_path, t1.cards.path);
    // Sem abrir a página dos cards: o teste avisa o que falta (grupo e cota)
    assert.equal(t1.card_pages.off, true);
    assert.ok(t1.card_pages.missing.includes('Grupo'), JSON.stringify(t1.card_pages));
    assert.equal(detailHits(), 0);

    // XPath informado como dica: um card só, um ponto dentro de cada card ou o bloco que reúne os cards
    const t2 = await testar({ ...base, page_kind: 'listagem', item_path: '//*[@id="oferta-1002"]' });
    assert.deepEqual([t2.items_found, t2.cards.how], [3, 'ajustado'], JSON.stringify(t2.notes));
    assert.ok(t2.notes.some((n) => /um card só/.test(n)), t2.notes.join(' | '));
    const t3 = await testar({ ...base, page_kind: 'listagem', item_path: '//p[@class="cred"]' });
    assert.deepEqual([t3.items_found, t3.list[2].entrada], [3, 90000]);
    assert.ok(t3.notes.some((n) => /ponto dentro de cada card/.test(n)));
    const t4 = await testar({ ...base, page_kind: 'listagem', item_path: '//div[@class="lista"]' });
    assert.deepEqual([t4.items_found, t4.cards.path], [3, t1.cards.path]);

    // Página de cada card (no teste, até 3): completa grupo, cota e saldo
    const t5 = await testar({ ...base, page_kind: 'listagem', card_open: true });
    assert.deepEqual(t5.card_pages.opened.map((x) => [x.url, x.got.Grupo, x.got.Cota]), [[`${S}/cota/1001`, '3001', '101'], [`${S}/cota/1002`, '3002', '102'], [`${S}/cota/1003`, '3003', '103']], JSON.stringify(t5.card_pages));
    assert.equal(detailHits(), 3);

    // URL base: a URL padrão com o número da página no fim; o endereço de uma página (…?page=87) vira a base
    const src = await newSrc({ ...base, page_kind: 'listagem', card_open: true, nav_mode: 'endereco', nav_url: `${S}/vitrine-a?page=87` });
    assert.equal(src.status, 200, JSON.stringify(src.data));
    const row = () => call('gestor', 'GET', '/api/contempladas/parceiros').then((r) => r.data.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === src.data.id));
    const saved = await row();
    assert.deepEqual([saved.page_kind, saved.card_open, saved.nav_mode, saved.nav_url, saved.max_pages, saved.item_path], ['listagem', true, 'endereco', `${S}/vitrine-a?page=`, 10, '']);
    const ov = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data;
    assert.ok(ov.nav_modes.endereco && ov.page_kinds.listagem);
    // No HTML anexado: mostra as páginas que vai ler
    const tn = await testar({ source_id: src.data.id, html: site.page(`<div class="lista">${site.A.slice(0, 3).map(site.cardA).join('')}</div>`) });
    assert.deepEqual([tn.origin, tn.items_found, tn.nav.mode], ['html', 3, 'endereco']);
    assert.deepEqual([tn.nav.address.first, tn.nav.address.second, tn.nav.address.last], [`${S}/vitrine-a?page=1`, `${S}/vitrine-a?page=2`, `${S}/vitrine-a?page=10`]);
    assert.equal(tn.nav.next.url, `${S}/vitrine-a?page=2`);
    assert.equal(tn.card_pages.offline, true);

    // Coleta: página 1, 2 e a 3 vazia (fim); abre a página de cada card uma vez
    const before = (await call('c1', 'GET', '/api/contempladas/destaques?comissao=0')).data;
    const hits0 = detailHits();
    let run = await runOf(src.data.id);
    assert.deepEqual([run.status, run.pages, run.found, run.inserted], ['ok', 3, 5, 5], run.log.join('\n'));
    assert.ok(site.st.hits.includes('GET /vitrine-a?page=2') && site.st.hits.includes('GET /vitrine-a?page=3'));
    assert.ok(!site.st.hits.includes('GET /vitrine-a?page=4'), 'para na página vazia');
    assert.equal(detailHits() - hits0, 5, run.log.join('\n'));
    assert.ok(run.log.some((l) => /listagem: 3 card\(s\) · 3 com link/.test(l)), run.log.join('\n'));
    assert.ok(run.log.some((l) => /páginas dos cards: 3 aberta/.test(l)), run.log.join('\n'));
    const letters = (await call('c1', 'GET', `/api/contempladas?parceiro=${p.data.id}&limit=200`)).data.rows;
    assert.equal(letters.length, 5);
    const l1 = letters.find((l) => l.credit === 147000);
    assert.deepEqual([l1.term, l1.installment, l1.group_code, l1.quota, l1.source_url, l1.segment], [76, 2091.11, '3001', '101', `${S}/cota/1001`, 'imovel']);
    // Detalhe da carta: a composição das parcelas como estava no site
    const d1 = (await call('c1', 'GET', `/api/contempladas/${l1.id}`)).data;
    assert.deepEqual(d1.composition, { text: '3 x R$ 2.897,00 + 76 x R$ 2.059,30', parts: [{ n: 3, value: 2897 }, { n: 76, value: 2059.3 }], installment: 2091.11, term: 76, count: 79 });
    assert.equal((await call('c1', 'GET', `/api/contempladas/${letters.find((l) => l.credit === 300000).id}`)).data.composition, null);
    // Crédito disponível por segmento (soma do crédito das cartas contadas)
    const after = (await call('c1', 'GET', '/api/contempladas/destaques?comissao=0')).data;
    assert.equal(after.imovel.total - before.imovel.total, 3);
    assert.equal(Math.round(after.imovel.credit - before.imovel.credit), 657000);
    assert.equal(Math.round(after.veiculo.credit - before.veiculo.credit), 95000);

    // Segunda coleta: os cards iguais na lista não abrem a página de novo
    const hits1 = detailHits();
    run = await runOf(src.data.id);
    assert.deepEqual([run.status, run.found, run.inserted, run.updated], ['ok', 5, 0, 0], run.log.join('\n'));
    assert.equal(detailHits(), hits1, 'reaproveita o que já leu da página de cada card');
    assert.ok(run.log.some((l) => /já conhecida/.test(l)), run.log.join('\n'));

    // Tempo acabando no meio das páginas dos cards (limite da função na Vercel): a fila guarda a página lida e o card
    // onde parou, e a execução seguinte continua dali sem ler a lista de novo
    const slowSrc = await newSrc({ ...base, name: 'Vitrine A (lenta)', page_kind: 'listagem', card_open: true, nav_mode: 'endereco', nav_url: `${S}/vitrine-a?page=`, max_pages: 5 });
    assert.equal(slowSrc.status, 200, JSON.stringify(slowSrc.data));
    const gestor = appDb.prepare('SELECT * FROM users WHERE email = ?').get('gestor@t.com');
    site.st.slow = 1200;
    const pages0 = site.st.hits.filter((h) => h.startsWith('GET /vitrine-a')).length;
    const hits2 = detailHits();
    const w1 = await coll.collectNow(appDb, gestor, { sourceId: slowSrc.data.id, budgetMs: 9000 });
    assert.deepEqual([w1.done, w1.queue.current.page, detailHits() - hits2], [false, 1, 1], JSON.stringify(w1));
    site.st.slow = 0;
    const w2 = await coll.continueNow(appDb, gestor, { budgetMs: 30000 });
    assert.equal(w2.done, true, JSON.stringify(w2));
    assert.equal(detailHits() - hits2, 5, 'cada card aberto uma vez só');
    assert.equal(site.st.hits.filter((h) => h.startsWith('GET /vitrine-a')).length - pages0, 3, 'a página 1 não é lida de novo');
    run = (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${slowSrc.data.id}`)).data.runs[0];
    assert.deepEqual([run.status, run.pages, run.found, run.inserted], ['ok', 3, 5, 5], run.log.join('\n'));
    const slowRows = appDb.prepare('SELECT group_code, quota FROM cont_letters WHERE source_id = ? ORDER BY credit').all(slowSrc.data.id);
    assert.deepEqual(slowRows.map((l) => [l.group_code, l.quota]), [['3002', '102'], ['3004', '104'], ['3001', '101'], ['3005', '105'], ['3003', '103']]);

    // Vitrine sem links: código "#EMB-0001", parcelas juntas, administradora pelo logo e cota em negociação (reservada)
    const vb = { name: 'Vitrine B', url: `${S}/vitrine-b`, segment: 'imovel', page_kind: 'listagem' };
    const tb = await testar({ ...vb, html: site.page(`<div class="grade">${site.B.map(site.cardB).join('')}</div>`) });
    assert.deepEqual([tb.items_found, tb.cards.links, tb.rejected], [3, 0, 0], JSON.stringify(tb).slice(0, 600));
    assert.deepEqual(tb.list.map((x) => [x.codigo, x.administradora, x.credito, x.entrada, x.prazo, x.parcela]), [
      ['EMB-0001', 'EMBRACON', 400000, 150000, 120, 3100], ['MAG-0002', 'MAGALU', 250000, 90000, 180, 1400], ['POR-0003', 'PORTO', 320000, 110000, 150, 2050],
    ]);
    assert.deepEqual(tb.sample.map((x) => x.letter.page_status), [null, 'reservada', null]);
    const sb = await newSrc(vb);
    assert.equal(sb.status, 200, JSON.stringify(sb.data));
    run = await runOf(sb.data.id);
    assert.deepEqual([run.status, run.found, run.inserted], ['ok', 3, 3], run.log.join('\n'));
    const lb = (await call('c1', 'GET', `/api/contempladas?parceiro=${p.data.id}&status=reservada`)).data.rows;
    assert.deepEqual(lb.map((l) => [l.credit, l.status]), [[250000, 'reservada']]);

    // Listagem numa página de tabela: os nomes dos campos vêm do cabeçalho das colunas
    const tab = '<table id="t"><thead><tr><th>Administradora</th><th>Crédito</th><th>Entrada</th><th>Prazo</th><th>Parcela</th></tr></thead><tbody>'
      + [['Itaú', '180.000,00', '50.000,00', 140, '1.200,00'], ['Caixa', '220.000,00', '61.000,00', 150, '1.390,00']].map((r) => `<tr><td>${r[0]}</td><td>R$ ${r[1]}</td><td>R$ ${r[2]}</td><td>${r[3]}</td><td>R$ ${r[4]}</td></tr>`).join('') + '</tbody></table>';
    const tt = await testar({ ...vb, name: 'Tabela', html: site.page(tab) });
    assert.deepEqual(tt.list.map((x) => [x.administradora, x.credito, x.entrada, x.prazo, x.parcela]), [['ITAÚ', 180000, 50000, 140, 1200], ['CAIXA', 220000, 61000, 150, 1390]], JSON.stringify(tt).slice(0, 600));

    // Leitor sem acesso de gestão não testa nem cadastra
    assert.equal((await call('c1', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, ...vb })).status, 403);
  } finally {
    site.close();
  }
});

/** Site de teste com páginas em tabela (dados fictícios): cabeçalho no thead, linhas de grupo, títulos separados e termo. */
async function tablesSite() {
  const http = require('node:http');
  const page = (body) => `<!doctype html><html><head><title>Cotas</title></head><body><div id="topo"><a href="/">Início</a></div>${body}<p>Rodapé</p></body></html>`;
  const rs = '<table class="table table-striped" id="cotas"><thead><tr><th>Código</th><th>Administradora</th><th>Tipo</th><th>Valor do Crédito (R$)</th><th>Entrada</th><th>Parcelas</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'
    + [['T-101', 'Porto Seguro', 'Imóvel', '300.000,00', '90.000,00', '150x R$ 2.100,00', 'Disponível', 101], ['T-102', 'Itaú', 'Veículo', '80.000,00', '25.000,00', '60x R$ 1.250,00', 'Reservada', 102], ['T-103', 'Bradesco', 'Imóvel', '500.000,00', '160.000,00', '180x R$ 3.000,00', 'Disponível', 103]]
      .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>R$ ${r[3]}</td><td>R$ ${r[4]}</td><td>${r[5]}</td><td>${r[6]}</td><td><a href="/carta/${r[7]}">Ver detalhes</a> <a href="https://wa.me/5500000000000">WhatsApp</a></td></tr>`).join('')
    + '</tbody></table>';
  const grupos = '<table id="lista"><tbody><tr><th colspan="4">Imóveis</th></tr>'
    + '<tr><td>Santander</td><td>R$ 250.000,00</td><td>R$ 80.000,00</td><td>R$ 1.800,00</td></tr><tr><td>Caixa</td><td>R$ 180.000,00</td><td>R$ 55.000,00</td><td>R$ 1.300,00</td></tr>'
    + '<tr><th colspan="4">Veículos</th></tr><tr><td>Embracon</td><td>R$ 70.000,00</td><td>R$ 21.000,00</td><td>R$ 1.050,00</td></tr></tbody></table>';
  const dt = '<div class="dataTables_wrapper"><div class="dataTables_scrollHead"><table class="dataTable"><thead><tr><th>Cód.</th><th>Segmento</th><th>Crédito</th><th>Ágio</th><th>Plano</th><th>Saldo devedor</th></tr></thead></table></div>'
    + '<div class="dataTables_scrollBody"><table class="dataTable" id="DataTables_Table_0"><tbody><tr><td>D1</td><td>Imóveis</td><td>R$ 200.000,00</td><td>R$ 60.000,00</td><td>120 meses</td><td>R$ 170.000,00</td></tr>'
    + '<tr><td>D2</td><td>Veículos</td><td>R$ 70.000,00</td><td>R$ 20.000,00</td><td>60 meses</td><td>R$ 60.000,00</td></tr></tbody></table></div></div>';
  // Parcela e prazo na mesma célula e o grupo no meio do texto da linha: o termo fixo separa cada valor
  const termo = '<table id="ofertas"><tr><td>Rodobens</td><td>R$ 120.000,00</td><td>R$ 36.000,00</td><td>100x R$ 1.150,00 (reajuste anual)</td><td>Grupo 4321 · Cota 87</td></tr>'
    + '<tr><td>Embracon</td><td>R$ 90.000,00</td><td>R$ 27.000,00</td><td>80x R$ 1.020,00</td><td>Grupo 1234 · Cota 12</td></tr></table>';
  // DataTables com "Mostrar 100 registros": no HTML do navegador ficam só as 100 linhas da página da tela (de 450)
  const dt450 = '<div class="dataTables_wrapper"><div class="dataTables_length"><label>Mostrar <select name="cotas450_length"><option value="100" selected>100</option></select> registros</label></div>'
    + '<table id="cotas450" class="display dataTable"><thead><tr><th>Código</th><th>Administradora</th><th>Tipo</th><th>Crédito</th><th>Entrada</th><th>Prazo</th><th>Parcela</th></tr></thead><tbody>'
    + Array.from({ length: 100 }, (_, i) => `<tr><td>Z-${1000 + i}</td><td>Administradora Alfa</td><td>Imóvel</td><td>R$ ${200 + i}.000,00</td><td>R$ ${60 + i}.000,00</td><td>${100 + i}</td><td>R$ 1.${300 + i},00</td></tr>`).join('')
    + '</tbody></table><div class="dataTables_info" role="status">Mostrando de 1 até 100 de 450 registros</div>'
    + '<div class="dataTables_paginate paging_simple_numbers"><a class="paginate_button previous disabled">Anterior</a><span><a class="paginate_button current">1</a><a class="paginate_button">2</a><a class="paginate_button">3</a></span><a class="paginate_button next">Próximo</a></div></div>';
  const pages = { '/rs': rs, '/grupos': grupos, '/dt': dt, '/termo': termo, '/dt450': dt450, '/sem': '<p>Nenhuma tabela aqui.</p>' };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (pages[u.pathname]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page(pages[u.pathname]));
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('nada');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { page, pages, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('Tela Contemplada: tabela pelo XPath da tabela, reconhecer campos pelo modelo padrão (HTML anexado e site), mapa de onde vem cada campo e termo fixo ({valor})', async () => {
  const coll = require('../server/services/contemplated-collect');
  const tables = require('../server/services/contemplated-tables');
  const hx = require('../server/services/htmlxpath');
  // Número em reais: o que vem logo depois do "R$"; "mil"/"mi" só logo depois do número
  assert.equal(coll.parseMoney('Cota 12 - R$ 300.000,00'), 300000);
  assert.equal(coll.parseMoney('150x R$ 2.100,00'), 2100);
  assert.equal(coll.parseMoney('R$ 250 mil'), 250000);
  assert.equal(coll.parseMoney('R$ 1.500,00 - 12 mil clientes'), 1500);
  assert.equal(coll.parseMoney('1,2 mi'), 1200000);
  // Modelo padrão: nomes de coluna reconhecidos
  assert.deepEqual(['Valor do Crédito (R$)', 'Ágio', 'Parcelas restantes', 'Valor da parcela', 'Adm.', 'Situação', 'Cód.', 'Tipo de bem'].map(tables.headerField),
    ['credito', 'entrada', 'prazo', 'parcela', 'administradora', 'status', 'codigo', 'segmento']);
  assert.equal(tables.recognize(hx.parseHtml('<p>sem tabela</p>')).ok, false);

  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await tablesSite();
  const S = site.url;
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Tabelas', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const ov = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data;
    assert.ok(ov.model.some((m) => m.key === 'credito' && m.names.includes('Crédito')), 'modelo padrão de campos na tela');
    const rec = (b) => call('gestor', 'POST', '/api/contempladas/fontes/reconhecer', { partner_id: p.data.id, name: 'Tabela', segment: 'imovel', ...b });
    const testar = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, name: 'Tabela', segment: 'imovel', ...b })).data;

    // HTML anexado: acha a tabela, lê o cabeçalho e liga cada coluna ao campo (o link de cada linha também)
    const r1 = (await rec({ url: `${S}/rs`, html: site.page(site.pages['/rs']), html_name: 'rs.html' })).data;
    assert.equal(r1.ok, true, JSON.stringify(r1).slice(0, 600));
    assert.deepEqual([r1.origin, r1.table_path, r1.rows, r1.header.source], ['html', '//table[@id="cotas"]', 3, 'cabeçalho (thead)']);
    assert.deepEqual(r1.columns.map((c) => c.key), ['codigo', 'administradora', 'segmento', 'credito', 'entrada', 'parcelas', 'status', null]);
    // Cada campo leva o caminho e o nome da coluna (a dupla validação da coleta)
    assert.deepEqual(r1.fields, {
      codigo: { path: 'td[1]', col: 'Código' }, administradora: { path: 'td[2]', col: 'Administradora' }, segmento: { path: 'td[3]', col: 'Tipo' }, credito: { path: 'td[4]', col: 'Valor do Crédito (R$)' },
      entrada: { path: 'td[5]', col: 'Entrada' }, parcelas: { path: 'td[6]', col: 'Parcelas' }, status: { path: 'td[7]', col: 'Situação' }, link: { path: 'td[8]//a/@href' },
    });
    assert.deepEqual(r1.missing, []);
    assert.deepEqual([r1.preview.items, r1.preview.ok], [3, 3]);
    assert.deepEqual(r1.preview.list.map((x) => [x.administradora, x.credito, x.entrada, x.prazo, x.parcela]), [['PORTO SEGURO', 300000, 90000, 150, 2100], ['ITAÚ', 80000, 25000, 60, 1250], ['BRADESCO', 500000, 160000, 180, 3000]]);
    // No site (sem o HTML): o mesmo resultado
    const r1s = (await rec({ url: `${S}/rs` })).data;
    assert.deepEqual([r1s.ok, r1s.origin, r1s.table_path], [true, 'site', '//table[@id="cotas"]']);
    // O XPath informado de uma linha ou célula leva à tabela dela
    assert.equal((await rec({ url: `${S}/rs`, item_path: '//table[@id="cotas"]/tbody/tr[2]/td[4]' })).data.table_path, '//table[@id="cotas"]');

    // Testar com o XPath da tabela: cada linha com dados é uma carta, os títulos ficam de fora e o mapa mostra a coluna de cada campo
    const t1 = await testar({ url: `${S}/rs`, item_path: r1.table_path, fields: r1.fields });
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 600));
    assert.deepEqual([t1.items_found, t1.rejected, t1.adjusted], [3, 0, false]);
    assert.ok(t1.notes.some((n) => /Tabela: 3 linha\(s\) com dados/.test(n)), t1.notes.join(' | '));
    const m1 = Object.fromEntries(t1.map.fields.map((f) => [f.key, f]));
    assert.deepEqual([m1.credito.column, m1.credito.header, m1.credito.where, m1.credito.filled], [4, 'Valor do Crédito (R$)', 'coluna', 3]);
    assert.deepEqual([m1.link.column, m1.link.example], [8, `${S}/carta/101`]);
    assert.equal(t1.map.header_source, 'cabeçalho (thead)');
    assert.deepEqual(t1.map.free_columns, []);
    // Sem um campo: a coluna aparece como livre no mapa
    const { status: _st, ...noStatus } = r1.fields;
    assert.deepEqual((await testar({ url: `${S}/rs`, item_path: r1.table_path, fields: noStatus })).map.free_columns, [{ n: 7, header: 'Situação' }]);

    // Linhas de grupo ("Imóveis", "Veículos"): o segmento vem da linha de grupo acima de cada carta
    const r2 = (await rec({ url: `${S}/grupos` })).data;
    assert.equal(r2.ok, true, JSON.stringify(r2).slice(0, 600));
    assert.deepEqual([r2.rows, r2.groups, r2.group.key, r2.fields.segmento.path], [3, 2, 'segmento', 'preceding-sibling::tr[count(*)=1][1]']);
    assert.deepEqual(['administradora', 'credito', 'entrada', 'parcela'].map((k) => r2.columns.find((c) => c.key === k).how), ['formato', 'formato', 'formato', 'formato']);
    const t2 = await testar({ url: `${S}/grupos`, item_path: r2.table_path, fields: r2.fields });
    assert.deepEqual(t2.list.map((x) => [x.administradora, x.segmento, x.credito]), [['SANTANDER', 'imovel', 250000], ['CAIXA', 'imovel', 180000], ['EMBRACON', 'veiculo', 70000]]);
    assert.equal(t2.map.fields.find((f) => f.key === 'segmento').where, 'grupo');

    // Títulos numa tabela separada acima (DataTables com rolagem)
    const r3 = (await rec({ url: `${S}/dt` })).data;
    assert.deepEqual([r3.ok, r3.header.source, r3.table_path], [true, 'tabela de títulos separada (acima)', '//table[@id="DataTables_Table_0"]']);
    assert.deepEqual(r3.columns.map((c) => c.key), ['codigo', 'segmento', 'credito', 'entrada', 'prazo', 'saldo']);

    // Página sem tabela e API JSON: avisos claros
    const r4 = (await rec({ url: `${S}/sem` })).data;
    assert.equal(r4.ok, false);
    assert.match(r4.error, /não tem tabela/);
    assert.equal((await rec({ url: `${S}/rs`, mode: 'json', item_path: 'itens' })).status, 400);

    // Grupo e cota com o nome na célula ("Grupo 4321 · Cota 87"): o reconhecimento já usa o termo fixo de cada um
    const r5 = (await rec({ url: `${S}/termo` })).data;
    assert.equal(r5.ok, true, JSON.stringify(r5).slice(0, 600));
    assert.deepEqual([r5.fields.grupo, r5.fields.cota, r5.fields.parcelas], [{ path: 'td[5]', term: 'Grupo {valor}' }, { path: 'td[5]', term: 'Cota {valor}' }, { path: 'td[4]' }]);
    assert.deepEqual(r5.columns[4].terms, { grupo: 'Grupo {valor}', cota: 'Cota {valor}' });
    assert.ok(r5.notes.some((n) => /grupo e cota com o nome junto/i.test(n)), r5.notes.join(' | '));

    // Termo fixo: parcela e prazo na mesma célula ("100x R$ 1.150,00") e o grupo e a cota no texto da linha
    const fields = {
      administradora: { path: 'td[1]' }, credito: { path: 'td[2]' }, entrada: { path: 'td[3]' },
      parcela: { path: 'td[4]', term: 'R$ {valor}' }, prazo: { path: 'td[4]', term: '{valor}x' }, grupo: { term: 'Grupo {valor}' }, cota: { term: 'Cota' },
    };
    const t5 = await testar({ url: `${S}/termo`, item_path: '//table[@id="ofertas"]', fields });
    assert.equal(t5.ok, true, JSON.stringify(t5).slice(0, 600));
    assert.deepEqual(t5.list.map((x) => [x.administradora, x.credito, x.prazo, x.parcela]), [['RODOBENS', 120000, 100, 1150], ['EMBRACON', 90000, 80, 1020]]);
    assert.deepEqual(t5.sample.map((x) => [x.raw.grupo, x.raw.cota]), [['4321', '87'], ['1234', '12']]);
    const m5 = Object.fromEntries(t5.map.fields.map((f) => [f.key, f]));
    assert.deepEqual([m5.parcela.term, m5.parcela.term_found, m5.parcela.column], ['R$ {valor}', { campo: 2, carta: 0, nada: 0 }, 4]);
    assert.deepEqual([m5.grupo.where, m5.grupo.term_found], ['texto da carta', { campo: 0, carta: 2, nada: 0 }]);
    // Sem o termo, a parcela da célula "100x R$ 1.150,00" sai pelo número depois do "R$" (não o prazo)
    const t6 = await testar({ url: `${S}/termo`, item_path: '//table[@id="ofertas"]', fields: { ...fields, parcela: { path: 'td[4]' } } });
    assert.deepEqual(t6.list.map((x) => x.parcela), [1150, 1020]);
    // Termo que não acha nada: o campo fica vazio (e o valor fixo, se houver, vale)
    const t7 = await testar({ url: `${S}/termo`, item_path: '//table[@id="ofertas"]', fields: { ...fields, grupo: { term: 'Plano {valor}', value: 'G-0' } } });
    assert.deepEqual(t7.sample.map((x) => x.raw.grupo), ['G-0', 'G-0']);
    assert.deepEqual(t7.map.fields.find((f) => f.key === 'grupo').term_found, { campo: 0, carta: 0, nada: 2 });
    // Termo inválido na hora de salvar
    const newSrc = (b) => call('gestor', 'POST', `/api/contempladas/parceiros/${p.data.id}/fontes`, { name: 'Termo', url: `${S}/termo`, item_path: '//table[@id="ofertas"]', ...b });
    assert.equal((await newSrc({ fields: { ...fields, parcela: { path: 'td[4]', term: '{valor} e {valor}' } } })).status, 400);
    assert.equal((await newSrc({ fields: { ...fields, parcela: { path: 'td[4]', term: '{valor}' } } })).status, 400);
    assert.equal((await newSrc({ fields: { ...fields, parcela: { path: 'td[4]', term: 'x'.repeat(121) } } })).status, 400);

    // Salva com o XPath da tabela e "Ativa" marcada: validação no site, coleta com cada linha uma carta
    const sv = await newSrc({ fields, active: true });
    assert.equal(sv.status, 200, JSON.stringify(sv.data));
    assert.deepEqual([sv.data.activated, sv.data.valid], [true, 2], JSON.stringify(sv.data));
    const saved = (await call('gestor', 'GET', '/api/contempladas/parceiros')).data.partners.find((x) => x.id === p.data.id).sources.find((x) => x.id === sv.data.id);
    assert.equal(saved.item_path, '//table[@id="ofertas"]');
    assert.equal(saved.fields.parcela.term, 'R$ {valor}');
    const c = (await call('gestor', 'POST', `/api/contempladas/fontes/${sv.data.id}/coletar`, {})).data;
    assert.equal(c.done, true, JSON.stringify(c));
    const rows = (await call('c1', 'GET', `/api/contempladas?parceiro=${p.data.id}&limit=50`)).data.rows;
    assert.deepEqual(rows.map((l) => [l.administrator_name, l.term, l.installment, l.group_code, l.quota]).sort((a, b) => a[1] - b[1]), [['EMBRACON', 80, 1020, '1234', '12'], ['RODOBENS', 100, 1150, '4321', '87']]);
    // Leitor sem acesso de gestão não reconhece
    assert.equal((await call('c1', 'POST', '/api/contempladas/fontes/reconhecer', { partner_id: p.data.id, url: `${S}/rs` })).status, 403);
  } finally {
    site.close();
  }
});

test('Tela Contemplada: reconhecer ao anexar o HTML (tabela ou listagem), teste dos campos para validar e aviso de tabela incompleta', async () => {
  const tables = require('../server/services/contemplated-tables');
  const hx = require('../server/services/htmlxpath');
  // Tabela incompleta: o texto da paginação, a busca da tabela ativa, "Página 1 de 5" e o programa da tabela
  const pg = (h, rows) => tables.pagingOf(hx.parseHtml(h), { rows });
  const p1 = pg('<div class="dataTables_wrapper"><div class="dataTables_info">Mostrando de <b>1</b> até <b>100</b> de <b>450</b> registros</div><div class="dataTables_paginate"><a class="paginate_button">2</a></div></div>', 100);
  assert.deepEqual([p1.total, p1.from, p1.to, p1.short, p1.controls, p1.plugin], [450, 1, 100, true, true, 'DataTables']);
  assert.deepEqual(pg('<p>Showing 1 to 25 of 1,234 entries (filtered from 2,000 total entries)</p>', 25).filtered, 2000);
  assert.deepEqual(pg('<p>Página 1 de 5</p><ul class="pagination"><li>1</li><li>2</li></ul>', 20).pages, { at: 1, of: 5 });
  assert.equal(pg('<p>Exibindo 1 - 12 de 87 cotas</p>', 12).total, 87);
  assert.equal(pg('<p>Mostrando 1 a 450 de 450 registros</p>', 450), null, 'todas as linhas lidas: nada a avisar');
  assert.equal(pg('<table class="tablepress"><tr><td>a</td></tr></table>', 1), null, 'sem paginação: nada a avisar');
  const a1 = tables.pagingAdvice(p1, { origin: 'html' });
  assert.equal(a1.level, 'danger');
  assert.match(a1.title, /tem 450 linha\(s\), mas este HTML traz só 100/);
  assert.ok(a1.tips.some((t) => /Ctrl\+U/.test(t)) && a1.tips.some((t) => /DataTables/.test(t)), a1.tips.join(' | '));
  assert.ok(tables.pagingAdvice(p1, { origin: 'site' }).tips.some((t) => /etapa 5/.test(t)));
  assert.equal(tables.pagingAdvice(p1, { origin: 'site', nav: true }).level, 'warn', 'com a navegação configurada, a coleta segue as páginas');

  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await tablesSite();
  const cs = await cardsSite();
  const S = site.url;
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Validação', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const rec = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/reconhecer', { partner_id: p.data.id, name: 'Validar', segment: 'imovel', ...b })).data;

    // HTML copiado pelo F12 de uma tabela do DataTables com "Mostrar 100 registros": 100 linhas de 450
    const r1 = await rec({ url: `${S}/dt450`, html: site.page(site.pages['/dt450']), html_name: 'cotas.html' });
    assert.equal(r1.ok, true, JSON.stringify(r1).slice(0, 600));
    assert.deepEqual([r1.kind, r1.kind_changed, r1.item_path, r1.rows], ['tabela', false, '//table[@id="cotas450"]', 100]);
    assert.deepEqual([r1.paging.total, r1.paging.rows, r1.paging.short, r1.paging.plugin, r1.paging.advice.level], [450, 100, true, 'DataTables', 'danger']);
    assert.match(r1.paging.advice.title, /450 linha\(s\), mas este HTML traz só 100/);
    // Validar leva tudo: o caminho de cada campo, inclusive o código do anúncio
    assert.deepEqual(r1.config, {
      codigo: { path: 'td[1]', col: 'Código' }, administradora: { path: 'td[2]', col: 'Administradora' }, segmento: { path: 'td[3]', col: 'Tipo' }, credito: { path: 'td[4]', col: 'Crédito' },
      entrada: { path: 'td[5]', col: 'Entrada' }, prazo: { path: 'td[6]', col: 'Prazo' }, parcela: { path: 'td[7]', col: 'Parcela' },
    });
    // Teste dos campos: de onde vem cada um, exemplos para conferir com o site e quantas cartas tiveram valor
    const f1 = Object.fromEntries(r1.field_rows.map((f) => [f.key, f]));
    assert.deepEqual([f1.credito.where, f1.credito.column, f1.credito.header, f1.credito.source, f1.credito.how, f1.credito.filled, f1.credito.total], ['coluna', 4, 'Crédito', 'reconhecido', 'pelo nome da coluna', 100, 100]);
    assert.deepEqual(f1.codigo.examples, ['Z-1000', 'Z-1001', 'Z-1002']);
    assert.deepEqual([r1.preview.items, r1.preview.ok, r1.preview.list.length], [100, 100, 100]);
    assert.deepEqual(['codigo', 'administradora', 'segmento', 'credito', 'entrada', 'prazo', 'parcela'].map((k) => r1.preview.list[0][k]), ['Z-1000', 'ADMINISTRADORA ALFA', 'imovel', 200000, 60000, 100, 1300]);
    // No site, o aviso fala da navegação; o teste também avisa
    const r1s = await rec({ url: `${S}/dt450` });
    assert.deepEqual([r1s.origin, r1s.paging.total, r1s.paging.advice.tips.some((t) => /etapa 5/.test(t))], ['site', 450, true]);
    const t1 = (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, name: 'Validar', url: `${S}/dt450`, item_path: r1.item_path, fields: r1.config })).data;
    assert.deepEqual([t1.items_found, t1.paging.total, t1.paging.short], [100, 450, true], JSON.stringify(t1.paging));

    // Página de cards com o formulário em "Tabela": o reconhecimento vê que é listagem e o Validar troca o tipo
    const r2 = await rec({ url: `${cs.url}/vitrine-b`, html: cs.page(`<div class="grade">${cs.B.map(cs.cardB).join('')}</div>`), page_kind: 'tabela' });
    assert.equal(r2.ok, true, JSON.stringify(r2).slice(0, 600));
    assert.deepEqual([r2.kind, r2.kind_hint, r2.kind_changed, r2.cards.count], ['listagem', 'tabela', true, 3]);
    assert.match(r2.notes[0], /passa a "Listagem"/);
    assert.deepEqual(r2.config, {}, 'na listagem os campos são lidos em cada card (automático)');
    const f2 = Object.fromEntries(r2.field_rows.map((f) => [f.key, f]));
    assert.deepEqual([f2.credito.source, f2.credito.how, f2.credito.filled, f2.credito.examples[0]], ['automático', 'pelo nome no card', 3, 'R$ 400.000,00']);
    assert.equal(f2.codigo.how, 'pelo formato do valor');
    assert.deepEqual(r2.preview.list.map((x) => [x.codigo, x.administradora, x.credito, x.prazo, x.parcela]), [['EMB-0001', 'EMBRACON', 400000, 120, 3100], ['MAG-0002', 'MAGALU', 250000, 180, 1400], ['POR-0003', 'PORTO', 320000, 150, 2050]]);
    // Campo preenchido no formulário vale por cima na listagem e aparece como "do formulário"
    const r2b = await rec({ url: `${cs.url}/vitrine-b`, html: cs.page(`<div class="grade">${cs.B.map(cs.cardB).join('')}</div>`), page_kind: 'listagem', fields: { status: { value: 'disponível' } } });
    assert.deepEqual([r2b.kind, r2b.kind_changed, r2b.config], ['listagem', false, { status: { value: 'disponível' } }]);
    assert.equal(r2b.field_rows.find((f) => f.key === 'status').source, 'formulário');

    // Página em tabela com o formulário em "Listagem": volta para tabela; os caminhos do card ficam de fora (o valor fixo fica)
    const r3 = await rec({ url: `${S}/rs`, page_kind: 'listagem', fields: { saldo: { path: './/span[@class="saldo"]' }, segmento: { value: 'imovel' } } });
    assert.deepEqual([r3.kind, r3.kind_changed, r3.item_path], ['tabela', true, '//table[@id="cotas"]']);
    assert.match(r3.notes[0], /passa a "Tabela"/);
    assert.ok(r3.notes.some((n) => /\(Saldo devedor\) eram do outro tipo de página/.test(n)), r3.notes.join(' | '));
    assert.deepEqual([r3.config.saldo, r3.config.segmento], [undefined, { path: 'td[3]', col: 'Tipo', value: 'imovel' }]);
    // Mesmo tipo: o que o formulário já tinha nos outros campos fica e aparece como "do formulário"
    const r3b = await rec({ url: `${S}/rs`, page_kind: 'tabela', fields: { saldo: { path: 'td[9]' }, segmento: { value: 'imovel' }, parcela: { term: 'R$ {valor}' } } });
    assert.equal(r3b.kind_changed, false);
    assert.deepEqual([r3b.config.segmento, r3b.config.saldo, r3b.config.parcela, r3b.config.credito], [{ path: 'td[3]', col: 'Tipo', value: 'imovel' }, { path: 'td[9]' }, { term: 'R$ {valor}' }, { path: 'td[4]', col: 'Valor do Crédito (R$)' }]);
    assert.deepEqual(r3b.keep.sort(), ['parcela', 'saldo']);
    const f3 = Object.fromEntries(r3b.field_rows.map((f) => [f.key, f]));
    assert.deepEqual([f3.saldo.source, f3.saldo.filled, f3.segmento.source], ['formulário', 0, 'reconhecido']);
    // Listagem reconhecida com caminhos de tabela no formulário: os caminhos antigos saem (a listagem lê cada card)
    const r2c = await rec({ url: `${cs.url}/vitrine-b`, html: cs.page(`<div class="grade">${cs.B.map(cs.cardB).join('')}</div>`), page_kind: 'tabela', fields: { credito: { path: 'td[4]' }, segmento: { value: 'imovel' } } });
    assert.deepEqual([r2c.kind, r2c.config], ['listagem', { segmento: { value: 'imovel' } }]);

    // Coleta da página incompleta: o registro da execução diz quantas linhas a página tem e quantas vieram
    const sv = await call('gestor', 'POST', `/api/contempladas/parceiros/${p.data.id}/fontes`, { name: 'DT', url: `${S}/dt450`, item_path: r1.item_path, fields: r1.config });
    assert.equal(sv.status, 200, JSON.stringify(sv.data));
    const c = (await call('gestor', 'POST', `/api/contempladas/fontes/${sv.data.id}/coletar`, {})).data;
    assert.equal(c.done, true, JSON.stringify(c));
    const run = (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${sv.data.id}`)).data.runs[0];
    assert.equal(run.found, 100, run.log.join('\n'));
    assert.ok(run.log.some((l) => /a página diz que tem 450 linha\(s\) e trouxe 100: configure a navegação/.test(l)), run.log.join('\n'));
  } finally {
    site.close();
    cs.close();
  }
});

test('Tela Contemplada: dupla checagem dos valores (parcela única abaixo de R$ 50, saldo e CET impossíveis) fora da coleta e do ranking', async () => {
  const cont = require('../server/services/contemplated');
  const coll = require('../server/services/contemplated-collect');
  const ok = { credit: 300000, entry: 90000, inst: 1900, term: 150, balance: 285000 };
  assert.equal(cont.crossCheck(ok), null);
  assert.equal(cont.crossCheck({ ...ok, inst: 45, balance: null }), 'parcela abaixo de R$ 50 (erro do site)');
  // A regra dos R$ 50 vale para a parcela única; a composta fica pela média ponderada
  assert.equal(cont.crossCheck({ credit: 3000, entry: 1000, inst: 38.33, term: 50, composite: true }), null);
  assert.equal(cont.crossCheck({ ...ok, inst: 300000, balance: null }), 'parcela maior que o crédito (erro do site)');
  assert.equal(cont.crossCheck({ ...ok, entry: 0 }), 'entrada abaixo de 1% do crédito (erro do site)');
  assert.equal(cont.crossCheck({ ...ok, balance: 1900 }), 'saldo devedor não bate com parcela × prazo (erro do site)');
  assert.equal(cont.crossCheck({ ...ok, balance: null, term: 50 }), 'entrada + saldo devedor abaixo do crédito (erro do site)');
  assert.equal(cont.crossCheck({ credit: 300000, entry: 90000 }), null, 'sem parcela e sem saldo não há o que conferir');

  // Na coleta: a carta com valor de erro do site nem entra (nem leva, nem sobe); o motivo vai para o teste e o log
  const norm = (raw) => coll.normalizeItem(appDb, { credito: 'R$ 300.000,00', entrada: 'R$ 90.000,00', ...raw }, { partner_id: null, segment: 'imovel' }, {});
  assert.equal(norm({ prazo: '150', parcela: 'R$ 1.900,00' }).ok, true);
  assert.deepEqual(norm({ prazo: '150', parcela: 'R$ 45,00' }), { ok: false, reason: 'parcela abaixo de R$ 50 (erro do site)' });
  assert.equal(norm({ parcelas: '150x R$ 19,00' }).reason, 'parcela abaixo de R$ 50 (erro do site)');
  assert.equal(norm({ prazo: '150', parcela: 'R$ 1.900,00', saldo: 'R$ 1.900,00' }).reason, 'saldo devedor não bate com parcela × prazo (erro do site)');
  assert.equal(norm({ prazo: '15', parcela: 'R$ 1.900,00' }).reason, 'entrada + saldo devedor abaixo do crédito (erro do site)');
  const comp = norm({ credito: 'R$ 3.000,00', entrada: 'R$ 1.000,00', parcela: '10 x R$ 30,00 + 50 x R$ 40,00' });
  assert.deepEqual([comp.ok, comp.letter.installment, comp.letter.term], [true, 38.33, 50]);

  // No ranking, nos destaques e na junção: a carta cadastrada à mão com valor incoerente fica de fora (e é contada)
  const before = (await call('c1', 'GET', '/api/contempladas/ranking?segmento=veiculo&comissao=0')).data;
  const bad = await call('gestor', 'POST', '/api/contempladas', { segment: 'veiculo', administrator_name: 'Administradora Teste', credit: 80000, down_payment: 20000, term: 60, installment: 30, notes: 'Parcela digitada errada' });
  assert.equal(bad.status, 200, JSON.stringify(bad.data));
  const rk = (await call('c1', 'GET', '/api/contempladas/ranking?segmento=veiculo&comissao=0')).data;
  assert.deepEqual([rk.total, rk.excluded], [before.total, before.excluded + 1]);
  assert.ok(rk.lists.every((l) => l.rows.every((r) => r.id !== bad.data.id)), 'fora das listas do ranking');
  const hl = (await call('c1', 'GET', '/api/contempladas/destaques?comissao=0')).data;
  assert.equal(hl.veiculo.excluded, rk.excluded);
  const auto = (await call('c1', 'POST', '/api/contempladas/juncao/automatica', { alvo: 80000, tolerancia: 1, segmento: 'veiculo', comissao: 0 })).data;
  assert.ok(auto.options.every((o) => o.items.every((i) => i.id !== bad.data.id)), 'fora da junção automática');
  // O detalhe da carta mostra o motivo
  assert.equal((await call('c1', 'GET', `/api/contempladas/${bad.data.id}`)).data.problem, 'parcela abaixo de R$ 50 (erro do site)');
});

test('Tela Contemplada: simulador etapa 2 (crédito com margem, entrada e parcela) com a carta única, a junção ou a opção mais próxima', async () => {
  const adm = 'Adm Sugestao Teste';
  const mk = async (credit, down, term, inst) => (await call('gestor', 'POST', '/api/contempladas', { segment: 'servico', administrator_name: adm, credit, down_payment: down, term, installment: inst })).data;
  const S1 = await mk(100000, 30000, 100, 800);
  const S2 = await mk(150000, 50000, 120, 1000);
  const S3 = await mk(200000, 70000, 150, 1100);
  const S4 = await mk(60000, 15000, 80, 600);
  assert.ok(S1.id && S2.id && S3.id && S4.id, 'cartas criadas');
  const sug = async (b) => call('c1', 'POST', '/api/contempladas/sugestoes', { segmento: 'servico', administradora: adm, comissao: 0, ...b });
  const ids = (o) => o.items.map((i) => i.id).sort((a, b) => a - b);
  assert.equal((await sug({ credito: '' })).status, 400);

  // Carta única que cabe: crédito 150 mil ± 3%, entrada até 60 mil e parcela até 1.200
  let r = (await sug({ credito: 150000, margem: 3, entrada: 60000, parcela: 1200 })).data;
  assert.equal(r.mode, 'exato');
  assert.deepEqual(r.options.map(ids), [[S2.id]]);
  assert.deepEqual([r.options[0].fit.in_margin, r.options[0].fit.credit_diff, r.options[0].fit.entry_over], [true, 0, 0]);
  // Junção: 160 mil só fecha com duas cartas
  r = (await sug({ credito: 160000, margem: 3, entrada: 50000, parcela: 1500 })).data;
  assert.deepEqual([r.mode, r.options.map(ids)], ['exato', [[S1.id, S4.id]]]);
  assert.deepEqual([r.options[0].totals.credit, r.options[0].totals.down_payment, r.options[0].totals.installment_initial], [160000, 45000, 1400]);
  // Sem exata: dentro da entrada e da parcela, o crédito mais perto (empate: o menor custo)
  r = (await sug({ credito: 230000, margem: 1, entrada: 100000, parcela: 2500 })).data;
  assert.equal(r.mode, 'proximo');
  assert.deepEqual(r.options.slice(0, 2).map(ids), [[S2.id, S4.id], [S1.id, S2.id]]);
  assert.deepEqual([r.options[0].fit.credit_diff, r.options[0].fit.in_margin, r.options[0].fit.entry_over, r.options[0].fit.installment_over], [-20000, false, 0, 0]);
  // Nem assim: a que passa um pouco da entrada, com a diferença
  r = (await sug({ credito: 120000, margem: 2, entrada: 25000, parcela: 900 })).data;
  assert.deepEqual([r.mode, r.options.map(ids)], ['acima', [[S1.id]]]);
  assert.deepEqual([r.options[0].fit.entry_over, r.options[0].fit.installment_over, Math.round(r.options[0].fit.credit_pct)], [5000, 0, -17]);
  assert.deepEqual([r.target.credito, r.target.margem, r.target.entrada, r.target.parcela], [120000, 2, 25000, 900]);
});

/** Tira do estoque as cartas criadas por um teste (com o histórico delas). */
function dropLetters(ids) {
  for (const id of ids) {
    appDb.prepare('DELETE FROM cont_letter_events WHERE letter_id = ?').run(id);
    appDb.prepare('DELETE FROM cont_letters WHERE id = ?').run(id);
  }
}

test('Tela Contemplada: junção só da mesma administradora e do mesmo segmento, prazo mínimo e a de menor CET primeiro', async () => {
  const mk = async (adm, segment, credit, down, term, inst) => {
    const r = await call('gestor', 'POST', '/api/contempladas', { segment, administrator_name: adm, credit, down_payment: down, term, installment: inst });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const cont = require('../server/services/contemplated');
  // Só fecharia 700 mil misturando administradoras (A + B) ou segmentos (A imóvel + A veículo)
  const A1 = await mk('Junta Alfa', 'imovel', 350000, 90000, 160, 2400);
  const B1 = await mk('Junta Beta', 'imovel', 350000, 80000, 170, 2300);
  const A2 = await mk('Junta Alfa', 'veiculo', 350000, 85000, 90, 3600);
  const semNome = [await mk('', 'imovel', 350000, 70000, 180, 2100), await mk('', 'imovel', 350000, 71000, 180, 2100)];
  const sug = async (b) => (await call('c1', 'POST', '/api/contempladas/sugestoes', { comissao: 0, ...b })).data;
  const mine = new Set([A1, B1, A2, ...semNome].map((l) => l.id));
  const same = (o) => new Set(o.items.map((i) => `${i.administrator_name}|${i.segment}`)).size === 1;
  const auto = async (b) => (await call('c1', 'POST', '/api/contempladas/juncao/automatica', { comissao: 0, ...b })).data;
  for (const b of [{ credito: 700000, margem: 1 }, { credito: 700000, margem: 1, segmento: 'imovel' }, { credito: 1500000, margem: 5, entrada: 400000 }]) {
    const r = await sug(b);
    assert.ok(r.options.every(same), 'nunca mistura');
    assert.ok(!r.options.some((o) => o.items.length > 1 && o.items.some((i) => mine.has(i.id))), 'nenhuma destas junta com outra');
  }
  const j = await auto({ alvo: 700000, tolerancia: 1, mesma_administradora: false });
  assert.ok(!j.options.some((o) => o.items.some((i) => mine.has(i.id))), 'nem pedindo para misturar');
  // Junção manual: mostra o motivo, e a proposta para o cliente não sai
  const mix = (await call('c1', 'POST', '/api/contempladas/juncao', { ids: [A1.id, B1.id], comissao: 0 })).data;
  assert.equal(mix.mixed, true);
  assert.match(mix.warnings[0], /administradoras diferentes não podem/);
  assert.match((await call('c1', 'POST', '/api/contempladas/juncao', { ids: [A1.id, A2.id], comissao: 0 })).data.warnings[0], /segmentos diferentes não podem/);
  const wa = (await call('c1', 'POST', '/api/contempladas/comunidade/texto', { ids: [A1.id, B1.id], modo: 'juncao', comissao: 0 })).data;
  assert.deepEqual([wa.mode, wa.mixed, wa.text.includes(A1.code), wa.text.includes(B1.code), /700\.000/.test(wa.text)], ['cartas', true, true, true, false], 'a comunidade recebe uma por carta');
  assert.match(wa.reason, /administradoras diferentes/);
  const cli = (await call('c1', 'POST', '/api/cadastros', { name: 'Cliente Sem Mistura', phone1: '11 98123-7799', origin: 'site', relationship: 'lead' })).data;
  const p = await call('c1', 'POST', '/api/contempladas/proposta', { contact_id: cli.id, ids: [A1.id, B1.id] });
  assert.equal(p.status, 400);
  assert.match(p.data.error || p.data.message || JSON.stringify(p.data), /administradoras diferentes/);

  // Com outra carta da mesma administradora a junção fecha
  const A3 = await mk('JUNTA ALFA ', 'imovel', 350000, 88000, 120, 3000);
  const ok = await sug({ credito: 700000, margem: 1, administradora: 'junta alfa', segmento: 'imovel' });
  assert.deepEqual([ok.mode, ok.options.map((o) => o.items.map((i) => i.id).sort((a, b) => a - b))], ['exato', [[A1.id, A3.id]]]);
  // Prazo mínimo: vale para cada carta (a de 120 meses sai, e com ela a junção)
  const longas = { administradora: 'junta alfa', segmento: 'imovel', margem: 1, prazo_min: 140 };
  assert.deepEqual((await sug({ ...longas, credito: 700000 })).options, []);
  const t = await sug({ ...longas, credito: 350000 });
  assert.equal(t.target.prazo_min, 140);
  assert.deepEqual([t.mode, t.options.map((o) => o.items.map((i) => i.id))], ['exato', [[A1.id]]]);

  // A busca acha a mesma melhor opção que a conferência de todas as combinações
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const letters = [];
  for (let i = 0; i < 16; i++) {
    const credit = 40000 + Math.round(rnd() * 24) * 5000;
    const term = 60 + Math.round(rnd() * 120);
    letters.push(await mk(i % 2 ? 'Busca Gama' : 'Busca Delta', 'servico', credit, Math.round(credit * (0.2 + rnd() * 0.2)), term, Math.round(((credit * (0.95 + rnd() * 0.4)) / term) * 100) / 100));
  }
  const rows = letters.map((l) => cont.present(appDb.prepare('SELECT * FROM cont_letters WHERE id = ?').get(l.id), { pct: 0 }));
  let best = null;
  for (let m = 1; m < 2 ** rows.length; m++) {
    const pick = rows.filter((_, k) => m & (1 << k));
    if (pick.length > 4 || new Set(pick.map((l) => l.administrator_name)).size > 1) continue;
    const credit = pick.reduce((x, l) => x + l.credit, 0);
    if (credit < 291000 || credit > 309000 || pick.reduce((x, l) => x + l.down_payment, 0) > 85000) continue;
    const cet = cont.summarize(pick, { pct: 0 }).totals.cet_month;
    if (!best || cet < best.cet - 1e-6) best = { cet, ids: pick.map((l) => l.id).sort((a, b) => a - b) };
  }
  assert.ok(best, 'há combinação no exemplo');
  const s = await sug({ credito: 300000, margem: 3, entrada: 85000, segmento: 'servico' });
  assert.equal(s.mode, 'exato');
  assert.ok(Math.abs(s.options[0].totals.cet_month - best.cet) < 1e-3, `menor CET: ${s.options[0].totals.cet_month} × ${best.cet}`);
  assert.ok(s.options.every((o, i) => same(o) && (i === 0 || s.options[i - 1].totals.cet_month <= o.totals.cet_month + 1e-9)), 'ordem pelo CET');
  dropLetters([A1, B1, A2, A3, ...semNome, ...letters].map((l) => l.id));
});

test('Tela Contemplada: ranking em páginas com o Match Perfeito, filtro de entrada mínima e máxima e administradora em caixa alta', async () => {
  const ids = [];
  const mk = async (segment, credit, down, term, inst, adm = 'Match Teste') => {
    const r = await call('gestor', 'POST', '/api/contempladas', { segment, administrator_name: adm, credit, down_payment: down, term, installment: inst });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    ids.push(r.data.id);
    return r.data;
  };
  const rank = async (q) => (await call('c1', 'GET', `/api/contempladas/ranking?${q}`)).data;
  // Fecha tudo: entrada 30%, taxa 0,7%, CET ~0,33% e 160 meses
  const good = await mk('imovel', 200000, 60000, 160, 1100);
  const fail = [
    await mk('imovel', 200000, 71000, 160, 1050), // entrada 35,5%
    await mk('imovel', 200000, 60000, 150, 1100), // prazo 150 não é acima de 150
    await mk('imovel', 100000, 20000, 200, 1010), // taxa 1,01%
    await mk('imovel', 200000, 60000, 200, 1950), // CET acima de 1,2%
  ];
  const car = await mk('veiculo', 80000, 24000, 71, 780);
  const carShort = await mk('veiculo', 80000, 24000, 70, 780);
  let r = await rank('segmento=imovel&comissao=0');
  assert.deepEqual(r.match.criteria, { entry_pct: 35, installment_rate: 1, cet_month: 1.2, term: 150 });
  const found = r.match.rows.map((l) => l.id);
  assert.ok(found.includes(good.id));
  for (const l of fail) assert.ok(!found.includes(l.id), `${l.code} não fecha os critérios`);
  assert.ok(r.match.rows.every((l) => l.entry_gross_pct < 35 && l.installment_rate < 1 && l.cet_month < 1.2 && l.term > 150));
  assert.ok(r.match.rows.every((l, i) => i === 0 || r.match.rows[i - 1].match_score <= l.match_score), 'a melhor composição primeiro');
  // A entrada do Match é a bruta: com 6% de comissão ela passa de 35% na tela, mas a carta continua
  const edge = await mk('imovel', 200000, 66000, 170, 1000);
  r = await rank('segmento=imovel&comissao=6');
  const e = r.match.rows.find((l) => l.id === edge.id);
  assert.ok(e && Math.abs(e.entry_gross_pct - 33) < 1e-9 && e.entry_pct > 33, 'entrada bruta');
  r = await rank('segmento=veiculo&comissao=0');
  assert.equal(r.match.criteria.term, 70);
  assert.deepEqual([r.match.rows.some((l) => l.id === car.id), r.match.rows.some((l) => l.id === carShort.id)], [true, false]);

  // Páginas de um bloco: a continuação junta com a primeira sem repetir e na mesma ordem
  for (let i = 0; i < 12; i++) await mk('servico', 50000 + i * 1000, 15000, 60, 700 + i);
  const all = (await rank('segmento=servico&comissao=0&limit=50')).lists.find((l) => l.key === 'cet');
  const p1 = await rank('segmento=servico&comissao=0&limit=5');
  assert.ok(p1.lists.length === 4 && p1.lists.every((l) => l.rows.length === 5 && l.total >= 12));
  const p2 = await rank('segmento=servico&comissao=0&limit=5&lista=cet&offset=5');
  assert.deepEqual([p2.lists.length, p2.lists[0].key, p2.lists[0].offset, p2.match], [1, 'cet', 5, undefined]);
  assert.deepEqual([...p1.lists.find((l) => l.key === 'cet').rows, ...p2.lists[0].rows].map((l) => l.id), all.rows.slice(0, 10).map((l) => l.id));
  assert.equal((await call('c1', 'GET', '/api/contempladas/ranking?lista=nada')).status, 400);

  // Painel: entrada mínima e máxima
  const list = async (q) => (await call('c1', 'GET', `/api/contempladas?limit=200&comissao=0&administradora=match%20teste&${q}`)).data;
  assert.deepEqual((await list('entrada_min=60000&entrada_max=66000')).rows.map((l) => l.id).sort((a, b) => a - b), [good.id, fail[1].id, fail[3].id, edge.id].sort((a, b) => a - b));
  assert.deepEqual((await list('entrada_min=70000')).rows.map((l) => l.id), [fail[0].id]);

  // Administradora: caixa alta e sem espaço nas pontas (inclusive os invisíveis), tudo no mesmo nome
  const names = [];
  for (const n of ['Yamaha Teste', ' YAMAHA TESTE ', 'yamaha teste\u00a0', 'Yamaha\u200b  Teste Consórcios']) names.push(appDb.prepare('SELECT administrator_name AS n FROM cont_letters WHERE id = ?').get((await mk('veiculo', 41000, 12000, 50, 800, n)).id).n);
  assert.deepEqual([...new Set(names)], ['YAMAHA TESTE']);
  // Estoque gravado antes desta regra: refeito uma vez, sem virar alteração no histórico
  const coll = require('../server/services/contemplated-collect');
  const { getSetting, setSetting } = require('../server/db');
  const last = ids[ids.length - 1];
  const events = () => appDb.prepare('SELECT COUNT(*) AS n FROM cont_letter_events WHERE letter_id = ?').get(last).n;
  const before = events();
  appDb.prepare('UPDATE cont_letters SET administrator_name = ? WHERE id = ?').run('Yamaha Teste ', last);
  assert.equal(coll.ensureStandard(appDb), null, 'já em dia');
  setSetting(appDb, 'cont_padrao_versao', 1);
  assert.equal(coll.ensureStandard(appDb).changed, 1);
  assert.deepEqual([appDb.prepare('SELECT administrator_name AS n FROM cont_letters WHERE id = ?').get(last).n, events(), getSetting(appDb, 'cont_padrao_versao')], ['YAMAHA TESTE', before, 2]);
  const admins = (await list('')).administradoras;
  assert.equal(admins.filter((a) => /yamaha/i.test(a)).length, 1);
  assert.ok(admins.every((a) => a === a.trim() && (a === a.toLocaleUpperCase('pt-BR') || a === 'Administradora não informada')), admins.join(' | '));
  dropLetters(ids);
});

test('Tela Contemplada: cadastro do parceiro (dados, contatos, endereço, comprador ou vendedor) e o contato na ficha da carta', async () => {
  const P = '/api/contempladas/parceiros';
  const base = {
    name: 'Cartas Exemplo Intermediação Ltda.', trade_name: 'Cartas Exemplo', doc: '11.222.333/0001-81', email: ' Contato@Exemplo.com ', role: 'ambos', auth_mode: 'none',
    owner_name: 'Olga', owner_phone: '(51) 99999-0001', contact_name: 'Caio', contact_phone: '+55 51 99999-0002', support_name: 'Ana', support_phone: '51 3333-0003',
    cep: '90010-000', state: 'rs', city: 'Porto Alegre', street: 'Rua Exemplo', district: 'Centro', number: '10B', notes: 'Atende até as 18h',
  };
  assert.equal((await call('c1', 'POST', P, base)).status, 403, 'só o líder e o administrador');
  for (const [k, v] of [['doc', '11.222.333/0001-80'], ['email', 'sem-arroba'], ['role', 'outro'], ['owner_phone', '123'], ['contact_phone', '51 99999-0002 / 51 99999-0003'], ['cep', '900'], ['state', 'XX']]) {
    assert.equal((await call('gestor', 'POST', P, { ...base, [k]: v })).status, 400, k);
  }
  const p = await call('gestor', 'POST', P, base);
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const get = async (id) => (await call('gestor', 'GET', P)).data.partners.find((x) => x.id === id);
  let got = await get(p.data.id);
  const want = {
    name: base.name, trade_name: 'Cartas Exemplo', label: 'Cartas Exemplo', doc: '11222333000181', email: 'contato@exemplo.com', role: 'ambos', owner_name: 'Olga', owner_phone: '51999990001',
    contact_name: 'Caio', contact_phone: '51999990002', support_name: 'Ana', support_phone: '5133330003', cep: '90010000', state: 'RS', city: 'Porto Alegre', street: 'Rua Exemplo', district: 'Centro', number: '10B', notes: 'Atende até as 18h',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want);
  const dup = await call('gestor', 'POST', P, { ...base, name: 'Outro' });
  assert.equal(dup.status, 400, 'CNPJ repetido');
  // Alterar um campo não mexe nos outros
  assert.equal((await call('gestor', 'PATCH', `${P}/${p.data.id}`, { city: 'Canoas' })).status, 200);
  got = await get(p.data.id);
  assert.deepEqual([got.city, got.street, got.doc, got.role], ['Canoas', 'Rua Exemplo', '11222333000181', 'ambos']);
  // Só com o nome (como era antes): vendedor, sem contatos
  const s = await call('gestor', 'POST', P, { name: 'Parceiro Simples' });
  const simple = await get(s.data.id);
  assert.deepEqual([simple.role, simple.label, simple.doc, simple.contact_phone], ['vendedor', 'Parceiro Simples', null, null]);

  // Carta do parceiro: nome fantasia no painel e o contato (o comercial primeiro) só para o líder e o administrador
  const l = await call('gestor', 'POST', '/api/contempladas', { segment: 'imovel', administrator_name: 'Adm Contato', credit: 100000, down_payment: 30000, term: 160, installment: 600, partner_id: p.data.id });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  const see = async (who) => (await call(who, 'GET', `/api/contempladas/${l.data.id}`)).data;
  assert.equal((await see('c1')).partner_name, 'Cartas Exemplo');
  assert.equal((await see('c1')).partner_contact, null);
  assert.deepEqual((await see('gestor')).partner_contact, { role: 'Comercial', name: 'Caio', phone: '51999990002' });
  await call('gestor', 'PATCH', `${P}/${p.data.id}`, { contact_name: '', contact_phone: '' });
  assert.deepEqual((await see('gestor')).partner_contact, { role: 'Atendimento', name: 'Ana', phone: '5133330003' });
  assert.ok((await call('c1', 'GET', '/api/contempladas?q=cartas%20exemplo&comissao=0')).data.rows.some((x) => x.id === l.data.id), 'a busca acha pelo nome fantasia');

  // Quem só compra não entra no filtro de parceiros do painel (não tem cartas)
  const b = await call('gestor', 'POST', P, { name: 'Só Compra', role: 'comprador' });
  const opts = (await call('c1', 'GET', '/api/contempladas?comissao=0')).data.parceiros;
  assert.deepEqual([opts.some((x) => x.id === b.data.id), opts.find((x) => x.id === p.data.id)?.name], [false, 'Cartas Exemplo']);
  dropLetters([l.data.id]);
  for (const id of [p.data.id, s.data.id, b.data.id]) assert.equal((await call('gestor', 'DELETE', `${P}/${id}`)).status, 200);
});

// Site fictício das cartas montadas por JavaScript (fonte de dados da página) e da tabela salva com uma coluna a mais
async function dataSite() {
  const http = require('node:http');
  const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Cartas</title></head><body><header><a href="/">Início</a></header>${body}<footer>Rodapé</footer></body></html>`;
  const brl = (n) => {
    const [a, b] = n.toFixed(2).split('.');
    return `${a.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${b}`;
  };
  // 12 cartas fictícias: entrada de 30%, prazo de 110 a 121 e parcela com o custo de 25% sobre o saldo
  const cartas = Array.from({ length: 12 }, (_, i) => {
    const credit = 150000 + i * 10000;
    const term = 110 + i;
    const inst = Math.round(((credit * 0.7 * 1.25) / term) * 100) / 100;
    return { i, segment: i % 3 === 2 ? 'Veículo' : 'Imóvel', credit, entry: credit * 0.3, term, inst, fee: 900 + i * 40, status: i % 4 === 3 ? 'Reservada' : 'Disponível' };
  });
  const joined = (c) => `${c.term}x${c.inst.toFixed(2).replace('.', ',')}`;
  const head = (check) => `<thead><tr>${check ? '<th></th>' : ''}<th>Categoria</th><th>Valor do crédito</th><th>Entrada</th><th>Parcelas</th><th>Tax. Transf.</th><th>Disponibilidade</th></tr></thead>`;
  const row = (c, check) => `<tr>${check ? '<td><input type="checkbox"></td>' : ''}<td data-col="CATEGORIA">${c.segment}</td><td data-col="VALOR DO CRÉDITO">R$ ${brl(c.credit)}</td><td data-col="ENTRADA">R$ ${brl(c.entry)}</td><td data-col="PARCELAS">${joined(c)}</td><td>R$ ${brl(c.fee)}</td><td>${c.status}</td></tr>`;
  const table = (list, check) => `<table id="cartas">${head(check)}<tbody>${list.map((c) => row(c, check)).join('')}</tbody></table>`;
  // Como a fonte de dados entrega: nomes de campo com hífen, parcelas juntas sem espaço e a taxa em reais
  const json = (c) => ({ id: 700 + c.i, categoria: c.segment, 'valor-do-credito': `R$ ${brl(c.credit)}`, entrada: `R$ ${brl(c.entry)}`, parcelas: joined(c), 'tax-trans': `R$ ${brl(c.fee)}`, 'situacao-da-carta': c.status, observacoes: 'Carta de teste' });
  // Outro formato: tipo, valor_credito, total_parcelas (juntas), parcelas (o prazo) e valor_parcela
  const json2 = (c) => ({ id: 900 + c.i, tipo: c.segment, valor_credito: brl(c.credit), entrada: brl(c.entry), total_parcelas: joined(c), parcelas: c.term, valor_parcela: c.inst.toFixed(2).replace('.', ','), taxa: `${brl(c.fee)}`, status: c.status });
  const hits = {};
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const base = `http://127.0.0.1:${server.address().port}`;
    hits[u.pathname] = (hits[u.pathname] || 0) + 1;
    const html = (b) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page(b));
    };
    const send = (obj) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    // HTML salvo pelo navegador (com a coluna de seleção) e a página do site (sem ela)
    if (u.pathname === '/salvo') return html(table(cartas.slice(0, 3), true));
    if (u.pathname === '/vivo') return html(table(cartas.slice(0, 3), false));
    // Página com as 5 primeiras cartas no HTML e a fonte de dados declarada (as 12)
    if (u.pathname === '/declarada') return html(`<section data-source="api:/api/db/cartas/data" data-source-map="credito:valor-do-credito">${table(cartas.slice(0, 5), false)}</section>`);
    if (u.pathname === '/api/db/cartas/data') return send(cartas.map(json));
    // Tabela só com os nomes das colunas; o script da página busca as cartas (em duas partes)
    if (u.pathname === '/montada') {
      return html('<table id="resultTable"><thead><tr><th></th><th>TIPO</th><th>CRÉDITO</th><th>ENTRADA</th><th>PARC<span>ELA</span></th><th>STATUS</th></tr></thead><tbody></tbody></table>'
        + '<script src="/assets/jquery.min.js"></script><script src="/assets/contempladas.min.js"></script>');
    }
    if (u.pathname === '/assets/jquery.min.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return res.end('/* biblioteca */ var x = "/api/nao-e-esta";');
    }
    if (u.pathname === '/assets/contempladas.min.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return res.end(`(()=>{const E=["tipo","valor_credito","entrada","total_parcelas","status"],g="${base}/api/v1/consorcios";fetch(g).then(r=>r.json()).then(d=>{window.render(d.data,E)})})();`);
    }
    if (u.pathname === '/api/v1/consorcios') {
      if (u.searchParams.get('page') === '2') return send({ data: cartas.slice(8).map(json2), links: { next: null } });
      return send({ data: cartas.slice(0, 8).map(json2), meta: { has_more: true }, links: { next: '/api/v1/consorcios?page=2' } });
    }
    // "Carregar mais" e rolagem só com JavaScript: o HTML traz 4 cartas e o script busca as seguintes de 4 em 4. No botão,
    // o endereço é montado no script ("…?offset=" + off); na rolagem, o número da página vai à parte ({ page: n })
    if (u.pathname === '/mais') {
      return html(`${table(cartas.slice(0, 4), false)}<button id="mais" type="button" onclick="mais()">Carregar mais</button><script>let off=4;function mais(){fetch('/api/cartas?offset='+off).then(r=>r.json()).then(d=>{off+=d.length})}</script>`);
    }
    if (u.pathname === '/rolagem') {
      return html(`${table(cartas.slice(0, 4), false)}<script>let n=1;window.addEventListener('scroll',()=>{n++;$.getJSON('/api/lista',{ page: n },(d)=>render(d))});</script>`);
    }
    if (u.pathname === '/api/cartas') {
      const off = Number(u.searchParams.get('offset') || 0);
      return send(cartas.slice(off, off + 4).map(json));
    }
    if (u.pathname === '/api/lista') {
      const pg = Number(u.searchParams.get('page') || 1);
      return send(cartas.slice((pg - 1) * 4, pg * 4).map(json));
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('nada');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { page, table, cartas, hits, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('Tela Contemplada: nome da coluna (dupla validação), termo de procura e travas de prazo e parcela', async () => {
  const coll = require('../server/services/contemplated-collect');
  const tables = require('../server/services/contemplated-tables');
  const scrape = require('../server/services/contemplated-scrape');
  const hx = require('../server/services/htmlxpath');
  const db = appDb;
  const src = { partner_id: null, segment: 'imovel' };
  const norm = (raw) => coll.normalizeItem(db, { credito: 'R$ 200.000,00', entrada: 'R$ 60.000,00', administradora: 'Porto Seguro', ...raw }, src, new Map());

  // Parcelas juntas: "120x 1500", só "1500", com centavos e com o R$
  assert.deepEqual([norm({ parcelas: '120x 1500' }).letter.term, norm({ parcelas: '120x 1500' }).letter.installment], [120, 1500]);
  assert.deepEqual([norm({ parcelas: '1500' }).letter.term, norm({ parcelas: '1500' }).letter.installment], [null, 1500]);
  assert.deepEqual([norm({ parcelas: '1.500,37' }).letter.installment, norm({ parcelas: '120 1.500,37' }).letter.term], [1500.37, 120]);
  assert.deepEqual([norm({ parcelas: '132x1961,00' }).letter.term, norm({ parcelas: '132x1961,00' }).letter.installment], [132, 1961]);
  // Prazo: número inteiro; valor em reais no campo do prazo não é prazo
  assert.equal(norm({ prazo: '150 meses', parcela: 'R$ 1.700,00' }).letter.term, 150);
  assert.equal(norm({ prazo: 'R$ 1.700,00', parcela: 'R$ 1.700,00' }).letter.term, null);
  // Trava do prazo: até 300; só administradora de clube passa disso (até 600)
  const longo = norm({ prazo: '360', parcela: 'R$ 1.200,00' });
  assert.deepEqual([longo.letter.term, longo.notes.some((x) => /acima da trava \(até 300\)/.test(x))], [null, true]);
  assert.equal(norm({ prazo: '360', parcela: 'R$ 1.200,00', administradora: 'Clube de Consórcio Beta' }).letter.term, 360);
  // Trava da parcela: acima de R$ 300; o número inteiro pequeno no lugar da parcela é o prazo; veículo pode ser menor
  const baixa = norm({ parcela: 'R$ 250,90', prazo: '100' });
  assert.deepEqual([baixa.letter.installment, baixa.notes.some((x) => /abaixo da trava/.test(x))], [null, true]);
  const troca = norm({ parcela: '120' });
  assert.deepEqual([troca.letter.term, troca.letter.installment], [120, null]);
  assert.equal(norm({ parcela: 'R$ 256,00', prazo: '78', segmento: 'Veículo', credito: 'R$ 20.000,00', entrada: 'R$ 4.000,00' }).letter.installment, 256);
  // Parcela no campo próprio diferente das parcelas juntas (outra coluna em reais): valem as parcelas juntas
  const dupla = norm({ parcela: 'R$ 1.100,00', parcelas: '120x 1.950,00' });
  assert.deepEqual([dupla.letter.installment, dupla.notes.some((x) => /parcelas juntas/.test(x))], [1950, true]);

  // Termo de procura: "R$" pega o valor à direita; nas parcelas juntas o prazo à esquerda vem junto
  const cell = hx.parseHtml('<table><tr><td>Imóvel</td><td>Crédito R$ 300.000,00</td><td>Entrada: R$ 90.000,00</td><td>150x R$ 2.100,00</td><td>Prazo 150</td></tr></table>');
  const read = scrape.readHtml(cell, '//tr', { credito: { path: 'td[2]', term: 'R$' }, entrada: { path: 'td[3]', term: 'R$' }, parcelas: { path: 'td[4]', term: 'R$' } }, { labels: coll.FIELDS });
  assert.deepEqual([read.items[0].credito, read.items[0].entrada, read.items[0].parcelas], ['300.000,00', '90.000,00', '150 x 2.100,00']);
  // Sem o termo no campo, vale o texto do campo quando ele já é o valor
  const plain = scrape.readHtml(hx.parseHtml('<table><tr><td>300.000,00</td><td>90.000,00</td></tr></table>'), '//tr', { credito: { path: 'td[1]', term: 'R$' }, entrada: { path: 'td[2]', term: 'R$' } }, { labels: coll.FIELDS });
  assert.deepEqual([plain.items[0].credito, plain.items[0].entrada], ['300.000,00', '90.000,00']);

  // Reconhecimento: "Tax. Transf." (em reais, sem nome conhecido) não vira parcela quando as parcelas juntas já existem
  const site = await dataSite();
  const rv = tables.recognize(hx.parseHtml(site.page(site.table(site.cartas.slice(0, 3), false))), { labels: coll.FIELDS });
  assert.deepEqual(rv.columns.map((c) => c.key), ['segmento', 'credito', 'entrada', 'parcelas', null, 'status']);
  assert.equal(tables.columnByName(['Categoria', 'Valor do crédito', 'Entrada'], 'VALOR DO CRÉDITO', 'credito'), 2);
  assert.equal(tables.columnByName(['Tipo', 'Crédito (R$)', 'Entrada'], 'Valor do crédito', 'credito'), 2, 'pelo campo do nome quando o nome exato não existe');

  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const S = site.url;
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Dados', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const rec = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/reconhecer', { partner_id: p.data.id, name: 'Cartas', segment: 'imovel', ...b })).data;
    const testar = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, name: 'Cartas', segment: 'imovel', ...b })).data;

    // HTML salvo com a coluna de seleção: cada campo leva o caminho e o nome da coluna
    const r1 = await rec({ url: `${S}/vivo`, html: site.page(site.table(site.cartas.slice(0, 3), true)), html_name: 'salvo.html' });
    assert.equal(r1.ok, true, JSON.stringify(r1).slice(0, 600));
    assert.deepEqual([r1.config.credito, r1.config.entrada, r1.config.parcelas], [{ path: 'td[3]', col: 'Valor do crédito' }, { path: 'td[4]', col: 'Entrada' }, { path: 'td[5]', col: 'Parcelas' }]);
    assert.equal(r1.config.parcela, undefined, 'a taxa em reais não vira parcela');
    // Testar no site (sem a coluna de seleção): o XPath cai na coluna ao lado e o nome da coluna acerta
    const t1 = await testar({ url: `${S}/vivo`, item_path: r1.item_path, fields: r1.config });
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 800));
    assert.deepEqual(t1.list.map((x) => [x.segmento, x.credito, x.entrada, x.prazo, x.parcela]), site.cartas.slice(0, 3).map((c) => [c.segment === 'Imóvel' ? 'imovel' : 'veiculo', c.credit, c.entry, c.term, c.inst]));
    assert.ok(t1.notes.some((n) => /Dupla validação — Crédito: o XPath cai na coluna 3 \("Entrada"\)/.test(n)), t1.notes.join(' | '));
    const m1 = Object.fromEntries(t1.map.fields.map((f) => [f.key, f]));
    assert.deepEqual([m1.credito.column, m1.credito.check.status], [2, 'trocada']);
    // Só o nome da coluna (sem XPath): a coleta acha a coluna por ele
    const t1b = await testar({ url: `${S}/vivo`, item_path: '//table[@id="cartas"]', fields: { credito: { col: 'Valor do crédito' }, entrada: { col: 'Entrada' }, parcelas: { col: 'Parcelas' } } });
    assert.deepEqual(t1b.list.map((x) => [x.credito, x.entrada, x.parcela]), site.cartas.slice(0, 3).map((c) => [c.credit, c.entry, c.inst]), JSON.stringify(t1b).slice(0, 600));
    assert.equal((await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, name: 'X', url: `${S}/vivo`, item_path: '//table', fields: { credito: { col: 'x'.repeat(81) } } })).status, 400);
  } finally {
    site.close();
  }
});

test('Tela Contemplada: varredura completa pela fonte de dados da página (declarada, montada por JavaScript, carregar mais e rolagem)', async () => {
  process.env.CONT_PACE = '0.01';
  process.env.CONT_ALLOW_LOCAL = '1';
  const site = await dataSite();
  const S = site.url;
  const all = site.cartas.map((c) => c.credit).sort((a, b) => a - b);
  try {
    const p = await call('gestor', 'POST', '/api/contempladas/parceiros', { name: 'Parceiro Varredura', site: S });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const testar = async (b) => (await call('gestor', 'POST', '/api/contempladas/fontes/testar', { partner_id: p.data.id, name: 'Cartas', segment: 'imovel', ...b })).data;
    const fields = { segmento: { path: 'td[1]', col: 'Categoria' }, credito: { path: 'td[2]', col: 'Valor do crédito' }, entrada: { path: 'td[3]', col: 'Entrada' }, parcelas: { path: 'td[4]', col: 'Parcelas' }, status: { path: 'td[6]', col: 'Disponibilidade' } };
    const newSrc = async (b) => {
      const r = await call('gestor', 'POST', `/api/contempladas/parceiros/${p.data.id}/fontes`, { segment: 'imovel', fields, item_path: '//table[@id="cartas"]', ...b });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.id;
    };
    const runOf = async (id) => {
      const c = (await call('gestor', 'POST', `/api/contempladas/fontes/${id}/coletar`, {})).data;
      assert.equal(c.done, true, JSON.stringify(c));
      return (await call('gestor', 'GET', `/api/contempladas/coletas?fonte=${id}`)).data.runs[0];
    };
    const credits = (id) => appDb.prepare("SELECT credit FROM cont_letters WHERE source_id = ? AND status IN ('disponivel','reservada') ORDER BY credit").all(id).map((x) => x.credit);

    // 1) Fonte declarada na página (data-source="api:…"): o HTML traz 5, a fonte traz as 12
    const t1 = await testar({ url: `${S}/declarada`, item_path: '//table[@id="cartas"]', fields });
    assert.equal(t1.ok, true, JSON.stringify(t1).slice(0, 800));
    assert.deepEqual([t1.items_found, t1.data_source.used, t1.data_source.html_items, t1.data_source.count], [12, true, 5, 12], JSON.stringify(t1.data_source));
    assert.match(t1.data_source.how, /declarada na página \(data-source\)/);
    assert.deepEqual(t1.list.map((x) => x.parcela), site.cartas.map((c) => c.inst), 'a taxa da fonte de dados não vira parcela');
    let id = await newSrc({ name: 'Declarada', url: `${S}/declarada` });
    let run = await runOf(id);
    assert.deepEqual([run.status, run.found], ['ok', 12], run.log.join('\n'));
    assert.ok(run.log.some((l) => /fonte de dados da página: .*\/api\/db\/cartas\/data .*12 item\(ns\); o HTML do site trazia 5 carta\(s\)/.test(l)), run.log.join('\n'));
    assert.deepEqual(credits(id), all);

    // 2) Tabela só com os nomes das colunas: o endereço de dados vem do script da página (sem as bibliotecas), em 2 partes
    const t2 = await testar({ url: `${S}/montada`, item_path: '//table[@id="resultTable"]', fields: { segmento: { path: 'td[2]', col: 'TIPO' }, credito: { path: 'td[3]', col: 'CRÉDITO' }, entrada: { path: 'td[4]', col: 'ENTRADA' }, parcelas: { path: 'td[5]', col: 'PARCELA' } }, nav_mode: 'rolar', max_pages: 5 });
    assert.equal(t2.ok, true, JSON.stringify(t2).slice(0, 900));
    assert.deepEqual([t2.items_found, t2.data_source.used, t2.data_source.html_items], [8, true, 0], JSON.stringify(t2.data_source));
    assert.match(t2.data_source.how, /endereço de dados no script contempladas\.min\.js/);
    assert.equal(site.hits['/api/nao-e-esta'], undefined, 'o endereço das bibliotecas não é buscado');
    assert.deepEqual(t2.nav.pages.map((x) => x.items), [8, 4], JSON.stringify(t2.nav));
    assert.deepEqual(t2.list.slice(0, 2).map((x) => [x.credito, x.prazo, x.parcela]), site.cartas.slice(0, 2).map((c) => [c.credit, c.term, c.inst]));
    id = await newSrc({ name: 'Montada', url: `${S}/montada`, item_path: '//table[@id="resultTable"]', fields: { credito: { col: 'CRÉDITO' }, entrada: { col: 'ENTRADA' }, parcelas: { col: 'PARCELA' } }, nav_mode: 'rolar', max_pages: 5 });
    run = await runOf(id);
    assert.deepEqual([run.status, run.found, run.pages], ['ok', 12, 2], run.log.join('\n'));
    assert.ok(run.log.some((l) => /navegação: o site indicou que não há mais cartas/.test(l)), run.log.join('\n'));
    assert.deepEqual(credits(id), all);
    // Sem navegação, a tabela vazia também lê a fonte de dados (a primeira parte)
    run = await runOf(await newSrc({ name: 'Montada sem nav', url: `${S}/montada`, item_path: '//table[@id="resultTable"]', fields: { credito: { col: 'CRÉDITO' }, entrada: { col: 'ENTRADA' } } }));
    assert.equal(run.found, 8, run.log.join('\n'));

    // 3) "Carregar mais" só com JavaScript: o HTML traz 4; a fonte do script traz as seguintes de 4 em 4 até acabar
    const t3 = await testar({ url: `${S}/mais`, item_path: '//table[@id="cartas"]', fields, nav_mode: 'carregar_mais', nav_xpath: '//button[@id="mais"]', max_pages: 10 });
    assert.equal(t3.ok, true, JSON.stringify(t3).slice(0, 900));
    assert.deepEqual([t3.items_found, t3.data_source.used, t3.data_source.continuation], [4, true, true], JSON.stringify(t3.data_source));
    assert.deepEqual(t3.nav.pages.map((x) => [x.items, x.fresh]), [[4, 4], [4, 4], [4, 4]], JSON.stringify(t3.nav));
    // O endereço do script vem sem o número ("…?offset=" + off): a primeira página da fonte repete o HTML e a seguinte entra
    assert.equal(t3.data_source.url, `${S}/api/cartas?offset=4`, JSON.stringify(t3.data_source));
    assert.match(t3.data_source.how, /página seguinte/);
    id = await newSrc({ name: 'Carregar mais', url: `${S}/mais`, nav_mode: 'carregar_mais', nav_xpath: '//button[@id="mais"]', max_pages: 10 });
    run = await runOf(id);
    assert.deepEqual([run.status, run.found], ['ok', 12], run.log.join('\n'));
    assert.ok(run.log.some((l) => /entra depois das 4 carta\(s\) do HTML do site/.test(l)), run.log.join('\n'));
    assert.deepEqual(credits(id), all);

    // 4) Rolar para baixo sem indicação no HTML: a mesma varredura pela fonte do script
    run = await runOf(await newSrc({ name: 'Rolagem', url: `${S}/rolagem`, nav_mode: 'rolar', max_pages: 10 }));
    assert.deepEqual([run.status, run.found], ['ok', 12], run.log.join('\n'));
    assert.ok(run.log.some((l) => /no lugar do rolar para baixo que só funciona com JavaScript/.test(l)), run.log.join('\n'));
    // O número da página vem à parte no script ({ page: n }): page=2, 3 e 4 (vazia: fim)
    assert.equal(site.hits['/api/lista'] >= 4, true, JSON.stringify(site.hits));

    // 5) HTML anexado (sem o site): não busca nada, só mostra a fonte declarada
    const off = await testar({ url: `${S}/declarada`, item_path: '//table[@id="cartas"]', fields, html: site.page(`<section data-source="api:/api/db/cartas/data">${site.table(site.cartas.slice(0, 5), false)}</section>`), html_name: 'pagina.html' });
    assert.deepEqual([off.items_found, off.data_source.offline, off.data_source.declared[0].url], [5, true, `${S}/api/db/cartas/data`], JSON.stringify(off.data_source));
  } finally {
    site.close();
  }
});
