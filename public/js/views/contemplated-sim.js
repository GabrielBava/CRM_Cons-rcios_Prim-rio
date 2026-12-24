// Simulador · módulo contemplado: o cliente primeiro (obrigatório), depois o segmento, a administradora e as cartas
// (manual ou junção automática), o resumo com a comissão e a proposta por link (sem PDF), que cai na tela de Propostas.
import { get, post } from '../api.js';
import { html, render, $, $$, on, toast, toastError, selectOptions, empty, can, fmtDateTime } from '../ui.js';
import { icon } from '../icons.js';
import { linkUrl, proposalWhatsapp } from '../proposal-actions.js';
import { copyBox, bindCopy } from './record-tabs.js';
import { BRL, BRL0, pct, pctN, parcelText, segBadge, getCommission, commissionRuler, bindRuler, cart, summaryBody, pickClient, openLetter } from './contemplated-shared.js';
import { tabs, autoJunction } from './contemplated.js';

export async function show(view, { cfg, params = {} }) {
  const ctx = { cfg, commission: () => getCommission(cfg) };
  if (params.comissao !== undefined && Number.isFinite(Number(params.comissao))) sessionStorage.setItem('vero_cont_comissao', String(Math.max(0, Math.min(20, Number(params.comissao)))));
  const st = {
    client: null,
    ids: params.cartas ? String(params.cartas).split(',').map(Number).filter((n) => n > 0).slice(0, 12) : cart.ids(),
    segmento: params.segmento || '',
    administradora: params.administradora || '',
    result: null,
  };
  if (params.cliente) {
    try {
      const c = await get(`/api/cadastros/${Number(params.cliente)}`);
      st.client = { id: c.id, name: c.name, code: c.code, phone: c.phone1 || c.phone2 || null, email: c.email || null };
    } catch (e) {
      toastError(e);
    }
  }
  render(view, html`<div class="page wide ct-page ct-sim">
    <div class="page-head"><div><h1>Simulador · Contemplada</h1><p class="muted">Segundo módulo do simulador: escolha o cliente, o segmento e a administradora, monte a junção (manual ou automática) e gere a proposta por link para o cliente. Sem cliente, a proposta não é gerada.</p></div>
      <div class="actions"><a class="btn ghost" href="#/ferramentas">${icon('voltar', 15)} Ferramentas</a></div></div>
    ${tabs(cfg, 'simulador')}
    <ol class="ct-steps">
      <li class="ct-step" data-step-client></li>
      <li class="ct-step" data-step-cards></li>
      <li class="ct-step"><header><span class="ct-step-n">3</span><h2>Resumo e proposta</h2></header>
        ${commissionRuler(cfg, ctx.commission(), { compact: true })}
        <div data-step-sum></div></li>
    </ol>
  </div>`);
  const root = $('.ct-sim', view);
  bindCopy(root);

  const drawClient = () => {
    const box = $('[data-step-client]', view);
    render(box, html`<header><span class="ct-step-n">1</span><h2>Cliente</h2></header>
      ${st.client ? html`<div class="ct-client"><div><strong>${st.client.name}</strong><small class="muted">${st.client.code}${st.client.phone ? ` · ${st.client.phone}` : ''}${st.client.email ? ` · ${st.client.email}` : ''}</small></div>
        <button type="button" class="btn small" data-pick-client>Trocar cliente</button></div>`
        : html`<p class="hint">A proposta da carta contemplada é sempre de um cliente: escolha o cadastro antes de incluir as cartas no simulador.</p><button type="button" class="btn primary" data-pick-client>${icon('buscar', 15)} Escolher o cliente</button>`}`);
  };

  const drawCards = async () => {
    const box = $('[data-step-cards]', view);
    const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
    render(box, html`<header><span class="ct-step-n">2</span><h2>Cartas</h2><span class="muted small">${st.ids.length} selecionada(s)</span></header>
      <form class="filters ct-filters" data-sim-f>
        <label>Segmento<select name="segmento">${selectOptions(segs, st.segmento, { placeholder: 'Todos' })}</select></label>
        <label>Administradora<select name="administradora" data-sim-admins><option value="">Todas</option></select></label>
        <label>Ordenar por<select name="ordem">${selectOptions([{ value: 'cet', label: 'Menor CET' }, { value: 'entrada_pct', label: 'Menor entrada' }, { value: 'parcela', label: 'Menor parcela' }, { value: 'credito', label: 'Maior crédito' }], st.ordem || 'cet', { allowEmpty: false })}</select></label>
        <span class="grow"></span>
        <button type="button" class="btn" data-sim-auto>${icon('ia', 15)} Junção automática</button>
        ${st.ids.length ? html`<button type="button" class="btn ghost small" data-sim-clear>Limpar seleção</button>` : ''}
      </form>
      <div data-sim-list><div class="loading">Carregando…</div></div>`);
    let r;
    try {
      r = await get('/api/contempladas', { status: 'disponivel', segmento: st.segmento, administradora: st.administradora, ordem: st.ordem || 'cet', comissao: ctx.commission(), limit: 100 });
    } catch (e) {
      render($('[data-sim-list]', box), html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    render($('[data-sim-admins]', box), selectOptions(r.administradoras.map((a) => ({ value: a, label: a })), st.administradora, { placeholder: 'Todas' }));
    const selected = new Set(st.ids);
    render($('[data-sim-list]', box), r.rows.length ? html`<div class="table-wrap ct-table"><table>
      <thead><tr><th></th><th>Carta</th><th>Administradora</th><th class="num">Crédito</th><th class="num">Entrada</th><th class="num">Parcelas</th><th class="num">Saldo</th><th class="num">CET</th><th>Parceiro</th></tr></thead>
      <tbody>${r.rows.map((l) => html`<tr data-letter-row="${l.id}" class="${selected.has(l.id) ? 'picked' : ''}">
        <td data-label="" class="center"><input type="checkbox" data-sim-pick="${l.id}" ${selected.has(l.id) ? 'checked' : ''} aria-label="Selecionar ${l.code}"></td>
        <td data-label="Carta"><strong>${l.code}</strong> ${segBadge(l)}</td><td data-label="Administradora">${l.administrator_name}</td><td data-label="Crédito" class="num">${BRL(l.credit)}</td>
        <td data-label="Entrada" class="num">${BRL(l.down_payment)}<small class="ct-sub">${pct(l.entry_pct, 1)}</small></td><td data-label="Parcelas" class="num">${parcelText(l)}</td><td data-label="Saldo" class="num">${BRL0(l.balance)}</td>
        <td data-label="CET" class="num">${l.cet_month != null ? `${pct(l.cet_month)} a.m.` : '—'}</td><td data-label="Parceiro"><small>${l.partner_name || 'manual'}${l.stale ? ' · desatualizada' : ''}</small></td></tr>`)}</tbody></table></div>
      ${r.total > r.rows.length ? html`<p class="small muted">Mostrando ${r.rows.length} de ${r.total}. Use o segmento e a administradora para refinar.</p>` : ''}`
      : empty('Nenhuma carta disponível com estes filtros.'));
  };

  const drawSummary = async () => {
    const box = $('[data-step-sum]', view);
    if (!st.ids.length) {
      render(box, html`<p class="muted">Selecione ao menos uma carta (ou use a junção automática).</p>`);
      return;
    }
    let sum;
    try {
      sum = await post('/api/contempladas/juncao', { ids: st.ids, comissao: ctx.commission() });
    } catch (e) {
      render(box, html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    const ready = !!st.client && can.write();
    render(box, html`${summaryBody(sum, cfg)}
      ${st.result ? resultBox(st.result) : html`<div class="ct-sum-actions">
        ${!st.client ? html`<span class="warn-text small">${icon('bandeira', 13)} Escolha o cliente (passo 1) para gerar a proposta.</span>` : ''}
        <button type="button" class="btn primary" data-sim-go ${ready ? '' : 'disabled'}>${icon('link', 15)} Incluir no simulador e gerar a proposta (link)</button>
      </div>
      <p class="small muted">A proposta vai para a tela Propostas (carta contemplada), no negócio aberto de consórcio do cliente (ou num novo). O cliente vê as cartas, o fluxo das parcelas e o CET, sem o parceiro de onde veio cada carta.</p>`}`);
  };

  const resultBox = (r) => {
    const url = linkUrl(r.link);
    return html`<div class="ct-result">
      <p class="ok-text"><strong>${icon('confirmar', 16)} Proposta ${r.code} gerada para ${st.client.name}.</strong></p>
      ${url ? copyBox(url) : ''}
      <div class="ct-sum-actions">
        <button type="button" class="btn primary" data-res-wa>${icon('whatsapp', 15)} Mensagem no WhatsApp</button>
        ${url ? html`<a class="btn" href="${linkUrl(r.link, true)}" target="_blank" rel="noopener">${icon('olho', 15)} Ver como o cliente</a>` : ''}
        <a class="btn" href="#/propostas">${icon('propostas', 15)} Abrir Propostas</a>
        <button type="button" class="btn ghost" data-res-new>Nova simulação</button>
      </div></div>`;
  };

  const refresh = () => Promise.all([drawCards(), drawSummary()]);

  on(view, 'click', '[data-pick-client]', async () => {
    const c = await pickClient('Simulador · para qual cliente?');
    if (!c) return;
    try {
      const full = await get(`/api/cadastros/${c.id}`);
      st.client = { id: full.id, name: full.name, code: full.code, phone: full.phone1 || full.phone2 || null, email: full.email || null };
    } catch {
      st.client = { id: c.id, name: c.name, code: '' };
    }
    st.result = null;
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    q.set('cliente', String(st.client.id));
    history.replaceState(null, '', `#/contemplada/simulador?${q}`);
    drawClient();
    drawSummary();
  });
  on(view, 'change', '[data-sim-f] select', (e, sel) => {
    st[sel.name] = sel.value;
    drawCards();
  });
  on(view, 'change', '[data-sim-pick]', (e, c) => {
    const id = Number(c.dataset.simPick);
    if (c.checked) {
      if (st.ids.length >= 12) {
        c.checked = false;
        toast('Uma junção tem no máximo 12 cartas.', 'error');
        return;
      }
      st.ids = [...new Set([...st.ids, id])];
    } else st.ids = st.ids.filter((x) => x !== id);
    c.closest('tr')?.classList.toggle('picked', c.checked);
    st.result = null;
    $('[data-step-cards] header .muted', view).textContent = `${st.ids.length} selecionada(s)`;
    drawSummary();
  });
  on(view, 'click', '[data-letter-row]', (e, el) => {
    if (e.target.closest('input, a, button')) return;
    openLetter(el.dataset.letterRow, ctx);
  });
  on(view, 'click', '[data-sim-clear]', () => {
    st.ids = [];
    st.result = null;
    refresh();
  });
  on(view, 'click', '[data-sim-auto]', () => autoJunction(ctx, { segmento: st.segmento, administradora: st.administradora }, {
    onPick: (ids) => {
      st.ids = ids;
      st.result = null;
      refresh();
    },
  }));
  on(view, 'click', '[data-sim-go]', async (e, b) => {
    if (!st.client) return toast('Escolha o cliente antes de gerar a proposta.', 'error');
    b.disabled = true;
    try {
      st.result = await post('/api/contempladas/proposta', { contact_id: st.client.id, ids: st.ids, comissao: ctx.commission() });
      toast(`Proposta ${st.result.code} gerada.`);
      drawSummary();
    } catch (err) {
      toastError(err);
      b.disabled = false;
    }
    return undefined;
  });
  on(view, 'click', '[data-res-wa]', () => proposalWhatsapp({ id: st.result.id, status: 'rascunho' }, () => {}));
  on(view, 'click', '[data-res-new]', () => {
    st.result = null;
    st.ids = [];
    refresh();
  });
  bindRuler(view, cfg, () => {
    st.result = null;
    refresh();
  });
  drawClient();
  await refresh();
  if (!st.client) setTimeout(() => $('[data-pick-client]', view)?.focus(), 50);
  return undefined;
}

export { pctN, fmtDateTime };
