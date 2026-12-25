// Engenharia de Vendas › Radar de Leads: uma linha por pessoa, com o que foi feito em cada canal. As cores e as contas são do servidor
// (server/services/engenharia-radar.js); a tela atualiza sozinha a cada minuto.
import { get, post, put } from '../api.js';
import { html, render, $, $$, on, modal, field, toast, toastError, fmtDateTime, fmtNum, fmtPhone, fmtDuration, relTime, selectOptions, empty, badge, pager } from '../ui.js';
import { icon } from '../icons.js';
import { openLeadDrawer } from '../drawer.js';
import { tabs, accuracyText, COLOR_NAME } from './engenharia-tabs.js';

const EVERY = 60000;
const blank = { busca: '', canal: '', persona: '', status: '', resposta: '', frente: '', agente: '', ordem: 'recente', page: 1 };
let q = { ...blank };
const CHANNELS = { ligacao: 'Ligação', whatsapp: 'WhatsApp', dm: 'DM' };
/** Origem e agente juntos, como na coluna: "Inbound/P1". */
const ORIGINS = [['inbound|', 'Inbound (todos)'], ['inbound|P1', 'Inbound/P1'], ['inbound|P3', 'Inbound/P3'], ['outbound|', 'Outbound (todos)'], ['outbound|P3', 'Outbound/P3'], ['outbound|P4', 'Outbound/P4'], ['indicacao|', 'Indicação/P5'], ['outras|', 'Outras']];
const ORDERS = { recente: 'Contato mais recente', atencao: 'Precisa de atenção', pontos: 'Mais pontos de contato', ligacao: 'Mais ligações', whatsapp: 'Mais WhatsApp', dm: 'Mais DMs', envio: 'Último envio de WhatsApp', entrou: 'Entrou por último', nome: 'Nome' };
const HEAT = [['', 'Todos', 'total'], ['vermelho', 'Vermelho', 'vermelho'], ['amarelo', 'Amarelo', 'amarelo'], ['verde', 'Verde', 'verde'], ['nenhum', 'Sem contato', 'nenhum']];

const dot = (color, title) => html`<i class="ev-dot ${color}" role="img" aria-label="${title || COLOR_NAME[color]}" title="${title || COLOR_NAME[color]}"></i>`;
const channelTitle = (c, label) => {
  if (c.cor === 'nenhum') return `${label}: nenhum contato`;
  return `${label}: ${c.n} ${label === 'Ligação' ? (c.n === 1 ? 'feita' : 'feitas') : c.n === 1 ? 'enviada' : 'enviadas'}, ${c.retornos ? 'com retorno' : 'sem retorno'}${c.ultimo ? `. Última em ${fmtDateTime(c.ultimo)}` : ''}`;
};
const channelCell = (c, label) => html`<span class="ev-canal" title="${channelTitle(c, label)}">${dot(c.cor, channelTitle(c, label))}<b>${fmtNum(c.n)}</b></span>`;

const rowTpl = (r) => html`<tr data-open="${r.tipo}/${r.id}" tabindex="0">
  <td data-label="Nome"><span class="ev-nome">${dot(r.cor, r.motivo)}<span><strong>${r.nome}</strong>${r.username && r.nome !== `@${r.username}` ? html`<small class="muted">@${r.username}</small>` : ''}${r.cor === 'vermelho' ? html`<small class="ev-motivo">${r.motivo}</small>` : ''}</span></span></td>
  <td data-label="Telefone" class="nowrap ${r.telefone ? '' : 'vazio'}">${r.telefone ? fmtPhone(r.telefone) : '—'}</td>
  <td data-label="E-mail" class="ev-email ${r.email ? '' : 'vazio'}" title="${r.email || ''}">${r.email || '—'}</td>
  <td data-label="Origem" class="nowrap">${r.origem}</td>
  <td data-label="Pontos de contato" class="num"><strong>${fmtNum(r.total)}</strong></td>
  <td data-label="Ligação">${channelCell(r.ligacao, 'Ligação')}</td>
  <td data-label="WhatsApp">${channelCell(r.whatsapp, 'WhatsApp')}</td>
  <td data-label="Persona" class="${r.persona ? '' : 'vazio'}">${r.persona || '—'}</td>
  <td data-label="Retorno" class="${r.total || r.retorno ? '' : 'vazio'}">${r.total || r.retorno ? badge(r.retorno ? 'Sim' : 'Não', r.retorno ? 'ok' : 'muted') : '—'}</td>
  <td data-label="Envio Whats" class="nowrap ${r.whatsapp.ultimo ? '' : 'vazio'}" title="${r.via ? `Saiu por: ${r.via}` : ''}">${r.whatsapp.ultimo ? fmtDateTime(r.whatsapp.ultimo) : '—'}</td>
  <td data-label="DM">${channelCell(r.dm, 'DM')}</td></tr>`;

const agentsStrip = (list) => html`<section class="ev-faixa" aria-label="Agentes">${list.map((a) => html`<a href="#/engenharia/agentes" title="${a.nome}"><span class="ev-cod">${a.codigo}</span><span>${a.nome}<small class="muted">Acerto: ${accuracyText(a.acerto)}</small></span></a>`)}</section>`;

function body(d) {
  const s = d.resumo;
  const filtered = Object.entries(q).some(([k, v]) => !['ordem', 'page', 'status'].includes(k) && v);
  return html`<div class="ev-termo" role="group" aria-label="Termômetro">${HEAT.map(([v, label, key]) => html`<button type="button" data-heat="${v}" class="${q.status === v ? 'active' : ''}" aria-pressed="${q.status === v}">${v ? dot(v, label) : ''}<strong>${fmtNum(s[key])}</strong><span>${label}</span></button>`)}</div>
    <p class="small muted ev-somas">${fmtNum(s.contatados)} pessoas contatadas, ${fmtNum(s.retornos)} com retorno. Feitos por nós: ${fmtNum(s.ligacoes)} ligações, ${fmtNum(s.whatsapp)} WhatsApp e ${fmtNum(s.dm)} DMs.${s.atrasados ? html` <strong class="ev-motivo">${fmtNum(s.atrasados)} esperando a nossa resposta há mais de 15 minutos.</strong>` : ''}</p>
    <section class="card">${d.rows.length ? html`<div class="table-wrap ev-tab ev-radar"><table class="data"><thead><tr><th>Nome</th><th>Telefone</th><th>E-mail</th><th>Origem</th><th class="num">Pontos de contato</th><th>Ligação</th><th>WhatsApp</th><th>Persona</th><th>Retorno</th><th>Envio Whats</th><th>DM</th></tr></thead>
      <tbody>${d.rows.map(rowTpl)}</tbody></table></div>${pager(d.total, d.page, d.limit)}` : empty(filtered || q.status ? 'Ninguém com esses filtros.' : 'Nenhum lead no CRM ainda.')}</section>`;
}

const legend = (r) => html`<details class="card bi-defs"><summary>O que cada cor significa</summary><dl>
  <dt>${dot('verde')} Verde</dt><dd>A pessoa respondeu ou atendeu.</dd>
  <dt>${dot('amarelo')} Amarelo</dt><dd>Fizemos contato e o prazo de resposta ainda corre.</dd>
  <dt>${dot('vermelho')} Vermelho</dt><dd>Sem resposta há mais de ${r.horas_sem_retorno} horas, ${r.tentativas_ligacao} ligações sem atender (na coluna Ligação), esperando a nossa resposta há mais de 15 minutos ou pediu para sair.</dd>
  <dt>${dot('nenhum')} Sem cor</dt><dd>Nenhum contato.</dd>
  <dt>Pontos de contato</dt><dd>Tudo o que nós enviamos: ligações, WhatsApp, DMs, e-mails e respostas públicas no Instagram. O número ao lado de cada bolinha segue a mesma regra.</dd>
  <dt>Origem</dt><dd>De onde a pessoa veio e o agente responsável por essa entrada. P1 triagem, P3 Instagram, P4 contato frio, P5 indicações.</dd>
  <dt>Acerto dos agentes</dt><dd>Das decisões que você conferiu neste mês, quantas estavam certas. Clique numa pessoa para conferir.</dd></dl></details>`;

export async function show(view) {
  render(view, html`<div class="page wide ev-page">${tabs('radar')}
    <div class="page-head"><div><h1>Radar de Leads</h1><p class="muted">Todo mundo que está no CRM e na captação, e o que já foi feito em cada canal.</p></div>
      <div class="actions"><small class="muted" data-when></small><button type="button" class="btn" data-rules>Ajustar as cores</button></div></div>
    <div data-agents></div>
    <form class="filters" data-f>
      <label class="grow">Buscar<input type="search" name="busca" value="${q.busca}" placeholder="Nome, telefone, e-mail ou @"></label>
      <label>Canal<select name="canal">${selectOptions(Object.entries(CHANNELS).map(([value, label]) => ({ value, label })), q.canal, { placeholder: 'Todos' })}</select></label>
      <label>Persona<select name="persona"><option value="">Todas</option></select></label>
      <label>Respondeu?<select name="resposta">${selectOptions([{ value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }], q.resposta, { placeholder: 'Tanto faz' })}</select></label>
      <label>Origem<select name="origem">${selectOptions(ORIGINS.map(([value, label]) => ({ value, label })), q.frente ? `${q.frente}|${q.agente}` : '', { placeholder: 'Todas' })}</select></label>
      <label>Ordenar por<select name="ordem">${selectOptions(Object.entries(ORDERS).map(([value, label]) => ({ value, label })), q.ordem, { allowEmpty: false })}</select></label>
      <button type="button" class="btn ghost" data-clear>Limpar</button></form>
    <div data-box><div class="loading">Carregando…</div></div><div data-legend></div></div>`);
  const form = $('[data-f]', view);
  const box = $('[data-box]', view);
  let data = null;
  let turn = 0;
  const load = async ({ quiet = false } = {}) => {
    const mine = ++turn;
    if (!quiet) box.classList.add('loading');
    try {
      const d = await get('/api/engenharia/radar', q);
      if (mine !== turn) return;
      data = d;
      const people = [...new Set([...d.personas, ...(q.persona ? [q.persona] : [])])].map((p) => ({ value: p, label: p }));
      if (document.activeElement !== form.persona) render(form.persona, selectOptions(people, q.persona, { placeholder: 'Todas' }));
      render(box, body(d));
      render($('[data-agents]', view), agentsStrip(d.agentes));
      if (!$('[data-legend] details[open]', view)) render($('[data-legend]', view), legend(d.regras));
      $('[data-when]', view).textContent = `Atualizado às ${new Date(d.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    } catch (e) {
      if (mine === turn && !quiet) render(box, html`<div class="alert danger">${e.message}</div>`);
    } finally {
      if (mine === turn) box.classList.remove('loading');
    }
  };
  let typing;
  form.addEventListener('input', (e) => {
    if (e.target.name === 'origem') [q.frente, q.agente] = e.target.value ? e.target.value.split('|') : ['', ''];
    else q[e.target.name] = e.target.value;
    q.page = 1;
    clearTimeout(typing);
    typing = setTimeout(load, e.target.name === 'busca' ? 350 : 0);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  on(view, 'click', '[data-clear]', () => {
    q = { ...blank };
    form.reset();
    for (const el of $$('input,select', form)) el.value = q[el.name] ?? '';
    load();
  });
  on(view, 'click', '[data-heat]', (e, b) => {
    q.status = b.dataset.heat;
    q.page = 1;
    load();
  });
  on(view, 'click', '[data-page]', (e, b) => {
    q.page = Number(b.dataset.page);
    load();
  });
  const open = (el) => openPerson(el.dataset.open, () => load({ quiet: true }));
  on(view, 'click', '[data-open]', (e, tr) => open(tr));
  on(view, 'keydown', '[data-open]', (e, tr) => e.key === 'Enter' && open(tr));
  on(view, 'click', '[data-rules]', async () => {
    if (!data) return;
    const r = await modal({
      title: 'Ajustar as cores',
      body: html`<div class="grid">${field({ name: 'horas_sem_retorno', label: 'Vermelho depois de quantas horas sem resposta', type: 'number', min: 1, step: 1, value: data.regras.horas_sem_retorno, required: true })}
        ${field({ name: 'tentativas_ligacao', label: 'Vermelho depois de quantas ligações sem atender', type: 'number', min: 1, step: 1, value: data.regras.tentativas_ligacao, required: true })}</div>
        <p class="small muted">O prazo de 15 minutos para responder quem nos chamou é regra da casa e não muda aqui.</p>`,
      onSubmit: (d) => put('/api/engenharia/radar/regras', d),
    });
    if (r) (toast('Cores ajustadas.'), load());
  });
  await load();
  const timer = setInterval(() => !document.hidden && !$('.modal-backdrop') && load({ quiet: true }), EVERY);
  return () => {
    clearInterval(timer);
    clearTimeout(typing);
    turn++;
  };
}

/* ------------------------- Uma pessoa ------------------------- */

const CHANNEL_ICON = { ligacao: 'telefone', whatsapp: 'whatsapp', dm: 'direct', email: 'email', outro: 'agenda' };
const TRAIL = {
  extraido: 'Encontrado no Garimpo', separado: 'Separado', descartado: 'Descartado', reaberto: 'Reaberto', enriquecido: 'Dados completados', na_fila: 'Foi para a fila do Caçador', ja_no_crm: 'Já era contato do CRM', chegou: 'Nos procurou', passou_para_interacao: 'Passou para a Interação',
  mensagem_aprovada: 'Mensagem aprovada', mensagem_recusada: 'Mensagem recusada', mensagem_enviada: 'Mensagem enviada', respondeu: 'Respondeu', resposta_preparada: 'Resposta preparada', qualificado: 'Qualificado', no_crm: 'Levado ao CRM', sem_interesse: 'Sem interesse', ignorado: 'Ignorado', pediu_para_sair: 'Pediu para sair', registrado: 'Registrado',
};
export const trailList = (rows) => html`<ul class="ev-trilha">${rows.map((t) => html`<li><time>${fmtDateTime(t.created_at)}</time><span>${TRAIL[t.action] || t.action}${t.detail ? html`: ${t.detail}` : ''}</span><small class="muted">${t.user_name || 'Automático'}</small></li>`)}</ul>`;
export const originTpl = (o) => html`<blockquote class="ev-fala"><p>${o.texto}</p><footer>${o.dono ? html`Comentário em post de @${o.dono}` : 'Comentário'}${o.em ? `, ${relTime(o.em)}` : ''}${o.hashtags?.length ? html` · ${o.hashtags.map((t) => `#${t}`).join(' ')}` : ''}${o.post ? html` · <a href="${o.post}" target="_blank" rel="noopener">Ver o post</a>` : ''}</footer></blockquote>`;

const verdict = (a) => html`<li><span><strong>${a.codigo}</strong> ${a.nome}</span>${a.resultado === 'ajustado' ? html`<small class="muted">Texto ajustado antes de sair</small>` : ''}
  <span class="view-toggle" role="group" aria-label="O agente ${a.nome} acertou?">${[['certo', 'Acertou'], ['errado', 'Errou']].map(([v, l]) => html`<button type="button" data-check="${a.codigo}" data-v="${v}" class="${a.resultado === v ? 'active' : ''}" aria-pressed="${a.resultado === v}">${l}</button>`)}</span></li>`;

const personTpl = (d) => html`<div class="ev-pessoa">
  <p class="ev-nome">${dot(d.cor, d.motivo)}<span>${d.motivo}</span></p>
  <dl class="ev-dados">${[['Telefone', d.telefone ? fmtPhone(d.telefone) : null], ['E-mail', d.email], ['Instagram', d.username ? html`<a href="https://www.instagram.com/${d.username}/" target="_blank" rel="noopener">@${d.username}</a>` : null], ['Origem', d.origem], ['Entrou', fmtDateTime(d.entrou)], ['Persona', d.persona]].filter(([, v]) => v).map(([l, v]) => html`<div><dt>${l}</dt><dd>${v}</dd></div>`)}</dl>
  ${d.pendentes ? html`<div class="alert">${fmtNum(d.pendentes)} mensagem(ns) aguardando aprovação ou envio. <a href="#/engenharia/${d.origem.startsWith('Inbound') ? 'interacao' : 'outbound'}" data-close>Abrir a fila</a></div>` : ''}
  ${d.captacao ? html`<h3>Por que esta pessoa entrou</h3>${originTpl(d.captacao)}` : ''}
  <h3>O que já foi feito</h3>
  ${d.historico.length ? html`<ol class="ev-hist">${d.historico.map((h) => html`<li class="${h.saida ? 'out' : 'in'}"><span class="ev-hi" title="${CHANNELS[h.canal] || ''}">${icon(CHANNEL_ICON[h.canal] || 'historico', 16)}</span><div>
    <header><strong>${h.titulo}</strong>${h.quem ? html`<span>${h.quem}${h.agente ? ` (${h.agente})` : ''}</span>` : ''}<time>${fmtDateTime(h.em)}</time></header>
    ${h.texto ? html`<p>${h.texto}</p>` : ''}${h.resultado || h.segundos || h.numero || h.situacao ? html`<small class="muted">${[h.resultado, h.segundos ? fmtDuration(h.segundos) : null, h.numero ? `pelo ${h.numero}` : null, h.situacao].filter(Boolean).join(' · ')}</small>` : ''}</div></li>`)}</ol>` : empty('Nenhum contato registrado.')}
  ${d.agentes.length ? html`<h3>O agente acertou?</h3><ul class="ev-conferir">${d.agentes.map(verdict)}</ul>` : ''}
  ${d.trilha.length ? html`<details><summary>Trilha da captação</summary>${trailList(d.trilha)}</details>` : ''}
  <div class="ev-onde">${d.tipo === 'cadastro' ? html`<button type="button" class="btn" data-ficha>Abrir o cadastro</button>` : d.saiu ? '' : html`<button type="button" class="btn" data-lead>Criar lead no CRM</button>`}</div></div>`;

async function openPerson(ref, reload) {
  let d;
  try {
    d = await get(`/api/engenharia/radar/${ref}`);
  } catch (e) {
    toastError(e);
    return;
  }
  let changed = false;
  await modal({
    title: d.nome, wide: true, body: personTpl(d),
    onMount: (form, close) => {
      on(form, 'click', '[data-check]', async (e, b) => {
        const off = b.classList.contains('active');
        try {
          await post('/api/engenharia/conferir', { agente: b.dataset.check, tipo: d.tipo, id: d.id, resultado: off ? null : b.dataset.v });
          $$(`[data-check="${b.dataset.check}"]`, form).forEach((x) => {
            const active = x === b && !off;
            x.classList.toggle('active', active);
            x.setAttribute('aria-pressed', String(active));
          });
          changed = true;
        } catch (err) {
          toastError(err);
        }
      });
      on(form, 'click', '[data-ficha]', () => {
        close(null);
        openLeadDrawer(d.id, { onChange: reload });
      });
      on(form, 'click', '[data-lead]', async (e, b) => {
        b.disabled = true;
        try {
          const r = await post(`/api/engenharia/garimpo/pessoas/${d.id}/crm`);
          toast(r.existente ? 'Já existia um cadastro com este contato: liguei os dois.' : 'Lead criado no CRM.');
          changed = true;
          close(null);
          openLeadDrawer(r.contact_id, { onChange: reload });
        } catch (err) {
          b.disabled = false;
          toastError(err);
        }
      });
    },
  });
  if (changed) reload();
}
