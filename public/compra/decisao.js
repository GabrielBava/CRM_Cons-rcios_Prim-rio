/*
 * Decisão de quem aprova as cartas oferecidas pela LP de compra (link pessoal do e-mail, sem login): mostra a carta,
 * confirma Aprovar ou Recusar (com o motivo, opcional) e só então registra. Clicar de novo só mostra a decisão já tomada.
 */
(function () {
  'use strict';
  var app = document.getElementById('app');
  var params = new URLSearchParams(location.search);
  var tk = params.get('t') || '';
  var acao = params.get('acao') === 'recusar' ? 'recusar' : params.get('acao') === 'aprovar' ? 'aprovar' : null;

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return v == null ? '' : String(v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function money(v) { return v == null || v === '' || isNaN(Number(v)) ? null : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dateTime(v) {
    var d = new Date(v);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function answer(r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok) throw new Error(j.error || 'Não foi possível concluir agora. Tente de novo em instantes.');
      return j;
    });
  }
  function head(sub) {
    return '<header class="cp-head"><div><p class="cp-eyebrow">Compra de carta contemplada' + (sub ? ' · ' + esc(sub) : '') + '</p>' +
      '<h1 class="cp-title">Aprovar a <strong>carta</strong>?</h1></div><img class="cp-logo" src="/img/vero-logo-light.png" alt="Vero Consórcios"></header>';
  }
  function row(label, value) {
    return value == null || value === '' ? '' : '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  }
  function fail(msg) { app.innerHTML = head('') + '<div class="cp-banner bad">' + esc(msg) + '</div>'; }

  var info = null;
  function render(done) {
    var d = info;
    var c = d.carta || {};
    var decided = done || d.decidido;
    var status = done ? done.status_label : d.status_label;
    var banner = '';
    if (decided) {
      var ok = (done ? done.status : d.status) !== 'recusada';
      banner = '<div class="cp-banner ' + (ok ? 'ok' : 'warn') + '"><strong>' + (done && !done.ja_decidida ? 'Decisão registrada: ' : 'Esta carta já foi decidida: ') + esc(String(status || '').toLowerCase()) + '.</strong>' +
        (!done && d.decidido_em ? ' Em ' + esc(dateTime(d.decidido_em)) + (d.decidido_por ? ' por ' + esc(d.decidido_por) : d.decidido_via === 'email' ? ' pelo link do e-mail' : '') + '.' : '') +
        (ok ? ' A compra está no CRM em Contemplada › Compras.' : ' Nada entrou no CRM.') + '</div>';
    } else if (d.expirado) {
      banner = '<div class="cp-banner warn">Este link expirou. A carta ainda pode ser aprovada por um administrador dentro do CRM (Contemplada › Compras).</div>';
    }
    var canDecide = !decided && !d.expirado;
    app.innerHTML = head(d.codigo) + banner +
      '<section class="cp-card"><h2>Quem oferece</h2><dl class="cp-grid">' +
      row('Nome', d.vendedor && d.vendedor.nome) + row('Telefone', d.vendedor && d.vendedor.telefone) + row('E-mail', d.vendedor && d.vendedor.email) +
      '</dl></section>' +
      '<section class="cp-card"><h2>A carta</h2><dl class="cp-grid">' +
      row('Administradora', c.administradora) + row('Segmento', c.segmento) + row('Grupo', c.grupo) + row('Cota', c.cota) + row('Contemplada', c.contemplada ? 'Sim' : 'Não') +
      row('Crédito', money(c.credito)) + row('Parcelas pagas', c.parcelas_pagas) + row('Parcelas restantes', c.parcelas_restantes) + row('Valor da parcela', money(c.parcela)) +
      row('Saldo devedor', money(c.saldo)) + row('Valor já pago', money(c.valor_pago)) + row('Quanto quer receber', money(c.valor_desejado)) +
      row('Extrato', d.extrato ? d.extrato + ' (veja no CRM depois de aprovar)' : 'não enviado') +
      '</dl>' + (d.observacoes ? '<p class="cp-note" style="margin:12px 0 0">Observações: ' + esc(d.observacoes) + '</p>' : '') + '</section>' +
      (canDecide
        ? '<section class="cp-card"><h2>A sua decisão</h2>' +
          '<div class="cp-actions" role="group" aria-label="Decisão">' +
          '<button type="button" class="cp-btn ' + (acao === 'aprovar' ? 'dark' : 'line') + '" data-acao="aprovar" aria-pressed="' + (acao === 'aprovar') + '">Aprovar</button>' +
          '<button type="button" class="cp-btn ' + (acao === 'recusar' ? 'danger' : 'line') + '" data-acao="recusar" aria-pressed="' + (acao === 'recusar') + '">Recusar</button></div>' +
          '<div id="cp-why" style="margin-top:14px"' + (acao === 'recusar' ? '' : ' hidden') + '><label class="cp-field">Motivo da recusa (opcional)<textarea id="cp-motivo" maxlength="500"></textarea></label></div>' +
          '<p class="cp-note" style="margin:12px 0">' + (acao ? (acao === 'aprovar' ? 'Ao confirmar, a compra entra no CRM (Contemplada › Compras) em análise.' : 'Ao confirmar, a carta não entra no CRM.') : 'Escolha aprovar ou recusar.') + '</p>' +
          '<div class="cp-actions"><button type="button" class="cp-btn go" id="cp-confirm"' + (acao ? '' : ' disabled') + '>Confirmar</button></div>' +
          '<p class="cp-error" id="cp-err" hidden></p></section>'
        : '') +
      '<p class="cp-foot">Link pessoal de ' + esc(d.aprovador) + ', recebido por e-mail. Carta recebida pela LP em ' + esc(dateTime(d.recebida_em)) + '.</p>';
    if (!canDecide) return;
    Array.prototype.forEach.call(app.querySelectorAll('[data-acao]'), function (b) {
      b.addEventListener('click', function () {
        acao = b.getAttribute('data-acao');
        render();
      });
    });
    document.getElementById('cp-confirm').addEventListener('click', confirm);
  }

  function confirm() {
    var btn = document.getElementById('cp-confirm');
    var err = document.getElementById('cp-err');
    var motivo = document.getElementById('cp-motivo');
    btn.disabled = true;
    btn.textContent = 'Registrando…';
    fetch('/api/publico/compra-contemplada/decisao', {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crm' },
      body: JSON.stringify({ token: tk, acao: acao, motivo: motivo && acao === 'recusar' ? motivo.value.trim() : undefined }),
    }).then(answer).then(function (r) {
      render(r);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }).catch(function (e) {
      err.hidden = false;
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Confirmar';
    });
  }

  if (!/^\d{1,12}\.[A-Za-z0-9_-]{20,64}$/.test(tk)) return fail('Link de aprovação inválido. Abra pelo botão do e-mail.');
  fetch('/api/publico/compra-contemplada/decisao?' + new URLSearchParams({ token: tk }).toString(), { credentials: 'omit', cache: 'no-store' })
    .then(answer)
    .then(function (d) {
      info = d;
      render();
    })
    .catch(function (e) { fail(e.message); });
})();
