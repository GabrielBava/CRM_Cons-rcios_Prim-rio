// Ficha Cadastral do Participante: página aberta pelo cliente (sem login) para completar cadastro, endereço e documentos
// e concluir a pré-venda, com instruções e aviso de privacidade (LGPD).
import { get, post } from '../api.js';
import { html, raw, render, $, $$, on, field, formData, toast, toastError, fmtDateTime } from '../ui.js';
import { fileToBase64, bindCepAutofill } from './record-tabs.js';
import { bindMasks, maskPhone, validPhone, validEmail } from '../masks.js';

const LABELS = {
  name: 'Nome completo', doc: 'CPF', rg: 'RG', rg_issuer: 'Órgão emissor do RG (ex.: SSP/SP)', phone1: 'Telefone', phone2: 'Telefone 2', whatsapp: 'WhatsApp', email: 'E-mail',
  bank_name: 'Banco', bank_agency: 'Agência', bank_account: 'Conta com dígito', confirm_call_at: 'Data e horário da ligação',
  birthplace: 'Naturalidade (cidade/UF)', nationality: 'Nacionalidade', sex: 'Sexo', marital_status: 'Estado civil', property_regime: 'Regime de bens',
  birth_date: 'Data de nascimento', mother_name: 'Nome da mãe', profession: 'Profissão', income_range: 'Renda mensal',
  spouse_name: 'Nome do cônjuge', spouse_doc: 'CPF do cônjuge', spouse_profession: 'Profissão do cônjuge', spouse_income_range: 'Renda do cônjuge',
  legal_name: 'Razão social', trade_name: 'Nome fantasia', state_registration: 'Inscrição estadual', opening_date: 'Data de abertura',
  main_activity: 'Atividade / CNAE', revenue_range: 'Faturamento anual', website: 'Site',
};
const LISTS = { sex: 'sexo', marital_status: 'estado_civil', property_regime: 'regime_bens', income_range: 'faixa_renda', spouse_income_range: 'faixa_renda', revenue_range: 'faixa_faturamento' };
const TYPES = { birth_date: 'date', opening_date: 'date', email: 'email', phone1: 'tel', phone2: 'tel', whatsapp: 'tel', website: 'url', confirm_call_at: 'datetime' };
const DOC_PUBLIC = { pendente: ['Pendente', 'warn'], recebido: ['Recebido: em conferência', ''], aprovado: ['Aprovado', 'ok'], recusado: ['Reprovado: envie novamente', 'danger'], vencido: ['Vencido: envie um atualizado', 'danger'] };
const SPOUSE = ['spouse_name', 'spouse_doc', 'spouse_profession', 'spouse_income_range', 'property_regime'];

/* Chave de acesso da ficha (depois dos 4 dígitos do celular): só nesta aba do navegador, por até 2 horas */
const keyStore = {
  get: (t) => {
    try {
      return sessionStorage.getItem(`ficha:${t}`) || '';
    } catch {
      return '';
    }
  },
  set: (t, k) => {
    try {
      if (k) sessionStorage.setItem(`ficha:${t}`, k);
      else sessionStorage.removeItem(`ficha:${t}`);
    } catch {}
  },
};

/** Tela de segurança: "Olá, Nome Sobrenome" e os 4 últimos dígitos do celular antes de qualquer dado. */
function verifyScreen(app, token, d, onOk) {
  render(app, html`<div class="public-page verify-page">
    <header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span><h1>Ficha Cadastral do Participante</h1></header>
    <form class="card verify-card" id="vf" novalidate>
      <h2>Olá, ${d.greeting || 'cliente'}!</h2>
      <p>Por questões de segurança, favor informar os <strong>últimos quatro dígitos do seu telefone celular</strong> para seguir com as informações.</p>
      ${d.has_phone === false ? html`<div class="alert warn">Não encontramos um celular no seu cadastro. Fale com seu especialista para receber um novo link.</div>` : ''}
      <div class="digits" role="group" aria-label="Últimos 4 dígitos do celular">${[0, 1, 2, 3].map((i) => html`<input class="digit" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="Dígito ${i + 1}" data-i="${i}">`)}</div>
      <div class="modal-error" ${d.locked_until ? '' : raw('hidden')}>${d.locked_until ? 'Por segurança, o acesso está bloqueado por alguns minutos. Tente de novo mais tarde ou fale com seu especialista.' : ''}</div>
      <button class="btn primary big" type="submit">Continuar</button>
      <p class="small muted">Seus dados só aparecem depois desta confirmação. Nunca pedimos senhas ou códigos recebidos por SMS.${d.company ? ` · ${d.company}` : ''}</p>
    </form></div>`);
  const form = $('#vf', app);
  const inputs = [...form.querySelectorAll('.digit')];
  inputs[0].focus();
  inputs.forEach((inp, i) => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/\D/g, '').slice(-1);
      if (inp.value && inputs[i + 1]) inputs[i + 1].focus();
      if (inputs.every((x) => x.value)) form.requestSubmit();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !inp.value && inputs[i - 1]) inputs[i - 1].focus();
    });
    inp.addEventListener('paste', (e) => {
      const t = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(-4);
      if (t.length === 4) {
        e.preventDefault();
        t.split('').forEach((ch, k) => (inputs[k].value = ch));
        form.requestSubmit();
      }
    });
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.modal-error', form);
    err.hidden = true;
    const digits = inputs.map((x) => x.value).join('');
    if (digits.length !== 4) {
      err.hidden = false;
      err.textContent = 'Informe os 4 últimos dígitos do seu celular.';
      return;
    }
    try {
      const r = await post('/api/publico/ficha/verificar', { token, digits });
      keyStore.set(token, r.key);
      onOk(r.key);
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message;
      inputs.forEach((x) => (x.value = ''));
      inputs[0].focus();
    }
  });
}

/** Botão fixo "Precisa de ajuda?": o pedido vira tarefa e aviso para o especialista (e o WhatsApp dele, se houver). */
function supportFab(app, token, info = {}) {
  app.querySelectorAll(':scope > .support-fab-wrap').forEach((n) => n.remove());
  const box = document.createElement('div');
  box.className = 'support-fab-wrap';
  const wa = info.whatsapp ? `https://wa.me/${info.whatsapp}?text=${encodeURIComponent('Olá! Estou preenchendo a ficha cadastral e preciso de ajuda.')}` : null;
  render(box, html`<button type="button" class="support-fab" aria-expanded="false" aria-controls="support-panel">Precisa de ajuda?</button>
    <div class="support-panel card" id="support-panel" hidden>
      <h3>Suporte do time ${info.company || 'Vero'}</h3>
      <p class="small muted">Escreva sua dúvida: ${info.name ? `${info.name}, seu especialista,` : 'seu especialista'} recebe na hora e retorna para você.</p>
      <textarea rows="3" maxlength="1000" placeholder="Ex.: não sei qual documento enviar como comprovante de endereço." aria-label="Sua dúvida"></textarea>
      <div class="modal-error" hidden></div>
      <div class="form-actions"><button type="button" class="btn primary" data-support-send>Enviar pedido de suporte</button></div>
      ${wa ? html`<p class="small">Prefere conversar? <a href="${wa}" target="_blank" rel="noopener noreferrer">Chamar no WhatsApp</a></p>` : ''}
    </div>`);
  app.appendChild(box);
  const btn = $('.support-fab', box);
  const panel = $('.support-panel', box);
  btn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) $('textarea', panel).focus();
  });
  on(box, 'click', '[data-support-send]', async (e, b) => {
    const err = $('.modal-error', panel);
    err.hidden = true;
    const message = $('textarea', panel).value.trim();
    if (message.length < 3) {
      err.hidden = false;
      err.textContent = 'Escreva sua dúvida.';
      return;
    }
    b.disabled = true;
    try {
      await post('/api/publico/ficha/suporte', { token, message });
      render(panel, html`<h3>Pedido enviado</h3><p>Recebemos sua mensagem. ${info.name || 'Seu especialista'} vai falar com você em breve.</p>${wa ? html`<p class="small"><a href="${wa}" target="_blank" rel="noopener noreferrer">Chamar no WhatsApp</a></p>` : ''}`);
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message;
      b.disabled = false;
    }
  });
}

const EXTRA = ['bank_name', 'bank_agency', 'bank_account', 'pay_first_method', 'pay_method', 'confirm_call_at'];
const localInput = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export async function show(host, token) {
  // Cada abertura usa um contêiner novo (os eventos de uma abertura anterior não se acumulam)
  const app = document.createElement('div');
  host.replaceChildren(app);
  render(app, html`<div class="public-page"><div class="card">Carregando…</div></div>`);
  let key = keyStore.get(token);
  let d;
  const fetchForm = () => get('/api/publico/ficha', { token }, key ? { 'X-Ficha-Key': key } : {});
  try {
    d = await fetchForm();
  } catch (e) {
    render(app, html`<div class="public-page"><div class="card"><h1>Link indisponível</h1><p>${e.message}</p></div></div>`);
    return;
  }
  if (d.needs_verification) {
    keyStore.set(token, '');
    verifyScreen(app, token, d, async (k) => {
      key = k;
      try {
        d = await fetchForm();
        start();
      } catch (e) {
        render(app, html`<div class="public-page"><div class="card"><h1>Link indisponível</h1><p>${e.message}</p></div></div>`);
      }
    });
    supportFab(host, token, { company: d.company });
    return;
  }
  start();

  function start() {
  // Rascunho: o que o cliente digitou fica preservado ao salvar, enviar documentos ou ver o que falta. O rascunho
  // salvo automaticamente no servidor (sem validação) volta quando o cliente abre o link de novo.
  let draft = d.draft && (d.draft.values || d.draft.address) ? { values: d.draft.values || {}, address: d.draft.address || {} } : null;
  const restoredAt = draft ? d.draft_at : null;
  let missing = new Set();
  let dirty = false;
  let checkAll = () => null;
  let autosaveAt = null;
  let autosaveTimer = null;
  const opt = (f) => (d.options[LISTS[f]] || []).map((o) => ({ value: o.value, label: o.label }));
  const val = (f) => (draft && f in draft.values ? draft.values[f] : d.values[f]);
  const addrVal = (f) => (draft && f in draft.address ? draft.address[f] : d.address?.[f]);
  const isMarried = (v) => (d.options.estado_civil || []).find((o) => o.value === v)?.flags?.conjuge;
  const married = () => isMarried($('[name=marital_status]', app)?.value ?? val('marital_status'));
  const req = d.required || { fields: [], spouse: [], address: [], extra: [] };
  const requiredNow = () => [...req.fields, ...(married() ? req.spouse : []), ...req.address, ...(req.extra || [])];
  const isReq = (f) => [...req.fields, ...req.spouse, ...(req.extra || [])].includes(f);
  const fieldsFor = (list) =>
    list.map((f) => field({ name: f, label: f === 'doc' && d.kind === 'PJ' ? 'CNPJ' : LABELS[f] || f, value: val(f), type: LISTS[f] ? 'select' : TYPES[f] || 'text', options: LISTS[f] ? opt(f) : undefined, required: isReq(f) }));
  const main = Object.keys(d.values).filter((f) => !SPOUSE.includes(f) && !EXTRA.includes(f));
  const filled = () => req.fields.every((f) => val(f));
  const auth = (body) => ({ ...body, token, key });
  const radios = (name, label) => html`<div class="field radio-field" data-radio="${name}"><label>${label}${isReq(name) ? html` <span class="req">*</span>` : ''}</label>
    <div class="radio-row" role="radiogroup" aria-label="${label}">${(d.pay_methods || []).map((m) => html`<label class="radio-pill"><input type="radio" name="${name}" value="${m.value}" ${val(name) === m.value ? 'checked' : ''}><span>${m.label}</span></label>`)}</div></div>`;
  /** Lê o formulário para o rascunho (sem perder nada do que foi digitado). */
  const syncDraft = () => {
    const form = $('#pf', app);
    if (!form) return;
    const all = formData(form);
    draft = { values: {}, address: {} };
    for (const f of Object.keys(d.values)) if (f in all) draft.values[f] = all[f];
    for (const f of ['pay_first_method', 'pay_method']) if (!(f in all)) draft.values[f] = val(f) ?? null;
    for (const f of ['cep', 'street', 'number', 'complement', 'district', 'city', 'state', 'notes']) draft.address[f] = all[f];
  };
  const boxOf = (f, form) => (form.querySelector(`[data-radio="${f}"]`) || form[f]?.closest?.('.field'));
  const valueOf = (f, form) => (form.querySelector(`[data-radio="${f}"]`) ? form.querySelector(`input[name="${f}"]:checked`)?.value || '' : form[f]?.value || '');
  /** Destaca em vermelho claro os campos obrigatórios vazios (e os documentos que faltam). */
  const markMissing = (scroll) => {
    const form = $('#pf', app);
    if (!form) return [];
    const empty = requiredNow().filter((f) => (form[f] || form.querySelector(`[data-radio="${f}"]`)) && !String(valueOf(f, form)).trim());
    $$('.field.missing', form).forEach((el) => el.classList.remove('missing'));
    empty.forEach((f) => boxOf(f, form)?.classList.add('missing'));
    $$('.doc-list li', app).forEach((li) => li.classList.toggle('missing', missing.has(`doc:${li.dataset.doc}`)));
    $('#consents', app)?.classList.toggle('missing', missing.has('consents'));
    if (scroll && empty.length) {
      const el = boxOf(empty[0], form);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      (form[empty[0]]?.focus ? form[empty[0]] : el?.querySelector('input'))?.focus?.();
    }
    return empty;
  };
  const showAutosave = (text, kind = '') => {
    const el = $('.autosave', app);
    if (el) {
      el.textContent = text;
      el.className = `autosave small ${kind}`;
    }
  };
  /** Rascunho automático: alguns segundos depois de cada alteração, sem validar (campos com erro também ficam guardados). */
  const autosave = async () => {
    clearTimeout(autosaveTimer);
    if (!dirty) return;
    syncDraft();
    dirty = false;
    showAutosave('Salvando rascunho…');
    try {
      const r = await post('/api/publico/ficha/rascunho', auth({ draft }));
      autosaveAt = r.draft_at;
      showAutosave(`Rascunho salvo automaticamente às ${new Date(autosaveAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Para enviar ao especialista, clique em "Salvar meus dados".`, 'ok-text');
    } catch (ex) {
      dirty = true;
      if (ex.status === 401) return expired();
      showAutosave('Não foi possível salvar o rascunho agora. O que você digitou continua na tela.', 'warn-text');
    }
  };
  const scheduleAutosave = () => {
    dirty = true;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(autosave, 4000);
  };
  window.addEventListener('pagehide', () => dirty && autosave());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && dirty && autosave());
  const save = async () => {
    syncDraft();
    clearTimeout(autosaveTimer);
    dirty = false;
    await post('/api/publico/ficha', auth({ values: draft.values, address: draft.address }));
    const fresh = await fetchForm();
    if (fresh.needs_verification) throw Object.assign(new Error('Sua confirmação expirou.'), { expired: true });
    d = fresh;
    draft = null;
  };
  const expired = () => {
    keyStore.set(token, '');
    toastError(new Error('Por segurança, confirme de novo os 4 últimos dígitos do seu celular.'));
    show(host, token);
  };
  const pr = d.proposal;
  const money = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const draw = () => {
    render(app, html`<div class="public-page">
      <header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span><h1>Ficha Cadastral do Participante</h1>
        <p class="muted">${d.company ? `${d.company} · ` : ''}Cadastro para a sua adesão ao consórcio${d.consultant ? `, com ${d.consultant} como seu especialista` : ''}. Este link é pessoal e vale até ${fmtDateTime(d.expires_at)}.</p></header>
      ${d.completed ? html`<div class="alert ok-alert"><strong>Cadastro enviado. Obrigado!</strong> Seu especialista vai conferir os dados e os documentos e seguir com o termo de adesão. Se precisar corrigir algo, ainda é possível editar abaixo.</div>` : ''}
      ${restoredAt && draft ? html`<div class="alert draft-alert"><strong>Recuperamos o que você estava preenchendo</strong> (rascunho de ${fmtDateTime(restoredAt)}). Confira e clique em "Salvar meus dados".</div>` : ''}
      ${pr ? html`<section class="card proposal-summary"><h2>Resumo da sua proposta</h2>
        <p class="small muted">Proposta ${pr.code}${pr.administrator ? ` · ${pr.administrator}` : ''}${pr.plan ? ` · ${pr.plan}` : ''}</p>
        <dl class="summary-grid">
          <div><dt>Estratégia</dt><dd>${pr.strategy || '—'}</dd></div>
          <div><dt>Tipo de pessoa</dt><dd>${pr.person_type}</dd></div>
          <div><dt>Segmento da carta</dt><dd>${pr.segment || '—'}</dd></div>
          <div><dt>Crédito contratado</dt><dd>${money(pr.credit_value)}</dd></div>
          <div><dt>Prazo</dt><dd>${pr.term_months ? `${pr.term_months} meses` : '—'}</dd></div>
          <div><dt>Fator redutor</dt><dd>${pr.reducer || '—'}</dd></div>
          <div><dt>Seguro prestamista</dt><dd>${pr.insurance}</dd></div>
        </dl></section>` : ''}
      <section class="card howto"><h2>Como preencher</h2>
        <ol class="steps-public">
          <li class="${filled() ? 'done' : ''}"><strong>Confira seus dados</strong> e complete o que estiver em branco. Os campos com <span class="req">*</span> são obrigatórios.</li>
          <li class="${d.values.bank_account && d.values.pay_method ? 'done' : ''}"><strong>Dados bancários e pagamento:</strong> informe sua conta e como prefere pagar a 1ª parcela e as demais.</li>
          <li class="${d.address?.cep ? 'done' : ''}"><strong>Endereço:</strong> digite o CEP e o endereço é preenchido automaticamente.</li>
          <li class="${d.values.confirm_call_at ? 'done' : ''}"><strong>Ligação de confirmação:</strong> escolha o melhor dia e horário para confirmarmos seus dados.</li>
          <li class="${d.documents.every((x) => ['recebido', 'aprovado'].includes(x.status)) ? 'done' : ''}"><strong>Documentos:</strong> envie o documento de identificação e o comprovante de endereço, em foto ou PDF.</li>
          <li class="${d.completed ? 'done' : ''}"><strong>Conclua o cadastro</strong> no botão no fim da página. Pronto: seu especialista é avisado na hora.</li>
        </ol>
        <p class="small muted">Leva cerca de 5 minutos. O que você digita é guardado automaticamente como rascunho: pode sair e voltar depois pelo mesmo link.</p></section>
      <form class="card" id="pf" novalidate>
        <h2>${d.kind === 'PJ' ? 'Dados da empresa' : 'Seus dados'}</h2>
        <div class="grid">${fieldsFor(main)}</div>
        ${d.kind === 'PF' ? html`<div class="spouse" ${married() ? '' : raw('hidden')}><h3>Cônjuge</h3><div class="grid">${fieldsFor(SPOUSE)}</div></div>` : ''}
        <h2>Dados bancários</h2>
        <p class="small muted">Conta ${d.kind === 'PJ' ? 'da empresa' : 'em seu nome'}, usada pela administradora para devoluções e créditos. Nunca pedimos senhas.</p>
        <div class="grid three">${fieldsFor(['bank_name', 'bank_agency', 'bank_account'])}</div>
        <h2>Preferência de pagamento</h2>
        <div class="grid">${radios('pay_first_method', 'Forma de pagamento da 1ª parcela')}${radios('pay_method', 'Forma de pagamento das demais parcelas')}</div>
        <h2>Endereço</h2>
        <div class="grid">
          <div class="field"><label>CEP${req.address.includes('cep') ? html` <span class="req">*</span>` : ''}</label><input name="cep" value="${addrVal('cep') || ''}" inputmode="numeric" maxlength="9" autocomplete="postal-code"><small class="cep-msg">Digite o CEP para preencher o endereço automaticamente.</small></div>
          ${field({ name: 'street', label: 'Logradouro', value: addrVal('street'), required: req.address.includes('street') })}
          ${field({ name: 'number', label: 'Número', value: addrVal('number'), required: req.address.includes('number') })}
          ${field({ name: 'complement', label: 'Complemento', value: addrVal('complement') })}
          ${field({ name: 'district', label: 'Bairro', value: addrVal('district'), required: req.address.includes('district') })}
          ${field({ name: 'city', label: 'Cidade', value: addrVal('city'), required: req.address.includes('city') })}
          ${field({ name: 'state', label: 'Estado (UF)', value: addrVal('state'), maxlength: 2, required: req.address.includes('state') })}
          ${field({ name: 'notes', label: 'Observação sobre o endereço', type: 'textarea', value: addrVal('notes'), full: true, rows: 2 })}
        </div>
        <h2>Ligação de confirmação</h2>
        <p class="muted">Antes de subir a sua proposta para a administradora, fazemos uma <strong>ligação rápida para confirmar os seus dados</strong>. Escolha o melhor dia e horário (de segunda a sábado, das 8h às 20h).</p>
        <div class="grid">${field({ name: 'confirm_call_at', label: 'Data e horário da ligação', type: 'datetime', value: val('confirm_call_at'), required: isReq('confirm_call_at') })}</div>
        <div class="modal-error" hidden></div>
        <div class="form-actions"><button class="btn primary" type="submit">Salvar meus dados</button></div>
        <p class="autosave small muted" aria-live="polite"></p>
      </form>
      <section class="card"><h2>Documentos obrigatórios</h2>
        <p class="muted">Envie uma <strong>foto legível</strong> (pode ser do celular) ou um <strong>PDF</strong> de cada documento, até 8 MB. Cada arquivo é conferido pelo seu especialista.</p>
        <ul class="checklist doc-list">${d.documents.map((doc) => {
          const st = DOC_PUBLIC[doc.status] || DOC_PUBLIC.pendente;
          return html`<li class="${doc.status === 'aprovado' ? 'ok' : ''}" data-doc="${doc.type}"><span class="mark">${doc.status === 'aprovado' ? '✓' : '○'}</span> <span class="grow">${doc.label}</span> <span class="badge ${st[1]}">${st[0]}</span>
          ${['pendente', 'recusado', 'vencido'].includes(doc.status) ? html`<label class="btn small primary upload-btn">${doc.status === 'pendente' ? 'Enviar foto ou PDF' : 'Enviar novamente'}<input type="file" data-doc="${doc.type}" accept="image/*,application/pdf,.pdf,.heic" hidden></label>` : ''}</li>`;
        })}</ul>
        <p class="upload-msg small muted"></p>
      </section>
      <section class="card"><h2>Concluir cadastro</h2>
        <p class="muted">Ao concluir, os dados desta página são salvos e o seu especialista é avisado. Para sua segurança e a nossa, confirme:</p>
        <div id="consents" class="consents">${(d.consents || []).map((c) => html`<label class="check"><input type="checkbox" data-consent="${c.key}" ${d.consented_at ? raw('checked') : ''}> ${c.label}.</label>`)}</div>
        ${d.consented_at ? html`<p class="small muted">Aceite registrado em ${fmtDateTime(d.consented_at)}.</p>` : ''}
        <div class="modal-error" id="done-err" hidden></div>
        <div class="form-actions"><button class="btn primary big" type="button" data-act="complete">${d.completed ? 'Enviar novamente' : 'Concluir cadastro'}</button></div></section>
      <footer class="lgpd small muted"><strong>Privacidade (LGPD — Lei 13.709/2018).</strong> Os dados e documentos informados aqui são usados somente para análise cadastral, emissão do contrato de adesão junto à administradora do consórcio, cumprimento de obrigações legais e regulatórias (inclusive prevenção à lavagem de dinheiro) e para o seu atendimento. Eles são compartilhados apenas com a administradora escolhida e guardados pelo prazo exigido em lei. Você pode pedir acesso, correção ou informações sobre o uso dos seus dados ao seu especialista${d.company ? ` ou à ${d.company}` : ''}. Nunca pedimos senhas bancárias ou códigos recebidos por SMS.</footer>
    </div>`);
    const form = $('#pf', app);
    checkAll = bindMasks(form, { kind: d.kind });
    form.marital_status?.addEventListener('change', () => ($('.spouse', app).hidden = !married()));
    bindCepAutofill(form, (cep) => get(`/api/publico/cep/${cep}`, { token }, { 'X-Ficha-Key': key }));
    if (form.confirm_call_at) form.confirm_call_at.min = localInput(new Date(Date.now() + 3600000));
    // O vermelho some assim que o campo é preenchido; cada alteração entra no rascunho automático
    form.addEventListener('input', (e) => {
      const f = e.target.closest('.field.missing');
      if (f && String(e.target.value || '').trim()) f.classList.remove('missing');
      scheduleAutosave();
    });
    form.addEventListener('change', (e) => {
      if (e.target.type === 'radio') e.target.closest('.field')?.classList.remove('missing');
      scheduleAutosave();
    });
    if (autosaveAt) showAutosave(`Rascunho salvo automaticamente às ${new Date(autosaveAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`, 'ok-text');
    if (missing.size) markMissing(false);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.modal-error', form);
      err.hidden = true;
      const bad = checkAll();
      if (bad) {
        err.hidden = false;
        err.textContent = 'Confira o campo destacado: o restante do que você digitou está guardado.';
        bad.focus();
        scheduleAutosave();
        return;
      }
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        await save();
        draw();
        const empty = markMissing(true);
        if (empty.length) toast(`Dados salvos. Ainda faltam ${empty.length} campo(s) obrigatório(s), destacados em vermelho.`, 'error');
        else toast('Dados salvos. Obrigado!');
      } catch (ex) {
        if (ex.expired || ex.status === 401) return expired();
        err.hidden = false;
        err.textContent = `${ex.message} O que você digitou continua na tela e no rascunho.`;
        markMissing(true);
        scheduleAutosave();
      } finally {
        btn.disabled = false;
      }
    });
  };
  on(app, 'change', 'input[type=file][data-doc]', async (e, input) => {
    const file = input.files[0];
    if (!file) return;
    const msg = $('.upload-msg', app);
    if (file.size > 8 * 1024 * 1024) {
      msg.textContent = 'Arquivo maior que 8 MB. Tire uma nova foto ou envie um PDF menor.';
      return;
    }
    if (!/^image\//.test(file.type) && file.type !== 'application/pdf' && !/\.(pdf|heic|jpe?g|png|webp)$/i.test(file.name)) {
      msg.textContent = 'Envie uma foto (imagem) ou um arquivo PDF.';
      return;
    }
    msg.textContent = `Enviando ${file.name}…`;
    syncDraft();
    try {
      await post('/api/publico/ficha/anexo', auth({ doc_type: input.dataset.doc, filename: file.name, mime: file.type, content_base64: await fileToBase64(file) }));
      toast('Arquivo enviado.');
      const fresh = await fetchForm();
      if (fresh.needs_verification) return expired();
      d = { ...fresh, draft: null };
      missing.delete(`doc:${input.dataset.doc}`);
      draw();
    } catch (ex) {
      if (ex.status === 401) return expired();
      msg.textContent = ex.message;
      toastError(ex);
    }
  });
  on(app, 'click', '[data-act=complete]', async (e, b) => {
    const err = $('#done-err', app);
    err.hidden = true;
    const consents = Object.fromEntries($$('[data-consent]', app).map((c) => [c.dataset.consent, c.checked]));
    if (Object.values(consents).some((v) => !v)) {
      err.hidden = false;
      err.textContent = 'Marque as confirmações acima (LGPD e veracidade dos dados) para concluir.';
      $('#consents', app).classList.add('missing');
      return;
    }
    const bad = checkAll();
    if (bad) {
      bad.scrollIntoView({ block: 'center', behavior: 'smooth' });
      bad.focus();
      err.hidden = false;
      err.textContent = 'Confira o campo destacado em vermelho antes de concluir.';
      return;
    }
    b.disabled = true;
    try {
      // Salva o que está na tela antes de concluir (nada do que foi digitado se perde)
      await save();
      await post('/api/publico/ficha/concluir', auth({ consents }));
      keyStore.set(token, '');
      render(app, html`<div class="public-page"><div class="card center"><h1>Cadastro concluído!</h1>
        <p>Recebemos seus dados e documentos${d.consultant ? `. ${d.consultant} vai conferir tudo` : ''} e entrar em contato no horário que você escolheu para a ligação de confirmação. Depois vêm o termo de adesão, o contrato, a assinatura e o boleto.</p>
        <p class="muted">Você pode fechar esta página.</p></div></div>`);
    } catch (ex) {
      if (ex.expired || ex.status === 401) return expired();
      missing = new Set((ex.details?.missing || []).map((m) => m.key));
      draw();
      const empty = markMissing(true);
      const docs = (ex.details?.missing || []).filter((m) => m.group === 'Documentos');
      const box = $('#done-err', app);
      box.hidden = false;
      box.textContent = empty.length || docs.length
        ? `Quase lá! Complete o que está destacado em vermelho${docs.length ? ` e envie: ${docs.map((m) => m.label).join(', ')}` : ''}. O que você já preencheu foi salvo.`
        : ex.message;
      if (!empty.length && docs.length) $('.doc-list li.missing', app)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      $('[data-act=complete]', app).disabled = false;
    }
  });
  draw();
  supportFab(host, token, d.support || {});
  }
}

/* ------------------------- Pesquisa de satisfação (NPS) ------------------------- */

export async function showNps(app, token) {
  render(app, html`<div class="public-page"><div class="card">Carregando…</div></div>`);
  let d;
  try {
    d = await get('/api/publico/nps', { token });
  } catch (e) {
    render(app, html`<div class="public-page"><div class="card"><h1>Pesquisa indisponível</h1><p>${e.message}</p></div></div>`);
    return;
  }
  const company = d.company || 'nossa empresa';
  if (d.status !== 'pendente') {
    const msg = { respondida: 'Esta pesquisa já foi respondida. Muito obrigado pela sua avaliação!', expirada: 'Esta pesquisa expirou. Se quiser nos avaliar, fale com seu especialista.', cancelada: 'Esta pesquisa foi cancelada.' }[d.status];
    render(app, html`<div class="public-page"><header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span></header><div class="card"><h1>Pesquisa de satisfação</h1><p>${msg}</p></div></div>`);
    return;
  }
  const scale = (name, from, to) => html`<div class="scale" role="radiogroup">${Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) => html`<label class="scale-opt"><input type="radio" name="${name}" value="${n}"><span>${n}</span></label>`)}</div>`;
  const open = d.open_questions || [];
  render(app, html`<div class="public-page">
    <header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span><h1>Pesquisa de satisfação</h1><p class="muted">Olá, ${d.first_name}! Sua opinião nos ajuda a melhorar cada etapa da sua jornada. São ${d.questions.length + 1} notas rápidas e uma ou duas perguntas abertas: leva cerca de 2 minutos.</p></header>
    <form class="card nps-form" id="nps" novalidate>
      <div class="q" data-q="score"><h2>De 0 a 10, quanto você recomendaria ${company} a um amigo ou familiar? <span class="req">*</span></h2>
        ${scale('score', 0, 10)}<div class="scale-legend"><span>Nada provável</span><span>Muito provável</span></div></div>
      ${d.questions.map((q, i) => html`<div class="q nps-pillar" data-q="q_${q.key}">${q.pillar ? html`<span class="pillar-tag">${i + 1}. ${q.pillar}</span>` : ''}<h3>${q.label} <span class="req">*</span></h3>${scale(`q_${q.key}`, 1, 5)}<div class="scale-legend"><span>1 · Muito ruim</span><span>5 · Excelente</span></div></div>`)}
      ${d.reasons?.length ? html`<div class="q nps-reason" hidden><h3>O que mais pesou na sua nota?</h3>${field({ name: 'reason', label: 'Motivo principal', type: 'select', options: d.reasons, full: true })}</div>` : ''}
      ${open.map((o) => html`<div class="q nps-open" data-open="${o.key}" data-when="${o.when}" ${o.when === 'sempre' ? '' : raw('hidden')}>${field({ name: `open_${o.key}`, label: `${o.label}${o.when === 'sempre' ? ' (opcional)' : ''}`, type: 'textarea', full: true, rows: 3 })}</div>`)}
      ${open.length ? '' : field({ name: 'comment', label: 'O que podemos melhorar? (opcional)', type: 'textarea', full: true, rows: 3 })}
      <div class="modal-error" hidden></div>
      <div class="form-actions"><button class="btn primary" type="submit">Enviar avaliação</button></div>
      <p class="small muted">Pesquisa válida até ${fmtDateTime(d.expires_at)}. Suas respostas são usadas só para melhorar o atendimento (LGPD).</p>
    </form></div>`);
  const form = $('#nps', app);
  // Perguntas abertas por condição: "o que faltou" com nota até 8 ou algum pilar até 3; "o que funcionou" com nota 9+ ou pilar 4+
  const sync = () => {
    const all = formData(form);
    const score = all.score === undefined ? null : Number(all.score);
    const pillars = d.questions.map((q) => all[`q_${q.key}`]).filter((v) => v !== undefined).map(Number);
    const low = (score != null && score <= 8) || pillars.some((v) => v <= 3);
    const high = (score != null && score >= 9) || pillars.some((v) => v >= 4);
    form.querySelectorAll('[data-open]').forEach((el) => {
      if (el.dataset.when === 'baixo') el.hidden = !low;
      if (el.dataset.when === 'alto') el.hidden = !high;
    });
    if ($('.nps-reason', form)) $('.nps-reason', form).hidden = !(score != null && score <= 8);
  };
  form.addEventListener('change', (e) => {
    e.target.closest('.q')?.classList.remove('missing');
    if (!form.querySelector('.q.missing')) $('.modal-error', form).hidden = true;
    sync();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.modal-error', form);
    err.hidden = true;
    const all = formData(form);
    const missing = [...form.querySelectorAll('[data-q]')].filter((el) => all[el.dataset.q] === undefined);
    form.querySelectorAll('.q.missing').forEach((el) => el.classList.remove('missing'));
    if (missing.length) {
      missing.forEach((el) => el.classList.add('missing'));
      err.hidden = false;
      err.textContent = all.score === undefined ? 'Escolha uma nota de 0 a 10 e responda as notas de 1 a 5.' : `Responda todas as notas de 1 a 5 (falta${missing.length > 1 ? 'm' : ''} ${missing.length}).`;
      missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const answers = {};
    for (const q of d.questions) answers[q.key] = Number(all[`q_${q.key}`]);
    const openAnswers = {};
    form.querySelectorAll('[data-open]').forEach((el) => {
      const v = String(all[`open_${el.dataset.open}`] || '').trim();
      if (!el.hidden && v) openAnswers[el.dataset.open] = v;
    });
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await post('/api/publico/nps', { token, score: Number(all.score), answers, open: openAnswers, comment: all.comment, reason: Number(all.score) <= 8 ? all.reason || undefined : undefined });
      render(app, html`<div class="public-page"><header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span></header><div class="card"><h1>Obrigado!</h1><p>Sua avaliação foi registrada. Ela é muito importante para ${company}${Number(all.score) <= 6 ? ': nosso time vai entrar em contato para entender o que aconteceu' : ''}.</p></div></div>`);
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

/**
 * Indicações (link enviado pelo WhatsApp no pós-venda): o cliente cadastra várias pessoas de uma vez — nome completo,
 * telefone, e-mail (opcional), grau de proximidade, de onde conhece, se já avisou e a melhor forma de contato.
 */
export async function showReferral(app, token) {
  render(app, html`<div class="public-page"><div class="card">Carregando…</div></div>`);
  let d;
  try {
    d = await get('/api/publico/indicacoes', { token });
  } catch (e) {
    render(app, html`<div class="public-page"><header><span class="brand-logo" role="img" aria-label="Vero Consórcios"></span></header><div class="card"><h1>Link indisponível</h1><p>${e.message}</p></div></div>`);
    return;
  }
  const company = d.company || 'Vero Consórcios';
  const page = (body) => render(app, html`<div class="public-page"><header><span class="brand-logo" role="img" aria-label="${company}"></span><h1>Indique quem você gosta</h1></header>${body}</div>`);
  if (!d.remaining) {
    page(html`<div class="card"><p>Você já enviou o máximo de indicações por este link. Obrigado! Se quiser indicar mais alguém, fale com ${d.consultant || 'seu especialista'}.</p></div>`);
    return;
  }
  const max = Math.min(d.max_per_send, d.remaining);
  const radios = (name, items) => html`<div class="radio-row">${items.map((o) => html`<label class="radio-pill"><input type="radio" name="${name}" value="${o.value}"> ${o.label}</label>`)}</div>`;
  const rowTpl = (i) => html`<fieldset class="refpub-row" data-row="${i}"><div class="refpub-head"><strong>Indicação ${i}</strong>${i > 1 ? html`<button type="button" class="btn small ghost" data-remove>Remover</button>` : ''}</div>
    <div class="grid">
      ${field({ name: `name_${i}`, label: 'Nome completo', required: true, full: true })}
      ${field({ name: `phone_${i}`, label: 'Telefone com DDD', type: 'tel', required: true, placeholder: '(11) 98765-4321' })}
      ${field({ name: `email_${i}`, label: 'E-mail (opcional)', type: 'email' })}
      ${field({ name: `proximity_${i}`, label: 'Grau de proximidade', type: 'select', options: d.proximity, required: true })}
      ${field({ name: `known_from_${i}`, label: 'De onde vocês se conhecem', type: 'select', options: d.known_from, required: true })}
      <fieldset class="field full" data-radio="prior_notice_${i}"><legend>Você já avisou essa pessoa que vamos entrar em contato? <span class="req">*</span></legend>${radios(`prior_notice_${i}`, [{ value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }])}</fieldset>
      <fieldset class="field full" data-radio="best_contact_${i}"><legend>Melhor forma de contato <span class="req">*</span></legend>${radios(`best_contact_${i}`, d.best_contact)}</fieldset>
    </div></fieldset>`;
  page(html`<form class="card" id="ref" novalidate>
      <p>Olá, ${d.first_name}! Que bom ter você com a gente. Indique pessoas que também querem conquistar um imóvel, um carro ou organizar o patrimônio com planejamento. ${d.consultant ? `${d.consultant} e o time ${company}` : `O time ${company}`} vai cuidar de cada uma com o mesmo cuidado que teve com você.</p>
      <div data-rows>${rowTpl(1)}</div>
      <button type="button" class="btn ghost" data-add>+ Adicionar outra indicação</button>
      <label class="check consents"><input type="checkbox" name="consent"> As pessoas indicadas me conhecem e podem ser contatadas pela equipe ${company} sobre consórcio e planejamento patrimonial. Os dados são usados só para esse contato (LGPD).</label>
      <div class="modal-error" hidden></div>
      <div class="form-actions"><button class="btn primary" type="submit">Enviar indicações</button></div>
      <p class="small muted">Você pode enviar até ${max} indicação(ões) agora. Link válido até ${fmtDateTime(d.expires_at)}.</p>
    </form>`);
  const form = $('#ref', app);
  const rowsBox = $('[data-rows]', form);
  let seq = 1;
  const count = () => rowsBox.querySelectorAll('[data-row]').length;
  const syncAdd = () => ($('[data-add]', form).hidden = count() >= max);
  syncAdd();
  on(form, 'click', '[data-add]', () => {
    if (count() >= max) return;
    seq += 1;
    const tmp = document.createElement('div');
    render(tmp, rowTpl(seq));
    const el = tmp.firstElementChild;
    rowsBox.appendChild(el);
    el.querySelector('input')?.focus();
    syncAdd();
  });
  on(form, 'click', '[data-remove]', (e, b) => {
    b.closest('[data-row]').remove();
    rowsBox.querySelectorAll('[data-row]').forEach((el, i) => (el.querySelector('.refpub-head strong').textContent = `Indicação ${i + 1}`));
    syncAdd();
  });
  const fieldError = (el, msg) => {
    const box = el.closest('.field');
    if (!box) return;
    let s = box.querySelector('.field-error');
    if (!s && msg) {
      s = document.createElement('small');
      s.className = 'field-error';
      box.appendChild(s);
    }
    if (s) s.textContent = msg || '';
    box.classList.toggle('invalid', !!msg);
  };
  form.addEventListener('input', (e) => {
    if (/^phone_/.test(e.target.name)) e.target.value = maskPhone(e.target.value);
    if (e.target.closest('.field.invalid')) fieldError(e.target, '');
  });
  // O aviso geral some quando não sobra nenhum campo destacado
  const clearErr = () => !form.querySelector('.missing, .field.invalid') && ($('.modal-error', form).hidden = true);
  form.addEventListener('change', (e) => {
    e.target.closest('.missing')?.classList.remove('missing');
    clearErr();
  });
  form.addEventListener('input', clearErr);
  form.addEventListener('focusout', (e) => {
    const el = e.target;
    if (/^phone_/.test(el.name)) fieldError(el, el.value && !validPhone(el.value) ? 'Telefone com DDD: (11) 98765-4321.' : '');
    if (/^email_/.test(el.name)) fieldError(el, el.value && !validEmail(el.value) ? 'E-mail inválido.' : '');
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.modal-error', form);
    err.hidden = true;
    const all = formData(form);
    const rows = [];
    let first = null;
    const flag = (el, msg) => {
      if (!el) return;
      if (el.matches('fieldset')) el.classList.add('missing');
      else fieldError(el, msg);
      first = first || el;
    };
    for (const row of rowsBox.querySelectorAll('[data-row]')) {
      const i = row.dataset.row;
      const r = { name: all[`name_${i}`], phone: all[`phone_${i}`], email: all[`email_${i}`], proximity: all[`proximity_${i}`], known_from: all[`known_from_${i}`], prior_notice: all[`prior_notice_${i}`], best_contact: all[`best_contact_${i}`] };
      if (String(r.name || '').trim().length < 3) flag(form.elements[`name_${i}`], 'Informe o nome completo.');
      if (!validPhone(r.phone)) flag(form.elements[`phone_${i}`], 'Telefone com DDD: (11) 98765-4321.');
      if (r.email && !validEmail(r.email)) flag(form.elements[`email_${i}`], 'E-mail inválido.');
      if (!r.proximity) flag(form.elements[`proximity_${i}`], 'Escolha o grau de proximidade.');
      if (!r.known_from) flag(form.elements[`known_from_${i}`], 'Escolha de onde vocês se conhecem.');
      if (!r.prior_notice) flag(row.querySelector(`[data-radio="prior_notice_${i}"]`));
      if (!r.best_contact) flag(row.querySelector(`[data-radio="best_contact_${i}"]`));
      if (r.best_contact === 'email' && !r.email) flag(form.elements[`email_${i}`], 'Para contato por e-mail, informe o e-mail.');
      rows.push(r);
    }
    if (!all.consent) flag($('.consents', form));
    if (first) {
      err.hidden = false;
      err.textContent = !all.consent && first.matches('.consents') ? 'Confirme que as pessoas indicadas podem ser contatadas.' : 'Confira os campos destacados.';
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await post('/api/publico/indicacoes', { token, consent: true, rows });
      page(html`<div class="card"><h2>Obrigado, ${d.first_name}!</h2><p>Recebemos ${r.received} indicação(ões). ${d.consultant || 'Nosso time'} vai entrar em contato com cada pessoa${rows.some((x) => x.prior_notice === 'nao') ? ' com todo o cuidado, já que algumas ainda não foram avisadas' : ''}.</p>
        ${d.remaining - r.received > 0 ? html`<p><a class="btn ghost" href="${location.href}" data-again>Indicar mais pessoas</a></p>` : ''}</div>`);
      $('[data-again]', app)?.addEventListener('click', (ev) => {
        ev.preventDefault();
        showReferral(app, token);
      });
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}
