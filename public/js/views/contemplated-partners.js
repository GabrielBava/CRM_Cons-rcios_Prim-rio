// Contemplada › Parceiros e coleta: cadastro dos sites parceiros (com o login, quando o site pede), as configurações de
// coleta de cada um (uma por página ou segmento: endereço, paginação, XPath ou caminho JSON de cada campo), o teste da
// configuração, a coleta manual, o histórico das execuções e a configuração do módulo (administrador).
import { get, post, patch, put, del } from '../api.js';
import { html, render, $, $$, on, modal, field, toast, toastError, fmtDateTime, relTime, selectOptions, empty, badge, confirmDialog, formData } from '../ui.js';
import { icon } from '../icons.js';
import { BRL, pct, parcelText, letterForm, resetConfig, loadConfig } from './contemplated-shared.js';
import { tabs, collectionLine } from './contemplated.js';

const AUTH = { none: 'Sem login', form: 'Login pelo formulário do site', json: 'Login por API (JSON)' };
const RUN_STATUS = { rodando: ['Rodando', 'warn'], ok: ['OK', 'ok'], alerta: ['Alerta', 'warn'], erro: ['Erro', 'danger'] };
const TRIGGER = { manual: 'manual', agendada: 'agendada (05h)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function show(view, { cfg }) {
  if (!cfg.can_manage) {
    render(view, html`<div class="page"><h1>Acesso não liberado</h1><p class="muted">Os parceiros e a coleta são configurados pelo líder e pelo administrador.</p></div>`);
    return undefined;
  }
  render(view, html`<div class="page wide ct-page">
    <div class="page-head"><div><h1>Parceiros e coleta</h1><p class="muted">Cadastro dos sites parceiros com o login (quando precisa) e os campos de cada carta por XPath (página) ou caminho (API JSON). Um parceiro pode ter várias configurações (ex.: imóvel e veículo com layouts diferentes). A coleta roda sozinha todo dia às 05h.</p></div>
      <div class="actions">
        <button class="btn" data-manual>${icon('adicionar', 15)} Carta manual</button>
        <button class="btn" data-collect>${icon('importar', 15)} Coletar agora</button>
        <button class="btn primary" data-new-partner>${icon('adicionar', 15)} Novo parceiro</button>
      </div></div>
    ${tabs(cfg, 'parceiros')}
    <div data-status></div>
    <div data-partners><div class="loading">Carregando…</div></div>
    <section class="card"><header class="section-head"><h2>Histórico das coletas</h2></header><div data-runs></div></section>
    ${cfg.is_admin ? html`<section class="card" data-config-card><header class="section-head"><h2>Configuração do módulo</h2><small class="muted">Comissão padrão da régua, coleta automática e alertas, aprovadores das compras e comunidade no WhatsApp.</small></header><div data-config></div></section>` : ''}
  </div>`);
  let data = null;
  let running = false;

  const load = async () => {
    try {
      data = await get('/api/contempladas/parceiros');
    } catch (e) {
      render($('[data-partners]', view), html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    drawStatus();
    drawPartners();
    drawRuns();
  };

  const drawStatus = (progress = null) => {
    const q = data.queue;
    const pending = q && !q.finished_at && (q.pending > 0 || q.current);
    render($('[data-status]', view), html`<div class="ct-status card">
      <div>${collectionLine(data.last_collection)}</div>
      ${progress ? html`<p class="small"><span class="ct-spin" aria-hidden="true"></span> ${progress}</p>` : pending ? html`<p class="small warn-text">${icon('historico', 13)} Coleta em andamento (${TRIGGER[q.trigger] || q.trigger}): ${q.done} concluída(s), ${q.pending} na fila${q.current?.name ? ` · agora: ${q.current.name}, página ${q.current.page}` : ''}. <button type="button" class="btn small" data-continue>Continuar agora</button></p>` : ''}
      <p class="small muted">Rotina automática todo dia às 05h (Brasília), antes do time abrir o CRM às 8h: coleta → normalização → deduplicação → qualificação (confiança 0–100) → gravação com histórico. Se uma fonte falhar ou a quantidade cair de repente, as cartas dela ficam como "dado desatualizado" (nada é apagado) e os administradores recebem o alerta. Coleta educada: identificada como VeroCRM-Coletor, com pausas e novas tentativas; só dados das ofertas, nenhum dado pessoal.</p>
      <p class="small muted">${data.manual_letters} carta(s) cadastrada(s) à mão no estoque.</p>
    </div>`);
  };

  const sourceRow = (s) => {
    const st = RUN_STATUS[s.last_status];
    return html`<tr class="${s.active ? '' : 'off'}">
      <td data-label="Configuração"><strong>${s.name}</strong>${s.active ? '' : html` <span class="badge muted">inativa</span>`}<small class="ct-sub">${s.segment ? cfg.segments[s.segment] : 'segmento lido do site'} · ${s.mode === 'json' ? 'API JSON' : 'página (XPath)'}${s.method === 'POST' ? ' · POST' : ''}</small></td>
      <td data-label="Endereço" class="ct-url"><a href="${s.url.replace(/\{(page|pagina)\}/g, String(s.page_start ?? 1))}" target="_blank" rel="noopener noreferrer">${s.url}</a><small class="ct-sub">${s.max_pages > 1 || /\{(page|pagina)\}/.test(s.url) || s.page_param ? `até ${s.max_pages} página(s)` : '1 página'} · ${Object.keys(s.fields || {}).length} campo(s)</small></td>
      <td data-label="Última coleta">${s.last_run_at ? html`${st ? badge(st[0], st[1]) : s.last_status} <small class="ct-sub">${fmtDateTime(s.last_run_at)} · ${s.last_count ?? 0} carta(s)</small>${s.last_error ? html`<small class="ct-sub danger-text">${s.last_error}</small>` : ''}` : html`<span class="muted small">nunca coletada</span>`}</td>
      <td data-label="Cartas" class="num">${s.letters}${s.stale ? html`<small class="ct-sub warn-text">${s.stale} desatualizada(s)</small>` : ''}</td>
      <td data-label="" class="ct-acts"><button type="button" class="btn small" data-test-src="${s.id}">Testar</button><button type="button" class="btn small" data-collect-src="${s.id}" ${s.active ? '' : 'disabled'}>Coletar</button><button type="button" class="btn small ghost" data-edit-src="${s.id}">Editar</button><button type="button" class="btn small ghost" data-del-src="${s.id}" aria-label="Remover ${s.name}">${icon('lixeira', 14)}</button></td>
    </tr>`;
  };

  const drawPartners = () => {
    const box = $('[data-partners]', view);
    if (!data.partners.length) {
      render(box, html`<div class="card">${empty('Nenhum parceiro cadastrado. Comece pelo "Novo parceiro": o site (ex.: LDCRED, Conségui), o login se o site pedir, e depois a configuração da lista de cartas com o XPath de cada campo.')}</div>`);
      return;
    }
    render(box, html`${data.partners.map((p) => html`<article class="card ct-partner ${p.active ? '' : 'off'}">
      <header class="ct-partner-head">
        <div><h2>${p.name}</h2>
          <div class="badges">${p.active ? badge('ativo', 'ok') : badge('inativo', 'muted')}${badge(p.auth_mode === 'none' ? 'sem autenticação' : `tem autenticação · ${p.auth_mode === 'json' ? 'API' : 'formulário'}`, p.auth_mode === 'none' ? '' : 'warn')}${p.site ? html`<a class="small" href="${p.site}" target="_blank" rel="noopener noreferrer">${p.site} ${icon('externo', 11)}</a>` : ''}</div>
          ${p.contact_name || p.contact_phone || p.notes ? html`<p class="small muted">${[p.contact_name, p.contact_phone].filter(Boolean).join(' · ')}${p.notes ? ` · ${p.notes}` : ''}</p>` : ''}
        </div>
        <div class="actions"><button type="button" class="btn small" data-new-src="${p.id}">${icon('adicionar', 14)} Configuração</button><button type="button" class="btn small ghost" data-edit-partner="${p.id}">Editar</button><button type="button" class="btn small ghost" data-del-partner="${p.id}" aria-label="Remover ${p.name}">${icon('lixeira', 14)}</button></div>
      </header>
      ${p.sources.length ? html`<div class="table-wrap"><table class="compact ct-src-table"><thead><tr><th>Configuração</th><th>Endereço</th><th>Última coleta</th><th class="num">Cartas</th><th></th></tr></thead><tbody>${p.sources.map(sourceRow)}</tbody></table></div>`
        : html`<p class="muted small">Sem configuração de coleta. Clique em "Configuração" para informar a página da lista de cartas e o XPath de cada campo.</p>`}
    </article>`)}`);
  };

  const drawRuns = () => {
    const runs = data.runs || [];
    render($('[data-runs]', view), runs.length ? html`<div class="table-wrap"><table class="compact">
      <thead><tr><th>Início</th><th>Parceiro · configuração</th><th>Disparo</th><th>Status</th><th class="num">Páginas</th><th class="num">Encontradas</th><th class="num">Novas</th><th class="num">Alteradas</th><th class="num">Saíram</th><th class="num">Rejeitadas</th><th>Erro</th></tr></thead>
      <tbody>${runs.map((r) => {
        const st = RUN_STATUS[r.status] || [r.status, ''];
        return html`<tr data-run="${r.id}" class="ct-row" tabindex="0"><td data-label="Início">${fmtDateTime(r.started_at)}</td><td data-label="Parceiro · configuração">${r.partner_name || '—'} · ${r.source_name || '—'}</td><td data-label="Disparo">${TRIGGER[r.trigger] || r.trigger}${r.user_name ? html`<small class="ct-sub">${r.user_name}</small>` : ''}</td><td data-label="Status">${badge(st[0], st[1])}</td>
          <td data-label="Páginas" class="num">${r.pages}</td><td data-label="Encontradas" class="num">${r.found}</td><td data-label="Novas" class="num">${r.inserted}</td><td data-label="Alteradas" class="num">${r.updated}</td><td data-label="Saíram" class="num">${r.missing}</td><td data-label="Rejeitadas" class="num">${r.rejected}</td><td data-label="Erro"><small class="danger-text">${r.error || ''}</small></td></tr>`;
      })}</tbody></table></div>` : empty('Nenhuma coleta ainda.'));
  };

  /* ----- Coleta (com continuação automática enquanto a tela estiver aberta) ----- */
  const runCollection = async (sourceId = null, cont = false) => {
    if (running) return;
    running = true;
    $$('[data-collect], [data-collect-src], [data-continue]', view).forEach((b) => (b.disabled = true));
    try {
      drawStatus('Coletando… (pode levar alguns minutos; a tela continua sozinha)');
      let r = cont ? await post('/api/contempladas/coletar', { continuar: true }) : await post(sourceId ? `/api/contempladas/fontes/${sourceId}/coletar` : '/api/contempladas/coletar', {});
      for (let i = 0; i < 40 && r && !r.done && !r.idle; i++) {
        const q = r.queue;
        drawStatus(r.busy ? 'Outra coleta está rodando agora; aguardando…' : `Coletando… ${q?.done ?? 0} concluída(s), ${q?.pending ?? 0} na fila${q?.current?.name ? ` · ${q.current.name}, página ${q.current.page}` : ''}`);
        if (r.busy) await sleep(5000);
        r = await post('/api/contempladas/coletar', { continuar: true });
      }
      const s = r?.summary;
      if (s) toast(`Coleta concluída: ${s.encontradas} encontrada(s), ${s.novas} nova(s), ${s.alteradas} alterada(s)${s.erros ? `, ${s.erros} fonte(s) com erro` : ''}.`, s.erros || s.alertas ? 'error' : 'ok');
      else if (r?.idle) toast('Nada na fila para coletar.');
    } catch (e) {
      toastError(e);
    } finally {
      running = false;
      await load();
    }
  };

  /* ----- Ações ----- */
  const partnerById = (id) => data.partners.find((p) => p.id === Number(id));
  const sourceById = (id) => data.partners.flatMap((p) => p.sources.map((s) => ({ ...s, partner: p }))).find((s) => s.id === Number(id));
  on(view, 'click', '[data-new-partner]', async () => {
    if (await partnerForm()) load();
  });
  on(view, 'click', '[data-edit-partner]', async (e, b) => {
    if (await partnerForm(partnerById(b.dataset.editPartner))) load();
  });
  on(view, 'click', '[data-del-partner]', async (e, b) => {
    const p = partnerById(b.dataset.delPartner);
    if (!(await confirmDialog('Remover parceiro', `Remover ${p.name}? Se já tiver cartas coletadas, o parceiro só é desativado (o histórico fica).`, { danger: true, confirmLabel: 'Remover' }))) return;
    try {
      const r = await del(`/api/contempladas/parceiros/${p.id}`);
      toast(r.removed ? 'Parceiro removido.' : 'Parceiro desativado (tem cartas no histórico).');
      load();
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'click', '[data-new-src]', async (e, b) => {
    if (await sourceForm(data, cfg, partnerById(b.dataset.newSrc))) load();
  });
  on(view, 'click', '[data-edit-src]', async (e, b) => {
    const s = sourceById(b.dataset.editSrc);
    if (await sourceForm(data, cfg, s.partner, s)) load();
  });
  on(view, 'click', '[data-test-src]', async (e, b) => {
    const s = sourceById(b.dataset.testSrc);
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/fontes/testar', { partner_id: s.partner.id, source_id: s.id });
      await modal({ title: `Teste · ${s.partner.name} · ${s.name}`, wide: true, body: testResult(r, data.fields) });
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
  });
  on(view, 'click', '[data-del-src]', async (e, b) => {
    const s = sourceById(b.dataset.delSrc);
    if (!(await confirmDialog('Remover configuração', `Remover a configuração "${s.name}" de ${s.partner.name}? Se já tiver cartas, ela só é desativada.`, { danger: true, confirmLabel: 'Remover' }))) return;
    try {
      const r = await del(`/api/contempladas/fontes/${s.id}`);
      toast(r.removed ? 'Configuração removida.' : 'Configuração desativada (tem cartas no histórico).');
      load();
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'click', '[data-collect]', () => runCollection());
  on(view, 'click', '[data-collect-src]', (e, b) => runCollection(b.dataset.collectSrc));
  on(view, 'click', '[data-continue]', () => runCollection(null, true));
  on(view, 'click', '[data-run]', (e, tr) => {
    const r = data.runs.find((x) => x.id === Number(tr.dataset.run));
    modal({ title: `Coleta de ${fmtDateTime(r.started_at)} · ${r.partner_name} · ${r.source_name}`, wide: true, body: html`<p class="small muted">${r.found} encontrada(s) · ${r.inserted} nova(s) · ${r.updated} alterada(s) · ${r.unchanged} sem mudança · ${r.missing} saíram do site · ${r.rejected} rejeitada(s)${r.finished_at ? ` · terminou ${fmtDateTime(r.finished_at)}` : ''}</p>${r.error ? html`<div class="alert danger small">${r.error}</div>` : ''}<pre class="ct-pre">${(r.log || []).join('\n') || 'Sem registro.'}</pre>` });
  });
  on(view, 'click', '[data-manual]', async () => {
    const c = await loadConfig();
    if (await letterForm(c)) toast('A carta já aparece no painel.');
    load();
  });

  if (cfg.is_admin) configSection($('[data-config]', view), cfg);
  await load();
  return undefined;
}

/* ------------------------- Parceiro ------------------------- */

function partnerForm(p = null) {
  const mode = p?.auth_mode || 'none';
  return modal({
    title: p ? `Parceiro · ${p.name}` : 'Novo parceiro',
    wide: true,
    body: html`<div class="grid three">
        ${field({ name: 'name', label: 'Nome do parceiro', value: p?.name, required: true, placeholder: 'Ex.: LDCRED' })}
        ${field({ name: 'site', label: 'Site', type: 'url', value: p?.site, placeholder: 'https://…' })}
        ${field({ name: 'active', label: 'Ativo (entra na coleta diária)', type: 'checkbox', value: p ? p.active : true })}
        ${field({ name: 'contact_name', label: 'Contato no parceiro', value: p?.contact_name })}
        ${field({ name: 'contact_phone', label: 'Telefone do contato', value: p?.contact_phone })}
        ${field({ name: 'notes', label: 'Observações', value: p?.notes })}
      </div>
      <fieldset class="ct-fieldset"><legend>Autenticação</legend>
        <div class="grid three">
          ${field({ name: 'auth_mode', label: 'O site pede login?', type: 'select', options: Object.entries(AUTH).map(([value, label]) => ({ value, label })), value: mode, allowEmpty: false })}
          <div class="ct-cell" data-auth="any">${field({ name: 'login_url', label: 'Endereço da página (ou da API) de login', type: 'url', value: p?.login_url, placeholder: 'https://parceiro.com/login' })}</div>
          <div class="ct-cell" data-auth="any">${field({ name: 'username', label: 'Usuário', value: p?.username, placeholder: 'login ou e-mail' })}</div>
          <div class="ct-cell" data-auth="any">${field({ name: 'password', label: 'Senha', type: 'password', placeholder: p?.has_password ? '•••••• (guardada; preencha só para trocar)' : '' })}<small class="muted">Guardada cifrada; nunca volta para a tela.</small></div>
          <div class="ct-cell" data-auth="form">${field({ name: 'login_user_field', label: 'Campo do usuário no formulário', value: p?.login_user_field, placeholder: 'automático (ex.: email)' })}</div>
          <div class="ct-cell" data-auth="form">${field({ name: 'login_pass_field', label: 'Campo da senha no formulário', value: p?.login_pass_field, placeholder: 'automático (ex.: password)' })}</div>
          <div class="ct-cell" data-auth="json">${field({ name: 'login_token_path', label: 'Caminho do token na resposta', value: p?.login_token_path, placeholder: 'ex.: data.access_token' })}</div>
          <div class="ct-cell" data-auth="json">${field({ name: 'login_token_header', label: 'Cabeçalho do token', value: p?.login_token_header, placeholder: 'Authorization' })}</div>
          <div class="ct-cell" data-auth="json">${field({ name: 'login_token_prefix', label: 'Prefixo do token', value: p?.login_token_prefix, placeholder: 'Bearer' })}</div>
          <div class="ct-cell full" data-auth="any">${field({ name: 'login_extra', label: 'Campos extras do login (JSON, opcional)', type: 'textarea', rows: 2, value: p?.login_extra, placeholder: '{"empresa": "vero"}' })}</div>
          <div class="ct-cell full" data-auth="any">${field({ name: 'login_steps', label: 'Passo a passo do login (anotação da equipe)', type: 'textarea', rows: 2, value: p?.login_steps, placeholder: 'Ex.: abrir /login, entrar com e-mail e senha, a lista fica em Área do parceiro › Cartas' })}</div>
        </div>
        <p class="small muted" data-auth="form">O coletor abre a página de login, pega os campos escondidos do formulário (ex.: _token), envia o usuário e a senha e guarda os cookies da sessão para as páginas da lista.</p>
        <p class="small muted" data-auth="json">O coletor envia {"usuário", "senha"} em JSON para o endereço da API, lê o token no caminho informado e usa no cabeçalho das próximas chamadas.</p>
      </fieldset>
      ${field({ name: 'headers', label: 'Cabeçalhos extras em todas as chamadas (JSON, opcional)', type: 'textarea', rows: 2, value: p?.headers, placeholder: '{"Accept-Language": "pt-BR"}', full: true })}`,
    onMount(form) {
      const sync = () => {
        const m = form.auth_mode.value;
        $$('[data-auth]', form).forEach((el) => (el.hidden = !(el.dataset.auth === 'any' ? m !== 'none' : el.dataset.auth === m)));
      };
      form.auth_mode.addEventListener('change', sync);
      sync();
    },
    async onSubmit(d) {
      const body = { ...d };
      if (!body.password) delete body.password;
      const r = p ? await patch(`/api/contempladas/parceiros/${p.id}`, body) : await post('/api/contempladas/parceiros', body);
      toast(p ? 'Parceiro atualizado.' : 'Parceiro cadastrado. Agora cadastre a configuração da lista de cartas.');
      return r;
    },
  });
}

/* ------------------------- Configuração de coleta ------------------------- */

const FIELD_HELP = {
  html: 'XPath relativo a cada carta, ex.: .//span[@class="credito"] ou .//td[3]. Use "Expressão" para recortar parte do texto (ex.: (\\d+)x) e "Valor fixo" quando o dado não está na página (ex.: segmento "imovel").',
  json: 'Caminho dentro de cada item, ex.: valor_credito ou administradora.nome. "Valor fixo" quando o dado não vem na API.',
};

function readSource(form, fields) {
  const d = formData(form);
  const out = {};
  for (const k of Object.keys(fields)) {
    const path = String(d[`f_${k}_path`] || '').trim();
    const regex = String(d[`f_${k}_regex`] || '').trim();
    const value = String(d[`f_${k}_value`] || '').trim();
    if (path || value) out[k] = { ...(path ? { path } : {}), ...(regex ? { regex } : {}), ...(value ? { value } : {}) };
  }
  return {
    name: d.name, segment: d.segment || null, mode: d.mode, method: d.method, url: d.url, body: d.body, headers: d.headers, page_param: d.page_param,
    page_start: d.page_start, max_pages: d.max_pages, item_path: d.item_path, active: !!d.active, fields: JSON.stringify(out),
  };
}

function sourceForm(data, cfg, partner, s = null) {
  const F = data.fields;
  const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
  const f = s?.fields || {};
  return modal({
    title: s ? `${partner.name} · ${s.name}` : `${partner.name} · nova configuração`,
    wide: true,
    submitLabel: 'Salvar configuração',
    body: html`<div class="grid three">
        ${field({ name: 'name', label: 'Nome da configuração', value: s?.name, required: true, placeholder: 'Ex.: Imóveis' })}
        ${field({ name: 'segment', label: 'Segmento das cartas', type: 'select', options: segs, value: s?.segment || '', placeholder: 'Vários (lido do site)' })}
        ${field({ name: 'active', label: 'Ativa (entra na coleta diária)', type: 'checkbox', value: s ? s.active : true })}
        ${field({ name: 'mode', label: 'Formato', type: 'select', options: [{ value: 'html', label: 'Página HTML (XPath)' }, { value: 'json', label: 'API JSON (caminho)' }], value: s?.mode || 'html', allowEmpty: false })}
        ${field({ name: 'method', label: 'Método', type: 'select', options: [{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }], value: s?.method || 'GET', allowEmpty: false })}
        ${field({ name: 'item_path', label: 'Cada carta (XPath ou caminho da lista)', value: s?.item_path, placeholder: '//div[contains(@class,"carta")]  ou  data.cartas' })}
        ${field({ name: 'url', label: 'Endereço da lista de cartas', type: 'url', value: s?.url, required: true, full: true, placeholder: 'https://parceiro.com/contempladas?pagina={page}' })}
      </div>
      <details class="ct-adv" ${s?.body || s?.headers || s?.page_param || (s?.max_pages || 1) > 1 ? 'open' : ''}><summary>Paginação, corpo e cabeçalhos</summary>
        <div class="grid three">
          ${field({ name: 'page_param', label: 'Parâmetro da página', value: s?.page_param, placeholder: 'ex.: page (ou use {page} no endereço)' })}
          ${field({ name: 'page_start', label: 'Primeira página', type: 'number', value: s?.page_start ?? 1, min: 0 })}
          ${field({ name: 'max_pages', label: 'Máximo de páginas', type: 'number', value: s?.max_pages ?? 1, min: 1 })}
          ${field({ name: 'body', label: 'Corpo (POST)', type: 'textarea', rows: 2, value: s?.body, placeholder: '{"pagina": {page}}', full: true })}
          ${field({ name: 'headers', label: 'Cabeçalhos (JSON)', type: 'textarea', rows: 2, value: s?.headers, placeholder: '{"Accept": "application/json"}', full: true })}
        </div>
        <p class="small muted">A coleta para quando a página volta vazia ou repetida. Entre as páginas há uma pausa curta (coleta educada).</p>
      </details>
      <h3 class="block-title">Campos de cada carta</h3>
      <p class="small muted" data-fhelp>${FIELD_HELP[s?.mode || 'html']}</p>
      <div class="table-wrap"><table class="compact ct-fields">
        <thead><tr><th>Campo</th><th>Caminho (XPath / JSON)</th><th>Expressão (opcional)</th><th>Valor fixo</th></tr></thead>
        <tbody>${Object.entries(F).map(([k, label]) => html`<tr><td>${label}${data.required.includes(k) ? html` <span class="req">*</span>` : ''}</td>
          <td><input name="f_${k}_path" value="${f[k]?.path || ''}" aria-label="Caminho de ${label}"></td>
          <td><input name="f_${k}_regex" value="${f[k]?.regex || ''}" aria-label="Expressão de ${label}"></td>
          <td><input name="f_${k}_value" value="${f[k]?.value || ''}" aria-label="Valor fixo de ${label}"></td></tr>`)}</tbody></table></div>
      <div class="ct-sum-actions"><button type="button" class="btn" data-test-now>${icon('confirmar', 15)} Testar agora</button><small class="muted">Abre a primeira página com o login e mostra o que foi lido. Não grava nada.</small></div>
      <div data-test-res></div>`,
    onMount(form) {
      form.mode.addEventListener('change', () => ($('[data-fhelp]', form).textContent = FIELD_HELP[form.mode.value]));
      on(form, 'click', '[data-test-now]', async (e, b) => {
        const box = $('[data-test-res]', form);
        b.disabled = true;
        render(box, html`<p class="muted">Abrindo a página…</p>`);
        try {
          const r = await post('/api/contempladas/fontes/testar', { partner_id: partner.id, source_id: s?.id, ...readSource(form, F) });
          render(box, testResult(r, F));
        } catch (err) {
          render(box, html`<div class="alert danger small">${err.message}</div>`);
        } finally {
          b.disabled = false;
        }
      });
    },
    async onSubmit(d, form) {
      const body = readSource(form, F);
      const r = s ? await patch(`/api/contempladas/fontes/${s.id}`, body) : await post(`/api/contempladas/parceiros/${partner.id}/fontes`, body);
      toast(s ? 'Configuração salva.' : 'Configuração cadastrada. Use "Testar" e depois "Coletar".');
      return r;
    },
  });
}

/** Resultado do teste: quantas cartas, as 5 primeiras (bruto e normalizado, com o motivo das rejeitadas) e o trecho da página. */
function testResult(r, F) {
  const label = (k) => F[k] || k;
  return html`<div class="ct-test">
    <p class="${r.ok ? 'ok-text' : 'warn-text'}"><strong>${r.ok ? `${icon('confirmar', 14)} ` : ''}${r.status ? `HTTP ${r.status}` : 'Sem resposta'}${r.items_found != null ? ` · ${r.items_found} carta(s) encontrada(s) na página` : ''}${r.rejected ? ` · ${r.rejected} rejeitada(s)` : ''}</strong></p>
    ${r.error ? html`<div class="alert ${r.ok ? 'warn' : 'danger'} small">${r.error}</div>` : ''}
    <p class="small muted">Página testada: ${r.url || '—'}</p>
    ${r.sample?.length ? html`<div class="table-wrap"><table class="compact ct-test-table"><thead><tr><th>#</th><th>Lido do site</th><th>Normalizado</th><th>Confiança</th></tr></thead><tbody>
      ${r.sample.map((x, i) => html`<tr class="${x.ok ? '' : 'rejected'}"><td>${i + 1}</td>
        <td><dl class="ct-raw">${Object.entries(x.raw || {}).map(([k, v]) => html`<div><dt>${label(k)}</dt><dd>${String(v ?? '').slice(0, 120) || '—'}</dd></div>`)}</dl></td>
        <td>${x.ok ? html`<dl class="ct-raw"><div><dt>Administradora</dt><dd>${x.letter.administrator_name || '—'}</dd></div><div><dt>Segmento</dt><dd>${x.letter.segment || '—'}</dd></div><div><dt>Crédito</dt><dd>${BRL(x.letter.credit)}</dd></div><div><dt>Entrada</dt><dd>${BRL(x.letter.down_payment)}</dd></div><div><dt>Parcelas</dt><dd>${parcelText(x.letter)}</dd></div><div><dt>Saldo</dt><dd>${BRL(x.metrics?.balance)}</dd></div><div><dt>CET</dt><dd>${pct(x.metrics?.cet_month)} a.m.</dd></div></dl>` : html`<span class="danger-text small">Rejeitada: ${x.reason}</span>`}</td>
        <td>${x.confidence != null ? html`<strong>${x.confidence}</strong>/100` : '—'}${x.notes?.length ? html`<small class="ct-sub">${x.notes.join('; ')}</small>` : ''}</td></tr>`)}
    </tbody></table></div>` : ''}
    ${r.sample_html ? html`<details ${r.items_found ? '' : 'open'}><summary>Trecho da página (para ajustar os caminhos)</summary><pre class="ct-pre">${r.sample_html}</pre></details>` : ''}
    ${r.log?.length ? html`<details><summary>Registro do acesso</summary><pre class="ct-pre">${r.log.join('\n')}</pre></details>` : ''}
  </div>`;
}

/* ------------------------- Configuração do módulo (administrador) ------------------------- */

function configSection(box, cfg) {
  const s = cfg.settings;
  const users = (cfg.users || []).map((u) => ({ value: u.id, label: u.name }));
  const insts = (cfg.instances || []).map((i) => ({ value: i.id, label: `${i.name}${i.status === 'conectado' ? '' : ' (desconectado)'}` }));
  render(box, html`<form class="ct-config" data-cfg-form novalidate>
    <fieldset class="ct-fieldset"><legend>Comissão (régua do painel)</legend><div class="grid three">
      ${field({ name: 'comissao_pct', label: 'Comissão padrão (%)', type: 'number', step: '0.5', min: 0, value: s.comissao_pct })}
      ${field({ name: 'comissao_opcoes', label: 'Atalhos da régua (%)', value: (s.comissao_opcoes || []).join(', '), help: 'Ex.: 2, 3, 5, 10' })}
      ${field({ name: 'comissao_base', label: 'Calcular sobre', type: 'select', options: [{ value: 'entrada', label: 'a entrada' }, { value: 'credito', label: 'o crédito' }], value: s.comissao_base, allowEmpty: false, help: 'O valor é sempre somado à entrada.' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Coleta e alertas</legend><div class="grid three">
      ${field({ name: 'coleta_ativa', label: 'Coleta automática todo dia às 05h', type: 'checkbox', value: s.coleta_ativa })}
      ${field({ name: 'queda_alerta_pct', label: 'Alerta de queda brusca (%)', type: 'number', min: 10, value: s.queda_alerta_pct, help: 'Se uma fonte trouxer esta porcentagem a menos que na última coleta, as cartas dela ficam como desatualizadas e o alerta é enviado.' })}
      ${field({ name: 'alerta_emails', label: 'E-mails dos alertas', value: (s.alerta_emails || []).join(', '), help: 'Vazio: os administradores.' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Compras (LP de compra)</legend><div class="grid three">
      ${field({ name: 'aprovadores', label: 'Quem aprova as cartas da LP (e-mails)', value: (s.aprovadores || []).join(', '), help: 'Vazio: os administradores. Cada um recebe o e-mail com Aprovar e Recusar.' })}
      ${field({ name: 'compras_responsavel', label: 'Responsável pelas compras aprovadas', type: 'select', options: users, value: s.compras_responsavel || '', placeholder: 'Quem aprovou' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Comunidade no WhatsApp</legend>
      <p class="small muted">O disparo usa um número conectado no WhatsApp Lite (Integrações › WhatsApp Lite) e manda para o grupo de avisos da comunidade. O número precisa ser administrador do grupo de avisos.</p>
      <div class="grid three">
        ${field({ name: 'instance_id', label: 'Número (WhatsApp Lite)', type: 'select', options: insts, value: s.comunidade.instance_id || '', placeholder: insts.length ? 'Escolha o número' : 'Nenhum número conectado' })}
        <div class="field"><label>Grupo de avisos</label><select name="group_jid" data-groups>${s.comunidade.group_jid ? html`<option value="${s.comunidade.group_jid}" selected>${s.comunidade.group_name || s.comunidade.group_jid}</option>` : html`<option value="">Carregue os grupos do número</option>`}</select></div>
        <div class="field"><label>&nbsp;</label><button type="button" class="btn" data-load-groups>Carregar grupos</button></div>
      </div>
      <input type="hidden" name="group_name" value="${s.comunidade.group_name || ''}">
      <div class="grid">
        ${field({ name: 'modelo', label: 'Modelo: uma carta', type: 'textarea', rows: 9, value: cfg.templates.modelo })}
        ${field({ name: 'modelo_juncao', label: 'Modelo: junção', type: 'textarea', rows: 9, value: cfg.templates.modelo_juncao })}
      </div>
      <p class="small muted">Campos: {segmento} {administradora} {credito} {entrada} {entrada_pct} {parcelas} {parcela} {prazo} {saldo} {cet} {taxa_parcela} {codigo}; na junção também {fluxo} {cartas} {quantidade}. O parceiro nunca aparece.</p>
    </fieldset>
    <div class="form-actions"><button type="submit" class="btn primary">Salvar configuração</button></div>
  </form>`);
  const form = $('[data-cfg-form]', box);
  on(form, 'click', '[data-load-groups]', async (e, b) => {
    if (!form.instance_id.value) return toast('Escolha o número do WhatsApp Lite.', 'error');
    b.disabled = true;
    try {
      const r = await get('/api/contempladas/comunidade/grupos', { instancia: form.instance_id.value });
      const cur = form.group_jid.value;
      render($('[data-groups]', form), html`<option value="">Escolha o grupo</option>${r.groups.map((g) => html`<option value="${g.id}" ${g.id === cur ? 'selected' : ''} data-name="${g.subject}">${g.subject}${g.announce ? ' (avisos)' : ''}${g.size ? ` · ${g.size} pessoas` : ''}</option>`)}`);
      toast(`${r.groups.length} grupo(s) encontrado(s).`);
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
    return undefined;
  });
  form.group_jid.addEventListener('change', () => {
    form.group_name.value = form.group_jid.selectedOptions[0]?.dataset.name || form.group_jid.selectedOptions[0]?.textContent || '';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(form);
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const r = await put('/api/contempladas/config', {
        comissao_pct: d.comissao_pct, comissao_opcoes: d.comissao_opcoes, comissao_base: d.comissao_base, coleta_ativa: !!d.coleta_ativa, queda_alerta_pct: d.queda_alerta_pct,
        alerta_emails: d.alerta_emails, aprovadores: d.aprovadores, compras_responsavel: d.compras_responsavel || null,
        comunidade: { instance_id: d.instance_id || null, group_jid: d.group_jid || '', group_name: d.group_name || '', modelo: d.modelo, modelo_juncao: d.modelo_juncao },
      });
      Object.assign(cfg, r);
      resetConfig();
      toast('Configuração salva.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
}

export { relTime, selectOptions };
