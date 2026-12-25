// 11. Pós-venda: tela geral do time com o topo (Funil, NPS, Estratégia de lance, Inadimplência e Indicações) e uma aba
// para cada pilar: régua de onboarding em kanban, satisfação por pilares, estratégia de contemplação por cota,
// inadimplência por competência e coleta de indicações.
import { get, post } from '../api.js';
import { html, render, raw, $, on, fresh, selectOptions, opts, userItems, table, badge, fmtMoney, fmtNum, fmtDate, fmtDateTime, relTime, optLabel, can, modal, field, toast, toastError, empty, subnav, todayLocal } from '../ui.js';
import { icon } from '../icons.js';
import { bindDrawerLinks, openLeadDrawer } from '../drawer.js';
import { npsCategory, npsAnswersText, NPS_OPEN_LABELS, BID_TYPES, bidForm, bidHistoryList, bindAttachmentLinks, copyBox, pageUrl, bindCopy, fileToBase64 } from './record-tabs.js';
import { timelineList, bindTimeline, psBadge } from '../postsale-timeline.js';

const TABS = [
  ['funil', 'Funil (régua de onboarding)', 'kanban'],
  ['nps', 'NPS', 'avaliacao'],
  ['lances', 'Estratégia de lance', 'consorcio'],
  ['parcelas', 'Inadimplência', 'financeiro'],
  ['indicacoes', 'Indicações', 'usuarios'],
];
const tabHref = (k) => (k === 'funil' ? '#/posvenda' : `#/posvenda?aba=${k}`);
const pct = (v) => (v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const num1 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const monthLabel = (c) => (c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '—');

export async function show(view, { params = {} } = {}) {
  const tab = TABS.some(([k]) => k === params.aba) ? params.aba : 'funil';
  render(view, html`<div class="page wide ps-page">
    <div class="page-head"><div><h1>Pós-venda</h1><p class="muted">Visão geral do time: régua de onboarding e suporte, satisfação (NPS), estratégia de lance, inadimplência e indicações. Clique num indicador para abrir a aba.</p></div></div>
    <div class="ps-top" data-top>${TABS.map(([k, label, ic]) => html`<a class="ps-top-card ${k === tab ? 'active' : ''}" href="${tabHref(k)}"><span class="ps-top-title">${icon(ic, 16)} ${label.replace(/ \(.*\)/, '')}</span><span class="ps-top-value muted">…</span></a>`)}</div>
    ${subnav(TABS.map(([k, label]) => [tabHref(k), label, k]), tab)}
    <div id="tab"></div></div>`);
  loadTop($('[data-top]', view), tab);
  const box = fresh($('#tab', view));
  bindDrawerLinks(box);
  bindAttachmentLinks(box);
  bindMenus(box);
  if (tab === 'nps') return npsTab(box);
  if (tab === 'lances') return bidsTab(box);
  if (tab === 'parcelas') return delinquencyTab(box);
  if (tab === 'indicacoes') return referralsTab(box, params);
  return checklistTab(box);
}

/* ------------------------- Topo: os 5 indicadores do pós-venda ------------------------- */

async function loadTop(el, active) {
  let r;
  try {
    r = await get('/api/pos-venda/resumo');
  } catch {
    el.hidden = true;
    return;
  }
  const { funil: f, nps: n, lances: l, inadimplencia: i, indicacoes: x } = r;
  const npsKind = n.nps == null ? '' : n.nps >= 50 ? 'ok' : n.nps >= 0 ? 'warn' : 'danger';
  const card = (key, title, ic, value, cls, lines, alert = false) => html`<a class="ps-top-card ${key === active ? 'active' : ''} ${alert ? 'alert' : ''}" href="${tabHref(key)}">
      <span class="ps-top-title">${icon(ic, 16)} ${title}</span>
      <span class="ps-top-value ${cls}">${value}</span>
      <span class="ps-top-lines">${lines.filter(Boolean).map((t) => html`<span>${t}</span>`)}</span></a>`;
  render(el, html`
    ${card('funil', 'Funil', 'kanban', fmtNum(f.em_andamento), '', [`em andamento de ${f.clientes} cliente(s)`, f.atrasados ? html`<b class="danger-text">${f.atrasados} com etapa atrasada</b>` : 'nenhuma etapa atrasada', `${f.concluidos} com a régua concluída`], f.atrasados > 0)}
    ${card('nps', 'NPS', 'avaliacao', n.nps ?? '—', `${npsKind}-text`, [n.score != null ? `Score dos pilares: ${pct(n.score)}` : 'sem respostas nos últimos 12 meses', n.alertas ? html`<b class="danger-text">${n.alertas} alerta(s) sem tratativa</b>` : 'sem alertas pendentes', n.a_enviar ? `${n.a_enviar} pesquisa(s) a enviar` : null], n.alertas > 0)}
    ${card('lances', 'Estratégia de lance', 'consorcio', `${l.cotas - l.sem_estrategia}/${l.cotas}`, '', ['cotas com estratégia definida', l.sem_estrategia ? html`<b class="warn-text">${l.sem_estrategia} sem estratégia</b>` : 'todas com estratégia', `${l.com_recibo} com recibo anexado`], l.sem_estrategia > 0)}
    ${card('parcelas', 'Inadimplência', 'financeiro', fmtNum(i.em_atraso), i.em_atraso ? 'danger-text' : 'ok-text', [`cota(s) em atraso · ${fmtMoney(i.valor_em_atraso)}`, `${i.vence_7d} vencem em 7 dias`, i.aguardando_validacao ? html`<b class="warn-text">${i.aguardando_validacao} aguardando 2ª validação</b>` : null, i.adimplencia != null ? `Adimplência da competência: ${i.adimplencia}%` : null], i.em_atraso > 0)}
    ${card('indicacoes', 'Indicações', 'usuarios', fmtNum(x.indicacoes), '', ['indicações recebidas', `${x.aptos} cliente(s) aptos para indicar`, `${x.links_enviados} link(s) aguardando · ${x.respondidos} responderam`])}`);
}

/* ------------------------- Menu de ações (engrenagem) ------------------------- */

let menusBound = false;
let openMenu = null; // { pop, anchor, top } do menu aberto
/** Menu de ações da linha: abre por cima da tabela (posição fixa) e fecha ao clicar fora, rolar a página ou escolher uma ação. */
function bindMenus(root) {
  const closeAll = () => {
    document.querySelectorAll('.ps-menu .pop').forEach((p) => (p.hidden = true));
    openMenu = null;
  };
  on(root, 'click', '[data-menu]', (e, b) => {
    e.stopPropagation();
    const pop = b.parentElement.querySelector('.pop');
    const open = pop.hidden;
    closeAll();
    if (!open) return;
    pop.hidden = false;
    const r = b.getBoundingClientRect();
    const h = pop.offsetHeight;
    const w = pop.offsetWidth;
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
    pop.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
    openMenu = { pop, anchor: b, top: r.top, left: r.left };
    pop.querySelector('button')?.focus({ preventScroll: true });
  });
  on(root, 'click', '.ps-menu .pop button', () => closeAll());
  if (menusBound) return;
  menusBound = true;
  document.addEventListener('click', (e) => !e.target.closest('.ps-menu') && closeAll());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && openMenu && closeAll());
  // Fecha só quando a linha realmente saiu do lugar (rolagem de verdade), não com eventos de rolagem sem movimento
  window.addEventListener('scroll', () => {
    if (!openMenu) return;
    if (!openMenu.anchor.isConnected) return closeAll();
    const r = openMenu.anchor.getBoundingClientRect();
    if (Math.abs(r.top - openMenu.top) > 4 || Math.abs(r.left - openMenu.left) > 4) closeAll();
  }, true);
  window.addEventListener('resize', () => openMenu && closeAll());
}
const gear = (label, items) => html`<div class="menu-wrap ps-menu"><button type="button" class="icon" data-menu aria-label="${label}" title="Ações">${icon('configuracoes', 18)}</button><div class="pop" hidden>${items}</div></div>`;
const menuItem = (act, id, ic, label, extra = '') => html`<button type="button" class="${extra}" data-do="${act}" data-id="${id}">${icon(ic, 15)} ${label}</button>`;

/* ------------------------- Funil: régua de onboarding em kanban ------------------------- */

let ckSaved = { status: 'incompleto', view: 'funil' };
const salesCell = (c) => html`${c.sales.length ? c.sales.map((v) => html`<div><strong>${v.code}</strong> · ${fmtMoney(v.credit_value)}${v.quotas_count > 1 ? html` <small class="muted">${v.quotas_count} cotas</small>` : ''}</div>`) : html`<span class="muted small">${fmtMoney(c.credit_total)}</span>`}${c.without_strategy ? html`<small class="warn-text">${c.without_strategy} cota(s) sem estratégia de lance</small>` : ''}`;

async function checklistTab(box) {
  const manager = can.manage();
  const w = can.write();
  let data;
  const load = async () => {
    try {
      data = await get('/api/pos-venda', { ...ckSaved, view: undefined });
    } catch (e) {
      return toastError(e);
    }
    const cols = [...data.items.map((i) => ({ key: i.value, label: i.label, days: i.days, desc: i.desc })), { key: 'concluido', label: 'Régua concluída', days: null, desc: 'Todas as etapas feitas' }];
    const card = (c) => html`<article class="opp-card ps-card ${c.next_item?.status === 'atrasado' ? 'prio-alta' : ''}">
        <a class="title" href="#/clientes/${c.id}" data-drawer="${c.id}">${c.name}</a>
        <div class="small muted">${c.code} · ${c.postsale_name || 'sem responsável'}</div>
        <div class="small">${salesCell(c)}</div>
        ${c.next_item ? html`<div class="small">${psBadge(c.next_item.status)} ${c.next_item.due_at ? html`até ${fmtDate(c.next_item.due_at)}` : ''}</div>` : ''}
        <div class="small muted">${c.done}/${c.total} etapas · cliente há ${c.days_since_sale ?? '—'} dia(s)</div>
        ${w ? html`<button type="button" class="btn small" data-ck="${c.id}">Linha do tempo</button>` : ''}
      </article>`;
    render(box, html`
      <div class="ps-ruler">${data.items.map((i) => html`<span><strong>D+${i.days}</strong> ${i.label}${i.desc ? html`<small>${i.desc}</small>` : ''}</span>`)}</div>
      <form class="filters" data-f>
        <label class="grow">Buscar<input type="search" name="q" value="${ckSaved.q || ''}" placeholder="Cliente, código ou venda (VD-…)"></label>
        <label>Situação<select name="status">${selectOptions([{ value: 'incompleto', label: 'Em andamento' }, { value: 'atrasado', label: 'Com etapa atrasada' }, { value: 'completo', label: 'Régua concluída' }], ckSaved.status, { placeholder: 'Todos' })}</select></label>
        <label>Etapa atual<select name="item">${selectOptions(data.items.map((i) => ({ value: i.value, label: `D+${i.days} · ${i.label}` })), ckSaved.item, { placeholder: 'Qualquer' })}</select></label>
        ${manager ? html`<label>Responsável pós-venda<select name="postsale_owner_id">${selectOptions(userItems(), ckSaved.postsale_owner_id, { placeholder: 'Todos' })}</select></label>` : ''}
        <div class="seg small"><button type="button" class="btn small ${ckSaved.view !== 'lista' ? 'active' : ''}" data-view="funil">Kanban</button><button type="button" class="btn small ${ckSaved.view === 'lista' ? 'active' : ''}" data-view="lista">Lista</button></div>
      </form>
      ${ckSaved.view === 'lista'
        ? html`<section class="card">${table(
            [
              { label: 'Cliente', render: (c) => html`<a href="#/clientes/${c.id}" data-drawer="${c.id}"><strong>${c.name}</strong></a><br><small>${c.code} · cliente há ${c.days_since_sale ?? '—'} dia(s)</small>` },
              { label: 'Vendas', render: salesCell },
              {
                label: 'Responsável pós-venda',
                render: (c) => (manager ? html`<select data-owner="${c.id}" aria-label="Responsável pós-venda de ${c.name}">${selectOptions(userItems(), c.postsale_id, { placeholder: 'Especialista do cliente' })}</select>` : c.postsale_name || '—'),
              },
              {
                label: 'Etapa atual',
                render: (c) => html`<div class="ck-dots" title="${c.checklist.map((i) => `${i.done_at ? '✓' : '○'} D+${i.days} ${i.label}`).join('\n')}">${c.checklist.map((i) => html`<span class="dot ${i.status === 'feito' ? 'ok' : i.status === 'atrasado' ? 'danger' : 'muted'}"></span>`)} <strong>${c.done}/${c.total}</strong></div>
                  ${c.next_item ? html`<small>${c.next_item.label} · D+${c.next_item.days}</small> ${psBadge(c.next_item.status)}` : html`<small class="ok-text">Régua concluída</small>`}`,
              },
              { label: 'NPS', render: (c) => (c.nps_score != null ? html`${badge(`Nota ${c.nps_score}`, npsCategory(c.nps_score)[1])}<br><small>${fmtDate(c.nps_at)}</small>` : c.nps_pending ? badge('Aguardando resposta', 'warn') : html`<span class="muted small">sem pesquisa</span>`) },
              { label: '', render: (c) => html`${w ? html`<button class="btn small primary" data-ck="${c.id}">Linha do tempo</button> ` : ''}<a class="btn small ghost" href="#/clientes/${c.id}/posvenda">Ficha</a>` },
            ],
            data.rows,
            { emptyMsg: 'Nenhum cliente com esses filtros. O pós-venda começa quando a venda é confirmada.' },
          )}</section>`
        : html`<div class="kanban ps-kanban">${cols.filter((col) => col.key !== 'concluido' || ckSaved.status !== 'incompleto').map((col) => {
            const list = data.rows.filter((r) => r.stage === col.key);
            const late = list.filter((r) => r.next_item?.status === 'atrasado').length;
            return html`<section class="column ${col.key === 'concluido' ? 'kind-ganho' : ''}">
              <header><strong>${col.days != null ? html`<span class="muted">D+${col.days}</span> ` : ''}${col.label}</strong> <span class="count">${list.length}</span>
                ${col.desc ? html`<br><small class="muted">${col.desc}</small>` : ''}${late ? html`<br><small class="danger-text">${late} atrasado(s)</small>` : ''}</header>
              <div class="cards">${list.length ? list.map(card) : html`<p class="muted small">Ninguém nesta etapa.</p>`}</div></section>`;
          })}</div>`}
      <p class="hint">Régua a partir da confirmação da venda (cota alocada): ${data.items.map((i) => `D+${i.days} ${i.label.toLowerCase()}`).join(' · ')}. A tarefa de cada etapa entra na agenda do responsável pós-venda. As indicações só são pedidas com onboarding, estratégia e pesquisa concluídos e a satisfação acima do mínimo (aba Indicações). Os prazos ficam em Configurações › Geral.</p>`);
    const f = $('[data-f]', box);
    let t;
    const read = () => ({ ...Object.fromEntries(new FormData(f).entries()), view: ckSaved.view });
    f.addEventListener('input', (e) => {
      if (e.target.name !== 'q') return;
      clearTimeout(t);
      t = setTimeout(() => ((ckSaved = read()), load()), 300);
    });
    f.addEventListener('change', (e) => e.target.name !== 'q' && ((ckSaved = read()), load()));
    f.addEventListener('submit', (e) => e.preventDefault());
  };
  on(box, 'click', '[data-view]', (e, b) => {
    ckSaved = { ...ckSaved, view: b.dataset.view };
    load();
  });
  on(box, 'change', '[data-owner]', async (e, sel) => {
    try {
      await post(`/api/pos-venda/${sel.dataset.owner}/responsavel`, { user_id: sel.value || null });
      toast('Responsável pós-venda atualizado.');
    } catch (ex) {
      toastError(ex);
      load();
    }
  });
  on(box, 'click', '[data-ck]', async (e, b) => {
    const id = Number(b.dataset.ck);
    let c = data.rows.find((r) => r.id === id);
    let changed = false;
    await modal({
      title: `Pós-venda — ${c.name}`,
      wide: true,
      body: html`<p class="small muted">${c.sales.map((v) => `${v.code} · ${fmtMoney(v.credit_value)}`).join(' · ')}${c.postsale_name ? ` · responsável: ${c.postsale_name}` : ''}</p><div data-tl>${timelineList(c.checklist, { w })}</div>`,
      onMount(form) {
        bindTimeline(form, id, () => c.checklist, async () => {
          changed = true;
          const d2 = await get('/api/pos-venda', { q: c.code, status: '' });
          c = d2.rows.find((r) => r.id === id) || c;
          render($('[data-tl]', form), timelineList(c.checklist, { w }));
        });
      },
    });
    if (changed) load();
  });
  await load();
}

/* ------------------------- Satisfação (NPS por pilares) ------------------------- */

const EMAIL_STATUS = { enviado: ['E-mail enviado à direção', 'ok'], sem_smtp: ['E-mail não enviado: configure o SMTP', 'warn'], erro: ['Falha no e-mail', 'danger'], sem_destinatario: ['Sem destinatário para o e-mail', 'warn'] };
let npsSaved = { months: '12' };
async function npsTab(box) {
  const w = can.write();
  const manager = can.manage();
  let d;
  const load = async () => {
    try {
      d = await get('/api/pos-venda/nps', npsSaved);
    } catch (e) {
      return toastError(e);
    }
    const s = d.summary;
    const npsKind = s.nps == null ? '' : s.nps >= 50 ? 'ok' : s.nps >= 0 ? 'warn' : 'danger';
    const maxReason = Math.max(1, ...s.motivos.map((m) => m.n));
    const pillarLabel = Object.fromEntries(s.pilares.map((p) => [p.key, p.label]));
    render(box, html`
      <div class="kpis small">
        <div class="kpi"><div class="kpi-label">NPS (${d.months} meses)</div><div class="kpi-value ${npsKind}-text">${s.nps ?? '—'}</div><div class="kpi-sub">% promotores − % detratores</div></div>
        <div class="kpi"><div class="kpi-label">Score dos pilares</div><div class="kpi-value">${pct(s.score)}</div><div class="kpi-sub">média ponderada (1 a 5) × 20</div></div>
        <div class="kpi"><div class="kpi-label">Respondidas</div><div class="kpi-value">${s.respondidas} / ${s.enviadas}</div><div class="kpi-sub">${s.taxa_resposta != null ? `${s.taxa_resposta}% de resposta` : 'nenhuma enviada'}</div></div>
        <div class="kpi"><div class="kpi-label">Promotores · Neutros · Detratores</div><div class="kpi-value"><span class="ok-text">${s.promotores}</span> · <span class="warn-text">${s.neutros}</span> · <span class="danger-text">${s.detratores}</span></div></div>
        <div class="kpi ${s.sem_tratativa ? 'alert-kpi' : ''}"><div class="kpi-label">Alertas sem tratativa</div><div class="kpi-value">${s.sem_tratativa}</div><div class="kpi-sub">detrator ou pilar com nota até 3</div></div>
        <div class="kpi"><div class="kpi-label">Pesquisas a enviar</div><div class="kpi-value">${s.a_enviar}</div><div class="kpi-sub">1ª na régua e depois periódica</div></div>
      </div>
      <div class="cols">
        <section class="card"><h3>Pilares da satisfação</h3>
          <div class="pillar-list">${s.pilares.map((p) => html`<div class="pillar-row ${p.below ? 'below' : ''}">
            <div class="pillar-head"><strong>${p.label}</strong><span>${num1(p.avg)} <small class="muted">/ meta ${num1(p.goal)}</small></span></div>
            <div class="pillar-bar" role="img" aria-label="${p.label}: média ${num1(p.avg)}, meta ${num1(p.goal)}"><span style="width:${p.avg != null ? Math.round((p.avg / 5) * 100) : 0}%"></span><i style="left:${Math.round((p.goal / 5) * 100)}%"></i></div>
            ${p.below ? html`<small class="danger-text">Abaixo da meta · ${p.owner}: ${p.action}</small>` : html`<small class="muted">Peso ${Math.round(p.weight * 100)}% · ${p.n} resposta(s)</small>`}
          </div>`)}</div></section>
        <section class="card"><h3>Alertas</h3>${d.alerts.length
          ? html`<ul class="actions-list">${d.alerts.slice(0, 20).map((a) => html`<li class="lvl-${a.level}"><span class="dot"></span><span class="grow"><a href="#/clientes/${a.contact_id}" data-drawer="${a.contact_id}">${a.text}</a></span>
              ${w && ['detrator', 'pilar'].includes(a.kind) ? html`<button class="btn small" data-treat="${a.survey_id}">Registrar tratativa</button>` : ''}
              ${w && ['sem_pesquisa', 'periodica', 'expirada'].includes(a.kind) ? html`<button class="btn small" data-send="${a.contact_id}">Enviar pesquisa</button>` : ''}</li>`)}</ul>`
          : empty('Nenhum alerta. 👏')}
          <h4>Motivos de insatisfação</h4>${s.motivos.length
            ? html`<div class="reason-bars">${s.motivos.map((m) => html`<div class="reason-row short"><span>${m.label}</span><span class="bar"><span style="width:${Math.round((m.n / maxReason) * 100)}%"></span></span><strong>${m.n}</strong></div>`)}</div>`
            : html`<p class="muted small">Nenhum motivo registrado no período.</p>`}</section>
      </div>
      <section class="card"><h3>KPI por especialista</h3>${table(
        [
          { label: 'Especialista (pós-venda)', render: (r) => html`<strong>${r.name}</strong>` },
          { label: 'Respostas', render: (r) => r.respostas, cls: 'num' },
          { label: 'NPS', render: (r) => (r.nps == null ? '—' : html`<strong class="${r.nps >= 50 ? 'ok' : r.nps >= 0 ? 'warn' : 'danger'}-text">${r.nps}</strong>`), cls: 'num' },
          { label: 'Score dos pilares', render: (r) => pct(r.score), cls: 'num' },
          { label: 'Pilares abaixo da meta', render: (r) => { const b = r.pilares.filter((p) => p.below); return b.length ? html`${b.map((p) => html`<span class="chip-sm danger">${pillarLabel[p.key]} ${num1(p.avg)}</span> `)}` : html`<span class="ok-text small">Todos na meta</span>`; } },
          { label: 'Alertas abertos', render: (r) => (r.alertas ? badge(String(r.alertas), 'danger') : '0'), cls: 'num' },
        ],
        d.por_especialista,
        { emptyMsg: 'Nenhuma resposta no período.' },
      )}</section>
      <form class="filters" data-f>
        <label>Período<select name="months">${selectOptions([{ value: '3', label: 'Últimos 3 meses' }, { value: '6', label: 'Últimos 6 meses' }, { value: '12', label: 'Últimos 12 meses' }, { value: '24', label: 'Últimos 24 meses' }], npsSaved.months, { allowEmpty: false })}</select></label>
        <label>Situação<select name="status">${selectOptions([{ value: 'pendente', label: 'Aguardando resposta' }, { value: 'respondida', label: 'Respondida' }, { value: 'expirada', label: 'Expirada' }, { value: 'cancelada', label: 'Cancelada' }], npsSaved.status, { placeholder: 'Todas' })}</select></label>
        <label>Classificação<select name="category">${selectOptions([{ value: 'promotor', label: 'Promotores (9-10)' }, { value: 'neutro', label: 'Neutros (7-8)' }, { value: 'detrator', label: 'Detratores (0-6)' }], npsSaved.category, { placeholder: 'Todas' })}</select></label>
        ${manager ? html`<label>Responsável pós-venda<select name="postsale_owner_id">${selectOptions(userItems(), npsSaved.postsale_owner_id, { placeholder: 'Todos' })}</select></label>` : ''}
        <label class="check"><input type="checkbox" name="alert" value="1" ${npsSaved.alert === '1' ? 'checked' : ''}> Só com alerta</label>
        <label class="check"><input type="checkbox" name="treated" value="0" ${npsSaved.treated === '0' ? 'checked' : ''}> Só alertas sem tratativa</label>
      </form>
      <section class="card"><h3>Histórico das pesquisas</h3>${table(
        [
          { label: 'Pesquisa', render: (n) => html`<strong>${n.code}</strong><br><small>${fmtDate(n.created_at)} · ${n.created_by_name || '—'}</small>` },
          { label: 'Cliente', render: (n) => html`<a href="#/clientes/${n.contact_id}" data-drawer="${n.contact_id}">${n.contact_name}</a><br><small>${n.contact_code}${n.contract_code ? ` · ${n.contract_code}` : ''}</small>` },
          { label: 'Situação', render: (n) => html`${badge({ pendente: 'Aguardando', respondida: 'Respondida', expirada: 'Expirada', cancelada: 'Cancelada' }[n.status], { pendente: 'warn', respondida: 'ok', expirada: 'muted', cancelada: 'muted' }[n.status])}${n.first_access_at && n.status === 'pendente' ? html`<br><small>aberta ${relTime(n.first_access_at)}</small>` : ''}${n.alert && EMAIL_STATUS[n.alert_email_status] ? html`<br><small class="${EMAIL_STATUS[n.alert_email_status][1]}-text">${EMAIL_STATUS[n.alert_email_status][0]}</small>` : ''}` },
          { label: 'Nota', render: (n) => (n.score != null ? html`${badge(`${n.score} · ${npsCategory(n.score)[0]}`, npsCategory(n.score)[1])}${n.pillar_score != null ? html`<br>${badge(`Pilares ${pct(n.pillar_score)}`, n.alert ? 'danger' : 'info')}` : ''}<br><small>${fmtDateTime(n.answered_at)}</small>` : '—') },
          {
            label: 'Pilares e respostas',
            render: (n) => html`${n.dissatisfaction_reason ? html`<strong>${optLabel('motivo_insatisfacao', n.dissatisfaction_reason)}</strong><br>` : ''}${n.answers ? html`<small class="muted">${npsAnswersText(n.answers)}</small>` : ''}${n.open_answers ? Object.entries(n.open_answers).filter(([, v]) => v).map(([k, v]) => html`<br><small><strong>${NPS_OPEN_LABELS[k] || k}:</strong> <em>${v}</em></small>`) : ''}${n.comment ? html`<br><em class="small">"${n.comment}"</em>` : ''}${!n.comment && !n.dissatisfaction_reason && !n.answers && !n.open_answers ? '—' : ''}`,
          },
          {
            label: 'Tratativa',
            render: (n) => (n.treated_at
              ? html`<small>${n.treatment_notes}${n.treatment_feedback ? html`<br><strong>Retorno ao cliente:</strong> ${n.treatment_feedback}` : ''}<br><span class="muted">${fmtDateTime(n.treated_at)} · ${n.treated_by_name || '—'}</span></small>`
              : (n.alert || (n.category && n.category !== 'promotor')) && w ? html`<button class="btn small ${n.alert || n.category === 'detrator' ? 'primary' : ''}" data-treat="${n.id}">Registrar tratativa</button>` : '—'),
          },
        ],
        d.rows,
        { emptyMsg: 'Nenhuma pesquisa no período. Gere a pesquisa na ficha do cliente (aba Pós-venda) ou pelos alertas acima.' },
      )}</section>
      <p class="hint">A 1ª pesquisa sai na régua (Satisfação) e as seguintes a cada período configurado em Configurações › Geral. Detrator (0 a 6) ou pilar com nota até 3 gera alerta, tarefa de tratativa para o responsável e e-mail para a direção e o líder do time (o especialista não recebe o e-mail).</p>`);
    const f = $('[data-f]', box);
    f.addEventListener('change', () => ((npsSaved = Object.fromEntries(new FormData(f).entries())), load()));
  };
  on(box, 'click', '[data-treat]', async (e, b) => {
    const n = d.rows.find((r) => r.id === Number(b.dataset.treat)) || {};
    const ok = await modal({
      title: `Tratativa da pesquisa ${n.code || ''}`,
      body: html`${n.score != null ? html`<p>${n.contact_name}: nota <strong>${n.score}</strong>${n.pillar_score != null ? html` · pilares <strong>${pct(n.pillar_score)}</strong>` : ''}${n.comment ? html` — <em>"${n.comment}"</em>` : ''}</p>` : ''}
        ${n.alert_reasons?.length ? html`<ul class="small">${n.alert_reasons.map((r) => html`<li>${r.text}</li>`)}</ul>` : ''}
        ${field({ name: 'reason', label: 'Motivo da insatisfação', type: 'select', options: opts('motivo_insatisfacao'), value: n.dissatisfaction_reason, full: true })}
        ${field({ name: 'notes', label: 'O que foi feito (conversado e combinado com o cliente)', type: 'textarea', rows: 4, required: true, full: true })}
        ${field({ name: 'feedback', label: 'Retorno dado ao cliente (feedback)', type: 'textarea', rows: 2, full: true })}`,
      submitLabel: 'Registrar tratativa',
      onSubmit: (data) => post(`/api/pos-venda/nps/${b.dataset.treat}/tratativa`, data),
    });
    if (ok) {
      toast('Tratativa registrada.');
      load();
    }
  });
  on(box, 'click', '[data-send]', async (e, b) => {
    try {
      const r = await post(`/api/cadastros/${b.dataset.send}/nps`, {});
      await modal({ title: `Pesquisa ${r.code} gerada`, body: html`<p>Envie este link ao cliente:</p>${copyBox(pageUrl(`nps/${r.token}`))}`, onMount: (form) => bindCopy(form) });
      load();
    } catch (ex) {
      toastError(ex);
    }
  });
  await load();
}

/* ------------------------- Estratégia de contemplação por cota ------------------------- */

let bidSaved = {};
async function bidsTab(box) {
  const w = can.write();
  const manager = can.manage();
  let d;
  const load = async () => {
    try {
      d = await get('/api/pos-venda/lances', bidSaved);
    } catch (e) {
      return toastError(e);
    }
    const s = d.summary;
    render(box, html`
      <div class="kpis small">
        <div class="kpi"><div class="kpi-label">Cotas ativas</div><div class="kpi-value">${s.cartas}</div></div>
        <div class="kpi ${s.sem_estrategia ? 'alert-kpi' : ''}"><div class="kpi-label">Sem estratégia</div><div class="kpi-value">${s.sem_estrategia}</div></div>
        ${s.por_tipo.map((t) => html`<div class="kpi"><div class="kpi-label">${t.label}</div><div class="kpi-value">${t.n}</div></div>`)}
        <div class="kpi"><div class="kpi-label">Não vão ofertar</div><div class="kpi-value">${s.sem_lance}</div><div class="kpi-sub">aguardam sorteio</div></div>
        <div class="kpi"><div class="kpi-label">Com FGTS</div><div class="kpi-value">${s.com_fgts}</div></div>
        <div class="kpi"><div class="kpi-label">Com recibo</div><div class="kpi-value">${s.com_recibo}</div></div>
      </div>
      <form class="filters" data-f>
        <label class="grow">Buscar<input type="search" name="q" value="${bidSaved.q || ''}" placeholder="Cliente, código do cliente ou da cota (CT-…)"></label>
        <label>Situação<select name="situacao">${selectOptions([{ value: 'sem', label: 'Sem estratégia' }, { value: 'com', label: 'Com estratégia' }], bidSaved.situacao, { placeholder: 'Todas' })}</select></label>
        <label>Tipo de lance<select name="bid_type">${selectOptions(d.types, bidSaved.bid_type, { placeholder: 'Todos' })}</select></label>
        ${manager ? html`<label>Responsável pós-venda<select name="postsale_owner_id">${selectOptions(userItems(), bidSaved.postsale_owner_id, { placeholder: 'Todos' })}</select></label>` : ''}
        <label class="check"><input type="checkbox" name="fgts" value="1" ${bidSaved.fgts === '1' ? 'checked' : ''}> Só com FGTS</label>
      </form>
      <section class="card">${table(
        [
          { label: 'Identificação', render: (r) => html`<strong>${r.administrator || '—'}</strong> · ${optLabel('categoria_credito', r.category) || r.category || '—'}<br><small>Grupo ${r.group_code || '—'} · Cota ${r.quota_code || '—'} · ${r.code}</small>` },
          { label: 'Crédito', render: (r) => fmtMoney(r.credit_value), cls: 'num' },
          { label: 'Cliente', render: (r) => html`<a href="#/clientes/${r.contact_id}" data-drawer="${r.contact_id}">${r.contact_name}</a><br><small>${r.contact_code} · ${r.postsale_name || 'sem responsável'}</small>` },
          { label: 'Vai ofertar lance', render: (r) => (r.will_bid == null ? html`<span class="muted small">não cadastrada</span>` : r.will_bid ? badge('Sim', 'ok') : badge('Não', 'muted')) },
          { label: 'FGTS', render: (r) => (r.will_bid ? (r.use_fgts ? badge('Sim', 'info') : 'Não') : '—') },
          { label: 'Tipo de lance', render: (r) => (r.will_bid ? html`${BID_TYPES[r.bid_type] || '—'}${r.bid_pct != null ? html`<br><small>${pct(r.bid_pct)} do crédito</small>` : ''}` : '—') },
          { label: '% embutido', render: (r) => (r.embedded_pct != null ? pct(r.embedded_pct) : '—'), cls: 'num' },
          { label: 'Recibo', render: (r) => (r.attachment_id ? html`<button type="button" class="link small" data-att="${r.attachment_id}">📎 ${r.attachment_name || 'abrir'}</button>` : '—') },
          { label: 'Observação', render: (r) => (r.notes ? html`<small>${r.notes}</small>` : '—') },
          { label: 'Último registro', render: (r) => (r.updated_at ? html`${r.updated_by_name || '—'}<br><small>${fmtDateTime(r.updated_at)}</small>` : '—') },
          { label: '', render: (r) => html`<div class="row-actions">${r.changes ? html`<button class="btn small ghost" data-hist="${r.id}">Histórico (${r.changes})</button>` : ''}${w ? html`<button class="btn small ${r.will_bid == null ? 'primary' : ''}" data-bid="${r.id}">${r.will_bid == null ? 'Cadastrar' : 'Novo registro'}</button>` : ''}</div>` },
        ],
        d.rows,
        { emptyMsg: 'Nenhuma cota com esses filtros.' },
      )}</section>
      <p class="hint">Cada cota tem a sua estratégia de contemplação. Defina no onboarding e revise a cada assembleia (lance livre médio dos últimos meses, saldo de FGTS e capacidade de lance do cliente). Cada registro entra no histórico numerado (1, 2, 3…) com quem registrou, data, hora e o recibo anexado.</p>`);
    const f = $('[data-f]', box);
    let t;
    f.addEventListener('input', (e) => {
      if (e.target.name !== 'q') return;
      clearTimeout(t);
      t = setTimeout(() => ((bidSaved = Object.fromEntries(new FormData(f).entries())), load()), 300);
    });
    f.addEventListener('change', (e) => e.target.name !== 'q' && ((bidSaved = Object.fromEntries(new FormData(f).entries())), load()));
    f.addEventListener('submit', (e) => e.preventDefault());
  };
  on(box, 'click', '[data-bid]', async (e, b) => {
    const r = d.rows.find((x) => x.id === Number(b.dataset.bid));
    let history = null;
    if (r.changes) {
      try {
        history = (await get(`/api/pos-venda/lances/${r.id}/historico`)).history;
      } catch {}
    }
    if (await bidForm(r, r.will_bid == null ? {} : r, history)) load();
  });
  on(box, 'click', '[data-hist]', async (e, b) => {
    try {
      const h = await get(`/api/pos-venda/lances/${b.dataset.hist}/historico`);
      const k = h.contract;
      await modal({
        title: `Histórico da estratégia — ${k.code}`,
        wide: true,
        body: html`<p class="small muted">${k.contact_name} · ${k.administrator || '—'} · ${k.category_label || '—'} · grupo ${k.group_code || '—'} · cota ${k.quota_code || '—'} · ${fmtMoney(k.credit_value)}</p>${h.history.length ? bidHistoryList(h.history, { open: true }) : empty('Sem registros.')}`,
        onMount: (form) => bindAttachmentLinks(form),
      });
    } catch (ex) {
      toastError(ex);
    }
  });
  await load();
}

/* ------------------------- Inadimplência ------------------------- */

const DEL_KIND = { pago: 'ok', aguardando_validacao: 'info', em_atraso: 'danger', vence_hoje: 'warn', a_vencer: '', sem_vencimento: 'muted' };
let delSaved = {};
const waLink = (phone, text = '') => {
  let n = String(phone || '').replace(/\D/g, '');
  if (!n) return null;
  if (n.length <= 11) n = `55${n}`;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};

async function delinquencyTab(box) {
  const w = can.write();
  const manager = can.manage();
  let d;
  const load = async () => {
    try {
      d = await get('/api/pos-venda/parcelas', delSaved);
    } catch (e) {
      return toastError(e);
    }
    const s = d.summary;
    const menu = (r) => gear(`Ações da cota ${r.code}`, html`
      ${w && !['pago', 'aguardando_validacao'].includes(r.status) ? menuItem('baixa', r.id, 'confirmar', 'Registrar baixa') : ''}
      ${w && r.late_before.length && ['pago', 'aguardando_validacao'].includes(r.status) ? menuItem('baixa', r.id, 'confirmar', 'Registrar baixa (competência anterior)') : ''}
      ${w && r.status === 'aguardando_validacao' ? menuItem('validacao', r.id, 'confirmar', 'Validar baixa (2ª conferência)') : ''}
      ${w ? menuItem('comprovante', r.id, 'anexo', 'Anexar comprovante') : ''}
      ${w ? menuItem('contato', r.id, 'telefone', 'Registro de contato') : ''}
      ${w ? menuItem('observacao', r.id, 'caneta', 'Observação') : ''}
      ${w ? menuItem('meio_pagamento', r.id, 'financeiro', 'Meio de pagamento') : ''}
      ${menuItem('historico', r.id, 'historico', 'Histórico')}
      ${manager && r.record ? menuItem('reabertura', r.id, 'voltar', 'Desfazer baixa', 'danger') : ''}`);
    render(box, html`
      <div class="kpis small">
        <div class="kpi"><div class="kpi-label">Cotas ativas</div><div class="kpi-value">${s.cotas}</div><div class="kpi-sub">competência ${monthLabel(d.competence)}</div></div>
        <div class="kpi ${s.em_atraso ? 'alert-kpi' : ''}"><div class="kpi-label">Cotas em atraso</div><div class="kpi-value">${s.em_atraso}</div><div class="kpi-sub">${s.parcelas_em_atraso} parcela(s) · ${fmtMoney(s.valor_em_atraso)}</div></div>
        <div class="kpi"><div class="kpi-label">Vencem em 7 dias</div><div class="kpi-value">${s.vence_7d}</div></div>
        <div class="kpi ${s.aguardando_validacao ? 'warn-kpi' : ''}"><div class="kpi-label">Aguardando 2ª validação</div><div class="kpi-value">${s.aguardando_validacao}</div><div class="kpi-sub">baixa sem comprovante</div></div>
        <div class="kpi"><div class="kpi-label">Pagas na competência</div><div class="kpi-value">${s.pagas}</div><div class="kpi-sub">adimplência ${s.adimplencia != null ? `${s.adimplencia}%` : '—'}</div></div>
      </div>
      <form class="filters" data-f>
        <label>Competência<input type="month" name="competence" value="${d.competence}"></label>
        <label class="grow">Buscar<input type="search" name="q" value="${delSaved.q || ''}" placeholder="Cliente, código, cota ou grupo"></label>
        <label>Vencimentos próximos<select name="due_in">${selectOptions([{ value: '3', label: 'Próximos 3 dias' }, { value: '7', label: 'Próximos 7 dias' }, { value: '15', label: 'Próximos 15 dias' }, { value: '30', label: 'Próximos 30 dias' }], delSaved.due_in, { placeholder: 'Todos' })}</select></label>
        <label>Status<select name="status">${selectOptions([{ value: 'em_atraso', label: 'Inadimplentes (em atraso)' }, { value: 'pendente', label: 'Não pagas' }, ...d.options.statuses.filter((o) => o.value !== 'em_atraso')], delSaved.status, { placeholder: 'Todos' })}</select></label>
        <label>Meio de pagamento<select name="pay_method">${selectOptions(d.options.pay_methods, delSaved.pay_method, { placeholder: 'Todos' })}</select></label>
        <label>Administradora<select name="administrator">${selectOptions(d.administrators.map((a) => ({ value: a, label: a })), delSaved.administrator, { placeholder: 'Todas' })}</select></label>
        ${manager ? html`<label>Responsável pós-venda<select name="postsale_owner_id">${selectOptions(userItems(), delSaved.postsale_owner_id, { placeholder: 'Todos' })}</select></label>` : ''}
        <label>Parcela de (R$)<input type="number" name="installment_min" min="0" step="0.01" value="${delSaved.installment_min || ''}" class="num-sm"></label>
        <label>até<input type="number" name="installment_max" min="0" step="0.01" value="${delSaved.installment_max || ''}" class="num-sm"></label>
        <label>Crédito de (R$)<input type="number" name="credit_min" min="0" step="1000" value="${delSaved.credit_min || ''}" class="num-sm"></label>
        <label>até<input type="number" name="credit_max" min="0" step="1000" value="${delSaved.credit_max || ''}" class="num-sm"></label>
      </form>
      <section class="card">${table(
        [
          { label: 'Cliente', render: (r) => html`<a href="#/clientes/${r.contact_id}" data-drawer="${r.contact_id}"><strong>${r.contact_name}</strong></a><br><small>${r.contact_code} · ${r.postsale_name || 'sem responsável'}</small>` },
          { label: 'Administradora', render: (r) => r.administrator || '—' },
          { label: 'Segmento', render: (r) => r.category_label || '—' },
          { label: 'Grupo / cota', render: (r) => html`${r.group_code || '—'} / ${r.quota_code || '—'}<br><small class="muted">${r.code}</small>` },
          { label: 'Crédito', render: (r) => fmtMoney(r.credit_value), cls: 'num' },
          { label: 'Meio de pagamento', render: (r) => r.pay_label || html`<span class="muted small">não informado</span>` },
          {
            label: 'Status',
            render: (r) => html`${badge(r.status_label, DEL_KIND[r.status])}${r.status === 'em_atraso' ? html`<br><small class="danger-text">${r.days_late} dia(s) de atraso</small>` : ''}${r.late_before.length ? html`<br><small class="danger-text">+${r.late_before.length} competência(s) anterior(es) em aberto</small>` : ''}${r.last_contact_at ? html`<br><small class="muted">último contato ${relTime(r.last_contact_at)}</small>` : ''}`,
          },
          { label: 'Meses ativos', render: (r) => r.active_months ?? '—', cls: 'num' },
          { label: 'Competência', render: () => monthLabel(d.competence) },
          { label: 'Vencimento', render: (r) => (r.due_date ? fmtDate(r.due_date) : html`<span class="muted small">sem dia base</span>`) },
          { label: 'Valor da parcela', render: (r) => fmtMoney(r.installment), cls: 'num' },
          { label: '', render: menu },
        ],
        d.rows,
        { emptyMsg: 'Nenhuma cota com esses filtros. Cadastre o dia de vencimento e o valor da parcela em Produtos contratados (ficha do cliente).' },
      )}</section>
      <p class="hint">A baixa com comprovante vale na hora; sem comprovante, outra pessoa do time precisa validar (dupla validação). A parcela paga aqui também baixa o lançamento da mesma competência no Financeiro do cliente. O vencimento usa o dia base da cota (ou o dia da 1ª parcela) e os meses ativos contam desde a adesão.</p>`);
    const f = $('[data-f]', box);
    let t;
    f.addEventListener('input', (e) => {
      if (!['q', 'installment_min', 'installment_max', 'credit_min', 'credit_max'].includes(e.target.name)) return;
      clearTimeout(t);
      t = setTimeout(() => ((delSaved = Object.fromEntries(new FormData(f).entries())), load()), 400);
    });
    f.addEventListener('change', (e) => !['q', 'installment_min', 'installment_max', 'credit_min', 'credit_max'].includes(e.target.name) && ((delSaved = Object.fromEntries(new FormData(f).entries())), load()));
    f.addEventListener('submit', (e) => e.preventDefault());
  };
  const act = (r, body) => post(`/api/pos-venda/parcelas/${r.id}/acao`, body);
  // Competências que podem receber baixa: as anteriores em aberto e a escolhida (quando não paga)
  const openComps = (r) => [...r.late_before.map((x) => x.competence), ...(['pago', 'aguardando_validacao'].includes(r.status) ? [] : [d.competence])];
  const compSelect = (list, value) => field({ name: 'competence', label: 'Competência', type: 'select', options: list.map((c) => ({ value: c, label: monthLabel(c) })), value, allowEmpty: false });
  const receiptOf = async (form) => {
    const file = form.receipt?.files?.[0];
    if (!file) return null;
    if (file.size > 8 * 1024 * 1024) throw new Error('O comprovante deve ter até 8 MB.');
    return { filename: file.name, mime: file.type, content_base64: await fileToBase64(file) };
  };
  const head = (r) => html`<p class="small muted">${r.contact_name} · ${r.administrator || '—'} · grupo ${r.group_code || '—'} · cota ${r.quota_code || '—'} · parcela ${fmtMoney(r.installment)}${r.due_date ? ` · vence dia ${r.due_date.slice(8, 10)}` : ''}</p>`;
  on(box, 'click', '[data-do]', async (e, b) => {
    const r = d.rows.find((x) => x.id === Number(b.dataset.id));
    if (!r) return;
    const kind = b.dataset.do;
    let ok = false;
    try {
      if (kind === 'baixa') {
        const comps = openComps(r);
        ok = await modal({
          title: `Registrar baixa — ${r.code}`,
          body: html`${head(r)}<div class="grid">
            ${compSelect(comps, comps.includes(d.competence) ? d.competence : comps[0])}
            ${field({ name: 'paid_at', label: 'Data do pagamento', type: 'date', value: todayLocal(), required: true })}
            ${field({ name: 'amount', label: 'Valor pago', type: 'money', value: r.installment })}
            <div class="field full"><label>Comprovante (PDF ou imagem)</label><input type="file" name="receipt" accept="application/pdf,image/*"><small>Com comprovante, a baixa vale na hora. Sem comprovante, outra pessoa do time precisa validar (dupla validação).</small></div>
            ${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 2, full: true })}</div>`,
          submitLabel: 'Registrar baixa',
          async onSubmit(data, form) {
            const receipt = await receiptOf(form);
            const res = await act(r, { action: 'baixa', competence: data.competence, paid_at: data.paid_at, amount: data.amount, notes: data.notes, receipt });
            toast(res.status === 'pago' ? 'Baixa registrada: parcela paga.' : 'Baixa registrada: aguardando a 2ª validação do time.');
            return true;
          },
        });
      } else if (kind === 'validacao') {
        const rec = r.record || {};
        ok = await modal({
          title: `Validar baixa — ${r.code}`,
          body: html`${head(r)}<p>Baixa da competência <strong>${monthLabel(d.competence)}</strong> registrada ${rec.first_at ? `em ${fmtDateTime(rec.first_at)}` : ''} sem comprovante${rec.paid_at ? `, pagamento informado em ${fmtDate(rec.paid_at)}` : ''}${rec.amount ? ` (${fmtMoney(rec.amount)})` : ''}.</p>
            <p class="small">Confira o pagamento no extrato ou no portal da administradora antes de validar. A validação precisa ser feita por outra pessoa do time.</p>
            ${field({ name: 'notes', label: 'Observação da conferência', type: 'textarea', rows: 2, full: true })}`,
          submitLabel: 'Validar: parcela paga',
          async onSubmit(data) {
            await act(r, { action: 'validacao', competence: d.competence, notes: data.notes });
            toast('Baixa validada: parcela paga.');
            return true;
          },
        });
      } else if (kind === 'comprovante') {
        const comps = [...new Set([d.competence, ...r.late_before.map((x) => x.competence)])];
        ok = await modal({
          title: `Anexar comprovante — ${r.code}`,
          body: html`${head(r)}<div class="grid">${compSelect(comps, d.competence)}
            <div class="field full"><label>Comprovante (PDF ou imagem) <span class="req">*</span></label><input type="file" name="receipt" accept="application/pdf,image/*" required></div>
            ${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 2, full: true })}</div>
            <p class="hint">Se a baixa desta competência estiver aguardando validação, o comprovante confirma o pagamento.</p>`,
          submitLabel: 'Anexar',
          async onSubmit(data, form) {
            const receipt = await receiptOf(form);
            if (!receipt) throw new Error('Escolha o arquivo do comprovante.');
            await act(r, { action: 'comprovante', competence: data.competence, notes: data.notes, receipt });
            toast('Comprovante anexado.');
            return true;
          },
        });
      } else if (kind === 'contato') {
        const phone = r.whatsapp || r.phone1;
        const wa = waLink(r.whatsapp || r.phone1, `Olá, ${String(r.contact_name).split(' ')[0]}! Tudo bem? Aqui é do pós-venda. Passando para lembrar da parcela da sua cota ${r.quota_code || ''} do grupo ${r.group_code || ''}${r.due_date ? `, com vencimento em ${fmtDate(r.due_date)}` : ''}. Qualquer dúvida, estou à disposição.`);
        ok = await modal({
          title: `Registro de contato — ${r.code}`,
          body: html`${head(r)}
            <div class="inline-actions">${wa ? html`<a class="btn small" href="${wa}" target="_blank" rel="noopener">${icon('whatsapp', 15)} Abrir WhatsApp</a>` : ''}${phone ? html`<a class="btn small ghost" href="tel:${String(phone).replace(/\D/g, '')}">${icon('telefone', 15)} Ligar</a>` : ''}${r.email ? html`<a class="btn small ghost" href="mailto:${r.email}">${icon('email', 15)} E-mail</a>` : ''}</div>
            <fieldset class="field full"><legend>Meio de contato <span class="req">*</span></legend><div class="radio-row">${d.options.channels.map((c, i) => html`<label class="radio-pill"><input type="radio" name="channel" value="${c.value}" ${i === 0 ? raw('checked') : ''}> ${c.label}</label>`)}</div></fieldset>
            ${field({ name: 'notes', label: 'O que foi falado e combinado', type: 'textarea', rows: 3, required: true, full: true })}`,
          submitLabel: 'Registrar contato',
          async onSubmit(data) {
            await act(r, { action: 'contato', competence: d.competence, channel: data.channel, notes: data.notes });
            toast('Contato registrado.');
            return true;
          },
        });
      } else if (kind === 'observacao') {
        ok = await modal({
          title: `Observação — ${r.code}`,
          body: html`${head(r)}${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 3, required: true, full: true })}`,
          async onSubmit(data) {
            await act(r, { action: 'observacao', competence: d.competence, notes: data.notes });
            toast('Observação registrada.');
            return true;
          },
        });
      } else if (kind === 'meio_pagamento') {
        ok = await modal({
          title: `Meio de pagamento — ${r.code}`,
          body: html`${head(r)}${field({ name: 'pay_method', label: 'Meio de pagamento das parcelas', type: 'select', options: d.options.pay_methods, value: r.payment_method || r.pay_method, full: true })}
            ${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 2, full: true })}`,
          async onSubmit(data) {
            await act(r, { action: 'meio_pagamento', competence: d.competence, pay_method: data.pay_method, notes: data.notes });
            toast('Meio de pagamento atualizado.');
            return true;
          },
        });
      } else if (kind === 'reabertura') {
        ok = await modal({
          title: `Desfazer baixa — ${r.code}`,
          body: html`${head(r)}<p>A baixa da competência <strong>${monthLabel(d.competence)}</strong> será desfeita. O registro fica no histórico.</p>${field({ name: 'notes', label: 'Motivo', type: 'textarea', rows: 2, required: true, full: true })}`,
          submitLabel: 'Desfazer baixa',
          danger: true,
          async onSubmit(data) {
            await act(r, { action: 'reabertura', competence: d.competence, notes: data.notes });
            toast('Baixa desfeita.');
            return true;
          },
        });
      } else if (kind === 'historico') {
        const h = await get(`/api/pos-venda/parcelas/${r.id}/historico`);
        const STATUS = { pago: ['Pago', 'ok'], aguardando_validacao: ['Aguardando 2ª validação', 'info'] };
        await modal({
          title: `Histórico da cota ${h.contract.code}`,
          wide: true,
          body: html`${head(r)}
            <h4>Baixas por competência</h4>${table(
              [
                { label: 'Competência', render: (x) => monthLabel(x.competence) },
                { label: 'Situação', render: (x) => badge(...(STATUS[x.status] || [x.status, ''])) },
                { label: 'Pagamento', render: (x) => html`${fmtDate(x.paid_at)}${x.amount ? html`<br><small>${fmtMoney(x.amount)}</small>` : ''}` },
                { label: 'Baixa registrada por', render: (x) => html`${x.first_by_name || '—'}<br><small>${fmtDateTime(x.first_at)}</small>` },
                { label: 'Data da confirmação · conferido por', render: (x) => (x.validated_at ? html`${fmtDateTime(x.validated_at)}<br><small>${x.validated_by_name || '—'}</small>` : html`<span class="warn-text small">aguardando</span>`) },
                { label: 'Comprovante', render: (x) => (x.attachment_id ? html`<button type="button" class="link small" data-att="${x.attachment_id}">📎 ${x.attachment_name || 'abrir'}</button>` : '—') },
                { label: 'Observação', render: (x) => (x.notes ? html`<small>${x.notes}</small>` : '—') },
              ],
              h.records,
              { emptyMsg: 'Nenhuma baixa registrada.' },
            )}
            <h4>Registros</h4>${h.events.length ? html`<ul class="timeline-list">${h.events.map((ev) => html`<li><strong>${ev.kind_label}</strong>${ev.channel_label ? ` · ${ev.channel_label}` : ''} · ${monthLabel(ev.competence)}
              <br><small class="muted">${fmtDateTime(ev.created_at)} · ${ev.user_name || '—'}</small>${ev.notes ? html`<br><small>${ev.notes}</small>` : ''}${ev.attachment_id ? html`<br><button type="button" class="link small" data-att="${ev.attachment_id}">📎 ${ev.attachment_name || 'anexo'}</button>` : ''}</li>`)}</ul>` : empty('Nenhum registro ainda.')}`,
          onMount: (form) => bindAttachmentLinks(form),
        });
      }
    } catch (ex) {
      toastError(ex);
    }
    if (ok) load();
  });
  await load();
}

/* ------------------------- Indicações ------------------------- */

const DOTS = { verde: ['Concluída', 'dot-green'], amarela: ['Em andamento', 'dot-yellow'], sem: ['Não realizada', 'dot-none'] };
const REF_KIND = { nao_iniciada: 'muted', link_enviado: 'info', respondido: 'ok', sem_retorno: 'warn', concluida: 'ok' };
const dot = (v) => html`<span class="cdot ${DOTS[v]?.[1] || 'dot-none'}" title="${DOTS[v]?.[0] || ''}" aria-label="${DOTS[v]?.[0] || ''}"></span>`;
let refSaved = {};

async function referralsTab(box, params = {}) {
  const w = can.write();
  const manager = can.manage();
  let d;
  const load = async () => {
    try {
      d = await get('/api/pos-venda/indicacoes', refSaved);
    } catch (e) {
      return toastError(e);
    }
    const s = d.summary;
    const menu = (r) => gear(`Opções de ${r.name}`, html`
      ${w && r.apto ? menuItem('link', r.id, 'whatsapp', r.link_active ? 'Reenviar link pelo WhatsApp' : 'Enviar link pelo WhatsApp') : ''}
      ${w && !r.apto && manager ? menuItem('liberar', r.id, 'whatsapp', 'Liberar coleta antes da régua') : ''}
      ${w ? menuItem('status', r.id, 'bandeira', 'Alterar status da coleta') : ''}
      ${menuItem('ver', r.id, 'usuarios', `Ver indicações recebidas (${r.received})`)}
      ${menuItem('ficha', r.id, 'clientes', 'Abrir pós-venda do cliente')}`);
    render(box, html`
      <div class="kpis small">
        <div class="kpi"><div class="kpi-label">Clientes no pós-venda</div><div class="kpi-value">${s.clientes}</div></div>
        <div class="kpi"><div class="kpi-label">Aptos para indicar</div><div class="kpi-value ok-text">${s.aptos}</div><div class="kpi-sub">régua em dia e satisfação no mínimo</div></div>
        <div class="kpi"><div class="kpi-label">Links enviados</div><div class="kpi-value">${s.links_enviados}</div><div class="kpi-sub">aguardando o cliente</div></div>
        <div class="kpi"><div class="kpi-label">Responderam</div><div class="kpi-value">${s.respondidos}</div></div>
        <div class="kpi"><div class="kpi-label">Indicações recebidas</div><div class="kpi-value">${s.indicacoes}</div></div>
      </div>
      <p class="dot-legend small">${Object.values(DOTS).map(([label, cls]) => html`<span><i class="cdot ${cls}"></i> ${label}</span>`)} <span class="muted">· Apto: onboarding, estratégia e pesquisa concluídos, NPS ${d.rule.minNps}+ e score dos pilares ${d.rule.minScore}%+</span></p>
      <form class="filters" data-f>
        <label class="grow">Buscar<input type="search" name="q" value="${refSaved.q || ''}" placeholder="Cliente ou código"></label>
        <label>Apto<select name="apto">${selectOptions([{ value: '1', label: 'Aptos' }, { value: '0', label: 'Não aptos' }], refSaved.apto, { placeholder: 'Todos' })}</select></label>
        <label>Status da coleta<select name="status">${selectOptions(d.statuses, refSaved.status, { placeholder: 'Todos' })}</select></label>
        ${['onboarding', 'estrategia', 'pesquisa'].map((k) => html`<label>${{ onboarding: 'Onboarding', estrategia: 'Estratégia', pesquisa: 'Pesquisa' }[k]}<select name="${k}">${selectOptions(Object.entries(DOTS).map(([value, [label]]) => ({ value, label })), refSaved[k], { placeholder: 'Todos' })}</select></label>`)}
        ${manager ? html`<label>Responsável pós-venda<select name="postsale_owner_id">${selectOptions(userItems(), refSaved.postsale_owner_id, { placeholder: 'Todos' })}</select></label>` : ''}
      </form>
      <section class="card">${table(
        [
          { label: 'Cliente', render: (r) => html`<a href="#/clientes/${r.id}" data-drawer="${r.id}"><strong>${r.name}</strong></a><br><small>${r.code} · ${r.postsale_name || 'sem responsável'}${r.segment ? ` · ${optLabel('categoria_credito', r.segment) || r.segment}` : ''}</small>` },
          { label: 'Onboarding', render: (r) => dot(r.dots.onboarding), cls: 'center' },
          { label: 'Estratégia', render: (r) => dot(r.dots.estrategia), cls: 'center' },
          { label: 'Pesquisa', render: (r) => dot(r.dots.pesquisa), cls: 'center' },
          { label: 'Satisfação', render: (r) => (r.nps_score != null ? html`${badge(`NPS ${r.nps_score}`, npsCategory(r.nps_score)[1])}${r.pillar_score != null ? html`<br><small>${pct(r.pillar_score)} nos pilares</small>` : ''}` : html`<span class="muted small">sem resposta</span>`) },
          { label: 'Apto', render: (r) => (r.apto ? badge('Apto', 'ok') : html`${badge('Não apto', 'muted')}<br><small class="muted">${r.motivo}</small>`) },
          { label: 'Status da coleta', render: (r) => html`${badge(r.status_label, REF_KIND[r.status])}${r.status_at ? html`<br><small class="muted">${fmtDate(r.status_at)}</small>` : ''}${r.link_sent_at && r.status === 'link_enviado' ? html`<br><small class="muted">link ${r.link_active ? 'ativo' : 'expirado'}</small>` : ''}` },
          { label: 'Indicações', render: (r) => (r.received ? html`<button type="button" class="link" data-do="ver" data-id="${r.id}"><strong>${r.received}</strong></button>` : '0'), cls: 'num' },
          { label: '', render: menu },
        ],
        d.rows,
        { emptyMsg: 'Nenhum cliente com esses filtros.' },
      )}</section>
      <p class="hint">A coleta é feita exclusivamente pelo WhatsApp: o link abre uma página onde o cliente cadastra várias indicações (nome, telefone, e-mail, grau de proximidade, de onde conhece, aviso prévio e melhor forma de contato). As indicações recebidas entram na aba Recomendações do cliente e geram uma tarefa para o responsável cadastrá-las no pipeline.</p>`);
    const f = $('[data-f]', box);
    let t;
    f.addEventListener('input', (e) => {
      if (e.target.name !== 'q') return;
      clearTimeout(t);
      t = setTimeout(() => ((refSaved = Object.fromEntries(new FormData(f).entries())), load()), 300);
    });
    f.addEventListener('change', (e) => e.target.name !== 'q' && ((refSaved = Object.fromEntries(new FormData(f).entries())), load()));
    f.addEventListener('submit', (e) => e.preventDefault());
  };
  /** Gera o link e mostra a mensagem do WhatsApp com o nome do cliente (editável) e o botão para abrir o WhatsApp. */
  const sendLink = async (r, extra = {}) => {
    const res = await post(`/api/pos-venda/indicacoes/${r.id}/link`, extra);
    const url = pageUrl(res.path);
    const msg = res.message.replace('{link}', url);
    await modal({
      title: `Link de indicações — ${r.name}`,
      body: html`<p class="small">Envie pelo WhatsApp do cliente. A mensagem pode ser ajustada antes de enviar.</p>
        ${field({ name: 'msg', label: 'Mensagem', type: 'textarea', rows: 9, value: msg, full: true })}
        ${copyBox(url)}
        <div class="inline-actions">${res.whatsapp ? html`<a class="btn primary" data-wa href="${waLink(res.whatsapp, msg)}" target="_blank" rel="noopener">${icon('whatsapp', 16)} Abrir no WhatsApp</a>` : html`<span class="warn-text small">Cliente sem WhatsApp no cadastro: copie a mensagem.</span>`}
          <button type="button" class="btn ghost" data-copy-msg>${icon('copiar', 15)} Copiar mensagem</button></div>`,
      onMount(form) {
        bindCopy(form);
        const ta = form.msg;
        const a = $('[data-wa]', form);
        ta.addEventListener('input', () => a && (a.href = waLink(res.whatsapp, ta.value)));
        $('[data-copy-msg]', form).addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(ta.value);
            toast('Mensagem copiada.');
          } catch {
            ta.select();
          }
        });
      },
    });
  };
  on(box, 'click', '[data-do]', async (e, b) => {
    const r = d.rows.find((x) => x.id === Number(b.dataset.id));
    if (!r) return;
    const kind = b.dataset.do;
    try {
      if (kind === 'link') {
        await sendLink(r);
        load();
      } else if (kind === 'liberar') {
        let reason = null;
        const ok = await modal({
          title: `Liberar coleta antes da régua — ${r.name}`,
          body: html`<p>${r.motivo}.</p>${field({ name: 'reason', label: 'Justificativa', type: 'textarea', rows: 2, required: true, full: true })}`,
          submitLabel: 'Liberar e gerar o link',
          onSubmit: (data) => ((reason = data.reason), true),
        });
        if (ok) {
          await sendLink(r, { force: true, reason });
          load();
        }
      } else if (kind === 'status') {
        const ok = await modal({
          title: `Status da coleta — ${r.name}`,
          body: html`${field({ name: 'status', label: 'Status', type: 'select', options: d.statuses, value: r.status, allowEmpty: false, full: true })}${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 2, full: true })}
            <p class="hint">"Concluída" marca a etapa Indicações da régua do cliente.</p>`,
          onSubmit: (data) => post(`/api/pos-venda/indicacoes/${r.id}/status`, data),
        });
        if (ok) {
          toast('Status da coleta atualizado.');
          load();
        }
      } else if (kind === 'ver') {
        openLeadDrawer(r.id, { tab: 'recomendacoes', onChange: load });
      } else if (kind === 'ficha') {
        location.hash = `#/clientes/${r.id}/posvenda`;
      }
    } catch (ex) {
      toastError(ex);
    }
  });
  await load();
  // Aviso "cliente enviou indicações": abre direto as recomendações do cliente
  if (params.cliente) openLeadDrawer(Number(params.cliente), { tab: 'recomendacoes', onChange: load });
}
