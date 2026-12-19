// Ações da proposta usadas na guia Propostas, no painel do lead e no detalhe da proposta:
// link on-line rastreável para o cliente, PDF e modelo de mensagem do WhatsApp por passo da régua.
import { get, post } from './api.js';
import { html, render, $, on, modal, toast, toastError, fmtDateTime, can, badge, empty } from './ui.js';
import { icon } from './icons.js';

/** Endereço do CRM (pasta onde a aplicação está aberta). */
const crmBase = () => location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
/**
 * Link da proposta: para o cliente, o endereço público (o site da Vero, quando configurado em Configurações › Geral, ou
 * /proposta no CRM); a visualização da equipe e o PDF abrem sempre no CRM.
 */
export const linkUrl = (info, team = false) => {
  if (!info?.token) return null;
  if (team || !info.public_base) return `${crmBase()}proposta/${info.token}${team ? '?equipe=1' : ''}`;
  return `${String(info.public_base).replace(/\/+$/, '')}/${info.token}`;
};

/** Tempo de leitura em formato curto: 45 s, 3 min 20 s, 1 h 05 min. */
export function readTime(s) {
  s = Number(s) || 0;
  if (!s) return '—';
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

const LINK_STATUS = { sem_link: ['Link não gerado', ''], aguardando: ['Aguardando', 'warn'], lido: ['Lido', 'info'], avancar: ['Avançar', 'ok'] };
/** Situação do link do cliente: Aguardando, Lido (data e hora da primeira abertura) ou Avançar. */
export function linkBadge(p) {
  const st = p.link_status || (p.link_advanced_at ? 'avancar' : p.link_first_opened_at ? 'lido' : p.public_token ? 'aguardando' : 'sem_link');
  const [label, tone] = LINK_STATUS[st];
  if (st === 'sem_link') return html`<span class="muted small">${label}</span>`;
  const when = st === 'avancar' ? p.link_advanced_at : st === 'lido' ? p.link_first_opened_at : null;
  return html`<span class="link-st st-${st}">${badge(label, tone)}${when ? html`<small>${fmtDateTime(when)}</small>` : ''}</span>`;
}

const copy = async (text, msg) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  toast(msg || 'Copiado.');
};

const SECTION_LABEL = {
  resumo: 'Resumo', valores: 'Valores', condicoes: 'Condições', estrategia: 'Estratégia', entrega: 'Entregas', como_funciona: 'Como funciona', investimento: 'Investimento',
  consultor: 'Consultor', avancar: 'Avançar', caracteristicas: 'Características', formas: 'Formas de contemplação', alavancagem: 'Alavancagem', aquisicao: 'Aquisição',
  extras: 'Outros quadros', importante: 'Importante', acao: 'Dúvidas e Avançar',
};
const PDF_ACTION = { pdf_gerado: 'Gerado', pdf_baixado: 'Baixado' };

/** Link da proposta: endereço para o cliente, "Ver como o cliente", acessos registrados e troca do link. */
export async function proposalLinkDialog(p, onChange) {
  let info;
  try {
    if (can.write()) await post(`/api/propostas/${p.id}/link`, {});
    info = await get(`/api/propostas/${p.id}/link`);
  } catch (e) {
    return toastError(e);
  }
  const body = (i) => html`<p class="hint">Versão on-line da proposta para o cliente abrir no celular, no mesmo modelo do PDF. O CRM registra cada abertura (data e hora), o tempo na proposta, até onde ele leu, as dúvidas enviadas e o clique em "Avançar" (aceite, que leva o cliente à ficha cadastral).</p>
    ${i.token ? html`<div class="link-row"><input readonly value="${linkUrl(i)}" aria-label="Link da proposta" data-nofocus>
      <button type="button" class="btn primary" data-copy-link>${icon('copiar', 16)} Copiar link</button>
      <a class="btn" href="${linkUrl(i, true)}" target="_blank" rel="noopener">${icon('olho', 16)} Ver como o cliente</a></div>` : html`<div class="alert warn">O link ainda não foi gerado para esta proposta.</div>`}
    <div class="kpis small link-kpis">
      <div class="kpi"><div class="kpi-label">Status do link</div><div class="kpi-value">${linkBadge({ link_status: i.status, link_first_opened_at: i.first_opened_at, link_advanced_at: i.advanced_at })}</div></div>
      <div class="kpi"><div class="kpi-label">Acessos</div><div class="kpi-value">${i.views}</div><div class="kpi-sub">${i.last_opened_at ? `último ${fmtDateTime(i.last_opened_at)}` : 'nenhum ainda'}</div></div>
      <div class="kpi"><div class="kpi-label">Tempo na proposta</div><div class="kpi-value">${readTime(i.seconds)}</div><div class="kpi-sub">somando os acessos</div></div>
      <div class="kpi"><div class="kpi-label">Leitura</div><div class="kpi-value">${i.max_scroll != null ? `${i.max_scroll}%` : '—'}</div><div class="kpi-sub">até onde rolou a página</div></div>
    </div>
    ${i.advanced_note ? html`<div class="alert ok">Mensagem do cliente ao avançar: “${i.advanced_note}”</div>` : ''}
    ${i.questions_list?.length ? html`<h3 class="sub-h">Dúvidas do cliente (${i.questions_list.length})</h3><ul class="prop-questions">${i.questions_list.map((q) => html`<li><small class="muted">${fmtDateTime(q.at)}</small><p>“${q.text}”</p></li>`)}</ul>` : ''}
    <h3 class="sub-h">Acessos do cliente</h3>
    ${i.views_list.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th>Abertura</th><th>Tempo</th><th>Leitura</th><th>O que viu</th><th>Aparelho</th></tr></thead><tbody>
      ${i.views_list.map((v) => html`<tr><td>${fmtDateTime(v.started_at)}</td><td>${readTime(v.seconds)}</td><td>${v.max_scroll}%</td><td class="small">${v.sections.map((x) => SECTION_LABEL[x] || x).join(', ') || '—'}</td><td>${v.device === 'mobile' ? 'Celular' : v.device === 'desktop' ? 'Computador' : '—'}</td></tr>`)}
    </tbody></table></div>` : empty('O cliente ainda não abriu o link.')}
    <h3 class="sub-h">PDF da proposta</h3>
    ${i.pdf_list?.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th>Quando</th><th>Ação</th><th>Quem</th><th>Por onde</th></tr></thead><tbody>
      ${i.pdf_list.map((x) => html`<tr><td>${fmtDateTime(x.at)}</td><td>${PDF_ACTION[x.action] || x.action}</td><td>${x.user_name || 'Simulador'}</td><td class="small">${x.origin || '—'}</td></tr>`)}
    </tbody></table></div>` : empty('Nenhum PDF gerado ou baixado ainda.')}
    ${can.write() && i.token ? html`<p class="small"><button type="button" class="btn ghost small" data-renew>Gerar novo link</button> <span class="muted">o link atual deixa de abrir (use se foi enviado para a pessoa errada).</span></p>` : ''}`;
  await modal({
    title: `Link da proposta ${String(p.code).replace(/-v\d+$/, '')}`,
    wide: true,
    body: body(info),
    onMount(form) {
      on(form, 'click', '[data-copy-link]', () => copy(linkUrl(info), 'Link da proposta copiado.'));
      on(form, 'click', '[data-renew]', async () => {
        try {
          await post(`/api/propostas/${p.id}/link`, { renew: true });
          info = await get(`/api/propostas/${p.id}/link`);
          render($('.modal-body', form.closest('.modal')), body(info));
          toast('Novo link gerado. O anterior não abre mais.');
          onChange?.();
        } catch (e) {
          toastError(e);
        }
      });
    },
  });
  onChange?.();
}

/**
 * PDF: o PDF gerado no simulador (quando existe) ou a versão on-line pronta para imprimir/salvar em PDF. Os dois ficam no
 * histórico da proposta (o download do anexo é registrado pelo servidor; a versão para imprimir, aqui).
 */
export async function proposalPdf(p) {
  if (p.pdf_attachment_id && !window.CRM_PREVIEW) return window.open(`${crmBase()}api/anexos/${p.pdf_attachment_id}`, '_blank', 'noopener');
  const w = window.open('about:blank', '_blank');
  try {
    if (can.write()) await post(`/api/propostas/${p.id}/link`, {});
    const info = await get(`/api/propostas/${p.id}/link`);
    if (!info.token) throw new Error('Gere o link da proposta para montar o PDF.');
    await post(`/api/propostas/${p.id}/pdf`, { kind: 'impressao' }).catch(() => {});
    const url = `${linkUrl(info, true)}&imprimir=1`;
    if (w) w.location.href = url;
    else window.open(url, '_blank');
  } catch (e) {
    w?.close();
    toastError(e);
  }
}

/** Modelo de mensagem do WhatsApp do passo da régua, com o link da proposta; envia pelo WhatsApp Web ou copia. */
export async function proposalWhatsapp(p, onChange) {
  let t;
  let info = null;
  try {
    if (can.write() && p.status !== 'substituida') info = await post(`/api/propostas/${p.id}/link`, {});
    t = await get(`/api/propostas/${p.id}/whatsapp`);
    info = info || t.link;
  } catch (e) {
    return toastError(e);
  }
  const url = linkUrl(info);
  const textOf = (step) => (t.steps.find((x) => x.step === step)?.text || '').replace(/\{link\}/g, url || '(link da proposta)').replace(/\\n/g, '\n');
  const draft = p.status === 'rascunho';
  const phone = t.phone.length >= 10 && t.phone.length <= 11 ? `55${t.phone}` : t.phone;
  const ok = await modal({
    title: 'Mensagem para o WhatsApp',
    wide: true,
    body: html`<div class="form-grid">
      <div class="field"><label>Passo da régua</label><select name="step">${t.steps.map((x) => html`<option value="${x.step}" ${x.step === t.current ? 'selected' : ''}>${x.title}</option>`)}</select></div>
      <div class="field"><label>Para</label><input value="${phone ? `+${phone}` : 'Cliente sem WhatsApp/telefone no cadastro'}" readonly data-nofocus></div>
      <div class="field full"><label>Mensagem</label><textarea name="text" rows="6">${textOf(t.current)}</textarea><small class="muted">Edite à vontade antes de enviar. O link abre a proposta on-line e registra a leitura.</small></div>
      ${draft && can.write() ? html`<label class="check full"><input type="checkbox" name="mark_sent" value="1" ${t.current === 'D0' ? 'checked' : ''}> Marcar como enviada ao cliente e iniciar a régua de follow-up (Dia 0 a Dia 14)</label>` : ''}
    </div>
    <p class="small"><button type="button" class="btn ghost small" data-copy-msg>${icon('copiar', 14)} Copiar mensagem</button></p>`,
    submitLabel: phone ? 'Abrir no WhatsApp' : 'Copiar e fechar',
    onMount(form) {
      form.step.addEventListener('change', () => (form.text.value = textOf(form.step.value)));
      on(form, 'click', '[data-copy-msg]', () => copy(form.text.value, 'Mensagem copiada.'));
    },
    async onSubmit(d) {
      // Abre o WhatsApp ainda dentro do clique (evita o bloqueio de janelas do navegador)
      if (phone) window.open(`https://wa.me/${phone}?text=${encodeURIComponent(d.text)}`, '_blank', 'noopener');
      else await copy(d.text, 'Mensagem copiada.');
      if (d.mark_sent) {
        await post(`/api/propostas/${p.id}/status`, { status: 'apresentada', sent_channel: 'whatsapp' });
        toast('Proposta marcada como enviada: a régua de follow-up foi criada na agenda.');
      }
      return true;
    },
  });
  if (ok) onChange?.();
}

/** Opções da proposta num único botão: o menu traz Link da proposta, Gerar PDF e Mensagem do WhatsApp. */
export const optionButtons = (p) => html`<span class="prop-opts">
  <button type="button" class="btn small opt-btn" data-p-menu="${p.id}" aria-haspopup="menu" aria-expanded="false" title="Link, PDF e WhatsApp">${icon('menu', 15)} Opções</button>
  <span class="opt-menu" role="menu" hidden>
    <button type="button" role="menuitem" data-p-link="${p.id}">${icon('link', 15)} Link da proposta <small>copiar, ver como o cliente e acessos</small></button>
    <button type="button" role="menuitem" data-p-pdf="${p.id}">${icon('pdf', 15)} Gerar PDF</button>
    <button type="button" role="menuitem" data-p-wa="${p.id}">${icon('whatsapp', 15)} Mensagem do WhatsApp <small>modelo do passo da régua</small></button>
  </span>
</span>`;

const closeMenus = (except) => document.querySelectorAll('.opt-menu:not([hidden])').forEach((m) => {
  if (m === except) return;
  m.hidden = true;
  m.previousElementSibling?.setAttribute('aria-expanded', 'false');
});
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.prop-opts')) closeMenus();
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenus());
  // Rolagem ou redimensionamento fecham o menu (ele fica fixo na tela)
  document.addEventListener('scroll', (e) => !e.target.closest?.('.opt-menu') && closeMenus(), true);
  window.addEventListener('resize', () => closeMenus());
}

/** Liga os botões de opções de uma área da tela. find(id) devolve a proposta da lista atual. */
export function bindOptionButtons(root, find, onChange) {
  on(root, 'click', '[data-p-menu]', (e, b) => {
    e.stopPropagation();
    const menu = b.nextElementSibling;
    closeMenus(menu);
    menu.hidden = !menu.hidden;
    b.setAttribute('aria-expanded', String(!menu.hidden));
    if (menu.hidden) return;
    // Posição fixa na tela (escapa do recorte das colunas do kanban, tabelas e painéis); abre para cima se não couber
    const r = b.getBoundingClientRect();
    menu.style.left = '0px';
    menu.style.top = '0px';
    // Ancestral com transform/backdrop-filter muda a referência do "fixed": desconta a origem medida
    const o = menu.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const x = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const y = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
    menu.style.left = `${x - o.left}px`;
    menu.style.top = `${y - o.top}px`;
  });
  on(root, 'click', '.opt-menu [role=menuitem]', () => closeMenus());
  on(root, 'click', '[data-p-link]', (e, b) => {
    e.stopPropagation();
    const p = find(Number(b.dataset.pLink));
    if (p) proposalLinkDialog(p, onChange);
  });
  on(root, 'click', '[data-p-pdf]', (e, b) => {
    e.stopPropagation();
    const p = find(Number(b.dataset.pPdf));
    if (p) proposalPdf(p);
  });
  on(root, 'click', '[data-p-wa]', (e, b) => {
    e.stopPropagation();
    const p = find(Number(b.dataset.pWa));
    if (p) proposalWhatsapp(p, onChange);
  });
}

