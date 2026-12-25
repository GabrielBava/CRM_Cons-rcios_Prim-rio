// Contemplada › Configurações (administrador): comissão padrão da régua, coleta automática e alerta de queda, aprovadores
// das compras, comunidade no WhatsApp (modelos das mensagens) e o aviso das cartas da LP. Página própria do módulo, nas
// abas do topo e no menu lateral (antes ficava no fim de Parceiros e coleta).
import { get, post, put } from '../api.js';
import { html, render, $, on, field, toast, toastError, confirmDialog, formData } from '../ui.js';
import { resetConfig } from './contemplated-shared.js';
import { tabs } from './contemplated.js';

export async function show(view, { cfg }) {
  if (!cfg.is_admin) {
    render(view, html`<div class="page"><h1>Acesso não liberado</h1><p class="muted">As configurações do módulo Contemplada são do administrador.</p></div>`);
    return undefined;
  }
  render(view, html`<div class="page wide ct-page">
    <div class="page-head"><div><h1>Configurações · Contemplada</h1><p class="muted">Comissão padrão da régua, coleta automática e alerta de queda, aprovadores das compras, comunidade no WhatsApp e o aviso das cartas da LP.</p></div></div>
    ${tabs(cfg, 'configuracoes')}
    <section class="card" data-config-card><div data-config></div></section>
  </div>`);
  configSection($('[data-config]', view), cfg);
  return undefined;
}

/* ------------------------- Configuração do módulo (administrador) ------------------------- */

function configSection(box, cfg) {
  const s = cfg.settings;
  const users = (cfg.users || []).map((u) => ({ value: u.id, label: u.name }));
  const insts = (cfg.instances || []).map((i) => ({ value: i.id, label: `${i.name}${i.status === 'conectado' ? '' : ' (desconectado)'}` }));
  const av = s.aviso_lp || {};
  const avisoGroupText = (name) => (name ? html`Grupo que recebe os avisos: <strong>${name}</strong>` : html`<span class="muted">Nenhum grupo reconhecido ainda.</span>`);
  render(box, html`<form class="ct-config" data-cfg-form novalidate>
    <fieldset class="ct-fieldset"><legend>Comissão (régua do painel)</legend><div class="grid three">
      ${field({ name: 'comissao_pct', label: 'Comissão padrão (%)', type: 'number', step: '0.1', min: 0, max: 10, value: s.comissao_pct, help: 'Onde a régua começa (de 0% a 10%, de 0,1 em 0,1). Cada pessoa ajusta a sua no canto da tela.' })}
      ${field({ name: 'comissao_base', label: 'Calcular sobre', type: 'select', options: [{ value: 'entrada', label: 'a entrada' }, { value: 'credito', label: 'o crédito' }], value: s.comissao_base, allowEmpty: false, help: 'O valor é sempre somado à entrada.' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Coleta e alertas (no sino)</legend><div class="grid three">
      ${field({ name: 'coleta_ativa', label: 'Coleta automática todo dia às 05h', type: 'checkbox', value: s.coleta_ativa })}
      ${field({ name: 'queda_alerta_pct', label: 'Alerta de queda brusca (%)', type: 'number', min: 10, value: s.queda_alerta_pct, help: 'Se uma fonte trouxer esta porcentagem a menos que na última coleta, as cartas dela ficam como desatualizadas (não saem do painel) e os administradores recebem o aviso no sino. A coleta não manda e-mail.' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Compras (LP de compra)</legend><div class="grid three">
      ${field({ name: 'aprovadores', label: 'Quem aprova as cartas da LP (e-mails)', value: (s.aprovadores || []).join(', '), help: 'Vazio: os administradores. Cada um recebe o e-mail com Aprovar e Recusar.' })}
      ${field({ name: 'compras_responsavel', label: 'Responsável pelas compras aprovadas', type: 'select', options: users, value: s.compras_responsavel || '', placeholder: 'Quem aprovou' })}
    </div></fieldset>
    <fieldset class="ct-fieldset"><legend>Aviso das cartas da LP no WhatsApp</legend>
      <p class="small muted">A cada carta oferecida pela LP de venda, o CRM manda um aviso no grupo (situação, administradora, valores, se veio o extrato e o link para aprovar), pelo número do WhatsApp Lite escolhido. O aviso não leva o telefone nem o e-mail do vendedor. Se o envio falhar, o CRM tenta de novo; cada envio aparece em Integrações › Avisos por WhatsApp.</p>
      <div class="grid three ct-comm-cfg">
        ${field({ name: 'aviso_ativo', label: 'Avisar no grupo a cada carta', type: 'checkbox', value: av.ativo !== false })}
        ${field({ name: 'aviso_instance_id', label: 'Número (WhatsApp Lite)', type: 'select', options: insts, value: av.instance_id || '', placeholder: insts.length ? 'Escolha o número' : 'Nenhum número conectado' })}
      </div>
      <div class="grid three">
        <div class="field ct-span2"><label for="ct-aviso-link">Link de convite do grupo</label>
          <div class="ct-inline"><input id="ct-aviso-link" name="aviso_group_link" value="${av.group_link || ''}" placeholder="https://chat.whatsapp.com/…" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-aviso-invite>Reconhecer</button></div>
          <small>No WhatsApp: abra o grupo (ex.: VERO Notificações) › Convidar via link › Copiar link. O número escolhido precisa participar do grupo.</small></div>
      </div>
      <div data-aviso-out></div>
      <p class="small" data-aviso-group>${avisoGroupText(av.group_jid ? av.group_name || av.group_jid : '')}</p>
      <input type="hidden" name="aviso_group_jid" value="${av.group_jid || ''}">
      <input type="hidden" name="aviso_group_name" value="${av.group_name || ''}">
      <input type="hidden" name="aviso_group_kind" value="${av.group_kind || ''}">
      <div class="ct-sum-actions"><button type="button" class="btn small" data-aviso-test>Enviar mensagem de teste</button><small class="muted">Manda uma mensagem de teste no grupo reconhecido, pelo número escolhido (mesmo antes de salvar).</small></div>
    </fieldset>
    <fieldset class="ct-fieldset"><legend>Comunidade no WhatsApp</legend>
      <p class="small muted">O disparo usa um número conectado no WhatsApp Lite (Integrações › WhatsApp Lite) e manda no grupo de avisos da comunidade. No grupo de avisos só os administradores mandam mensagem: o número precisa ser administrador da comunidade.</p>
      <div class="grid three ct-comm-cfg">
        ${field({ name: 'instance_id', label: 'Número (WhatsApp Lite)', type: 'select', options: insts, value: s.comunidade.instance_id || '', placeholder: insts.length ? 'Escolha o número' : 'Nenhum número conectado' })}
        <div class="field ct-span2"><label for="ct-group-link">Link de convite da comunidade</label>
          <div class="ct-inline"><input id="ct-group-link" name="group_link" value="${s.comunidade.group_link || ''}" placeholder="https://chat.whatsapp.com/…" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-invite>Reconhecer</button></div>
          <small>No WhatsApp: abra a comunidade › Convidar via link › Copiar link. O CRM acha o grupo de avisos dela e confere o número.</small></div>
      </div>
      <div data-invite-out></div>
      <div class="grid three">
        <div class="field ct-span2"><label>Grupo que recebe as cartas</label><select name="group_jid" data-groups>${s.comunidade.group_jid ? html`<option value="${s.comunidade.group_jid}" data-kind="${s.comunidade.group_kind || ''}" selected>${s.comunidade.group_name || s.comunidade.group_jid}</option>` : html`<option value="">Reconheça pelo link ou escolha na lista</option>`}</select></div>
        <div class="field"><label>&nbsp;</label><button type="button" class="btn ghost" data-load-groups>Escolher na lista</button></div>
      </div>
      <input type="hidden" name="group_name" value="${s.comunidade.group_name || ''}">
      <input type="hidden" name="group_kind" value="${s.comunidade.group_kind || ''}">
      <div class="grid">
        ${field({ name: 'modelo', label: 'Modelo: uma carta', type: 'textarea', rows: 9, value: cfg.templates.modelo })}
        ${field({ name: 'modelo_juncao', label: 'Modelo: junção', type: 'textarea', rows: 9, value: cfg.templates.modelo_juncao })}
      </div>
      <p class="small muted">Campos: {segmento} {administradora} {credito} {entrada} {entrada_pct} {parcelas} {parcela} {prazo} {saldo} {cet} {taxa_parcela} {codigo}; na junção também {fluxo} {cartas} {quantidade}. O parceiro nunca aparece.</p>
    </fieldset>
    <div class="form-actions"><button type="submit" class="btn primary">Salvar configuração</button></div>
  </form>`);
  const form = $('[data-cfg-form]', box);
  const pickGroup = () => {
    const o = form.group_jid.selectedOptions[0];
    form.group_name.value = o?.value ? o.dataset.name || o.textContent.trim() : '';
    form.group_kind.value = o?.value ? o.dataset.kind || '' : '';
  };
  const groupOption = (g, cur) => html`<option value="${g.id}" ${g.id === cur && g.sendable !== false ? 'selected' : ''} ${g.sendable === false ? 'disabled' : ''} data-name="${g.label}" data-kind="${g.kind}">${g.label}${g.kind === 'avisos' ? ' (grupo de avisos)' : g.kind === 'comunidade' ? ' · não recebe mensagens' : ''}${g.size ? ` · ${g.size} pessoas` : ''}</option>`;
  on(form, 'click', '[data-load-groups]', async (e, b) => {
    if (!form.instance_id.value) return toast('Escolha o número do WhatsApp Lite.', 'error');
    b.disabled = true;
    try {
      const r = await get('/api/contempladas/comunidade/grupos', { instancia: form.instance_id.value });
      // Configuração antiga apontando para a comunidade em si: já marca o grupo de avisos dela
      const was = r.groups.find((g) => g.id === form.group_jid.value);
      const fix = was?.kind === 'comunidade' ? r.groups.find((g) => g.kind === 'avisos' && g.community_name === was.community_name) : null;
      const cur = fix ? fix.id : form.group_jid.value;
      render($('[data-groups]', form), html`<option value="">Escolha o grupo</option>${r.groups.map((g) => groupOption(g, cur))}`);
      pickGroup();
      toast(`${r.groups.length} grupo(s) encontrado(s). Os grupos de avisos das comunidades vêm primeiro.`);
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
    return undefined;
  });
  form.group_jid.addEventListener('change', pickGroup);
  // Link de convite: reconhece a comunidade e o grupo de avisos; se o número não participa, oferece entrar pelo link
  const recognize = async (b, entrar = false) => {
    if (!form.instance_id.value) return toast('Escolha o número do WhatsApp Lite.', 'error');
    if (!form.group_link.value.trim()) return toast('Cole o link de convite da comunidade.', 'error');
    const out = $('[data-invite-out]', form);
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/comunidade/convite', { instance_id: form.instance_id.value, link: form.group_link.value.trim(), entrar });
      if (!r.ok) {
        render(out, html`<div class="alert warn ct-invite-msg"><span>${r.message}</span><button type="button" class="btn small" data-join>Entrar com o número pelo link</button></div>`);
        return undefined;
      }
      render($('[data-groups]', form), groupOption(r.group, r.group.id));
      pickGroup();
      render(out, html`<div class="alert ok-alert ct-invite-msg"><span>${r.link.community ? `Comunidade "${r.link.subject}" reconhecida: as cartas vão para o grupo de avisos dela` : `Grupo "${r.link.subject}" reconhecido`}${r.joined ? ' (o número entrou pelo link)' : ''}. Clique em Salvar configuração.</span></div>
        ${r.warnings.map((w) => html`<div class="alert warn ct-invite-msg"><span>${w}</span></div>`)}`);
    } catch (err) {
      render(out, html`<div class="alert danger ct-invite-msg"><span>${err.message}</span></div>`);
    } finally {
      b.disabled = false;
    }
    return undefined;
  };
  on(form, 'click', '[data-invite]', (e, b) => recognize(b));
  // Aviso das cartas da LP: reconhece o grupo pelo link (o número precisa participar) e manda a mensagem de teste
  const avisoGroup = (g) => {
    form.aviso_group_jid.value = g ? g.id : '';
    form.aviso_group_name.value = g ? g.label : '';
    form.aviso_group_kind.value = g ? g.kind || '' : '';
    render($('[data-aviso-group]', form), avisoGroupText(g ? g.label : ''));
  };
  const recognizeAviso = async (b, entrar = false) => {
    if (!form.aviso_instance_id.value) return toast('Escolha o número do WhatsApp Lite do aviso.', 'error');
    if (!form.aviso_group_link.value.trim()) return toast('Cole o link de convite do grupo.', 'error');
    const out = $('[data-aviso-out]', form);
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/comunidade/convite', { instance_id: form.aviso_instance_id.value, link: form.aviso_group_link.value.trim(), entrar, destino: 'aviso' });
      if (!r.ok) {
        render(out, html`<div class="alert warn ct-invite-msg"><span>${r.message}</span><button type="button" class="btn small" data-aviso-join>Entrar com o número pelo link</button></div>`);
        return undefined;
      }
      avisoGroup(r.group);
      render(out, html`<div class="alert ok-alert ct-invite-msg"><span>${r.link.community ? `Comunidade "${r.link.subject}" reconhecida: os avisos vão para o grupo de avisos dela` : `Grupo "${r.link.subject}" reconhecido`}${r.joined ? ' (o número entrou pelo link)' : ''}. Clique em Salvar configuração.</span></div>
        ${r.warnings.map((w) => html`<div class="alert warn ct-invite-msg"><span>${w}</span></div>`)}`);
    } catch (err) {
      render(out, html`<div class="alert danger ct-invite-msg"><span>${err.message}</span></div>`);
    } finally {
      b.disabled = false;
    }
    return undefined;
  };
  on(form, 'click', '[data-aviso-invite]', (e, b) => recognizeAviso(b));
  on(form, 'click', '[data-aviso-join]', async (e, b) => {
    const num = form.aviso_instance_id.selectedOptions[0]?.textContent.trim() || 'escolhido';
    if (!(await confirmDialog('Entrar pelo link', `O número ${num} vai entrar no grupo pelo link de convite (como qualquer pessoa que recebe o link).`, { confirmLabel: 'Entrar' }))) return;
    recognizeAviso(b, true);
  });
  on(form, 'click', '[data-aviso-test]', async (e, b) => {
    if (!form.aviso_instance_id.value) return toast('Escolha o número do WhatsApp Lite do aviso.', 'error');
    if (!form.aviso_group_jid.value) return toast('Reconheça o grupo pelo link de convite antes de testar.', 'error');
    b.disabled = true;
    try {
      const r = await post('/api/contempladas/compras/aviso-teste', { instance_id: form.aviso_instance_id.value, group_jid: form.aviso_group_jid.value, group_name: form.aviso_group_name.value });
      toast(r.simulated ? 'Mensagem de teste enviada (modo de teste do WhatsApp Lite).' : 'Mensagem de teste enviada no grupo.');
    } catch (err) {
      toastError(err);
    } finally {
      b.disabled = false;
    }
    return undefined;
  });
  on(form, 'click', '[data-join]', async (e, b) => {
    const num = form.instance_id.selectedOptions[0]?.textContent.trim() || 'escolhido';
    if (!(await confirmDialog('Entrar pelo link', `O número ${num} vai entrar na comunidade pelo link de convite (como qualquer pessoa que recebe o link). Depois, um administrador da comunidade precisa torná-lo administrador para ele poder mandar no grupo de avisos.`, { confirmLabel: 'Entrar' }))) return;
    recognize(b, true);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(form);
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const r = await put('/api/contempladas/config', {
        comissao_pct: d.comissao_pct, comissao_base: d.comissao_base, coleta_ativa: !!d.coleta_ativa, queda_alerta_pct: d.queda_alerta_pct,
        aprovadores: d.aprovadores, compras_responsavel: d.compras_responsavel || null,
        comunidade: { instance_id: d.instance_id || null, group_jid: d.group_jid || '', group_name: d.group_name || '', group_kind: d.group_kind || '', group_link: d.group_link || '', modelo: d.modelo, modelo_juncao: d.modelo_juncao },
        aviso_lp: { ativo: !!d.aviso_ativo, instance_id: d.aviso_instance_id || null, group_jid: d.aviso_group_jid || '', group_name: d.aviso_group_name || '', group_kind: d.aviso_group_kind || '', group_link: d.aviso_group_link || '' },
      });
      Object.assign(cfg, r);
      resetConfig();
      toast('Configuração salva.');
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });
}
