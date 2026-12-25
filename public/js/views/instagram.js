// Instagram conectado (só o administrador): a janela de conexão, aberta pelo card em Integrações e pela faixa da Interação do Perfil.
// O código de acesso vai direto para o servidor (server/services/instagram.js) e nunca volta para a tela.
import { get, post, patch } from '../api.js';
import { html, render, toast, toastError, confirmDialog, fmtDate, fmtNum, relTime } from '../ui.js';
import { icon } from '../icons.js';
import { sheet } from './integrations.js';

const API = '/api/engenharia/instagram';
const many = (v, one, more) => `${fmtNum(v)} ${v === 1 ? one : more}`;
const WHY = { captura_desligada: 'A etapa 1 (Captura) está desligada. Ligue para buscar.', esperar: 'O Instagram pediu para esperar um pouco. A busca volta sozinha.', em_andamento: 'Já há uma busca em andamento.', desconectado: 'O Instagram não está conectado.' };

/** Busca agora e conta o que chegou. Devolve a resposta do servidor ou nulo se deu erro. */
export async function fetchNow(btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await post(`${API}/buscar`);
    if (!r.buscou) toast(WHY[r.motivo] || 'Nada para buscar agora.', 'error');
    else if (r.instagram.reconectar) toast('O Instagram encerrou o acesso. Conecte outra vez.', 'error');
    else toast(r.comentarios || r.dms ? `Chegaram ${[r.comentarios && many(r.comentarios, 'comentário', 'comentários'), r.dms && many(r.dms, 'DM', 'DMs')].filter(Boolean).join(' e ')}.${r.faltou ? ' Ainda há mais: busque de novo.' : ''}` : r.faltou ? 'Ainda há posts ou conversas para conferir: busque de novo.' : 'Nada novo no Instagram.');
    return r;
  } catch (e) {
    toastError(e);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
}

const steps = html`<ol class="ig-passos">
  <li><strong>No aplicativo do Instagram, prepare a conta da Vero.</strong> Ela precisa ser profissional (Empresa ou Criador de conteúdo) e pública. Em Configurações › Mensagens e respostas ao story › Controles de mensagem › Ferramentas conectadas, ligue "Permitir acesso às mensagens".</li>
  <li><strong>Crie o aplicativo da Meta.</strong> Abra <a href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noopener">developers.facebook.com</a>, entre com o seu Facebook, dê um nome (ex.: CRM Vero), escolha o caso de uso "Gerenciar mensagens e conteúdo no Instagram" e ligue o aplicativo ao portfólio empresarial da Vero. Não tem custo.</li>
  <li><strong>Crie a configuração.</strong> No aplicativo, abra Casos de uso › Personalizar › "Configuração da API com login unificado". Na primeira parte, clique em "Criar nova configuração" e em "Usar esta configuração". As permissões de comentários e mensagens já vêm nela. Se pedir uma URL de redirecionamento, use <code>${location.origin}/</code>.</li>
  <li><strong>Convide a conta da Vero.</strong> Em "Gerar tokens de acesso", clique em "Adicionar conta" e informe o @ da Vero. Depois, com a conta da Vero aberta em instagram.com, aceite o convite em Configurações › Permissões de sites › Apps e sites › Convites de teste.</li>
  <li><strong>Gere o código.</strong> De volta à Meta, clique em "Gerar token" na linha da conta. Escolha o portfólio e a conta da Vero, e pule a conta de anúncios. O código aparece uma vez só: copie na hora.</li>
  <li><strong>Cole o código aqui embaixo.</strong> Ele vale como uma senha: não mande por mensagem nem por e-mail.</li></ol>`;

export async function instagramDialog(onClose) {
  let d;
  try {
    d = await get(API);
  } catch (e) {
    return toastError(e);
  }
  const sh = sheet(onClose);
  let form = !d.conectado || d.reconectar;
  const draw = () => {
    const on = d.conectado && !d.reconectar;
    render(sh.box, html`<header class="int-head"><span class="integ-logo brand-ig">${icon('instagram', 26)}</span><div><h2>Instagram</h2>
        <small>${on ? html`<span class="dot-ok"></span> @${d.conta.usuario}${d.conta.seguidores != null ? ` · ${many(d.conta.seguidores, 'seguidor', 'seguidores')}` : ''}` : d.reconectar ? 'Precisa conectar de novo' : 'Não conectado'}</small></div><button type="button" class="icon" data-x aria-label="Fechar">×</button></header>
      <div class="int-body">
        ${d.reconectar ? html`<div class="alert danger">O Instagram encerrou o acesso de @${d.conta.usuario} (senha trocada, aplicativo removido ou código vencido). Gere um código novo e cole abaixo. Nada do que já entrou se perde.</div>` : ''}
        ${on && !d.captura ? html`<div class="alert warn">A etapa 1 (Captura) está desligada: nada novo entra. Ligue em <a href="#/engenharia/interacao" data-x>Interação do Perfil</a>.</div>` : ''}
        ${on ? d.avisos.map((a) => html`<div class="alert warn">${a}</div>`) : ''}
        ${on ? html`<div class="ig-traz"><label class="check"><input type="checkbox" data-opt="comentarios" ${d.comentarios ? 'checked' : ''}> Trazer comentários dos nossos posts</label><label class="check"><input type="checkbox" data-opt="dms" ${d.dms ? 'checked' : ''}> Trazer DMs</label>
            ${d.sempre ? html`<label class="check"><input type="checkbox" data-opt="sempre" ${d.sempre.ligado ? 'checked' : ''}> Buscar 24 horas, mesmo com o CRM fechado</label>` : ''}</div>
          <p class="small muted">${d.ultima_busca ? `Última busca ${relTime(d.ultima_busca)}.` : 'Ainda não buscou.'} ${d.sempre?.ligado ? `O CRM busca sozinho a cada 5 minutos, dia e noite. ${d.sempre.ultima ? `Último sinal do relógio ${relTime(d.sempre.ultima)}.` : 'Esperando o primeiro sinal do relógio.'} Ele só busca: nada é enviado.` : 'O CRM busca sozinho a cada poucos minutos enquanto está em uso.'} ${d.vence ? `O código vale até ${fmtDate(d.vence)}, e o CRM avisa uma semana antes.` : d.vence === null ? 'O código não tem data para vencer.' : ''}</p>` : ''}
        ${form ? html`${on ? '' : html`<p>Conectado, o CRM traz os comentários dos nossos posts e as DMs para a Interação do Perfil, e envia as respostas que você aprovar.</p>`}
          <details class="ig-como" ${on ? '' : 'open'}><summary>Como gerar o código (10 a 15 minutos, só na primeira vez)</summary>${steps}<p class="small muted">Os nomes das telas da Meta podem mudar um pouco. Se a parte do login unificado não aparecer, falta ligar o aplicativo ao portfólio empresarial.</p></details>
          <form data-form="ig" class="grid" novalidate autocomplete="off">
            <div class="field full"><label for="ig_token">Código de acesso</label><input id="ig_token" name="token" type="password" autocomplete="off" spellcheck="false" placeholder="Cole aqui o código gerado na Meta"><small class="hint">Fica guardado cifrado e nunca aparece de novo.</small></div>
            <div class="field full" data-contas hidden><label for="ig_conta">Este código dá acesso a mais de uma conta. Qual é a da Vero?</label><select id="ig_conta" name="conta"></select></div>
            <p class="full small muted">${on ? 'O código novo entra no lugar do atual.' : d.reconectar ? 'A busca continua de onde parou.' : 'Ao conectar, a etapa 1 (Captura) é ligada e entram os comentários e as DMs dos últimos 7 dias. Nada é enviado sem você aprovar.'}</p>
            <div class="full error" data-err hidden></div>
            <div class="full int-foot">${on ? html`<button type="button" class="btn ghost" data-ig="cancelar">Cancelar</button>` : ''}<button type="submit" class="btn primary">${on ? 'Trocar o código' : 'Conectar'}</button></div></form>` : ''}
        <details class="ig-como"><summary>O que o Instagram não permite</summary><ul class="small"><li>Mandar DM para quem nunca falou com a Vero: o Caçador e o Garimpo continuam pelo aplicativo.</li><li>Mais de uma DM para quem só comentou, até a pessoa responder. E só até 7 dias depois do comentário.</li><li>Responder uma DM pelo CRM depois de 24 horas da última mensagem da pessoa: depois disso, só pelo aplicativo.</li></ul></details>
        ${on && !form ? html`<footer class="int-foot"><button type="button" class="btn ghost danger" data-ig="desconectar">Desconectar</button><button type="button" class="btn" data-ig="trocar">Trocar o código</button><button type="button" class="btn primary" data-ig="buscar">Buscar agora</button></footer>` : ''}
      </div>`);
  };
  draw();
  sh.box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ig]');
    if (!b) return;
    const a = b.dataset.ig;
    if (a === 'trocar' || a === 'cancelar') form = a === 'trocar';
    else if (a === 'buscar') d = (await fetchNow(b))?.instagram || d;
    else if (a === 'desconectar') {
      if (!(await confirmDialog('Desconectar o Instagram', 'Os comentários e as DMs param de chegar, e o código guardado é apagado. As interações já registradas continuam.', { danger: true, confirmLabel: 'Desconectar' }))) return;
      try {
        d = await post(`${API}/desconectar`);
        form = true;
        toast('Instagram desconectado.');
      } catch (ex) {
        return toastError(ex);
      }
    }
    draw();
  });
  sh.box.addEventListener('change', async (e) => {
    const c = e.target.closest('[data-opt]');
    if (!c) return;
    c.disabled = true;
    const always = c.dataset.opt === 'sempre' && c.checked;
    try {
      d = await patch(API, { [c.dataset.opt]: c.checked });
      draw();
      if (!always) return;
      // A primeira chamada do Supabase sai na hora: espera o sinal para confirmar que funciona
      for (let i = 0; i < 8 && d.sempre?.ligado && !d.sempre.ultima && sh.box.isConnected; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        d = await get(API);
      }
      if (d.sempre?.ligado) toast(d.sempre.ultima ? 'Busca 24 horas ligada e funcionando.' : 'Busca 24 horas ligada. O primeiro sinal chega em até 5 minutos.');
    } catch (ex) {
      toastError(ex);
    }
    draw();
  });
  sh.box.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button[type=submit]');
    const err = f.querySelector('[data-err]');
    btn.disabled = true;
    btn.textContent = 'Conferindo com a Meta…';
    err.hidden = true;
    try {
      if (window.CRM_PREVIEW) throw new Error('Na versão de teste no navegador a conexão com o Instagram fica desativada.');
      const r = await post(`${API}/conectar`, { token: f.token.value, conta: f.conta.value, comentarios: d.comentarios, dms: d.dms });
      if (r.escolher) {
        render(f.conta, html`<option value="">Escolha a conta</option>${r.escolher.map((x) => html`<option value="${x.id}">@${x.usuario}</option>`)}`);
        f.querySelector('[data-contas]').hidden = false;
        btn.disabled = false;
        btn.textContent = 'Conectar esta conta';
        return;
      }
      d = r;
      form = false;
      toast(`Instagram conectado: @${d.conta.usuario}.`);
      draw();
      const b = sh.box.querySelector('[data-ig=buscar]');
      d = (await fetchNow(b))?.instagram || d;
      draw();
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = 'Conectar';
    }
  });
  return undefined;
}

/** Faixa no alto da Interação do Perfil. */
export const stripTpl = (ig) => (ig.conectado ? html`<section class="ig-faixa ${ig.reconectar ? 'erro' : ''}"><span class="integ-logo brand-ig">${icon('instagram', 20)}</span>
    <div><strong>@${ig.conta.usuario}</strong><small>${ig.reconectar ? 'O Instagram encerrou o acesso: nada novo está chegando.' : !ig.captura ? 'Conectado, mas a etapa 1 (Captura) está desligada: nada novo entra.' : ig.ultima_busca ? `Conectado. Última busca ${relTime(ig.ultima_busca)}.` : 'Conectado. Ainda não buscou.'}</small></div>
    ${ig.reconectar ? html`<button type="button" class="btn primary" data-ig-abrir>Conectar de novo</button>` : html`<button type="button" class="btn" data-ig-buscar ${ig.captura ? '' : 'disabled'}>Buscar agora</button><button type="button" class="btn ghost" data-ig-abrir>Gerenciar</button>`}
    ${ig.reconectar ? '' : ig.avisos.map((a) => html`<p class="small warn-text">${a}</p>`)}</section>`
  : html`<section class="ig-faixa"><span class="integ-logo brand-ig">${icon('instagram', 20)}</span><div><strong>Instagram não conectado</strong><small>Conecte para os comentários e as DMs chegarem sozinhos e para enviar as respostas daqui.</small></div><button type="button" class="btn primary" data-ig-abrir>Conectar o Instagram</button></section>`);
