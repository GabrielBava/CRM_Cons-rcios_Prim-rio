/*
 * Proposta de compra de carta contemplada (sem login, aberta pelo link que a Vero envia ao vendedor): a cota, a oferta,
 * a validade, como funciona a compra e o aceite on-line. A abertura fica registrada no CRM; a visualização da equipe
 * (?equipe=1) não conta como acesso e não mostra o botão de aceite.
 */
(function () {
  'use strict';
  var app = document.getElementById('app');
  var params = new URLSearchParams(location.search);
  var team = params.get('equipe') === '1';

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return v == null ? '' : String(v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function money(v) { return v == null || v === '' || isNaN(Number(v)) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function date(v) {
    if (!v) return '';
    var d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00') : new Date(v);
    return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  }
  function dateTime(v) {
    var d = new Date(v);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function token() {
    var m = location.pathname.match(/\/compra\/([A-Za-z0-9_-]{16,64})\/?$/);
    if (m) return m[1];
    var t = params.get('t') || '';
    return /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null;
  }
  function answer(r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok) throw new Error(j.error || 'Não foi possível concluir agora. Tente de novo em instantes.');
      return j;
    });
  }
  function getJson(path, q) {
    return fetch(path + '?' + new URLSearchParams(q).toString(), { credentials: 'omit', cache: 'no-store' }).then(answer);
  }
  function postJson(path, body) {
    return fetch(path, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crm' }, body: JSON.stringify(body) }).then(answer);
  }

  var tk = token();
  var data = null;

  function fail(msg) {
    app.innerHTML = '<header class="cp-head"><div><p class="cp-eyebrow">Vero Consórcios</p><h1 class="cp-title">Proposta de <strong>compra</strong></h1></div><img class="cp-logo" src="/img/vero-logo-light.png" alt="Vero Consórcios"></header>' +
      '<div class="cp-banner bad">' + esc(msg) + '</div>';
  }

  function row(label, value) {
    return value == null || value === '' ? '' : '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  }

  function render() {
    var d = data;
    var c = d.carta || {};
    var o = d.oferta || {};
    var banner = '';
    if (team) banner = '<div class="cp-banner">Visualização da equipe: esta visita não conta como abertura do vendedor.</div>';
    else if (d.aceita) banner = '<div class="cp-banner ok"><strong>Proposta aceita' + (d.aceita_em ? ' em ' + esc(dateTime(d.aceita_em)) : '') + '.</strong> ' + (d.especialista ? esc(d.especialista) + ', da Vero, ' : 'Um especialista da Vero ') + 'vai falar com você para os próximos passos.</div>';
    else if (d.encerrada) banner = '<div class="cp-banner warn">Esta proposta foi encerrada. Fale com a Vero para uma nova proposta.</div>';
    else if (o.expirada) banner = '<div class="cp-banner warn">Esta proposta venceu em ' + esc(date(o.validade)) + '. Fale com a Vero para receber uma proposta atualizada.</div>';
    var canAccept = !team && !d.aceita && !d.encerrada && !o.expirada;
    app.innerHTML =
      '<header class="cp-head"><div><p class="cp-eyebrow">' + esc(d.empresa) + ' · ' + esc(d.codigo) + '</p>' +
      '<h1 class="cp-title">Proposta de <strong>compra</strong></h1>' +
      '<p class="cp-sub">' + (d.nome ? 'Olá, ' + esc(d.nome) + '! ' : '') + 'Esta é a nossa oferta pela sua carta contemplada.</p></div>' +
      '<img class="cp-logo" src="/img/vero-logo-light.png" alt="Vero Consórcios"></header>' +
      banner +
      '<section class="cp-offer"><span>Oferta da Vero</span><strong>' + esc(money(o.valor)) + '</strong>' +
      (o.validade ? '<small>Válida até ' + esc(date(o.validade)) + '</small>' : '<small>Valor a receber pela cessão da cota</small>') + '</section>' +
      '<section class="cp-card"><h2>A sua cota</h2><dl class="cp-grid">' +
      row('Administradora', c.administradora) + row('Segmento', c.segmento) + row('Grupo', c.grupo) + row('Cota', c.cota) +
      row('Crédito', c.credito != null ? money(c.credito) : null) + row('Parcelas pagas', c.parcelas_pagas) + row('Parcelas restantes', c.parcelas_restantes) +
      row('Valor da parcela', c.parcela != null ? money(c.parcela) : null) + row('Saldo devedor', c.saldo != null ? money(c.saldo) : null) +
      '</dl></section>' +
      '<section class="cp-card"><h2>Como funciona a compra</h2><ol class="cp-steps">' +
      (d.passos || []).map(function (p) { return '<li><div><strong>' + esc(p[0]) + '</strong><small>' + esc(p[1]) + '</small></div></li>'; }).join('') +
      '</ol></section>' +
      (canAccept
        ? '<section class="cp-card"><h2>Aceitar a proposta</h2>' +
          '<label class="cp-check"><input type="checkbox" id="cp-ok"> <span>Li a proposta e quero seguir com a venda da minha carta para a Vero. Sei que a compra só é concluída com a transferência formalizada na administradora.</span></label>' +
          '<div class="cp-actions" style="margin-top:14px"><button type="button" class="cp-btn go" id="cp-accept" disabled>Aceitar a proposta</button></div>' +
          '<p class="cp-error" id="cp-err" hidden></p></section>'
        : '') +
      '<p class="cp-foot">Proposta ' + esc(d.codigo) + ' enviada pela ' + esc(d.empresa) + '. Os valores podem mudar se a situação da cota na administradora for diferente da informada. Dúvidas? Responda à mensagem em que você recebeu este link.</p>';
    var box = document.getElementById('cp-ok');
    var btn = document.getElementById('cp-accept');
    if (box && btn) {
      box.addEventListener('change', function () { btn.disabled = !box.checked; });
      btn.addEventListener('click', accept);
    }
  }

  function accept() {
    var btn = document.getElementById('cp-accept');
    var err = document.getElementById('cp-err');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    postJson('/api/publico/compra/aceite', { token: tk }).then(function () {
      data.aceita = true;
      data.aceita_em = new Date().toISOString();
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }).catch(function (e) {
      err.hidden = false;
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Aceitar a proposta';
    });
  }

  if (!tk) return fail('Link inválido. Confira o endereço que você recebeu.');
  var q = { token: tk };
  if (team) q.equipe = '1';
  getJson('/api/publico/compra', q).then(function (d) {
    data = d;
    document.title = 'Proposta de compra ' + d.codigo + ' · Vero';
    render();
  }).catch(function (e) { fail(e.message); });
})();
