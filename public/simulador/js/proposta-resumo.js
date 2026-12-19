/*
 * Resumo da proposta para o CRM: lê as páginas do PDF montadas pelo simulador (cabeçalho, indicadores, características
 * do plano, formas de contemplação, alavancagem e aquisição) e devolve só o texto, organizado em blocos. O CRM guarda o
 * resumo e a página on-line da proposta mostra o mesmo conteúdo do PDF.
 *
 * Usado pelo simulador de propostas (/simulador/) e pela ponte do Simulador Vero (Ferramentas). O nome do cliente não
 * vai no resumo.
 *
 *   window.VeroResumoProposta.extrair([raiz]) → { v, issued, title, ident, kpis: [...], blocks: [...] } ou null
 */
(function () {
  'use strict';
  function txt(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  /** Texto do elemento sem os filhos indicados (ex.: o valor sem o sufixo em <small>). */
  function txtSem(el, sel) {
    if (!el) return '';
    var c = el.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll(sel), function (x) { x.remove(); });
    return txt(c);
  }
  function filhos(el, sel) { return Array.prototype.filter.call(el.children || [], function (c) { return c.matches(sel); }); }

  function pares(el) {
    var out = [];
    Array.prototype.forEach.call(el.querySelectorAll('dl'), function (dl) {
      var dts = dl.querySelectorAll('dt');
      Array.prototype.forEach.call(dts, function (dt) {
        var dd = dt.nextElementSibling;
        while (dd && dd.tagName !== 'DD') dd = dd.nextElementSibling;
        if (txt(dt)) out.push([txt(dt), txt(dd), '']);
      });
    });
    return out;
  }
  function tabela(t) {
    var head = Array.prototype.map.call(t.querySelectorAll('thead th'), txt);
    var rows = [];
    var tones = [];
    Array.prototype.forEach.call(t.querySelectorAll('tbody tr'), function (tr) {
      var cells = tr.querySelectorAll('td');
      rows.push(Array.prototype.map.call(cells, txt));
      tones.push(Array.prototype.map.call(cells, function (td) {
        var c = String(td.className || '');
        return /positiv|\bpos\b/.test(c) ? 'pos' : /negativ|\bneg\b/.test(c) ? 'neg' : '';
      }));
    });
    if (!head.length && rows.length) head = Array.prototype.map.call(t.querySelectorAll('tr:first-child th'), txt);
    return { kind: 'table', head: head, rows: rows, tones: tones };
  }
  function cartao(a) {
    var h3 = a.querySelector('h3, h4');
    var sub = h3 ? h3.querySelector('small') : null;
    var big = a.querySelector('.pdf-cet, .cet');
    var rows = Array.prototype.map.call(a.querySelectorAll('.pdf-linha, .linha'), function (l) {
      var c = String(l.className || '');
      return [txt(l.querySelector('span')), txt(l.querySelector('b, strong')), /realce/.test(c) ? 'hl' : /forte/.test(c) ? 'strong' : ''];
    });
    if (!rows.length) rows = pares(a);
    var ico = String((a.querySelector('[class*="icone"]') || {}).className || '');
    return {
      title: h3 ? txtSem(h3, 'small') : '', sub: txt(sub), icon: ico,
      big: big ? { label: txt(big.querySelector('span')), value: txt(big.querySelector('b, strong')), sub: txt(big.querySelector('em')) } : null,
      rows: rows,
    };
  }
  /** Conteúdo de um bloco: tabela, cartões (formas de contemplação, aquisição), pares (características) ou texto. */
  function conteudo(el) {
    var t = el.matches('table') ? el : el.querySelector('table');
    if (t) return tabela(t);
    var cards = el.querySelectorAll('article, .pdf-cartao');
    if (cards.length) return { kind: 'cards', cards: Array.prototype.map.call(cards, cartao) };
    var p = pares(el);
    if (p.length) return { kind: 'pairs', items: p };
    var texto = Array.prototype.map.call(el.querySelectorAll('p'), txt).filter(Boolean).join('\n');
    return texto ? { kind: 'text', text: texto } : null;
  }

  function extrairPaginas(paginas) {
    var out = { v: 1, issued: '', title: '', ident: '', kpis: [], blocks: [] };
    var grupo = null;
    var grupoSub = null;
    Array.prototype.forEach.call(paginas, function (pg, i) {
      var corpo = pg.querySelector('.pdf-corpo') || pg;
      Array.prototype.forEach.call(corpo.children, function (el) {
        if (el.matches('header, .pdf-topo')) {
          var eyebrow = txt(el.querySelector('.eyebrow'));
          var h1 = txt(el.querySelector('h1'));
          var outros = Array.prototype.filter.call(el.querySelectorAll('p'), function (p) { return !p.matches('.eyebrow, .pdf-cliente'); });
          if (i === 0 && !out.title) {
            out.issued = eyebrow;
            out.title = h1;
            out.ident = txt(el.querySelector('.pdf-ident'));
            grupo = null;
          } else {
            grupo = (eyebrow ? eyebrow + '|' : '') + h1;
            grupoSub = outros.map(txt).filter(Boolean).join(' ') || null;
          }
          return;
        }
        if (el.matches('.pdf-kpis, .kpis')) {
          Array.prototype.forEach.call(el.children, function (k) {
            var label = txt(k.querySelector('span'));
            var b = k.querySelector('b, strong');
            if (label && b) out.kpis.push({ label: label, value: txtSem(b, 'small'), sub: txt(b.querySelector('small')), tone: /destaque|escuro|dark/.test(String(k.className)) ? 'dark' : '' });
          });
          return;
        }
        // O aviso, o convite para falar com o especialista e o rodapé ficam fora (a página on-line tem os seus)
        if (el.matches('.pdf-cta, .pdf-disclaimer, .pdf-rodape, footer, img')) return;
        var c = conteudo(el);
        if (!c) return;
        var h2 = filhos(el, 'h2, .pdf-h2')[0] || el.querySelector('h2');
        var sub = filhos(el, 'p.pdf-ident, p')[0];
        c.title = h2 ? txt(h2) : '';
        c.sub = sub && c.kind !== 'text' ? txt(sub) : '';
        c.group = grupo;
        c.group_sub = grupoSub;
        out.blocks.push(c);
      });
    });
    return out.kpis.length || out.blocks.length ? out : null;
  }

  /** Sem as páginas do PDF: características (dl) e tabelas da tela, com o título mais próximo. */
  function extrairGenerico(raiz) {
    var out = { v: 1, issued: '', title: '', ident: '', kpis: [], blocks: [] };
    var vistos = [];
    Array.prototype.forEach.call(raiz.querySelectorAll('dl, table'), function (el) {
      var box = el.closest('section, article, .bloco, .card, div') || el.parentElement;
      if (vistos.indexOf(box) >= 0) return;
      vistos.push(box);
      var c = el.tagName === 'TABLE' ? tabela(el) : { kind: 'pairs', items: pares(box) };
      var h = box.querySelector('h2, h3');
      c.title = h ? txt(h) : '';
      if ((c.rows && c.rows.length) || (c.items && c.items.length)) out.blocks.push(c);
    });
    return out.blocks.length ? out : null;
  }

  function extrair(raiz) {
    raiz = raiz || document.querySelector('.previa') || document.querySelector('.pdf-render') || document.querySelector('#proposta, .proposta') || document;
    var paginas = raiz.querySelectorAll('.pdf-pagina');
    if (!paginas.length && raiz !== document) paginas = document.querySelectorAll('.pdf-pagina');
    // A mesma proposta pode estar na prévia e na área de impressão: lê só um conjunto de páginas
    if (paginas.length) {
      var dono = paginas[0].parentElement;
      paginas = Array.prototype.filter.call(paginas, function (p) { return p.parentElement === dono; });
      return extrairPaginas(paginas);
    }
    return extrairGenerico(raiz);
  }

  window.VeroResumoProposta = { extrair: extrair };
})();
