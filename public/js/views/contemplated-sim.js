// Simulador · módulo contemplado: o cliente primeiro (obrigatório), depois as cartas pelos filtros de qualificação
// (segmento, crédito com margem, entrada disponível, parcela que cabe no bolso e prazo mínimo: cota ou junção, sempre da
// mesma administradora e do mesmo segmento, a mais próxima quando não há exata) ou escolhidas na lista, o resumo com a comissão e a proposta por link, que cai em Propostas.
import { get, post } from '../api.js';
import { html, render, $, $$, on, toast, toastError, selectOptions, empty, can, fmtDateTime, formData, fmtMoneyInput } from '../ui.js';
import { icon } from '../icons.js';
import { linkUrl, proposalWhatsapp } from '../proposal-actions.js';
import { copyBox, bindCopy } from './record-tabs.js';
import { BRL, BRL0, pct, pctN, parcelText, segBadge, segIcon, getCommission, commissionRuler, bindRuler, cart, summaryBody, pickClient, openLetter } from './contemplated-shared.js';
import { tabs } from './contemplated.js';

const MARGINS = [1, 2, 3, 5, 10];
const ENTRIES = [50000, 100000, 200000];
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const milText = (v) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : `${Math.round(v / 1000)} mil`);

export async function show(view, { cfg, params = {} }) {
  const ctx = { cfg, commission: () => getCommission(cfg) };
  if (params.comissao !== undefined && Number.isFinite(Number(params.comissao))) sessionStorage.setItem('vero_cont_comissao', String(Math.max(0, Math.min(20, Number(params.comissao)))));
  const st = {
    client: null,
    ids: params.cartas ? String(params.cartas).split(',').map(Number).filter((n) => n > 0).slice(0, 12) : cart.ids(),
    segmento: params.segmento || '',
    administradora: params.administradora || '',
    // Filtros para qualificação (etapa 2): crédito com margem, entrada disponível, parcela que cabe e prazo mínimo
    q: { credito: num(params.credito), margem: num(params.margem) ?? 3, entrada: num(params.entrada), parcela: num(params.parcela), prazo_min: num(params.prazo_min) },
    sug: null,
    manual: !!params.cartas,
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
    <div class="page-head"><div><h1>Simulador · Contemplada</h1><p class="muted">Segundo módulo do simulador: escolha o cliente, diga o que ele procura (segmento, crédito, entrada e parcela) e use a carta ou a junção sugerida (ou escolha na lista); depois gere a proposta por link. Sem cliente, a proposta não é gerada.</p></div>
      <div class="actions"><a class="btn ghost" href="#/ferramentas">${icon('voltar', 15)} Ferramentas</a></div></div>
    ${tabs(cfg, 'simulador')}
    <ol class="ct-steps">
      <li class="ct-step" data-step-client></li>
      <li class="ct-step" data-step-cards></li>
      <li class="ct-step"><header><span class="ct-step-n">3</span><h2>Resumo e proposta</h2>${commissionRuler(cfg, ctx.commission(), { inline: true })}</header>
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

  // Etapa 2: filtros para qualificação (visual e rápido) e, embaixo, a lista para escolher à mão
  const drawCards = async () => {
    const box = $('[data-step-cards]', view);
    const det = $('[data-sim-manual]', box);
    if (det) st.manual = det.open;
    const q = st.q;
    render(box, html`<header><span class="ct-step-n">2</span><h2>Cartas</h2><span class="muted small" data-sim-count>${st.ids.length} selecionada(s)</span>
        ${st.ids.length ? html`<button type="button" class="btn ghost small" data-sim-clear>Limpar seleção</button>` : ''}</header>
      <form class="ct-qual" data-sim-q autocomplete="off">
        <div class="ct-qual-seg"><span class="ct-qual-label">Segmento</span>
          <div class="seg" role="group" aria-label="Segmento">${[['', 'Todos'], ...Object.entries(cfg.segments)].map(([k, label]) => html`<button type="button" class="btn ${st.segmento === k ? 'active' : ''}" data-q-seg="${k}" aria-pressed="${st.segmento === k ? 'true' : 'false'}">${k ? segIcon(k, 15) : ''} ${label}</button>`)}</div></div>
        <div class="ct-qual-grid">
          <div class="field ct-qual-main"><label for="q_credito">Crédito desejado <span class="req">*</span></label>
            <div class="money-input"><span aria-hidden="true">R$</span><input type="text" inputmode="decimal" data-money id="q_credito" name="credito" value="${fmtMoneyInput(q.credito)}" placeholder="300.000,00"></div>
            <div class="chips ct-chips" role="group" aria-label="Margem do crédito">${MARGINS.map((m) => html`<button type="button" class="chip ${q.margem === m ? 'active' : ''}" data-q-margin="${m}" title="Crédito de ${pctN(100 - m)} a ${pctN(100 + m)} do pedido">±${m}%</button>`)}</div></div>
          <div class="field"><label for="q_entrada">Entrada disponível</label>
            <div class="money-input"><span aria-hidden="true">R$</span><input type="text" inputmode="decimal" data-money id="q_entrada" name="entrada" value="${fmtMoneyInput(q.entrada)}" placeholder="sem limite"></div>
            <div class="chips ct-chips" role="group" aria-label="Entrada rápida">${ENTRIES.map((v) => html`<button type="button" class="chip ${q.entrada === v ? 'active' : ''}" data-q-entry="${v}">${milText(v)}</button>`)}</div></div>
          <div class="field"><label for="q_parcela">Parcela que cabe no bolso</label>
            <div class="money-input"><span aria-hidden="true">R$</span><input type="text" inputmode="decimal" data-money id="q_parcela" name="parcela" value="${fmtMoneyInput(q.parcela)}" placeholder="sem limite"></div>
            <small class="muted">A soma das parcelas, se for junção.</small></div>
          <div class="field"><label for="q_adm">Administradora</label><select id="q_adm" name="administradora" data-sim-admins><option value="">Todas</option></select></div>
          <div class="field"><label for="q_prazo">Prazo mínimo (meses)</label><input type="number" inputmode="numeric" id="q_prazo" name="prazo_min" min="1" max="600" step="1" value="${q.prazo_min ?? ''}" placeholder="qualquer">
            <small class="muted">Vale para cada carta.</small></div>
        </div>
        <div class="ct-qual-actions"><button type="submit" class="btn primary">${icon('buscar', 15)} Buscar cartas</button>
          <span class="muted small">Cota ou junção, a de menor CET primeiro. A junção usa só cartas da mesma administradora e do mesmo segmento. Sem nenhuma exata, mostra as mais próximas. A comissão da régua (${pctN(ctx.commission())}) entra na entrada.</span></div>
      </form>
      <div data-sim-sug>${st.sug ? sugBox(st.sug) : ''}</div>
      <details class="ct-manual" data-sim-manual ${st.manual ? 'open' : ''}>
        <summary>Escolher as cartas na lista</summary>
        <form class="filters ct-filters" data-sim-f>
          <label>Ordenar por<select name="ordem">${selectOptions([{ value: 'cet', label: 'Menor CET' }, { value: 'entrada_pct', label: 'Menor entrada' }, { value: 'parcela', label: 'Menor parcela' }, { value: 'credito', label: 'Maior crédito' }], st.ordem || 'cet', { allowEmpty: false })}</select></label>
          <span class="muted small">Segmento e administradora dos filtros acima.</span>
        </form>
        <div data-sim-list><div class="loading">Carregando…</div></div>
      </details>`);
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

  // Resultado da busca: cada opção (cota ou junção) em um cartão, com o quanto foge do pedido
  const sugBox = (r) => {
    const t = r.target;
    const ask = `crédito de ${BRL0(t.credito)} ±${pctN(t.margem)}${t.entrada != null ? `, entrada até ${BRL0(t.entrada)}` : ''}${t.parcela != null ? `, parcela até ${BRL0(t.parcela)}` : ''}${t.prazo_min ? `, prazo de ${t.prazo_min} meses ou mais` : ''}`;
    if (!r.options.length) {
      return html`<div class="alert warn small">Nenhuma carta ou junção perto do pedido (${ask}) entre as ${r.pool} carta(s) disponíveis${t.segmento ? ` de ${cfg.segments[t.segmento].toLowerCase()}` : ''}. Aumente a margem ou a entrada, diminua o prazo mínimo ou escolha na lista abaixo.</div>`;
    }
    const head = r.mode === 'exato'
      ? html`<p class="ct-sug-head ok-text">${icon('confirmar', 15)} <strong>${r.options.length} opção(ões) dentro do pedido</strong> <span class="muted">(${ask}) · a de menor CET primeiro</span></p>`
      : r.mode === 'proximo'
        ? html`<p class="ct-sug-head warn-text">${icon('bandeira', 15)} <strong>Nenhuma exata no ${ask}.</strong> As mais próximas, dentro da entrada e da parcela:</p>`
        : html`<p class="ct-sug-head warn-text">${icon('bandeira', 15)} <strong>Nenhuma dentro da entrada e da parcela informadas.</strong> As mais próximas passam um pouco (a diferença está em cada uma):</p>`;
    return html`${head}${r.truncated ? html`<p class="small warn-text">Estoque grande: a busca parou no limite. Escolha o segmento ou a administradora para refinar.</p>` : ''}
      <div class="ct-sug-grid">${r.options.map((o, i) => {
        const tt = o.totals;
        const f = o.fit;
        const single = tt.count === 1;
        const picked = st.ids.length && st.ids.length === o.items.length && o.items.every((x) => st.ids.includes(x.id));
        return html`<article class="ct-sug ${i === 0 ? 'best' : ''} ${picked ? 'picked' : ''}">
          <header><span class="ct-sug-kind">${single ? 'Cota' : 'Junção'}</span>${i === 0 ? html`<span class="badge ok">${r.mode === 'exato' ? 'Menor CET' : 'Mais próxima'}</span>` : ''}${o.warnings.length ? html`<span class="badge warn" title="${o.warnings.join(' ')}">${o.warnings.length} aviso(s)</span>` : ''}</header>
          <div class="ct-sug-credit"><strong>${BRL0(tt.credit)}</strong><span class="ct-fit ${f.in_margin ? 'ok' : 'off'}">${f.credit_diff === 0 ? 'no valor pedido' : `${f.credit_diff > 0 ? '+' : '−'}${BRL0(Math.abs(f.credit_diff))} (${f.credit_pct > 0 ? '+' : '−'}${pct(Math.abs(f.credit_pct), 1)})`}</span></div>
          <dl class="ct-sug-kv">
            <div><dt>Entrada</dt><dd>${BRL0(tt.down_payment)} <small>${pct(tt.entry_pct, 1)}</small>${f.entry_over ? html`<em class="ct-over">${BRL0(f.entry_over)} acima</em>` : ''}</dd></div>
            <div><dt>Parcela inicial</dt><dd>${BRL0(tt.installment_initial)}${f.installment_over ? html`<em class="ct-over">${BRL0(f.installment_over)} acima</em>` : ''}</dd></div>
            <div><dt>CET</dt><dd>${tt.cet_month != null ? `${pct(tt.cet_month)} a.m.` : '—'}</dd></div>
            <div><dt>Prazo</dt><dd>${tt.term ? `${tt.term} meses` : '—'}</dd></div>
          </dl>
          <p class="ct-sug-adm">${segIcon(o.segments[0], 13)} <strong>${o.administrators.join(' + ')}</strong> <span class="muted">${o.segments.map((s) => cfg.segments[s] || s).join(' + ')}</span></p>
          ${single ? '' : html`<details class="ct-sug-items"><summary>Ver as cartas</summary><ul>${o.items.map((l) => html`<li data-letter-row="${l.id}" tabindex="0"><strong>${l.code}</strong> ${BRL0(l.credit)} · entrada ${BRL0(l.down_payment)} · ${parcelText(l)} <small class="muted">· ${l.partner_name || 'manual'}</small></li>`)}</ul></details>`}
          <div class="ct-sum-actions">${single ? html`<button type="button" class="btn small" data-sug-letter="${o.items[0].id}">Ver carta ${o.items[0].code}</button>` : ''}<button type="button" class="btn small primary" data-sug-use="${i}" ${picked ? 'disabled' : ''}>${picked ? `${icon('confirmar', 13)} No simulador` : 'Usar esta'}</button></div>
        </article>`;
      })}</div>`;
  };

  const search = async () => {
    const form = $('[data-sim-q]', view);
    const d = formData(form);
    st.q.credito = num(d.credito);
    st.q.entrada = num(d.entrada);
    st.q.parcela = num(d.parcela);
    st.q.prazo_min = num(d.prazo_min);
    st.administradora = d.administradora || '';
    if (!(st.q.credito > 0)) {
      toast('Informe o crédito que o cliente procura.', 'error');
      $('#q_credito', view)?.focus();
      return;
    }
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    for (const [k, v] of Object.entries({ credito: st.q.credito, margem: st.q.margem, entrada: st.q.entrada, parcela: st.q.parcela, prazo_min: st.q.prazo_min, segmento: st.segmento })) {
      if (v == null || v === '') q.delete(k);
      else q.set(k, String(v));
    }
    history.replaceState(null, '', `#/contemplada/simulador?${q}`);
    const out = $('[data-sim-sug]', view);
    render(out, html`<p class="muted">Procurando no estoque…</p>`);
    try {
      st.sug = await post('/api/contempladas/sugestoes', { credito: st.q.credito, margem: st.q.margem, entrada: st.q.entrada, parcela: st.q.parcela, segmento: st.segmento || null, administradora: st.administradora || null, prazo_min: st.q.prazo_min, comissao: ctx.commission() });
    } catch (e) {
      render(out, html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    render(out, sugBox(st.sug));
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
    const ready = !!st.client && can.write() && !sum.mixed;
    render(box, html`${summaryBody(sum, cfg)}
      ${st.result ? resultBox(st.result) : html`<div class="ct-sum-actions">
        ${!st.client ? html`<span class="warn-text small">${icon('bandeira', 13)} Escolha o cliente (passo 1) para gerar a proposta.</span>` : ''}
        ${sum.mixed ? html`<span class="warn-text small">${icon('bandeira', 13)} Junção só com cartas da mesma administradora e do mesmo segmento: ajuste a seleção no passo 2.</span>` : ''}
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
    st.manual = true;
    drawCards();
  });
  on(view, 'submit', '[data-sim-q]', (e) => {
    e.preventDefault();
    search();
  });
  on(view, 'click', '[data-q-seg]', (e, b) => {
    st.segmento = b.dataset.qSeg;
    const d = formData($('[data-sim-q]', view));
    Object.assign(st.q, { credito: num(d.credito), entrada: num(d.entrada), parcela: num(d.parcela), prazo_min: num(d.prazo_min) });
    st.administradora = '';
    drawCards().then(() => (st.q.credito > 0 ? search() : null));
  });
  on(view, 'click', '[data-q-margin]', (e, b) => {
    st.q.margem = Number(b.dataset.qMargin);
    $$('[data-q-margin]', view).forEach((x) => x.classList.toggle('active', x === b));
    if (num(formData($('[data-sim-q]', view)).credito) > 0) search();
  });
  on(view, 'click', '[data-q-entry]', (e, b) => {
    const input = $('#q_entrada', view);
    input.value = fmtMoneyInput(Number(b.dataset.qEntry));
    $$('[data-q-entry]', view).forEach((x) => x.classList.toggle('active', x === b));
    if (num(formData($('[data-sim-q]', view)).credito) > 0) search();
  });
  on(view, 'change', '[data-sim-q] select[name="administradora"]', (e, sel) => {
    st.administradora = sel.value;
    drawCards().then(() => (st.q.credito > 0 ? search() : null));
  });
  on(view, 'click', '[data-sug-use]', (e, b) => {
    const opt = st.sug.options[Number(b.dataset.sugUse)];
    st.ids = opt.items.map((x) => x.id);
    st.result = null;
    refresh().then(() => $('[data-step-sum]', view)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    toast(opt.items.length === 1 ? 'Cota incluída no simulador.' : 'Junção incluída no simulador.');
  });
  on(view, 'click', '[data-sug-letter]', (e, b) => openLetter(b.dataset.sugLetter, ctx));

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
    $('[data-sim-count]', view).textContent = `${st.ids.length} selecionada(s)`;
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
    refresh().then(() => (st.sug ? search() : null));
  });
  drawClient();
  await refresh();
  if (st.q.credito > 0) search();
  if (!st.client) setTimeout(() => $('[data-pick-client]', view)?.focus(), 50);
  return undefined;
}

export { pctN, fmtDateTime };
