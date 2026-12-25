'use strict';
// Vero Academy: menu Treinamentos com login único, LP para quem não está logado e avisos do Academy no sino.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const http = require('node:http');

const SECRET = 'segredo-compartilhado-crm-academy-com-mais-de-32';
process.env.CRM_ACADEMY_SECRET = SECRET;
const { createApp } = require('../server/app');

let server;
let base;
// Academy falso: recebe os avisos de alteração de usuários que o CRM envia na hora
let academy;
let academyUrl;
const pushed = [];
const sessions = {};
const key = (purpose) => crypto.createHmac('sha256', SECRET).update(`vero-academy:${purpose}`).digest();

async function call(who, method, url, body, headers = {}) {
  const h = { 'X-Requested-With': 'crm', ...headers };
  if (who && sessions[who]) h.Cookie = sessions[who];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, cookie: res.headers.get('set-cookie'), location: res.headers.get('location') };
}

before(async () => {
  academy = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/api/integracoes/crm/usuarios') pushed.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => academy.listen(0, '127.0.0.1', r));
  academyUrl = `http://127.0.0.1:${academy.address().port}`;
  process.env.ACADEMY_URL = `${academyUrl}/`;
  ({ server } = createApp({ dbFile: ':memory:' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await call(null, 'POST', '/api/setup', { name: 'Admin', email: 'admin@t.com', password: 'senha1234' });
  sessions.admin = r.cookie.split(';')[0];
  for (const [name, email, role, extra] of [
    ['Gestora Ana', 'gestora@t.com', 'gestor', {}],
    ['Novato', 'novo@t.com', 'consultor', { require_password_change: true }],
  ]) {
    const u = await call('admin', 'POST', '/api/usuarios', { name, email, role, password: 'senha1234', require_password_change: false, onboarding: false, ...extra });
    assert.equal(u.status, 200, JSON.stringify(u.data));
  }
  for (const [who, email] of [['gestora', 'gestora@t.com'], ['novo', 'novo@t.com']]) {
    const l = await call(null, 'POST', '/api/login', { email, password: 'senha1234' });
    sessions[who] = l.cookie.split(';')[0];
  }
});
after(() => {
  server.close();
  academy.close();
});

function decode(location) {
  const u = new URL(location);
  const [body, sig] = u.searchParams.get('token').split('.');
  return { url: u, body, sig, claims: JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) };
}

test('Treinamentos sem sessão no CRM leva à LP de consórcios', async () => {
  const r = await call(null, 'GET', '/api/academy/abrir');
  assert.equal(r.status, 302);
  assert.equal(r.location, '/lp/');
});

test('Treinamentos com sessão abre o Academy já logado, com token assinado de 60 segundos', async () => {
  const r = await call('gestora', 'GET', '/api/academy/abrir?destino=%2Flider%2Fduvidas');
  assert.equal(r.status, 302);
  const { url, body, sig, claims } = decode(r.location);
  assert.equal(`${url.origin}${url.pathname}`, `${academyUrl}/api/auth/crm-sso`);
  assert.equal(url.searchParams.get('next'), '/lider/duvidas');
  assert.equal(sig, crypto.createHmac('sha256', key('sso')).update(body).digest('base64url'));
  assert.equal(claims.iss, 'vero-crm');
  assert.equal(claims.aud, 'vero-academy');
  assert.equal(claims.email, 'gestora@t.com');
  assert.equal(claims.name, 'Gestora Ana');
  assert.equal(claims.role, 'gestor');
  assert.equal(claims.exp - claims.iat, 60);
  assert.ok(claims.jti.length >= 16);
  // Cada clique gera um token novo (o Academy aceita cada um uma vez só)
  const again = decode((await call('gestora', 'GET', '/api/academy/abrir')).location);
  assert.notEqual(again.claims.jti, claims.jti);
});

test('o destino fica dentro do Academy', async () => {
  const r = await call('gestora', 'GET', `/api/academy/abrir?destino=${encodeURIComponent('//site-malicioso.com')}`);
  assert.equal(decode(r.location).url.searchParams.get('next'), '/');
});

test('senha provisória: troca primeiro no CRM', async () => {
  const r = await call('novo', 'GET', '/api/academy/abrir');
  assert.equal(r.location, '/#/meu-cadastro');
});

test('avisos do Academy chegam ao sino, contam no item Treinamentos e abrem o Academy no ponto certo', async () => {
  const bad = await call(null, 'POST', '/api/integracoes/academy/notificacoes', { items: [] }, { Authorization: 'Bearer errado' });
  assert.equal(bad.status, 401);
  const auth = { Authorization: `Bearer ${key('notify').toString('base64url')}` };
  const ok = await call(null, 'POST', '/api/integracoes/academy/notificacoes', {
    source: 'Vero Academy',
    items: [
      { email: 'GESTORA@t.com', title: 'Nova dúvida de colaborador', body: 'Bia perguntou em “Lances”.', path: '/conteudos/abc?painel=comentarios', type: 'question_posted' },
      { email: 'ninguem@t.com', title: 'Não existe no CRM', path: '/' },
    ],
  }, { ...auth, 'X-Requested-With': '' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.delivered, 1);

  const counts = await call('gestora', 'GET', '/api/comunicacao/resumo');
  assert.equal(counts.data.treinamentos, 1);
  const list = await call('gestora', 'GET', '/api/notificacoes');
  const n = list.data.rows.find((x) => x.kind === 'academy');
  assert.equal(n.title, 'Vero Academy: Nova dúvida de colaborador');
  assert.equal(n.level, 'warn');
  assert.equal(n.link, `/api/academy/abrir?destino=${encodeURIComponent('/conteudos/abc?painel=comentarios')}`);

  // Abrir o Academy pelo menu marca os avisos dele como vistos
  await call('gestora', 'GET', '/api/academy/abrir');
  assert.equal((await call('gestora', 'GET', '/api/comunicacao/resumo')).data.treinamentos, 0);
});

test('o menu sabe que o Academy está ligado', async () => {
  const meta = await call('gestora', 'GET', '/api/meta');
  assert.equal(meta.data.settings.academy, true);
});

test('o acesso leva a equipe e a liderança do CRM; a Academy é avisada na hora de cada alteração', async () => {
  const t = await call('admin', 'POST', '/api/equipes', { name: 'Equipe Sul', leader_id: null });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  const users = (await call('admin', 'GET', '/api/usuarios')).data;
  const list = Array.isArray(users) ? users : users.rows;
  const gestora = list.find((u) => u.email === 'gestora@t.com');
  pushed.length = 0;
  // Equipe com líder: a Academy recebe a gestora já como líder da equipe
  await call('admin', 'POST', '/api/equipes', { id: t.data.id, name: 'Equipe Sul', leader_id: gestora.id });
  const p = pushed.at(-1);
  assert.equal(p.auth, `Bearer ${key('sync').toString('base64url')}`);
  const g = p.body.users.find((u) => u.email === 'gestora@t.com');
  assert.deepEqual(g.team, { id: String(t.data.id), name: 'Equipe Sul' });
  assert.deepEqual(g.leads, [{ id: String(t.data.id), name: 'Equipe Sul' }]);
  assert.equal(g.active, true);

  // O token do menu Treinamentos leva a mesma equipe e liderança
  const { claims } = decode((await call('gestora', 'GET', '/api/academy/abrir')).location);
  assert.deepEqual(claims.team, { id: String(t.data.id), name: 'Equipe Sul' });
  assert.deepEqual(claims.leads, [{ id: String(t.data.id), name: 'Equipe Sul' }]);
  assert.equal(claims.sub, String(gestora.id));

  // Desativar no CRM avisa a Academy (que tranca o acesso lá)
  pushed.length = 0;
  const off = await call('admin', 'POST', '/api/usuarios', { id: gestora.id, name: 'Gestora Ana', email: 'gestora@t.com', role: 'gestor', team_id: t.data.id, active: false });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal(pushed.length, 1);
  assert.deepEqual(pushed[0].body.users.map((u) => [u.email, u.active]), [['gestora@t.com', false]]);
});

test('a Academy confere a lista completa de pessoas com a chave própria', async () => {
  assert.equal((await call(null, 'GET', '/api/integracoes/academy/usuarios', undefined, { Authorization: 'Bearer errado' })).status, 401);
  // A chave dos avisos não vale para o cadastro
  const notify = { Authorization: `Bearer ${key('notify').toString('base64url')}` };
  assert.equal((await call(null, 'GET', '/api/integracoes/academy/usuarios', undefined, notify)).status, 401);
  const r = await call(null, 'GET', '/api/integracoes/academy/usuarios', undefined, { Authorization: `Bearer ${key('sync').toString('base64url')}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const byEmail = Object.fromEntries(r.data.users.map((u) => [u.email, u]));
  assert.equal(byEmail['admin@t.com'].role, 'admin');
  assert.equal(byEmail['admin@t.com'].active, true);
  assert.equal(byEmail['gestora@t.com'].active, false);
  for (const u of r.data.users) assert.ok(u.crm_user_id && 'team' in u && Array.isArray(u.leads));
});
