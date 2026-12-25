// Engenharia de Vendas (só o administrador): painel do motor de vendas, campanhas com o custo de cada lead, agentes e
// custos. As contas são do servidor (server/services/engenharia.js); aqui só a apresentação.
import { get, post, patch, put, del } from '../api.js';
import { html, render, $, $$, on, modal, field, confirmDialog, toast, toastError, fmtDate, fmtDateTime, fmtMoney, fmtNum, fmtPct, selectOptions, empty, badge, state, todayLocal } from '../ui.js';
import { icon } from '../icons.js';
import { tabs, accuracyText } from './engenharia-tabs.js';
import * as radar from './engenharia-radar.js';
import * as social from './engenharia-social.js';

const PERIODS = [['dia', 'Dia'], ['semana', 'Semana'], ['quinzena', 'Quinzena'], ['mes', 'Mês vigente'], ['data', 'Data específica']];
let saved = { periodo: 'mes', de: '', ate: '' };

const money0 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }));

export async function show(view, { id, params = {} } = {}) {
  if (state.user.role !== 'admin') {
    render(view, html`<div class="page"><h1>Acesso não liberado</h1><p class="muted">A Engenharia de Vendas é só do administrador.</p></div>`);
    return undefined;
  }
  if (id === 'radar') return radar.show(view);
  if (['garimpo', 'interacao', 'outbound'].includes(id)) return social[id](view, params);
  if (id === 'campanhas') return params.campanha !== undefined ? campaignPage(view, params.campanha) : campaignsPage(view);
  if (id === 'agentes') return agentsPage(view);
  if (id === 'custos') return costsPage(view);
  return panelPage(view);
}

/* ------------------------- Período (o mesmo nas três telas) ------------------------- */

function layout(view, { active, title, text, actions = '' }) {
  render(view, html`<div class="page wide ev-page">${tabs(active)}
    <div class="page-head"><div><h1>${title}</h1><p class="muted">${text}</p></div><div class="actions">${actions}</div></div>
    <form class="bi-filters" data-f>
      <span class="view-toggle bi-seg" role="group" aria-label="Período">${PERIODS.map(([v, l]) => html`<button type="button" data-periodo="${v}" class="${saved.periodo === v ? 'active' : ''}">${l}</button>`)}</span>
      <span class="bi-dates" ${saved.periodo === 'data' ? '' : 'hidden'}><label>De <input type="date" name="de" value="${saved.de}"></label><label>Até <input type="date" name="ate" value="${saved.ate}"></label></span>
      <small class="muted" data-range></small>
    </form>
    <div data-box><div class="loading">Carregando…</div></div></div>`);
}

/** Liga os filtros de período e carrega a tela; devolve a função que recarrega. */
function bindPeriod(view, url, draw, extra = {}) {
  const form = $('[data-f]', view);
  const box = $('[data-box]', view);
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    box.classList.add('loading');
    try {
      const d = await get(url, { ...saved, ...extra });
      if (mine !== turn) return;
      const dt = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
      $('[data-range]', view).textContent = `${dt(d.period.from)} a ${dt(new Date(Date.parse(d.period.to) - 1).toISOString())}`;
      draw(box, d);
    } catch (e) {
      if (mine === turn) render(box, html`<div class="alert danger">${e.message}</div>`);
    } finally {
      if (mine === turn) box.classList.remove('loading');
    }
  };
  on(form, 'click', '[data-periodo]', (e, b) => {
    saved.periodo = b.dataset.periodo;
    $$('[data-periodo]', form).forEach((x) => x.classList.toggle('active', x === b));
    $('.bi-dates', form).hidden = saved.periodo !== 'data';
    if (saved.periodo === 'data' && !form.de.value) form.de.value = todayLocal();
    saved.de = form.de.value;
    load();
  });
  form.addEventListener('change', () => {
    saved.de = form.de.value;
    saved.ate = form.ate.value;
    if (saved.de) load();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  load();
  return load;
}

/* ------------------------- Painel ------------------------- */

/** [chave, rótulo, formato, menor é melhor?, definição, complemento] */
const KPIS = [
  ['Resultado', [
    ['cac', 'CAC', 'money', true, 'Custo total do período ÷ clientes novos do período. Expansão não entra.', (k) => `${fmtNum(k.clientes)} clientes novos`],
    ['clientes', 'Clientes novos', 'n', false, 'Primeira venda não cancelada de cada cadastro, pela data da venda.', (k) => (k.expansao ? `mais ${fmtNum(k.expansao)} de expansão` : '')],
    ['credito', 'Crédito vendido', 'money', false, 'Soma do crédito das vendas não canceladas do período, incluindo expansão.'],
    ['custo_total', 'Custo total', 'money', true, 'Mídia, ligações, mensagens, IA e as categorias do Financeiro escolhidas em Custos e tarifas.'],
  ]],
  ['Qualificação', [
    ['leads', 'Leads', 'n', false, 'Cadastros novos no período.'],
    ['mql', 'MQL', 'n', false, 'Leads com a triagem concluída e interesse confirmado, na data em que isso aconteceu.'],
    ['sql', 'SQL', 'n', false, 'Leads qualificados para a R1 ou com a R1 agendada, na data em que isso aconteceu.'],
    ['r1_feitas', 'R1 realizadas', 'n', false, 'Primeiras reuniões em que o cliente compareceu.', (k) => `${fmtNum(k.r1)} agendadas`],
  ]],
  ['Custo por etapa', [
    ['cpl', 'Custo por lead', 'money', true, 'Gasto lançado por campanha ÷ leads que chegaram por essas campanhas. Lead sem campanha não entra.', (k) => `${fmtNum(k.leads_pagos)} leads de campanha`],
    ['custo_mql', 'Custo por MQL', 'money', true, 'Custo total do período ÷ MQL do período.'],
    ['custo_sql', 'Custo por SQL', 'money', true, 'Custo total do período ÷ SQL do período.'],
    ['no_prazo', 'Resposta em 15 min', 'pct', false, 'Leads de inbound com o primeiro contato registrado em até 15 minutos.', (k) => `${fmtNum(k.no_prazo_n)} de ${fmtNum(k.no_prazo_de)}`],
  ]],
  ['Contato', [
    ['custo_ligacao', 'Custo por ligação', 'money', true, 'Custo das ligações pelas tarifas ÷ ligações feitas, atendidas ou não.'],
    ['ligacoes', 'Ligações', 'n', false, 'Ligações feitas, atendidas ou não.', (k) => `${fmtNum(Math.round(k.minutos))} min falados`],
    ['custo_mensagem', 'Custo por mensagem', 'money', true, 'Custo das mensagens da API oficial pelas tarifas ÷ mensagens enviadas por ela.'],
    ['mensagens', 'Mensagens (oficial)', 'n', false, 'Mensagens enviadas pelo WhatsApp Business (API oficial). O WhatsApp Lite não cobra por mensagem.', (k) => `mais ${fmtNum(k.mensagens_lite)} no Lite`],
  ]],
];
const fmt = (v, f) => (v == null ? '—' : f === 'money' ? money0(v) : f === 'pct' ? fmtPct(v) : fmtNum(v));

function delta(v, p, f, lower) {
  if (v == null || p == null || v === p) return '';
  const diff = f === 'pct' ? Math.round((v - p) * 10) / 10 : p ? Math.round(((v - p) / Math.abs(p)) * 100) : null;
  if (diff == null) return html`<span class="muted">antes: 0</span>`;
  if (!diff) return '';
  const good = lower ? diff < 0 : diff > 0;
  return html`<span class="bi-delta ${good ? 'up' : 'down'}" title="Período anterior: ${fmt(p, f)}">${diff > 0 ? '▲ +' : '▼ '}${diff.toLocaleString('pt-BR')}${f === 'pct' ? ' p.p.' : '%'}</span>`;
}

const kpiGroups = ({ kpis: k, prev: p }) => html`<div class="bi-groups ev-kpis">${KPIS.map(([title, items]) => html`<section class="bi-group"><h3>${title}</h3><div class="bi-tiles">
  ${items.map(([key, label, f, lower, def, sub]) => html`<div class="bi-tile" title="${def}"><span class="bi-label">${label}</span><strong class="bi-value">${fmt(k[key], f)}</strong>
    <span class="bi-sub">${delta(k[key], p[key], f, lower)}${sub?.(k) ? html`<span class="muted">${sub(k)}</span>` : ''}</span></div>`)}</div></section>`)}</div>`;

/** Funil em V: cada faixa vai da largura da etapa até a largura da próxima. */
function funnelV(rows) {
  if (!rows[0]?.n) return empty('Nenhum lead entrou no período.');
  const w = (x) => Math.max(x ? 1.2 : 0, (x / rows[0].n) * 100);
  return html`<ol class="ev-funil">${rows.map((s, i) => {
    const a = w(s.n);
    const b = w(rows[i + 1]?.n ?? s.n);
    const pts = `${50 - a / 2},0 ${50 + a / 2},0 ${50 + b / 2},30 ${50 - b / 2},30`;
    return html`<li><span class="ev-f-nome">${s.nome}</span><svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polygon points="${pts}"/></svg>
      <strong>${fmtNum(s.n)}</strong><small class="muted">${s.da_anterior == null ? '' : html`${fmtPct(s.da_anterior)} da etapa anterior`}</small></li>`;
  })}</ol>`;
}

const gapsCard = (list) => (list.length ? html`<section class="card ev-faltas"><h3>${icon('bandeira', 16)} O que falta para o CAC ficar completo</h3><ul>${list.map((x) => html`<li><span>${x.texto}</span> <a href="${x.link}">${x.acao}</a></li>`)}</ul></section>` : '');

function costsCard(custos, total) {
  if (!custos.length) return html`<section class="card"><h3>De onde vem o custo</h3>${empty('Nenhum custo no período.')}</section>`;
  const max = Math.max(...custos.map((c) => c.valor || 0), 1);
  return html`<section class="card"><div class="section-head"><h3>De onde vem o custo</h3><strong>${money0(total)}</strong></div><div class="bi-bars ev-custos">
    ${custos.map((c) => html`<div class="bi-bar"><span class="bb-label">${c.nome}${c.uso ? html` <small class="muted">${c.uso}</small>` : ''}</span><span class="bb-track"><span style="width:${Math.round(((c.valor || 0) / max) * 100)}%"></span></span>
      <strong>${c.valor == null ? 'sem tarifa' : money0(c.valor)}</strong></div>`)}</div></section>`;
}

const frontsCard = (rows) => html`<section class="card"><h3>Por frente</h3>${rows.length ? html`<div class="table-wrap ev-tab"><table class="data"><thead><tr><th>Frente</th><th class="num">Leads</th><th class="num">MQL</th><th class="num">SQL</th><th class="num">R1</th><th class="num">Vendas</th><th class="num">Lead → venda</th></tr></thead>
  <tbody>${rows.map((f) => html`<tr><td data-label="Frente"><strong>${f.nome}</strong></td><td data-label="Leads" class="num">${fmtNum(f.leads)}</td><td data-label="MQL" class="num">${fmtNum(f.mql)}</td><td data-label="SQL" class="num">${fmtNum(f.sql)}</td><td data-label="R1" class="num">${fmtNum(f.r1)}</td><td data-label="Vendas" class="num">${fmtNum(f.vendas)}</td><td data-label="Lead → venda" class="num">${fmtPct(f.conversao)}</td></tr>`)}</tbody></table></div>` : empty('Nenhum lead entrou no período.')}</section>`;

const definitions = () => html`<details class="card bi-defs"><summary>Como cada número é calculado</summary><dl>${KPIS.flatMap(([, items]) => items).map(([, label, , , def]) => html`<dt>${label}</dt><dd>${def}</dd>`)}
  <dt>Funil e frentes</dt><dd>Seguem quem entrou no período e até onde cada um chegou até agora. Os indicadores de cima contam pela data em que cada coisa aconteceu, por isso os números podem ser diferentes.</dd>
  <dt>Mídia</dt><dd>Usa o maior valor entre o gasto lançado por campanha e o tráfego pago do Financeiro. É o mesmo dinheiro: somar contaria duas vezes.</dd>
  <dt>Comparação</dt><dd>Contra o período anterior de mesmo tamanho.</dd></dl></details>`;

function panelPage(view) {
  layout(view, { active: 'painel', title: 'Engenharia de Vendas', text: 'Quanto custa cada lead até virar cliente, com os dados do próprio CRM.', actions: html`<a class="btn primary" href="#/engenharia/campanhas">${icon('adicionar', 15)} Lançar gasto</a>` });
  bindPeriod(view, '/api/engenharia/painel', (box, d) => render(box, html`${gapsCard(d.faltas)}${kpiGroups(d)}
    <section class="card"><div class="section-head"><h3>Funil: até onde chegou quem entrou no período</h3></div>${funnelV(d.funil)}</section>
    <div class="bi-cols">${costsCard(d.custos, d.kpis.custo_total)}${frontsCard(d.frentes)}</div>${definitions()}`));
}

/* ------------------------- Campanhas ------------------------- */

async function spendForm(data, row, reload) {
  const plats = Object.entries(data.plataformas).map(([value, label]) => ({ value, label }));
  const r = await modal({
    title: row?.id ? 'Alterar gasto' : 'Lançar gasto de campanha',
    body: html`<div class="grid">
      <div class="field full"><label for="ev-camp">Campanha <span class="req">*</span></label><input id="ev-camp" name="campaign" list="ev-camps" maxlength="160" required autocomplete="off" value="${row?.campaign || ''}"><datalist id="ev-camps">${data.campanhas.map((c) => html`<option value="${c}">`)}</datalist>
        <small>Use o mesmo nome da UTM (utm_campaign) ou da campanha na plataforma. É assim que o CRM liga o gasto aos leads.</small></div>
      ${field({ name: 'platform', label: 'Plataforma', type: 'select', options: plats, value: row?.platform, required: true })}
      ${field({ name: 'amount', label: 'Valor gasto', type: 'money', value: row?.amount, required: true })}
      ${field({ name: 'day_from', label: 'Primeiro dia', type: 'date', value: row?.day_from || `${todayLocal().slice(0, 8)}01`, required: true })}
      ${field({ name: 'day_to', label: 'Último dia', type: 'date', value: row?.day_to || todayLocal(), required: true })}
      ${field({ name: 'impressions', label: 'Impressões', type: 'number', min: 0, step: 1, value: row?.impressions })}
      ${field({ name: 'clicks', label: 'Cliques', type: 'number', min: 0, step: 1, value: row?.clicks })}
      ${field({ name: 'notes', label: 'Observação', full: true, value: row?.notes })}</div>`,
    submitLabel: row?.id ? 'Salvar' : 'Lançar gasto',
    onSubmit: (d) => (row?.id ? patch(`/api/engenharia/gastos/${row.id}`, d) : post('/api/engenharia/gastos', d)),
  });
  if (!r) return;
  toast(row?.id ? 'Gasto alterado.' : 'Gasto lançado.');
  reload();
}

const cost = (v, title) => html`<small class="muted" title="${title}">${v == null ? '' : money0(v)}</small>`;

function campaignsTable(rows) {
  if (!rows.length) return empty('Nenhum lead e nenhum gasto no período.');
  return html`<div class="table-wrap ev-tab"><table class="data ev-camp"><thead><tr><th>Campanha</th><th class="num">Gasto</th><th class="num">Leads</th><th class="num">MQL</th><th class="num">SQL</th><th class="num">R1</th><th class="num">Vendas</th><th class="num">Crédito</th><th class="num">CAC</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr>
      <td data-label="Campanha"><a href="#/engenharia/campanhas?campanha=${encodeURIComponent(r.chave)}"><strong>${r.nome}</strong></a><br><small class="muted">${r.plataformas.join(', ')}${r.gasto && !r.leads ? html` <span class="warn-text">Nenhum lead chegou com este nome: confira a UTM.</span>` : ''}${!r.gasto && r.chave ? 'sem gasto lançado' : ''}</small></td>
      <td data-label="Gasto" class="num">${money0(r.gasto)}</td>
      <td data-label="Leads" class="num">${fmtNum(r.leads)}<br>${cost(r.cpl, 'Custo por lead')}</td>
      <td data-label="MQL" class="num">${fmtNum(r.mql)}<br>${cost(r.custo_mql, 'Custo por MQL')}</td>
      <td data-label="SQL" class="num">${fmtNum(r.sql)}<br>${cost(r.custo_sql, 'Custo por SQL')}</td>
      <td data-label="R1" class="num">${fmtNum(r.r1)}</td>
      <td data-label="Vendas" class="num">${fmtNum(r.vendas)}</td>
      <td data-label="Crédito" class="num">${r.credito ? money0(r.credito) : '—'}</td>
      <td data-label="CAC" class="num"><strong>${money0(r.cac)}</strong></td></tr>`)}</tbody></table></div>
    <p class="small muted">Embaixo de Leads, MQL e SQL está o custo de cada um: o gasto da campanha dividido pela quantidade. O CAC da campanha soma também as ligações, as mensagens e a IA dos leads dela.</p>`;
}

function spendTable(rows, plats) {
  if (!rows.length) return empty('Nenhum gasto lançado no período.');
  return html`<div class="table-wrap ev-tab"><table class="data"><thead><tr><th>Campanha</th><th>Plataforma</th><th>Dias</th><th class="num">Valor</th><th class="num">Cliques</th><th></th></tr></thead><tbody>${rows.map((g) => html`<tr>
    <td data-label="Campanha">${g.campaign}${g.notes ? html`<br><small class="muted">${g.notes}</small>` : ''}</td><td data-label="Plataforma">${plats[g.platform] || g.platform}</td>
    <td data-label="Dias">${fmtDate(g.day_from)} a ${fmtDate(g.day_to)}</td><td data-label="Valor" class="num">${fmtMoney(g.amount)}</td><td data-label="Cliques" class="num">${fmtNum(g.clicks)}</td>
    <td data-label=""><span class="inline-actions"><button type="button" class="btn small" data-edit="${g.id}">Alterar</button><button type="button" class="btn small ghost" data-del="${g.id}">Excluir</button></span></td></tr>`)}</tbody></table></div>`;
}

function campaignsPage(view) {
  layout(view, { active: 'campanhas', title: 'Campanhas', text: 'Quanto cada campanha custou, quantos leads trouxe e até onde eles chegaram.', actions: html`<button type="button" class="btn primary" data-new>${icon('adicionar', 15)} Lançar gasto</button>` });
  let data = null;
  const reload = bindPeriod(view, '/api/engenharia/campanhas', (box, d) => {
    data = d;
    render(box, html`<section class="card">${campaignsTable(d.rows)}</section>
      <section class="card"><h3>Gastos lançados</h3>${spendTable(d.gastos, d.plataformas)}</section>`);
  });
  on(view, 'click', '[data-new]', () => data && spendForm(data, null, reload));
  on(view, 'click', '[data-edit]', (e, b) => spendForm(data, data.gastos.find((g) => g.id === Number(b.dataset.edit)), reload));
  on(view, 'click', '[data-del]', async (e, b) => {
    const g = data.gastos.find((x) => x.id === Number(b.dataset.del));
    if (!(await confirmDialog('Excluir gasto', `Excluir o gasto de ${fmtMoney(g.amount)} da campanha ${g.campaign}?`, { danger: true, confirmLabel: 'Excluir' }))) return;
    try {
      await del(`/api/engenharia/gastos/${g.id}`);
      toast('Gasto excluído.');
      reload();
    } catch (err) {
      toastError(err);
    }
  });
}

function campaignPage(view, key) {
  layout(view, { active: 'campanhas', title: 'Leads da campanha', text: 'O custo de cada lead: a parte dele no anúncio mais as ligações, as mensagens e a IA usadas com ele.', actions: html`<a class="btn" href="#/engenharia/campanhas">${icon('voltar', 15)} Todas as campanhas</a>` });
  bindPeriod(view, '/api/engenharia/campanhas/leads', (box, { campanha: c, leads }) => {
    $('h1', view).textContent = c.nome;
    render(box, html`<div class="ev-resumo">${[['Gasto', money0(c.gasto)], ['Leads', fmtNum(c.leads)], ['Custo por lead', money0(c.cpl)], ['MQL', fmtNum(c.mql)], ['SQL', fmtNum(c.sql)], ['Vendas', fmtNum(c.vendas)], ['CAC', money0(c.cac)]].map(([l, v]) => html`<div class="bi-tile"><span class="bi-label">${l}</span><strong class="bi-value">${v}</strong></div>`)}</div>
      <section class="card">${leads.length ? html`<div class="table-wrap ev-tab"><table class="data"><thead><tr><th>Lead</th><th>Entrou</th><th>Chegou até</th><th class="num">Ligações</th><th class="num">Mensagens</th><th class="num">Anúncio</th><th class="num">Contato</th><th class="num">Custo do lead</th></tr></thead>
        <tbody>${leads.map((l) => html`<tr><td data-label="Lead"><a href="#/leads/${l.id}">${l.nome}</a></td><td data-label="Entrou">${fmtDateTime(l.entrou)}</td><td data-label="Chegou até">${badge(l.chegou, l.chegou === 'Venda' ? 'ok' : '')}</td>
          <td data-label="Ligações" class="num">${fmtNum(l.ligacoes)}</td><td data-label="Mensagens" class="num">${fmtNum(l.mensagens)}</td><td data-label="Anúncio" class="num">${l.midia == null ? '—' : fmtMoney(l.midia)}</td><td data-label="Contato" class="num">${fmtMoney(l.contato)}</td><td data-label="Custo do lead" class="num"><strong>${fmtMoney(l.custo)}</strong></td></tr>`)}</tbody></table></div>` : empty('Nenhum lead desta campanha no período.')}</section>`);
  }, { campanha: key });
}

/* ------------------------- Agentes ------------------------- */

const SIT = { ligado: ['Ligado', 'ok'], desligado: ['Desligado', 'muted'], incompleto: ['Falta configurar', 'warn'], regra: ['Funcionando no CRM', 'ok'], assistido: ['Com a sua aprovação', 'ok'], sem_motor: ['Ainda não ligado', 'muted'] };

function agentsPage(view) {
  layout(view, { active: 'agentes', title: 'Agentes', text: 'O que cada agente faz, o que já gerou no período, quanto acerta e onde você controla.' });
  bindPeriod(view, '/api/engenharia/agentes', (box, d) => render(box, html`<div class="ev-agentes">${d.agentes.map((a) => html`<section class="card ev-agente"><header><span class="ev-cod">${a.codigo}</span><h3>${a.nome}</h3>${badge(...SIT[a.situacao])}</header>
    <p>${a.faz}</p><p class="small muted">${a.motor}</p>
    <p class="ev-acerto" title="Das decisões que você conferiu no período, quantas estavam certas. Confira pelo Radar, pelo Garimpo ou pela fila do Caçador.">Acerto: <strong>${accuracyText(a.acerto)}</strong>${a.acerto?.ajustados ? html` <small class="muted">(${fmtNum(a.acerto.ajustados)} com texto ajustado)</small>` : ''}</p>
    ${a.gera.length ? html`<dl>${a.gera.map(([l, v]) => html`<div><dt>${l}</dt><dd>${fmtNum(v)}</dd></div>`)}</dl>` : ''}
    ${a.onde.length ? html`<div class="ev-onde">${a.onde.map((o) => html`<a class="btn small" href="${o.href}">${o.texto}</a>`)}</div>` : ''}</section>`)}</div>`));
}

/* ------------------------- Custos e tarifas ------------------------- */

async function costsPage(view) {
  render(view, html`<div class="page wide ev-page">${tabs('custos')}<div class="page-head"><div><h1>Custos e tarifas</h1><p class="muted">O que entra no custo total e no CAC. O gasto de cada campanha é lançado em Campanhas.</p></div></div><div data-box><div class="loading">Carregando…</div></div></div>`);
  const box = $('[data-box]', view);
  let c;
  try {
    c = await get('/api/engenharia/config');
  } catch (e) {
    render(box, html`<div class="alert danger">${e.message}</div>`);
    return;
  }
  const groups = new Map();
  for (const x of c.categorias_financeiro) groups.set(x.group_name || 'Outras', [...(groups.get(x.group_name || 'Outras') || []), x]);
  render(box, html`<form data-cfg novalidate>
    <section class="card"><h3>Tarifas de contato</h3><p class="small muted">Em reais, como na fatura do fornecedor. Vazio: o custo fica de fora e o painel avisa. Zero: é gratuito.</p>
      <div class="grid three">${Object.entries(c.rotulos).map(([k, label]) => field({ name: `t_${k}`, label, type: 'number', min: 0, step: '0.0001', value: c.tarifas[k] }))}</div></section>
    <section class="card"><h3>Despesas do Financeiro</h3>
      <div class="grid three"><div class="field"><label for="ev-traf">Categoria do tráfego pago</label><select id="ev-traf" name="trafego">${selectOptions(c.categorias_financeiro.map((x) => ({ value: x.id, label: x.name })), c.trafego || '', { placeholder: 'Nenhuma' })}</select><small>Comparada com o gasto por campanha, para nada contar duas vezes.</small></div></div>
      <p>Outras categorias que entram no CAC, pela data de vencimento:</p>
      <div class="ev-cats">${[...groups].map(([g, list]) => html`<fieldset><legend>${g}</legend>${list.map((x) => html`<label class="check" data-cat="${x.id}" ${x.id === c.trafego ? 'hidden' : ''}><input type="checkbox" value="${x.id}" ${c.categorias.includes(x.id) ? 'checked' : ''}> ${x.name}</label>`)}</fieldset>`)}</div></section>
    <div class="form-actions"><button type="submit" class="btn primary">Salvar</button></div></form>`);
  const form = $('[data-cfg]', box);
  form.trafego.addEventListener('change', () => $$('[data-cat]', form).forEach((l) => { l.hidden = l.dataset.cat === form.trafego.value; }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      await put('/api/engenharia/config', {
        tarifas: Object.fromEntries(Object.keys(c.rotulos).map((k) => [k, form[`t_${k}`].value === '' ? null : Number(form[`t_${k}`].value)])),
        trafego: form.trafego.value ? Number(form.trafego.value) : null,
        categorias: $$('[data-cat]:not([hidden]) input:checked', form).map((i) => Number(i.value)),
      });
      toast('Custos salvos.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
}
