// Guia Blog: posts (escrever, revisar, agendar, publicar e acompanhar acessos, curtidas, cliques e leads),
// Mercado (notícias para validar, mandar na comunidade e virar notícia no blog), Blogs parceiros e Configuração.
import { get, post, put, patch, del } from '../api.js';
import { html, raw, render, $, on, modal, field, toast, toastError, fmtDate, fmtDateTime, relTime, fmtNum, selectOptions, empty, subnav, badge, confirmDialog, fromLocalInput } from '../ui.js';
import { icon } from '../icons.js';

const STATUS_KIND = { rascunho: 'muted', revisao: 'warn', agendado: '', publicado: 'ok', arquivado: 'muted' };
const ITEM_KIND = { nova: '', validada: 'ok', aproveitada: 'ok', descartada: 'muted' };
const PERIODS = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']];

export async function show(view, { id, sub, params = {} } = {}) {
  const page = ['posts', 'mercado', 'parceiros', 'configuracao'].includes(id) ? id : 'posts';
  const cfg = await get('/api/blog/config');
  if (page === 'posts' && sub) return editorPage(view, cfg, sub);
  if (page === 'mercado' || page === 'parceiros') return itemsPage(view, cfg, page === 'mercado' ? 'mercado' : 'parceiro', params);
  if (page === 'configuracao') return configPage(view, cfg);
  return postsPage(view, cfg, params);
}

function tabs(cfg, active) {
  return subnav(
    [
      ['#/blog/posts', 'Posts', 'posts'],
      ['#/blog/mercado', 'Mercado', 'mercado'],
      ['#/blog/parceiros', 'Blogs parceiros', 'parceiros'],
      ...(cfg.is_admin ? [['#/blog/configuracao', 'Configuração', 'configuracao']] : []),
    ],
    active,
  );
}

const statusBadge = (cfg, s) => badge(cfg.status[s] || s, STATUS_KIND[s] ?? '');
const catLabel = (cfg, slug) => cfg.catalog.categories.find((c) => c.slug === slug)?.label || slug;
const go = (base, params) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  location.hash = `${base}${q.toString() ? `?${q}` : ''}`;
};

/** Linha de situação da conexão com o blog (topo das telas). */
function syncLine(cfg) {
  if (!cfg.last_sync) {
    return html`<div class="alert warn">O blog ainda não se conectou ao CRM: os posts publicados aqui só entram no ar depois da conexão. ${cfg.is_admin ? html`<a href="#/blog/configuracao">Gere o token em Configuração</a> e coloque no servidor do blog.` : 'Peça ao administrador para conectar o blog (Blog › Configuração).'}</div>`;
  }
  // O blog sincroniza a cada 5 minutos: meia hora sem notícia é sinal de blog parado ou token trocado
  if (Date.now() - new Date(cfg.last_sync).getTime() > 30 * 60 * 1000) {
    return html`<div class="alert warn">A última sincronização do blog foi ${relTime(cfg.last_sync)} (${fmtDateTime(cfg.last_sync)}): os números estão parados e posts novos podem não ter entrado no ar. Confira se o blog está rodando e se o token não foi gerado de novo${cfg.is_admin ? html` (<a href="#/blog/configuracao">Configuração</a>)` : ''}.</div>`;
  }
  return '';
}

/* ------------------------- Posts ------------------------- */

async function postsPage(view, cfg, params) {
  const q = { dias: params.dias || '30', status: params.status || '', categoria: params.categoria || '', origem: params.origem || '', q: params.q || '' };
  const d = await get('/api/blog/posts', q);
  const k = d.kpis;
  const c = d.counts;
  render(view, html`<div class="page blog-page">
    <div class="page-head"><div><h1>Blog</h1>
      <p class="muted">Tudo do blog em um lugar: escreva, revise e publique em <a href="${cfg.site_url}/" target="_blank" rel="noopener">${cfg.site_url.replace(/^https?:\/\//, '')}</a> e acompanhe o que cada post trouxe.${cfg.last_sync ? html` Números atualizados ${relTime(cfg.last_sync)}.` : ''}</p></div>
      <div class="actions"><a class="btn primary" href="#/blog/posts/novo">${icon('adicionar', 16)} Novo post</a></div></div>
    ${tabs(cfg, 'posts')}
    ${syncLine(cfg)}
    <div class="kpis small">
      <div class="kpi"><div class="kpi-label">No ar</div><div class="kpi-value">${fmtNum(c.publicado)}</div><div class="kpi-sub">${c.agendado ? `${c.agendado} agendado(s)` : 'nenhum agendado'}</div></div>
      <div class="kpi"><div class="kpi-label">Em produção</div><div class="kpi-value">${fmtNum(c.rascunho + c.revisao)}</div><div class="kpi-sub">${c.revisao} em revisão · ${c.rascunho} rascunho(s)</div></div>
      <div class="kpi"><div class="kpi-label">Acessos</div><div class="kpi-value">${fmtNum(k.views)}</div><div class="kpi-sub">últimos ${d.days} dias</div></div>
      <div class="kpi ${d.without_views ? 'alert-kpi' : ''}"><div class="kpi-label">No ar sem acesso</div><div class="kpi-value">${fmtNum(d.without_views)}</div><div class="kpi-sub">nenhuma leitura em ${d.days} dias</div></div>
      <div class="kpi"><div class="kpi-label">Curtidas</div><div class="kpi-value">${fmtNum(k.likes)}</div><div class="kpi-sub">${fmtNum(k.shares)} compartilhamento(s)</div></div>
      <div class="kpi"><div class="kpi-label">Cliques para as LPs</div><div class="kpi-value">${fmtNum(k.cta)}</div><div class="kpi-sub">no botão do fim do post</div></div>
      <div class="kpi"><div class="kpi-label">Leads do blog</div><div class="kpi-value">${fmtNum(k.leads)}</div><div class="kpi-sub">entraram no CRM</div></div>
    </div>
    <section class="card blog-chart-card"><div class="blog-chart-head"><strong>Acessos por dia</strong><small class="muted">soma de todos os posts · passe o mouse sobre a barra</small></div>${barChart(d.series, d.since, d.days, { height: 110 })}</section>
    <form class="filters" data-filters>
      <label>Período<select name="dias">${PERIODS.map(([v, l]) => html`<option value="${v}" ${v === String(d.days) ? raw('selected') : ''}>${l}</option>`)}</select></label>
      <label>Situação<select name="status">${selectOptions(
        [...Object.entries(cfg.status).map(([value, label]) => ({ value, label: `${label} (${c[value] || 0})` })), { value: 'todos', label: 'Todos, com arquivados' }],
        q.status,
        { placeholder: 'Todos (sem arquivados)' },
      )}</select></label>
      <label>Categoria<select name="categoria">${selectOptions(cfg.catalog.categories.map((x) => ({ value: x.slug, label: x.label })), q.categoria, { placeholder: 'Todas' })}</select></label>
      <label>Origem<select name="origem">${selectOptions(Object.entries(cfg.origins).map(([value, label]) => ({ value, label })), q.origem, { placeholder: 'Todas' })}</select></label>
      <label class="grow">Buscar<input name="q" value="${q.q}" placeholder="Título, endereço ou tag"></label>
    </form>
    ${d.items.length ? html`<div class="table-wrap"><table class="blog-table">
      <thead><tr><th>Post</th><th>Situação</th><th class="num" title="Acessos no período · desde o início">Acessos</th><th class="num">Curtidas</th><th class="num" title="Cliques no botão para a LP">Cliques LP</th><th class="num">Leads</th><th>Atualizado</th></tr></thead>
      <tbody>${d.items.map((p) => postRow(cfg, p))}</tbody></table></div>` : empty('Nenhum post com esses filtros. Comece pelo botão Novo post ou crie um a partir de uma notícia em Mercado.')}
  </div>`);
  const form = $('[data-filters]', view);
  const apply = () => go('#/blog/posts', Object.fromEntries(new FormData(form)));
  form.addEventListener('change', apply);
  form.addEventListener('submit', (e) => (e.preventDefault(), apply()));
  on(view, 'click', 'tr[data-href]', (e, tr) => {
    if (e.target.closest('a')) return;
    location.hash = tr.dataset.href;
  });
  return undefined;
}

function postRow(cfg, p) {
  const live = p.status === 'publicado';
  const when = live ? html`<br><small class="muted">desde ${fmtDate(p.published_at)}</small>` : p.status === 'agendado' ? html`<br><small class="muted">${fmtDateTime(p.scheduled_at)}</small>` : '';
  return html`<tr data-href="#/blog/posts/${p.id}" class="clickable">
    <td data-label="Post"><div class="blog-row-title">${p.cover_url ? html`<img src="${p.cover_url}" alt="" loading="lazy">` : html`<span class="blog-row-ph">${icon('imagem', 16)}</span>`}
      <div><strong>${p.title}</strong>${p.featured ? html` <span class="badge" title="Destaque na home do blog">destaque</span>` : ''}
      <small class="muted">${catLabel(cfg, p.category)} · ${cfg.origins[p.origin] || p.origin}${p.kind === 'noticia' ? ' · notícia' : ''}${live ? html` · <a href="${p.url}" target="_blank" rel="noopener">/${p.slug}</a>` : html` · /${p.slug}`}</small></div></div></td>
    <td data-label="Situação">${statusBadge(cfg, p.status)} ${when}</td>
    <td class="num" data-label="Acessos">${live && !p.period.views ? html`<span class="badge warn" title="Nenhuma leitura no período">sem acesso</span>` : html`<strong>${fmtNum(p.period.views)}</strong>`}<small class="muted"> · ${fmtNum(p.total.views)}</small></td>
    <td class="num" data-label="Curtidas">${fmtNum(p.total.likes)}</td>
    <td class="num" data-label="Cliques LP">${fmtNum(p.period.cta)}</td>
    <td class="num" data-label="Leads">${p.period.leads ? html`<strong class="ok-text">${p.period.leads}</strong>` : '0'}</td>
    <td data-label="Atualizado"><small>${relTime(p.updated_at)}${p.updated_by_name ? html`<br><span class="muted">${p.updated_by_name}</span>` : ''}</small></td>
  </tr>`;
}

/**
 * Barras de acessos por dia (uma série, sem legenda): dias sem dado entram como zero.
 * A dica de cada barra mostra a data e os números; a área de toque é a coluna inteira.
 */
function barChart(series, since, days, { height = 120, field: f = 'views', label = 'acesso(s)' } = {}) {
  const byDay = Object.fromEntries((series || []).map((s) => [s.day, s]));
  const list = [];
  const start = new Date(`${since}T12:00:00Z`);
  for (let i = 0; i < Number(days); i++) {
    const dt = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
    list.push({ day: dt, v: Number(byDay[dt]?.[f]) || 0, likes: Number(byDay[dt]?.likes) || 0 });
  }
  const max = Math.max(1, ...list.map((x) => x.v));
  if (!list.some((x) => x.v)) return html`<p class="muted small blog-chart-empty">Ainda sem acessos registrados no período.</p>`;
  const W = 1000;
  const slot = W / list.length;
  const bw = Math.max(2, Math.min(18, slot - 2));
  const plot = height;
  const dayLabel = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const ticks = [0, Math.floor((list.length - 1) / 2), list.length - 1];
  // Texto fora do SVG (o SVG estica na largura; os rótulos não podem esticar junto)
  return html`<div class="blog-chart-wrap"><small class="muted blog-chart-max">máx. ${fmtNum(max)} ${label.replace('(s)', 's')} em um dia</small>
    <svg class="blog-chart" style="height:${height}px" viewBox="0 0 ${W} ${height}" preserveAspectRatio="none" role="img" aria-label="Acessos por dia: máximo de ${max} em um dia">
    <line x1="0" x2="${W}" y1="${plot - 0.5}" y2="${plot - 0.5}" class="axis"/>
    ${list.map((x, i) => {
      const h = x.v ? Math.max(3, (x.v / max) * (plot - 6)) : 0;
      const cx = i * slot + slot / 2;
      return raw(`<g class="bar"><title>${dayLabel(x.day)}: ${x.v} ${label}${x.likes ? ` · ${x.likes} curtida(s)` : ''}</title><rect class="hit" x="${i * slot}" y="0" width="${slot}" height="${plot}"/>${h ? `<path class="mark" d="M${cx - bw / 2},${plot} v${-(h - 3)} q0,-3 3,-3 h${bw - 6} q3,0 3,3 v${h - 3} z"/>` : ''}</g>`);
    })}
  </svg>
  <div class="blog-chart-axis">${ticks.map((i) => html`<span>${dayLabel(list[i].day)}</span>`)}</div></div>`;
}

/* ------------------------- Editor ------------------------- */

/** Markdown simples para a prévia (o blog usa um conversor completo na publicação). */
function mdPreview(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/_([^_]+)_/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [];
  let list = null;
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of String(src || '').split('\n')) {
    const t = line.trim();
    let m;
    if (!t) flush();
    else if ((m = /^(#{2,4})\s+(.*)$/.exec(t))) {
      flush();
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if ((m = /^[-*]\s+(.*)$/.exec(t)) || (m = /^\d+[.)]\s+(.*)$/.exec(t))) {
      const kind = /^\d/.test(t) ? 'ol' : 'ul';
      if (para.length) {
        out.push(`<p>${inline(para.join(' '))}</p>`);
        para = [];
      }
      if (list !== kind) {
        if (list) out.push(`</${list}>`);
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = /^>\s?(.*)$/.exec(t))) {
      flush();
      out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else {
      if (list) flush();
      para.push(t);
    }
  }
  flush();
  return out.join('\n') || '<p class="muted">Nada para mostrar ainda.</p>';
}

const words = (s) => (String(s || '').match(/\S+/g) || []).length;

function blankPost(cfg) {
  return {
    id: null, slug: '', title: '', excerpt: '', quick_answer: '', body_md: '', category: cfg.catalog.categories[0]?.slug, tags: [], author: cfg.catalog.authors[0]?.key,
    kind: 'artigo', origin: 'proprio', status: 'rascunho', source_name: '', source_url: '', noindex: false, featured: false, seo_title: '', seo_description: '',
    cover_id: null, cover_url: null, cta: { lp: '', title: '', text: '', label: '' }, tools: [], materials: [], old_slugs: [],
  };
}

async function editorPage(view, cfg, id) {
  const isNew = id === 'novo';
  const d = isNew ? { post: blankPost(cfg), metrics: null, lps: cfg.lps } : await get(`/api/blog/posts/${id}`);
  const p = d.post;
  const can = cfg.can_publish;
  const locked = p.status === 'arquivado';
  const lps = (d.lps || cfg.lps || []).map((l) => ({ value: l.slug, label: `${l.nome} (${l.area})` }));
  const checks = (name, list, selected) =>
    list.length
      ? html`<div class="blog-checks">${list.map((x) => html`<label class="check"><input type="checkbox" name="${name}" value="${x.id}" ${selected.includes(String(x.id).toLowerCase()) ? raw('checked') : ''}> ${x.title}</label>`)}</div>`
      : html`<small class="muted">A lista chega do blog na primeira sincronização.</small>`;
  render(view, html`<div class="page blog-editor">
    <div class="page-head"><div><a class="small" href="#/blog/posts">← Posts</a>
      <h1>${isNew ? 'Novo post' : p.title}</h1>
      <p class="muted">${statusBadge(cfg, p.status)}
        ${p.status === 'publicado' ? html` no ar desde ${fmtDateTime(p.published_at)} · <a href="${p.url}" target="_blank" rel="noopener">ver no blog ${icon('externo', 13)}</a>` : ''}
        ${p.status === 'agendado' ? html` para ${fmtDateTime(p.scheduled_at)}` : ''}
        ${p.updated_by_name ? html` · alterado por ${p.updated_by_name} ${relTime(p.updated_at)}` : ''}</p></div>
      <div class="actions" data-actions>${actionButtons(cfg, p, isNew)}</div></div>
    ${locked ? html`<div class="alert warn">Post arquivado: fora do ar e sem edição. ${can ? 'Use Restaurar para voltar a editar.' : ''}</div>` : ''}
    ${!can && !isNew ? html`<div class="alert">Você escreve e manda para revisão; o administrador ou o líder publica.</div>` : ''}
    <form data-post-form class="blog-edit-grid" novalidate>
      <fieldset class="blog-main card" ${locked ? raw('disabled') : ''}>
        ${field({ name: 'title', label: 'Título', value: p.title, required: true, maxlength: 160 })}
        <div class="field"><label for="blog-slug">Endereço do post</label>
          <div class="blog-slug"><span class="muted">${cfg.site_url.replace(/^https?:\/\//, '')}/</span><input id="blog-slug" name="slug" value="${p.slug}" placeholder="gerado pelo título" pattern="[a-z0-9-]*" autocomplete="off" spellcheck="false"></div>
          <small>${p.status === 'publicado' ? 'Mudar o endereço de um post no ar cria um redirecionamento do antigo para o novo (os links não quebram).' : 'Letras minúsculas, números e hífens. Em branco, o CRM monta pelo título.'}${p.old_slugs?.length ? html` Endereços antigos: ${p.old_slugs.join(', ')}.` : ''}</small></div>
        ${field({ name: 'excerpt', label: 'Resumo (aparece nas listas e no Google)', type: 'textarea', rows: 2, value: p.excerpt, help: 'Em branco, o CRM usa o começo do texto ao publicar.' })}
        ${field({ name: 'quick_answer', label: 'Resposta rápida (caixa no topo do post)', type: 'textarea', rows: 2, value: p.quick_answer, help: 'Opcional: a resposta direta em até 3 frases.' })}
        <div class="field blog-body"><div class="blog-body-head"><label for="blog-body">Texto</label>
          <div class="seg"><button type="button" class="btn small active" data-mode="write">Escrever</button><button type="button" class="btn small" data-mode="preview">Pré-visualizar</button></div></div>
          <textarea id="blog-body" name="body_md" rows="24" spellcheck="true">${p.body_md}</textarea>
          <div class="blog-preview" data-preview hidden></div>
          <small><span data-words>${words(p.body_md)}</span> palavra(s). Formatação: <code>## Subtítulo</code>, <code>**negrito**</code>, <code>*itálico*</code>, <code>- item</code>, <code>[texto](https://link)</code>, <code>&gt; citação</code>. Nunca prometa contemplação nem prazo.</small></div>
      </fieldset>
      <aside class="blog-side">
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Publicação</h3>
          ${field({ name: 'category', label: 'Categoria', type: 'select', options: cfg.catalog.categories.map((x) => ({ value: x.slug, label: x.label })), value: p.category, allowEmpty: false })}
          <div class="grid">
            ${field({ name: 'kind', label: 'Tipo', type: 'select', options: Object.entries(cfg.kinds).map(([value, label]) => ({ value, label })), value: p.kind, allowEmpty: false })}
            ${field({ name: 'author', label: 'Autor', type: 'select', options: cfg.catalog.authors.map((a) => ({ value: a.key, label: a.name })), value: p.author, allowEmpty: false })}
          </div>
          ${field({ name: 'tags', label: 'Tags', value: (p.tags || []).join(', '), placeholder: 'consórcio, imóvel, lance', help: 'Separe por vírgula.' })}
          ${field({ name: 'featured', label: 'Destaque na home do blog', type: 'checkbox', value: p.featured })}
        </fieldset>
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Capa</h3>
          <div class="blog-cover" data-cover>${p.cover_url ? html`<img src="${p.cover_url}" alt="Capa do post">` : html`<span class="muted small">Sem capa: o blog usa a imagem padrão da categoria.</span>`}</div>
          <input type="hidden" name="cover_id" value="${p.cover_id || ''}">
          <div class="actions"><label class="btn small">${icon('imagem', 14)} Escolher imagem<input type="file" accept="image/jpeg,image/png,image/webp" data-cover-file hidden></label>
            <button type="button" class="btn small ghost" data-cover-remove ${p.cover_id ? '' : raw('hidden')}>Remover</button></div>
          <small class="muted">JPG, PNG ou WebP até 3 MB. Ideal: 1200 × 675 px.</small>
        </fieldset>
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Chamada para a LP</h3>
          <p class="small muted">O botão no fim do post leva à LP com a origem marcada (utm_campaign = endereço do post), para o lead chegar no CRM com o post que o trouxe.</p>
          ${field({ name: 'cta_lp', label: 'LP de destino', type: 'select', options: lps, value: p.cta.lp, placeholder: 'Automática pela categoria' })}
          ${field({ name: 'cta_title', label: 'Título da chamada', value: p.cta.title, placeholder: 'Padrão da área', maxlength: 120 })}
          ${field({ name: 'cta_text', label: 'Texto', type: 'textarea', rows: 2, value: p.cta.text, placeholder: 'Padrão da área' })}
          ${field({ name: 'cta_label', label: 'Texto do botão', value: p.cta.label, placeholder: 'Padrão da área', maxlength: 40 })}
        </fieldset>
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Ferramentas e materiais</h3>
          <div class="field"><label>Calculadoras no post</label>${checks('tools', cfg.catalog.tools, (p.tools || []).map(String))}</div>
          <div class="field"><label>E-books e planilhas</label>${checks('materials', cfg.catalog.materials, (p.materials || []).map(String))}</div>
        </fieldset>
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Google (SEO)</h3>
          ${field({ name: 'seo_title', label: 'Título no Google', value: p.seo_title, placeholder: 'Igual ao título', maxlength: 70, help: 'Até 60 a 70 caracteres.' })}
          ${field({ name: 'seo_description', label: 'Descrição no Google', type: 'textarea', rows: 3, value: p.seo_description, placeholder: 'Igual ao resumo', help: 'Até 155 caracteres.' })}
          ${field({ name: 'noindex', label: 'Não indexar no Google (conteúdo republicado de parceiro)', type: 'checkbox', value: p.noindex })}
        </fieldset>
        <fieldset class="card" ${locked ? raw('disabled') : ''}><h3>Fonte</h3>
          <p class="small muted">Notícia ou conteúdo de terceiros: o blog mostra o crédito com o link no fim do post.</p>
          ${field({ name: 'source_name', label: 'Nome da fonte', value: p.source_name, maxlength: 120 })}
          ${field({ name: 'source_url', label: 'Link da matéria original', type: 'url', value: p.source_url })}
        </fieldset>
        ${d.metrics ? metricsCard(d.metrics) : ''}
      </aside>
    </form>
  </div>`);

  const form = $('[data-post-form]', view);
  const body = form.body_md;
  const preview = $('[data-preview]', view);
  let dirty = false;
  form.addEventListener('input', () => {
    dirty = true;
  });
  body.addEventListener('input', () => {
    $('[data-words]', view).textContent = words(body.value);
  });
  on(view, 'click', '[data-mode]', (e, b) => {
    const pv = b.dataset.mode === 'preview';
    view.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('active', x === b));
    if (pv) preview.innerHTML = mdPreview(body.value);
    preview.hidden = !pv;
    body.hidden = pv;
  });
  // Capa: envia na hora e guarda o número da imagem no formulário
  on(view, 'change', '[data-cover-file]', async (e, input) => {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) return toast('Imagem maior que 3 MB. Reduza e tente de novo.', 'error');
    try {
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('Não consegui ler a imagem.'));
        r.readAsDataURL(file);
      });
      const up = await post('/api/blog/midia', { data, filename: file.name });
      form.cover_id.value = up.id;
      render($('[data-cover]', view), html`<img src="/api/blog/midia/${up.id}" alt="Capa do post">`);
      $('[data-cover-remove]', view).hidden = false;
      dirty = true;
      toast('Capa carregada. Salve o post para gravar.');
    } catch (err) {
      toastError(err);
    } finally {
      input.value = '';
    }
  });
  on(view, 'click', '[data-cover-remove]', (e, b) => {
    form.cover_id.value = '';
    render($('[data-cover]', view), html`<span class="muted small">Sem capa.</span>`);
    b.hidden = true;
    dirty = true;
  });

  const payload = () => {
    const fd = new FormData(form);
    return {
      title: fd.get('title'), slug: fd.get('slug'), excerpt: fd.get('excerpt'), quick_answer: fd.get('quick_answer'), body_md: fd.get('body_md'),
      category: fd.get('category'), kind: fd.get('kind'), author: fd.get('author'), tags: fd.get('tags'),
      featured: fd.get('featured') === 'on', noindex: fd.get('noindex') === 'on',
      cover_id: fd.get('cover_id') ? Number(fd.get('cover_id')) : null,
      cta: { lp: fd.get('cta_lp'), title: fd.get('cta_title'), text: fd.get('cta_text'), label: fd.get('cta_label') },
      tools: fd.getAll('tools'), materials: fd.getAll('materials'),
      seo_title: fd.get('seo_title'), seo_description: fd.get('seo_description'), source_name: fd.get('source_name'), source_url: fd.get('source_url'),
    };
  };
  const save = async () => {
    const data = payload();
    if (!String(data.title || '').trim()) throw new Error('Escreva o título.');
    const saved = isNew ? await post('/api/blog/posts', data) : await put(`/api/blog/posts/${p.id}`, data);
    dirty = false;
    return saved;
  };
  const busy = async (btn, fn) => {
    btn.disabled = true;
    try {
      await fn();
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  };
  on(view, 'click', '[data-save]', (e, b) =>
    busy(b, async () => {
      const saved = await save();
      toast(isNew ? 'Rascunho criado.' : 'Post salvo.');
      if (isNew) location.hash = `#/blog/posts/${saved.id}`;
      else editorPage(view, cfg, p.id);
    }),
  );
  on(view, 'click', '[data-act]', (e, b) =>
    busy(b, async () => {
      const action = b.dataset.act;
      let extra = {};
      if (action === 'agendar') {
        const when = await modal({
          title: 'Agendar publicação',
          body: html`${field({ name: 'quando', label: 'Data e hora (Brasília)', type: 'datetime', value: p.scheduled_at || new Date(Date.now() + 86400000).toISOString(), required: true })}<p class="small muted">O post entra no ar sozinho nesse horário (o blog atualiza em até 2 minutos).</p>`,
          submitLabel: 'Agendar',
          onSubmit: (v) => fromLocalInput(v.quando),
        });
        if (!when) return;
        extra = { scheduled_at: when };
      }
      if (action === 'arquivar' && !(await confirmDialog('Arquivar post', 'O post sai do ar (quem abrir o link vê "página não encontrada"). Dá para restaurar depois.', { confirmLabel: 'Arquivar', danger: true }))) return;
      if (action === 'publicar' && p.status !== 'publicado' && !(await confirmDialog('Publicar agora', `O post entra no ar em ${cfg.site_url}/ em até 2 minutos. Confira o texto: nada de promessa de contemplação ou prazo.`, { confirmLabel: 'Publicar' }))) return;
      const target = dirty || isNew ? await save() : p;
      await post(`/api/blog/posts/${target.id}/acao`, { action, ...extra });
      toast({ revisao: 'Enviado para revisão.', publicar: 'Publicado. Entra no ar no blog em até 2 minutos.', agendar: 'Publicação agendada.', rascunho: 'Voltou para rascunho.', arquivar: 'Post arquivado.', restaurar: 'Post restaurado como rascunho.' }[action] || 'Pronto.');
      if (isNew) location.hash = `#/blog/posts/${target.id}`;
      else editorPage(view, cfg, p.id);
    }),
  );
  on(view, 'click', '[data-delete]', (e, b) =>
    busy(b, async () => {
      if (!(await confirmDialog('Excluir rascunho', 'O rascunho é apagado de vez.', { confirmLabel: 'Excluir', danger: true }))) return;
      await del(`/api/blog/posts/${p.id}`);
      toast('Rascunho excluído.');
      location.hash = '#/blog/posts';
    }),
  );
  // Sair com alteração sem salvar: pergunta antes
  const guard = (e) => {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', guard);
  return () => window.removeEventListener('beforeunload', guard);
}

function actionButtons(cfg, p, isNew) {
  const can = cfg.can_publish;
  const b = (act, label, cls = '') => html`<button type="button" class="btn ${cls}" data-act="${act}">${label}</button>`;
  if (p.status === 'arquivado') return can ? b('restaurar', 'Restaurar') : '';
  return html`<button type="button" class="btn ${p.status === 'publicado' ? 'primary' : ''}" data-save>${isNew ? 'Salvar rascunho' : p.status === 'publicado' ? 'Salvar e atualizar no ar' : 'Salvar'}</button>
    ${p.status === 'rascunho' && !can ? b('revisao', 'Enviar para revisão', 'primary') : ''}
    ${p.status === 'rascunho' && can ? b('revisao', 'Enviar para revisão') : ''}
    ${can && p.status !== 'publicado' ? b('agendar', p.status === 'agendado' ? 'Reagendar' : 'Agendar') : ''}
    ${can && p.status !== 'publicado' ? b('publicar', 'Publicar agora', 'primary') : ''}
    ${can && ['revisao', 'agendado', 'publicado'].includes(p.status) ? b('rascunho', p.status === 'publicado' ? 'Tirar do ar (rascunho)' : 'Voltar para rascunho', 'ghost') : ''}
    ${can && p.status === 'publicado' ? b('arquivar', 'Arquivar', 'ghost') : ''}
    ${can && !isNew && !p.first_published_at ? html`<button type="button" class="btn ghost danger-text" data-delete>Excluir</button>` : ''}`;
}

function metricsCard(m) {
  const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  return html`<section class="card blog-metrics"><h3>Números do post</h3>
    <div class="blog-mgrid">
      <div><strong>${fmtNum(m.views)}</strong><small>acessos</small></div>
      <div><strong>${fmtNum(m.likes)}</strong><small>curtidas</small></div>
      <div><strong>${fmtNum(m.shares)}</strong><small>compartilh.</small></div>
      <div><strong>${fmtNum(m.cta)}</strong><small>cliques na LP</small></div>
      <div><strong>${fmtNum(m.leads_blog)}</strong><small>leads no blog</small></div>
      <div><strong>${fmtNum(m.leads_crm)}</strong><small>leads no CRM</small></div>
    </div>
    <small class="muted">Acessos nos últimos 30 dias:</small>
    ${barChart(m.daily, since, 30, { height: 56 })}
  </section>`;
}

/* ------------------------- Mercado e Blogs parceiros ------------------------- */

async function itemsPage(view, cfg, kind, params) {
  const page = kind === 'mercado' ? 'mercado' : 'parceiros';
  const q = { tipo: kind, status: params.status || '', area: params.area || '', fonte: params.fonte || '', q: params.q || '', pagina: params.pagina || '1' };
  const d = await get('/api/blog/itens', q);
  const manager = cfg.can_publish;
  const title = kind === 'mercado' ? 'Mercado' : 'Blogs parceiros';
  const intro =
    kind === 'mercado'
      ? 'Notícias de mercado que o CRM coleta das fontes (ou que a equipe cola pelo link). Valide, mande na comunidade do WhatsApp e transforme em notícia no blog.'
      : 'O que os blogs parceiros publicaram sobre consórcio, planejamento, seguros e investimentos. Aproveite como pauta: o CRM cria o rascunho com resumo e link, ou um texto próprio com IA, sempre com crédito.';
  const chip = (value, label, n) => html`<button type="button" class="chip ${q.status === value ? 'active' : ''}" data-status="${value}">${label}${n != null ? html`<strong>${n}</strong>` : ''}</button>`;
  render(view, html`<div class="page blog-page">
    <div class="page-head"><div><h1>Blog › ${title}</h1><p class="muted">${intro}</p></div>
      <div class="actions">
        <button class="btn primary" data-add>${icon('adicionar', 16)} ${kind === 'mercado' ? 'Adicionar notícia' : 'Adicionar post pelo link'}</button>
        <button class="btn" data-collect ${d.sources.some((s) => s.active) ? '' : raw('disabled title="Cadastre uma fonte primeiro"')}>${icon('baixar', 16)} Coletar agora</button>
      </div></div>
    ${tabs(cfg, page)}
    ${kind === 'parceiro' ? html`<div class="alert">Direito autoral: o CRM guarda só título, resumo e link. Reproduzir o texto inteiro só com <strong>autorização por escrito</strong> do parceiro (marque "Autorizou republicar" na fonte); nesse caso o post sai com crédito e sem indexação no Google, para não competir com o original.</div>` : ''}
    <div class="blog-chips">
      ${chip('', 'A tratar', d.counts.nova + d.counts.validada)}
      ${chip('nova', 'Novas', d.counts.nova)}
      ${chip('validada', 'Validadas', d.counts.validada)}
      ${chip('aproveitada', 'Viraram post', d.counts.aproveitada)}
      ${chip('descartada', 'Descartadas', d.counts.descartada)}
      ${chip('todos', 'Todas')}
    </div>
    <form class="filters" data-filters>
      <label>Tema<select name="area">${selectOptions(Object.entries(cfg.areas).map(([value, label]) => ({ value, label })), q.area, { placeholder: 'Todos' })}</select></label>
      <label>Fonte<select name="fonte">${selectOptions(d.sources.map((s) => ({ value: s.id, label: s.name })), q.fonte, { placeholder: 'Todas' })}</select></label>
      <label class="grow">Buscar<input name="q" value="${q.q}" placeholder="Palavra no título ou no resumo"></label>
      <input type="hidden" name="status" value="${q.status}">
      <small class="muted">${d.last_collection ? `Última coleta ${relTime(d.last_collection)}.` : 'Nenhuma coleta ainda.'} ${cfg.collect.ativa ? `Automática a cada ${cfg.collect.intervalo_horas} h.` : 'Coleta automática desligada.'}</small>
    </form>
    <div class="blog-items">${d.items.length ? d.items.map((it) => itemCard(cfg, it)) : empty(d.sources.length ? 'Nada por aqui com esses filtros.' : 'Nenhuma fonte cadastrada ainda. Cadastre abaixo os sites (com RSS) que o CRM deve acompanhar.')}</div>
    ${d.pages > 1 ? html`<div class="pager"><span>${d.total} item(ns) · página ${d.page} de ${d.pages}</span>
      <button class="btn small ghost" data-page="${d.page - 1}" ${d.page <= 1 ? raw('disabled') : ''}>Anterior</button>
      <button class="btn small ghost" data-page="${d.page + 1}" ${d.page >= d.pages ? raw('disabled') : ''}>Próxima</button></div>` : ''}
    <section class="card blog-sources"><div class="blog-sources-head"><h2>Fontes ${kind === 'mercado' ? 'de notícias' : '(blogs parceiros)'}</h2>
      ${manager ? html`<button class="btn small" data-source-new>${icon('adicionar', 14)} Nova fonte</button>` : ''}</div>
      ${d.sources.length ? html`<div class="table-wrap"><table><thead><tr><th>Fonte</th><th>Temas</th><th>Última coleta</th><th class="num">Itens</th><th></th></tr></thead><tbody>
        ${d.sources.map((s) => html`<tr>
          <td data-label="Fonte"><strong>${s.name}</strong>${s.authorized ? html` <span class="badge ok" title="O parceiro autorizou republicar o texto completo">autorizou republicar</span>` : ''}${s.active ? '' : html` <span class="badge muted">pausada</span>`}<br><small class="muted">${s.feed_url || s.site_url}</small></td>
          <td data-label="Temas"><small>${s.areas.length ? s.areas.map((a) => cfg.areas[a]).join(', ') : 'Todos'}${s.keywords ? html`<br><span class="muted">palavras: ${s.keywords}</span>` : ''}</small></td>
          <td data-label="Última coleta"><small>${s.last_run_at ? html`${relTime(s.last_run_at)} · ${s.last_status === 'ok' ? html`<span class="ok-text">${s.last_new} novo(s)</span>` : html`<span class="danger-text" title="${s.last_error || ''}">${s.last_status === 'bloqueado' ? 'bloqueada pelo robots.txt' : 'erro'}</span>`}` : 'ainda não'}${s.last_error ? html`<br><span class="muted">${s.last_error}</span>` : ''}</small></td>
          <td class="num" data-label="Itens">${s.items}${s.new_items ? html` <small class="muted">(${s.new_items} nova(s))</small>` : ''}</td>
          <td class="actions-cell">${manager ? html`<button class="btn small ghost" data-source-run="${s.id}" title="Coletar só esta fonte">Coletar</button><button class="btn small ghost" data-source-edit="${s.id}">Editar</button><button class="btn small ghost danger-text" data-source-del="${s.id}">Excluir</button>` : ''}</td>
        </tr>`)}</tbody></table></div>` : html`<p class="muted small">${manager ? 'Cadastre o site da fonte: o CRM acha o RSS sozinho (ou informe o endereço do feed).' : 'O administrador ou o líder cadastra as fontes.'}</p>`}
      <p class="small muted">A coleta lê o RSS público de cada site, respeita o robots.txt, identifica-se como coletor do CRM e espera entre um site e outro.</p>
    </section>
  </div>`);

  const base = `#/blog/${page}`;
  const form = $('[data-filters]', view);
  const apply = (extra = {}) => go(base, { ...Object.fromEntries(new FormData(form)), ...extra });
  form.addEventListener('change', () => apply());
  form.addEventListener('submit', (e) => (e.preventDefault(), apply()));
  on(view, 'click', '[data-status]', (e, b) => apply({ status: b.dataset.status, pagina: '' }));
  on(view, 'click', '[data-page]', (e, b) => apply({ pagina: b.dataset.page }));
  const reload = () => itemsPage(view, cfg, kind, params);
  const items = Object.fromEntries(d.items.map((x) => [x.id, x]));

  on(view, 'click', '[data-add]', () => addItemDialog(kind, reload));
  on(view, 'click', '[data-collect]', async (e, b) => {
    b.disabled = true;
    toast('Coletando… pode levar até 1 minuto.');
    try {
      const r = await post('/api/blog/coletar', { kind });
      const bad = r.results.filter((x) => x.status !== 'ok');
      toast(`${r.added} item(ns) novo(s) de ${r.results.length} fonte(s).${bad.length ? ` ${bad.length} com problema (veja nas fontes).` : ''}${r.pending ? ` ${r.pending} fonte(s) ficaram para a próxima rodada.` : ''}`, bad.length ? 'error' : 'ok');
      reload();
    } catch (err) {
      toastError(err);
      b.disabled = false;
    }
  });
  on(view, 'click', '[data-item-status]', async (e, b) => {
    try {
      await patch(`/api/blog/itens/${b.dataset.id}`, { status: b.dataset.itemStatus });
      reload();
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'change', '[data-item-area]', async (e, sel) => {
    try {
      await patch(`/api/blog/itens/${sel.dataset.itemArea}`, { area: sel.value });
      toast('Tema alterado.');
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'click', '[data-community]', (e, b) => communityDialog(cfg, items[b.dataset.community], reload));
  on(view, 'click', '[data-draft]', (e, b) => draftDialog(cfg, items[b.dataset.draft]));
  on(view, 'click', '[data-source-new]', () => sourceDialog(cfg, kind, null, reload));
  on(view, 'click', '[data-source-edit]', (e, b) => sourceDialog(cfg, kind, d.sources.find((s) => s.id === Number(b.dataset.sourceEdit)), reload));
  on(view, 'click', '[data-source-del]', async (e, b) => {
    const s = d.sources.find((x) => x.id === Number(b.dataset.sourceDel));
    if (!(await confirmDialog('Excluir fonte', `A fonte "${s.name}" deixa de ser coletada. Os itens já coletados continuam na lista.`, { confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await del(`/api/blog/fontes/${s.id}`);
      reload();
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'click', '[data-source-run]', async (e, b) => {
    b.disabled = true;
    try {
      const r = await post('/api/blog/coletar', { source_id: Number(b.dataset.sourceRun) });
      const x = r.results[0];
      toast(x ? (x.status === 'ok' ? `${x.added} item(ns) novo(s).` : x.error) : 'Fonte pausada.', x && x.status !== 'ok' ? 'error' : 'ok');
      reload();
    } catch (err) {
      toastError(err);
      b.disabled = false;
    }
  });
  return undefined;
}

function itemCard(cfg, it) {
  const when = it.published_at || it.collected_at;
  return html`<article class="blog-item ${it.status}">
    ${it.image_url ? html`<img src="${it.image_url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    <div class="blog-item-body">
      <div class="blog-item-meta"><span class="badge ${ITEM_KIND[it.status]}">${{ nova: 'Nova', validada: 'Validada', aproveitada: 'Virou post', descartada: 'Descartada' }[it.status]}</span>
        <small class="muted">${it.source_name || 'Fonte'} · ${relTime(when)}${it.author ? ` · ${it.author}` : ''}</small>
        <select class="blog-area" data-item-area="${it.id}" aria-label="Tema">${selectOptions(Object.entries(cfg.areas).map(([value, label]) => ({ value, label })), it.area, { allowEmpty: false })}</select>
        ${it.community_sent_at ? html`<span class="badge ok" title="Enviado por ${it.community_sent_by_name || ''}">${icon('whatsapp', 12)} na comunidade ${relTime(it.community_sent_at)}</span>` : ''}
        ${it.has_content ? html`<span class="badge" title="Texto completo guardado (parceiro autorizou)">texto completo</span>` : ''}</div>
      <h3><a href="${it.url}" target="_blank" rel="noopener noreferrer">${it.title} ${icon('externo', 13)}</a></h3>
      ${it.summary ? html`<p>${it.summary}</p>` : ''}
      ${it.notes ? html`<p class="small muted">Nota: ${it.notes}</p>` : ''}
      <div class="actions">
        ${it.status === 'nova' ? html`<button class="btn small" data-item-status="validada" data-id="${it.id}">${icon('confirmar', 14)} Validar</button>` : ''}
        ${it.kind === 'mercado' && it.status !== 'descartada' ? html`<button class="btn small" data-community="${it.id}">${icon('whatsapp', 14)} ${it.community_sent_at ? 'Enviar de novo' : 'Enviar na comunidade'}</button>` : ''}
        ${it.post_id ? html`<a class="btn small primary" href="#/blog/posts/${it.post_id}">Abrir post${it.post_status ? ` (${cfg.status[it.post_status]?.toLowerCase() || it.post_status})` : ''}</a>` : it.status !== 'descartada' ? html`<button class="btn small primary" data-draft="${it.id}">${icon('caneta', 14)} Criar post</button>` : ''}
        ${['nova', 'validada'].includes(it.status) ? html`<button class="btn small ghost" data-item-status="descartada" data-id="${it.id}">Descartar</button>` : ''}
        ${it.status === 'descartada' ? html`<button class="btn small ghost" data-item-status="nova" data-id="${it.id}">Recuperar</button>` : ''}
        ${it.reviewed_by_name ? html`<small class="muted">${it.status === 'descartada' ? 'descartada' : 'validada'} por ${it.reviewed_by_name}</small>` : ''}
      </div>
    </div>
  </article>`;
}

async function addItemDialog(kind, done) {
  const r = await modal({
    title: kind === 'mercado' ? 'Adicionar notícia de mercado' : 'Adicionar post de parceiro',
    body: html`${field({ name: 'url', label: 'Link', type: 'url', required: true, placeholder: 'https://…' })}
      <p class="small muted">Cole o link: o CRM busca o título e o resumo na página. Se não conseguir, preencha abaixo.</p>
      ${field({ name: 'title', label: 'Título (opcional)' })}
      ${field({ name: 'summary', label: 'Resumo (opcional)', type: 'textarea', rows: 3 })}
      ${field({ name: 'notes', label: 'Nota para a equipe (opcional)', type: 'textarea', rows: 2 })}`,
    submitLabel: 'Adicionar',
    onSubmit: (v) => post('/api/blog/itens', { kind, url: v.url, title: v.title, summary: v.summary, notes: v.notes }),
  });
  if (!r) return;
  toast(r.duplicate ? 'Esse link já está na lista.' : 'Adicionado.');
  done();
}

async function communityDialog(cfg, it, done) {
  let pv;
  try {
    pv = await get(`/api/blog/itens/${it.id}/comunidade`);
  } catch (err) {
    return toastError(err);
  }
  const r = await modal({
    title: 'Enviar na comunidade',
    body: html`${pv.configured ? html`<p class="small">Vai para <strong>${pv.group || 'o grupo configurado'}</strong> pelo WhatsApp Lite.</p>` : html`<div class="alert warn">A comunidade ainda não está configurada. ${cfg.is_admin ? html`Escolha o número e o grupo em <a href="#/blog/configuracao">Blog › Configuração</a>.` : 'Peça ao administrador para configurar em Blog › Configuração.'} Dá para copiar o texto e mandar à mão.</div>`}
      ${pv.sent_at ? html`<p class="small muted">Já enviado ${relTime(pv.sent_at)}.</p>` : ''}
      ${field({ name: 'text', label: 'Mensagem', type: 'textarea', rows: 10, value: pv.text })}
      <p class="small muted">Confira antes: a mensagem sai como está. ${it.post_status === 'publicado' ? 'O link leva ao post no blog.' : 'Quando o post desta notícia estiver no ar, o link passa a levar ao blog.'}</p>`,
    submitLabel: pv.configured ? 'Enviar' : 'Copiar texto',
    onSubmit: async (v) => {
      if (!pv.configured) {
        await navigator.clipboard?.writeText(v.text);
        return { copied: true };
      }
      return post(`/api/blog/itens/${it.id}/comunidade`, { text: v.text });
    },
  });
  if (!r) return;
  if (r.copied) toast('Texto copiado.');
  else if (r.sent) toast(r.simulated ? 'Envio simulado (WhatsApp Lite em modo de teste).' : `Enviado em ${r.group}.`);
  else toast(r.reason || 'Não foi enviado.', 'error');
  done();
}

async function draftDialog(cfg, it) {
  const canRepublish = it.kind === 'parceiro' && it.source_authorized && it.has_content;
  const opt = (value, label, help, disabled = false, checked = false) => html`<label class="blog-mode ${disabled ? 'disabled' : ''}"><input type="radio" name="mode" value="${value}" ${checked ? raw('checked') : ''} ${disabled ? raw('disabled') : ''}><span><strong>${label}</strong><small>${help}</small></span></label>`;
  const r = await modal({
    title: 'Criar post a partir do item',
    body: html`<p class="small"><strong>${it.title}</strong></p>
      <div class="blog-modes">
        ${opt('resumo', 'Resumo com link', 'Rascunho com o resumo, o link da fonte e um espaço para a análise da Vero. Você completa e publica.', false, true)}
        ${opt('ia', 'Texto próprio com IA', cfg.ai.available ? 'A IA escreve um texto original a partir da matéria (sem copiar), com crédito à fonte. Revise antes de publicar.' : 'Configure o Claude ou o Gemini em Integrações para usar.', !cfg.ai.available)}
        ${it.kind === 'parceiro' ? opt('republicar', 'Republicar na íntegra', canRepublish ? 'Texto completo do parceiro, com crédito e sem indexação no Google.' : 'Só para parceiro que autorizou por escrito (marque na fonte e colete de novo).', !canRepublish) : ''}
      </div>
      <p class="small muted">O post nasce como rascunho ${it.kind === 'mercado' ? 'do tipo notícia' : ''}, na categoria do tema (${cfg.areas[it.area] || 'Outros'}).</p>`,
    submitLabel: 'Criar rascunho',
    onSubmit: (v) => post(`/api/blog/itens/${it.id}/rascunho`, { mode: v.mode || 'resumo' }),
  });
  if (!r) return;
  toast(r.existing ? 'Este item já tem um post.' : 'Rascunho criado.');
  location.hash = `#/blog/posts/${r.post_id}`;
}

async function sourceDialog(cfg, kind, s, done) {
  const v = s || { kind, name: '', site_url: '', feed_url: '', areas: [], keywords: '', authorized: false, active: true };
  const r = await modal({
    title: s ? 'Editar fonte' : kind === 'mercado' ? 'Nova fonte de notícias' : 'Novo blog parceiro',
    wide: true,
    body: html`<div class="grid">
      ${field({ name: 'name', label: 'Nome', value: v.name, required: true, placeholder: kind === 'mercado' ? 'Ex.: Portal de economia' : 'Ex.: Blog do parceiro' })}
      ${field({ name: 'site_url', label: 'Site', type: 'url', value: v.site_url, placeholder: 'https://…' })}
      ${field({ name: 'feed_url', label: 'Endereço do RSS (opcional)', type: 'url', value: v.feed_url, placeholder: 'O CRM tenta achar sozinho', full: true, help: 'Costuma ser o site seguido de /feed ou /rss.' })}
      <div class="field full"><label>Temas que interessam</label><div class="blog-checks">${['consorcio', 'planejamento', 'seguros', 'investimentos', 'outros'].map((a) => html`<label class="check"><input type="checkbox" name="areas" value="${a}" ${v.areas.includes(a) ? raw('checked') : ''}> ${cfg.areas[a]}</label>`)}</div><small>Nenhum marcado: entram todos os temas.</small></div>
      ${field({ name: 'keywords', label: 'Palavras obrigatórias (opcional)', value: v.keywords || '', full: true, placeholder: 'consórcio, selic, seguro', help: 'Separe por vírgula. Só entra item que tenha ao menos uma delas no título ou no resumo.' })}
      ${kind === 'parceiro' ? field({ name: 'authorized', label: 'O parceiro autorizou por escrito republicar os textos na íntegra', type: 'checkbox', value: v.authorized, full: true }) : ''}
      ${field({ name: 'active', label: 'Coletar esta fonte', type: 'checkbox', value: v.active, full: true })}
    </div>`,
    submitLabel: 'Salvar',
    onSubmit: (_, form) => {
      const fd = new FormData(form);
      return post('/api/blog/fontes', {
        id: s?.id, kind, name: fd.get('name'), site_url: fd.get('site_url'), feed_url: fd.get('feed_url'), areas: fd.getAll('areas'), keywords: fd.get('keywords'),
        authorized: fd.get('authorized') === 'on', active: fd.get('active') === 'on',
      });
    },
  });
  if (!r) return;
  toast('Fonte salva. Use "Coletar" para buscar agora.');
  done();
}

/* ------------------------- Configuração (administrador) ------------------------- */

async function configPage(view, cfg) {
  if (!cfg.is_admin) {
    render(view, html`<div class="page"><h1>Blog › Configuração</h1>${tabs(cfg, 'configuracao')}<p class="muted">Só o administrador altera a configuração do blog.</p></div>`);
    return undefined;
  }
  const c = cfg.config;
  const insts = (cfg.instances || []).map((i) => ({ value: i.id, label: `${i.name}${i.status === 'conectado' ? '' : ' (desconectado)'}` }));
  const integ = cfg.integration;
  render(view, html`<div class="page blog-page">
    <div class="page-head"><div><h1>Blog › Configuração</h1><p class="muted">Endereço do blog, conexão com o servidor do blog, comunidade do WhatsApp, IA e coleta.</p></div></div>
    ${tabs(cfg, 'configuracao')}
    <section class="card"><h2>Conexão com o blog</h2>
      <p class="small">Situação: ${badge(integ.status === 'ativa' ? 'Conectado' : 'Aguardando conexão', integ.status === 'ativa' ? 'ok' : 'warn')}
        ${cfg.last_sync ? html` · última sincronização ${relTime(cfg.last_sync)}` : ' · o blog ainda não sincronizou'}${integ.token_hint ? html` · token terminado em <code>${integ.token_hint}</code>` : ''}</p>
      <p class="small muted">O blog (servidor em ${c.site_url}) busca no CRM os posts publicados e as capas a cada 2 minutos e envia os acessos, curtidas, cliques e leads a cada 5 minutos. O token fica só no servidor do blog, nunca no navegador.</p>
      <div data-token-out></div>
      <button class="btn" data-token>${integ.token_hint ? 'Gerar novo token (o anterior para de valer)' : 'Gerar token de conexão'}</button>
    </section>
    <form class="card" data-cfg novalidate><h2>Blog</h2>
      <div class="grid">
        ${field({ name: 'site_url', label: 'Endereço do blog', type: 'url', value: c.site_url, required: true, help: 'Com /blog no fim. É a base dos links dos posts e das mensagens da comunidade.' })}
      </div>
      <h2>Comunidade no WhatsApp (notícias de Mercado)</h2>
      <p class="small muted">${cfg.community.own ? '' : cfg.community.configured ? html`Sem configuração própria: as notícias vão para a mesma comunidade da Contemplada (<strong>${cfg.community.group_name}</strong>). ` : ''}Para usar outro grupo, escolha o número e o grupo. O número precisa ser administrador do grupo de avisos da comunidade.</p>
      <div class="grid three">
        ${field({ name: 'instance_id', label: 'Número (WhatsApp Lite)', type: 'select', options: insts, value: c.comunidade.instance_id || '', placeholder: insts.length ? 'Mesmo da Contemplada' : 'Nenhum número conectado' })}
        <div class="field"><label>Grupo</label><select name="group_jid" data-groups>${c.comunidade.group_jid ? html`<option value="${c.comunidade.group_jid}" selected>${c.comunidade.group_name || c.comunidade.group_jid}</option>` : html`<option value="">Mesmo da Contemplada</option>`}</select></div>
        <div class="field"><label>&nbsp;</label><button type="button" class="btn ghost" data-load-groups>Buscar grupos do número</button></div>
      </div>
      <input type="hidden" name="group_name" value="${c.comunidade.group_name || ''}">
      ${field({ name: 'modelo', label: 'Modelo da mensagem', type: 'textarea', rows: 6, value: c.comunidade.modelo, help: 'Campos: {titulo} {resumo} {link} {fonte}. O link é o do post no blog quando a notícia virou post; senão, o da fonte.' })}
      <h2>IA para rascunhos</h2>
      <div class="grid">
        ${field({ name: 'ia_provider', label: 'Provedor', type: 'select', options: [{ value: 'claude', label: `Claude${cfg.ai.claude ? '' : ' (sem chave)'}` }, { value: 'gemini', label: `Gemini${cfg.ai.gemini ? '' : ' (sem chave)'}` }], value: c.ia.provider || '', placeholder: 'Automático (o que estiver configurado)' })}
        ${field({ name: 'ia_model', label: 'Modelo (opcional)', value: c.ia.model || '', placeholder: 'Padrão do provedor' })}
      </div>
      <p class="small muted">As chaves ficam em Integrações › IA generativa.</p>
      <h2>Coleta de Mercado e Blogs parceiros</h2>
      <div class="grid">
        ${field({ name: 'coleta_ativa', label: 'Coletar automaticamente', type: 'checkbox', value: c.coleta.ativa })}
        ${field({ name: 'intervalo_horas', label: 'A cada', type: 'select', options: [3, 6, 12, 24].map((h) => ({ value: h, label: `${h} horas` })), value: c.coleta.intervalo_horas, allowEmpty: false })}
      </div>
      <div class="form-actions"><button type="submit" class="btn primary">Salvar configuração</button></div>
    </form>
  </div>`);
  on(view, 'click', '[data-token]', async (e, b) => {
    if (integ.token_hint && !(await confirmDialog('Gerar novo token', 'O token atual para de funcionar na hora: o blog só volta a sincronizar depois que você trocar o token no servidor do blog.', { confirmLabel: 'Gerar novo token', danger: true }))) return;
    b.disabled = true;
    try {
      const r = await post('/api/blog/conectar');
      render($('[data-token-out]', view), html`<div class="alert ok-alert"><p><strong>Token gerado.</strong> Ele aparece só agora: copie e coloque no arquivo <code>.env</code> do servidor do blog e reinicie o blog.</p>
        <pre class="blog-env">CRM_URL=${location.origin}\nCRM_BLOG_TOKEN=${r.token}</pre>
        <button type="button" class="btn small" data-copy>Copiar</button></div>`);
      on($('[data-token-out]', view), 'click', '[data-copy]', () => navigator.clipboard?.writeText(`CRM_URL=${location.origin}\nCRM_BLOG_TOKEN=${r.token}`).then(() => toast('Copiado.')));
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
  });
  const form = $('[data-cfg]', view);
  form.group_jid.addEventListener('change', () => {
    const o = form.group_jid.selectedOptions[0];
    form.group_name.value = o?.value ? o.dataset.name || o.textContent.trim() : '';
  });
  on(view, 'click', '[data-load-groups]', async (e, b) => {
    if (!form.instance_id.value) return toast('Escolha o número do WhatsApp Lite.', 'error');
    b.disabled = true;
    try {
      const r = await get('/api/contempladas/comunidade/grupos', { instancia: form.instance_id.value });
      render($('[data-groups]', form), html`<option value="">Escolha o grupo</option>${r.groups.map((g) => html`<option value="${g.id}" data-name="${g.label}" ${g.sendable === false ? raw('disabled') : ''}>${g.label}${g.kind === 'avisos' ? ' (grupo de avisos)' : g.kind === 'comunidade' ? ' · não recebe mensagens' : ''}</option>`)}`);
      toast(`${r.groups.length} grupo(s) encontrado(s).`);
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
    return undefined;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await patch('/api/blog/config', {
        site_url: fd.get('site_url'),
        comunidade: { instance_id: fd.get('instance_id') || null, group_jid: fd.get('group_jid') || '', group_name: fd.get('group_name') || '', modelo: fd.get('modelo') },
        ia: { provider: fd.get('ia_provider') || '', model: fd.get('ia_model') || '' },
        coleta: { ativa: fd.get('coleta_ativa') === 'on', intervalo_horas: Number(fd.get('intervalo_horas')) || 6 },
      });
      toast('Configuração salva.');
      show(view, { id: 'configuracao' });
    } catch (err) {
      toastError(err);
    }
  });
  return undefined;
}

