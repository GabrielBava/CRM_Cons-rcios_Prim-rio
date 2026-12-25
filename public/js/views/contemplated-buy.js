// Contemplada › Compras: a Vero compra cartas contempladas de quem quer vender. Painel próprio, separado das propostas de
// venda: entrada manual (equipe) ou pela LP de compra (só entra depois da aprovação por e-mail), leitor de extrato,
// proposta de compra por link (com o passo a passo da compra) e o funil até a compra.
import { get, post, patch, download } from '../api.js';
import { html, render, $, $$, on, modal, field, toast, toastError, fmtDate, fmtDateTime, relTime, selectOptions, empty, badge, userItems, todayLocal, fmtPhone } from '../ui.js';
import { icon } from '../icons.js';
import { bindDrawerLinks } from '../drawer.js';
import { copyBox, bindCopy, fileToBase64 } from './record-tabs.js';
import { BRL, BRL0, pct } from './contemplated-shared.js';
import { tabs } from './contemplated.js';

const KIND = { pendente: 'warn', recusada: 'danger', em_analise: '', proposta: 'info', negociacao: 'warn', comprada: 'ok', perdida: 'muted' };
const ORIGIN = { lp: 'LP de compra', manual: 'Cadastro da equipe' };
const EVENT = {
  entrada: 'Cadastrada', entrada_lp: 'Recebida pela LP', email_aprovacao: 'E-mail de aprovação', email_vendedor: 'Confirmação ao vendedor', whatsapp_aviso: 'Aviso no WhatsApp',
  aprovada: 'Aprovada', recusada: 'Recusada', alterada: 'Dados alterados', etapa: 'Etapa', link: 'Link da proposta', link_aberto: 'Proposta aberta', aceite: 'Proposta aceita',
};
// O que a LP de venda informou além da carta (situação, origem, contato, extrato e aceite da privacidade)
const LP_SIT = { contemplada: 'contemplada', em_andamento: 'em andamento', cancelada: 'cancelada', nao_informada: 'não informada' };
const lpLine = (x = {}) => [
  x.situacao ? `Situação informada: ${LP_SIT[x.situacao] || x.situacao}` : null,
  x.origem_carta === 'intermediacao' ? 'intermediação' : x.origem_carta === 'propria' ? 'carta própria' : null,
  x.contato ? `contato: ${x.contato}${x.horario ? `, ${x.horario}` : ''}` : null,
  x.sem_extrato ? 'sem extrato (triagem manual)' : null,
  x.termo ? `Política de Privacidade v${x.termo}${x.aceite_em ? ` aceita em ${fmtDateTime(x.aceite_em)}` : ''}` : null,
].filter(Boolean).join(' · ');
const MAX_FILE = 3 * 1024 * 1024;
const statusBadge = (p) => badge(p.status_label, KIND[p.status] ?? '');
/** Visualização da equipe: não conta como abertura do vendedor. */
const teamUrl = (url) => `${url}${url.includes('?') ? '&' : '?'}equipe=1`;
const waUrl = (phone, text) => {
  const d = String(phone || '').replace(/\D/g, '');
  return d ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}?text=${encodeURIComponent(text)}` : null;
};

export async function show(view, { cfg, id, params = {} }) {
  if (!cfg.can_buy) {
    render(view, html`<div class="page"><h1>Acesso não liberado</h1><p class="muted">As compras de cartas são do líder e do administrador (ou de quem o administrador liberar em Usuários).</p></div>`);
    return undefined;
  }
  if (id && /^\d+$/.test(id)) return detailPage(view, cfg, Number(id));
  return listPage(view, cfg, params);
}

/* ------------------------- Painel de compras ------------------------- */

async function listPage(view, cfg, params) {
  const st = { status: ['pendente', 'recusada'].includes(params.status) ? params.status : '', origem: params.origem || '', q: '' };
  render(view, html`<div class="page wide ct-page">
    <div class="page-head"><div><h1>Compras de cartas contempladas</h1><p class="muted">Painel das compras, separado das propostas de venda. A compra entra pela equipe ou pela LP de compra (a da LP só entra depois de aprovada no e-mail).</p></div>
      <div class="actions"><button class="btn primary" data-new>${icon('adicionar', 15)} Nova compra</button></div></div>
    ${tabs(cfg, 'compras')}
    <div data-body><div class="loading">Carregando…</div></div>
  </div>`);
  const load = async () => {
    const box = $('[data-body]', view);
    let r;
    try {
      r = await get('/api/contempladas/compras', st);
    } catch (e) {
      render(box, html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    const sum = (s) => r.sums.find((x) => x.status === s);
    const pend = r.counts.pendente || 0;
    render(box, html`
      ${r.can_approve && pend && !st.status ? html`<div class="alert warn ct-approve-alert">${icon('sino', 15)} <strong>${pend} carta(s) da LP aguardando aprovação.</strong> Enquanto não for aprovada, a carta não entra no painel. <button type="button" class="btn small" data-filter="pendente">Ver e decidir</button></div>` : ''}
      <form class="filters" data-f>
        ${r.can_approve ? html`<div class="seg" role="group" aria-label="Visão">${[['', 'Painel'], ['pendente', `Aguardando aprovação (${pend})`], ['recusada', `Recusadas (${r.counts.recusada || 0})`]].map(([k, t]) => html`<button type="button" class="btn small ${st.status === k ? 'active' : ''}" data-filter="${k}">${t}</button>`)}</div>` : ''}
        <label>Origem<select name="origem">${selectOptions([{ value: 'lp', label: 'LP de compra' }, { value: 'manual', label: 'Cadastro da equipe' }], st.origem, { placeholder: 'Todas' })}</select></label>
        <label class="grow">Buscar<input type="search" name="q" value="${st.q}" placeholder="Vendedor, código, administradora ou grupo"></label>
      </form>
      ${st.status ? pendingList(r, st.status) : html`
        <div class="ps-top ct-buy-top">${r.flow.map((s) => html`<div class="ps-top-card"><span class="ps-top-title">${r.status[s]}</span><span class="ps-top-value">${r.counts[s] || 0}</span><span class="ps-top-lines">${sum(s) ? html`${sum(s).ofertado ? html`<span>${BRL0(sum(s).ofertado)} em ofertas</span>` : ''}${sum(s).pedido ? html`<span>${BRL0(sum(s).pedido)} pedidos (sem oferta)</span>` : ''}<span>${BRL0(sum(s).credito)} em crédito</span>` : html`<span>—</span>`}</span></div>`)}</div>
        <div class="kanban ct-buy-kanban">${r.flow.map((s) => {
          const items = r.rows.filter((p) => p.status === s);
          return html`<section class="column"><header><strong>${r.status[s]}</strong><span class="badge">${items.length}</span></header>
            <div class="ct-col-body">${items.length ? items.map(buyCard) : html`<p class="muted small ct-col-empty">Nada aqui.</p>`}</div></section>`;
        })}</div>
        <details class="card ct-steps-box"><summary><strong>Como funciona a compra</strong> <small class="muted">(o vendedor vê estes passos na proposta)</small></summary>${stepsList(r.steps)}</details>`}`);
  };
  const pendingList = (r, status) => (r.rows.length ? html`<div class="ct-pend-list">${r.rows.map((p) => html`<article class="card ct-pend">
      <header><a href="#/contemplada/compras/${p.id}"><strong>${p.code}</strong> · ${p.seller_name}</a> ${statusBadge(p)} <span class="muted small">recebida ${relTime(p.created_at)}</span></header>
      <p class="small">${p.administrator_name || 'Administradora não informada'}${p.segment ? ` · ${cfg.segments[p.segment] || p.segment}` : ''}${p.group_code ? ` · grupo ${p.group_code}` : ''}${p.quota ? ` · cota ${p.quota}` : ''} · crédito ${BRL(p.credit)} · pede ${BRL(p.asking_price)}${p.has_extract ? ' · com extrato' : ''}</p>
      ${p.decline_reason ? html`<p class="small danger-text">Motivo: ${p.decline_reason}</p>` : ''}
      ${status === 'pendente' ? html`<div class="ct-sum-actions"><button type="button" class="btn small" data-decide="recusar" data-id="${p.id}">Recusar</button><button type="button" class="btn small primary" data-decide="aprovar" data-id="${p.id}">Aprovar e trazer para o CRM</button></div>` : ''}
    </article>`)}</div>` : empty(status === 'pendente' ? 'Nenhuma carta aguardando aprovação.' : 'Nenhuma compra recusada.'));
  const buyCard = (p) => html`<a class="card ct-buy-card" href="#/contemplada/compras/${p.id}">
      <span class="ct-buy-top-line"><strong>${p.code}</strong>${p.origin === 'lp' ? badge('LP', 'info') : ''}${p.accepted_at ? badge('aceita', 'ok') : p.has_link ? badge(p.link_views ? `link aberto ${p.link_views}x` : 'link enviado', p.link_views ? 'info' : '') : ''}</span>
      <span>${p.seller_name}</span>
      <small class="muted">${p.administrator_name || 'Administradora não informada'}${p.segment ? ` · ${cfg.segments[p.segment] || p.segment}` : ''}</small>
      <small>Crédito ${BRL0(p.credit)} · ${p.offered_price ? `oferta ${BRL0(p.offered_price)}` : `pede ${BRL0(p.asking_price)}`}</small>
      <small class="muted">${p.owner_name || 'sem responsável'} · ${relTime(p.updated_at)}</small>
    </a>`;
  const f = () => $('[data-f]', view);
  let t;
  on(view, 'input', '[data-f] input[type=search]', (e, el) => {
    clearTimeout(t);
    t = setTimeout(() => {
      st.q = el.value.trim();
      load().then(() => {
        const i = $('[data-f] input[type=search]', view);
        if (i) {
          i.focus();
          i.setSelectionRange(i.value.length, i.value.length);
        }
      });
    }, 350);
  });
  on(view, 'change', '[data-f] select', () => {
    st.origem = f().origem.value;
    load();
  });
  on(view, 'click', '[data-filter]', (e, b) => {
    st.status = b.dataset.filter;
    history.replaceState(null, '', `#/contemplada/compras${st.status ? `?status=${st.status}` : ''}`);
    load();
  });
  on(view, 'click', '[data-decide]', async (e, b) => {
    if (await decide(Number(b.dataset.id), b.dataset.decide)) load();
  });
  on(view, 'click', '[data-new]', async () => {
    const r = await purchaseForm(cfg);
    if (r?.id) location.hash = `#/contemplada/compras/${r.id}`;
  });
  await load();
  return undefined;
}

const stepsList = (steps) => html`<ol class="ct-buy-steps">${steps.map(([t, d]) => html`<li><strong>${t}</strong><small class="muted">${d}</small></li>`)}</ol>`;

async function decide(id, acao) {
  const r = await modal({
    title: acao === 'aprovar' ? 'Aprovar a carta da LP' : 'Recusar a carta da LP',
    body: acao === 'aprovar'
      ? html`<p>A compra entra no painel em análise, com o responsável pelas compras. Se o telefone ou o e-mail do vendedor já existir num cadastro, a compra fica ligada a ele (não cria cadastro novo).</p>`
      : html`<p>A carta não entra no CRM. O motivo fica no histórico (só quem aprova vê as recusadas).</p>${field({ name: 'motivo', label: 'Motivo (opcional)', type: 'textarea', rows: 2 })}`,
    submitLabel: acao === 'aprovar' ? 'Aprovar' : 'Recusar',
    danger: acao !== 'aprovar',
    async onSubmit(d) {
      const res = await post(`/api/contempladas/compras/${id}/decisao`, { acao, motivo: d.motivo });
      toast(acao === 'aprovar' ? 'Aprovada: a compra entrou no painel em análise.' : 'Recusada.');
      return res;
    },
  });
  return !!r;
}

/* ------------------------- Compra (detalhe) ------------------------- */

async function detailPage(view, cfg, id) {
  const load = async () => {
    let p;
    try {
      p = await get(`/api/contempladas/compras/${id}`);
    } catch (e) {
      render(view, html`<div class="page"><a href="#/contemplada/compras">← Compras</a><div class="alert danger">${e.message}</div></div>`);
      return;
    }
    const x = p.extract_data || {};
    const pendingLp = p.status === 'pendente';
    const closed = ['comprada', 'perdida', 'recusada'].includes(p.status);
    const kv = (label, value) => html`<div><span>${label}</span>${value ?? '—'}</div>`;
    render(view, html`<div class="page wide ct-page">
      <p><a href="#/contemplada/compras">← Compras</a></p>
      <div class="page-head"><div><h1>${p.code} · ${p.seller_name}</h1>
        <div class="badges">${statusBadge(p)}${badge(ORIGIN[p.origin] || p.origin, p.origin === 'lp' ? 'info' : '')}${p.accepted_at ? badge(`aceita em ${fmtDateTime(p.accepted_at)}`, 'ok') : ''}</div>
        <p class="muted small">Responsável: ${p.owner_name || '—'} · atualizada ${relTime(p.updated_at)}</p></div>
        <div class="actions">
          ${p.has_extract ? html`<button class="btn" data-dl>${icon('baixar', 15)} Extrato</button>` : ''}
          ${!pendingLp || p.can_approve ? html`<button class="btn" data-edit>${icon('editar', 15)} Editar</button>` : ''}
          ${!pendingLp && p.status !== 'recusada' ? html`<button class="btn" data-stage>${icon('avancar', 15)} Mover etapa</button>` : ''}
          ${['em_analise', 'proposta', 'negociacao'].includes(p.status) ? html`<button class="btn primary" data-link>${icon('link', 15)} ${p.link ? 'Link da proposta' : 'Gerar a proposta (link)'}</button>` : ''}
        </div></div>
      ${pendingLp ? html`<div class="alert warn">${icon('sino', 15)} Recebida pela LP em ${fmtDateTime(p.created_at)} e aguardando aprovação: enquanto não for aprovada, não entra no painel de compras.
        ${p.can_approve ? html`<div class="ct-sum-actions"><button type="button" class="btn small" data-decide="recusar">Recusar</button><button type="button" class="btn small primary" data-decide="aprovar">Aprovar e trazer para o CRM</button></div>` : ''}</div>` : ''}
      ${p.status === 'recusada' ? html`<div class="alert danger small">Recusada ${p.decided_at ? `em ${fmtDateTime(p.decided_at)}` : ''}${p.decline_reason ? ` · motivo: ${p.decline_reason}` : ''}.</div>` : ''}
      <div class="ct-buy-grid">
        <section class="card"><h2 class="block-title">Vendedor</h2><div class="kv">
          ${kv('Nome', p.seller_name)}
          ${kv('Telefone', p.seller_phone ? html`${fmtPhone(p.seller_phone)} <a class="small" href="${waUrl(p.seller_phone, `Olá, ${String(p.seller_name).split(' ')[0]}! Aqui é da Vero Consórcios, sobre a sua carta contemplada.`)}" target="_blank" rel="noopener noreferrer">WhatsApp ${icon('externo', 11)}</a>` : null)}
          ${kv('E-mail', p.seller_email)}
          ${kv('Cadastro no CRM', p.contact ? html`<a href="#/clientes/${p.contact.id}" data-drawer="${p.contact.id}">${p.contact.name} (${p.contact.code})</a>` : html`<span class="muted">não ligado</span>`)}
        </div></section>
        <section class="card"><h2 class="block-title">A cota</h2><div class="kv">
          ${kv('Administradora', p.administrator_name)}${kv('Segmento', cfg.segments[p.segment] || p.segment)}
          ${kv('Grupo / cota', [p.group_code, p.quota].filter(Boolean).join(' / ') || null)}${kv('Contemplada', p.contemplated ? 'Sim' : 'Não')}
          ${kv('Crédito', BRL(p.credit))}${kv('Parcelas pagas / restantes', `${p.paid_installments ?? '—'} / ${p.remaining_installments ?? '—'}`)}
          ${kv('Valor da parcela', BRL(p.installment))}${kv('Saldo devedor', BRL(p.balance))}
          ${kv('Valor já pago', BRL(p.paid_amount))}${kv('Contemplada em', x.data_contemplacao ? fmtDate(x.data_contemplacao) : null)}
        </div>${x.observacao ? html`<p class="small muted">Do extrato: ${x.observacao}</p>` : ''}</section>
        <section class="card"><h2 class="block-title">Valores e proposta</h2><div class="kv">
          ${kv('Quanto o vendedor pede', BRL(p.asking_price))}
          ${kv('Oferta da Vero', p.offered_price ? html`<strong>${BRL(p.offered_price)}</strong>${p.credit ? html` <small class="muted">${pct((p.offered_price / p.credit) * 100, 1)} do crédito</small>` : ''}` : null)}
          ${kv('Validade da oferta', p.offer_valid_until ? fmtDate(p.offer_valid_until) : null)}
          ${kv('Link da proposta', p.link ? html`${p.link_views ? `aberto ${p.link_views}x (1ª vez ${fmtDateTime(p.link_opened_at)})` : 'ainda não aberto'}` : html`<span class="muted">não gerado</span>`)}
        </div>
        ${p.link ? copyBox(p.link) : ''}
        ${!p.offered_price && !closed && !pendingLp ? html`<p class="small muted">Defina a oferta em Editar para gerar a proposta por link.</p>` : ''}</section>
        <section class="card"><h2 class="block-title">Como funciona a compra</h2>${stepsList(p.steps)}</section>
      </div>
      ${p.meta?.utm || p.meta?.pagina ? html`<p class="small muted">LP: ${p.meta.pagina || '—'}${p.meta.utm ? ` · ${Object.entries(p.meta.utm).map(([k, v]) => `${k}=${v}`).join(' · ')}` : ''}</p>` : ''}
      ${p.meta?.lp && lpLine(p.meta.lp) ? html`<p class="small muted">${lpLine(p.meta.lp)}</p>` : ''}
      ${p.notes ? html`<section class="card"><h2 class="block-title">Observações</h2><p>${p.notes}</p></section>` : ''}
      <section class="card"><h2 class="block-title">Histórico</h2>
        ${p.events.length ? html`<ul class="timeline-list">${p.events.map((e) => html`<li><strong>${EVENT[e.kind] || e.kind}</strong> <small class="muted">${fmtDateTime(e.created_at)}${e.user_name ? ` · ${e.user_name}` : ''}</small>${e.note ? html`<br><small>${e.note}</small>` : ''}</li>`)}</ul>` : empty('Sem histórico.')}</section>
    </div>`);
    view._p = p;
  };
  bindCopy(view);
  bindDrawerLinks(view);
  on(view, 'click', '[data-decide]', async (e, b) => {
    if (await decide(id, b.dataset.decide)) load();
  });
  on(view, 'click', '[data-edit]', async () => {
    if (await purchaseForm(cfg, view._p)) load();
  });
  on(view, 'click', '[data-stage]', async () => {
    if (await stageForm(view._p)) load();
  });
  on(view, 'click', '[data-link]', async () => {
    if (await linkDialog(view._p)) load();
  });
  on(view, 'click', '[data-dl]', async () => {
    try {
      await download(`/api/contempladas/compras/${id}/extrato`);
    } catch (e) {
      toastError(e);
    }
  });
  await load();
  return undefined;
}

function stageForm(p) {
  const FLOW = [['em_analise', 'Em análise'], ['proposta', 'Proposta enviada'], ['negociacao', 'Em negociação'], ['comprada', 'Comprada'], ['perdida', 'Perdida']];
  return modal({
    title: `Mover ${p.code}`,
    body: html`${field({ name: 'status', label: 'Etapa', type: 'select', options: FLOW.map(([value, label]) => ({ value, label })), value: p.status, allowEmpty: false })}
      <div data-only="comprada">${field({ name: 'offered_price', label: 'Valor da compra', type: 'money', value: p.offered_price })}</div>
      <div data-only="perdida">${field({ name: 'motivo', label: 'Motivo da perda', type: 'textarea', rows: 2 })}</div>
      ${field({ name: 'nota', label: 'Observação (histórico)', type: 'textarea', rows: 2 })}`,
    onMount(form) {
      const sync = () => $$('[data-only]', form).forEach((el) => (el.hidden = el.dataset.only !== form.status.value));
      form.status.addEventListener('change', sync);
      sync();
    },
    async onSubmit(d) {
      const r = await post(`/api/contempladas/compras/${p.id}/etapa`, d);
      toast('Etapa atualizada.');
      return r;
    },
  });
}

async function linkDialog(p) {
  let r;
  try {
    r = await post(`/api/contempladas/compras/${p.id}/link`, {});
  } catch (e) {
    toastError(e);
    return false;
  }
  const first = String(p.seller_name || '').split(' ')[0];
  const text = (url) => `Olá, ${first}! Aqui é da Vero Consórcios. Preparamos a proposta de compra da sua carta contemplada${p.administrator_name ? ` (${p.administrator_name})` : ''}. Veja os valores e como funciona a compra neste link: ${url}`;
  let changed = true;
  await modal({
    title: `Proposta de compra · ${p.code}`,
    body: html`<p class="hint">A página mostra a cota, a oferta da Vero (${BRL(p.offered_price)})${p.offer_valid_until ? `, a validade (${fmtDate(p.offer_valid_until)})` : ''} e o passo a passo da compra. O vendedor aceita on-line e você recebe o aviso.</p>
      <div data-box>${copyBox(r.url)}</div>
      <div class="ct-sum-actions">
        ${p.seller_phone ? html`<a class="btn primary" data-wa href="${waUrl(p.seller_phone, text(r.url))}" target="_blank" rel="noopener noreferrer">${icon('whatsapp', 15)} Enviar no WhatsApp</a>` : ''}
        <a class="btn" data-open href="${teamUrl(r.url)}" target="_blank" rel="noopener">${icon('olho', 15)} Ver a página</a>
        <button type="button" class="btn ghost" data-renew>Trocar o link</button>
      </div>`,
    onMount(form) {
      bindCopy(form);
      on(form, 'click', '[data-renew]', async (e, b) => {
        b.disabled = true;
        try {
          const n = await post(`/api/contempladas/compras/${p.id}/link`, { renovar: true });
          render($('[data-box]', form), copyBox(n.url));
          const wa = $('[data-wa]', form);
          if (wa) wa.href = waUrl(p.seller_phone, text(n.url));
          $('[data-open]', form).href = teamUrl(n.url);
          toast('Link trocado: o anterior deixou de valer.');
        } catch (err) {
          toastError(err);
        } finally {
          b.disabled = false;
        }
      });
    },
  });
  return changed;
}

/* ------------------------- Cadastro e leitor de extrato ------------------------- */

const EXTRACT_MAP = {
  credito: 'credit', parcelas_pagas: 'paid_installments', parcelas_restantes: 'remaining_installments', valor_parcela: 'installment', saldo_devedor: 'balance', valor_pago: 'paid_amount', grupo: 'group_code', cota: 'quota',
};

/** Compra nova ou edição. O extrato (PDF ou foto) é lido pela IA do CRM, ou o texto colado é lido por padrões. */
function purchaseForm(cfg, p = null) {
  const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
  const admins = cfg.administrators.map((a) => ({ value: a.id, label: a.name }));
  const known = p?.administrator_id && cfg.administrators.some((a) => a.id === p.administrator_id);
  let file = null;
  let extract = null;
  return modal({
    title: p ? `Editar ${p.code}` : 'Nova compra de carta',
    wide: true,
    body: html`<fieldset class="ct-fieldset"><legend>Leitor de extrato</legend>
        <p class="small muted">Envie o extrato da cota (PDF ou foto, até 3 MB) ou cole o texto: os dados da cota são preenchidos sozinhos (nada de dado pessoal). Confira antes de salvar.</p>
        <div class="ct-extract">
          <input type="file" name="arquivo" accept="application/pdf,image/jpeg,image/png,image/webp" aria-label="Arquivo do extrato" data-nofocus>
          <textarea name="texto" rows="3" placeholder="…ou cole aqui o texto do extrato" data-nofocus></textarea>
          <button type="button" class="btn" data-read>${icon('ia', 15)} Ler extrato</button>
        </div>
        <p class="small" data-read-msg>${p?.extract_name ? `Extrato guardado: ${p.extract_name}` : ''}</p>
      </fieldset>
      <fieldset class="ct-fieldset"><legend>Vendedor</legend><div class="grid three">
        ${field({ name: 'seller_name', label: 'Nome', value: p?.seller_name, required: true })}
        ${field({ name: 'seller_phone', label: 'Telefone / WhatsApp', type: 'tel', value: p?.seller_phone })}
        ${field({ name: 'seller_email', label: 'E-mail', type: 'email', value: p?.seller_email })}
      </div></fieldset>
      <fieldset class="ct-fieldset"><legend>A cota</legend><div class="grid three">
        ${field({ name: 'administrator_id', label: 'Administradora', type: 'select', options: admins, value: known ? p.administrator_id : '', placeholder: 'Outra (escrever ao lado)' })}
        ${field({ name: 'administrator_name', label: 'Ou escreva o nome', value: known ? '' : p?.administrator_name || '' })}
        ${field({ name: 'segment', label: 'Segmento', type: 'select', options: segs, value: p?.segment || '', placeholder: 'Não informado' })}
        ${field({ name: 'group_code', label: 'Grupo', value: p?.group_code })}
        ${field({ name: 'quota', label: 'Cota', value: p?.quota })}
        ${field({ name: 'contemplated', label: 'Cota contemplada', type: 'checkbox', value: p ? !!p.contemplated : true })}
        ${field({ name: 'credit', label: 'Crédito', type: 'money', value: p?.credit })}
        ${field({ name: 'paid_installments', label: 'Parcelas pagas', type: 'number', value: p?.paid_installments, min: 0 })}
        ${field({ name: 'remaining_installments', label: 'Parcelas restantes', type: 'number', value: p?.remaining_installments, min: 0 })}
        ${field({ name: 'installment', label: 'Valor da parcela', type: 'money', value: p?.installment })}
        ${field({ name: 'balance', label: 'Saldo devedor', type: 'money', value: p?.balance })}
        ${field({ name: 'paid_amount', label: 'Valor já pago', type: 'money', value: p?.paid_amount })}
      </div></fieldset>
      <fieldset class="ct-fieldset"><legend>Negociação</legend><div class="grid three">
        ${field({ name: 'asking_price', label: 'Quanto o vendedor pede', type: 'money', value: p?.asking_price })}
        ${field({ name: 'offered_price', label: 'Oferta da Vero', type: 'money', value: p?.offered_price, help: 'Necessária para gerar a proposta por link.' })}
        ${field({ name: 'offer_valid_until', label: 'Validade da oferta', type: 'date', value: p?.offer_valid_until || '' })}
        ${field({ name: 'owner_id', label: 'Responsável', type: 'select', options: userItems(), value: p?.owner_id || '', placeholder: 'Eu' })}
        ${field({ name: 'notes', label: 'Observações', type: 'textarea', rows: 2, value: p?.notes, full: true })}
      </div></fieldset>`,
    onMount(form) {
      const msg = $('[data-read-msg]', form);
      form.arquivo.addEventListener('change', () => {
        const f0 = form.arquivo.files[0];
        file = null;
        if (!f0) return;
        if (f0.size > MAX_FILE) {
          msg.textContent = 'O arquivo passa de 3 MB. Envie uma versão menor ou uma foto.';
          msg.className = 'small danger-text';
          form.arquivo.value = '';
          return;
        }
        file = f0;
        msg.textContent = `${f0.name} pronto. Clique em "Ler extrato" para preencher os campos (o arquivo fica guardado na compra).`;
        msg.className = 'small muted';
      });
      on(form, 'click', '[data-read]', async (e, b) => {
        const texto = form.texto.value.trim();
        if (!file && !texto) {
          msg.textContent = 'Escolha o arquivo do extrato ou cole o texto.';
          msg.className = 'small danger-text';
          return;
        }
        b.disabled = true;
        msg.textContent = 'Lendo o extrato…';
        msg.className = 'small muted';
        try {
          const arquivo = file ? { nome: file.name, tipo: file.type, base64: await fileToBase64(file) } : undefined;
          const r = await post('/api/contempladas/extrato', { arquivo, texto: texto || undefined });
          if (!r.ok) {
            msg.textContent = r.reason;
            msg.className = 'small warn-text';
            return;
          }
          extract = r.fields;
          const n = fillFromExtract(form, r.fields, cfg);
          msg.textContent = n ? `${n} campo(s) preenchido(s) ${r.via === 'ia' ? 'pela IA' : 'pelo texto'}. Confira antes de salvar.` : 'Não encontrei os dados da cota neste extrato. Preencha os campos.';
          msg.className = n ? 'small ok-text' : 'small warn-text';
        } catch (err) {
          msg.textContent = err.message;
          msg.className = 'small danger-text';
        } finally {
          b.disabled = false;
        }
      });
    },
    async onSubmit(d) {
      const body = {
        seller_name: d.seller_name, seller_phone: d.seller_phone, seller_email: d.seller_email, administrator_id: d.administrator_id || null,
        administrator_name: d.administrator_id ? undefined : d.administrator_name, segment: d.segment || null, group_code: d.group_code, quota: d.quota, contemplated: !!d.contemplated,
        credit: d.credit, paid_installments: d.paid_installments, remaining_installments: d.remaining_installments, installment: d.installment, balance: d.balance,
        paid_amount: d.paid_amount, asking_price: d.asking_price, offered_price: d.offered_price, offer_valid_until: d.offer_valid_until || null, notes: d.notes,
        ...(d.owner_id ? { owner_id: d.owner_id } : {}),
      };
      if (file) body.extrato = { nome: file.name, tipo: file.type, base64: await fileToBase64(file) };
      if (extract) body.dados_extrato = extract;
      const r = p ? await patch(`/api/contempladas/compras/${p.id}`, body) : await post('/api/contempladas/compras', body);
      toast(p ? 'Compra atualizada.' : `Compra ${r.code} cadastrada em análise.`);
      return r;
    },
  });
}

/** Preenche os campos vazios com o que o leitor achou (e a administradora cadastrada, quando bate). */
function fillFromExtract(form, x, cfg) {
  let n = 0;
  const set = (name, v, money = false) => {
    const el = form.elements[name];
    if (!el || v == null || v === '') return;
    el.value = money ? Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
    n++;
  };
  for (const [k, name] of Object.entries(EXTRACT_MAP)) set(name, x[k], ['credito', 'valor_parcela', 'saldo_devedor', 'valor_pago'].includes(k));
  if (x.segmento && cfg.segments[x.segmento]) set('segment', x.segmento);
  if (x.administrator_id && cfg.administrators.some((a) => a.id === x.administrator_id)) {
    set('administrator_id', x.administrator_id);
    form.administrator_name.value = '';
  } else if (x.administradora) {
    form.administrator_id.value = '';
    set('administrator_name', x.administradora);
  }
  if (typeof x.contemplada === 'boolean') {
    form.contemplated.checked = x.contemplada;
    n++;
  }
  return n;
}

export { todayLocal };
