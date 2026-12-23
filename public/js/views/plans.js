// 15. Planos: condições de cada plano por administradora, organizadas em blocos (Administradora, Características,
// Modalidade de parcelas, Lances, Crédito e Observações). A lista tem filtros e ordenação para achar o melhor grupo; a
// faixa de crédito é validada nas propostas e no termo de adesão, e o simulador puxa todos os dados do plano.
import { get, post } from '../api.js';
import { html, render, $, $$, on, table, badge, field, modal, opts, optLabel, selectOptions, fmtMoney, fmtDate, toast, toastError, can } from '../ui.js';
import { optionListCard, bindOptionList, refreshMeta } from './settings.js';
import { scheduleEditor, bindSchedules, readSchedule, scheduleText } from './administrators.js';

const PERSON = [
  { value: 'ambas', label: 'PF e PJ (ambas)' },
  { value: 'PF', label: 'Só pessoa física' },
  { value: 'PJ', label: 'Só pessoa jurídica' },
];
const GROUP = [
  { value: 'novo', label: 'Novo (em formação)' },
  { value: 'andamento', label: 'Em andamento' },
];
const BASES = [
  { value: 'credito', label: 'Só o crédito' },
  { value: 'credito_taxas', label: 'Crédito + taxas (TA e FR)' },
];
const SORTS = [
  { value: 'codigo', label: 'Código' },
  { value: 'plano', label: 'Plano' },
  { value: 'administradora', label: 'Administradora' },
  { value: 'credito_min', label: 'Crédito mínimo' },
  { value: 'credito_max', label: 'Crédito máximo' },
  { value: 'taxa', label: 'Taxa adm. (TA)' },
  { value: 'fundo', label: 'Fundo de reserva (FR)' },
  { value: 'prazo', label: 'Prazo' },
  { value: 'novo', label: 'Novo / em andamento' },
  { value: 'situacao', label: 'Situação' },
  { value: 'comite', label: 'Comitê' },
];
const p2 = (v) => (v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`);
const kMoney = (v) => (v >= 1000 && v % 1000 === 0 ? `R$ ${(v / 1000).toLocaleString('pt-BR')} mil` : fmtMoney(v));
const isPreIdx = (value) => value === 'pre_fixado' || /pr[eé][\s-]*fixad/i.test(optLabel('indice_reajuste', value));
const modeIsReducer = (o) => o.value !== 'parcela_integral';

/** Descrição curta da faixa de crédito: "R$ 100 mil a R$ 180 mil · de 10 em 10 mil". */
export function creditRange(p) {
  if (p.credit_min == null && p.credit_max == null && !p.credit_step) return 'Livre';
  const a = p.credit_min != null ? kMoney(p.credit_min) : 'sem mínimo';
  const b = p.credit_max != null ? kMoney(p.credit_max) : 'sem máximo';
  const step = p.credit_step ? kMoney(p.credit_step).replace('R$ ', '') : null;
  return html`${a} a ${b}<br><small>${step ? `de ${step} em ${step}` : 'valor livre na faixa'}</small>`;
}

const novoTxt = (p) => (p.group_status === 'novo' ? 'Sim' : p.group_status === 'andamento' ? 'Não' : '—');
const modesTxt = (p) => (p.modes?.length ? p.modes.map((m) => m.label).join(' · ') : 'Não informado');
const dayTxt = (d, next) => (d ? html`dia ${d}${next ? html` <small class="muted">(próximo: ${fmtDate(next)})</small>` : ''}` : '—');

/** Ficha do plano em blocos (somente leitura): todo o time consulta para escolher o melhor grupo. */
function planSheet(p) {
  const row = (k, v) => html`<div><span>${k}</span>${v ?? '—'}</div>`;
  const block = (title, rows) => html`<section class="plan-block"><h4>${title}</h4><div class="kv">${rows}</div></section>`;
  return html`<div class="plan-blocks view">
    ${block('Administradora', [
      row('Administradora', p.administrator_name || p.administrator),
      row('Plano', html`<strong>${p.name}</strong>`),
      row('Código', p.plan_code ? html`<strong class="plan-code">${p.plan_code}</strong>` : '—'),
      row('Grupo', p.group_code),
      row('Tipo de pessoa', p.person_type_label),
      row('Situação', badge(p.active ? 'Ativo' : 'Inativo', p.active ? 'ok' : 'muted')),
      row('Comitê', p.committee ? badge('Sim', 'warn') : 'Não'),
      row('Grupo novo ou em andamento', p.group_status_label),
      row('Assembleia', dayTxt(p.assembly_day_effective, p.next_assembly)),
      row('Limite de subida', dayTxt(p.deadline_day_effective, p.next_deadline)),
    ])}
    ${block('Características', [
      row('Segmento', p.category_label || optLabel('categoria_credito', p.category)),
      row('Taxa administrativa', p2(p.admin_fee_pct)),
      row('Fundo de reserva', p2(p.reserve_fund_pct)),
      row('Prazo', html`${p.term_months ? `${p.term_months} meses` : '—'}${p.term_options ? html`<br><small>outros prazos: ${p.term_options}</small>` : ''}`),
      row('Seguro prestamista', p.insurance_pct != null ? `${p2(p.insurance_pct)} a.m.` : 'Não'),
      row('Adesão', p.adhesion ? html`${p2(p.adhesion_pct)}${p.adhesion_months ? ` diluída em ${p.adhesion_months} meses` : ''}` : 'Não'),
      row('Índice de reajuste', p.index_label),
    ])}
    ${block('Modalidade de parcelas', [
      row('Modalidades', modesTxt(p)),
      row('Base do redutor', p.reducer_base_label || 'Padrão da administradora'),
    ])}
    ${block('Lances', [
      row('Lance embutido', p.embedded_bid ? `Sim · até ${p2(p.embedded_bid_pct)}` : 'Não'),
      row('Lance fixo', p.fixed_bid ? `Sim · ${p2(p.fixed_bid_pct)}` : 'Não'),
      row('Lance fidelidade', p.fidelity_bid ? `Sim · ${p2(p.fidelity_pct)} de embutido a partir do mês ${p.fidelity_month ?? '—'}` : 'Não'),
      row('Base do lance', p.bid_base_label || 'Não informada'),
    ])}
    ${block('Crédito', [row('Crédito mínimo', p.credit_min != null ? fmtMoney(p.credit_min) : '—'), row('Crédito máximo', p.credit_max != null ? fmtMoney(p.credit_max) : '—'), row('Incremento', p.credit_step ? fmtMoney(p.credit_step) : 'Valor livre na faixa')])}
    ${block('Observações', [row('Observações', p.notes ? html`<span class="pre-line">${p.notes}</span>` : '—'), row('Comissão', p.commission_schedule?.length ? scheduleText(p.commission_schedule) : 'Tabela da administradora')])}
  </div>`;
}

export async function show(view, { params = {} } = {}) {
  let filter = { administrator_id: params.administradora || '', active: '', category: '', group_status: '', committee: '', credit_from: '', credit_to: '', q: '', sort: '', dir: 'asc' };
  let rows = [];
  let adms = [];
  const admin = can.admin();
  const load = async () => {
    try {
      [rows, adms] = await Promise.all([get('/api/planos', filter), get('/api/administradoras')]);
    } catch (e) {
      return toastError(e);
    }
    const active = rows.filter((p) => p.active).length;
    render(view, html`<div class="page">
      <div class="page-head"><div><h1>Planos</h1><p class="muted">Condições de cada plano por administradora. Filtre e ordene para encontrar o melhor grupo para o cliente; o simulador e a proposta usam estes dados.</p></div>
        ${admin ? html`<div class="actions"><button class="btn primary" data-act="new" ${adms.length ? '' : 'disabled'}>+ Novo plano</button></div>` : ''}</div>
      ${admin && !adms.length ? html`<div class="alert warn">Cadastre primeiro uma administradora em <a href="#/administradoras">Administradoras</a>.</div>` : ''}
      <form class="filters plan-filters" data-f>
        <label class="grow">Buscar<input type="search" name="q" value="${filter.q}" placeholder="Plano, código, grupo ou administradora"></label>
        <label>Administradora<select name="administrator_id">${selectOptions(adms.map((a) => ({ value: a.id, label: a.name })), filter.administrator_id, { placeholder: 'Todas' })}</select></label>
        <label>Segmento<select name="category">${selectOptions(opts('categoria_credito'), filter.category, { placeholder: 'Todos' })}</select></label>
        <label>Novo ou em andamento<select name="group_status">${selectOptions(GROUP, filter.group_status, { placeholder: 'Todos' })}</select></label>
        <label>Situação<select name="active">${selectOptions([{ value: '1', label: 'Ativos' }, { value: '0', label: 'Inativos' }], filter.active, { placeholder: 'Todos' })}</select></label>
        <label>Comitê<select name="committee">${selectOptions([{ value: '1', label: 'Sim' }, { value: '0', label: 'Não' }], filter.committee, { placeholder: 'Todos' })}</select></label>
        <label>Crédito de (R$)<input type="number" min="0" step="1000" name="credit_from" value="${filter.credit_from}" placeholder="mín."></label>
        <label>até (R$)<input type="number" min="0" step="1000" name="credit_to" value="${filter.credit_to}" placeholder="máx."></label>
        <label>Ordenar por<select name="sort">${selectOptions(SORTS, filter.sort, { placeholder: 'Padrão' })}</select></label>
        <label>Ordem<select name="dir">${selectOptions([{ value: 'asc', label: 'Crescente' }, { value: 'desc', label: 'Decrescente' }], filter.dir, { allowEmpty: false })}</select></label>
        <button type="button" class="btn small ghost" data-act="clear">Limpar</button>
      </form>
      <p class="hint">${rows.length} plano(s) · ${active} ativo(s) · ${rows.filter((p) => p.committee).length} em comitê · ${rows.filter((p) => p.group_status === 'novo').length} grupo(s) novo(s). Só os planos <strong>ativos</strong> aparecem na proposta e no simulador; em toda administradora existe também a opção <strong>Outros</strong>.</p>
      <section class="card">${table(
        [
          { label: 'Código', render: (p) => (p.plan_code ? html`<strong class="plan-code">${p.plan_code}</strong>` : html`<span class="warn-text small">sem código</span>`) },
          { label: 'Plano', render: (p) => html`<a href="#" data-view="${p.id}"><strong>${p.name}</strong></a>${p.committee ? html` ${badge('Comitê', 'warn')}` : ''}${p.person_type && p.person_type !== 'ambas' ? html` ${badge(`Só ${p.person_type}`, 'muted')}` : ''}<br><small>${p.administrator_name || p.administrator || '—'}${p.group_code ? ` · grupo ${p.group_code}` : ''}</small>` },
          { label: 'Situação', render: (p) => (admin ? html`<label class="switch" title="${p.active ? 'Desativar o plano' : 'Ativar o plano'}"><input type="checkbox" data-toggle="${p.id}" ${p.active ? 'checked' : ''}><span>${p.active ? 'Ativo' : 'Inativo'}</span></label>` : badge(p.active ? 'Ativo' : 'Inativo', p.active ? 'ok' : 'muted')) },
          { label: 'Segmento', render: (p) => p.category_label || optLabel('categoria_credito', p.category) },
          { label: 'Novo', render: (p) => novoTxt(p) },
          { label: 'TA (%)', render: (p) => p2(p.admin_fee_pct), cls: 'num' },
          { label: 'FR (%)', render: (p) => p2(p.reserve_fund_pct), cls: 'num' },
          { label: 'Prazo', render: (p) => (p.term_months ? `${p.term_months} m` : '—'), cls: 'num' },
          { label: 'Reajuste', render: (p) => p.index_label || '—' },
          { label: 'Adesão', render: (p) => (p.adhesion ? 'Sim' : 'Não') },
          { label: 'R$ Mínimo', render: (p) => (p.credit_min != null ? fmtMoney(p.credit_min) : '—'), cls: 'num' },
          { label: 'R$ Máximo', render: (p) => (p.credit_max != null ? fmtMoney(p.credit_max) : '—'), cls: 'num' },
          { label: '', render: (p) => html`<div class="row-btns"><button class="btn small ghost" data-view="${p.id}">Ver</button>${admin ? html`<button class="btn small" data-edit="${p.id}">Editar</button>` : ''}</div>` },
        ],
        rows,
        { emptyMsg: Object.entries(filter).some(([k, v]) => v && k !== 'dir') ? 'Nenhum plano com estes filtros.' : 'Nenhum plano cadastrado.' },
      )}</section>
      ${admin ? html`<h3 class="section-title">Listas de seleção</h3><div class="cols">
        ${optionListCard('categoria_credito', 'Segmentos de crédito')}
        ${optionListCard('estrategia', 'Estratégias', 'Registradas nas oportunidades, propostas e no simulador; só valem como recomendação após validação do especialista.')}
        ${optionListCard('modalidade_pagamento', 'Modalidades de parcela', 'Use o % no nome (ex.: "Redutor 30%") para o simulador entender o redutor.')}
        ${optionListCard('tipo_contemplacao', 'Tipos de contemplação')}
        ${optionListCard('indice_reajuste', 'Índices de reajuste', 'Modelos de reajuste do plano. O % (taxa do pré-fixado ou estimativa) fica em cada plano; cadastre aqui exceções da administradora.')}
      </div>` : ''}
    </div>`);
    const f = $('[data-f]', view);
    let timer;
    const apply = () => ((filter = Object.fromEntries(new FormData(f).entries())), load());
    f.addEventListener('change', apply);
    f.addEventListener('input', (e) => {
      if (e.target.name !== 'q') return;
      clearTimeout(timer);
      timer = setTimeout(apply, 350);
    });
    f.addEventListener('submit', (e) => e.preventDefault());
  };

  const toggle = (form) => {
    for (const k of ['embedded_bid', 'fixed_bid', 'adhesion', 'fidelity_bid']) {
      const on_ = form[k].checked;
      form.querySelectorAll(`[data-dep="${k}"]`).forEach((el) => {
        el.hidden = !on_;
        el.querySelectorAll('input,select').forEach((i) => (i.disabled = !on_));
      });
    }
    const idx = form.readjustment_index.value;
    form.querySelector('[data-dep=outro]').hidden = idx !== 'outro';
    const pre = idx && isPreIdx(idx);
    const rate = form.querySelector('[data-rate-label]');
    rate.textContent = pre ? 'Taxa pré-fixada (% ao ano) *' : '% ao ano (estimativa, opcional)';
    const reducer = $$('[data-mode]', form).some((c) => c.checked && c.dataset.reducer === '1') || form.reducer_other_pct.value !== '';
    form.querySelector('[data-dep=reducer]').hidden = !reducer;
  };
  const admDays = (id) => adms.find((a) => a.id === Number(id)) || {};
  const form = (p = { active: 1, person_type: 'ambas', installment_modes: ['parcela_integral'] }) =>
    modal({
      title: p.id ? `Editar ${p.name}` : 'Novo plano',
      wide: true,
      body: html`<div class="plan-blocks">
        <section class="plan-block"><h4>Administradora</h4><div class="grid three">
          ${field({ name: 'administrator_id', label: 'Administradora', type: 'select', options: adms.filter((a) => a.active || a.id === p.administrator_id).map((a) => ({ value: a.id, label: a.name })), value: p.administrator_id ?? filter.administrator_id, required: true })}
          ${field({ name: 'name', label: 'Nome do plano', value: p.name, required: true, placeholder: 'Ex.: HS Imóvel 200' })}
          ${field({ name: 'plan_code', label: 'Código do plano', value: p.plan_code, required: true, placeholder: 'Ex.: HS1', help: 'Identifica o plano na proposta e no simulador.' })}
          ${field({ name: 'group_code', label: 'Grupo', value: p.group_code, placeholder: 'Ex.: 1234' })}
          ${field({ name: 'person_type', label: 'Tipo de pessoa', type: 'select', options: PERSON, value: p.person_type || 'ambas', allowEmpty: false })}
          ${field({ name: 'group_status', label: 'Grupo novo ou em andamento', type: 'select', options: GROUP, value: p.group_status, placeholder: 'Não informado' })}
          ${field({ name: 'assembly_day', label: 'Dia da assembleia', type: 'number', min: 1, step: '1', value: p.assembly_day, placeholder: admDays(p.administrator_id).assembly_day ? `padrão: dia ${admDays(p.administrator_id).assembly_day}` : 'padrão da administradora', help: 'Em branco usa o padrão da administradora.' })}
          ${field({ name: 'deadline_day', label: 'Limite de subida (boleto/adesão)', type: 'number', min: 1, step: '1', value: p.deadline_day, placeholder: admDays(p.administrator_id).deadline_day ? `padrão: dia ${admDays(p.administrator_id).deadline_day}` : 'padrão da administradora' })}
          <div class="field flags">
            ${field({ name: 'active', label: 'Plano ativo (aparece na proposta e no simulador)', type: 'checkbox', value: p.active ?? 1 })}
            ${field({ name: 'committee', label: 'Passa por comitê', type: 'checkbox', value: p.committee })}
          </div>
        </div></section>
        <section class="plan-block"><h4>Características</h4><div class="grid three">
          ${field({ name: 'category', label: 'Segmento', type: 'select', options: opts('categoria_credito').concat(p.category && !opts('categoria_credito').some((o) => o.value === p.category) ? [{ value: p.category, label: optLabel('categoria_credito', p.category) }] : []), value: p.category })}
          ${field({ name: 'admin_fee_pct', label: 'Taxa administrativa (%)', type: 'number', step: '0.01', min: 0, value: p.admin_fee_pct })}
          ${field({ name: 'reserve_fund_pct', label: 'Fundo de reserva (%)', type: 'number', step: '0.01', min: 0, value: p.reserve_fund_pct })}
          ${field({ name: 'term_months', label: 'Prazo (meses)', type: 'number', step: '1', min: 1, value: p.term_months })}
          ${field({ name: 'term_options', label: 'Outros prazos disponíveis', value: p.term_options, placeholder: 'Ex.: 180, 200, 220' })}
          ${field({ name: 'insurance_pct', label: 'Seguro prestamista (% a.m.)', type: 'number', step: '0.0001', min: 0, value: p.insurance_pct, help: 'Em branco = sem seguro.' })}
          ${field({ name: 'adhesion', label: 'Cobra adesão', type: 'checkbox', value: p.adhesion })}
          <div data-dep="adhesion">${field({ name: 'adhesion_pct', label: 'Adesão (%)', type: 'number', step: '0.01', min: 0, value: p.adhesion_pct })}</div>
          <div data-dep="adhesion">${field({ name: 'adhesion_months', label: 'Diluição (meses)', type: 'number', step: '1', min: 1, value: p.adhesion_months })}</div>
          ${field({ name: 'readjustment_index', label: 'Índice de reajuste', type: 'select', options: opts('indice_reajuste').concat(p.readjustment_index && !opts('indice_reajuste').some((o) => o.value === p.readjustment_index) ? [{ value: p.readjustment_index, label: optLabel('indice_reajuste', p.readjustment_index) }] : []), value: p.readjustment_index, help: 'Não achou? Cadastre em "Índices de reajuste", abaixo da lista.' })}
          <div class="field"><label data-rate-label>% ao ano</label><input type="number" name="readjustment_rate" step="0.01" value="${p.readjustment_rate ?? ''}" placeholder="Ex.: 4"></div>
          <div data-dep="outro">${field({ name: 'readjustment_other', label: 'Qual índice?', value: p.readjustment_other })}</div>
        </div></section>
        <section class="plan-block"><h4>Modalidade de parcelas</h4>
          <div class="check-row">${opts('modalidade_pagamento').map((o) => html`<label class="check inline"><input type="checkbox" data-mode="${o.value}" data-reducer="${modeIsReducer(o) ? '1' : '0'}" ${(p.installment_modes || []).includes(o.value) ? 'checked' : ''}> ${o.label}</label>`)}</div>
          <div class="grid three">
            ${field({ name: 'reducer_other_pct', label: 'Outro redutor (exceção, %)', type: 'number', step: '0.01', min: 0, value: p.reducer_other_pct, placeholder: 'Ex.: 30', help: 'Redutor fora da lista só deste plano.' })}
            <div data-dep="reducer">${field({ name: 'reducer_base', label: 'O redutor incide sobre', type: 'select', options: BASES, value: p.reducer_base, placeholder: 'Padrão da administradora' })}</div>
          </div>
        </section>
        <section class="plan-block"><h4>Lances</h4><div class="grid three">
          ${field({ name: 'embedded_bid', label: 'Aceita lance embutido', type: 'checkbox', value: p.embedded_bid })}
          <div data-dep="embedded_bid">${field({ name: 'embedded_bid_pct', label: 'Lance embutido (% máx. do crédito)', type: 'number', step: '0.01', min: 0, value: p.embedded_bid_pct })}</div><div></div>
          ${field({ name: 'fixed_bid', label: 'Tem lance fixo', type: 'checkbox', value: p.fixed_bid })}
          <div data-dep="fixed_bid">${field({ name: 'fixed_bid_pct', label: 'Lance fixo (%)', type: 'number', step: '0.01', min: 0, value: p.fixed_bid_pct })}</div><div></div>
          ${field({ name: 'fidelity_bid', label: 'Tem lance fidelidade', type: 'checkbox', value: p.fidelity_bid })}
          <div data-dep="fidelity_bid">${field({ name: 'fidelity_pct', label: 'Fidelidade: % de embutido', type: 'number', step: '0.01', min: 0, value: p.fidelity_pct })}</div>
          <div data-dep="fidelity_bid">${field({ name: 'fidelity_month', label: 'A partir do mês', type: 'number', step: '1', min: 1, value: p.fidelity_month })}</div>
          ${field({ name: 'bid_base', label: 'Base do lance', type: 'select', options: BASES, value: p.bid_base, placeholder: 'Não informada' })}
        </div></section>
        <section class="plan-block"><h4>Crédito</h4><div class="grid three">
          ${field({ name: 'credit_min', label: 'Crédito mínimo (R$)', type: 'money', value: p.credit_min })}
          ${field({ name: 'credit_max', label: 'Crédito máximo (R$)', type: 'money', value: p.credit_max })}
          ${field({ name: 'credit_step', label: 'Incremento (R$)', type: 'money', value: p.credit_step, help: 'Em branco = valor livre dentro da faixa.' })}
        </div>
        <p class="hint">Ex.: HS de R$ 100.000 a R$ 180.000 de R$ 10.000 em R$ 10.000 (100, 110, 120… 180 mil).</p></section>
        <section class="plan-block"><h4>Observações</h4>
          ${field({ name: 'notes', label: 'Observações', type: 'textarea', value: p.notes, full: true, placeholder: 'Regras do grupo, documentos exigidos, exceções combinadas com a administradora…' })}
          ${p.description ? field({ name: 'description', label: 'Descrição (cadastro antigo)', type: 'textarea', value: p.description, full: true }) : ''}
        </section>
        <details class="plan-block"><summary><h4>Comissão específica do plano (opcional)</h4></summary>
          ${scheduleEditor('commission_schedule', p.commission_schedule || [], { title: 'Parcelas da comissão (% do crédito)', help: 'Deixe sem parcelas para usar a tabela da administradora.' })}
        </details>
      </div>`,
      onMount(f) {
        bindSchedules(f);
        toggle(f);
        f.addEventListener('change', () => toggle(f));
        f.addEventListener('input', (e) => e.target.name === 'reducer_other_pct' && toggle(f));
      },
      async onSubmit(d, f) {
        const modes = $$('[data-mode]', f).filter((c) => c.checked).map((c) => c.dataset.mode);
        await post('/api/planos', { ...d, id: p.id, installment_modes: modes, commission_schedule: readSchedule(f, 'commission_schedule') });
        toast('Plano salvo.');
        await refreshMeta();
        return true;
      },
    });
  const sheet = (p) =>
    modal({
      title: `${p.plan_code ? `${p.plan_code} · ` : ''}${p.name}`,
      wide: true,
      body: html`${planSheet(p)}${admin ? html`<p class="hint">Para alterar, use <strong>Editar</strong> na lista.</p>` : ''}`,
    });
  on(view, 'click', '[data-act=new]', async () => (await form()) && load());
  on(view, 'click', '[data-act=clear]', () => {
    filter = { administrator_id: '', active: '', category: '', group_status: '', committee: '', credit_from: '', credit_to: '', q: '', sort: '', dir: 'asc' };
    load();
  });
  on(view, 'change', '[data-toggle]', async (e, c) => {
    try {
      await post('/api/planos', { id: Number(c.dataset.toggle), active: c.checked });
      toast(c.checked ? 'Plano ativado: já aparece na proposta e no simulador.' : 'Plano desativado: deixa de aparecer em novas propostas.');
      await refreshMeta();
      load();
    } catch (ex) {
      c.checked = !c.checked;
      toastError(ex);
    }
  });
  on(view, 'click', '[data-view]', (e, b) => {
    e.preventDefault();
    sheet(rows.find((p) => p.id === Number(b.dataset.view)));
  });
  on(view, 'click', '[data-edit]', async (e, b) => (await form(rows.find((p) => p.id === Number(b.dataset.edit)))) && load());
  if (admin) bindOptionList(view, load);
  await load();
}
