/*
 * Proposta on-line da Vero (sem login, aberta pelo link enviado ao cliente). Mesmo modelo do PDF: cabeçalho, indicadores,
 * características do plano, formas de contemplação, alavancagem e aquisição (resumo enviado pelo simulador), como
 * funciona a contratação, o aviso "Importante" e, no fim, as ações do cliente: "Tirar dúvidas" (amarelo) e "Avançar"
 * (verde, aceite que leva à ficha cadastral da pré-venda).
 *
 * O CRM registra cada abertura, o tempo na página, até onde o cliente rolou e as seções vistas. A visualização da equipe
 * (?equipe=1) não conta como acesso e pode ser impressa (Gerar PDF); no link do cliente, impressão, salvar e copiar ficam
 * bloqueados.
 *
 * Roda no CRM (/proposta/<código>) e no site da Vero: o arquivo gerado pelo CRM traz window.VERO_PROPOSTA = { api, logo }.
 */
(function () {
  'use strict';
  var CFG = window.VERO_PROPOSTA || {};
  var API = String(CFG.api || '').replace(/\/+$/, '');
  var app = document.getElementById('app');
  var params = new URLSearchParams(location.search);
  var team = params.get('equipe') === '1';
  var printNow = params.get('imprimir') === '1';

  /* ---------- utilidades ---------- */
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return v == null ? '' : String(v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function money(v) { return v == null || v === '' || isNaN(Number(v)) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function pct(v, d) { return v == null || v === '' || isNaN(Number(v)) ? null : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }) + '%'; }
  function date(v) { if (!v) return ''; var d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }); }
  function time(v) { if (!v) return ''; var d = new Date(v); return isNaN(d) ? '' : d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); }
  /** "Características do Plano" → CARACTERÍSTICAS DO <strong>PLANO</strong> (a última palavra em destaque, como no PDF). */
  function accent(t) {
    var s = String(t || '').trim();
    var i = s.lastIndexOf(' ');
    return i > 0 ? esc(s.slice(0, i)) + ' <strong>' + esc(s.slice(i + 1)) + '</strong>' : '<strong>' + esc(s) + '</strong>';
  }
  function token() {
    var m = location.pathname.match(/\/proposta\/([A-Za-z0-9_-]{16,64})\/?$/);
    if (m) return m[1];
    if (/^[A-Za-z0-9_-]{16,64}$/.test(params.get('t') || '')) return params.get('t');
    var h = location.hash.replace(/^#\/?(proposta\/)?/, '').split('?')[0];
    return /^[A-Za-z0-9_-]{16,64}$/.test(h) ? h : null;
  }
  // Chamadas simples (sem cabeçalhos próprios): funcionam também do site da Vero (outro domínio)
  function getJson(path, q) {
    var url = API + path + '?' + new URLSearchParams(q).toString();
    return fetch(url, { credentials: 'omit', cache: 'no-store' }).then(answer);
  }
  function postJson(path, body) {
    return fetch(API + path, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) }).then(answer);
  }
  function answer(r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok) throw new Error(j.error || 'Não foi possível concluir agora. Tente de novo em instantes.');
      return j;
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var t = document.querySelector('.pp-toast');
    if (!t) { t = document.createElement('div'); t.className = 'pp-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, 3200);
  }

  /* ---------- ícones ---------- */
  var ICONS = {
    sorteio: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><circle cx="9" cy="15" r="1.2" fill="currentColor"/>',
    embutido: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    fixo: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    livre: '<path d="M5 19h14"/><path d="M8 15V9"/><path d="M12 15V5"/><path d="M16 15v-4"/>',
    fidelidade: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z"/>',
    padrao: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4l2.5 2.5"/>',
    duvida: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.2-2.4 3.7"/><circle cx="12" cy="17" r=".9" fill="currentColor"/>',
    avancar: '<path d="M5 12h13"/><path d="m13 6 6 6-6 6"/>',
    whatsapp: '<path d="M20 11.5a8.5 8.5 0 0 1-12.6 7.4L4 20l1.1-3.3A8.5 8.5 0 1 1 20 11.5Z"/><path d="M9 8.5c.3 2.6 2.7 5 5.5 5.6l1-1.3-1.7-.9-.8.8a4.6 4.6 0 0 1-2.2-2.2l.8-.8-.9-1.7-1.3 1Z"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  };
  function svg(name) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.padrao) + '</svg>'; }
  function iconFor(title, hint) {
    var t = (String(title || '') + ' ' + String(hint || '')).toLowerCase();
    if (/sorteio/.test(t)) return 'sorteio';
    if (/embutido/.test(t)) return 'embutido';
    if (/fixo/.test(t)) return 'fixo';
    if (/livre/.test(t)) return 'livre';
    if (/fidelidade|b[oô]nus/.test(t)) return 'fidelidade';
    return 'padrao';
  }

  /* ---------- conteúdo ---------- */
  var HOW = {
    consorcio: [
      ['Pré-venda', 'Você preenche a sua ficha cadastral com os dados necessários para emitirmos o termo de adesão.'],
      ['Adesão', 'Encaminhamos os seus dados e documentos à administradora e formalizamos a sua entrada no grupo.'],
      ['Contratação', 'Pagamento da primeira parcela e alocação da sua cota junto à administradora.'],
      ['Suporte', 'Cadastramos as suas informações financeiras (próximos pagamentos e recebimentos), alinhamos a estratégia de lance e acompanhamos as assembleias com você.'],
    ],
    contemplada: [
      ['Pré-venda', 'Você preenche a sua ficha cadastral com os dados necessários para a transferência da carta.'],
      ['Entrada', 'Pagamento da entrada (ágio) combinada; você assume as parcelas restantes do grupo.'],
      ['Transferência', 'A administradora analisa o cadastro e transfere a cota contemplada para o seu nome.'],
      ['Suporte', 'Acompanhamos a liberação do crédito e o uso da carta para a compra do bem.'],
    ],
    planejamento: [
      ['Diagnóstico', 'Entendemos sua renda, despesas, patrimônio, dívidas, proteção e objetivos.'],
      ['Plano de ação', 'Você recebe um plano estruturado, com prioridades, prazos e o porquê de cada passo.'],
      ['Implementação', 'Colocamos o plano em prática junto com você: reserva, investimentos, proteção e crédito.'],
      ['Acompanhamento', 'Revisões periódicas e painel de acompanhamento para manter o plano vivo.'],
    ],
  };
  var DISCLAIMER = {
    consorcio: [
      'Esta proposta é uma simulação e pode ter pequenos ajustes de valores na transmissão à administradora. Conforme a legislação vigente, é expressamente proibida qualquer garantia ou promessa de data para contemplação: o mês de contemplação é uma projeção. Na modalidade de lance fixo, o critério de desempate é a aproximação do número da cota sorteada pela Loteria Federal. A adesão está sujeita à disponibilidade de cotas no grupo no momento da contratação. O cliente pode cancelar a adesão em até 7 (sete) dias da data de adesão ou até a primeira assembleia. Valores de venda e CET são estimativas baseadas nas premissas informadas e no índice de reajuste estimado.',
    ],
    outros: ['Valores e condições sujeitos à confirmação da instituição na data da contratação. Esta proposta não constitui contrato.'],
  };

  function kpi(label, value, sub, dark) {
    return '<div class="pp-kpi' + (dark ? ' dark' : '') + '"><span>' + esc(label) + '</span><b>' + esc(value) + (sub ? '<small> ' + esc(sub) + '</small>' : '') + '</b></div>';
  }
  function pairs(items) {
    return '<dl class="pp-pairs">' + items.filter(function (r) { return r && r[1] != null && r[1] !== ''; }).map(function (r) {
      return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>';
  }
  function row(r) {
    var flag = r[2] || '';
    var cls = flag === 'hl' ? ' hl' : flag === 'strong' ? ' strong' : '';
    return '<div class="pp-row' + cls + '"><span>' + esc(r[0]) + '</span><b>' + esc(r[1] == null ? '—' : r[1]) + '</b></div>';
  }
  function card(c) {
    var h = '<article class="pp-card"><header><span class="pp-ico">' + svg(iconFor(c.title, c.icon)) + '</span><h3>' + esc(c.title || '') + (c.sub ? '<small>' + esc(c.sub) + '</small>' : '') + '</h3></header>';
    if (c.big) h += '<div class="pp-big"><span>' + esc(c.big.label || '') + '</span><b>' + esc(c.big.value) + '</b>' + (c.big.sub ? '<em>' + esc(c.big.sub) + '</em>' : '') + '</div>';
    return h + (c.rows || []).map(row).join('') + '</article>';
  }
  function table(b) {
    var head = '<tr>' + (b.head || []).map(function (x) { return '<th scope="col">' + esc(x) + '</th>'; }).join('') + '</tr>';
    var body = (b.rows || []).map(function (r, i) {
      var tones = (b.tones && b.tones[i]) || [];
      return '<tr>' + r.map(function (v, j) { return '<td' + (tones[j] ? ' class="' + tones[j] + '"' : '') + '>' + esc(v) + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<div class="pp-tbl-wrap"><table class="pp-tbl"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
  }
  /** Seção da página pelo conteúdo do bloco (para o rastreio de leitura). */
  function sectionOf(b) {
    var t = (String(b.group || '') + ' ' + String(b.title || '')).toLowerCase();
    if (/caracter/.test(t)) return 'caracteristicas';
    if (/contempla/.test(t) && b.kind === 'cards') return 'formas';
    if (/alavanc|venda/.test(t)) return 'alavancagem';
    if (/aquisi/.test(t)) return 'aquisicao';
    return 'extras';
  }
  function block(b) {
    var inner = b.kind === 'pairs' ? pairs(b.items || [])
      : b.kind === 'cards' ? '<div class="pp-cards">' + (b.cards || []).map(card).join('') + '</div>'
        : b.kind === 'table' ? table(b)
          : '<p class="pp-text">' + esc(b.text || '') + '</p>';
    return '<section class="pp-block" data-sec="' + sectionOf(b) + '">' + (b.title ? '<h2 class="pp-h2">' + accent(b.title) + '</h2>' : '') + (b.sub ? '<p class="pp-sub">' + esc(b.sub) + '</p>' : '') + inner + '</section>';
  }

  /** Conteúdo do simulador (o mesmo do PDF): blocos agrupados pelos títulos das páginas do PDF. */
  function snapshotBody(snap) {
    var out = '';
    var group = null;
    (snap.blocks || []).forEach(function (b, i) {
      if (b.group && b.group !== group && i > 0) {
        group = b.group;
        var parts = String(b.group).split('|');
        out += '<header class="pp-group">' + (parts[1] ? '<p class="pp-eyebrow">' + esc(parts[0]) + '</p><h2>' + accent(parts[1]) + '</h2>' : '<h2>' + accent(parts[0]) + '</h2>') + (b.group_sub ? '<p>' + esc(b.group_sub) + '</p>' : '') + '</header>';
      } else if (b.group) group = b.group;
      out += block(b);
    });
    return out;
  }

  /** Sem o resumo do simulador: indicadores e características a partir das condições da proposta. */
  function fallbackKpis(d) {
    var v = d.values;
    if (d.area === 'planejamento') {
      var pr = d.pricing || {};
      return [
        pr.pix_total ? kpi('Pix ou boleto · à vista', money(pr.pix_total), null, true) : kpi('Investimento', money(v.credit_value), null, true),
        pr.cartao_total ? kpi('Cartão de crédito', pr.parcelas > 1 ? pr.parcelas + '× ' + money(pr.parcela) : money(pr.cartao_total), null, true) : '',
        d.valid_until ? kpi('Válida até', date(d.valid_until)) : '',
      ].join('');
    }
    if (d.area !== 'consorcio') return kpi('Valor', money(v.credit_value), null, true) + (v.initial_installment ? kpi('Parcela', money(v.initial_installment), null, true) : '');
    if (d.consortium_kind === 'contemplada') {
      return kpi('Crédito disponível', money(v.credit_value), null, true) + kpi('Entrada (ágio)', v.entry_value != null ? money(v.entry_value) : '—', null, true) +
        kpi('Parcelas restantes', v.remaining_installments ? String(v.remaining_installments) : '—') + kpi('Parcela', v.initial_installment ? money(v.initial_installment) : '—');
    }
    var taxas = v.term_months && (v.admin_fee_pct != null || v.reserve_fund_pct != null) ? ((Number(v.admin_fee_pct) || 0) + (Number(v.reserve_fund_pct) || 0)) / (v.term_months / 12) : null;
    return kpi('Crédito', money(v.credit_value), null, true) + kpi('Parcela inicial', v.initial_installment ? money(v.initial_installment) : '—', null, true) +
      kpi('Total de taxas', taxas != null ? pct(taxas) : '—', taxas != null ? 'a.a.' : null) + kpi('Prazo', v.term_months ? v.term_months + ' meses' : '—');
  }
  function fallbackBody(d) {
    var v = d.values;
    if (d.area === 'planejamento') {
      var html = '';
      if (d.plan_model_label) html += '<section class="pp-block" data-sec="extras"><h2 class="pp-h2">' + accent('Modelo ' + String(d.plan_model_label).replace(/^Modelo de /i, '')) + '</h2><p class="pp-text">' + esc(d.plan_model_resumo || '') + '</p></section>';
      html += '<section class="pp-block" data-sec="extras"><h2 class="pp-h2">' + accent('O que vamos entregar') + '</h2>' + (d.plan_model_entregas || []).map(function (x) { return row([x, '✓']); }).join('') + '</section>';
      if (d.pricing && d.pricing.observacoes) html += '<section class="pp-block" data-sec="extras"><p class="pp-text">' + esc(d.pricing.observacoes) + '</p></section>';
      return html;
    }
    if (d.area !== 'consorcio') return d.description ? '<section class="pp-block" data-sec="extras"><h2 class="pp-h2">' + accent('O que está na proposta') + '</h2><p class="pp-text">' + esc(d.description) + '</p></section>' : '';
    if (d.consortium_kind === 'contemplada') {
      return '<section class="pp-block" data-sec="caracteristicas"><h2 class="pp-h2">' + accent('Carta contemplada') + '</h2>' + pairs([
        ['Tipo do plano', d.category_label], ['Tipo de pessoa', d.person_type], ['Administradora', d.administrator], ['Crédito disponível', money(v.credit_value)],
        ['Entrada (ágio)', v.entry_value != null ? money(v.entry_value) : null], ['Parcelas restantes', v.remaining_installments ? v.remaining_installments + '× ' + (v.initial_installment ? money(v.initial_installment) : '') : null],
      ]) + (d.description ? '<p class="pp-text" style="margin-top:12px">' + esc(d.description) + '</p>' : '') + '</section>';
    }
    var index = v.readjustment_index ? v.readjustment_index + (d.readjustment_rate != null ? ' (' + pct(d.readjustment_rate) + ' a.a.)' : '') : null;
    return '<section class="pp-block" data-sec="caracteristicas"><h2 class="pp-h2">' + accent('Características do Plano') + '</h2>' + pairs([
      ['Tipo do plano', d.category_label], ['Tipo de pessoa', d.person_type], ['Administradora', d.administrator], ['Plano', d.plan],
      ['Taxa administrativa', pct(v.admin_fee_pct)], ['Fundo de reserva', pct(v.reserve_fund_pct)],
      ['Fator redutor', v.reducer_pct ? 'Sim / ' + pct(v.reducer_pct, 0) : 'Não'], ['Indexador de reajuste', index],
      ['Seguro prestamista', v.insurance_pct ? 'Sim (' + pct(v.insurance_pct, 3) + ' a.m.)' : 'Não'],
      ['Adesão', v.has_adhesion && v.adhesion_pct ? 'Sim (' + pct(v.adhesion_pct) + (v.adhesion_months ? ' em ' + v.adhesion_months + ' meses' : '') + ')' : 'Não'],
      ['Abatimento do lance', v.bid_deduction === 'prazo' ? 'Prazo' : v.bid_deduction === 'parcela' ? 'Parcela' : null],
      ['Projeção de contemplação', v.contemplation_month ? String(v.contemplation_month) : null],
      ['Cotas', v.quotas > 1 ? String(v.quotas) : null],
      ['Estratégia', d.strategy],
    ]) + '</section>';
  }

  function actionBox(d, st) {
    st = st || {};
    if (d.closed) return '';
    var ficha = st.ficha || d.ficha;
    if (d.accepted || st.accepted) {
      return '<section class="pp-action pp-done" data-sec="acao"><span class="pp-ico" style="margin:0 auto 8px;width:46px;height:46px">' + svg('ok') + '</span><h2>Proposta aceita</h2>' +
        '<p>' + (ficha ? 'O próximo passo é a sua ficha cadastral: com ela emitimos o termo de adesão.' : 'Obrigado pela confiança! Seu consultor vai te chamar para confirmar os seus dados e seguir com a adesão.') + '</p>' +
        (ficha ? '<a class="pp-btn green" href="' + esc(ficha) + '" data-ficha>' + svg('avancar') + ' Preencher minha ficha cadastral</a>' : '') +
        (st.redirecting ? '<p class="pp-hint">Abrindo a sua ficha cadastral…</p>' : '') + '</section>';
    }
    var disabled = team ? ' disabled title="Visualização da equipe"' : '';
    return '<section class="pp-action" data-sec="acao"><h2>Vamos dar o próximo passo?</h2>' +
      '<p>Ficou com alguma dúvida? Escreva abaixo e toque em <strong>Tirar dúvidas</strong>: seu consultor responde em seguida. Se estiver tudo certo, toque em <strong>Avançar</strong> para seguir para a sua ficha cadastral.</p>' +
      '<form data-act novalidate><label for="pp-q">Sua dúvida ou mensagem</label>' +
      '<textarea id="pp-q" name="q" maxlength="1000" placeholder="Ex.: a parcela pode ser menor até a contemplação?"' + (team ? ' disabled' : '') + '></textarea>' +
      '<div class="pp-btns"><button type="button" class="pp-btn yellow" data-ask' + disabled + '>' + svg('duvida') + ' Tirar dúvidas</button>' +
      '<button type="button" class="pp-btn green" data-go' + disabled + '>Avançar ' + svg('avancar') + '</button></div>' +
      '<p class="pp-hint">Ao avançar, você confirma o interesse nesta proposta e segue para a ficha cadastral da pré-venda.</p>' +
      (st.msg ? '<div class="pp-msg ' + st.msg[0] + '" role="status">' + esc(st.msg[1]) + '</div>' : '') + '</form></section>';
  }

  function page(d, st) {
    var snap = d.snapshot;
    var area = d.area || 'consorcio';
    var kind = area === 'consorcio' && d.consortium_kind === 'contemplada' ? 'contemplada' : area;
    var titleWord = area === 'consorcio' ? 'Consórcio' : area === 'planejamento' ? 'Planejamento' : String(d.area_label || 'Proposta');
    var issued = d.issued_at ? 'Emitido em ' + date(d.issued_at) + ' às ' + time(d.issued_at) : '';
    var ident = (snap && snap.ident) || [area === 'consorcio' ? d.category_label : d.area_label, d.administrator].filter(Boolean).join(' · ');
    var logo = (CFG.logos && CFG.logos[area]) || CFG.logo || (area === 'planejamento' ? '/img/vero-planejamento-light.png' : '/img/vero-logo-light.webp');
    var wa = d.consultant && d.consultant.whatsapp ? 'https://wa.me/' + String(d.consultant.whatsapp).replace(/\D/g, '').replace(/^(?!55)(\d{10,11})$/, '55$1') : null;
    var h = '';
    if (team) h += '<div class="pp-banner">Visualização da equipe: esta abertura não conta como acesso do cliente.</div>';
    if (d.superseded_by) h += '<div class="pp-banner warn">Esta proposta foi atualizada. <a href="' + esc(location.pathname.replace(/[^/]+\/?$/, d.superseded_by)) + '">Abrir a versão mais recente</a>.</div>';
    else if (d.closed) h += '<div class="pp-banner warn">Esta proposta está ' + esc(String(d.status_label || '').toLowerCase()) + '. Fale com o seu consultor para uma nova condição.</div>';
    h += '<header class="pp-head" data-sec="resumo"><div><p class="pp-eyebrow">' + esc(issued) + (d.valid_until ? ' · válida até ' + esc(date(d.valid_until)) : '') + '</p>' +
      '<h1 class="pp-title">Proposta de <strong>' + esc(titleWord) + '</strong></h1>' +
      '<p class="pp-client">' + esc(d.client_first_name) + '</p>' + (ident ? '<p class="pp-ident">' + esc(ident) + '</p>' : '') + '</div>' +
      '<img class="pp-logo" src="' + esc(logo) + '" alt="' + esc(d.brand || 'Vero') + '"></header>';
    var kpis = snap && snap.kpis && snap.kpis.length ? snap.kpis.map(function (k, i) { return kpi(k.label, k.value, k.sub, k.tone === 'dark' || (!k.tone && i < 2)); }).join('') : fallbackKpis(d);
    h += '<div class="pp-kpis">' + kpis + '</div>';
    h += snap && snap.blocks && snap.blocks.length ? snapshotBody(snap) : fallbackBody(d);
    var how = HOW[kind];
    if (how) {
      h += '<section class="pp-block" data-sec="como_funciona"><h2 class="pp-h2">' + accent('Como funciona a contratação') + '</h2><ol class="pp-steps">' + how.map(function (s, i) {
        return '<li><span class="n">' + (i + 1) + '</span><strong>' + esc(s[0]) + '</strong><p>' + esc(s[1]) + '</p></li>';
      }).join('') + '</ol></section>';
    }
    h += '<section class="pp-disclaimer" data-sec="importante"><b>Importante</b>' + (DISCLAIMER[area] || DISCLAIMER.outros).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</section>';
    h += actionBox(d, st);
    if (d.consultant) {
      h += '<section class="pp-consultant" data-sec="consultor"><div><span>Seu consultor</span><strong>' + esc(d.consultant.name) + '</strong>' + (d.consultant.job_title ? '<small>' + esc(d.consultant.job_title) + '</small>' : '') + '</div>' +
        (wa && !team ? '<a class="pp-btn outline" href="' + esc(wa) + '" target="_blank" rel="noopener">' + svg('whatsapp') + ' Falar no WhatsApp</a>' : '') + '</section>';
    }
    h += '<footer class="pp-foot"><span>' + esc(d.client_first_name) + '</span><img src="' + esc(logo) + '" alt=""><span>Proposta ' + esc(d.code) + (d.version > 1 ? ' · v' + esc(d.version) : '') + '</span></footer>';
    h += '<p class="pp-privacy">Esta página registra a abertura e o tempo de leitura para que seu consultor possa te atender melhor. Não coletamos outros dados.</p>';
    return h;
  }

  /* ---------- rastreio de leitura ---------- */
  function track(tok, viewId) {
    var last = Date.now();
    var maxScroll = 0;
    var seen = {};
    var pending = {};
    function visible() { return document.visibilityState === 'visible'; }
    function body(final) {
      var now = Date.now();
      var seconds = visible() || final ? Math.round((now - last) / 1000) : 0;
      last = now;
      var b = { token: tok, view: viewId, seconds: seconds, scroll: maxScroll, sections: Object.keys(pending) };
      pending = {};
      return b;
    }
    function send(final) {
      var b = body(final);
      if (final && navigator.sendBeacon) {
        try { navigator.sendBeacon(API + '/api/publico/proposta/evento', new Blob([JSON.stringify(b)], { type: 'text/plain;charset=UTF-8' })); return; } catch (e) { /* segue com fetch */ }
      }
      postJson('/api/publico/proposta/evento', b).catch(function () {});
    }
    function onScroll() {
      var h = document.documentElement;
      var p = Math.round(((h.scrollTop + window.innerHeight) / Math.max(1, h.scrollHeight)) * 100);
      if (p > maxScroll) maxScroll = Math.min(100, p);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          var k = e.target.getAttribute('data-sec');
          if (e.isIntersecting && k && !seen[k]) { seen[k] = 1; pending[k] = 1; }
        });
      }, { threshold: 0.35 });
      observe = function () { Array.prototype.forEach.call(document.querySelectorAll('[data-sec]'), function (el) { io.observe(el); }); };
      observe();
    }
    setInterval(function () { if (visible()) send(false); else last = Date.now(); }, 15000);
    document.addEventListener('visibilitychange', function () { if (!visible()) send(true); else last = Date.now(); });
    window.addEventListener('pagehide', function () { send(true); });
  }
  var observe = function () {};

  /* ---------- proteção do link do cliente ---------- */
  function lock() {
    document.documentElement.classList.add('lock');
    var blocked = function (e) {
      var k = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 'p' || k === 's' || k === 'u')) {
        e.preventDefault();
        e.stopPropagation();
        toast(k === 'p' ? 'A impressão desta proposta não está disponível. Acesse sempre pelo link.' : 'A proposta fica disponível só neste link.');
      }
    };
    document.addEventListener('keydown', blocked, true);
    document.addEventListener('contextmenu', function (e) { if (!e.target.closest('textarea')) e.preventDefault(); });
    ['copy', 'cut', 'dragstart'].forEach(function (ev) {
      document.addEventListener(ev, function (e) { if (!e.target.closest || !e.target.closest('textarea')) e.preventDefault(); });
    });
    window.addEventListener('beforeprint', function () { toast('A impressão desta proposta não está disponível.'); });
  }

  /* ---------- início ---------- */
  var cur = null;
  function draw(st) {
    cur.st = st || cur.st || {};
    app.innerHTML = page(cur.d, cur.st);
    observe();
  }

  function goFicha(url) {
    draw({ accepted: true, ficha: url, redirecting: true });
    setTimeout(function () { location.href = url; }, 1200);
  }

  function bind() {
    app.addEventListener('click', function (e) {
      var ask = e.target.closest('[data-ask]');
      var go = e.target.closest('[data-go]');
      if (!ask && !go) return;
      if (team) return;
      var form = app.querySelector('[data-act]');
      var text = form ? form.q.value.trim() : '';
      if (ask) {
        if (text.length < 3) { draw({ msg: ['err', 'Escreva a sua dúvida no campo acima e toque em "Tirar dúvidas".'] }); app.querySelector('#pp-q').focus(); return; }
        ask.disabled = true;
        postJson('/api/publico/proposta/duvida', { token: cur.token, question: text })
          .then(function () { draw({ msg: ['ok', 'Recebemos a sua dúvida! Seu consultor vai te responder em breve.'] }); })
          .catch(function (ex) { draw({ msg: ['err', ex.message] }); var q = app.querySelector('#pp-q'); if (q) q.value = text; });
        return;
      }
      go.disabled = true;
      postJson('/api/publico/proposta/avancar', { token: cur.token, note: text })
        .then(function (r) {
          cur.d.advanced_at = r.advanced_at;
          if (r.accepted) cur.d.accepted = true;
          if (r.ficha) return goFicha(r.ficha);
          draw(r.accepted ? { accepted: true } : { msg: ['ok', 'Recebemos o seu "Avançar"! Seu consultor vai falar com você em instantes para seguir com a adesão.'] });
        })
        .catch(function (ex) { draw({ msg: ['err', ex.message] }); });
    });
  }

  var tok = token();
  if (!team) lock();
  if (!tok) {
    app.innerHTML = '<header class="pp-head"><div><h1 class="pp-title">Proposta <strong>indisponível</strong></h1><p class="pp-ident">Link incompleto. Peça um novo link ao seu consultor.</p></div></header>';
    return;
  }
  getJson('/api/publico/proposta', { token: tok, equipe: team ? '1' : '', device: matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop' })
    .then(function (d) {
      cur = { token: tok, d: d, st: {} };
      document.title = 'Proposta ' + (d.code || '') + ' · ' + (d.brand || 'Vero');
      draw({});
      bind();
      if (d.view_id) track(tok, d.view_id);
      if (team && printNow) setTimeout(function () { window.print(); }, 700);
    })
    .catch(function (e) {
      app.innerHTML = '<header class="pp-head"><div><h1 class="pp-title">Proposta <strong>indisponível</strong></h1><p class="pp-ident">' + esc(e.message) + '</p></div></header>';
    });
})();
