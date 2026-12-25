// Contemplada: peças comuns às telas do módulo (régua de comissão, carrinho da junção manual, resumo da junção,
// ficha da carta, cadastro manual, disparo para a comunidade e escolha do cliente).
import { get, post, patch, put } from '../api.js';
import { html, render, raw, $, $$, on, modal, field, toast, toastError, fmtDateTime, relTime, selectOptions, empty, badge } from '../ui.js';
import { icon } from '../icons.js';

/* ------------------------- Formatação ------------------------- */

const isNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
export const BRL = (v) => (isNum(v) ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—');
/** Valor em reais sem centavos (cartões e listas). */
export const BRL0 = (v) => (isNum(v) ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : '—');
export const pct = (v, d = 2) => (isNum(v) ? `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })}%` : '—');
export const pctN = (v) => pct(v, Number(v) % 1 ? 1 : 0);
export const parcelText = (l) => (l.term && isNum(l.installment) ? `${l.term}x ${BRL(l.installment)}` : l.term ? `${l.term} meses` : '—');
export const rangeLabel = (r) => (r.from === r.to ? `Mês ${r.from}` : `Meses ${r.from} a ${r.to}`);
const SEG_ICON = { imovel: 'consorcio', veiculo: 'carro', servico: 'ferramentas' };
export const segIcon = (seg, size = 14) => icon(SEG_ICON[seg] || 'consorcio', size);
export const segBadge = (l) => html`<span class="badge ct-seg seg-${l.segment}">${l.segment_label || l.segment}</span>`;
const STATUS_KIND = { disponivel: 'ok', reservada: 'warn', vendida: 'muted', indisponivel: 'muted' };
export const statusBadge = (l) => badge(l.status_label || l.status, STATUS_KIND[l.status] || '');
export const staleBadge = (l) => (l.stale ? html`<span class="badge warn" title="A última coleta deste parceiro falhou: confirme a disponibilidade antes de oferecer.">dado desatualizado</span>` : '');
/** Link para abrir a conversa no WhatsApp (com a mensagem pronta, quando houver). Nada é enviado sozinho. */
export const waUrl = (phone, text = '') => {
  const d = String(phone || '').replace(/\D/g, '');
  return d ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null;
};
/** Segmento em texto curto com ícone (linha de baixo da carta, na tabela do painel). */
export const segLine = (l) => html`<span class="ct-segtxt seg-${l.segment}">${segIcon(l.segment, 12)}${l.segment_label || l.segment}</span>`;
/**
 * Fonte na tabela do painel: só o parceiro de onde a carta foi extraída e, embaixo, a data e a hora da extração.
 * A configuração e os outros parceiros com a mesma carta ficam no título (passando o mouse) e na ficha da carta.
 */
export const sourceMini = (l) => {
  const name = l.partner_name || (l.origin === 'manual' ? 'Cadastro manual' : '—');
  const tip = [name, l.source_name, l.also_in?.length ? `também em ${l.also_in.join(', ')}` : '', l.stale ? 'dado desatualizado: a última coleta deste parceiro falhou' : ''].filter(Boolean).join(' · ');
  return html`<div class="ct-src-mini" title="${tip}"><span class="ct-src-name">${name}</span><small>${fmtDateTime(l.extracted_at)}${l.stale ? html` <span class="ct-stale-dot">desatualizado</span>` : ''}</small></div>`;
};
/** Fonte da carta (só para a equipe): parceiro, outros parceiros com a mesma carta e data/hora da extração. */
export const sourceCell = (l) => html`<div class="ct-src"><strong>${l.partner_name || (l.origin === 'manual' ? 'Cadastro manual' : '—')}</strong>${l.source_name ? html`<small>${l.source_name}</small>` : ''}${l.also_in?.length ? html`<small title="A mesma carta aparece nestes parceiros">também em ${l.also_in.join(', ')}</small>` : ''}<small title="${fmtDateTime(l.extracted_at)}">${l.origin === 'manual' ? 'cadastrada' : 'extraída'} ${fmtDateTime(l.extracted_at)}</small>${staleBadge(l)}</div>`;

/* ------------------------- Configuração da tela ------------------------- */

let cfgCache = null;
let cfgAt = 0;
export async function loadConfig(force = false) {
  if (!force && cfgCache && Date.now() - cfgAt < 60000) return cfgCache;
  cfgCache = await get('/api/contempladas/config');
  cfgAt = Date.now();
  return cfgCache;
}
export const resetConfig = () => {
  cfgCache = null;
};

/* ------------------------- Régua de comissão ------------------------- */

const COMM_KEY = 'vero_cont_comissao';
/** Régua de comissão: de 0 a 10%, de 0,1 em 0,1. */
export const COMM_MAX = 10;
const clampComm = (v) => Math.round(Math.max(0, Math.min(COMM_MAX, Number(v) || 0)) * 10) / 10;
/** Percentual com uma casa (3,0%), como na régua. */
export const pct1 = (v) => `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
/** Comissão escolhida na régua (vale para o painel, o ranking, a junção e o simulador até fechar a aba). */
export function getCommission(cfg) {
  const raw0 = sessionStorage.getItem(COMM_KEY);
  const n = raw0 === null ? NaN : Number(raw0);
  return clampComm(Number.isFinite(n) ? n : Number(cfg?.commission?.pct) || 0);
}
export const setCommission = (v) => sessionStorage.setItem(COMM_KEY, String(clampComm(v)));
const baseWord = (cfg) => (cfg.commission.base === 'credito' ? 'crédito' : 'entrada');

/** Linha da comissão: "entrada de R$ 100.000 + 3% → vende por R$ 103.000 e ganha R$ 3.000". */
export function commissionLine(cfg, value, { entry = null, credit = null } = {}) {
  const onCredit = cfg.commission.base === 'credito';
  if (entry == null) {
    const ex = 100000;
    const gain = (ex * value) / 100;
    return onCredit
      ? `Exemplo: carta de ${BRL0(ex)} de crédito + ${pctN(value)} → a entrada sobe ${BRL0(gain)} e a Vero ganha ${BRL0(gain)}.`
      : `Exemplo: entrada de ${BRL0(ex)} + ${pctN(value)} → a carta é vendida por ${BRL0(ex + gain)} e a Vero ganha ${BRL0(gain)}.`;
  }
  const gain = ((onCredit ? credit : entry) * value) / 100;
  return `Comissão de ${pctN(value)} sobre ${onCredit ? `o crédito de ${BRL(credit)}` : `a entrada de ${BRL(entry)}`}: a entrada vai para ${BRL(entry + gain)} e a Vero ganha ${BRL(gain)}.`;
}

/**
 * Régua de comissão discreta: um controle curto no canto direito do topo da tela (no simulador, ao lado do resumo).
 * O objetivo é o painel, não a régua: o texto de explicação fica no título (passando o mouse).
 */
export function commissionRuler(cfg, value, { inline = false } = {}) {
  const tip = `Comissão somada à entrada de todas as cartas e junções (calculada sobre ${cfg.commission.base === 'credito' ? 'o crédito' : 'a entrada'}). ${commissionLine(cfg, value)}`;
  return html`<div class="ct-comm-mini ${inline ? 'inline' : ''}" data-comm title="${tip}">
    <label for="ct-comm-range">Comissão</label>
    <input id="ct-comm-range" type="range" min="0" max="${COMM_MAX}" step="0.1" value="${clampComm(value)}" data-comm-range aria-label="Comissão em porcentagem, de 0 a ${COMM_MAX}%">
    <output data-comm-out for="ct-comm-range">${pct1(value)}</output>
  </div>`;
}

/** Liga a régua: atualiza o número na hora e chama onChange (com uma pequena espera enquanto arrasta). */
export function bindRuler(root, cfg, onChange) {
  let t;
  const apply = (v, now) => {
    const n = clampComm(v);
    setCommission(n);
    $$('[data-comm-out]', root).forEach((o) => (o.textContent = pct1(n)));
    $$('[data-comm]', root).forEach((b) => (b.title = `Comissão somada à entrada de todas as cartas e junções (calculada sobre ${cfg.commission.base === 'credito' ? 'o crédito' : 'a entrada'}). ${commissionLine(cfg, n)}`));
    $$('[data-comm-range]', root).forEach((r) => {
      if (Number(r.value) !== n) r.value = String(n);
    });
    clearTimeout(t);
    t = setTimeout(() => onChange(n), now ? 0 : 350);
  };
  on(root, 'input', '[data-comm-range]', (e, el) => apply(el.value, false));
  on(root, 'change', '[data-comm-range]', (e, el) => apply(el.value, true));
}

/* ------------------------- Carrinho da junção manual ------------------------- */

const CART_KEY = 'vero_cont_carrinho';
const MIN_KEY = 'vero_cont_carrinho_min';
export const cart = {
  ids() {
    try {
      const a = JSON.parse(sessionStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(a) ? a.map(Number).filter((n) => n > 0) : [];
    } catch {
      return [];
    }
  },
  save(ids) {
    sessionStorage.setItem(CART_KEY, JSON.stringify([...new Set(ids.map(Number))].filter((n) => n > 0).slice(0, 12)));
    document.dispatchEvent(new CustomEvent('cont-cart'));
  },
  has: (id) => cart.ids().includes(Number(id)),
  toggle(id) {
    const s = cart.ids();
    const n = Number(id);
    if (s.includes(n)) cart.save(s.filter((x) => x !== n));
    else if (s.length >= 12) {
      toast('Uma junção tem no máximo 12 cartas.', 'error');
      return false;
    } else cart.save([...s, n]);
    return true;
  },
  clear: () => cart.save([]),
};

/** Marca as caixas de seleção das cartas que estão no carrinho (lista, destaques e ranking). */
export function syncChecks(root) {
  const ids = cart.ids();
  $$('[data-pick-letter]', root).forEach((c) => {
    const inCart = ids.includes(Number(c.dataset.pickLetter));
    if (c.type === 'checkbox') c.checked = inCart;
    else {
      c.classList.toggle('active', inCart);
      c.setAttribute('aria-pressed', inCart ? 'true' : 'false');
    }
    c.closest('[data-letter-row]')?.classList.toggle('picked', inCart);
  });
}
/** Botão "+ junção" de uma carta (compact: só o ícone, para os cartões de destaque). */
export const pickButton = (l, { compact = false } = {}) => html`<button type="button" class="ct-pick ${compact ? 'compact' : ''} ${cart.has(l.id) ? 'active' : ''}" data-pick-letter="${l.id}" aria-pressed="${cart.has(l.id) ? 'true' : 'false'}" aria-label="Selecionar a carta ${l.code} para a junção" title="Selecionar para a junção, o simulador ou a comunidade">${icon('adicionar', 14)}${compact ? '' : html`<span>junção</span>`}</button>`;

/**
 * Painel lateral do carrinho (como um carrinho de compras): as cartas escolhidas, as somas e as ações
 * (ver a junção, levar ao simulador, disparo para a comunidade). ctx: { cfg, commission() }.
 * Devolve a função que desliga o painel (chamada ao sair da tela).
 */
export function mountCart(root, ctx) {
  const box = document.createElement('aside');
  box.className = 'ct-cart';
  box.setAttribute('aria-label', 'Cartas selecionadas para a junção');
  box.hidden = true;
  root.appendChild(box);
  let seq = 0;
  const draw = async () => {
    const ids = cart.ids();
    syncChecks(root);
    if (!ids.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const min = sessionStorage.getItem(MIN_KEY) === '1';
    box.classList.toggle('min', min);
    const my = ++seq;
    let sum;
    try {
      sum = await post('/api/contempladas/juncao', { ids, comissao: ctx.commission() });
    } catch (e) {
      if (my !== seq) return;
      render(box, html`<header><strong>Junção</strong><button type="button" class="icon" data-cart-clear title="Limpar a seleção">×</button></header>
        <p class="small danger-text">${e.message}</p><p class="small muted">Alguma carta saiu do estoque. Limpe a seleção e escolha de novo.</p>`);
      return;
    }
    if (my !== seq) return;
    const t = sum.totals;
    render(box, html`<header>
        <button type="button" class="ct-cart-toggle" data-cart-min aria-expanded="${min ? 'false' : 'true'}">${icon('selecionar', 16)}<strong>Junção · ${t.count} carta(s)</strong><span class="muted small">${BRL0(t.credit)}</span></button>
        <button type="button" class="icon" data-cart-clear title="Limpar a seleção" aria-label="Limpar a seleção">×</button>
      </header>
      <div class="ct-cart-body">
        <ul class="ct-cart-list">${sum.items.map((l) => html`<li><div><strong>${l.code}</strong> <small class="muted">${l.administrator_name}</small><small>${BRL0(l.credit)} · entrada ${BRL0(l.down_payment)} · ${parcelText(l)}</small><small class="muted">${l.partner_name || 'manual'}</small></div><button type="button" class="icon" data-cart-del="${l.id}" aria-label="Tirar ${l.code} da junção">×</button></li>`)}</ul>
        <dl class="ct-cart-tot">
          <div><dt>Crédito total</dt><dd>${BRL(t.credit)}</dd></div>
          <div><dt>Entrada total</dt><dd>${BRL(t.down_payment)} <small>${pct(t.entry_pct, 1)}</small></dd></div>
          <div><dt>Parcela inicial</dt><dd>${BRL(t.installment_initial)}</dd></div>
          <div><dt>CET</dt><dd>${t.cet_month != null ? `${pct(t.cet_month)} a.m.` : '—'}</dd></div>
        </dl>
        ${t.commission_value ? html`<p class="ct-cart-gain">Comissão (${pctN(sum.commission.pct)}): <strong>${BRL(t.commission_value)}</strong></p>` : ''}
        ${sum.warnings.length ? html`<p class="small warn-text">${icon('bandeira', 13)} ${sum.warnings.length} aviso(s): veja na junção.</p>` : ''}
        <div class="ct-cart-actions">
          <button type="button" class="btn primary" data-cart-ok>OK · ver junção</button>
          <button type="button" class="btn" data-cart-sim>${icon('simulador', 15)} Simulador</button>
          <button type="button" class="btn" data-cart-wa>${icon('whatsapp', 15)} Comunidade</button>
        </div>
      </div>`);
  };
  on(box, 'click', '[data-cart-del]', (e, b) => cart.toggle(b.dataset.cartDel));
  on(box, 'click', '[data-cart-clear]', () => cart.clear());
  on(box, 'click', '[data-cart-min]', () => {
    sessionStorage.setItem(MIN_KEY, sessionStorage.getItem(MIN_KEY) === '1' ? '0' : '1');
    draw();
  });
  on(box, 'click', '[data-cart-ok]', () => openSummary(cart.ids(), ctx));
  on(box, 'click', '[data-cart-sim]', () => goSimulator(cart.ids(), ctx));
  on(box, 'click', '[data-cart-wa]', () => openCommunity(cart.ids(), ctx));
  on(root, 'click', '[data-pick-letter]', (e, el) => {
    e.stopPropagation();
    if (!cart.toggle(el.dataset.pickLetter) && el.type === 'checkbox') el.checked = false;
  });
  const listener = () => draw();
  document.addEventListener('cont-cart', listener);
  draw();
  return { redraw: draw, stop: () => document.removeEventListener('cont-cart', listener) };
}

export function goSimulator(ids, ctx, contactId = null) {
  const q = new URLSearchParams();
  if (ids?.length) q.set('cartas', ids.join(','));
  q.set('comissao', String(ctx.commission()));
  if (contactId) q.set('cliente', String(contactId));
  location.hash = `#/contemplada/simulador?${q}`;
}

/* ------------------------- Resumo da junção ------------------------- */

/** Corpo do resumo de uma junção: somas, comissão, avisos, valores de cada carta e o fluxo das parcelas por faixa de meses. */
export function summaryBody(sum, cfg, { showPartner = true } = {}) {
  const t = sum.totals;
  const single = t.count === 1;
  return html`<div class="ct-sum">
    <div class="ct-kpis">
      <div class="ct-kpi dark"><span>${single ? 'Crédito' : 'Crédito total'}</span><strong>${BRL(t.credit)}</strong>${single ? '' : html`<small>${t.count} cartas</small>`}</div>
      <div class="ct-kpi"><span>${single ? 'Entrada' : 'Entrada total'}</span><strong>${BRL(t.down_payment)}</strong><small>${pct(t.entry_pct, 1)} do crédito</small></div>
      <div class="ct-kpi"><span>Parcela inicial</span><strong>${BRL(t.installment_initial)}</strong><small>${t.term ? `${t.term} meses` : 'prazo não informado'}</small></div>
      <div class="ct-kpi"><span>Saldo devedor</span><strong>${BRL(t.balance)}</strong><small>${pct(t.balance_pct, 1)} do crédito</small></div>
      <div class="ct-kpi"><span>CET</span><strong>${t.cet_month != null ? `${pct(t.cet_month)} a.m.` : '—'}</strong><small>${t.cet_year != null ? `${pct(t.cet_year)} a.a.` : 'sem prazo/parcela em alguma carta'}</small></div>
    </div>
    ${t.commission_value ? html`<p class="ct-comm-line strong">${commissionLine(cfg, sum.commission.pct, { entry: t.down_payment_base, credit: t.credit })}</p>` : html`<p class="ct-comm-line">Sem comissão nesta simulação (régua em 0%).</p>`}
    ${sum.warnings.length ? html`<div class="alert warn small"><ul class="ct-warn">${sum.warnings.map((w) => html`<li>${w}</li>`)}</ul></div>` : ''}
    <h3 class="block-title">${single ? 'A carta' : `Cartas da junção (${t.count})`}</h3>
    <div class="table-wrap"><table class="compact ct-sum-table">
      <thead><tr><th>Carta</th><th>Administradora</th>${showPartner ? html`<th>Parceiro (fonte)</th>` : ''}<th class="num">Crédito</th><th class="num">Entrada</th><th class="num">Parcelas</th><th class="num">Saldo</th><th class="num">CET a.m.</th></tr></thead>
      <tbody>${sum.items.map((l) => html`<tr><td data-label="Carta"><strong>${l.code}</strong> ${segBadge(l)}</td><td data-label="Administradora">${l.administrator_name}</td>${showPartner ? html`<td data-label="Parceiro (fonte)">${l.partner_name || 'manual'}${l.stale ? html` ${staleBadge(l)}` : ''}</td>` : ''}
        <td data-label="Crédito" class="num">${BRL(l.credit)}</td><td data-label="Entrada" class="num">${BRL(l.down_payment)}${l.commission_value ? html`<small class="ct-sub">+${BRL(l.commission_value)} comissão</small>` : ''}</td><td data-label="Parcelas" class="num">${parcelText(l)}</td><td data-label="Saldo" class="num">${BRL(l.balance)}</td><td data-label="CET a.m." class="num">${pct(l.cet_month)}</td></tr>`)}</tbody>
      ${single ? '' : html`<tfoot><tr><th>Total</th><th></th>${showPartner ? html`<th></th>` : ''}<th class="num">${BRL(t.credit)}</th><th class="num">${BRL(t.down_payment)}</th><th class="num">${BRL(t.installment_initial)}/mês</th><th class="num">${BRL(t.balance)}</th><th class="num">${pct(t.cet_month)}</th></tr></tfoot>`}
    </table></div>
    <h3 class="block-title">Fluxo das parcelas</h3>
    <p class="small muted">${single ? 'Parcela mensal até o fim do prazo.' : 'Cada carta tem o seu prazo: a parcela mensal muda quando uma delas termina.'}</p>
    <div class="ct-flow">${sum.ranges.map((r) => html`<div class="ct-flow-row"><span>${rangeLabel(r)}</span><strong>${BRL(r.value)}</strong><small class="muted">${r.count} carta(s) pagando</small></div>`)}</div>
    <p class="small muted">Total pago (entrada + parcelas): <strong>${BRL(t.total_paid)}</strong>${t.total_cost_pct != null ? html` · custo total sobre o crédito: <strong>${pct(t.total_cost_pct, 1)}</strong>` : ''}</p>
  </div>`;
}

/** Junção (do carrinho ou da busca automática) com as ações: simulador, comunidade e, na automática, usar no carrinho. */
export async function openSummary(ids, ctx, { title = null, useInCart = false } = {}) {
  let sum;
  try {
    sum = await post('/api/contempladas/juncao', { ids, comissao: ctx.commission() });
  } catch (e) {
    toastError(e);
    return;
  }
  await modal({
    title: title || (sum.totals.count === 1 ? `Carta ${sum.items[0].code}` : 'Junção'),
    wide: true,
    body: html`${summaryBody(sum, ctx.cfg)}
      <div class="ct-sum-actions">
        ${useInCart ? html`<button type="button" class="btn" data-sum-cart>${icon('selecionar', 15)} Usar no carrinho</button>` : ''}
        <button type="button" class="btn" data-sum-wa>${icon('whatsapp', 15)} Disparo para a comunidade</button>
        <button type="button" class="btn primary" data-sum-sim>${icon('simulador', 15)} Levar ao simulador</button>
      </div>`,
    onMount(form, close) {
      on(form, 'click', '[data-sum-cart]', () => {
        cart.save(ids);
        close(null);
        toast('Cartas colocadas no carrinho da junção.');
      });
      on(form, 'click', '[data-sum-wa]', () => {
        close(null);
        openCommunity(ids, ctx);
      });
      on(form, 'click', '[data-sum-sim]', () => {
        close(null);
        goSimulator(ids, ctx);
      });
    },
  });
}

/* ------------------------- Ficha da carta ------------------------- */

const EVENT_LABEL = { nova: 'Nova no estoque', alterada: 'Alterada no site', voltou: 'Voltou ao site', status: 'Status alterado no site', sumiu: 'Saiu do site', manual: 'Alteração manual', proposta: 'Proposta gerada', comunidade: 'Enviada para a comunidade' };
// Nomes legíveis dos campos do histórico (a coleta grava os nomes das colunas; os eventos manuais, nomes em português)
const CHANGE_LABEL = {
  credit: 'crédito', credito: 'crédito', down_payment: 'entrada', entrada: 'entrada', installment: 'parcela', term: 'prazo', balance: 'saldo devedor',
  administrator_name: 'administradora', segment: 'segmento', group_code: 'grupo', quota: 'cota', status: 'status', notes: 'observações', source_url: 'link',
  proposta: 'proposta', cliente: 'cliente', comissao_pct: 'comissão', grupo: 'grupo', simulado: 'modo de teste',
};
const MONEY_KEYS = new Set(['credit', 'credito', 'down_payment', 'entrada', 'installment', 'balance']);
const STATUS_TEXT = { disponivel: 'disponível', reservada: 'reservada', vendida: 'vendida', indisponivel: 'indisponível' };
const changeValue = (k, v) => {
  if (v == null || v === '') return '—';
  if (MONEY_KEYS.has(k) && isNum(v)) return BRL(v);
  if (k === 'term' && isNum(v)) return `${v} meses`;
  if (k === 'comissao_pct' && isNum(v)) return pctN(v);
  if (k === 'status') return STATUS_TEXT[v] || v;
  if (k === 'segment') return { imovel: 'imóvel', veiculo: 'veículo', servico: 'serviço' }[v] || v;
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};
const changesText = (c) => {
  if (!c) return '';
  if (c.acao === 'cadastrada') return 'Carta cadastrada à mão.';
  return Object.entries(c).map(([k, v]) => {
    const label = CHANGE_LABEL[k] || k;
    return v && typeof v === 'object' && 'de' in v ? `${label}: ${changeValue(k, v.de)} → ${changeValue(k, v.para)}` : `${label}: ${changeValue(k, v)}`;
  }).join(' · ');
};

/** Mensagem para o parceiro da carta: interesse e se ela ainda está disponível (com os dados do anúncio, sem a comissão). */
function partnerMessage(l) {
  const own = String(l.external_key || '').startsWith('c:') ? l.external_key.slice(2) : '';
  const code = own ? ` (código ${own})` : l.group_code ? ` (grupo ${l.group_code}${l.quota ? `, cota ${l.quota}` : ''})` : '';
  return `Olá${l.partner_contact.name ? `, ${l.partner_contact.name}` : ''}! Aqui é da Vero Consórcios. Tenho interesse na carta contemplada ${l.administrator_name}${code}: ${(l.segment_label || '').toLowerCase()}, crédito de ${BRL(l.credit)}, entrada de ${BRL(l.down_payment_base)}${l.term && l.installment ? ` e ${parcelText(l)}` : ''}. Ela ainda está disponível?${l.source_url ? `\n${l.source_url}` : ''}`;
}

export async function openLetter(id, ctx) {
  let l;
  try {
    l = await get(`/api/contempladas/${id}`, { comissao: ctx.commission() });
  } catch (e) {
    toastError(e);
    return;
  }
  const manage = ctx.cfg.can_manage;
  await modal({
    title: `Carta ${l.code}`,
    wide: true,
    body: html`<div class="ct-letter-head">${segBadge(l)} ${statusBadge(l)} ${staleBadge(l)} <span class="muted small">${l.administrator_name}${l.group_code ? ` · grupo ${l.group_code}` : ''}${l.quota ? ` · cota ${l.quota}` : ''}</span></div>
      <div class="ct-kpis">
        <div class="ct-kpi dark"><span>Crédito</span><strong>${BRL(l.credit)}</strong></div>
        <div class="ct-kpi"><span>Entrada</span><strong>${BRL(l.down_payment)}</strong><small>${pct(l.entry_pct, 1)} do crédito</small></div>
        <div class="ct-kpi"><span>Parcela</span><strong>${BRL(l.installment)}</strong><small>${l.term ? `${l.term} meses · ` : ''}taxa ${pct(l.installment_rate)}</small></div>
        <div class="ct-kpi"><span>Saldo devedor</span><strong>${BRL(l.balance)}</strong><small>${pct(l.balance_pct, 1)} do crédito</small></div>
        <div class="ct-kpi"><span>CET</span><strong>${l.cet_month != null ? `${pct(l.cet_month)} a.m.` : '—'}</strong><small>${l.cet_year != null ? `${pct(l.cet_year)} a.a.` : ''}</small></div>
      </div>
      ${l.commission_value ? html`<p class="ct-comm-line strong">${commissionLine(ctx.cfg, ctx.commission(), { entry: l.down_payment_base, credit: l.credit })}</p>` : ''}
      ${l.problem ? html`<div class="alert warn small"><strong>Valores que não fecham:</strong> ${l.problem}. Esta carta fica fora dos destaques, do ranking e da junção automática até o valor ser corrigido${l.can_edit_all ? ' (edite a carta)' : ' (confira a configuração do parceiro: a próxima coleta já descarta a carta)'}.</div>` : ''}
      <div class="kv">
        <div><span>Fonte</span>${sourceCell(l)}</div>
        <div><span>Link no parceiro</span>${l.source_url ? html`<a href="${l.source_url}" target="_blank" rel="noopener noreferrer">Abrir a carta no site ${icon('externo', 12)}</a>` : '—'}</div>
        <div><span>No estoque desde</span>${fmtDateTime(l.first_seen_at)}</div>
        <div><span>Confiança da leitura</span>${l.confidence != null ? html`${l.confidence}/100 ${l.confidence < 70 ? html`<span class="badge warn">conferir</span>` : ''}` : '—'}</div>
        <div><span>Custo total</span>${pct(l.total_cost_pct, 1)} do crédito</div>
        ${l.composition ? html`<div><span>Parcelas no site</span>${l.composition.text}<small class="muted">Parcela pela média ponderada das ${l.composition.count} parcelas e prazo de ${l.composition.term} meses (o maior).</small></div>` : ''}
        <div><span>Observações</span>${l.notes || '—'}</div>
      </div>
      <div class="ct-sum-actions">
        ${manage ? html`<button type="button" class="btn" data-l-edit>${icon('editar', 15)} ${l.can_edit_all ? 'Editar carta' : 'Status e observações'}</button>` : ''}
        ${l.partner_contact ? html`<a class="btn" href="${waUrl(l.partner_contact.phone, partnerMessage(l))}" target="_blank" rel="noopener noreferrer" title="Abre o WhatsApp com a mensagem pronta para ${l.partner_contact.name || l.partner_name} (${l.partner_contact.role})">${icon('whatsapp', 15)} Perguntar ao parceiro</a>` : ''}
        <button type="button" class="btn" data-l-wa>${icon('enviar', 15)} Comunidade</button>
        <button type="button" class="btn" data-l-cart>${icon('selecionar', 15)} ${cart.has(l.id) ? 'Tirar da junção' : 'Incluir na junção'}</button>
        <button type="button" class="btn primary" data-l-sim>${icon('simulador', 15)} Simulador</button>
      </div>
      <h3 class="block-title">Histórico</h3>
      ${l.events.length ? html`<ul class="timeline-list">${l.events.map((e) => html`<li><strong>${EVENT_LABEL[e.kind] || e.kind}</strong> <small class="muted">${fmtDateTime(e.created_at)}${e.user_name ? ` · ${e.user_name}` : ''}</small>${e.changes ? html`<br><small class="muted">${changesText(e.changes)}</small>` : ''}</li>`)}</ul>` : empty('Sem histórico.')}`,
    onMount(form, close) {
      on(form, 'click', '[data-l-edit]', async () => {
        close(null);
        const r = await letterForm(ctx.cfg, l);
        if (r) ctx.reload?.();
      });
      on(form, 'click', '[data-l-wa]', () => {
        close(null);
        openCommunity([l.id], ctx);
      });
      on(form, 'click', '[data-l-cart]', () => {
        cart.toggle(l.id);
        close(null);
      });
      on(form, 'click', '[data-l-sim]', () => {
        close(null);
        goSimulator([l.id], ctx);
      });
    },
  });
}

/* ------------------------- Cadastro manual ------------------------- */

/** Carta cadastrada à mão (ex.: oferta que chegou por WhatsApp). Carta coletada: só status e observações. */
export function letterForm(cfg, l = null) {
  const full = !l || l.can_edit_all;
  const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
  const sts = Object.entries(cfg.status).map(([value, label]) => ({ value, label }));
  const admins = cfg.administrators.map((a) => ({ value: a.id, label: a.name }));
  const adminKnown = l?.administrator_id && cfg.administrators.some((a) => a.id === l.administrator_id);
  return modal({
    title: l ? `Carta ${l.code}` : 'Nova carta (cadastro manual)',
    wide: full,
    body: full ? html`<p class="hint">Use para ofertas que chegam fora dos sites (ex.: WhatsApp de um parceiro). A carta entra no painel com a origem "manual".</p>
      <div class="grid three">
        ${field({ name: 'administrator_id', label: 'Administradora (cadastrada)', type: 'select', options: admins, value: adminKnown ? l.administrator_id : '', placeholder: 'Outra (escrever ao lado)' })}
        ${field({ name: 'administrator_name', label: 'Ou escreva o nome', value: adminKnown ? '' : l?.administrator_name || '' })}
        ${field({ name: 'segment', label: 'Segmento', type: 'select', options: segs, value: l?.segment || 'imovel', allowEmpty: false, required: true })}
        ${field({ name: 'credit', label: 'Crédito', type: 'money', value: l?.credit, required: true })}
        ${field({ name: 'down_payment', label: 'Entrada (sem a comissão)', type: 'money', value: l?.down_payment_base ?? l?.down_payment, required: true })}
        ${field({ name: 'term', label: 'Prazo (parcelas restantes)', type: 'number', value: l?.term, min: 1 })}
        ${field({ name: 'installment', label: 'Valor da parcela', type: 'money', value: l?.installment })}
        ${field({ name: 'balance', label: 'Saldo devedor', type: 'money', value: l?.balance, help: 'Vazio: prazo × parcela.' })}
        ${field({ name: 'status', label: 'Status', type: 'select', options: sts, value: l?.status || 'disponivel', allowEmpty: false })}
        ${field({ name: 'group_code', label: 'Grupo', value: l?.group_code })}
        ${field({ name: 'quota', label: 'Cota', value: l?.quota })}
        ${field({ name: 'notes', label: 'Observações', type: 'textarea', value: l?.notes, full: true })}
      </div>` : html`<p class="hint">Carta coletada do site do parceiro: os valores vêm da coleta diária. Aqui você muda só o status (ex.: reservada para um cliente) e as observações.</p>
      ${field({ name: 'status', label: 'Status', type: 'select', options: sts, value: l.status, allowEmpty: false })}
      ${field({ name: 'notes', label: 'Observações', type: 'textarea', value: l.notes })}`,
    async onSubmit(d) {
      const body = full ? { ...d, administrator_id: d.administrator_id || null, administrator_name: d.administrator_id ? undefined : d.administrator_name } : { status: d.status, notes: d.notes };
      if (full && !d.administrator_id && !String(d.administrator_name || '').trim()) throw new Error('Escolha a administradora ou escreva o nome.');
      const r = l ? await patch(`/api/contempladas/${l.id}`, body) : await post('/api/contempladas', body);
      toast(l ? 'Carta atualizada.' : `Carta ${r.code} cadastrada.`);
      return r;
    },
  });
}

/* ------------------------- Comunidade no WhatsApp ------------------------- */

const PLACEHOLDERS = '{segmento} {administradora} {credito} {entrada} {entrada_pct} {parcelas} {parcela} {prazo} {saldo} {cet} {taxa_parcela} {codigo}';
const PLACEHOLDERS_J = '{segmento} {administradora} {credito} {entrada} {entrada_pct} {parcela} {prazo} {saldo} {cet} {fluxo} {cartas} {codigo} {quantidade}';

/**
 * "Encaminhar para a comunidade": texto pronto a partir do modelo (editável na hora e, para o administrador, salvo como
 * padrão), sem o parceiro de onde veio a carta. Envia pelo número de WhatsApp Lite escolhido para o grupo de avisos,
 * ou copia / abre no WhatsApp para colar.
 */
export async function openCommunity(ids, ctx) {
  if (!ids?.length) return toast('Selecione ao menos uma carta.', 'error');
  const cfg = ctx.cfg;
  const multi = ids.length > 1;
  let mode = multi ? 'juncao' : 'cartas';
  const tpl = () => (mode === 'juncao' ? cfg.templates.modelo_juncao : cfg.templates.modelo);
  let first;
  try {
    first = await post('/api/contempladas/comunidade/texto', { ids, modo: mode, comissao: ctx.commission() });
  } catch (e) {
    toastError(e);
    return undefined;
  }
  mode = first.mode;
  const c = cfg.community;
  const status = c.configured
    ? html`<p class="small ${c.instance_connected ? 'ok-text' : 'warn-text'}">${icon('whatsapp', 13)} Grupo: <strong>${c.group_name || 'grupo de avisos'}</strong> · número ${c.instance_name || '—'} ${c.instance_connected ? '(conectado)' : '(desconectado: reconecte em Integrações › WhatsApp Lite)'}</p>`
    : html`<p class="small warn-text">${icon('whatsapp', 13)} A comunidade ainda não foi configurada${cfg.is_admin ? ' (Contemplada › Configurações › Comunidade)' : ' (peça ao administrador)'}. Você pode copiar o texto ou abrir no WhatsApp.</p>`;
  return modal({
    title: multi ? `Comunidade · ${ids.length} cartas` : 'Comunidade · encaminhar carta',
    wide: true,
    submitLabel: 'Enviar para a comunidade',
    body: html`${status}
      ${first.mixed ? html`<div class="alert warn small">${first.reason} Cada carta sai na sua mensagem.</div>` : multi ? html`<div class="seg" role="group" aria-label="Formato da mensagem"><button type="button" class="btn small ${mode === 'juncao' ? 'active' : ''}" data-mode="juncao">Junção (uma mensagem)</button><button type="button" class="btn small ${mode === 'cartas' ? 'active' : ''}" data-mode="cartas">Uma mensagem por carta</button></div>` : ''}
      <div class="field full"><label for="ct-wa-text">Mensagem (pode editar antes de enviar)</label><textarea id="ct-wa-text" name="text" rows="14" required>${first.text}</textarea><small>O parceiro de onde veio a carta nunca aparece na mensagem.</small></div>
      <details class="ct-tpl"><summary>Modelo da mensagem${cfg.is_admin ? ' (o administrador salva o modelo padrão)' : ''}</summary>
        <textarea name="modelo" rows="9" data-nofocus>${tpl()}</textarea>
        <small class="muted" data-ph>Campos: ${mode === 'juncao' ? PLACEHOLDERS_J : PLACEHOLDERS}</small>
        <div class="ct-sum-actions"><button type="button" class="btn small" data-apply>Aplicar o modelo</button>${cfg.is_admin ? html`<button type="button" class="btn small" data-save-tpl>Salvar como padrão</button>` : ''}</div>
      </details>
      <div class="ct-sum-actions"><button type="button" class="btn" data-copy-wa>${icon('copiar', 15)} Copiar texto</button><a class="btn" data-open-wa href="#" target="_blank" rel="noopener noreferrer">${icon('externo', 15)} Abrir no WhatsApp</a></div>`,
    onMount(form) {
      const text = form.text;
      const refreshLink = () => {
        $('[data-open-wa]', form).href = `https://wa.me/?text=${encodeURIComponent(text.value)}`;
      };
      refreshLink();
      text.addEventListener('input', refreshLink);
      const regen = async (modelo) => {
        try {
          const r = await post('/api/contempladas/comunidade/texto', { ids, modo: mode, modelo: modelo || undefined, comissao: ctx.commission() });
          text.value = r.text;
          refreshLink();
        } catch (e) {
          toastError(e);
        }
      };
      on(form, 'click', '[data-mode]', (e, b) => {
        mode = b.dataset.mode;
        $$('[data-mode]', form).forEach((x) => x.classList.toggle('active', x === b));
        form.modelo.value = tpl();
        $('[data-ph]', form).textContent = `Campos: ${mode === 'juncao' ? PLACEHOLDERS_J : PLACEHOLDERS}`;
        regen();
      });
      on(form, 'click', '[data-apply]', () => regen(form.modelo.value));
      on(form, 'click', '[data-save-tpl]', async () => {
        try {
          const r = await put('/api/contempladas/config', { comunidade: { [mode === 'juncao' ? 'modelo_juncao' : 'modelo']: form.modelo.value } });
          Object.assign(cfg.templates, r.templates);
          toast('Modelo salvo como padrão.');
        } catch (e) {
          toastError(e);
        }
      });
      on(form, 'click', '[data-copy-wa]', async () => {
        try {
          await navigator.clipboard.writeText(text.value);
          toast('Texto copiado. Cole no grupo da comunidade.');
        } catch {
          text.select();
          toast('Selecione e copie o texto (Ctrl+C).', 'error');
        }
      });
    },
    async onSubmit(d) {
      const r = await post('/api/contempladas/comunidade/enviar', { ids, text: d.text });
      if (!r.sent) throw new Error(r.reason || 'Não foi possível enviar. Copie o texto ou abra no WhatsApp.');
      toast(r.simulated ? `Envio simulado para ${r.group} (modo de teste do WhatsApp Lite).` : `Enviado para ${r.group}.`);
      return r;
    },
  });
}

/* ------------------------- Escolha do cliente ------------------------- */

/** Busca de cadastro (nome, código, telefone ou e-mail): a proposta da contemplada sempre tem um cliente antes. */
export function pickClient(title = 'Para qual cliente?', hint = 'A proposta só é gerada com o cliente escolhido. Busque pelo nome, código, telefone ou e-mail.') {
  return modal({
    title,
    body: html`<p class="hint">${hint}</p>
      <div class="field full"><label>Buscar cadastro</label><input type="search" name="q" placeholder="Nome, código (C-…), telefone ou e-mail" autocomplete="off"></div>
      <div class="pick-list" role="listbox"></div>`,
    onMount(form, close) {
      let t;
      const box = $('.pick-list', form);
      form.q.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const q = form.q.value.trim();
          if (q.length < 2) return (box.innerHTML = '');
          try {
            const r = await get('/api/cadastros', { q, limit: 8 });
            render(box, r.rows.length
              ? html`${r.rows.map((c) => html`<button type="button" class="pick-item" data-pick="${c.id}" data-name="${c.name}"><strong>${c.name}</strong><small>${c.code}${c.email ? ` · ${c.email}` : ''}${c.phone1 ? ` · ${c.phone1}` : ''}</small></button>`)}`
              : html`<p class="muted small">Nenhum cadastro encontrado.</p>`);
          } catch (e) {
            toastError(e);
          }
          return undefined;
        }, 250);
      });
      on(form, 'click', '[data-pick]', (e, b) => close({ id: Number(b.dataset.pick), name: b.dataset.name }));
    },
  });
}

export { relTime, selectOptions, raw };
