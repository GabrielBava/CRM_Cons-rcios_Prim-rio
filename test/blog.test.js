'use strict';
/**
 * Guia Blog: posts (rascunho → revisão → agendado/publicado), integração com o blog (conteúdo, capas, números,
 * leads e importação dos posts em arquivo), Mercado e Parceiros (coleta por RSS, rascunho, comunidade) e permissões.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server/app');

let server;
let appDb;
let base;
const sessions = {};
let token;
let site; // site falso: blog parceiro e portal de notícias
let siteBase;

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
  return { status: res.status, data, cookie: res.headers.get('set-cookie'), headers: res.headers };
}
const integ = (method, url, body) => call(null, method, url, body, { Authorization: `Bearer ${token}` });
const LONG = 'O consórcio é uma modalidade de compra planejada em grupo. Cada participante paga parcelas mensais e, a cada assembleia, uma ou mais cotas são contempladas por sorteio ou lance. '.repeat(3);

const RSS = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Parceiro</title>
${items
  .map(
    (i) => `<item><title><![CDATA[${i.title}]]></title><link>${siteBase}${i.path}?utm_source=rss</link><pubDate>${i.date}</pubDate><dc:creator>Equipe</dc:creator>
<description><![CDATA[<p>${i.summary}</p>]]></description><content:encoded><![CDATA[<h2>Introdução</h2><p>${i.summary} <strong>Texto completo</strong> do parceiro com <a href="https://exemplo.com/x">link</a>.</p><ul><li>Item um</li><li>Item dois</li></ul>]]></content:encoded></item>`,
  )
  .join('\n')}</channel></rss>`;

before(async () => {
  process.env.CONT_ALLOW_LOCAL = '1';
  site = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/robots.txt') return res.end('User-agent: *\nDisallow: /privado/\n');
    if (u.pathname === '/') return res.end(`<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>Parceiro</body></html>`);
    if (u.pathname === '/feed.xml') {
      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      return res.end(
        RSS([
          { title: 'Consórcio de imóveis bate recorde de contemplações', path: '/noticias/recorde', date: 'Tue, 22 Dec 2026 10:00:00 -0300', summary: 'Número de cotas contempladas e lances cresce no ano, segundo a ABAC.' },
          { title: 'Seguro de vida: o que muda nas regras da Susep', path: '/noticias/seguro', date: 'Mon, 21 Dec 2026 09:00:00 -0300', summary: 'Apólices passam a ter novas exigências de transparência.' },
          { title: 'Festival de música anuncia atrações', path: '/noticias/festival', date: 'Sun, 20 Dec 2026 09:00:00 -0300', summary: 'Evento cultural na capital.' },
        ]),
      );
    }
    if (u.pathname === '/privado/feed.xml') return res.end(RSS([{ title: 'Não deveria ler', path: '/privado/x', date: 'Sun, 20 Dec 2026 09:00:00 -0300', summary: 'x' }]));
    if (u.pathname === '/materia') return res.end('<html><head><title>Ignorado</title><meta property="og:title" content="Selic cai 0,5 ponto e juros do financiamento recuam"><meta property="og:description" content="Copom reduz a taxa básica; crédito fica mais barato."></head></html>');
    res.statusCode = 404;
    res.end('não');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteBase = `http://127.0.0.1:${site.address().port}`;

  ({ server, db: appDb } = createApp({ dbFile: ':memory:' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await call(null, 'POST', '/api/setup', { name: 'Admin', email: 'admin@t.com', password: 'senha1234' });
  sessions.admin = r.cookie.split(';')[0];
  const team = await call('admin', 'POST', '/api/equipes', { name: 'Equipe A' });
  for (const [name, email, role] of [
    ['Gestor', 'gestor@t.com', 'gestor'],
    ['Cons', 'c1@t.com', 'consultor'],
  ]) {
    const u = await call('admin', 'POST', '/api/usuarios', { name, email, role, team_id: team.data.id, password: 'senha1234', require_password_change: false, onboarding: false });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    const l = await call(null, 'POST', '/api/login', { email, password: 'senha1234' });
    sessions[role] = l.cookie.split(';')[0];
  }
});

after(() => {
  server.close();
  site.close();
  delete process.env.CONT_ALLOW_LOCAL;
});

test('Blog: permissões — consultor não vê a guia; líder publica', async () => {
  assert.equal((await call('consultor', 'GET', '/api/blog/posts')).status, 403);
  assert.equal((await call('gestor', 'GET', '/api/blog/posts')).status, 200);
  const cfg = await call('gestor', 'GET', '/api/blog/config');
  assert.equal(cfg.data.can_publish, true);
  assert.equal(cfg.data.config, undefined, 'configuração completa só para o administrador');
  assert.ok(cfg.data.catalog.categories.some((c) => c.slug === 'imoveis'));
});

let postId;
test('Blog: rascunho → revisão → publicado, com slug validado e endereço antigo redirecionado', async () => {
  for (const [slug, msg] of [['busca', /página ou categoria/], ['imoveis', /página ou categoria/]]) {
    const r = await call('admin', 'POST', '/api/blog/posts', { title: 'Título qualquer de teste', slug, category: 'guia', body_md: LONG });
    assert.equal(r.status, 400, slug);
    assert.match(r.data.error, msg);
  }
  const short = await call('admin', 'POST', '/api/blog/posts', { title: 'Consórcio: como funciona?', category: 'guia', body_md: 'curto' });
  assert.equal(short.status, 200, JSON.stringify(short.data));
  postId = short.data.id;
  assert.equal(short.data.slug, 'consorcio-como-funciona');
  assert.equal((await call('admin', 'POST', '/api/blog/posts', { title: 'Consórcio: como funciona?', category: 'guia' })).status, 409);
  const noPub = await call('admin', 'POST', `/api/blog/posts/${postId}/acao`, { action: 'publicar' });
  assert.equal(noPub.status, 400);
  assert.match(noPub.data.error, /300 caracteres/);
  await call('admin', 'PUT', `/api/blog/posts/${postId}`, { title: 'Consórcio: como funciona?', category: 'guia', body_md: LONG, tags: 'consórcio, guia', cta: { lp: 'consorcios' } });
  const rev = await call('gestor', 'POST', `/api/blog/posts/${postId}/acao`, { action: 'revisao' });
  assert.equal(rev.data.status, 'revisao');
  const pub = await call('gestor', 'POST', `/api/blog/posts/${postId}/acao`, { action: 'publicar' });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.equal(pub.data.status, 'publicado');
  assert.ok(pub.data.excerpt.length > 20, 'resumo automático');
  assert.equal(pub.data.url, 'https://veroconsorciosbr.com.br/blog/consorcio-como-funciona');
  // Troca de endereço depois de publicado: o antigo vira redirecionamento
  const moved = await call('admin', 'PUT', `/api/blog/posts/${postId}`, { title: 'Consórcio: como funciona?', slug: 'como-funciona-o-consorcio-hoje', category: 'guia', body_md: LONG });
  assert.equal(moved.data.slug, 'como-funciona-o-consorcio-hoje');
  const got = await call('admin', 'GET', `/api/blog/posts/${postId}`);
  assert.deepEqual(got.data.post.old_slugs, ['consorcio-como-funciona']);
  // Publicado não é excluído (só arquivado)
  assert.equal((await call('admin', 'DELETE', `/api/blog/posts/${postId}`)).status, 400);
});

test('Integração: token, conteúdo publicado (com versão), capa e agendamento', async () => {
  assert.equal((await call(null, 'GET', '/api/integracoes/blog/conteudo')).status, 401);
  assert.equal((await call('gestor', 'POST', '/api/blog/conectar')).status, 403);
  const c = await call('admin', 'POST', '/api/blog/conectar');
  token = c.data.token;
  assert.match(token, /^crm_blog_/);

  // capa: PNG de 1x1
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const bad = await call('admin', 'POST', '/api/blog/midia', { data: `data:image/png;base64,${Buffer.from('não é imagem').toString('base64')}` });
  assert.equal(bad.status, 400);
  const up = await call('admin', 'POST', '/api/blog/midia', { data: `data:image/png;base64,${png}`, filename: 'capa.png' });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  await call('admin', 'PUT', `/api/blog/posts/${postId}`, { title: 'Consórcio: como funciona?', slug: 'como-funciona-o-consorcio-hoje', category: 'guia', body_md: LONG, cover_id: up.data.id });

  const r = await integ('GET', '/api/integracoes/blog/conteudo');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.posts.length, 1);
  const p = r.data.posts[0];
  assert.equal(p.slug, 'como-funciona-o-consorcio-hoje');
  assert.equal(p.category, 'guia');
  assert.deepEqual(p.tags, ['consórcio', 'guia']);
  assert.equal(p.cover.id, up.data.id);
  assert.equal(r.data.redirecionamentos['consorcio-como-funciona'], 'como-funciona-o-consorcio-hoje');
  assert.ok(r.data.lps.some((l) => l.slug === 'consorcios' && /^https:\/\/veroconsorciosbr\.com\.br\//.test(l.url)));
  assert.deepEqual((await integ('GET', `/api/integracoes/blog/conteudo?versao=${r.data.versao}`)).data, { inalterado: true, versao: r.data.versao });

  const img = await fetch(`${base}/api/integracoes/blog/midia/${up.data.id}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');

  // Agendado: entra quando a hora chega
  const s = await call('admin', 'POST', '/api/blog/posts', { title: 'Selic e consórcio em 2027', category: 'mercado-e-indicadores', body_md: LONG, kind: 'noticia' });
  const sched = await call('admin', 'POST', `/api/blog/posts/${s.data.id}/acao`, { action: 'agendar', scheduled_at: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(sched.data.status, 'agendado');
  assert.equal((await integ('GET', '/api/integracoes/blog/conteudo')).data.posts.length, 1);
  appDb.prepare('UPDATE blog_posts SET scheduled_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), s.data.id);
  const after = await integ('GET', '/api/integracoes/blog/conteudo');
  assert.equal(after.data.posts.length, 2);
  assert.equal((await call('admin', 'GET', `/api/blog/posts/${s.data.id}`)).data.post.status, 'publicado');
});

test('Integração: números por dia (reenviar não duplica), curtidas, catálogo e posts em arquivo', async () => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const body = {
    metricas: [
      { data: day, slug: 'como-funciona-o-consorcio-hoje', views: 10, likes: 2, shares: 1, cta: 3, leads: 1 },
      { data: day, slug: 'post-em-arquivo', views: 4, likes: 0, shares: 0, cta: 0, leads: 0 },
    ],
    curtidas: { 'como-funciona-o-consorcio-hoje': 2 },
    catalogo: { categorias: [{ slug: 'imoveis', label: 'Imóveis' }, { slug: 'guia', label: 'Educação Financeira' }, { slug: 'mercado-e-indicadores', label: 'Mercado' }, { slug: 'planejamento-financeiro', label: 'Planejamento' }, { slug: 'seguros-e-protecao', label: 'Seguros' }, { slug: 'investimentos', label: 'Investimentos' }], autores: [{ key: 'redacao', name: 'Redação Vero' }] },
    posts_arquivo: [{ slug: 'post-em-arquivo', title: 'Post que estava em arquivo', excerpt: 'Resumo', body: LONG, category: 'imoveis', tags: ['imóveis'], date: '2026-11-20', views: 300 }],
  };
  const r1 = await integ('POST', '/api/integracoes/blog/sincronizar', body);
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal(r1.data.importados, 1);
  const r2 = await integ('POST', '/api/integracoes/blog/sincronizar', { ...body, metricas: [{ ...body.metricas[0], views: 12 }] });
  assert.equal(r2.data.importados, 0);
  const list = await call('admin', 'GET', '/api/blog/posts?dias=7');
  const main = list.data.items.find((i) => i.slug === 'como-funciona-o-consorcio-hoje');
  assert.equal(main.period.views, 12, 'gravar de novo substitui o total do dia');
  assert.equal(main.period.cta, 3);
  assert.equal(main.total.likes, 2);
  const imported = list.data.items.find((i) => i.slug === 'post-em-arquivo');
  assert.equal(imported.origin, 'importado');
  assert.equal(imported.status, 'publicado');
  assert.equal(imported.total.views, 304, 'leituras de base + do dia');
  assert.equal(list.data.kpis.views, 16);
  assert.ok(list.data.without_views >= 1, 'o agendado que foi ao ar ainda não teve acesso');
  // Editado no CRM: o arquivo não sobrescreve mais
  await call('admin', 'PUT', `/api/blog/posts/${imported.id}`, { title: 'Título novo no CRM', category: 'imoveis', body_md: LONG });
  await integ('POST', '/api/integracoes/blog/sincronizar', { posts_arquivo: [{ ...body.posts_arquivo[0], title: 'Título do arquivo' }] });
  assert.equal((await call('admin', 'GET', `/api/blog/posts/${imported.id}`)).data.post.title, 'Título novo no CRM');
});

test('Integração: lead do blog entra no CRM com origem Blog e conta para o post', async () => {
  const r = await integ('POST', '/api/integracoes/blog/leads', { leads: [{ id: 'lead-1', type: 'download', name: 'Maria Blog', email: 'maria.blog@example.com', phone: '11987650001', materialId: 'guia', post: 'como-funciona-o-consorcio-hoje', createdAt: new Date().toISOString() }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.resultados[0].status, 'criado', JSON.stringify(r.data));
  const origin = appDb.prepare("SELECT origin, utm_source, utm_campaign, platform FROM contact_origins WHERE platform = 'blog'").get();
  assert.equal(origin.origin, 'blog');
  assert.equal(origin.utm_campaign, 'como-funciona-o-consorcio-hoje');
  const dup = await integ('POST', '/api/integracoes/blog/leads', { leads: [{ id: 'lead-1', type: 'download', name: 'Maria Blog', email: 'maria.blog@example.com' }] });
  assert.equal(dup.data.resultados[0].status, 'duplicado');
  const list = await call('admin', 'GET', '/api/blog/posts?dias=7');
  assert.equal(list.data.items.find((i) => i.slug === 'como-funciona-o-consorcio-hoje').period.leads, 1);
  assert.equal(list.data.kpis.leads, 1);
  // Lead e números que chegam pelo endereço antigo (antes de o blog receber a troca) contam para o post
  await integ('POST', '/api/integracoes/blog/leads', { leads: [{ id: 'lead-2', type: 'contato', name: 'João Antigo', email: 'joao.antigo@example.com', phone: '11987650002', post: 'consorcio-como-funciona' }] });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  await integ('POST', '/api/integracoes/blog/sincronizar', {
    metricas: [
      { data: day, slug: 'como-funciona-o-consorcio-hoje', views: 12, likes: 2, shares: 1, cta: 3, leads: 1 },
      { data: day, slug: 'consorcio-como-funciona', views: 5, likes: 1, shares: 0, cta: 0, leads: 1 },
    ],
    curtidas: { 'como-funciona-o-consorcio-hoje': 2, 'consorcio-como-funciona': 1 },
  });
  const again = await call('admin', 'GET', '/api/blog/posts?dias=7');
  const row = again.data.items.find((i) => i.slug === 'como-funciona-o-consorcio-hoje');
  assert.equal(row.period.views, 17);
  assert.equal(row.total.likes, 3);
  assert.equal(row.period.leads, 2);
  assert.equal(appDb.prepare("SELECT COUNT(*) AS n FROM blog_metrics_daily WHERE slug = 'consorcio-como-funciona'").get().n, 0);
  const detail = await call('admin', 'GET', `/api/blog/posts/${postId}`);
  assert.equal(detail.data.metrics.leads_crm, 2);
});

let marketSource;
test('Mercado: fonte pelo site (descobre o RSS), robots.txt, tema e sem duplicar', async () => {
  assert.equal((await call('consultor', 'POST', '/api/blog/fontes', { kind: 'mercado', name: 'X', site_url: siteBase })).status, 403);
  const bad = await call('admin', 'POST', '/api/blog/fontes', { kind: 'mercado', name: 'Interno', site_url: 'http://169.254.169.254/' });
  assert.equal(bad.status, 400);
  const s = await call('admin', 'POST', '/api/blog/fontes', { kind: 'mercado', name: 'Portal de notícias', site_url: `${siteBase}/` });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  marketSource = s.data.id;
  const run = await call('admin', 'POST', '/api/blog/coletar', { kind: 'mercado' });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  assert.equal(run.data.results[0].status, 'ok', JSON.stringify(run.data.results));
  assert.equal(run.data.added, 3);
  const items = (await call('admin', 'GET', '/api/blog/itens?tipo=mercado')).data;
  assert.equal(items.items.length, 3);
  const byTitle = Object.fromEntries(items.items.map((i) => [i.title, i]));
  assert.equal(byTitle['Consórcio de imóveis bate recorde de contemplações'].area, 'consorcio');
  assert.equal(byTitle['Seguro de vida: o que muda nas regras da Susep'].area, 'seguros');
  assert.equal(byTitle['Festival de música anuncia atrações'].area, 'outros');
  assert.ok(!items.items.some((i) => /utm_source/.test(i.url)), 'link guardado sem UTM');
  assert.equal(items.items[0].has_content, false, 'texto completo só de parceiro autorizado');
  const again = await call('admin', 'POST', '/api/blog/coletar', { kind: 'mercado' });
  assert.equal(again.data.added, 0, 'mesmo link não entra duas vezes');
  // Só os temas escolhidos
  await call('admin', 'POST', '/api/blog/fontes', { id: marketSource, kind: 'mercado', name: 'Portal de notícias', site_url: `${siteBase}/`, feed_url: `${siteBase}/feed.xml`, areas: ['consorcio'] });
  // robots.txt: endereço bloqueado é pulado
  const blocked = await call('admin', 'POST', '/api/blog/fontes', { kind: 'mercado', name: 'Bloqueado', feed_url: `${siteBase}/privado/feed.xml` });
  const rb = await call('admin', 'POST', '/api/blog/coletar', { source_id: blocked.data.id });
  assert.equal(rb.data.results[0].status, 'bloqueado');
});

test('Mercado: notícia colada pelo link, validação, rascunho de notícia e envio à comunidade', async () => {
  const add = await call('gestor', 'POST', '/api/blog/itens', { kind: 'mercado', url: `${siteBase}/materia?utm_source=zap` });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  const list = (await call('gestor', 'GET', '/api/blog/itens?tipo=mercado')).data.items;
  const item = list.find((i) => i.id === add.data.id);
  assert.equal(item.title, 'Selic cai 0,5 ponto e juros do financiamento recuam');
  assert.equal(item.summary, 'Copom reduz a taxa básica; crédito fica mais barato.');
  assert.equal(item.area, 'investimentos');
  assert.equal((await call('gestor', 'POST', '/api/blog/itens', { kind: 'mercado', url: `${siteBase}/materia` })).data.duplicate, true);

  const v = await call('gestor', 'PATCH', `/api/blog/itens/${item.id}`, { status: 'validada' });
  assert.equal(v.data.status, 'validada');
  assert.equal(v.data.reviewed_by_name, 'Gestor');

  const prev = await call('gestor', 'GET', `/api/blog/itens/${item.id}/comunidade`);
  assert.match(prev.data.text, /^📰 \*Selic cai 0,5 ponto/);
  assert.match(prev.data.text, /\/materia$/);
  const send = await call('gestor', 'POST', `/api/blog/itens/${item.id}/comunidade`, { text: prev.data.text });
  assert.equal(send.data.sent, false);
  assert.match(send.data.reason, /não está configurada/);

  const d = await call('gestor', 'POST', `/api/blog/itens/${item.id}/rascunho`, { mode: 'resumo' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const post = (await call('gestor', 'GET', `/api/blog/posts/${d.data.post_id}`)).data.post;
  assert.equal(post.status, 'rascunho');
  assert.equal(post.kind, 'noticia');
  assert.equal(post.origin, 'mercado');
  assert.equal(post.category, 'investimentos');
  assert.equal(post.source_url, `${siteBase}/materia`);
  assert.match(post.body_md, /\*Fonte: \[127\.0\.0\.1\]/);
  // Ao publicar o post, o item vira "aproveitada"
  await call('admin', 'PUT', `/api/blog/posts/${post.id}`, { ...post, body_md: `${post.body_md}\n\n${LONG}` });
  await call('admin', 'POST', `/api/blog/posts/${post.id}/acao`, { action: 'publicar' });
  const done = (await call('gestor', 'GET', '/api/blog/itens?tipo=mercado&status=todos')).data.items.find((i) => i.id === item.id);
  assert.equal(done.status, 'aproveitada');
  assert.equal(done.post_status, 'publicado');
  // com post publicado, a mensagem da comunidade leva ao blog
  assert.match((await call('gestor', 'GET', `/api/blog/itens/${item.id}/comunidade`)).data.text, /veroconsorciosbr\.com\.br\/blog\/selic-cai/);
});

test('Parceiros: republicar só com autorização (noindex) e rascunho com IA, sempre com crédito', async () => {
  const s = await call('admin', 'POST', '/api/blog/fontes', { kind: 'parceiro', name: 'Blog Parceiro', feed_url: `${siteBase}/feed.xml` });
  // o mesmo feed já foi lido como Mercado: os links já coletados não entram de novo
  await call('admin', 'POST', '/api/blog/coletar', { source_id: s.data.id });
  appDb.prepare("DELETE FROM blog_feed_items WHERE kind = 'mercado' AND manual = 0").run();
  await call('admin', 'POST', '/api/blog/coletar', { source_id: s.data.id });
  let items = (await call('admin', 'GET', `/api/blog/itens?tipo=parceiro&fonte=${s.data.id}`)).data.items;
  assert.equal(items.length, 3);
  const consorcio = items.find((i) => i.area === 'consorcio');
  assert.equal(consorcio.has_content, false);
  const refused = await call('admin', 'POST', `/api/blog/itens/${consorcio.id}/rascunho`, { mode: 'republicar' });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /autorizou/);

  // Parceiro autorizou: coleta de novo guarda o texto completo
  await call('admin', 'POST', '/api/blog/fontes', { id: s.data.id, kind: 'parceiro', name: 'Blog Parceiro', feed_url: `${siteBase}/feed.xml`, authorized: true });
  appDb.prepare("DELETE FROM blog_feed_items WHERE kind = 'parceiro'").run();
  await call('admin', 'POST', '/api/blog/coletar', { source_id: s.data.id });
  items = (await call('admin', 'GET', `/api/blog/itens?tipo=parceiro&fonte=${s.data.id}`)).data.items;
  const auth = items.find((i) => i.area === 'consorcio');
  assert.equal(auth.has_content, true);
  const rep = await call('admin', 'POST', `/api/blog/itens/${auth.id}/rascunho`, { mode: 'republicar' });
  const post = (await call('admin', 'GET', `/api/blog/posts/${rep.data.post_id}`)).data.post;
  assert.equal(post.noindex, true);
  assert.equal(post.origin, 'parceiro');
  assert.match(post.body_md, /## Introdução/);
  assert.match(post.body_md, /\*\*Texto completo\*\*/);
  assert.match(post.body_md, /- Item um/);
  assert.match(post.body_md, /reproduzido com autorização/);

  // IA (Claude simulado): texto próprio + crédito
  const llm = require('../server/services/llm');
  const seen = [];
  llm.setClientFactory(() => ({
    beta: {
      messages: {
        create: async (req) => {
          seen.push(req);
          return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ title: 'Seguro de vida: novas regras explicadas', excerpt: 'O que muda para você.', quick_answer: 'Mais transparência.', body_md: `## O que mudou\n\n${'Texto próprio da Vero sobre as regras. '.repeat(12)}`, tags: ['seguro de vida'] }) }] };
        },
      },
    },
  }));
  try {
    await call('admin', 'PUT', '/api/ia/config', { enabled: true, provider: 'claude', api_key: 'sk-ant-teste' });
    const seguro = items.find((i) => i.area === 'seguros');
    const ai = await call('admin', 'POST', `/api/blog/itens/${seguro.id}/rascunho`, { mode: 'ia' });
    assert.equal(ai.status, 200, JSON.stringify(ai.data));
    const p = (await call('admin', 'GET', `/api/blog/posts/${ai.data.post_id}`)).data.post;
    assert.equal(p.title, 'Seguro de vida: novas regras explicadas');
    assert.equal(p.category, 'seguros-e-protecao');
    assert.equal(p.noindex, false);
    assert.match(p.body_md, /\*Fonte: \[Blog Parceiro\]/);
    assert.match(seen[0].system[0].text, /Nunca prometa contemplação/);
    assert.match(seen[0].messages[0].content, /Texto completo/, 'parceiro autorizado: a IA lê o texto completo');
  } finally {
    llm.setClientFactory(null);
    await call('admin', 'PUT', '/api/ia/config', { enabled: false, provider: 'gemini', clear_claude_key: true });
  }
});

test('Blog: indicadores da guia e configuração do administrador', async () => {
  const list = await call('admin', 'GET', '/api/blog/posts?dias=30');
  assert.ok(list.data.counts.publicado >= 3);
  assert.ok(list.data.counts.rascunho >= 2);
  assert.ok(Array.isArray(list.data.series));
  assert.equal((await call('gestor', 'PATCH', '/api/blog/config', { site_url: 'https://x.com/blog' })).status, 403);
  const cfg = await call('admin', 'PATCH', '/api/blog/config', { site_url: 'https://veroconsorciosbr.com.br/blog/', coleta: { ativa: true, intervalo_horas: 12 } });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.equal(cfg.data.config.site_url, 'https://veroconsorciosbr.com.br/blog');
  assert.equal(cfg.data.collect.intervalo_horas, 12);
  assert.equal((await call('admin', 'PATCH', '/api/blog/config', { site_url: 'javascript:alert(1)' })).status, 400);
});
