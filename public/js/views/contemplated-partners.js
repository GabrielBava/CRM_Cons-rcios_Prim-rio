// Contemplada › Parceiros e coleta: cadastro dos parceiros (dados, contatos, endereço e o login, quando o site pede; quem
// vende e quem compra cartas), as configurações de
// coleta de cada um (uma por página ou segmento: endereço, paginação, XPath ou caminho JSON de cada campo), o teste da
// configuração, a coleta manual, o filtro dos parceiros (nome, cidade, contato ou endereço do site, comprador/vendedor, ativo/inativo, coleta mais recente ou mais
// antiga), a base de termos (padroniza administradora e segmento) e o histórico das execuções. A configuração do
// módulo fica na página Configurações (contemplated-config.js).
import { get, post, patch, put, del } from '../api.js';
import { html, render, $, $$, on, modal, field, toast, toastError, fmtDateTime, fmtPhone, relTime, selectOptions, empty, badge, confirmDialog, formData } from '../ui.js';
import { icon } from '../icons.js';
import { bindCepAutofill } from './record-tabs.js';
import { BRL, pct, parcelText, letterForm, resetConfig, loadConfig, waUrl } from './contemplated-shared.js';
import { tabs, collectionLine } from './contemplated.js';

const AUTH = { none: 'Sem login', form: 'Login pelo formulário do site', json: 'Login por API (JSON)' };
const RUN_STATUS = { rodando: ['Rodando', 'warn'], ok: ['OK', 'ok'], alerta: ['Alerta', 'warn'], erro: ['Erro', 'danger'] };
const TRIGGER = { manual: 'manual', agendada: 'agendada (05h)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Filtro da lista de parceiros (fica guardado enquanto o CRM estiver aberto)
const PF_DEFAULT = { q: '', tipo: '', status: '', ordem: 'recente' };
const pf = { ...PF_DEFAULT };
const ORDER = [{ value: 'recente', label: 'Coleta mais recente' }, { value: 'antiga', label: 'Coleta mais antiga' }, { value: 'nome', label: 'Nome (A–Z)' }];
const ROLES = { vendedor: 'Vendedor', comprador: 'Comprador', ambos: 'Comprador e vendedor' };
// Contatos do parceiro: [nome na tela, campo do nome, campo do telefone]
const CONTACTS = [['Proprietário', 'owner_name', 'owner_phone'], ['Comercial', 'contact_name', 'contact_phone'], ['Atendimento', 'support_name', 'support_phone']];
const fmtDoc = (d) => {
  const v = String(d || '').replace(/\D/g, '');
  if (v.length === 11) return v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (v.length === 14) return v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d || '';
};
const onlyBuys = (p) => p.role === 'comprador' && !p.sources.length;
const fold = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Última coleta do parceiro: a mais recente entre as configurações dele
const lastRun = (p) => p.sources.reduce((m, x) => (x.last_run_at && (!m || x.last_run_at > m) ? x.last_run_at : m), null);
function filterPartners(list) {
  const q = fold(pf.q.trim());
  const n = pf.q.replace(/\D/g, '');
  const digits = n.length >= 4 && !/[a-z]/i.test(pf.q) ? n : null;
  const rows = list.filter((p) => (pf.status !== 'ativo' || p.active) && (pf.status !== 'inativo' || !p.active)
    && (!pf.tipo || p.role === pf.tipo || p.role === 'ambos')
    && (!q || [p.name, p.trade_name, p.email, p.city, p.state, p.district, p.site, ...CONTACTS.map((c) => p[c[1]]), ...p.sources.flatMap((x) => [x.name, x.url])].some((v) => fold(v).includes(q))
      || (digits && [p.doc, p.cep, ...CONTACTS.map((c) => p[c[2]])].some((v) => String(v || '').replace(/\D/g, '').includes(digits)))));
  const byName = (a, b) => a.label.localeCompare(b.label, 'pt-BR');
  if (pf.ordem === 'nome') return rows.sort(byName);
  // Mais recente: quem nunca coletou fica no fim; mais antiga: fica no começo (é o dado mais velho)
  const old = pf.ordem === 'antiga';
  return rows.sort((a, b) => {
    const x = lastRun(a);
    const y = lastRun(b);
    if (x === y) return byName(a, b);
    if (!x) return old ? -1 : 1;
    if (!y) return old ? 1 : -1;
    return (x < y ? -1 : 1) * (old ? 1 : -1);
  });
}

export async function show(view, { cfg }) {
  if (!cfg.can_manage) {
    render(view, html`<div class="page"><h1>Acesso não liberado</h1><p class="muted">Os parceiros e a coleta são configurados pelo líder e pelo administrador.</p></div>`);
    return undefined;
  }
  render(view, html`<div class="page wide ct-page">
    <div class="page-head"><div><h1>Parceiros e coleta</h1><p class="muted">Cadastro dos sites parceiros com o login (quando precisa) e os campos de cada carta por XPath (página) ou caminho (API JSON). Um parceiro pode ter várias configurações (ex.: imóvel e veículo com layouts diferentes). Ao ativar, o CRM testa no site e já coleta; depois, a coleta roda sozinha todo dia às 05h.</p></div>
      <div class="actions">
        <button class="btn" data-manual>${icon('adicionar', 15)} Carta manual</button>
        <button class="btn" data-collect>${icon('importar', 15)} Coletar agora</button>
        <button class="btn primary" data-new-partner>${icon('adicionar', 15)} Novo parceiro</button>
      </div></div>
    ${tabs(cfg, 'parceiros')}
    <div data-status></div>
    <form class="filters ct-filters ct-pf" data-pf novalidate hidden>
      <label class="grow">Buscar<input type="search" name="q" value="${pf.q}" placeholder="Nome, cidade, contato, CNPJ ou site" autocomplete="off"></label>
      <label>Tipo<select name="tipo">${selectOptions([{ value: 'vendedor', label: 'Vendem cartas' }, { value: 'comprador', label: 'Compram cartas' }], pf.tipo, { placeholder: 'Todos' })}</select></label>
      <label>Situação<select name="status">${selectOptions([{ value: 'ativo', label: 'Ativos' }, { value: 'inativo', label: 'Inativos' }], pf.status, { placeholder: 'Todos' })}</select></label>
      <label>Ordenar por<select name="ordem">${selectOptions(ORDER, pf.ordem)}</select></label>
      <span class="small muted ct-pf-count" data-pf-count></span>
    </form>
    <div data-partners><div class="loading">Carregando…</div></div>
    <section class="card ct-terms" data-terms-card>
      <header class="section-head"><div><h2>Base de termos</h2><small class="muted">Cada parceiro escreve de um jeito ("Consórcio Magalu", "Magazine Luiza", "bens móveis"). Aqui fica o padrão do CRM, para a junção e os filtros juntarem tudo. A palavra "Consórcio" no começo ou no fim do nome já sai sozinha.</small></div>
        <div class="actions"><button type="button" class="btn small" data-apply-terms>${icon('confirmar', 14)} Aplicar no estoque</button><button type="button" class="btn small primary" data-new-term>${icon('adicionar', 14)} Termo</button></div></header>
      <div data-terms><div class="loading">Carregando…</div></div>
    </section>
    <section class="card"><header class="section-head"><h2>Histórico das coletas</h2></header><div data-runs></div></section>
  </div>`);
  let data = null;
  let termsData = null;
  let running = false;

  const load = async () => {
    try {
      [data, termsData] = await Promise.all([get('/api/contempladas/parceiros'), get('/api/contempladas/termos')]);
    } catch (e) {
      render($('[data-partners]', view), html`<div class="alert danger">${e.message}</div>`);
      return;
    }
    drawStatus();
    drawPartners();
    drawTerms();
    drawRuns();
  };

  /* ----- Base de termos ----- */
  const termChip = (t) => html`<button type="button" class="ct-term-chip" data-edit-term="${t.id}" title="${t.mode === 'contem' ? 'Contém' : 'Igual'} · clique para editar"><span>${t.term}</span>${icon('avancar', 11)}<strong>${t.replacement_label}</strong></button>`;
  const drawTerms = () => {
    const box = $('[data-terms]', view);
    const t = termsData;
    const termRows = t.terms.map((x) => html`<tr>
      <td data-label="Tipo">${x.kind_label}</td>
      <td data-label="Como o parceiro escreve"><strong>${x.term}</strong><small class="ct-sub">${x.mode === 'contem' ? 'contém (a palavra dentro do nome)' : 'igual (o nome inteiro)'}</small></td>
      <td data-label="Fica no CRM"><strong>${x.replacement_label}</strong></td>
      <td data-label="Parceiro">${x.partner_name || html`<span class="muted">Todos os parceiros</span>`}</td>
      <td data-label="" class="ct-acts"><button type="button" class="btn small ghost" data-edit-term="${x.id}">Editar</button><button type="button" class="btn small ghost" data-del-term="${x.id}" aria-label="Remover o termo ${x.term}">${icon('lixeira', 14)}</button></td>
    </tr>`);
    const seen = t.seen;
    render(box, html`
      ${t.terms.length ? html`<div class="table-wrap"><table class="compact ct-terms-table"><thead><tr><th>Tipo</th><th>Como o parceiro escreve</th><th>Fica no CRM</th><th>Parceiro</th><th></th></tr></thead><tbody>${termRows}</tbody></table></div>`
        : html`<p class="muted small">Nenhum termo cadastrado ainda. Veja abaixo como os parceiros escrevem hoje e clique em "Criar termo" no que precisa ficar igual.</p>`}
      <details class="ct-seen" ${t.terms.length ? '' : 'open'}><summary>Como os parceiros escrevem hoje (${t.seen.length})</summary>
        <p class="small muted">O texto lido do site e como ele aparece no painel, em ordem do nome no CRM: nomes parecidos que ficaram diferentes pedem um termo.</p>
        ${seen.length ? html`<div class="table-wrap"><table class="compact ct-seen-table"><thead><tr><th>Tipo</th><th>Parceiro</th><th>Lido do site</th><th>No CRM</th><th class="num">Cartas</th><th></th></tr></thead><tbody>
          ${seen.map((x, i) => html`<tr><td data-label="Tipo">${t.kinds[x.kind]}</td><td data-label="Parceiro">${x.partner_name || '—'}</td><td data-label="Lido do site">${x.value}</td>
            <td data-label="No CRM"><strong>${x.result || '—'}</strong>${x.linked ? html`<small class="ct-sub">administradora cadastrada</small>` : x.value === x.result ? html`<small class="ct-sub">igual ao site</small>` : ''}</td><td data-label="Cartas" class="num">${x.count}</td>
            <td data-label="" class="ct-acts"><button type="button" class="btn small" data-term-from="${i}">Criar termo</button></td></tr>`)}
        </tbody></table></div>` : empty('Nenhuma carta coletada ainda.')}
      </details>`);
    box.seen = seen;
  };
  const termById = (id) => termsData.terms.find((x) => x.id === Number(id));
  const afterTerm = (r, msg) => {
    const n = r?.applied?.changed ?? r?.changed ?? 0;
    toast(`${msg}${n ? ` ${n} carta(s) padronizada(s) no estoque.` : ''}`);
    load();
  };
  on(view, 'click', '[data-new-term]', async () => {
    const r = await termForm(termsData);
    if (r) afterTerm(r, 'Termo salvo.');
  });
  on(view, 'click', '[data-new-term-partner]', async (e, b) => {
    const r = await termForm(termsData, { partner_id: Number(b.dataset.newTermPartner) });
    if (r) afterTerm(r, 'Termo salvo.');
  });
  on(view, 'click', '[data-term-from]', async (e, b) => {
    const x = $('[data-terms]', view).seen[Number(b.dataset.termFrom)];
    const r = await termForm(termsData, { kind: x.kind, partner_id: null, term: x.value, from_partner: x.partner_id });
    if (r) afterTerm(r, 'Termo salvo.');
  });
  on(view, 'click', '[data-edit-term]', async (e, b) => {
    const r = await termForm(termsData, termById(b.dataset.editTerm));
    if (r) afterTerm(r, 'Termo atualizado.');
  });
  on(view, 'click', '[data-del-term]', async (e, b) => {
    const x = termById(b.dataset.delTerm);
    if (!(await confirmDialog('Remover termo', `Remover "${x.term} → ${x.replacement_label}"? As cartas voltam para o nome lido do site (sem "Consórcio").`, { danger: true, confirmLabel: 'Remover' }))) return;
    try {
      afterTerm(await del(`/api/contempladas/termos/${x.id}`), 'Termo removido.');
    } catch (err) {
      toastError(err);
    }
  });
  on(view, 'click', '[data-apply-terms]', async (e, b) => {
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/termos/aplicar', {});
      toast(r.changed ? `${r.changed} carta(s) padronizada(s).` : 'O estoque já está no padrão.');
      load();
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
  });

  const drawStatus = (progress = null) => {
    const q = data.queue;
    const pending = q && !q.finished_at && (q.pending > 0 || q.current);
    render($('[data-status]', view), html`<div class="ct-status card">
      <div>${collectionLine(data.last_collection)}</div>
      ${progress ? html`<p class="small"><span class="ct-spin" aria-hidden="true"></span> ${progress}</p>` : pending ? html`<p class="small warn-text">${icon('historico', 13)} Coleta em andamento (${TRIGGER[q.trigger] || q.trigger}): ${q.done} concluída(s), ${q.pending} na fila${q.current?.name ? ` · agora: ${q.current.name}, página ${q.current.page}` : ''}. <button type="button" class="btn small" data-continue>Continuar agora</button></p>` : ''}
      <p class="small muted">Rotina automática todo dia às 05h (Brasília), antes do time abrir o CRM às 8h, só das configurações ativas: coleta → normalização → deduplicação → qualificação (confiança 0–100). Base viva: cada coleta boa substitui as cartas da configuração (as que saíram do site saem do painel). Se uma fonte falhar ou a quantidade cair de repente, as cartas dela ficam como "dado desatualizado" e os administradores recebem o aviso no sino (sem e-mail). Coleta educada: identificada como VeroCRM-Coletor, com pausas e novas tentativas; só dados das ofertas, nenhum dado pessoal.</p>
      <p class="small muted">${data.manual_letters} carta(s) cadastrada(s) à mão no estoque.</p>
    </div>`);
  };

  const sourceRow = (s) => {
    const st = RUN_STATUS[s.last_status];
    return html`<tr class="${s.active ? '' : 'off'}">
      <td data-label="Configuração"><strong>${s.name}</strong>${s.active ? '' : html` <span class="badge muted">inativa</span>`}<small class="ct-sub">${s.segment ? cfg.segments[s.segment] : 'segmento lido do site'} · ${s.mode === 'json' ? 'API JSON' : 'página (XPath)'}${s.method === 'POST' ? ' · POST' : ''}</small></td>
      <td data-label="Endereço" class="ct-url"><a href="${s.url.replace(/\{(page|pagina)\}/g, String(s.page_start ?? 1))}" target="_blank" rel="noopener noreferrer">${s.url}</a><small class="ct-sub">${s.page_kind === 'listagem' && s.mode !== 'json' ? `listagem (cards)${s.card_open ? ' + página de cada card' : ''} · ` : ''}${NAV_SHORT[s.nav_mode] || 'sem ação'}${s.nav_mode !== 'nenhuma' || s.max_pages > 1 || /\{(page|pagina)\}/.test(s.url) || s.page_param ? ` · até ${s.max_pages} página(s)` : ''} · ${s.page_kind === 'listagem' && s.mode !== 'json' && !Object.keys(s.fields || {}).length ? 'campos pelos nomes' : `${Object.keys(s.fields || {}).length} campo(s)`}${s.html ? html` · <span class="badge">HTML anexado</span>` : ''}</small></td>
      <td data-label="Última coleta">${s.last_run_at ? html`${st ? badge(st[0], st[1]) : s.last_status} <small class="ct-sub">${fmtDateTime(s.last_run_at)} · ${s.last_count ?? 0} carta(s)</small>${s.last_error ? html`<small class="ct-sub danger-text">${s.last_error}</small>` : ''}` : html`<span class="muted small">nunca coletada</span>${s.last_error ? html`<small class="ct-sub danger-text">${s.last_error}</small>` : ''}`}</td>
      <td data-label="Cartas" class="num">${s.letters}${s.stale ? html`<small class="ct-sub warn-text">${s.stale} desatualizada(s)</small>` : ''}</td>
      <td data-label="" class="ct-acts"><button type="button" class="btn small" data-test-src="${s.id}">Testar</button>${s.active ? html`<button type="button" class="btn small" data-collect-src="${s.id}">Coletar</button>` : html`<button type="button" class="btn small primary" data-activate-src="${s.id}" title="Testa no site; com cartas válidas, ativa e já coleta">Ativar</button>`}<button type="button" class="btn small ghost" data-edit-src="${s.id}">Editar</button><button type="button" class="btn small ghost" data-del-src="${s.id}" aria-label="Remover ${s.name}">${icon('lixeira', 14)}</button></td>
    </tr>`;
  };

  const drawPartners = () => {
    const box = $('[data-partners]', view);
    $('[data-pf]', view).hidden = !data.partners.length;
    if (!data.partners.length) {
      render(box, html`<div class="card">${empty('Nenhum parceiro cadastrado. Comece pelo "Novo parceiro": o site (ex.: LDCRED, Conségui), o login se o site pedir, e depois a configuração da lista de cartas com o XPath de cada campo.')}</div>`);
      return;
    }
    const list = filterPartners(data.partners);
    const filtered = pf.q.trim() || pf.status || pf.tipo;
    render($('[data-pf-count]', view), filtered ? html`${list.length} de ${data.partners.length} parceiro(s) <button type="button" class="btn small ghost" data-pf-clear>Limpar filtro</button>` : `${data.partners.length} parceiro(s)`);
    if (!list.length) {
      render(box, html`<div class="card">${empty('Nenhum parceiro com esse filtro.')}<p class="ct-pf-none"><button type="button" class="btn small" data-pf-clear>Limpar filtro</button></p></div>`);
      return;
    }
    render(box, html`${list.map((p) => html`<article class="card ct-partner ${p.active ? '' : 'off'}">
      <header class="ct-partner-head">
        <div><h2>${p.label}</h2>
          ${p.trade_name && p.trade_name !== p.name || p.doc ? html`<p class="small muted ct-partner-sub">${[p.trade_name && p.trade_name !== p.name ? p.name : '', fmtDoc(p.doc)].filter(Boolean).join(' · ')}</p>` : ''}
          <div class="badges">${badge(ROLES[p.role] || ROLES.vendedor, p.role === 'vendedor' ? '' : 'info')}${p.active ? badge('ativo', 'ok') : badge('inativo', 'muted')}${onlyBuys(p) ? '' : badge(p.auth_mode === 'none' ? 'sem autenticação' : `tem autenticação · ${p.auth_mode === 'json' ? 'API' : 'formulário'}`, p.auth_mode === 'none' ? '' : 'warn')}${p.site ? html`<a class="small" href="${p.site}" target="_blank" rel="noopener noreferrer">${p.site} ${icon('externo', 11)}</a>` : ''}${onlyBuys(p) ? '' : html`<span class="small muted">${lastRun(p) ? `última coleta ${fmtDateTime(lastRun(p))}` : 'nunca coletado'}</span>`}</div>
          ${partnerInfo(p)}
        </div>
        <div class="actions">${onlyBuys(p) ? '' : html`<button type="button" class="btn small" data-new-src="${p.id}">${icon('adicionar', 14)} Configuração</button>`}<button type="button" class="btn small ghost" data-edit-partner="${p.id}">Editar</button><button type="button" class="btn small ghost" data-del-partner="${p.id}" aria-label="Remover ${p.label}">${icon('lixeira', 14)}</button></div>
      </header>
      ${p.sources.length ? html`<div class="table-wrap"><table class="compact ct-src-table"><thead><tr><th>Configuração</th><th>Endereço</th><th>Última coleta</th><th class="num">Cartas</th><th></th></tr></thead><tbody>${p.sources.map(sourceRow)}</tbody></table></div>`
        : onlyBuys(p) ? '' : html`<p class="muted small">Sem configuração de coleta. Clique em "Configuração" para informar a página da lista de cartas e o XPath de cada campo.</p>`}
      ${onlyBuys(p) ? '' : (() => {
        const mine = (termsData?.terms || []).filter((t) => t.partner_id === p.id);
        return html`<div class="ct-partner-terms"><span class="small muted">Termos deste parceiro:</span>${mine.length ? mine.map(termChip) : html`<span class="small muted">nenhum (valem os gerais)</span>`}<button type="button" class="btn small ghost" data-new-term-partner="${p.id}">${icon('adicionar', 13)} Termo</button></div>`;
      })()}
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

  /* ----- Filtro dos parceiros ----- */
  on(view, 'submit', '[data-pf]', (e) => e.preventDefault());
  on(view, 'input', '[data-pf] input[name=q]', (e, el) => {
    pf.q = el.value;
    drawPartners();
  });
  on(view, 'change', '[data-pf] select', (e, el) => {
    pf[el.name] = el.value;
    drawPartners();
  });
  on(view, 'click', '[data-pf-clear]', () => {
    Object.assign(pf, { ...PF_DEFAULT, ordem: pf.ordem });
    const f = $('[data-pf]', view);
    f.q.value = '';
    f.status.value = '';
    drawPartners();
  });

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
    const n = p.sources.reduce((t, x) => t + (x.letters || 0), 0);
    if (!(await confirmDialog('Apagar parceiro', `Apagar ${p.label} e tudo dele? Sai do painel e do CRM: ${n ? `as ${n} carta(s) coletada(s) e o histórico delas, ` : ''}as coletas, as configurações, o HTML anexado e os termos do parceiro. As cartas cadastradas à mão ficam (sem o parceiro). Não dá para desfazer.`, { danger: true, confirmLabel: 'Apagar tudo' }))) return;
    try {
      const r = await del(`/api/contempladas/parceiros/${p.id}`);
      toast(`Parceiro apagado${r.letters ? ` com ${r.letters} carta(s)` : ''}.${r.manual_kept ? ` ${r.manual_kept} carta(s) manual(is) ficaram sem o parceiro.` : ''}`);
      load();
    } catch (err) {
      toastError(err);
    }
  });
  const afterSourceForm = async (r) => {
    if (!r) return;
    if (r.activated !== undefined) await afterActivation(r.id, r);
    else load();
  };
  on(view, 'click', '[data-new-src]', async (e, b) => {
    await afterSourceForm(await sourceForm(data, cfg, partnerById(b.dataset.newSrc), null, { onPartnerChange: load }));
  });
  on(view, 'click', '[data-edit-src]', async (e, b) => {
    const s = sourceById(b.dataset.editSrc);
    await afterSourceForm(await sourceForm(data, cfg, s.partner, s, { onPartnerChange: load }));
  });
  on(view, 'click', '[data-test-src]', async (e, b) => {
    const s = sourceById(b.dataset.testSrc);
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/fontes/testar', { partner_id: s.partner.id, source_id: s.id });
      await modal({
        title: `Teste · ${s.partner.label || s.partner.name} · ${s.name}`,
        wide: true,
        body: html`${s.html ? html`<div class="ct-sum-actions"><button type="button" class="btn small" data-test-saved-html>${icon('documentos', 14)} Testar no HTML anexado</button><small class="muted">${s.html.name} · ${kbText(s.html.size)}</small></div>` : ''}<div data-test-box>${testResult(r, data.fields)}</div>`,
        onMount(form) {
          on(form, 'click', '[data-test-saved-html]', async (ev, btn) => {
            btn.disabled = true;
            try {
              render($('[data-test-box]', form), testResult(await post('/api/contempladas/fontes/testar', { partner_id: s.partner.id, source_id: s.id, use_html: true }), data.fields));
            } catch (err) {
              toastError(err);
            } finally {
              btn.disabled = false;
            }
          });
        },
      });
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
  });
  on(view, 'click', '[data-del-src]', async (e, b) => {
    const s = sourceById(b.dataset.delSrc);
    if (!(await confirmDialog('Apagar configuração', `Apagar a configuração "${s.name}" de ${s.partner.label || s.partner.name}? ${s.letters ? `As ${s.letters} carta(s) coletada(s) por ela saem do painel (com o histórico), junto com ` : 'Saem '}as coletas e o HTML anexado. Não dá para desfazer.`, { danger: true, confirmLabel: 'Apagar' }))) return;
    try {
      const r = await del(`/api/contempladas/fontes/${s.id}`);
      toast(`Configuração apagada${r.letters ? ` com ${r.letters} carta(s)` : ''}.`);
      load();
    } catch (err) {
      toastError(err);
    }
  });
  /* Ativar com validação: testa no site; com cartas válidas, ativa e já começa a coleta ("segue embora") */
  const afterActivation = async (id, r) => {
    if (r.activated) {
      toast(`Validada no site: ${r.valid} carta(s) válida(s). Ativada${r.partner_activated ? ' (o parceiro também)' : ''}; coletando agora.`);
      await runCollection(id);
    } else {
      toast(`Não ativada: ${r.reason}`, 'error');
      load();
    }
  };
  on(view, 'click', '[data-activate-src]', async (e, b) => {
    const id = Number(b.dataset.activateSrc);
    b.disabled = true;
    drawStatus('Testando a configuração no site antes de ativar…');
    try {
      await afterActivation(id, await post(`/api/contempladas/fontes/${id}/ativar`, {}));
    } catch (err) {
      toastError(err);
      load();
    }
  });
  on(view, 'click', '[data-collect]', () => runCollection());
  on(view, 'click', '[data-collect-src]', (e, b) => runCollection(b.dataset.collectSrc));
  on(view, 'click', '[data-continue]', () => runCollection(null, true));
  on(view, 'click', '[data-run]', (e, tr) => {
    const r = data.runs.find((x) => x.id === Number(tr.dataset.run));
    modal({ title: `Coleta de ${fmtDateTime(r.started_at)} · ${r.partner_name} · ${r.source_name}`, wide: true, body: html`<p class="small muted">${r.found} encontrada(s) · ${r.inserted} nova(s) · ${r.updated} alterada(s) · ${r.unchanged} sem mudança · ${r.missing} saíram do site (e do estoque) · ${r.rejected} rejeitada(s)${r.finished_at ? ` · terminou ${fmtDateTime(r.finished_at)}` : ''}</p>${r.error ? html`<div class="alert danger small">${r.error}</div>` : ''}<pre class="ct-pre">${(r.log || []).join('\n') || 'Sem registro.'}</pre>` });
  });
  on(view, 'click', '[data-manual]', async () => {
    const c = await loadConfig();
    if (await letterForm(c)) toast('A carta já aparece no painel.');
    load();
  });

  await load();
  return undefined;
}

/* ------------------------- Parceiro ------------------------- */

/** Contatos (com o WhatsApp de cada um), cidade e observação do parceiro, no cartão da lista. */
function partnerInfo(p) {
  const people = CONTACTS.filter((c) => p[c[1]] || p[c[2]]);
  const place = [p.city, p.state].filter(Boolean).join('/');
  if (!people.length && !place && !p.email && !p.notes) return '';
  const street = [[p.street, p.number].filter(Boolean).join(', '), p.district, place, p.cep ? `CEP ${p.cep.slice(0, 5)}-${p.cep.slice(5)}` : ''].filter(Boolean).join(' · ');
  return html`<ul class="ct-partner-info">
    ${people.map(([label, n, t]) => html`<li><span class="muted">${label}:</span> ${p[n] || ''} ${p[t] ? html`<a href="${waUrl(p[t])}" target="_blank" rel="noopener noreferrer" title="Abrir a conversa no WhatsApp">${icon('whatsapp', 13)} ${fmtPhone(p[t])}</a>` : ''}</li>`)}
    ${place ? html`<li title="${street}">${icon('bandeira', 13)} ${place}</li>` : ''}
    ${p.email ? html`<li><a href="mailto:${p.email}">${icon('email', 13)} ${p.email}</a></li>` : ''}
    ${p.notes ? html`<li class="muted ct-partner-note">${p.notes}</li>` : ''}
  </ul>`;
}

function partnerForm(p = null) {
  const mode = p?.auth_mode || 'none';
  return modal({
    title: p ? `Parceiro · ${p.label || p.name}` : 'Novo parceiro',
    wide: true,
    body: html`<fieldset class="ct-fieldset"><legend>Cadastro do parceiro</legend>
        <div class="grid three">
          ${field({ name: 'doc', label: 'CNPJ/CPF', value: fmtDoc(p?.doc), placeholder: '00.000.000/0000-00', maxlength: 18 })}
          ${field({ name: 'name', label: 'Razão social / Nome do parceiro', value: p?.name, required: true, placeholder: 'Ex.: LDCRED Intermediação Ltda.' })}
          ${field({ name: 'trade_name', label: 'Nome fantasia', value: p?.trade_name, placeholder: 'Como aparece no painel (ex.: LDCRED)' })}
          ${field({ name: 'email', label: 'E-mail', type: 'email', value: p?.email, placeholder: 'contato@parceiro.com.br' })}
          ${field({ name: 'role', label: 'Comprador ou vendedor', type: 'select', options: Object.entries(ROLES).map(([value, label]) => ({ value, label })), value: p?.role || 'vendedor', allowEmpty: false })}
          ${field({ name: 'site', label: 'Site', type: 'url', value: p?.site, placeholder: 'https://…' })}
          ${field({ name: 'active', label: 'Ativo (entra na coleta diária)', type: 'checkbox', value: p ? p.active : true })}
        </div>
      </fieldset>
      <fieldset class="ct-fieldset"><legend>Contatos</legend>
        <div class="ct-contacts">${CONTACTS.map(([label, n, t]) => html`<div class="ct-contact" role="group" aria-label="Contato ${label}"><strong>${label}</strong>
          ${field({ name: n, label: 'Nome', value: p?.[n] })}
          ${field({ name: t, label: 'Telefone / WhatsApp', type: 'tel', value: fmtPhone(p?.[t]), placeholder: '(00) 00000-0000' })}</div>`)}</div>
        <small class="muted">Na ficha da carta, "Perguntar ao parceiro" abre o WhatsApp do Comercial (sem ele, o Atendimento ou o Proprietário) com a mensagem pronta.</small>
      </fieldset>
      <fieldset class="ct-fieldset"><legend>Endereço</legend>
        <div class="grid three">
          <div class="field"><label for="ct_cep">CEP</label><input name="cep" id="ct_cep" value="${p?.cep ? `${p.cep.slice(0, 5)}-${p.cep.slice(5)}` : ''}" inputmode="numeric" placeholder="00000-000" maxlength="9" autocomplete="off"><small class="cep-msg">Com os 8 números, o endereço é preenchido sozinho.</small></div>
          ${field({ name: 'state', label: 'Estado (UF)', value: p?.state, maxlength: 2, placeholder: 'UF' })}
          ${field({ name: 'city', label: 'Cidade', value: p?.city })}
          ${field({ name: 'street', label: 'Logradouro', value: p?.street })}
          ${field({ name: 'district', label: 'Bairro', value: p?.district })}
          ${field({ name: 'number', label: 'Número', value: p?.number })}
          ${field({ name: 'notes', label: 'Observação', type: 'textarea', rows: 2, value: p?.notes, full: true })}
        </div>
      </fieldset>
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
        <div class="ct-sum-actions"><button type="button" class="btn small" data-test-login>${icon('senha', 14)} Testar acesso</button><small class="muted">Faz o login com os dados acima (ainda sem salvar) e abre o site com a sessão. Não grava nada.</small></div>
        <div data-login-res></div>
      </fieldset>
      ${field({ name: 'headers', label: 'Cabeçalhos extras em todas as chamadas (JSON, opcional)', type: 'textarea', rows: 2, value: p?.headers, placeholder: '{"Accept-Language": "pt-BR"}', full: true })}`,
    onMount(form) {
      bindCepAutofill(form, (cep) => get(`/api/cep/${cep}`));
      const sync = () => {
        const m = form.auth_mode.value;
        $$('[data-auth]', form).forEach((el) => (el.hidden = !(el.dataset.auth === 'any' ? m !== 'none' : el.dataset.auth === m)));
      };
      form.auth_mode.addEventListener('change', sync);
      sync();
      on(form, 'click', '[data-test-login]', async (e, b) => {
        const box = $('[data-login-res]', form);
        const body = { ...formData(form), id: p?.id };
        if (!body.password) delete body.password;
        b.disabled = true;
        render(box, html`<p class="muted small">Entrando no site…</p>`);
        try {
          render(box, accessResult(await post('/api/contempladas/parceiros/testar-acesso', body)));
        } catch (err) {
          render(box, html`<div class="alert danger small">${err.message}</div>`);
        } finally {
          b.disabled = false;
        }
      });
    },
    async onSubmit(d) {
      const body = { ...d };
      if (!body.password) delete body.password;
      const r = p ? await patch(`/api/contempladas/parceiros/${p.id}`, body) : await post('/api/contempladas/parceiros', body);
      toast(p ? 'Parceiro atualizado.' : d.role === 'comprador' ? 'Parceiro cadastrado.' : 'Parceiro cadastrado. Agora cadastre a configuração da lista de cartas.');
      return r;
    },
  });
}

/* ------------------------- Termo da base ------------------------- */

/**
 * Termo da base: como o parceiro escreve → o padrão do CRM. Administradora: nome livre (com sugestões das cadastradas e das que
 * já estão no estoque); segmento: imóvel, veículo ou serviços. Sem parceiro, vale para todos.
 */
function termForm(t, x = null) {
  const editing = !!x?.id;
  const kind = x?.kind || 'administradora';
  const names = [...new Set([...(t.administrators || []), ...t.seen.filter((s) => s.kind === 'administradora').map((s) => s.result).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const partners = [{ value: '', label: 'Todos os parceiros' }, ...t.partners.map((p) => ({ value: p.id, label: p.name }))];
  const fromPartner = x?.from_partner ? t.partners.find((p) => p.id === x.from_partner) : null;
  return modal({
    title: editing ? 'Termo da base' : 'Novo termo',
    submitLabel: editing ? 'Salvar e aplicar' : 'Criar e aplicar',
    body: html`<div class="grid two">
        ${field({ name: 'kind', label: 'Tipo', type: 'select', options: Object.entries(t.kinds).map(([value, label]) => ({ value, label })), value: kind, allowEmpty: false })}
        ${field({ name: 'partner_id', label: 'Vale para', type: 'select', options: partners, value: x?.partner_id ?? '', allowEmpty: false, help: fromPartner ? `Lido em ${fromPartner.name}. Escolha o parceiro se só ele escreve assim.` : 'Sem parceiro: vale para todos.' })}
        ${field({ name: 'term', label: 'Como o parceiro escreve', value: x?.term, required: true, placeholder: 'Ex.: Magazine Luiza' })}
        ${field({ name: 'mode', label: 'Comparação', type: 'select', options: [{ value: 'igual', label: 'Igual (o nome inteiro)' }, { value: 'contem', label: 'Contém (a palavra dentro do nome)' }], value: x?.mode || 'igual', allowEmpty: false })}
        <div class="field" data-for="administradora"><label for="ct-term-adm">Fica no CRM como</label><input id="ct-term-adm" name="replacement_admin" list="ct-term-names" value="${kind === 'administradora' ? x?.replacement || '' : ''}" placeholder="Ex.: Magalu" autocomplete="off"><datalist id="ct-term-names">${names.map((n) => html`<option value="${n}"></option>`)}</datalist><small>O nome padrão (sugestões: administradoras cadastradas e as do estoque).</small></div>
        <div data-for="segmento">${field({ name: 'replacement_seg', label: 'Fica no CRM como', type: 'select', options: Object.entries(t.segments).map(([value, label]) => ({ value, label })), value: kind === 'segmento' ? x?.replacement : 'veiculo', allowEmpty: false })}</div>
      </div>
      <p class="small muted">Acento, maiúsculas e espaços não contam. Os termos do parceiro valem antes dos gerais. Ao salvar, as cartas do estoque são padronizadas na hora (o texto original do site fica guardado).</p>`,
    onMount(form) {
      const sync = () => {
        $$('[data-for]', form).forEach((el) => (el.hidden = el.dataset.for !== form.kind.value));
        form.term.placeholder = form.kind.value === 'segmento' ? 'Ex.: Bens móveis' : 'Ex.: Magazine Luiza';
      };
      form.kind.addEventListener('change', sync);
      sync();
    },
    async onSubmit(d) {
      const body = { kind: d.kind, partner_id: d.partner_id || null, term: d.term, mode: d.mode, replacement: d.kind === 'segmento' ? d.replacement_seg : d.replacement_admin };
      return editing ? patch(`/api/contempladas/termos/${x.id}`, body) : post('/api/contempladas/termos', body);
    },
  });
}

/* ------------------------- Configuração de coleta ------------------------- */

const FIELD_HELP = {
  html: 'Caminho (XPath) de cada campo dentro da carta: td[4] é a 4ª coluna da linha; num card, .//span[@class="credito"]. Pode colar o XPath copiado do navegador (//*[@id="…"]/tbody/tr[1]/td[2]): o coletor ajusta para ler o campo em cada carta.',
  json: 'Caminho dentro de cada item, ex.: valor_credito ou administradora.nome.',
};
/** Exemplo de termo de procura de cada campo (o valor vem logo depois do termo; {valor} marca outra posição). */
const TERM_HINT = {
  codigo: 'Cód.', administradora: 'Adm:', segmento: 'Tipo:', credito: 'R$', entrada: 'R$', prazo: '{valor}x',
  parcela: 'R$', parcelas: 'R$', saldo: 'R$', status: 'Situação:', grupo: 'Grupo', cota: 'Cota',
};
/** Exemplo do nome da coluna de cada campo na tabela (a dupla validação do caminho). */
const COL_HINT = {
  codigo: 'Código', administradora: 'Administradora', segmento: 'Categoria', credito: 'Valor do crédito', entrada: 'Entrada', prazo: 'Prazo',
  parcela: 'Parcela', parcelas: 'Parcelas', saldo: 'Saldo devedor', status: 'Situação', grupo: 'Grupo', cota: 'Cota',
};
/** De onde o teste leu cada campo (mapa). */
const WHERE = {
  coluna: 'coluna', linha: 'na linha (fora das colunas)', grupo: 'linha de grupo acima da carta', fora: 'fora da linha da carta', página: 'página (o mesmo em todas)',
  carta: 'dentro da carta', 'valor fixo': 'valor fixo', 'texto da carta': 'texto da carta (termo de procura)', json: 'item da API',
};
const NAV = {
  nenhuma: { icon: 'lista', title: 'Sem nenhuma ação (padrão)', desc: 'Todas as cotas estão na mesma página. Coleta só a página do endereço (ou as páginas da numeração, se informada).' },
  rolar: { icon: 'abaixo', title: 'Rolar para baixo', desc: 'A página carrega mais cotas ao rolar. O coletor segue o que a página indica para a próxima carga (próxima página, endereço da carga ou o botão "Carregar mais"); quando a carga é feita por JavaScript, busca a fonte de dados da página e lê todas as cotas.' },
  proxima: { icon: 'avancar', title: 'Clique no botão de próxima página (XPath)', desc: 'Informe o XPath do botão "Próxima". O coletor segue o botão página a página até ele sumir ou ficar desativado.' },
  carregar_mais: { icon: 'adicionar', title: 'Clique no botão de carregar mais (XPath)', desc: 'Informe o XPath do botão "Carregar mais". O coletor busca as cotas que o botão traz, sem contar de novo as que já leu; se o botão só funciona com JavaScript, segue pela fonte de dados da página até acabar.' },
  endereco: { icon: 'link', title: 'Trocar a página no endereço (URL base)', desc: 'O site troca só o número da página no fim do endereço (…/cartas?page=2). Informe a URL padrão: o coletor lê a página 1, 2, 3… até o máximo de páginas.' },
};
const NAV_SHORT = { nenhuma: 'sem ação', rolar: 'rolar para baixo', proxima: 'botão de próxima página', carregar_mais: 'botão de carregar mais', endereco: 'URL base + número da página' };
const KINDS = {
  tabela: { icon: 'lista', title: 'Tabela', desc: 'Cada carta é uma linha da tabela (colunas Crédito, Entrada, Prazo…). Informe o XPath da tabela ou use "Reconhecer campos": cada linha com dados vira uma carta e cada coluna, um campo.' },
  listagem: { icon: 'kanban', title: 'Listagem (cards / blocos)', desc: 'Cada carta é um bloco. O CRM acha os cards sozinho, pega o link de cada um e reconhece os campos pelos nomes escritos no card ("Crédito", "Entrada", "Parcelas"…).' },
};
const ITEM_LABEL = {
  tabela: 'XPath da tabela (cada linha com dados vira uma carta) ou de cada carta',
  listagem: 'XPath de um card (opcional: sem ele, o CRM acha os cards sozinho)',
  json: 'Caminho da lista de cartas no JSON',
};
const ITEM_HINT = {
  tabela: '//table[@id="cotas"]  ou  //div[contains(@class,"carta")]',
  listagem: '//div[contains(@class,"card")]  (opcional)',
  json: 'data.cartas',
};
/** URL padrão a partir de um endereço com o número da página no fim (…?page=87 → …?page=; …/pagina/3 → …/pagina/). */
const addressBase = (u) => {
  const t = String(u || '').trim();
  if (/\{(page|pagina)\}/.test(t)) return t;
  const m = /^(.*?(?:[?&][^=&#]*=|\/(?:pagina|page|pag|pg|p)\/))\d{1,4}$/i.exec(t);
  return m ? m[1] : t;
};
const addressUrl = (base, n) => (/\{(page|pagina)\}/.test(base) ? base.replace(/\{(page|pagina)\}/g, String(n)) : `${base}${n}`);
const HTML_MAX = 3e6;
const kbText = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** Mesma limpeza do servidor: sem scripts, estilos, comentários, ícones e imagens embutidas (a página fica bem menor). */
function cleanHtml(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '<svg></svg>')
    .replace(/\s(src|srcset|href)\s*=\s*(["'])data:[^"']*\2/gi, ' $1="data:,"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
/** Arquivo .html salvo do navegador: lê como UTF-8 e, se a página declarar outra codificação (ex.: windows-1252), relê. */
async function readHtmlFile(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  const m = /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(text.slice(0, 4000));
  if (m && !/^utf-?8$/i.test(m[1])) {
    try {
      text = new TextDecoder(m[1].toLowerCase()).decode(buf);
    } catch {
      /* codificação desconhecida: fica o UTF-8 */
    }
  }
  return text;
}

function readSource(form, fields) {
  const d = formData(form);
  const out = {};
  for (const k of Object.keys(fields)) {
    const path = String(d[`f_${k}_path`] || '').trim();
    // Nome da coluna: só na tabela da página HTML (a dupla validação do caminho)
    const col = d.mode !== 'json' && (d.page_kind || 'tabela') === 'tabela' ? String(d[`f_${k}_col`] || '').trim() : '';
    const term = String(d[`f_${k}_term`] || '').trim();
    const regex = String(d[`f_${k}_regex`] || '').trim();
    const value = String(d[`f_${k}_value`] || '').trim();
    if (path || value || term || col) out[k] = { ...(path ? { path } : {}), ...(col ? { col } : {}), ...(term ? { term } : {}), ...(regex ? { regex } : {}), ...(value ? { value } : {}) };
  }
  return {
    name: d.name, segment: d.segment || null, mode: d.mode, method: d.method, url: d.url, body: d.body, headers: d.headers, page_param: d.page_param,
    page_start: d.page_start, max_pages: d.max_pages, item_path: d.item_path, active: !!d.active, fields: JSON.stringify(out),
    nav_mode: d.nav_mode || 'nenhuma', nav_xpath: d.nav_xpath || '', nav_url: d.nav_url || '', page_kind: d.page_kind || 'tabela', card_open: !!d.card_open,
  };
}

const accessText = (p) => (p.auth_mode === 'none' || !p.auth_mode
  ? 'Sem login: o coletor abre as páginas como visitante.'
  : `${AUTH[p.auth_mode]} · usuário ${p.username || '—'} · ${p.login_url || 'sem endereço de login'}${p.has_password ? '' : ' · falta a senha'}`);

/** Resultado do "Testar acesso": o caminho do login, os cookies e a página aberta com a sessão. */
function accessResult(r) {
  return html`<div class="ct-test">
    <p class="${r.ok ? 'ok-text' : 'warn-text'}"><strong>${r.ok ? html`${icon('confirmar', 14)} Acesso funcionando` : r.error ? 'O acesso falhou' : 'Confira o acesso'}</strong>${r.cookies?.length ? html` <small class="muted">· ${r.cookies.length} cookie(s) da sessão</small>` : ''}${r.token ? html` <small class="muted">· token recebido</small>` : ''}</p>
    ${r.error ? html`<div class="alert danger small">${r.error}</div>` : ''}
    ${r.warning ? html`<div class="alert warn small">${r.warning}</div>` : ''}
    ${r.page ? html`<p class="small">${r.page.error ? html`<span class="danger-text">Página ${r.page.url}: ${r.page.error}</span>` : html`Página aberta com o acesso: <a href="${r.page.url}" target="_blank" rel="noopener noreferrer">${r.page.title || r.page.url}</a> · HTTP ${r.page.status} · ${r.page.size}${r.page.asks_password ? ' · ainda pede senha' : ''}`}</p>` : ''}
    ${r.log?.length ? html`<pre class="ct-pre">${r.log.join('\n')}</pre>` : ''}
  </div>`;
}

function sourceForm(data, cfg, partner, s = null, { onPartnerChange } = {}) {
  const F = data.fields;
  const segs = Object.entries(cfg.segments).map(([value, label]) => ({ value, label }));
  const f = s?.fields || {};
  const nav = s?.nav_mode || 'nenhuma';
  const kind = s?.page_kind || 'tabela';
  let current = partner;
  // HTML da página: o anexado agora (ainda não salvo), o salvo na configuração ou a remoção pedida
  const h = { pending: null, saved: s?.html || null, remove: false };
  return modal({
    title: s ? `${partner.label || partner.name} · ${s.name}` : `${partner.label || partner.name} · nova configuração`,
    wide: true,
    submitLabel: 'Salvar configuração',
    body: html`<div class="ct-steps">
      <fieldset class="ct-fieldset ct-step"><legend><span class="ct-step-n">1</span> Acesso ao portal do parceiro</legend>
        <p class="small" data-access>${accessText(partner)}</p>
        <div class="ct-sum-actions"><button type="button" class="btn small" data-edit-access>${icon('editar', 14)} Editar acesso</button><button type="button" class="btn small" data-test-access>${icon('senha', 14)} Testar acesso</button><small class="muted">O login vale para todas as configurações deste parceiro. O teste entra no portal e abre a página das cotas (etapa 2) com a sessão.</small></div>
        <div data-access-res></div>
      </fieldset>
      <fieldset class="ct-fieldset ct-step"><legend><span class="ct-step-n">2</span> Página das cotas</legend>
        <div class="grid three">
          ${field({ name: 'name', label: 'Nome da configuração', value: s?.name, required: true, placeholder: 'Ex.: Imóveis' })}
          ${field({ name: 'segment', label: 'Segmento das cartas', type: 'select', options: segs, value: s?.segment || '', placeholder: 'Vários (lido do site)' })}
          ${field({ name: 'active', label: 'Ativa (entra na coleta diária)', type: 'checkbox', value: s ? s.active : false, help: 'Ao ativar, o CRM testa no site: com cartas válidas, ativa e já coleta; sem, fica desativada e mostra o motivo.' })}
          ${field({ name: 'url', label: 'Endereço (link) da tela com as cotas', type: 'url', value: s?.url, required: true, full: true, placeholder: 'https://parceiro.com/area-do-parceiro/cotas' })}
          ${field({ name: 'mode', label: 'Formato', type: 'select', options: [{ value: 'html', label: 'Página HTML (XPath)' }, { value: 'json', label: 'API JSON (caminho)' }], value: s?.mode || 'html', allowEmpty: false })}
          ${field({ name: 'method', label: 'Método', type: 'select', options: [{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }], value: s?.method || 'GET', allowEmpty: false })}
        </div>
        <details class="ct-adv" ${s?.body || s?.headers ? 'open' : ''}><summary>Corpo (POST) e cabeçalhos</summary>
          <div class="grid two">
            ${field({ name: 'body', label: 'Corpo (POST)', type: 'textarea', rows: 2, value: s?.body, placeholder: '{"pagina": {pagina}}' })}
            ${field({ name: 'headers', label: 'Cabeçalhos (JSON)', type: 'textarea', rows: 2, value: s?.headers, placeholder: '{"Accept": "application/json"}' })}
          </div>
        </details>
      </fieldset>
      <fieldset class="ct-fieldset ct-step" data-html-step><legend><span class="ct-step-n">3</span> HTML da página (opcional)</legend>
        <p class="small muted">Anexe a página das cotas (já logado). Ao anexar, o CRM reconhece sozinho a tabela ou os cards e os campos, e mostra o teste dos campos no fim do formulário para você validar com a tela do site.</p>
        <div data-html-chip></div>
        <div class="ct-sum-actions">
          <label class="btn small ct-file-btn">${icon('anexo', 14)} Anexar arquivo .html<input type="file" accept=".html,.htm,text/html" data-html-file></label>
          <button type="button" class="btn small" data-html-paste>${icon('copiar', 14)} Colar HTML</button>
        </div>
        <div class="ct-paste" data-paste-box hidden>
          <textarea rows="6" data-html-text aria-label="HTML da página" placeholder="Cole aqui o código-fonte da página (Ctrl+U › Ctrl+A › Ctrl+C)"></textarea>
          <div class="ct-sum-actions"><button type="button" class="btn small primary" data-html-use>Usar este HTML</button><button type="button" class="btn small ghost" data-html-cancel>Cancelar</button></div>
        </div>
        <details class="ct-adv"><summary>Como pegar o HTML da página</summary>
          <ol class="small ct-howto">
            <li>Entre no portal do parceiro e abra a tela das cotas.</li>
            <li><strong>Melhor: o código-fonte.</strong> Aperte Ctrl+U (abre o código-fonte da página), Ctrl+A e Ctrl+C. Aqui, clique em "Colar HTML" e cole. Ou Ctrl+S › "Página da Web, somente HTML" e "Anexar arquivo .html". O código-fonte traz todas as linhas que o site entrega, mesmo as que a tabela mostra por páginas ("Mostrando 1 a 100 de 450").</li>
            <li>Se o código-fonte vier sem as cotas (a página monta a tabela por JavaScript): na tabela, escolha "Mostrar todos" (ou o maior número de linhas por página); aperte F12 › aba Elements › botão direito na primeira linha (<code>&lt;html&gt;</code>) › Copiar › Copiar outerHTML e cole aqui. O F12 guarda só as linhas que estão na tela.</li>
          </ol>
          <p class="small muted">Quando a página diz que tem mais linhas do que as do HTML (ex.: "Mostrando 1 a 100 de 450 registros"), o CRM avisa no reconhecimento e no teste. Scripts, estilos e imagens saem sozinhos (até 3 MB depois da limpeza). Os dados das cotas ficam guardados só nesta configuração.</p>
        </details>
      </fieldset>
      <fieldset class="ct-fieldset ct-step"><legend><span class="ct-step-n">4</span> Onde estão as cartas</legend>
        <div data-kind-box>
          <p class="small ct-kind-title"><strong>Tipo da página</strong> <small class="muted">como as cartas aparecem no site</small></p>
          <div class="ct-nav-modes ct-kind-modes" role="radiogroup" aria-label="Tipo da página">
            ${Object.entries(KINDS).map(([v, t]) => html`<label class="ct-nav-opt ct-kind-opt"><input type="radio" name="page_kind" value="${v}" ${v === kind ? 'checked' : ''}><span class="ct-nav-ico" aria-hidden="true">${icon(t.icon, 16)}</span><span><strong>${t.title}</strong><small>${t.desc}</small></span></label>`)}
          </div>
        </div>
        <div data-item-field>${field({ name: 'item_path', label: ITEM_LABEL[s?.mode === 'json' ? 'json' : kind], value: s?.item_path, full: true, placeholder: ITEM_HINT[s?.mode === 'json' ? 'json' : kind] })}</div>
        <div class="ct-sum-actions ct-rec-bar" data-rec-bar>
          <button type="button" class="btn small primary" data-recognize>${icon('confirmar', 14)} Reconhecer campos</button>
          <small class="muted">Descobre se a página é tabela ou listagem, acha as cartas (no HTML anexado ou no site) e liga cada campo pelo modelo padrão. O teste dos campos aparece no fim do formulário para você validar.</small>
        </div>
        <details class="ct-adv ct-model" data-model><summary>Modelo padrão de campos (os nomes de coluna que o CRM reconhece)</summary>
          <div class="table-wrap"><table class="compact ct-model-table"><thead><tr><th>Campo do CRM</th><th>Nomes reconhecidos na página</th></tr></thead>
            <tbody>${(data.model || []).map((m) => html`<tr><td data-label="Campo">${F[m.key] || m.key}${data.required.includes(m.key) ? html` <span class="req">*</span>` : ''}</td><td data-label="Nomes">${m.names.join(' · ')}</td></tr>`)}</tbody></table></div>
          <p class="small muted">Acento, maiúsculas e o "(R$)" do nome não contam. Coluna sem nome é ligada pelo formato dos valores (R$, "120x", nome de administradora, segmento). Linha de título ("Imóveis", "Veículos") vira o segmento das cartas abaixo dela.</p>
        </details>
        <div class="ct-card-open" data-card-open>${field({ name: 'card_open', label: 'Abrir a página de cada card para completar o que faltar (grupo, cota, prazo…)', type: 'checkbox', value: !!s?.card_open, help: 'O coletor abre o link de cada card, com pausa entre as páginas, e completa só os campos vazios. Card já aberto e igual na lista não é aberto de novo. Até 150 páginas de card por coleta.' })}</div>
        <p class="small muted" data-fhelp>${FIELD_HELP[s?.mode || 'html']}</p>
        <p class="small ct-kind-note" data-kind-note>Na listagem, os campos abaixo são opcionais: preencha só o que o CRM não reconhecer no card (o que você preencher vale por cima do reconhecido).</p>
        <details class="ct-adv ct-fields-help"><summary>Como cada campo é lido: caminho, nome da coluna, termo de procura, valor fixo e expressão</summary>
          <ul class="small">
            <li><strong>Caminho</strong>: onde o valor está na carta (na tabela, a coluna: td[4]; na API, o nome do campo).</li>
            <li><strong>Nome da coluna</strong> (tabela): o nome que aparece no topo da coluna, ex.: "Valor do crédito". É a dupla validação: a cada página o coletor confere se o caminho cai na coluna desse nome; se a página mudou (uma coluna a mais ou a menos, como a de seleção que aparece no HTML salvo), ele lê a coluna pelo nome. Só o nome, sem caminho, também funciona.</li>
            <li><strong>Termo de procura</strong>: um texto que ajuda a achar o valor no campo, como o <code>R$</code>: o valor é o que vem logo à direita dele (em "150x R$ 2.100,00", o <code>R$</code> pega 2.100,00 e, nas parcelas juntas, o 150 da esquerda vem junto como prazo). Para outra posição, use <code>{valor}</code>: <code>{valor}x</code> pega 150; <code>Grupo {valor}</code> pega 1234. Se o campo não tem o termo, vale o texto do próprio campo (ex.: "1.500,00" ou só "1500").</li>
            <li><strong>Travas</strong>: o prazo é um número inteiro de até 300 parcelas (só administradora de clube passa disso); a parcela fica acima de R$ 300 (veículo pode ser menor). Parcelas juntas podem vir como "120x 1.500,37", "120 1500" ou só "1500".</li>
            <li><strong>Valor fixo</strong>: vale para todas as cartas (ex.: segmento "imovel") ou quando o caminho e o termo não acham nada.</li>
            <li><strong>Expressão</strong> (avançado): uma expressão regular que recorta o texto, depois do termo. Ex.: <code>(\\d+)x</code>.</li>
          </ul>
        </details>
        <div class="alert warn small ct-adjust-note" data-adjust-note hidden></div>
        <div class="table-wrap"><table class="compact ct-fields ${Object.values(f).some((x) => x?.regex) ? 'with-regex' : ''}" data-fields-table>
          <thead><tr><th>Campo</th><th>Caminho (XPath / JSON)</th><th class="ct-colname" data-col-cell>Nome da coluna <small class="muted">(dupla validação)</small></th><th>Termo de procura <small class="muted">(R$ · {valor}x)</small></th><th class="ct-rx">Expressão</th><th>Valor fixo</th></tr></thead>
          <tbody>${Object.entries(F).map(([k, label]) => html`<tr><td>${label}${data.required.includes(k) ? html` <span class="req" data-req>*</span>` : ''}</td>
            <td><input name="f_${k}_path" value="${f[k]?.path || ''}" aria-label="Caminho de ${label}"></td>
            <td class="ct-colname" data-col-cell>${k === 'link' ? html`<span class="muted small">—</span>` : html`<input name="f_${k}_col" value="${f[k]?.col || ''}" placeholder="${COL_HINT[k] || ''}" maxlength="80" aria-label="Nome da coluna de ${label}">`}</td>
            <td>${k === 'link' ? html`<span class="muted small" title="O link vem do caminho (ex.: td[8]//a/@href)">—</span>` : html`<input name="f_${k}_term" value="${f[k]?.term || ''}" placeholder="${TERM_HINT[k] || ''}" maxlength="120" aria-label="Termo de procura de ${label}">`}</td>
            <td class="ct-rx"><input name="f_${k}_regex" value="${f[k]?.regex || ''}" aria-label="Expressão de ${label}"></td>
            <td><input name="f_${k}_value" value="${f[k]?.value || ''}" aria-label="Valor fixo de ${label}"></td></tr>`)}</tbody></table></div>
        <label class="check inline ct-rx-toggle"><input type="checkbox" data-show-regex ${Object.values(f).some((x) => x?.regex) ? 'checked' : ''}> Mostrar a expressão avançada (expressão regular)</label>
      </fieldset>
      <fieldset class="ct-fieldset ct-step"><legend><span class="ct-step-n">5</span> Navegação da listagem</legend>
        <div class="ct-nav-modes" role="radiogroup" aria-label="Navegação da listagem">
          ${Object.entries(NAV).map(([v, t]) => html`<label class="ct-nav-opt"><input type="radio" name="nav_mode" value="${v}" ${v === nav ? 'checked' : ''}><span class="ct-nav-ico" aria-hidden="true">${icon(t.icon, 16)}</span><span><strong>${t.title}</strong><small>${t.desc}</small></span></label>`)}
        </div>
        <div class="grid three">
          <div class="ct-cell ct-span2" data-nav-xpath>${field({ name: 'nav_xpath', label: 'XPath do botão', value: s?.nav_xpath, placeholder: '//a[contains(@class,"next")]  ou  //button[contains(.,"Carregar mais")]', help: 'No navegador: botão direito no botão › Inspecionar › no código, botão direito › Copiar › Copiar XPath.' })}</div>
          <div class="ct-cell ct-span2" data-nav-url>${field({ name: 'nav_url', label: 'URL padrão das páginas', type: 'url', value: s?.nav_url, placeholder: 'https://www.parceiro.com.br/cartas?page=', help: 'O endereço sem o número da página: o número entra no fim (…?page=1, …?page=2…). Pode colar o endereço de uma página (…?page=87) que o número sai sozinho. Se o número fica no meio do endereço, use {pagina} no lugar dele.' })}</div>
          ${field({ name: 'max_pages', label: 'Máximo de páginas (ou cliques/rolagens)', type: 'number', value: s?.max_pages ?? 1, min: 1, max: 100, help: 'Até 100 (o limite de varredura). A coleta para antes se a página vier vazia, só com cotas já lidas ou se o botão sumir.' })}
          ${field({ name: 'page_start', label: 'Primeira página', type: 'number', value: s?.page_start ?? 1, min: 0, help: 'Número da primeira página (normalmente 1). Vale na URL base e na numeração no endereço.' })}
        </div>
        <p class="small ct-nav-preview" data-nav-preview hidden></p>
        <details class="ct-adv" data-numbering ${s?.page_param || /\{(page|pagina)\}/.test(s?.url || '') ? 'open' : ''}><summary>Numeração no endereço (opcional)</summary>
          <div class="grid three">
            ${field({ name: 'page_param', label: 'Parâmetro da página', value: s?.page_param, placeholder: 'ex.: page (ou {pagina} no endereço)' })}
          </div>
          <p class="small muted">Com {pagina} no endereço (ex.: …/cotas?pagina={pagina}) ou o parâmetro, o coletor passa as páginas pelo número. Vale em "Sem nenhuma ação" e em "Rolar para baixo"; nos botões, ele segue o botão. Para o site que só troca o número no fim do endereço, prefira "Trocar a página no endereço".</p>
        </details>
      </fieldset>
    </div>
    <div class="ct-sum-actions ct-test-bar">
      <button type="button" class="btn" data-recognize data-rec-end>${icon('selecionar', 15)} Reconhecer campos</button>
      <button type="button" class="btn" data-test-now>${icon('confirmar', 15)} Testar no site</button>
      <button type="button" class="btn" data-test-html>${icon('documentos', 15)} Testar no HTML anexado</button>
      <small class="muted">Mostra todas as cartas lidas, os ajustes dos caminhos e a navegação. Não grava nada.</small>
    </div>
    <div data-rec-res></div>
    <div data-test-res></div>`,
    onMount(form) {
      const preview = () => {
        const v = formData(form).nav_mode || 'nenhuma';
        const box = $('[data-nav-preview]', form);
        const base = addressBase(form.nav_url.value);
        box.hidden = v !== 'endereco' || !base;
        if (box.hidden) return;
        const first = Math.max(0, Number(form.page_start.value) || 0);
        const n = Math.max(1, Math.min(100, Number(form.max_pages.value) || 1));
        render(box, html`Páginas lidas: <span class="ct-url-text">${addressUrl(base, first)}</span>${n > 1 ? html`, <span class="ct-url-text">${addressUrl(base, first + 1)}</span>${n > 2 ? ' … ' : ', '}até <span class="ct-url-text">${addressUrl(base, first + n - 1)}</span> (${n} páginas)` : ''}. A coleta para antes na página vazia ou só com cartas já lidas.`);
      };
      const syncNav = () => {
        const v = formData(form).nav_mode || 'nenhuma';
        $('[data-nav-xpath]', form).hidden = !(v === 'proxima' || v === 'carregar_mais');
        $('[data-nav-url]', form).hidden = v !== 'endereco';
        $('[data-numbering]', form).hidden = v === 'endereco' || v === 'proxima' || v === 'carregar_mais';
        $$('[name="nav_mode"]', form).forEach((i) => i.closest('.ct-nav-opt').classList.toggle('on', i.checked));
        preview();
      };
      const syncKind = () => {
        const json = form.mode.value === 'json';
        const k = json ? 'tabela' : formData(form).page_kind || 'tabela';
        $('[data-kind-box]', form).hidden = json;
        $('[data-card-open]', form).hidden = k !== 'listagem';
        $('[data-kind-note]', form).hidden = k !== 'listagem';
        $$('[data-req]', form).forEach((x) => {
          x.hidden = k === 'listagem';
        });
        $$('[data-col-cell]', form).forEach((x) => {
          x.hidden = json || k !== 'tabela';
        });
        const lab = $('[data-item-field] label', form);
        if (lab) lab.textContent = ITEM_LABEL[json ? 'json' : k];
        form.item_path.placeholder = ITEM_HINT[json ? 'json' : k];
        $('[data-rec-bar]', form).hidden = json;
        $('[data-rec-end]', form).hidden = json;
        $('[data-model]', form).hidden = json || k !== 'tabela';
        if (json) render($('[data-rec-res]', form), '');
        $$('[name="page_kind"]', form).forEach((i) => i.closest('.ct-nav-opt').classList.toggle('on', i.checked));
      };
      const syncMode = () => {
        $('[data-fhelp]', form).textContent = FIELD_HELP[form.mode.value];
        $('[data-html-step]', form).hidden = form.mode.value === 'json';
        $('[data-test-html]', form).hidden = form.mode.value === 'json';
        syncKind();
      };
      const drawHtml = () => {
        const box = $('[data-html-chip]', form);
        const cur = h.pending || (!h.remove && h.saved);
        render(box, cur ? html`<div class="ct-html-chip">${icon('documentos', 15)}<span><strong>${cur.name || 'pagina.html'}</strong><small class="muted">${kbText(cur.size)}${h.pending ? ' · ainda não salvo' : cur.created_at ? ` · anexado ${fmtDateTime(cur.created_at)}` : ''}</small></span><button type="button" class="btn small ghost" data-html-remove aria-label="Remover o HTML anexado">${icon('lixeira', 13)} Remover</button></div>`
          : html`<p class="small muted ct-html-none">${h.remove ? 'O HTML anexado será removido ao salvar.' : 'Nenhum HTML anexado.'}</p>`);
      };
      let recognize = async () => {};
      const setHtml = (text, name) => {
        const clean = cleanHtml(text);
        if (!/<[a-z][^>]*>/i.test(clean)) return toast('O conteúdo não parece uma página HTML.', 'error');
        const size = new Blob([clean]).size;
        if (size > HTML_MAX) return toast(`HTML grande demais (${kbText(size)} sem scripts e estilos; o máximo é 3 MB). Copie só a parte da página com as cotas.`, 'error');
        h.pending = { html: clean, name, size };
        h.remove = false;
        drawHtml();
        // Pré-reconhecimento: o CRM já procura a tabela (ou os cards) e os campos no HTML e mostra o teste no fim do formulário
        const auto = form.mode.value !== 'json';
        toast(`HTML anexado (${kbText(size)}).${auto ? ' Reconhecendo os campos: o teste aparece no fim do formulário.' : ' Use "Testar no HTML anexado".'}`);
        if (auto) recognize(null, { auto: true });
        return true;
      };
      form.mode.addEventListener('change', syncMode);
      on(form, 'change', '[name="nav_mode"]', () => {
        const v = formData(form).nav_mode || 'nenhuma';
        // URL base: começa pelo endereço da tela das cotas quando ele já termina com o número da página (…?page=1)
        if (v === 'endereco' && !form.nav_url.value.trim()) {
          const b = addressBase(form.url.value);
          if (b && b !== form.url.value.trim()) form.nav_url.value = b;
        }
        // Ao ligar a navegação com o máximo em 1, sugere 10 páginas (com 1, a coleta não sairia da primeira)
        if (v !== 'nenhuma' && Number(form.max_pages.value) <= 1) form.max_pages.value = 10;
        syncNav();
      });
      on(form, 'change', '[name="page_kind"]', syncKind);
      on(form, 'input', '[name="nav_url"], [name="page_start"], [name="max_pages"]', preview);
      on(form, 'change', '[name="nav_url"]', () => {
        // Endereço de uma página (…?page=87): fica só a URL padrão
        const b = addressBase(form.nav_url.value);
        if (b !== form.nav_url.value.trim()) form.nav_url.value = b;
        preview();
      });
      on(form, 'change', '[data-html-file]', async (e, input) => {
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (file.size > 25e6) return toast('Arquivo grande demais (mais de 25 MB).', 'error');
        try {
          setHtml(await readHtmlFile(file), file.name);
        } catch (err) {
          toastError(err);
        }
      });
      on(form, 'click', '[data-html-paste]', () => {
        $('[data-paste-box]', form).hidden = false;
        $('[data-html-text]', form).focus();
      });
      on(form, 'click', '[data-html-cancel]', () => {
        $('[data-paste-box]', form).hidden = true;
        $('[data-html-text]', form).value = '';
      });
      on(form, 'click', '[data-html-use]', () => {
        const t = $('[data-html-text]', form);
        if (!t.value.trim()) return toast('Cole o HTML da página.', 'error');
        if (setHtml(t.value, 'HTML colado')) {
          t.value = '';
          $('[data-paste-box]', form).hidden = true;
        }
      });
      on(form, 'click', '[data-html-remove]', () => {
        if (h.pending) h.pending = null;
        else h.remove = true;
        drawHtml();
      });
      // Etapa 1: o acesso do parceiro (editar abre o cadastro do parceiro; testar entra e abre a página das cotas)
      on(form, 'click', '[data-edit-access]', async () => {
        const r = await partnerForm(current);
        if (!r) return;
        try {
          const ov = await get('/api/contempladas/parceiros');
          current = ov.partners.find((p) => p.id === partner.id) || current;
        } catch {
          /* mantém o resumo anterior */
        }
        $('[data-access]', form).textContent = accessText(current);
        if (onPartnerChange) onPartnerChange();
      });
      on(form, 'click', '[data-test-access]', async (e, b) => {
        const box = $('[data-access-res]', form);
        b.disabled = true;
        render(box, html`<p class="muted small">Entrando no portal…</p>`);
        try {
          const url = form.url.value.trim().replace(/\{(page|pagina)\}/g, String(form.page_start.value || 1));
          render(box, accessResult(await post('/api/contempladas/parceiros/testar-acesso', { id: partner.id, test_url: url || undefined })));
        } catch (err) {
          render(box, html`<div class="alert danger small">${err.message}</div>`);
        } finally {
          b.disabled = false;
        }
      });
      // Testes (site ou HTML anexado) e "Usar estes caminhos"
      let last = null;
      const runTest = async (b, extra) => {
        const box = $('[data-test-res]', form);
        b.disabled = true;
        render(box, html`<p class="muted">${extra ? 'Lendo o HTML anexado…' : 'Abrindo a página…'}</p>`);
        try {
          last = await post('/api/contempladas/fontes/testar', { partner_id: partner.id, source_id: s?.id, ...readSource(form, F), ...(extra || {}) });
          render(box, testResult(last, F, { apply: true }));
          box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } catch (err) {
          render(box, html`<div class="alert danger small">${err.message}</div>`);
        } finally {
          b.disabled = false;
        }
      };
      on(form, 'click', '[data-test-now]', (e, b) => runTest(b, null));
      on(form, 'click', '[data-test-html]', (e, b) => {
        if (h.pending) return runTest(b, { html: h.pending.html, html_name: h.pending.name });
        if (h.saved && !h.remove && s?.id) return runTest(b, { use_html: true });
        toast('Anexe ou cole o HTML da página na etapa 3.', 'error');
        return undefined;
      });
      on(form, 'click', '[data-use-paths]', () => {
        const eff = last?.effective;
        if (!eff) return;
        form.item_path.value = eff.item_path || form.item_path.value;
        if (last.kind === 'listagem') {
          const k = $('[name="page_kind"][value="listagem"]', form);
          if (k && !k.checked) {
            k.checked = true;
            syncKind();
          }
        }
        for (const [k, v] of Object.entries(eff.fields || {})) {
          const input = form.elements[`f_${k}_path`];
          if (input && v.path) input.value = v.path;
          const col = form.elements[`f_${k}_col`];
          if (col && v.col && !col.value) col.value = v.col;
        }
        toast('Caminhos atualizados. Salve a configuração para usar na coleta.');
      });
      // Expressão avançada: a coluna aparece só quando pedida (ou já usada)
      on(form, 'change', '[data-show-regex]', (e, c) => $('[data-fields-table]', form).classList.toggle('with-regex', c.checked));
      // Reconhecer campos: tabela ou listagem, de onde vem cada campo e o teste dos campos. Nada vai para o formulário sem o
      // usuário validar: "Validar" aplica tudo; "Não validar" mantém só os campos marcados como fiéis e marca os outros na
      // tabela dos campos para ajustar.
      let rec = null;
      const recBox = () => $('[data-rec-res]', form);
      const applyKind = (k) => {
        const radio = $(`[name="page_kind"][value="${k}"]`, form);
        if (radio && !radio.checked) {
          radio.checked = true;
          syncKind();
        }
      };
      const setField = (k, v = {}) => {
        for (const part of ['path', 'col', 'term', 'regex', 'value']) {
          const input = form.elements[`f_${k}_${part}`];
          if (input) input.value = v[part] || '';
        }
        const c = $('[data-show-regex]', form);
        if (v.regex && c && !c.checked) {
          c.checked = true;
          $('[data-fields-table]', form).classList.add('with-regex');
        }
      };
      const clearAdjust = () => {
        $$('.ct-adjust', form).forEach((x) => x.classList.toggle('ct-adjust', false));
        $$('input[data-was]', form).forEach((i) => {
          i.placeholder = i.dataset.hint || '';
          i.removeAttribute('data-was');
          i.removeAttribute('data-hint');
        });
        $('[data-adjust-note]', form).hidden = true;
      };
      // Campo não fiel: fica vazio, marcado em amarelo, com o que o reconhecimento tinha achado como lembrete
      const flag = (k, row) => {
        const input = form.elements[`f_${k}_path`];
        const tr = input?.closest('tr');
        if (!tr) return;
        tr.classList.add('ct-adjust');
        const was = [row?.path, row?.term].filter(Boolean).join(' · ');
        if (was) {
          input.dataset.hint = input.placeholder || '';
          input.dataset.was = '1';
          input.placeholder = `não fiel: ${was}`;
        }
      };
      const applyRec = (r, keep = null) => {
        clearAdjust();
        const all = !keep;
        const adjust = [];
        if (all || keep.has('item')) {
          applyKind(r.kind);
          form.item_path.value = r.item_path || '';
        } else {
          form.item_path.value = '';
          $('[data-item-field]', form).classList.add('ct-adjust');
          adjust.push(r.kind === 'tabela' ? 'XPath da tabela' : 'caminho dos cards');
        }
        const rows = Object.fromEntries((r.field_rows || []).map((x) => [x.key, x]));
        for (const k of Object.keys(F)) {
          const conf = r.config?.[k];
          if (all) setField(k, conf);
          else if (keep.has(k)) {
            if (conf) setField(k, conf);
          } else if (rows[k]) {
            setField(k, {});
            flag(k, rows[k]);
            adjust.push(F[k]);
          }
        }
        const kept = all ? [] : [...keep].filter((k) => k !== 'item').map((k) => F[k] || k);
        if (adjust.length) {
          const note = $('[data-adjust-note]', form);
          note.hidden = false;
          render(note, html`<strong>Ajuste os campos marcados em amarelo:</strong> ${adjust.join(', ')}. Eles não estavam fiéis no reconhecimento (o que ele achou aparece no campo, como lembrete). ${r.kind === 'listagem' ? 'Na listagem, informe o caminho ou o termo de procura: ele vale por cima do reconhecido no card. ' : ''}Depois use "Testar" e salve.`);
        }
        const box = $('[data-rec-box]', recBox());
        if (box) {
          box.classList.toggle('rejecting', false);
          box.classList.add('decided');
          render($('[data-rec-done]', box), all
            ? html`<p class="small ok-text">${icon('confirmar', 13)} Validado: o tipo da página, o caminho das cartas e os campos foram para o formulário. Salve a configuração para usar na coleta.</p>`
            : html`<p class="small">${kept.length ? html`<span class="ok-text">Mantidos: ${kept.join(', ')}.</span> ` : ''}${adjust.length ? html`<span class="warn-text">Para ajustar: ${adjust.join(', ')}.</span>` : ''}</p>`);
        }
        if (adjust.length) $('[data-fields-table]', form).scrollIntoView({ block: 'center', behavior: 'smooth' });
        toast(all ? 'Reconhecimento validado: campos no formulário. Salve a configuração.' : `Campos fiéis mantidos${adjust.length ? `; ajuste os ${adjust.length} marcado(s) em amarelo` : ''}.`);
      };
      recognize = async (b = null, { auto = false } = {}) => {
        const box = recBox();
        const extra = h.pending ? { html: h.pending.html, html_name: h.pending.name } : h.saved && !h.remove && s?.id ? { use_html: true } : {};
        if (b) b.disabled = true;
        render(box, html`<p class="muted small"><span class="ct-spin" aria-hidden="true"></span> ${extra.html || extra.use_html ? 'Reconhecendo a tabela (ou os cards) e os campos no HTML anexado…' : 'Abrindo a página no site e reconhecendo a tabela (ou os cards) e os campos…'}</p>`);
        try {
          rec = await post('/api/contempladas/fontes/reconhecer', { partner_id: partner.id, source_id: s?.id, ...readSource(form, F), ...extra });
          render(box, recResult(rec, F));
          if (rec.ok && !auto) toast('Confira o teste dos campos no fim do formulário e valide.');
          box.scrollIntoView({ block: 'start', behavior: 'smooth' });
        } catch (err) {
          render(box, html`<div class="alert danger small">${err.message}</div>`);
        } finally {
          if (b) b.disabled = false;
        }
      };
      on(form, 'click', '[data-recognize]', (e, b) => recognize(b));
      on(form, 'click', '[data-rec-ok]', () => {
        if (rec?.ok) applyRec(rec);
      });
      const rejecting = (yes) => {
        const box = $('[data-rec-box]', recBox());
        if (!box) return;
        box.classList.toggle('rejecting', yes);
        $('[data-rec-reject]', box).hidden = !yes;
        $('[data-rec-decide]', box).hidden = yes;
        if (yes) $('[data-rec-fields]', box).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      on(form, 'click', '[data-rec-no]', () => rejecting(true));
      on(form, 'click', '[data-rec-back]', () => rejecting(false));
      on(form, 'click', '[data-rec-all]', () => {
        const boxes = $$('[data-fiel]', recBox());
        const check = boxes.some((c) => !c.checked);
        boxes.forEach((c) => {
          c.checked = check;
        });
      });
      on(form, 'click', '[data-rec-keep]', () => {
        if (!rec?.ok) return;
        const keep = new Set($$('[data-fiel]', recBox()).filter((c) => c.checked).map((c) => c.dataset.fiel));
        applyRec(rec, keep);
      });
      // Ao mexer num campo marcado para ajustar, sai a marcação
      on(form, 'input', '[data-fields-table] input, [name="item_path"]', (e, input) => {
        const box = input.closest('.ct-adjust');
        if (box) box.classList.toggle('ct-adjust', false);
      });
      syncNav();
      syncMode();
      drawHtml();
    },
    async onSubmit(d, form) {
      const body = readSource(form, F);
      if (h.pending) Object.assign(body, { page_html: h.pending.html, page_html_name: h.pending.name });
      else if (h.remove) body.remove_html = true;
      const r = s ? await patch(`/api/contempladas/fontes/${s.id}`, body) : await post(`/api/contempladas/parceiros/${partner.id}/fontes`, body);
      toast(s ? 'Configuração salva.' : 'Configuração cadastrada. Use "Testar" e depois "Coletar".');
      return r;
    },
  });
}

const fmtCell = (v, money) => (v == null || v === '' ? '—' : money && typeof v === 'number' ? BRL(v) : String(v));

/** Navegação no teste: as páginas seguidas (no site) ou o pedido seguinte (no HTML anexado) e o motivo de parar. */
function navSummary(n) {
  if (!n) return '';
  return html`<div class="ct-nav-test"><p class="small"><strong>Navegação:</strong> ${n.label}${n.numbering && !n.address ? ' · numeração no endereço' : ''} · até ${n.limit} página(s)</p>
    ${n.address ? html`<p class="small">Páginas: <span class="ct-url-text">${n.address.first}</span>${n.address.pages > 1 ? html`, <span class="ct-url-text">${n.address.second}</span>${n.address.pages > 2 ? ' … ' : ', '}até <span class="ct-url-text">${n.address.last}</span>` : ''}</p>` : ''}
    ${n.pages?.length > 1 ? html`<ol class="small ct-nav-pages">${n.pages.map((p) => html`<li>Página ${p.n}: ${p.items} carta(s)${p.n > 1 ? `, ${p.fresh} nova(s)` : ''}${p.how ? html` <small class="muted">· ${p.how}${p.method === 'POST' ? ' (POST)' : ''}</small>` : ''}</li>`)}</ol>` : ''}
    ${n.next ? html`<p class="small">Próximo pedido: <code>${n.next.method}</code> <span class="ct-url-text">${n.next.url}</span>${n.next.fields ? ` (${n.next.fields} campo(s) do formulário)` : ''} <small class="muted">· ${n.next.how}</small></p><p class="small muted">No HTML anexado o coletor não acessa o site; use "Testar no site" para seguir as páginas.</p>` : ''}
    ${n.end ? html`<p class="small muted">Fim: ${n.end}</p>` : ''}</div>`;
}

const HOW_CARDS = { automatico: 'achado sozinho', ajustado: 'ajustado a partir do XPath informado', informado: 'o XPath informado', anterior: 'o da primeira página' };

/** Listagem: o apanhado geral (cards, links, caminho dos cards e campos reconhecidos) e as páginas dos cards. */
function cardsOverview(r, label) {
  const c = r.cards;
  const cp = r.card_pages;
  return html`<div class="ct-cards-sum">
    <p class="small"><strong>${icon('kanban', 14)} Apanhado geral da listagem:</strong> ${c.count} card(s) · ${c.links} com link para a página da carta</p>
    ${c.path ? html`<p class="small">Caminho dos cards (${HOW_CARDS[c.how] || c.how}): <code>${c.path}</code></p>` : ''}
    ${c.count ? html`<p class="small">Campos reconhecidos: ${Object.entries(c.fields || {}).filter(([k]) => k !== 'link').map(([k, n], i) => html`${i ? ' · ' : ''}${label(k)} <small class="muted">${n}/${c.count}</small>`)}</p>` : ''}
    ${cp?.off ? html`<p class="small muted">${cp.count} card(s) com link e sem algum campo (${cp.missing.join(', ')}). Marque "Abrir a página de cada card" para o coletor completar.</p>` : ''}
    ${cp?.offline ? html`<p class="small muted">Na coleta, o coletor abre a página de ${cp.count} card(s) para completar: ${cp.missing.join(', ')}. No HTML anexado ele não acessa o site; use "Testar no site" para ver.</p>` : ''}
    ${cp?.opened?.length ? html`<p class="small"><strong>Páginas dos cards</strong> <small class="muted">(as ${cp.opened.length} primeiras de ${cp.count})</small></p><ul class="small ct-card-pages">${cp.opened.map((x) => html`<li><a href="${x.url}" target="_blank" rel="noopener noreferrer" class="ct-url-text">${x.url}</a> · ${x.error ? html`<span class="danger-text">${x.error}</span>` : Object.keys(x.got || {}).length ? html`completou ${Object.entries(x.got).map(([k, v]) => `${k}: ${v}`).join(' · ')}` : html`<span class="muted">nada a completar (faltava ${x.missing.join(', ')})</span>`}</li>`)}</ul>` : ''}
  </div>`;
}

/** Tabela incompleta: a página diz que tem mais linhas (ou páginas) do que as lidas, com o que fazer. */
function pagingBox(p) {
  const a = p?.advice;
  if (!a) return '';
  return html`<div class="alert ${a.level === 'danger' ? 'danger' : 'warn'} small ct-paging"><strong>${a.title}</strong>
    ${a.tips?.length ? html`<ul>${a.tips.map((t) => html`<li>${t}</li>`)}</ul>` : ''}</div>`;
}

/** De onde o reconhecimento leu cada campo, em palavras. */
function recWhere(f) {
  if (f.source === 'faltando') return html`<span class="warn-text">não achado na página</span>`;
  if (f.where === 'coluna') return html`coluna ${f.column}${f.header ? html` <small class="muted">"${f.header}"</small>` : ''}`;
  if (f.where === 'card') return 'no card';
  return WHERE[f.where] || f.where || '—';
}

/**
 * Resultado do "Reconhecer campos": o tipo da página (tabela ou listagem) e como leu, o aviso de tabela incompleta, de
 * onde vem cada campo (com exemplos), o teste dos campos (as cartas lidas) e a decisão: "Validar" (tudo vai para o
 * formulário) ou "Não validar" (marcar os campos fiéis, que ficam; os outros vão para a tabela dos campos para ajustar).
 */
function recResult(r, F) {
  const label = (k) => F[k] || k;
  if (!r.ok) {
    return html`<div class="ct-test ct-rec"><div class="alert warn small">${r.error || 'Nenhuma tabela ou listagem de cartas reconhecida nesta página.'}</div>
      ${r.notes?.length ? html`<ul class="small">${r.notes.map((n) => html`<li>${n}</li>`)}</ul>` : ''}
      ${r.log?.length ? html`<details><summary>Registro do acesso</summary><pre class="ct-pre">${r.log.join('\n')}</pre></details>` : ''}</div>`;
  }
  const p = r.preview || {};
  const table = r.kind === 'tabela';
  const kindText = table ? 'Tabela' : 'Listagem (cards)';
  const rows = r.field_rows || [];
  const money = (v) => fmtCell(v, true);
  return html`<div class="ct-test ct-rec" data-rec-box>
    <p class="ok-text"><strong>${icon('confirmar', 14)} Reconhecido ${r.origin === 'html' ? 'no HTML anexado' : 'no site'}: ${kindText}</strong> <small class="muted">· ${table ? `${r.rows} linha(s) com dados${r.groups ? ` · ${r.groups} linha(s) de grupo` : ''}${r.tables > 1 ? ` · ${r.tables} tabelas na página` : ''}` : `${r.cards.count} card(s) · ${r.cards.links} com link`}</small></p>
    ${pagingBox(r.paging)}
    <div class="ct-rec-how small">
      <p><strong>Como leu:</strong> ${table
        ? html`pelo XPath da tabela <code>${r.table_path}</code>; cada linha com dados é uma carta; ${r.header?.source ? html`nomes das colunas: ${r.header.source}` : html`<span class="warn-text">a tabela não tem nomes nas colunas (campos ligados pelo formato dos valores)</span>`}.`
        : html`pelos cards da listagem <code>${r.item_path}</code> (${HOW_CARDS[r.cards.how] || r.cards.how}); os campos pelos nomes escritos em cada card ("Crédito", "Entrada"…) e pelo formato dos valores.`}</p>
      ${r.kind_changed ? html`<p class="warn-text">O formulário estava em "${r.kind_hint === 'tabela' ? 'Tabela' : 'Listagem'}": ao validar, o tipo da página passa a "${kindText}".</p>` : ''}
    </div>
    <div class="table-wrap"><table class="compact ct-map ct-rec-fields" data-rec-fields><thead><tr><th class="ct-fiel">Fiel?</th><th>Campo</th><th>De onde</th><th>Caminho · termo</th><th>Exemplos</th><th class="num">Com valor</th></tr></thead><tbody>
      <tr class="ct-rec-item"><td class="ct-fiel" data-label="Fiel?"><input type="checkbox" data-fiel="item" aria-label="As cartas (${table ? 'linhas da tabela' : 'cards'}) estão fiéis"></td>
        <td data-label="Campo"><strong>Cada carta</strong></td><td data-label="De onde">${table ? 'XPath da tabela (cada linha com dados)' : 'caminho dos cards'}</td>
        <td data-label="Caminho · termo"><code>${r.item_path || '—'}</code></td><td data-label="Exemplos">${table ? `${r.rows} linha(s)` : `${r.cards.count} card(s)`}</td><td class="num" data-label="Com valor">${p.items != null ? `${p.ok}/${p.items} válida(s)` : '—'}</td></tr>
      ${rows.map((f) => html`<tr class="${f.source === 'faltando' ? 'missing' : f.filled || f.value ? '' : 'empty'}"><td class="ct-fiel" data-label="Fiel?"><input type="checkbox" data-fiel="${f.key}" aria-label="${label(f.key)} está fiel"></td>
        <td data-label="Campo">${label(f.key)}${f.source === 'formulário' ? html`<small class="ct-sub">já estava no formulário</small>` : ''}</td>
        <td data-label="De onde">${recWhere(f)}${f.how ? html`<small class="ct-sub">${f.how}</small>` : ''}</td>
        <td data-label="Caminho · termo">${f.path ? html`<code>${f.path}</code>` : ''}${f.term ? html`${f.path ? ' · ' : ''}<code>${f.term}</code>` : ''}${f.regex ? html` · <code>${f.regex}</code>` : ''}${f.value ? html`<small class="ct-sub">valor fixo: ${f.value}</small>` : ''}${!f.path && !f.term && !f.value ? html`<small class="muted">${f.source === 'automático' ? 'automático (lido em cada card)' : '—'}</small>` : ''}</td>
        <td data-label="Exemplos" class="ct-ex">${f.examples?.length ? f.examples.join(' · ') : '—'}</td>
        <td class="num" data-label="Com valor">${f.total ? `${f.filled}/${f.total}` : '—'}</td></tr>`)}
    </tbody></table></div>
    ${table && r.missing?.length ? html`<p class="small warn-text">Sem coluna para: ${r.missing.map(label).join(', ')}. Se o dado está junto de outro texto, use o "Termo de procura"; se não está na página, o "Valor fixo".</p>` : ''}
    ${!table && r.missing?.length ? html`<p class="small warn-text">Não achado nos cards: ${r.missing.map(label).join(', ')}. Informe o caminho ou o termo de procura desses campos (ou marque "Abrir a página de cada card").</p>` : ''}
    ${r.notes?.length ? html`<details class="ct-notes"><summary class="small">O que o CRM fez para reconhecer (${r.notes.length})</summary><ul class="small">${r.notes.map((n) => html`<li>${n}</li>`)}</ul></details>` : ''}
    ${p.list?.length ? html`<details class="ct-all" open><summary>Teste dos campos: ${p.ok} de ${p.items} carta(s) válida(s)${p.items > p.list.length ? ` (mostrando ${p.list.length})` : ''}</summary>
      <div class="table-wrap ct-list-wrap"><table class="compact ct-list"><thead><tr><th>#</th><th>Código</th><th>Administradora</th><th>Segmento</th><th class="num">Crédito</th><th class="num">Entrada</th><th class="num">Prazo</th><th class="num">Parcela</th><th class="num">Saldo</th><th>Grupo · cota</th><th></th></tr></thead><tbody>
        ${p.list.map((x, i) => html`<tr class="${x.ok ? '' : 'rejected'}"><td data-label="">${i + 1}</td>
          <td data-label="Código">${x.link ? html`<a href="${x.link}" target="_blank" rel="noopener noreferrer" title="${x.link}">${x.codigo || 'abrir'} ${icon('externo', 11)}</a>` : fmtCell(x.codigo)}</td>
          <td data-label="Administradora">${fmtCell(x.administradora)}</td><td data-label="Segmento">${fmtCell(x.segmento)}</td>
          <td class="num" data-label="Crédito">${money(x.credito)}</td><td class="num" data-label="Entrada">${money(x.entrada)}</td>
          <td class="num" data-label="Prazo">${fmtCell(x.prazo)}</td><td class="num" data-label="Parcela">${money(x.parcela)}${x.parcelas ? html`<small class="ct-sub">${x.parcelas}</small>` : ''}</td>
          <td class="num" data-label="Saldo">${money(x.saldo)}</td><td data-label="Grupo · cota">${[x.grupo, x.cota].filter(Boolean).join(' · ') || '—'}</td>
          <td data-label="">${x.ok ? '' : html`<small class="danger-text">${x.reason}</small>`}</td></tr>`)}
      </tbody></table></div></details>` : p.error ? html`<div class="alert warn small">${p.error}</div>` : ''}
    <div class="ct-rec-decide" data-rec-decide>
      <p class="small"><strong>Confira com a tela do site.</strong> Os campos e as cartas batem com o que o site mostra?</p>
      <div class="ct-sum-actions"><button type="button" class="btn primary" data-rec-ok>${icon('curtir', 14)} Validar</button><button type="button" class="btn" data-rec-no>${icon('descurtir', 14)} Não validar</button><small class="muted">Validar leva o tipo da página, o caminho das cartas e os campos para o formulário.</small></div>
    </div>
    <div class="ct-rec-reject" data-rec-reject hidden>
      <p class="small"><strong>Marque na coluna "Fiel?" o que bate com o site.</strong> O que estiver marcado fica no formulário; o resto vai para a tabela dos campos, marcado em amarelo, para você ajustar.</p>
      <div class="ct-sum-actions"><button type="button" class="btn primary" data-rec-keep>${icon('confirmar', 14)} Manter os marcados</button><button type="button" class="btn small ghost" data-rec-all>Marcar ou desmarcar todos</button><button type="button" class="btn small ghost" data-rec-back>Voltar</button></div>
    </div>
    <div data-rec-done></div>
  </div>`;
}

/** Conferência da coluna pelo nome (dupla validação): o que aconteceu com cada campo nesta página. */
const CHECK = {
  ok: { cls: 'ok-text', text: 'confere com o nome da coluna' },
  trocada: { cls: 'warn-text', text: 'lida pela coluna do nome (o caminho caía em outra)' },
  'pelo nome': { cls: 'ok-text', text: 'achada pelo nome da coluna' },
  'sem coluna': { cls: 'danger-text', text: 'nenhuma coluna com esse nome nesta página' },
  'sem nome': { cls: 'muted', text: 'coluna sem nome nesta página' },
  conferir: { cls: 'warn-text', text: 'confira: a coluna tem outro nome' },
};
const foldName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// O nome configurado só aparece quando é outro que não o título da coluna lida
const checkText = (c, header = '') => (c && CHECK[c.status] ? html`<small class="ct-sub ${CHECK[c.status].cls}">${CHECK[c.status].text}${c.col && foldName(c.col) !== foldName(header) ? ` · "${c.col}"` : ''}</small>` : '');

/** Mapa do teste: de onde veio cada campo (coluna, linha de grupo, termo de procura…), quantas cartas tiveram valor e as colunas livres. */
function mapSummary(m) {
  if (!m?.fields?.length) return '';
  const where = (f) => (f.where === 'coluna' ? html`coluna ${f.column}${f.header ? html` <small class="muted">"${f.header}"</small>` : ''}${checkText(f.check, f.header)}` : html`${WHERE[f.where] || f.where || '—'}${checkText(f.check)}`);
  const termText = (t) => [t.campo ? `${t.campo} no campo` : '', t.carta ? `${t.carta} no texto da carta` : '', t.nada ? `${t.nada} sem achar` : ''].filter(Boolean).join(' · ');
  return html`<details class="ct-all ct-map-box" open><summary>De onde vem cada campo${m.header_source ? ` (nomes das colunas: ${m.header_source})` : ''}</summary>
    <div class="table-wrap"><table class="compact ct-map"><thead><tr><th>Campo</th><th>De onde</th><th>Caminho · termo de procura</th><th class="num">Com valor</th><th>Exemplo</th></tr></thead><tbody>
      ${m.fields.map((f) => html`<tr class="${f.filled ? '' : 'empty'}"><td data-label="Campo">${f.label}</td><td data-label="De onde">${where(f)}</td>
        <td data-label="Caminho · termo de procura">${f.path ? html`<code>${f.path}</code>` : ''}${f.term ? html`${f.path ? ' · ' : ''}<code>${f.term}</code>${f.term_found ? html`<small class="ct-sub">termo achado: ${termText(f.term_found) || '—'}</small>` : ''}` : ''}${f.regex ? html` · <code>${f.regex}</code>` : ''}${f.value ? html`<small class="ct-sub">valor fixo: ${f.value}</small>` : ''}</td>
        <td class="num" data-label="Com valor">${f.filled}/${f.total}</td><td data-label="Exemplo" class="ct-ex">${f.example || '—'}</td></tr>`)}
    </tbody></table></div>
    ${m.free_columns?.length ? html`<p class="small muted">Colunas da tabela sem campo: ${m.free_columns.map((c) => `${c.n}${c.header ? ` "${c.header}"` : ''}`).join(' · ')}.</p>` : ''}
  </details>`;
}

/** Fonte de dados da página (cartas montadas por JavaScript): o endereço usado, quantas cartas e como cada campo foi ligado. */
function dataSourceBox(d, label) {
  if (!d) return '';
  if (d.offline) {
    return html`<div class="alert info small ct-data-src"><strong>Fonte de dados declarada na página:</strong> ${d.declared.map((x) => html`<span class="ct-url-text">${x.url}</span> `)}<br>No HTML anexado o CRM não acessa o site. No teste no site (e na coleta), as cartas vêm dessa fonte quando ela traz mais do que o HTML.</div>`;
  }
  if (!d.used) {
    return d.tried?.length ? html`<details class="ct-all"><summary>Fonte de dados da página: ${d.tried.length} endereço(s) testado(s), nenhum com mais cartas</summary><ul class="small">${d.tried.map((t) => html`<li><span class="ct-url-text">${t.url || 'dados embutidos na página'}</span> <small class="muted">· ${t.how}${t.error ? ` · ${t.error}` : ` · ${t.items} carta(s)`}</small></li>`)}</ul></details>` : '';
  }
  return html`<div class="alert ok-alert small ct-data-src"><p><strong>${icon('confirmar', 13)} Fonte de dados da página:</strong> ${d.count} item(ns) em <span class="ct-url-text">${d.url || 'dados embutidos na página'}</span> <small class="muted">(${d.how})</small>.
    ${d.continuation ? `As ${d.html_items} carta(s) do HTML do site ficam na primeira página e a fonte de dados traz as seguintes (o botão ou a rolagem só funcionam com JavaScript).` : `O HTML do site trazia ${d.html_items} carta(s): a coleta lê todas pela fonte de dados.`}</p>
    ${d.map?.length ? html`<p class="small">Campos ligados às colunas dos dados: ${d.map.filter((m) => m.column).map((m) => html`<span class="ct-chip">${label(m.key)} ← "${m.name}" <small class="muted">(${m.how})</small></span> `)}</p>` : ''}</div>`;
}

/**
 * Resultado do teste: quantas cartas, os ajustes automáticos dos caminhos (com "Usar estes caminhos" no formulário),
 * a lista de todas as cartas lidas, a navegação, as 5 primeiras em detalhe (bruto e normalizado) e o trecho da página.
 */
function testResult(r, F, { apply = false } = {}) {
  const label = (k) => F[k] || k;
  const fromHtml = r.origin === 'html';
  return html`<div class="ct-test">
    <p class="${r.ok ? 'ok-text' : 'warn-text'}"><strong>${r.ok ? html`${icon('confirmar', 14)} ` : ''}${fromHtml ? 'HTML anexado' : r.status ? `HTTP ${r.status}` : 'Sem resposta'}${r.items_found != null ? ` · ${r.items_found} carta(s) encontrada(s) na página` : ''}${r.rejected ? ` · ${r.rejected} rejeitada(s)` : ''}</strong></p>
    ${r.error ? html`<div class="alert ${r.ok ? 'warn' : 'danger'} small">${r.error}</div>` : ''}
    ${r.hint ? html`<div class="alert warn small">${r.hint}</div>` : ''}
    ${dataSourceBox(r.data_source, label)}
    ${pagingBox(r.paging)}
    ${fromHtml ? '' : html`<p class="small muted">Página testada: ${r.url || '—'}</p>`}
    ${r.cards ? cardsOverview(r, label) : ''}
    ${r.notes?.length ? html`<div class="ct-notes"><p class="small"><strong>Ajustes automáticos dos caminhos</strong></p><ul class="small">${r.notes.map((n) => html`<li>${n}</li>`)}</ul>
      ${apply && r.effective ? html`<div class="ct-sum-actions"><button type="button" class="btn small primary" data-use-paths>${icon('confirmar', 13)} Usar estes caminhos</button><small class="muted">Troca os caminhos do formulário pelos ajustados (a coleta já usa os ajustes mesmo sem trocar).</small></div>` : ''}</div>` : ''}
    ${r.list?.length ? html`<details class="ct-all" open><summary>Todas as cartas lidas (${r.items_found}${r.items_found > r.list.length ? `, mostrando ${r.list.length}` : ''})</summary>
      <div class="table-wrap ct-list-wrap"><table class="compact ct-list"><thead><tr><th>#</th>${r.cards ? html`<th>Card</th>` : ''}<th>Administradora</th><th>Segmento</th><th class="num">Crédito</th><th class="num">Entrada</th><th class="num">Prazo</th><th class="num">Parcela</th><th></th></tr></thead><tbody>
        ${r.list.map((x, i) => html`<tr class="${x.ok ? '' : 'rejected'}"><td data-label="">${i + 1}</td>${r.cards ? html`<td class="ct-card-cell" data-label="Card">${x.codigo ? html`<span>${x.codigo}</span>` : ''}${x.link ? html`<a href="${x.link}" target="_blank" rel="noopener noreferrer" title="${x.link}">Abrir ${icon('externo', 11)}</a>` : html`<small class="muted">sem link</small>`}</td>` : ''}<td data-label="Administradora">${fmtCell(x.administradora)}</td><td data-label="Segmento">${fmtCell(x.segmento)}</td><td class="num" data-label="Crédito">${fmtCell(x.credito, true)}</td><td class="num" data-label="Entrada">${fmtCell(x.entrada, true)}</td><td class="num" data-label="Prazo">${fmtCell(x.prazo)}</td><td class="num" data-label="Parcela">${fmtCell(x.parcela, true)}</td><td data-label="">${x.ok ? '' : html`<small class="danger-text">${x.reason}</small>`}</td></tr>`)}
      </tbody></table></div></details>` : ''}
    ${mapSummary(r.map)}
    ${navSummary(r.nav)}
    ${r.sample?.length ? html`<details><summary>As ${r.sample.length} primeiras em detalhe (lido e normalizado)</summary><div class="table-wrap"><table class="compact ct-test-table"><thead><tr><th>#</th><th>Lido da página</th><th>Normalizado</th><th>Confiança</th></tr></thead><tbody>
      ${r.sample.map((x, i) => html`<tr class="${x.ok ? '' : 'rejected'}"><td>${i + 1}</td>
        <td><dl class="ct-raw">${Object.entries(x.raw || {}).map(([k, v]) => html`<div><dt>${label(k)}</dt><dd>${String(v ?? '').slice(0, 120) || '—'}</dd></div>`)}</dl></td>
        <td>${x.ok ? html`<dl class="ct-raw"><div><dt>Administradora</dt><dd>${x.letter.administrator_name || '—'}</dd></div><div><dt>Segmento</dt><dd>${x.letter.segment || '—'}</dd></div><div><dt>Crédito</dt><dd>${BRL(x.letter.credit)}</dd></div><div><dt>Entrada</dt><dd>${BRL(x.letter.down_payment)}</dd></div><div><dt>Parcelas</dt><dd>${parcelText(x.letter)}</dd></div><div><dt>Saldo</dt><dd>${BRL(x.metrics?.balance)}</dd></div><div><dt>CET</dt><dd>${pct(x.metrics?.cet_month)} a.m.</dd></div></dl>` : html`<span class="danger-text small">Rejeitada: ${x.reason}</span>`}</td>
        <td>${x.confidence != null ? html`<strong>${x.confidence}</strong>/100` : '—'}${x.notes?.length ? html`<small class="ct-sub">${x.notes.join('; ')}</small>` : ''}</td></tr>`)}
    </tbody></table></div></details>` : ''}
    ${r.sample_html ? html`<details ${r.items_found ? '' : 'open'}><summary>Trecho da página (para ajustar os caminhos)</summary><pre class="ct-pre">${r.sample_html}</pre></details>` : ''}
    ${r.log?.length ? html`<details><summary>Registro do acesso</summary><pre class="ct-pre">${r.log.join('\n')}</pre></details>` : ''}
  </div>`;
}

export { relTime, selectOptions };
