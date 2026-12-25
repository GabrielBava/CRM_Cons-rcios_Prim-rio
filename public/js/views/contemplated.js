// Contemplada: painel de cartas contempladas (estoque dos parceiros), ranking, simulador (módulo contemplado),
// parceiros e coleta, e compras de cartas. As peças comuns ficam em contemplated-shared.js.
import { get, post } from '../api.js';
import { html, render, $, $$, on, modal, field, toast, toastError, fmtDateTime, relTime, selectOptions, empty, subnav, formData, parseMoneyBR } from '../ui.js';
import { icon } from '../icons.js';
import {
  BRL, BRL0, pct, pctN, parcelText, segLine, segIcon, sourceMini, segBadge, loadConfig, getCommission, commissionRuler, bindRuler,
  cart, syncChecks, pickButton, mountCart, openSummary, openLetter, letterForm, openCommunity,
} from './contemplated-shared.js';
import * as partnersView from './contemplated-partners.js';
import * as buyView from './contemplated-buy.js';
import * as simView from './contemplated-sim.js';
import * as configView from './contemplated-config.js';

const PAGES = ['painel', 'ranking', 'simulador', 'parceiros', 'compras', 'configuracoes'];

export async function show(view, { id, sub, params = {} } = {}) {
  const page = PAGES.includes(id) ? id : 'painel';
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (e) {
    render(view, html`<div class="page"><div class="alert danger">${e.message}</div></div>`);
    return undefined;
  }
  if (page === 'parceiros') return partnersView.show(view, { cfg, params });
  if (page === 'compras') return buyView.show(view, { cfg, id: sub, params });
  if (page === 'simulador') return simView.show(view, { cfg, params });
  if (page === 'configuracoes') return configView.show(view, { cfg });
  if (page === 'ranking') return rankingPage(view, cfg, params);
  return panelPage(view, cfg, params);
}

/** Abas do módulo (o menu lateral também leva a cada uma). */
export function tabs(cfg, active) {
  return subnav([
    ['#/contemplada/painel', 'Painel', 'painel'],
    ['#/contemplada/ranking', 'Ranking', 'ranking'],
    ['#/contemplada/simulador', 'Simulador', 'simulador'],
    ...(cfg.can_manage ? [['#/contemplada/parceiros', 'Parceiros e coleta', 'parceiros']] : []),
    ...(cfg.can_buy ? [['#/contemplada/compras', 'Compras', 'compras']] : []),
    ...(cfg.is_admin ? [['#/contemplada/configuracoes', 'Configurações', 'configuracoes']] : []),
  ], active);
}

/** Linha da última coleta (topo das telas). */
export function collectionLine(lc) {
  if (!lc) return html`<span class="muted small">Ainda sem coleta automática. A rotina roda todo dia às 05h.</span>`;
  const bad = lc.erros || lc.alertas;
  return html`<span class="small ${bad ? 'warn-text' : 'muted'}">${icon('historico', 13)} Última coleta ${fmtDateTime(lc.at)} (${relTime(lc.at)}) · ${lc.fontes} fonte(s) · ${lc.encontradas} carta(s) encontradas, ${lc.novas} nova(s)${lc.erros ? ` · ${lc.erros} com erro` : ''}${lc.alertas ? ` · ${lc.alertas} com alerta` : ''}</span>`;
}

/* ------------------------- Painel ------------------------- */

const STATUS_FILTER = [
  { value: '', label: 'Disponível e reservada' }, { value: 'disponivel', label: 'Disponível' }, { value: 'reservada', label: 'Reservada' }, { value: 'todas', label: 'Todas (inclui vendidas)' },
];
const HL_TABS = [['cet', 'Melhor CET'], ['entrada', 'Menor entrada'], ['parcela', 'Menor taxa de parcela'], ['novas', 'Novas (36h)']];

async function panelPage(view, cfg, params) {
  const state = {
    q: {
      segmento: params.segmento || '', administradora: params.administradora || '', status: params.status || '', parceiro: params.parceiro || '', q: params.q || '',
      alvo_tipo: params.alvo_tipo || 'credito', alvo: params.alvo || '', tolerancia: params.tolerancia || '10', cet_min: '', cet_max: '', parcela_min: '', parcela_max: '', entrada_min: '', entrada_max: '',
      ordem: params.ordem || 'recente', dir: params.dir || '',
    },
    offset: 0,
    hlTab: { imovel: 'cet', veiculo: 'cet' },
    data: null,
  };
  const ctx = { cfg, commission: () => getCommission(cfg), reload: () => loadAll() };
  render(view, html`<div class="page wide ct-page">
    ${commissionRuler(cfg, ctx.commission())}
    <div class="page-head"><div><h1>Cartas contempladas</h1><p class="muted">Estoque dos parceiros, atualizado todo dia antes das 8h. Selecione cartas para a junção manual, use a junção automática e leve ao simulador ou à comunidade.</p><p data-lc>${collectionLine(cfg.last_collection)}</p></div>
      <div class="actions">
        <button class="btn" data-auto>${icon('ia', 15)} Junção automática</button>
        ${cfg.can_manage ? html`<button class="btn" data-new>${icon('adicionar', 15)} Carta manual</button>` : ''}
        <a class="btn primary" href="#/contemplada/simulador">${icon('simulador', 15)} Simulador</a>
      </div></div>
    ${tabs(cfg, 'painel')}
    <div class="ct-hl" data-hl><div class="loading">Carregando os destaques…</div></div>
    <form class="filters ct-filters" data-filters>
      <label>Segmento<select name="segmento">${selectOptions(Object.entries(cfg.segments).map(([value, label]) => ({ value, label })), state.q.segmento, { placeholder: 'Todos' })}</select></label>
      <label>Administradora<select name="administradora" data-admins><option value="">Todas</option></select></label>
      <label>Status<select name="status">${selectOptions(STATUS_FILTER, state.q.status, { allowEmpty: false })}</select></label>
      <label class="ct-target">Desejado
        <span class="ct-inline"><select name="alvo_tipo" aria-label="Crédito ou entrada"><option value="credito" ${state.q.alvo_tipo === 'credito' ? 'selected' : ''}>Crédito</option><option value="entrada" ${state.q.alvo_tipo === 'entrada' ? 'selected' : ''}>Entrada</option></select><input name="alvo" data-money inputmode="decimal" placeholder="R$" value="${state.q.alvo}" aria-label="Valor desejado"><select name="tolerancia" aria-label="Margem">${[5, 10, 15, 20, 30].map((t) => html`<option value="${t}" ${String(t) === state.q.tolerancia ? 'selected' : ''}>±${t}%</option>`)}</select></span></label>
      <label>CET (% a.m.)<span class="ct-inline"><input name="cet_min" type="number" step="0.01" min="0" placeholder="mín." aria-label="CET mínimo"><input name="cet_max" type="number" step="0.01" min="0" placeholder="máx." aria-label="CET máximo"></span></label>
      <label>Parcela (R$)<span class="ct-inline"><input name="parcela_min" data-money inputmode="decimal" placeholder="mín." aria-label="Parcela mínima"><input name="parcela_max" data-money inputmode="decimal" placeholder="máx." aria-label="Parcela máxima"></span></label>
      <label>Entrada (R$)<span class="ct-inline"><input name="entrada_min" data-money inputmode="decimal" placeholder="mín." aria-label="Entrada mínima"><input name="entrada_max" data-money inputmode="decimal" placeholder="máx." aria-label="Entrada máxima"></span></label>
      <label>Parceiro<select name="parceiro" data-partners><option value="">Todos</option></select></label>
      <label class="ct-f-q">Buscar<input type="search" name="q" value="${state.q.q}" placeholder="Código, grupo, parceiro…" title="Código, administradora, grupo, cota ou parceiro"></label>
      <label>Ordenar por<span class="ct-inline"><select name="ordem">${selectOptions(Object.entries(cfg.order).map(([value, label]) => ({ value, label })), state.q.ordem, { allowEmpty: false })}</select><button type="button" class="btn small" data-dir title="Inverter a ordem" aria-label="Inverter a ordem">⇅</button></span></label>
      <button type="button" class="btn ghost small" data-clear>Limpar filtros</button>
    </form>
    <div data-list><div class="loading">Carregando as cartas…</div></div>
  </div>`);
  const page = $('.ct-page', view);
  const form = $('[data-filters]', view);
  const cartPanel = mountCart(page, ctx);

  const readForm = () => {
    const d = Object.fromEntries(new FormData(form).entries());
    const money = (v) => {
      const n = parseMoneyBR(v);
      return n === '' || Number.isNaN(n) ? '' : String(n);
    };
    Object.assign(state.q, d, Object.fromEntries(['alvo', 'parcela_min', 'parcela_max', 'entrada_min', 'entrada_max'].map((k) => [k, money(d[k])])));
    state.offset = 0;
  };

  const loadList = async () => {
    const box = $('[data-list]', view);
    let r;
    try {
      r = await get('/api/contempladas', { ...state.q, comissao: ctx.commission(), offset: state.offset, limit: 60 });
    } catch (e) {
      render(box, html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    state.data = r;
    fillSelect($('[data-admins]', form), r.administradoras.map((a) => ({ value: a, label: a })), state.q.administradora, 'Todas');
    fillSelect($('[data-partners]', form), r.parceiros.map((p) => ({ value: p.id, label: p.name })), state.q.parceiro, 'Todos');
    render(box, html`
      <div class="ct-counts">
        <span><strong>${r.total}</strong> carta(s) no filtro</span>
        <span class="muted">Estoque: ${r.counts.total} · imóvel ${r.counts.imovel} · veículo ${r.counts.veiculo}${r.counts.servico ? ` · serviços ${r.counts.servico}` : ''} · disponíveis ${r.counts.disponivel} · reservadas ${r.counts.reservada}</span>
        ${r.counts.desatualizadas ? html`<span class="badge warn" title="A última coleta destes parceiros falhou: os dados ficaram como estavam">${r.counts.desatualizadas} com dado desatualizado</span>` : ''}
      </div>
      ${r.rows.length ? lettersTable(r.rows) : empty(r.counts.total ? 'Nenhuma carta com estes filtros.' : cfg.can_manage ? 'Ainda não há cartas no estoque. Cadastre os parceiros (Parceiros e coleta) ou uma carta manual.' : 'Ainda não há cartas no estoque.')}
      ${pagerHtml(r)}`);
    syncChecks(view);
  };

  const loadHighlights = async () => {
    const box = $('[data-hl]', view);
    let r;
    try {
      r = await get('/api/contempladas/destaques', { comissao: ctx.commission() });
    } catch (e) {
      render(box, html`<div class="alert danger small">${e.message}</div>`);
      return;
    }
    const block = (seg, label) => {
      const d = r[seg];
      const tab = state.hlTab[seg];
      const rows = d[tab] || [];
      return html`<section class="ct-hl-col" data-seg="${seg}">
        <header><h2>${segIcon(seg, 18)} ${label}</h2><span class="muted small ct-hl-count">${d.total} disponível(is)${d.total ? html` · <strong title="Soma do crédito das cartas disponíveis">${BRL0(d.credit)}</strong> em crédito` : ''}</span><a class="small" href="#/contemplada/ranking?segmento=${seg}">Ranking ${icon('avancar', 12)}</a></header>
        <div class="seg ct-hl-tabs" role="tablist">${HL_TABS.map(([k, t]) => html`<button type="button" class="btn small ${k === tab ? 'active' : ''}" role="tab" aria-selected="${k === tab ? 'true' : 'false'}" data-hl-tab="${k}" data-hl-seg="${seg}">${t}</button>`)}</div>
        ${rows.length ? html`<div class="ct-cards">${rows.map((l) => miniCard(l, tab))}</div>` : html`<p class="muted small">Nenhuma carta ${tab === 'novas' ? 'nova nas últimas 36 horas' : 'para mostrar'}.</p>`}
      </section>`;
    };
    render(box, html`${block('imovel', 'Imóvel')}${block('veiculo', 'Veículo')}`);
    box._data = r;
    syncChecks(view);
  };

  const loadAll = () => Promise.all([loadList(), loadHighlights()]);

  let ft;
  on(form, 'input', 'input[type=search], input[name=cet_min], input[name=cet_max]', () => {
    clearTimeout(ft);
    ft = setTimeout(() => {
      readForm();
      loadList();
    }, 400);
  });
  on(form, 'change', 'select, input[data-money]', () => {
    readForm();
    loadList();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  on(form, 'click', '[data-dir]', () => {
    const def = ['recente', 'credito'].includes(state.q.ordem) ? 'desc' : 'asc';
    const cur = state.q.dir || def;
    state.q.dir = cur === 'desc' ? 'asc' : 'desc';
    state.offset = 0;
    loadList();
  });
  on(form, 'click', '[data-clear]', () => {
    form.reset();
    $$('select', form).forEach((s) => (s.value = s.name === 'alvo_tipo' ? 'credito' : s.name === 'tolerancia' ? '10' : s.name === 'ordem' ? 'recente' : ''));
    $$('input', form).forEach((i) => (i.value = ''));
    readForm();
    state.q.dir = '';
    loadList();
  });
  on(view, 'click', '[data-hl-tab]', (e, b) => {
    state.hlTab[b.dataset.hlSeg] = b.dataset.hlTab;
    loadHighlights();
  });
  on(view, 'click', '[data-page]', (e, b) => {
    state.offset = Math.max(0, Number(b.dataset.page));
    loadList();
    $('[data-list]', view).scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  on(view, 'click', '[data-letter-row], [data-letter-card]', (e, el) => {
    if (e.target.closest('[data-pick-letter], a, button:not([data-letter-card]), input, select')) return;
    openLetter(el.dataset.letterRow || el.dataset.letterCard, ctx);
  });
  on(view, 'click', '[data-wa-letter]', (e, b) => {
    e.stopPropagation();
    openCommunity([Number(b.dataset.waLetter)], ctx);
  });
  on(view, 'click', '[data-auto]', () => autoJunction(ctx, state.q));
  on(view, 'click', '[data-new]', async () => {
    const r = await letterForm(cfg);
    if (r) loadAll();
  });
  bindRuler(view, cfg, () => {
    loadAll();
    cartPanel.redraw();
  });
  await loadAll();
  return () => cartPanel.stop();
}

function fillSelect(sel, items, value, placeholder) {
  if (!sel) return;
  render(sel, selectOptions(items, value, { placeholder }));
}

function pagerHtml(r) {
  if (r.total <= r.limit) return '';
  const page = Math.floor(r.offset / r.limit) + 1;
  const pages = Math.ceil(r.total / r.limit);
  return html`<div class="pager"><span>${r.total} carta(s) · página ${page} de ${pages}</span>
    <button class="btn small ghost" data-page="${r.offset - r.limit}" ${page <= 1 ? 'disabled' : ''}>Anterior</button>
    <button class="btn small ghost" data-page="${r.offset + r.limit}" ${page >= pages ? 'disabled' : ''}>Próxima</button></div>`;
}

/**
 * Tabela do painel: o resumo de cada cota (com a comissão na entrada), a fonte e a data/hora da extração.
 * Cada linha ocupa duas linhas de texto: o valor e, embaixo, o detalhe (segmento, %, taxa, data da extração).
 */
export function lettersTable(rows, { source = true } = {}) {
  return html`<div class="table-wrap ct-table"><table>
    <thead><tr><th class="center" aria-label="Selecionar"></th><th>Carta</th><th>Administradora</th><th class="num">Crédito</th><th class="num">Entrada</th><th class="num">Prazo</th><th class="num">Parcela</th><th class="num">Saldo devedor</th><th class="num">CET</th>${source ? html`<th>Fonte</th>` : ''}<th></th></tr></thead>
    <tbody>${rows.map((l) => html`<tr data-letter-row="${l.id}" class="ct-row ${l.stale ? 'stale' : ''}" tabindex="0">
      <td data-label="" class="center"><input type="checkbox" data-pick-letter="${l.id}" aria-label="Selecionar ${l.code}"></td>
      <td data-label="Carta" class="ct-c-letter"><strong>${l.code}</strong><small class="ct-sub">${segLine(l)}${l.status !== 'disponivel' ? html` · <span class="ct-st st-${l.status}">${l.status_label || l.status}</span>` : ''}</small></td>
      <td data-label="Administradora" class="ct-c-adm">${l.administrator_name}${l.group_code ? html`<small class="ct-sub">grupo ${l.group_code}${l.quota ? ` · cota ${l.quota}` : ''}</small>` : ''}</td>
      <td data-label="Crédito" class="num"><strong>${BRL(l.credit)}</strong></td>
      <td data-label="Entrada" class="num">${BRL(l.down_payment)}<small class="ct-sub">${pct(l.entry_pct, 1)}${l.commission_value ? ` · +${BRL0(l.commission_value)} comissão` : ''}</small></td>
      <td data-label="Prazo" class="num">${l.term ? `${l.term}x` : '—'}</td>
      <td data-label="Parcela" class="num">${BRL(l.installment)}<small class="ct-sub">taxa ${pct(l.installment_rate)}</small></td>
      <td data-label="Saldo devedor" class="num">${BRL(l.balance)}<small class="ct-sub">${pct(l.balance_pct, 1)} do crédito</small></td>
      <td data-label="CET" class="num">${l.cet_month != null ? html`${pct(l.cet_month)}<small class="ct-sub">a.m. · ${pct(l.cet_year, 1)} a.a.</small>` : '—'}</td>
      ${source ? html`<td data-label="Fonte" class="ct-c-src">${sourceMini(l)}</td>` : ''}
      <td data-label=""><button type="button" class="icon-btn" data-wa-letter="${l.id}" title="Encaminhar para a comunidade" aria-label="Encaminhar ${l.code} para a comunidade">${icon('whatsapp', 16)}</button></td>
    </tr>`)}</tbody></table></div>`;
}

const HL_VALUE = {
  cet: (l) => (l.cet_month != null ? `CET ${pct(l.cet_month)} a.m.` : 'CET —'),
  entrada: (l) => `Entrada ${pct(l.entry_pct, 1)}`,
  parcela: (l) => `Taxa ${pct(l.installment_rate)}`,
  novas: (l) => `nova ${relTime(l.first_seen_at)}`,
};
/** Cartão de destaque (topo do painel). */
export function miniCard(l, tab) {
  return html`<article class="ct-card ${l.stale ? 'stale' : ''}" data-letter-card="${l.id}" tabindex="0" role="button" aria-label="Carta ${l.code}">
    <header><span class="ct-card-adm" title="${l.administrator_name}">${l.administrator_name}</span>${pickButton(l, { compact: true })}</header>
    <strong class="ct-card-credit">${BRL0(l.credit)}</strong>
    <span class="ct-card-line">Entrada ${BRL0(l.down_payment)} <small>(${pct(l.entry_pct, 1)})</small></span>
    <span class="ct-card-line">${parcelText(l)}</span>
    <footer><span class="badge ct-hl-badge">${HL_VALUE[tab]?.(l) || ''}</span><small class="muted">${l.code}</small></footer>
  </article>`;
}

/* ------------------------- Junção automática ------------------------- */

/**
 * Junção automática: o crédito (ou a entrada) que o cliente procura, a entrada que ele tem e a parcela máxima. As cartas de
 * uma junção são sempre da mesma administradora e do mesmo segmento.
 * O estoque é de terceiros: cada opção mostra de qual parceiro vem cada carta.
 */
export async function autoJunction(ctx, q = {}, { onPick = null } = {}) {
  const cfg = ctx.cfg;
  const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
  let results = null;
  await modal({
    title: 'Junção automática',
    wide: true,
    submitLabel: 'Procurar junções',
    body: html`<p class="hint">Combina cartas do estoque para chegar no crédito (ou na entrada) que o cliente procura, dentro da entrada disponível e da parcela máxima. Só junta cartas da mesma administradora e do mesmo segmento. A comissão da régua (${pctN(ctx.commission())}) já entra na entrada.</p>
      <div class="grid three">
        ${field({ name: 'alvo_tipo', label: 'Procurar por', type: 'select', options: [{ value: 'credito', label: 'Crédito desejado' }, { value: 'entrada', label: 'Entrada desejada' }], value: q.alvo_tipo || 'credito', allowEmpty: false })}
        ${field({ name: 'alvo', label: 'Valor desejado', type: 'money', value: q.alvo || '', required: true })}
        ${field({ name: 'tolerancia', label: 'Margem (±%)', type: 'select', options: [2, 3, 5, 8, 10, 15].map((t) => ({ value: t, label: `±${t}%` })), value: 3, allowEmpty: false })}
        ${field({ name: 'entrada_max', label: 'Entrada disponível (máx.)', type: 'money', value: q.entrada_max || '' })}
        ${field({ name: 'parcela_max', label: 'Parcela máxima (soma)', type: 'money', value: q.parcela_max || '' })}
        ${field({ name: 'segmento', label: 'Segmento', type: 'select', options: segs, value: q.segmento || '', placeholder: 'Todos' })}
        ${field({ name: 'max_cartas', label: 'Máximo de cartas', type: 'select', options: [1, 2, 3, 4, 5, 6].map((n) => ({ value: n, label: String(n) })), value: 4, allowEmpty: false })}
        ${field({ name: 'administradora', label: 'Administradora', type: 'select', options: cfg.administrators.map((a) => ({ value: a.name, label: a.name })), value: q.administradora || '', placeholder: 'Todas' })}
      </div>
      <div data-auto-res></div>`,
    onMount(form, close) {
      on(form, 'click', '[data-opt-see]', (e, b) => {
        const opt = results.options[Number(b.dataset.optSee)];
        close(null);
        openSummary(opt.items.map((i) => i.id), ctx, { useInCart: true });
      });
      on(form, 'click', '[data-opt-cart]', (e, b) => {
        const opt = results.options[Number(b.dataset.optCart)];
        cart.save(opt.items.map((i) => i.id));
        toast('Junção colocada no carrinho.');
        close(null);
      });
      on(form, 'click', '[data-opt-pick]', (e, b) => {
        const opt = results.options[Number(b.dataset.optPick)];
        close(null);
        onPick?.(opt.items.map((i) => i.id));
      });
    },
    async onSubmit(d, form) {
      const box = $('[data-auto-res]', form);
      render(box, html`<p class="muted">Procurando…</p>`);
      results = await post('/api/contempladas/juncao/automatica', {
        alvo_tipo: d.alvo_tipo, alvo: d.alvo, tolerancia: d.tolerancia, entrada_max: d.entrada_max || null, parcela_max: d.parcela_max || null, segmento: d.segmento || null,
        max_cartas: d.max_cartas, administradoras: d.administradora ? [d.administradora] : [], comissao: ctx.commission(),
      });
      render(box, autoResults(results, { pick: !!onPick }));
      return false;
    },
  });
}

function autoResults(r, { pick = false } = {}) {
  if (!r.options.length) {
    return html`<div class="alert warn small">Nenhuma combinação encontrada no estoque (${r.pool} carta(s) analisadas). Aumente a margem, a entrada disponível ou o número de cartas.</div>`;
  }
  return html`<h3 class="block-title">${r.options.length} opção(ões) · ordenadas pelo menor CET</h3>${r.truncated ? html`<p class="small warn-text">Estoque grande: a busca parou no limite. Use filtros (segmento, administradora) para refinar.</p>` : ''}
    <div class="ct-auto-list">${r.options.map((o, i) => {
      const t = o.totals;
      return html`<article class="ct-auto">
        <header><strong>${i + 1}. ${t.count === 1 ? 'Cota' : 'Junção'}</strong>${segBadge(o.items[0])}<span class="muted small">${o.administrators.join(' + ')}</span>${o.warnings.length ? html`<span class="badge warn" title="${o.warnings.join(' ')}">${o.warnings.length} aviso(s)</span>` : ''}</header>
        <dl class="ct-cart-tot">
          <div><dt>Crédito</dt><dd>${BRL(t.credit)}</dd></div><div><dt>Entrada</dt><dd>${BRL(t.down_payment)} <small>${pct(t.entry_pct, 1)}</small></dd></div>
          <div><dt>Parcela inicial</dt><dd>${BRL(t.installment_initial)}</dd></div><div><dt>CET</dt><dd>${t.cet_month != null ? `${pct(t.cet_month)} a.m.` : '—'}</dd></div>
        </dl>
        <ul class="ct-auto-items">${o.items.map((l) => html`<li><strong>${l.code}</strong> ${BRL0(l.credit)} · entrada ${BRL0(l.down_payment)} · ${parcelText(l)} <small class="muted">· ${l.partner_name || 'manual'}${l.stale ? ' · desatualizada' : ''}</small></li>`)}</ul>
        <p class="small muted">${o.ranges.map((x) => `${x.from === x.to ? `mês ${x.from}` : `meses ${x.from} a ${x.to}`}: ${BRL(x.value)}`).join(' · ')}</p>
        <div class="ct-sum-actions">${pick ? html`<button type="button" class="btn small primary" data-opt-pick="${i}">Usar esta junção</button>` : html`<button type="button" class="btn small" data-opt-cart="${i}">Colocar no carrinho</button><button type="button" class="btn small primary" data-opt-see="${i}">Ver junção</button>`}</div>
      </article>`;
    })}</div>`;
}

/* ------------------------- Ranking ------------------------- */

const RANK_PAGE = 15;
const rankFoot = (n, total) => (total <= 5 ? '' : n < total ? `Role a lista para ver as ${total} cartas.` : `${total} cartas na lista.`);
const RANK_VALUE = {
  entry_pct: (l) => pct(l.entry_pct, 1), installment_rate: (l) => pct(l.installment_rate), cet_month: (l) => `${pct(l.cet_month)} a.m.`, balance_pct: (l) => pct(l.balance_pct, 1),
};
const rankRow = (l, pos, fieldName) => html`<li data-letter-row="${l.id}" tabindex="0" class="${pos <= 3 ? 'top' : ''}">
  <span class="ct-pos">${pos}</span>
  <div class="ct-rank-main"><strong>${l.administrator_name}</strong><small>${l.code} · ${BRL0(l.credit)} · entrada ${BRL0(l.down_payment)} · ${parcelText(l)}</small><small class="muted">${l.partner_name || 'manual'} · ${fmtDateTime(l.extracted_at)}</small></div>
  <span class="ct-rank-val">${RANK_VALUE[fieldName](l)}</span>
  <input type="checkbox" data-pick-letter="${l.id}" aria-label="Selecionar ${l.code} para a junção">
</li>`;

/** Cartão do Match Perfeito: a carta única que fecha os quatro critérios, com o valor de cada um. */
function matchCard(l, pos) {
  const crit = (label, value, extra = '') => html`<div><dt>${icon('confirmar', 12)} ${label}</dt><dd>${value}${extra ? html` <small>${extra}</small>` : ''}</dd></div>`;
  return html`<article class="ct-match-card" data-letter-row="${l.id}" tabindex="0" role="button" aria-label="Carta ${l.code}, ${pos}ª do Match Perfeito">
    <header><span class="ct-pos">${pos}</span><span class="ct-card-adm" title="${l.administrator_name}">${l.administrator_name}</span>${pickButton(l, { compact: true })}</header>
    <strong class="ct-card-credit">${BRL0(l.credit)}</strong>
    <span class="ct-card-line">Entrada ${BRL0(l.down_payment_base)}${l.commission_value ? html` <small class="muted">· ${BRL0(l.down_payment)} com a comissão</small>` : ''}</span>
    <span class="ct-card-line">${parcelText(l)}</span>
    <dl class="ct-match-crit">
      ${crit('Entrada', pct(l.entry_gross_pct, 1))}${crit('Taxa de parcela', pct(l.installment_rate))}${crit('CET', pct(l.cet_month), 'a.m.')}${crit('Prazo', l.term, 'meses')}
    </dl>
    <footer><small class="muted">${l.code} · ${l.partner_name || 'manual'}</small></footer>
  </article>`;
}

/** Topo do ranking: carrossel com as cartas que fecham todos os critérios. */
function matchBlock(m, segLabel) {
  const c = m.criteria;
  const rules = [`entrada abaixo de ${pctN(c.entry_pct)} (sem a comissão)`, `taxa de parcela abaixo de ${pctN(c.installment_rate)}`, `CET abaixo de ${pct(c.cet_month, 1)} ao mês`, `prazo acima de ${c.term} meses`];
  return html`<section class="ct-match card">
    <header><div><h2>${icon('avaliacao', 18)} Match Perfeito</h2><small class="muted">Uma carta só, boa em tudo ao mesmo tempo: ${rules.join(' · ')}.</small></div>
      ${m.total ? html`<div class="ct-match-nav"><span class="muted small">${m.total > m.rows.length ? `${m.rows.length} melhores de ${m.total}` : `${m.total} carta(s)`}</span><button type="button" class="icon-btn" data-match-go="-1" aria-label="Cartas anteriores">${icon('voltar', 16)}</button><button type="button" class="icon-btn" data-match-go="1" aria-label="Próximas cartas">${icon('avancar', 16)}</button></div>` : ''}</header>
    ${m.rows.length ? html`<div class="ct-match-track" data-match-track>${m.rows.map((l, i) => matchCard(l, i + 1))}</div>`
      : html`<p class="muted small">Nenhuma carta de ${segLabel.toLowerCase()} fecha os quatro critérios agora. Veja abaixo as melhores em cada característica.</p>`}
  </section>`;
}

async function rankingPage(view, cfg, params) {
  let segment = cfg.segments[params.segmento] ? params.segmento : 'imovel';
  let lists = {};
  let turn = 0;
  const ctx = { cfg, commission: () => getCommission(cfg), reload: () => load() };
  render(view, html`<div class="page wide ct-page">
    ${commissionRuler(cfg, ctx.commission())}
    <div class="page-head"><div><h1>Ranking das cotas</h1><p class="muted">No topo, o Match Perfeito. Embaixo, as melhores cartas em cada característica: as 5 primeiras de cada bloco e, rolando o bloco, as seguintes. A comissão da régua entra na entrada e no CET.</p></div></div>
    ${tabs(cfg, 'ranking')}
    <div class="ct-rank-bar">
      <div class="seg" role="group" aria-label="Segmento">${Object.entries(cfg.segments).map(([k, label]) => html`<button type="button" class="btn ${k === segment ? 'active' : ''}" data-rank-seg="${k}">${label}</button>`)}</div>
    </div>
    <div data-rank><div class="loading">Carregando…</div></div>
  </div>`);
  const page = $('.ct-page', view);
  const cartPanel = mountCart(page, ctx);

  /** Próximas cartas de um bloco (chamado quando a rolagem chega perto do fim). */
  const more = async (scroller) => {
    const st = lists[scroller.dataset.rankScroll];
    if (!st || st.busy || st.count >= st.total) return;
    st.busy = true;
    const mine = turn;
    const foot = $('[data-rank-foot]', scroller.parentElement);
    foot.textContent = 'Carregando mais…';
    try {
      const r = await get('/api/contempladas/ranking', { segmento: segment, comissao: ctx.commission(), lista: st.key, offset: st.count, limit: RANK_PAGE });
      if (mine !== turn) return;
      const list = r.lists[0];
      const tmp = document.createElement('ol');
      render(tmp, html`${list.rows.map((l, i) => rankRow(l, st.count + i + 1, st.field))}`);
      $('ol', scroller).append(...tmp.children);
      st.count += list.rows.length;
      st.total = list.rows.length ? list.total : st.count;
      foot.textContent = rankFoot(st.count, st.total);
      syncChecks(view);
    } catch (e) {
      foot.textContent = `Não deu para carregar mais: ${e.message}`;
    } finally {
      st.busy = false;
    }
  };

  async function load() {
    const box = $('[data-rank]', view);
    turn += 1;
    const mine = turn;
    let r;
    try {
      r = await get('/api/contempladas/ranking', { segmento: segment, comissao: ctx.commission(), limit: RANK_PAGE });
    } catch (e) {
      if (mine === turn) render(box, html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    if (mine !== turn) return;
    lists = Object.fromEntries(r.lists.map((l) => [l.key, { key: l.key, field: l.field, count: l.rows.length, total: l.total, busy: false }]));
    render(box, html`${matchBlock(r.match, cfg.segments[segment])}
      <p class="muted small ct-rank-note">${r.total} carta(s) disponível(is) de ${cfg.segments[segment].toLowerCase()} (sem as desatualizadas).${r.excluded ? html` <span class="warn-text" title="Dupla checagem dos valores: parcela única abaixo de R$ 50, parcela maior que o crédito, entrada abaixo de 1% do crédito, saldo devedor que não bate com parcela × prazo ou entrada + saldo abaixo do crédito">${r.excluded} com valores que não fecham ficaram de fora (erro do site).</span>` : ''}</p>
      <div class="ct-rank-grid">${r.lists.map((list) => html`<section class="ct-rank card">
        <header><h2>${list.title}</h2><small class="muted">${list.sub} · ${list.total} carta(s)</small></header>
        ${list.rows.length ? html`<div class="ct-rank-scroll" data-rank-scroll="${list.key}" tabindex="0" role="region" aria-label="${list.title}"><ol class="ct-rank-list">${list.rows.map((l, i) => rankRow(l, i + 1, list.field))}</ol></div>
          <p class="ct-rank-foot" data-rank-foot>${rankFoot(list.rows.length, list.total)}</p>` : empty('Sem cartas com este dado.')}
      </section>`)}</div>`);
    $$('[data-rank-scroll]', box).forEach((el) => el.addEventListener('scroll', () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 140) more(el);
    }, { passive: true }));
    const track = $('[data-match-track]', box);
    if (track) {
      const nav = () => $$('[data-match-go]', box).forEach((b) => (b.disabled = Number(b.dataset.matchGo) < 0 ? track.scrollLeft <= 4 : track.scrollLeft + track.clientWidth >= track.scrollWidth - 4));
      track.addEventListener('scroll', nav, { passive: true });
      nav();
    }
    syncChecks(view);
  }
  on(view, 'click', '[data-match-go]', (e, b) => {
    const track = $('[data-match-track]', view);
    track.scrollBy({ left: Number(b.dataset.matchGo) * Math.max(240, track.clientWidth * 0.85), behavior: 'smooth' });
  });
  on(view, 'click', '[data-rank-seg]', (e, b) => {
    segment = b.dataset.rankSeg;
    $$('[data-rank-seg]', view).forEach((x) => x.classList.toggle('active', x === b));
    history.replaceState(null, '', `#/contemplada/ranking?segmento=${segment}`);
    load();
  });
  on(view, 'click', '[data-letter-row]', (e, el) => {
    if (e.target.closest('[data-pick-letter], button')) return;
    openLetter(el.dataset.letterRow, ctx);
  });
  bindRuler(view, cfg, () => {
    load();
    cartPanel.redraw();
  });
  await load();
  return () => cartPanel.stop();
}

export { formData };
