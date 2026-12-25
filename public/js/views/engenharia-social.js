// Engenharia de Vendas › Garimpo Social (P3), Interação do Perfil (P3) e Caçador Outbound (P4). O filtro, os rascunhos e as travas são do
// servidor (server/services/engenharia-social.js). Nada sai sozinho: o agente escreve e uma pessoa aprova. Com o Instagram conectado, a
// resposta aprovada da Interação sai pelo botão Enviar; no Caçador, a pessoa envia pelo aplicativo e marca.
import { get, post, patch, put, del } from '../api.js';
import { html, render, $, $$, on, modal, field, confirmDialog, toast, toastError, fmtDateTime, fmtNum, fmtPhone, relTime, selectOptions, empty, badge, pager } from '../ui.js';
import { icon } from '../icons.js';
import { fileToText, csvObjects } from '../xlsx.js';
import { openLeadDrawer } from '../drawer.js';
import { tabs } from './engenharia-tabs.js';
import { originTpl, trailList } from './engenharia-radar.js';
import { instagramDialog, fetchNow, stripTpl } from './instagram.js';

const API = '/api/engenharia';
const TEMP = { quente: ['Quente', 'temp-quente'], morno: ['Morno', 'temp-morno'], revisar: ['Em dúvida', 'muted'], ruido: ['Ruído', 'muted'] };
const temp = (t) => (TEMP[t] ? badge(...TEMP[t]) : '');
const profileUrl = (u) => `https://www.instagram.com/${u}/`;
const at = (u) => html`<a href="${profileUrl(u)}" target="_blank" rel="noopener">@${u}</a>`;
const many = (v, one, more) => `${fmtNum(v)} ${v === 1 ? one : more}`;
const items = (obj) => Object.entries(obj).map(([value, label]) => ({ value, label }));

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('Não consegui copiar. Selecione o texto e copie à mão.', 'error');
  }
}
/** Executa uma ação da tela: avisa, recarrega e mostra o erro sem travar o botão. */
async function act(btn, fn, done) {
  if (btn) btn.disabled = true;
  try {
    const r = await fn();
    if (done) toast(typeof done === 'function' ? done(r) : done);
    return r ?? true;
  } catch (e) {
    toastError(e);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ------------------------- Planilhas ------------------------- */

const pick = () => new Promise((resolve) => {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = '.csv,.xlsx,.json,text/csv,application/json';
  i.addEventListener('change', () => resolve(i.files[0] || null));
  i.click();
});
/** Só as colunas simples: as planilhas dos coletores trazem listas enormes de imagens e comentários que não interessam aqui. */
const slim = (row) => Object.fromEntries(Object.entries(row || {}).filter(([k, v]) => v !== null && v !== '' && (typeof v !== 'object' || (Array.isArray(v) && v.length < 60 && v.every((x) => typeof x === 'string')))
  && (!/[/.]/.test(k) || /^hashtags[/.]\d+$/i.test(k)) && String(v).length < 4000));
async function readRows(file) {
  if (/\.json$/i.test(file.name)) {
    const j = JSON.parse(await file.text());
    return Array.isArray(j) ? j : j.items || j.data || [];
  }
  return csvObjects(await fileToText(file));
}
/** Lê o arquivo e manda em partes; soma o resultado de cada uma. */
async function importFile(btn, url, extra, summary) {
  const file = await pick();
  if (!file) return null;
  return act(btn, async () => {
    let rows;
    try {
      rows = (await readRows(file)).map(slim);
    } catch (e) {
      throw new Error(e instanceof SyntaxError ? 'Não consegui ler este arquivo. Exporte de novo em CSV, Excel ou JSON.' : e.message);
    }
    if (!rows.length) throw new Error('O arquivo não tem linhas.');
    const total = {};
    for (let i = 0; i < rows.length; i += 300) {
      const r = await post(url, { ...extra, linhas: rows.slice(i, i + 300) });
      for (const [k, v] of Object.entries(r)) total[k] = (total[k] || 0) + v;
    }
    await modal({ title: 'Planilha lida', body: html`<ul class="ev-lista">${summary(total).filter(([, v]) => v).map(([l, v]) => html`<li><span>${l}</span><strong>${fmtNum(v)}</strong></li>`)}</ul>` });
    return total;
  });
}

/* ------------------------- Mensagens (as duas filas usam o mesmo cartão) ------------------------- */

const CH = { direct: ['DM', 'direct'], comentario: ['Resposta pública', 'chat'], whatsapp: ['WhatsApp', 'whatsapp'] };
const ST = { rascunho: ['Para aprovar', 'warn'], aprovada: ['Aprovada, falta enviar', ''], enviada: ['Enviada', 'ok'], respondida: ['Respondida', 'ok'], recusada: ['Recusada', 'muted'] };
const OUTCOME = { interesse: 'Tem interesse', conversa: 'Respondeu, ainda em conversa', sem_interesse: 'Não tem interesse', sair: 'Pediu para não ser mais contatado' };

const messageTpl = (m) => {
  const [label, ic] = CH[m.channel];
  const open = m.channel === 'whatsapp' ? (m.pessoa.telefone ? html`<a class="btn small" href="https://wa.me/55${m.pessoa.telefone}" target="_blank" rel="noopener">Abrir no WhatsApp</a>` : '') : m.pessoa.username ? html`<a class="btn small" href="${profileUrl(m.pessoa.username)}" target="_blank" rel="noopener">Abrir o perfil</a>` : '';
  const v = m.envio || {};
  // Na Interação, a resposta que chegou pelo Instagram já aparece na conversa, logo abaixo
  const quote = m.reply_at && !(m.reply_ref && m.flow === 'interacao');
  return html`<article class="ev-msg" data-msg="${m.id}"><header>${icon(ic, 15)}<strong>${label}</strong><span class="muted">${m.persona === 'ana' ? 'Ana' : 'Equipe'}</span>${badge(...ST[m.status])}${m.editada ? html`<small class="muted">editada</small>` : ''}</header>
    <p class="ev-texto">${m.body}</p>
    ${m.erros.length ? html`<p class="small warn-text">${m.erros.join(' ')}</p>` : ''}
    ${quote ? html`<blockquote class="ev-fala"><p>${m.reply_body || 'Resposta sem texto registrado.'}</p><footer>${OUTCOME[m.outcome] || 'Falta classificar'}, ${fmtDateTime(m.reply_at)}</footer></blockquote>` : ''}
    ${v.enviando ? html`<p class="small warn-text">${v.duvida ? v.erro || 'O Instagram não confirmou o envio. Abra a conversa e confira se a mensagem está lá.' : 'Enviando…'}</p>` : v.erro ? html`<p class="small warn-text">${v.erro}</p>` : v.motivo ? html`<p class="small muted">${v.motivo}</p>` : ''}
    ${m.status === 'enviada' || m.status === 'respondida' ? html`<small class="muted">Enviada em ${fmtDateTime(m.sent_at)}</small>` : ''}${m.status === 'recusada' ? html`<small class="muted">Motivo: ${m.refuse_reason}</small>` : ''}
    <div class="inline-actions">
      ${m.status === 'rascunho' ? html`<button type="button" class="btn small primary" data-m="aprovar">Aprovar</button><button type="button" class="btn small" data-m="editar">Editar</button>${m.flow === 'outbound' ? html`<button type="button" class="btn small" data-m="refazer">Escrever outra</button>` : ''}<button type="button" class="btn small ghost" data-m="recusar">Recusar</button>` : ''}
      ${v.duvida ? html`${open}<button type="button" class="btn small" data-m="enviada">Está lá, saiu</button><button type="button" class="btn small" data-m="nao_saiu">Não saiu, liberar</button>` : ''}
      ${m.status === 'aprovada' && !v.enviando ? html`${v.pode ? html`<button type="button" class="btn small primary" data-m="enviar">Enviar pelo Instagram</button>` : ''}<button type="button" class="btn small ${v.pode ? 'ghost' : 'primary'}" data-m="copiar">${icon('copiar', 14)} Copiar o texto</button>${v.pode ? '' : open}<button type="button" class="btn small ${v.pode ? 'ghost' : ''}" data-m="enviada">Já enviei</button><button type="button" class="btn small ghost" data-m="editar">Editar</button><button type="button" class="btn small ghost" data-m="recusar">Recusar</button>` : ''}
      ${m.status === 'enviada' && m.channel !== 'comentario' ? html`<button type="button" class="btn small" data-m="resposta">${m.reply_at ? 'Classificar a resposta' : 'Registrar a resposta'}</button>` : ''}</div></article>`;
};

/** Botões dos cartões de mensagem. `find(id)` devolve a mensagem da tela; `refuse`, os motivos de recusa. */
function bindMessages(view, find, refuse, reload) {
  on(view, 'click', '[data-m]', async (e, b) => {
    const m = find(Number(b.closest('[data-msg]').dataset.msg));
    const url = (a) => `${API}/mensagens/${m.id}/${a}`;
    const a = b.dataset.m;
    if (a === 'copiar') return copy(m.body, 'Texto copiado.');
    let r = null;
    if (a === 'editar') {
      r = await modal({ title: 'Editar a mensagem', body: html`<div class="grid">${field({ name: 'body', label: 'Mensagem', type: 'textarea', rows: 5, value: m.body, required: true, full: true })}</div><p class="small muted">Até 3 linhas, 1 pergunta e no máximo 1 emoji. Editar volta a mensagem para aprovação.</p>`, onSubmit: (d) => post(url('editar'), d) });
    } else if (a === 'recusar') {
      r = await modal({ title: 'Recusar a mensagem', body: html`<div class="grid">${field({ name: 'motivo', label: 'Motivo', type: 'select', options: items(refuse()), required: true, full: true })}</div>`, submitLabel: 'Recusar', onSubmit: (d) => post(url('recusar'), d) });
    } else if (a === 'resposta') {
      r = await modal({
        title: 'O que a pessoa respondeu?', submitLabel: 'Registrar',
        body: html`<div class="grid">${field({ name: 'desfecho', label: 'Resultado', type: 'select', options: items(OUTCOME), required: true, full: true })}${field({ name: 'texto', label: 'Resposta dela', type: 'textarea', rows: 3, value: m.reply_body, full: true })}</div>`,
        onSubmit: (d) => post(url('resposta'), d),
      });
      if (r?.lead) toast(r.lead.existente ? 'Já existia um cadastro com este contato: liguei os dois.' : 'Lead criado no CRM, com toda a conversa.');
    } else {
      r = await act(b, () => post(url(a)), { aprovar: (x) => (x.envio?.pode ? 'Aprovada. Agora é só enviar.' : 'Aprovada. Copie o texto e envie.'), enviar: 'Enviada pelo Instagram.', enviada: 'Envio registrado.', nao_saiu: 'Liberada. Pode enviar de novo.' }[a]);
      if (a === 'enviar') r = true; // com erro, o cartão mostra o que aconteceu
    }
    if (r) reload();
    return undefined;
  });
}

/* ------------------------- Garimpo Social ------------------------- */

const STEPS = [['hashtags', 'Hashtags', 'hashtags'], ['padrao', 'Comentário padrão', 'padroes'], ['perfis', 'Perfis', 'perfis'], ['enriquecer', 'Enriquecer', 'enriquecer'], ['fila', 'Envio', 'fila']];
const ENRICH = { pendente: ['Sem dados', 'muted'], parcial: ['Parcial', 'warn'], completo: ['Completo', 'ok'] };
const PERSON = { novo: ['Para conferir', 'muted'], separado: ['Separado', ''], na_fila: ['Na fila do Caçador', 'warn'], abordado: ['Abordado', ''], respondeu: ['Respondeu', 'ok'], no_crm: ['No CRM', 'ok'], descartado: ['Descartado', 'muted'] };

export function garimpo(view, params) {
  const step = STEPS.some(([k]) => k === params.etapa) || params.etapa === 'descartados' ? params.etapa : 'hashtags';
  render(view, html`<div class="page wide ev-page">${tabs('garimpo')}
    <div class="page-head"><div><h1>Garimpo Social</h1><p class="muted">Encontra pessoas interessadas nos comentários de posts de terceiros. Só usa o que é público e não tem custo por lead.</p></div></div>
    <nav class="ev-passos" aria-label="Etapas do Garimpo">${STEPS.map(([k, label], i) => html`<a href="#/engenharia/garimpo?etapa=${k}" class="${k === step ? 'active' : ''}" ${k === step ? html`aria-current="step"` : ''}><b>${i + 1}</b><span>${label}</span><small data-n="${k}"></small></a>`)}</nav>
    <div data-box><div class="loading">Carregando…</div></div></div>`);
  const box = $('[data-box]', view);
  const counts = (p) => STEPS.forEach(([k, , key]) => { $(`[data-n="${k}"]`, view).textContent = fmtNum(p[key]); });
  if (step === 'hashtags') return stepHashtags(box, counts);
  if (step === 'padrao') return stepPattern(box, counts);
  return stepPeople(box, step, counts);
}

const loadStep = (box, url, draw) => async () => {
  try {
    draw(await get(url()));
  } catch (e) {
    render(box, html`<div class="alert danger">${e.message}</div>`);
  }
};
const peopleSteps = async (counts) => counts((await get(`${API}/garimpo/pessoas`)).passos);

function stepHashtags(box, counts) {
  let data;
  const load = loadStep(box, () => `${API}/garimpo/hashtags`, (d) => {
    data = d;
    const max = Math.max(1, ...d.hashtags.map((h) => h.comentarios));
    const out = (d.posts.sorteio || 0) + (d.posts.fora_do_tema || 0);
    render(box, html`<section class="card"><div class="section-head"><h3>Hashtags com mais comentários</h3><button type="button" class="btn primary" data-imp>${icon('adicionar', 15)} Trazer posts</button></div>
        ${d.hashtags.length ? html`<div class="table-wrap ev-tab"><table class="data"><thead><tr><th>Hashtag</th><th>Comentários</th><th class="num">Posts</th><th class="num">Média por post</th><th class="num">Pessoas aproveitadas</th></tr></thead><tbody>${d.hashtags.map((h) => html`<tr><td data-label="Hashtag"><strong>#${h.tag}</strong></td>
          <td data-label="Comentários"><span class="ev-vol"><i style="width:${Math.max(2, Math.round((h.comentarios / max) * 100))}%"></i><b>${fmtNum(h.comentarios)}</b></span></td><td data-label="Posts" class="num">${fmtNum(h.posts)}</td><td data-label="Média por post" class="num">${fmtNum(h.media)}</td><td data-label="Pessoas aproveitadas" class="num">${fmtNum(h.aderentes)}</td></tr>`)}</tbody></table></div>
          ${out ? html`<p class="small muted">Fora da conta: ${many(d.posts.sorteio || 0, 'post', 'posts')} de sorteio e ${fmtNum(d.posts.fora_do_tema || 0)} fora do tema.</p>` : ''}` : empty('Traga a planilha de posts (CSV, Excel ou JSON) com hashtags e número de comentários.')}</section>
      <section class="card"><div class="section-head"><h3>Onde coletar os comentários</h3>${d.alvos.length ? html`<button type="button" class="btn" data-links>${icon('copiar', 15)} Copiar os links</button>` : ''}</div>
        <p class="small muted">Posts do tema, dos últimos 90 dias, que ainda não foram lidos. No máximo 3 por perfil.</p>
        ${d.alvos.length ? html`<ul class="ev-lista">${d.alvos.map((p) => html`<li><span><a href="${p.url}" target="_blank" rel="noopener">${p.owner ? `@${p.owner}` : p.code}</a> <small class="muted">${p.caption}</small></span><strong class="nowrap">${fmtNum(p.comments)} comentários</strong></li>`)}</ul>` : empty('Nenhum post na lista.')}</section>`);
  });
  on(box, 'click', '[data-imp]', async (e, b) => (await importFile(b, `${API}/garimpo/importar`, { tipo: 'posts' }, (t) => [['Posts novos', t.novos], ['Posts atualizados', t.atualizados], ['Sorteios (fora do ranking)', t.sorteio], ['Fora do tema (fora do ranking)', t.fora_do_tema], ['Linhas sem link', t.sem_link]])) && (load(), peopleSteps(counts)));
  on(box, 'click', '[data-links]', () => copy(data.alvos.map((p) => p.url).join('\n'), `${many(data.alvos.length, 'link copiado', 'links copiados')}.`));
  load();
  peopleSteps(counts).catch(() => {});
}

function stepPattern(box, counts) {
  let data;
  const load = loadStep(box, () => `${API}/garimpo/padroes`, (d) => {
    data = d;
    render(box, html`<section class="card"><div class="section-head"><h3>Comentário padrão</h3><span class="inline-actions"><button type="button" class="btn" data-ready>Usar os ${d.prontos} modelos prontos</button><button type="button" class="btn primary" data-new>${icon('adicionar', 15)} Novo</button></span></div>
        <p class="small muted">São exemplos do comentário que interessa. O filtro aproveita o que tem o mesmo sentido, mesmo escrito de outro jeito.</p>
        ${d.padroes.length ? html`<div class="ev-padroes">${d.padroes.map((p) => html`<article class="${p.active ? '' : 'off'}"><header><strong>${p.name}</strong>${badge(p.active ? 'Ativo' : 'Desligado', p.active ? 'ok' : 'muted')}</header>
          ${p.example.split('\n').map((l) => html`<p class="ev-texto">“${l}”</p>`)}${p.required ? html`<small class="muted">Precisa ter: ${p.required}</small>` : ''}${p.excluded ? html`<small class="muted">Não pode ter: ${p.excluded}</small>` : ''}
          <small class="muted">${p.usos ? `Trouxe ${many(p.usos, 'pessoa', 'pessoas')}${p.conferidos ? `, ${many(p.certos, 'certa', 'certas')} em ${many(p.conferidos, 'conferida', 'conferidas')}` : ''}` : 'Ainda não trouxe ninguém'}</small>
          <div class="inline-actions"><button type="button" class="btn small" data-edit="${p.id}">Alterar</button><button type="button" class="btn small ghost" data-toggle="${p.id}">${p.active ? 'Desligar' : 'Ligar'}</button><button type="button" class="btn small ghost" data-del="${p.id}">Excluir</button></div></article>`)}</div>` : empty('Nenhum comentário padrão. Comece pelos modelos prontos.')}</section>
      <section class="card"><h3>Testar um comentário</h3><form class="ev-teste" data-test><input name="texto" aria-label="Comentário para testar" placeholder="Cole um comentário aqui" autocomplete="off"><button class="btn">Testar</button></form><div data-result aria-live="polite"></div></section>`);
  });
  const formOf = (p = {}) => modal({
    title: p.id ? 'Alterar o comentário padrão' : 'Novo comentário padrão',
    body: html`<div class="grid">${field({ name: 'name', label: 'Nome', value: p.name, required: true, full: true, placeholder: 'Ex.: Quer valor' })}${field({ name: 'example', label: 'Exemplos, um por linha', type: 'textarea', rows: 4, value: p.example, required: true, full: true })}
      ${field({ name: 'required', label: 'Precisa ter uma destas palavras', value: p.required, placeholder: 'Opcional, separe com vírgula' })}${field({ name: 'excluded', label: 'Não pode ter', value: p.excluded, placeholder: 'Ex.: vendo, tenho carta' })}
      ${field({ name: 'min_score', label: 'Semelhança mínima (30 a 100)', type: 'number', min: 30, max: 100, step: 1, value: p.min_score ?? 60, required: true })}</div><p class="small muted">Quem ainda não foi conferido é avaliado de novo com o filtro novo.</p>`,
    onSubmit: (d) => (p.id ? patch(`${API}/garimpo/padroes/${p.id}`, d) : post(`${API}/garimpo/padroes`, d)),
  });
  const refresh = () => (load(), peopleSteps(counts));
  const one = (b, k) => data.padroes.find((p) => p.id === Number(b.dataset[k]));
  on(box, 'click', '[data-new]', async () => (await formOf()) && (toast('Comentário padrão salvo.'), refresh()));
  on(box, 'click', '[data-edit]', async (e, b) => (await formOf(one(b, 'edit'))) && (toast('Comentário padrão salvo.'), refresh()));
  on(box, 'click', '[data-ready]', async (e, b) => (await act(b, () => post(`${API}/garimpo/padroes/prontos`), (r) => (r.criados ? 'Modelos adicionados. Ajuste como quiser.' : 'Você já tem todos os modelos.'))) && refresh());
  on(box, 'click', '[data-toggle]', async (e, b) => (await act(b, () => patch(`${API}/garimpo/padroes/${b.dataset.toggle}`, { active: !one(b, 'toggle').active }))) && refresh());
  on(box, 'click', '[data-del]', async (e, b) => (await confirmDialog('Excluir comentário padrão', `Excluir "${one(b, 'del').name}"? As pessoas já encontradas continuam.`, { danger: true, confirmLabel: 'Excluir' })) && (await act(b, () => del(`${API}/garimpo/padroes/${b.dataset.del}`))) && refresh());
  on(box, 'submit', '[data-test]', async (e, f) => {
    e.preventDefault();
    const r = await act($('button', f), () => post(`${API}/garimpo/padroes/testar`, { texto: f.texto.value }));
    if (r) render($('[data-result]', box), html`<div class="alert ${r.aproveita ? 'ok-alert' : 'warn'}"><strong>${r.aproveita ? 'Aproveita' : 'Não aproveita'}</strong> (${r.motivo}). ${r.padroes.length ? html`Semelhança: ${r.padroes.slice(0, 3).map((p) => `${p.nome} ${p.nota}%`).join(', ')}.` : 'Nenhum comentário padrão ligado: vale só o sinal do texto.'}</div>`);
  });
  load();
  peopleSteps(counts).catch(() => {});
}

const personCard = (p, step) => html`<article class="ev-gente ${p.suggested ? '' : 'duvida'}"><header>${['perfis', 'enriquecer'].includes(step) ? html`<input type="checkbox" data-pick value="${p.id}" aria-label="Escolher @${p.username}">` : ''}<div><strong>${p.name || at(p.username)}</strong>${p.name ? html`<small>${at(p.username)}</small>` : ''}</div>
    <span class="badges">${temp(p.temperature)}${p.front_label ? badge(p.front_label) : ''}${step === 'perfis' ? (p.suggested ? '' : badge('Em dúvida', 'muted')) : step === 'enriquecer' ? badge(...ENRICH[p.enrichment]) : badge(...PERSON[p.status])}</span></header>
  ${p.origem ? originTpl(p.origem) : ''}${step === 'perfis' && p.origem && p.suggested ? html`<small class="muted">${p.origem.padrao ? `${p.origem.nota}% parecido com "${p.origem.padrao}"` : p.origem.motivo}${p.origem.comentarios > 1 ? `, ${p.origem.comentarios} comentários` : ''}</small>` : ''}
  ${step !== 'perfis' ? html`<p class="small ev-contato">${[p.phone ? fmtPhone(p.phone) : null, p.email, p.city].filter(Boolean).join(' · ') || html`<span class="muted">Sem telefone e e-mail: a abordagem é por DM.</span>`}</p>` : ''}
  ${p.seller && ['perfis', 'enriquecer'].includes(step) ? html`<p class="small warn-text">O perfil parece ser de quem vende consórcio.</p>` : ''}${step === 'descartados' ? html`<small class="muted">Motivo: ${p.discard_reason || '—'}</small>` : ''}
  <div class="inline-actions" data-person="${p.id}">
    ${step === 'perfis' ? html`<button type="button" class="btn small primary" data-d="separar">Separar</button><button type="button" class="btn small ghost" data-d="descartar">Descartar</button>` : ''}
    ${step === 'enriquecer' ? html`<button type="button" class="btn small primary" data-d="dados">Completar os dados</button><button type="button" class="btn small ghost" data-d="descartar">Descartar</button>` : ''}
    ${step === 'fila' ? html`${p.contact_id ? html`<button type="button" class="btn small" data-d="ficha" data-contact="${p.contact_id}">Abrir o cadastro</button>` : ''}<button type="button" class="btn small ghost" data-d="trilha">Ver a trilha</button>` : ''}
    ${step === 'descartados' ? html`${p.opted_out ? '' : html`<button type="button" class="btn small" data-d="voltar">Voltar para conferir</button>`}<button type="button" class="btn small ghost" data-d="apagar">Apagar os dados</button>` : ''}</div></article>`;

const TEXT = {
  perfis: ['Quem comentou parecido com o que você procura', 'Separar confirma a sugestão do agente; descartar conta como erro dele. É assim que o acerto do P3 é medido.', 'Ninguém para conferir. Traga a planilha de comentários dos posts da etapa 1.'],
  enriquecer: ['Complete os dados antes de abordar', 'O telefone e o e-mail vêm só do que a pessoa publicou na bio ou informou. Quem já é cliente ou lead não entra na fila.', 'Ninguém separado ainda.'],
  fila: ['O que aconteceu com cada pessoa', 'As mensagens são aprovadas e enviadas no Caçador Outbound.', 'Ninguém na fila ainda.'],
  descartados: ['Descartados', 'Quem pediu para sair não volta, mesmo que apareça em outra planilha.', 'Ninguém descartado.'],
};

function stepPeople(box, step, counts) {
  const f = { etapa: step, page: 1, busca: '', so: '' };
  let data = null;
  const [title, text, none] = TEXT[step];
  render(box, html`<section class="card"><div class="section-head"><h3>${title}</h3><span class="inline-actions">${step === 'perfis' ? html`<button type="button" class="btn primary" data-imp="comentarios">${icon('adicionar', 15)} Trazer comentários</button>` : ''}
      ${step === 'enriquecer' ? html`<button type="button" class="btn" data-imp="perfis">Trazer planilha de perfis</button>` : ''}${step === 'fila' ? html`<a class="btn primary" href="#/engenharia/outbound">Abrir o Caçador</a>` : ''}
      ${step === 'descartados' ? html`<a class="btn" href="#/engenharia/garimpo?etapa=perfis">${icon('voltar', 15)} Voltar</a>` : step === 'perfis' ? html`<a class="btn ghost" href="#/engenharia/garimpo?etapa=descartados">Descartados</a>` : ''}</span></div>
    <p class="small muted">${text}</p>
    <div class="ev-barra">${step === 'perfis' ? html`<span class="view-toggle" role="group" aria-label="Mostrar">${[['', 'Todos'], ['sugeridos', 'Sugeridos'], ['duvida', 'Em dúvida']].map(([v, l]) => html`<button type="button" data-so="${v}" class="${v === f.so ? 'active' : ''}">${l}</button>`)}</span>` : ''}
      <input type="search" name="busca" placeholder="Buscar por @ ou nome" aria-label="Buscar por @ ou nome">
      ${['perfis', 'enriquecer'].includes(step) ? html`<label class="check"><input type="checkbox" data-all> Todos da página</label>` : ''}
      ${step === 'perfis' ? html`<button type="button" class="btn" data-bulk="separar" disabled>Separar escolhidos</button>` : ''}
      ${step === 'enriquecer' ? html`<button type="button" class="btn" data-queue="direct" disabled>Mandar para a fila por DM</button><button type="button" class="btn" data-queue="whatsapp" disabled>Por WhatsApp</button>` : ''}</div>
    <div data-list><div class="loading">Carregando…</div></div></section>`);
  const list = $('[data-list]', box);
  const picked = () => $$('[data-pick]:checked', box).map((i) => Number(i.value));
  const sync = () => {
    const k = picked().length;
    $$('[data-bulk],[data-queue]', box).forEach((b) => { b.disabled = !k; });
  };
  const load = loadStep(list, () => `${API}/garimpo/pessoas?${new URLSearchParams(f)}`, (d) => {
    data = d;
    counts(d.passos);
    render(list, d.rows.length ? html`<div class="ev-cards">${d.rows.map((p) => personCard(p, step))}</div>${pager(d.total, d.page, d.limit)}` : empty(f.busca || f.so ? 'Ninguém com esse filtro.' : none));
    const all = $('[data-all]', box);
    if (all) all.checked = false;
    sync();
  });
  const decide = (ids, acao, motivo, b, msg) => act(b, () => post(`${API}/garimpo/pessoas/decidir`, { ids, acao, motivo }), msg);
  on(box, 'click', '[data-so]', (e, b) => {
    f.so = b.dataset.so;
    f.page = 1;
    $$('[data-so]', box).forEach((x) => x.classList.toggle('active', x === b));
    load();
  });
  let typing;
  on(box, 'input', '[name=busca]', (e, i) => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      f.busca = i.value;
      f.page = 1;
      load();
    }, 350);
  });
  on(box, 'click', '[data-page]', (e, b) => {
    f.page = Number(b.dataset.page);
    load();
  });
  on(box, 'change', '[data-all]', (e, i) => ($$('[data-pick]', box).forEach((x) => { x.checked = i.checked; }), sync()));
  on(box, 'change', '[data-pick]', sync);
  on(box, 'click', '[data-bulk]', async (e, b) => (await decide(picked(), 'separar', null, b, (r) => `${many(r.feitos, 'pessoa separada', 'pessoas separadas')}.`)) && load());
  on(box, 'click', '[data-queue]', async (e, b) => {
    const r = await act(b, () => post(`${API}/garimpo/pessoas/fila`, { ids: picked(), canal: b.dataset.queue }));
    if (!r) return;
    await modal({ title: 'Fila do Caçador', body: html`<ul class="ev-lista">${[['Mensagens escritas para aprovar', r.na_fila], ['Já eram contato do CRM (sem mensagem fria)', r.ja_no_crm], ['Sem telefone para WhatsApp', r.sem_telefone], ['Não podiam entrar', r.ignorados]].filter(([, v]) => v).map(([l, v]) => html`<li><span>${l}</span><strong>${fmtNum(v)}</strong></li>`)}</ul>${r.na_fila ? html`<p><a href="#/engenharia/outbound" data-close>Aprovar no Caçador Outbound</a></p>` : ''}` });
    load();
  });
  on(box, 'click', '[data-imp]', async (e, b) => (await importFile(b, `${API}/garimpo/importar`, { tipo: b.dataset.imp }, (t) => (b.dataset.imp === 'perfis'
    ? [['Perfis completados', t.completados], ['Fora do Garimpo (ignorados)', t.fora_do_garimpo], ['Pediram para sair', t.bloqueados]]
    : [['Comentários aproveitados', t.aderentes], ['Em dúvida, para você olhar', t.em_duvida], ['Pessoas novas', t.perfis_novos], ['Ruído (não foi guardado)', t.ruido], ['Já tinham entrado', t.repetidos], ['De quem pediu para sair', t.bloqueados], ['Linhas incompletas', t.invalidos]]))) && load());
  on(box, 'click', '[data-d]', async (e, b) => {
    const p = data.rows.find((r) => r.id === Number(b.parentElement.dataset.person));
    const a = b.dataset.d;
    let r = null;
    if (a === 'separar' || a === 'voltar') r = await decide([p.id], a, null, b);
    else if (a === 'descartar') {
      const motivos = Object.fromEntries(Object.entries(data.motivos).filter(([k]) => k !== 'ignorado'));
      r = await modal({ title: `Descartar @${p.username}`, submitLabel: 'Descartar', body: html`<div class="grid">${field({ name: 'motivo', label: 'Motivo', type: 'select', options: items(motivos), required: true, full: true })}</div>`, onSubmit: (d) => post(`${API}/garimpo/pessoas/decidir`, { ids: [p.id], acao: 'descartar', motivo: d.motivo }) });
    } else if (a === 'dados') r = await enrich(p, data.frentes);
    else if (a === 'ficha') openLeadDrawer(Number(b.dataset.contact));
    else if (a === 'trilha') {
      const d = await act(b, () => get(`${API}/garimpo/pessoas/${p.id}`));
      if (d) await modal({ title: `@${p.username}`, wide: true, body: html`${d.origem ? originTpl(d.origem) : ''}${trailList(d.trilha)}` });
    } else if (a === 'apagar') r = (await confirmDialog('Apagar os dados', `Apagar tudo o que guardamos de @${p.username}? A pessoa não volta por outra planilha. Não dá para desfazer.`, { danger: true, confirmLabel: 'Apagar' })) && (await act(b, () => del(`${API}/garimpo/pessoas/${p.id}`), 'Dados apagados.'));
    if (r) load();
  });
  load();
  return () => clearTimeout(typing);
}

async function enrich(p, fronts) {
  const r = await modal({
    title: `Dados de @${p.username}`, wide: true,
    body: html`<p class="small"><a href="${profileUrl(p.username)}" target="_blank" rel="noopener">Abrir o perfil no Instagram</a> e copiar a bio. O telefone e o e-mail da bio são preenchidos sozinhos ao salvar.</p>
      <div class="grid">${field({ name: 'name', label: 'Nome', value: p.name })}${field({ name: 'front', label: 'Interesse', type: 'select', options: items(fronts), value: p.front })}${field({ name: 'bio', label: 'Bio', type: 'textarea', rows: 3, value: p.bio, full: true })}
      ${field({ name: 'link', label: 'Link da bio', value: p.link, full: true })}${field({ name: 'phone', label: 'Telefone com DDD', value: p.phone ? fmtPhone(p.phone) : '' })}${field({ name: 'email', label: 'E-mail', value: p.email })}${field({ name: 'city', label: 'Cidade', value: p.city })}${field({ name: 'notes', label: 'Observação', value: p.notes })}</div>`,
    onSubmit: (d) => patch(`${API}/garimpo/pessoas/${p.id}`, d),
  });
  if (!r) return null;
  if (r.no_crm.length) toast(`Já existe no CRM: ${r.no_crm.map((c) => c.name).join(', ')}. Não recebe mensagem fria.`);
  else toast(r.da_bio.length ? `Dados salvos. Peguei da bio: ${r.da_bio.join(' e ')}.` : 'Dados salvos.');
  return r;
}

/* ------------------------- Interação do Perfil ------------------------- */

const STAGE_KIND = { novo: 'warn', respondido: '', em_triagem: '', qualificado: 'ok', no_crm: 'ok', sem_interesse: 'muted', ignorado: 'muted' };

/** A conversa em ordem: o que chegou e o que já foi enviado, e no fim o que falta aprovar ou enviar. */
const threadTpl = (e) => [...e.chegaram.map((d) => [d.em, html`<blockquote class="ev-fala"><p>${d.texto || '[removido]'}</p><footer>DM, ${relTime(d.em)}</footer></blockquote>`]), ...e.mensagens.map((m) => [m.sent_at || (m.status === 'recusada' ? m.created_at : '9'), messageTpl(m)])]
  .sort((a, b) => a[0].localeCompare(b[0])).map(([, t]) => t);

const eventTpl = (e) => {
  const open = !['no_crm', 'sem_interesse', 'ignorado'].includes(e.etapa);
  return html`<article class="ev-gente" data-ev="${e.id}"><header><div><strong>${e.nome || at(e.username)}</strong>${e.nome ? html`<small>${at(e.username)}</small>` : ''}</div><span class="badges">${temp(e.sinal)}${e.frente ? badge(e.frente) : ''}${badge(e.etapa_nome, STAGE_KIND[e.etapa])}</span></header>
    <blockquote class="ev-fala"><p>${e.texto || '[removido]'}</p><footer>${e.kind === 'dm' ? 'DM' : 'Comentário'}, ${relTime(e.em)}${e.gatilho ? ` · gatilho: ${e.gatilho}` : ''}${e.post ? html` · <a href="${e.post}" target="_blank" rel="noopener">Ver o post</a>` : ''}</footer></blockquote>
    ${threadTpl(e)}
    ${e.atrasado ? html`<p class="small ev-motivo">Esperando a nossa resposta há mais de 15 minutos.</p>` : ''}
    <div class="inline-actions">${open ? html`<button type="button" class="btn small" data-e="responder">Escrever resposta</button>${e.etapa === 'qualificado' ? html`<button type="button" class="btn small primary" data-e="crm">Levar ao CRM</button>` : html`<button type="button" class="btn small" data-e="qualificar">Qualificar</button>`}
      <button type="button" class="btn small ghost" data-e="sem_interesse">Sem interesse</button><button type="button" class="btn small ghost" data-e="ignorar">Ignorar</button><button type="button" class="btn small ghost" data-e="sair">Pediu para sair</button>` : ''}
      ${e.contact_id ? html`<button type="button" class="btn small" data-e="ficha">Abrir o cadastro</button>` : ''}${['ignorado', 'sem_interesse'].includes(e.etapa) ? html`<button type="button" class="btn small" data-e="reabrir">Reabrir</button>` : ''}<button type="button" class="btn small ghost" data-e="trilha">Trilha</button></div></article>`;
};

export function interacao(view, params) {
  const pane = params.aba === 'gatilhos' ? 'gatilhos' : 'eventos';
  const f = { etapa: '', tipo: '', busca: '', page: 1 };
  let data = null;
  render(view, html`<div class="page wide ev-page">${tabs('interacao')}
    <div class="page-head"><div><h1>Interação do Perfil</h1><p class="muted">Quem comenta nos nossos posts ou manda DM. Cada etapa liga e desliga sozinha.</p></div>
      <div class="actions"><button type="button" class="btn" data-imp>Trazer comentários</button><button type="button" class="btn primary" data-new-ev>${icon('adicionar', 15)} Registrar interação</button></div></div>
    <div data-ig-box></div>
    <div data-stages class="ev-etapas"></div>
    <nav class="ev-sub"><a href="#/engenharia/interacao" class="${pane === 'eventos' ? 'active' : ''}">Interações</a><a href="#/engenharia/interacao?aba=gatilhos" class="${pane === 'gatilhos' ? 'active' : ''}">Gatilhos</a></nav>
    <div data-box><div class="loading">Carregando…</div></div></div>`);
  const box = $('[data-box]', view);
  const load = loadStep(box, () => `${API}/interacao?${new URLSearchParams(f)}`, (d) => {
    data = d;
    render($('[data-ig-box]', view), stripTpl(d.instagram));
    render($('[data-stages]', view), d.etapas.map((s, i) => html`<section class="card ${s.ligada ? 'on' : ''}"><header><b>${i + 1}</b><h3>${s.nome}</h3></header><p class="small muted">${s.faz}</p><p><strong>${fmtNum(s.numero)}</strong> <small class="muted">${s.rotulo}</small></p>
      <button type="button" role="switch" aria-checked="${s.ligada}" class="ev-switch" data-stage="${s.chave}" aria-label="${s.nome}"><i></i><span>${s.ligada ? 'Ligada' : 'Desligada'}</span></button></section>`));
    if (pane === 'gatilhos') {
      render(box, html`<section class="card"><div class="section-head"><h3>Gatilhos</h3><button type="button" class="btn primary" data-new-t>${icon('adicionar', 15)} Novo gatilho</button></div>
        <p class="small muted">Quando o comentário ou a DM tem a palavra, a resposta é preparada para você aprovar (com a etapa 2 ligada).</p>
        ${d.gatilhos.length ? html`<div class="ev-padroes">${d.gatilhos.map((t) => html`<article class="${t.active ? '' : 'off'}"><header><strong>${t.name}</strong>${badge(t.active ? 'Ativo' : 'Desligado', t.active ? 'ok' : 'muted')}</header>
          <small class="muted">${t.kind === 'dm' ? 'Quando chega DM' : t.post_code ? html`Comentário <a href="https://www.instagram.com/p/${t.post_code}/" target="_blank" rel="noopener">neste post</a>` : 'Comentário em qualquer post nosso'}${t.keywords ? ` com: ${t.keywords}` : ', com qualquer texto'}</small>
          ${t.public_reply && t.kind !== 'dm' ? html`<p class="ev-texto"><b>Pública:</b> ${t.public_reply.split('\n').filter(Boolean).join(' / ')}</p>` : ''}${t.dm_body ? html`<p class="ev-texto"><b>DM:</b> ${t.dm_body}</p>` : ''}
          <small class="muted">${t.usos ? `Usado ${many(t.usos, 'vez', 'vezes')}, ${many(t.qualificados, 'qualificado', 'qualificados')}` : 'Ainda não foi usado'}</small>
          <div class="inline-actions"><button type="button" class="btn small" data-t="${t.id}">Alterar</button><button type="button" class="btn small ghost" data-t-toggle="${t.id}">${t.active ? 'Desligar' : 'Ligar'}</button><button type="button" class="btn small ghost" data-t-del="${t.id}">Excluir</button></div></article>`)}</div>` : empty('Nenhum gatilho ainda.')}</section>`);
      return;
    }
    const total = Object.entries(d.contagem).reduce((a, [k, v]) => a + (k === 'ignorado' ? 0 : v), 0);
    render(box, html`<section class="card"><div class="ev-barra" data-filters>${[['', 'Todas', total], ...Object.entries(d.nomes).map(([k, l]) => [k, l, d.contagem[k] || 0])].filter(([k, , c]) => !k || c || k === f.etapa).map(([k, l, c]) => html`<button type="button" class="chip ${f.etapa === k ? 'active' : ''}" data-etapa="${k}">${l}<strong>${fmtNum(c)}</strong></button>`)}
        <select data-tipo aria-label="Tipo">${selectOptions([{ value: 'comentario', label: 'Comentários' }, { value: 'dm', label: 'DMs' }], f.tipo, { placeholder: 'Comentários e DMs' })}</select></div>
      ${d.rows.length ? html`<div class="ev-cards">${d.rows.map(eventTpl)}</div>${pager(d.total, d.page, d.limit)}` : empty(f.etapa || f.tipo ? 'Nenhuma interação com esse filtro.' : d.instagram.conectado ? 'Nenhuma interação ainda. Os comentários e as DMs aparecem aqui assim que a busca trouxer.' : 'Nenhuma interação registrada. Conecte o Instagram, registre à mão ou traga a planilha de comentários.')}</section>`);
  });
  on(view, 'click', '[data-ig-abrir]', () => instagramDialog(load));
  on(view, 'click', '[data-ig-buscar]', async (e, b) => (await fetchNow(b)) && load());
  on(view, 'click', '[data-stage]', async (e, b) => (await act(b, () => put(`${API}/interacao/etapas`, { [b.dataset.stage]: b.getAttribute('aria-checked') !== 'true' }))) && load());
  on(view, 'click', '[data-etapa]', (e, b) => {
    f.etapa = b.dataset.etapa;
    f.page = 1;
    load();
  });
  on(view, 'change', '[data-tipo]', (e, s) => {
    f.tipo = s.value;
    f.page = 1;
    load();
  });
  on(view, 'click', '[data-page]', (e, b) => {
    f.page = Number(b.dataset.page);
    load();
  });
  on(view, 'click', '[data-imp]', async (e, b) => (await importFile(b, `${API}/interacao/importar`, {}, (t) => [['Interações registradas', t.registrados], ['Ruído', t.ignorados], ['Já tinham entrado', t.repetidos], ['De quem pediu para sair', t.bloqueados], ['Linhas incompletas', t.invalidos]])) && load());
  on(view, 'click', '[data-new-ev]', async () => {
    const r = await modal({
      title: 'Registrar interação', submitLabel: 'Registrar',
      body: html`<div class="grid">${field({ name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'comentario', label: 'Comentário em post nosso' }, { value: 'dm', label: 'DM' }], value: 'comentario', allowEmpty: false, required: true })}${field({ name: 'usuario', label: 'Usuário do Instagram', placeholder: '@usuario', required: true })}
        ${field({ name: 'texto', label: 'O que a pessoa escreveu', type: 'textarea', rows: 3, required: true, full: true })}${field({ name: 'nome', label: 'Nome' })}${field({ name: 'post', label: 'Link do post' })}</div>`,
      onSubmit: (d) => post(`${API}/interacao/eventos`, d),
    });
    if (!r) return;
    toast(r.registrado ? (r.rascunhos ? 'Registrada, com a resposta pronta para aprovar.' : 'Interação registrada.') : { repetido: 'Esta interação já estava registrada.', pediu_para_sair: 'Esta pessoa pediu para sair: nada foi registrado.' }[r.motivo], r.registrado ? 'ok' : 'error');
    load();
  });
  // Gatilhos
  const trigger = (t = { kind: 'comentario' }) => modal({
    title: t.id ? 'Alterar o gatilho' : 'Novo gatilho', wide: true,
    body: html`<div class="grid">${field({ name: 'name', label: 'Nome', value: t.name, required: true })}${field({ name: 'kind', label: 'Quando', type: 'select', options: [{ value: 'comentario', label: 'Comentam em post nosso' }, { value: 'dm', label: 'Chega uma DM' }], value: t.kind, allowEmpty: false, required: true })}
      ${field({ name: 'keywords', label: 'Palavras (separe com vírgula)', value: t.keywords, placeholder: 'Vazio: qualquer texto' })}${field({ name: 'post', label: 'Só neste post (link)', value: t.post_code ? `https://www.instagram.com/p/${t.post_code}/` : '', placeholder: 'Vazio: qualquer post nosso' })}
      ${field({ name: 'public_reply', label: 'Resposta pública (uma variação por linha)', type: 'textarea', rows: 3, value: t.public_reply, full: true })}${field({ name: 'dm_body', label: 'DM', type: 'textarea', rows: 4, value: t.dm_body, full: true })}
      ${field({ name: 'front', label: 'Interesse', type: 'select', options: items(data.frentes), value: t.front, placeholder: 'Descobrir pelo texto' })}</div>
      <p class="small muted">Use {nome} e {tema} onde quiser. Quando a DM for da Ana, ela precisa se apresentar como assistente virtual.</p>`,
    onSubmit: (d) => (t.id ? patch(`${API}/interacao/gatilhos/${t.id}`, d) : post(`${API}/interacao/gatilhos`, d)),
  });
  const tr = (id) => data.gatilhos.find((t) => t.id === Number(id));
  on(view, 'click', '[data-new-t]', async () => (await trigger()) && (toast('Gatilho salvo.'), load()));
  on(view, 'click', '[data-t]', async (e, b) => (await trigger(tr(b.dataset.t))) && (toast('Gatilho salvo.'), load()));
  on(view, 'click', '[data-t-toggle]', async (e, b) => (await act(b, () => patch(`${API}/interacao/gatilhos/${b.dataset.tToggle}`, { active: !tr(b.dataset.tToggle).active }))) && load());
  on(view, 'click', '[data-t-del]', async (e, b) => (await confirmDialog('Excluir gatilho', `Excluir "${tr(b.dataset.tDel).name}"? As interações já registradas continuam.`, { danger: true, confirmLabel: 'Excluir' })) && (await act(b, () => del(`${API}/interacao/gatilhos/${b.dataset.tDel}`))) && load());
  // Uma interação
  on(view, 'click', '[data-e]', async (e, b) => {
    const ev = data.rows.find((r) => r.id === Number(b.closest('[data-ev]').dataset.ev));
    const a = b.dataset.e;
    const url = `${API}/interacao/eventos/${ev.id}`;
    let r = null;
    if (a === 'ficha') openLeadDrawer(ev.contact_id);
    else if (a === 'trilha') {
      const d = await act(b, () => get(url));
      if (d) await modal({ title: `@${ev.username}`, wide: true, body: trailList(d.trilha) });
    } else if (a === 'responder') {
      const d = await act(b, () => get(url));
      if (!d) return;
      r = await modal({
        title: `Responder @${ev.username}`, submitLabel: 'Enviar agora', altLabel: 'Guardar para aprovar',
        body: html`<div class="grid">${field({ name: 'canal', label: 'Onde', type: 'select', options: [{ value: 'direct', label: 'DM' }, ...(ev.kind === 'comentario' ? [{ value: 'comentario', label: 'Resposta pública no comentário' }] : [])], value: 'direct', allowEmpty: false, required: true })}
          ${field({ name: 'persona', label: 'Quem assina', type: 'select', options: [{ value: 'pessoa', label: 'Eu' }, { value: 'ana', label: 'Ana (assistente virtual)' }], value: 'pessoa', allowEmpty: false, required: true })}${field({ name: 'texto', label: 'Mensagem', type: 'textarea', rows: 4, required: true, full: true })}</div>
          <p class="small muted">Até 3 linhas, 1 pergunta e no máximo 1 emoji.</p><p class="small" data-saida aria-live="polite"></p>`,
        // "Enviar agora" só aparece para o que a própria pessoa assina e o Instagram aceita neste momento
        onMount: (form) => {
          const draw = () => {
            const v = d.envio[form.canal.value];
            const mine = form.persona.value === 'pessoa';
            const main = form.querySelector('[data-main]');
            main.hidden = !(mine && v?.pode);
            form.querySelector('[value=alt]').classList.toggle('primary', main.hidden);
            form.querySelector('[data-saida]').textContent = !mine ? 'A resposta da Ana sempre passa pela sua aprovação.' : !v ? 'Para enviar daqui, conecte o Instagram.' : v.pode ? `Ao enviar, ela vai direto para o Instagram${v.ate ? `. Prazo do Instagram: ${fmtDateTime(v.ate)}` : ''}.` : v.motivo || 'Esta resposta sai pelo aplicativo do Instagram.';
          };
          form.addEventListener('change', draw);
          draw();
          for (const el of [form.canal, form.persona]) el.dataset.nofocus = ''; // o cursor já começa na mensagem
        },
        onSubmit: (x, form, box, how) => post(`${url}/${how === 'alt' ? 'responder' : 'enviar'}`, x),
      });
      if (r?.enviada) toast('Enviada pelo Instagram.');
      else if (r?.enviada === false) toast(r.erro, 'error');
      else if (r) toast('Guardada para aprovar.');
    } else if (a === 'qualificar') {
      r = await modal({ title: `Qualificar @${ev.username}`, submitLabel: 'Qualificar', body: html`<div class="grid">${field({ name: 'front', label: 'Interesse', type: 'select', options: items(data.frentes), value: ev.front, required: true, full: true })}</div>`, onSubmit: (d) => post(`${url}/qualificar`, d) });
    } else if (a === 'sair') r = (await confirmDialog('Pediu para sair', `@${ev.username} não recebe mais nenhuma mensagem, em nenhum canal. Confirmar?`, { danger: true })) && (await act(b, () => post(`${url}/sair`), 'Registrado. Todas as filas pararam para esta pessoa.'));
    else r = await act(b, () => post(`${url}/${a}`), a === 'crm' ? (x) => (x.lead.existente ? 'Já existia um cadastro com este contato: liguei os dois.' : 'Lead criado no CRM.') : null);
    if (r) load();
  });
  bindMessages(view, (id) => data.rows.flatMap((r) => r.mensagens).find((m) => m.id === id), () => data.motivos_recusa, load);
  // Com a tela aberta, busca em silêncio a cada 2 minutos (o servidor ignora se acabou de buscar) e só redesenha se algo mudou
  const quiet = async () => {
    const ig = data?.instagram;
    if (!ig?.conectado || ig.reconectar || !ig.captura || document.hidden) return;
    const r = await post(`${API}/instagram/buscar`, { quieta: true }).catch(() => null);
    if (!r || !view.contains(box)) return;
    if (r.comentarios || r.dms || r.instagram.reconectar || pane === 'gatilhos') load();
    else render($('[data-ig-box]', view), stripTpl(data.instagram = r.instagram));
  };
  load().then(quiet);
  const timer = setInterval(quiet, 125000);
  return () => clearInterval(timer);
}

/* ------------------------- Caçador Outbound ------------------------- */

const OUT = [['rascunho', 'Para aprovar'], ['aprovada', 'Para enviar'], ['enviada', 'Enviadas'], ['respondida', 'Responderam'], ['recusada', 'Recusadas']];
const HELP = { rascunho: 'Cada mensagem é diferente. Leia, ajuste se precisar e aprove.', aprovada: 'Copie o texto, envie e marque "Já enviei". O WhatsApp sai pelo número da Ana, nunca pelo do Gabriel.', enviada: 'Quando a pessoa responder, registre aqui. Quem tem interesse vira lead na hora.', respondida: '', recusada: '' };

const queueTpl = (m) => html`<article class="ev-gente"><header><div><strong>${m.pessoa.nome || (m.pessoa.username ? at(m.pessoa.username) : 'Sem nome')}</strong><small>${m.pessoa.nome && m.pessoa.username ? at(m.pessoa.username) : ''}${m.pessoa.telefone ? html` ${fmtPhone(m.pessoa.telefone)}` : ''}</small></div><span class="badges">${temp(m.pessoa.temperatura)}${m.pessoa.frente ? badge(m.pessoa.frente) : ''}</span></header>
  ${m.origem ? originTpl(m.origem) : html`<small class="muted">Lead importado que ninguém chamou ainda.</small>`}${messageTpl(m)}
  ${m.status === 'aprovada' && !m.janela_aberta ? html`<p class="small warn-text">Fora do horário do contato frio para esta pessoa. Envie de segunda a sexta, das 8h às 20h, ou sábado, das 9h às 13h.</p>` : ''}
  ${m.pessoa.contact_id ? html`<div class="inline-actions"><button type="button" class="btn small ghost" data-ficha="${m.pessoa.contact_id}">Abrir o cadastro</button></div>` : ''}</article>`;

export function outbound(view) {
  const f = { status: 'rascunho', page: 1 };
  let data = null;
  render(view, html`<div class="page wide ev-page">${tabs('outbound')}
    <div class="page-head"><div><h1>Caçador Outbound</h1><p class="muted">O contato frio, separado da Interação. O agente escreve, você aprova e envia.</p></div>
      <div class="actions"><button type="button" class="btn" data-pace>Ajustar o ritmo</button><button type="button" class="btn primary" data-pull>${icon('adicionar', 15)} Trazer leads importados</button></div></div>
    <div data-pace-box></div><div data-box><div class="loading">Carregando…</div></div></div>`);
  const box = $('[data-box]', view);
  const load = loadStep(box, () => `${API}/outbound?${new URLSearchParams(f)}`, (d) => {
    data = d;
    const { ritmo: r, resultado: res } = d;
    const pct = (a) => (res.enviadas ? `${Math.round((a / res.enviadas) * 100)}% das enviadas` : '');
    const next = (c) => (c.hoje >= c.limite ? 'limite de hoje atingido' : c.proximo ? `próxima às ${new Date(c.proximo).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'pode enviar');
    render($('[data-pace-box]', view), html`${r.janela_aberta ? '' : html`<div class="alert warn">Fora do horário do contato frio (segunda a sexta, 8h às 20h; sábado, 9h às 13h). Dá para aprovar agora e enviar depois.</div>`}
      <div class="ev-resumo">${[['DM hoje', `${r.canais.direct.hoje} de ${r.canais.direct.limite}`, next(r.canais.direct)], ['WhatsApp hoje', `${r.canais.whatsapp.hoje} de ${r.canais.whatsapp.limite}`, next(r.canais.whatsapp)], ['Enviadas', fmtNum(res.enviadas), 'desde o início'], ['Responderam', fmtNum(res.responderam), pct(res.responderam)], ['Com interesse', fmtNum(res.interesse), pct(res.interesse)]]
    .map(([l, v, s]) => html`<div class="bi-tile"><span class="bi-label">${l}</span><strong class="bi-value">${v}</strong><span class="bi-sub muted">${s}</span></div>`)}</div>`);
    render(box, html`<section class="card"><div class="ev-barra">${OUT.map(([k, l]) => html`<button type="button" class="chip ${d.status === k ? 'active' : ''}" data-status="${k}">${l}<strong>${fmtNum(d.contagem[k])}</strong></button>`)}</div>
      ${HELP[d.status] ? html`<p class="small muted">${HELP[d.status]}</p>` : ''}${d.rows.length ? html`<div class="ev-cards">${d.rows.map(queueTpl)}</div>${pager(d.total, d.page, d.limit)}` : empty(d.status === 'rascunho' ? 'Nada para aprovar. Mande pessoas do Garimpo para a fila ou traga leads importados.' : 'Nada aqui.')}</section>`);
  });
  on(view, 'click', '[data-status]', (e, b) => {
    f.status = b.dataset.status;
    f.page = 1;
    load();
  });
  on(view, 'click', '[data-page]', (e, b) => {
    f.page = Number(b.dataset.page);
    load();
  });
  on(view, 'click', '[data-ficha]', (e, b) => openLeadDrawer(Number(b.dataset.ficha), { onChange: load }));
  on(view, 'click', '[data-pull]', async () => {
    const r = await modal({
      title: 'Trazer leads importados', submitLabel: 'Escrever as mensagens',
      body: html`<p>Entram os leads importados ou de prospecção que têm celular, que ninguém chamou ainda e que não pediram para sair.</p><div class="grid">${field({ name: 'quantidade', label: 'Quantos (até 50)', type: 'number', min: 1, max: 50, step: 1, value: 10, required: true })}</div>`,
      onSubmit: (d) => post(`${API}/outbound/leads`, d),
    });
    if (!r) return;
    toast(r.na_fila ? `${many(r.na_fila, 'mensagem escrita', 'mensagens escritas')} para aprovar.` : 'Nenhum lead importado esperando o primeiro contato.');
    f.status = 'rascunho';
    load();
  });
  on(view, 'click', '[data-pace]', async () => {
    const v = data?.ritmo.regras;
    if (!v) return;
    const r = await modal({
      title: 'Ajustar o ritmo',
      body: html`<div class="grid">${field({ name: 'limite_dia', label: 'Mensagens por dia em cada canal (até 50)', type: 'number', min: 1, max: 50, step: 1, value: v.limite_dia, required: true, full: true })}${field({ name: 'intervalo_min', label: 'Intervalo mínimo (minutos)', type: 'number', min: 1, step: 1, value: v.intervalo_min, required: true })}${field({ name: 'intervalo_max', label: 'Intervalo máximo (minutos)', type: 'number', min: 1, step: 1, value: v.intervalo_max, required: true })}</div>
        <p class="small muted">Comece com 20 por dia e suba aos poucos, para não bloquear a conta.</p>`,
      onSubmit: (d) => put(`${API}/outbound/regras`, d),
    });
    if (r) (toast('Ritmo salvo.'), load());
  });
  bindMessages(view, (id) => data.rows.find((m) => m.id === id), () => data.motivos, load);
  load();
}
