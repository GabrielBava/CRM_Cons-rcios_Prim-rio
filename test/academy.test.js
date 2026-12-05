'use strict';
// Vero Academy: menu Treinamentos com login único, LP para quem não está logado e avisos do Academy no sino.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const SECRET = 'segredo-compartilhado-crm-academy-com-mais-de-32';
process.env.ACADEMY_URL = 'https://academy.exemplo.com.br/';
process.env.CRM_ACADEMY_SECRET = SECRET;
const { createApp } = require('../server/app');

let server;
let base;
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
after(() => server.close());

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
  assert.equal(`${url.origin}${url.pathname}`, 'https://academy.exemplo.com.br/api/auth/crm-sso');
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
