'use strict';
/**
 * Listagem de cards (Contemplada › Parceiros › tipo de página "Listagem"): páginas em que cada carta é um bloco (card),
 * e não uma linha de tabela (ex.: vitrines com "Crédito", "Entrada" e "Parcelas" dentro de cada bloco).
 *
 * 1. Apanhado geral: os cards da página, achados sozinhos (o bloco que se repete com valores em R$) ou pelo XPath
 *    informado (de um card, de algo dentro dele ou do bloco que reúne os cards), e o link de cada card.
 * 2. Apanhado de cada card: os campos são reconhecidos pelos nomes escritos no próprio card ("Crédito", "Valor de
 *    entrada", "Parcelas", "Prazo"…), sem um XPath por campo, e o valor riscado (preço antigo) não conta. O que vem sem
 *    nome é reconhecido pelo formato: "3 x R$ 2.897,00 + 76 x R$ 2.059,30", "R$ 15.000,00 + 59 x R$ 850,00",
 *    "Disponível", "Em negociação", "Bens móveis", "#ABC-0001" e o nome (ou o logo) da administradora.
 * 3. Página do card (opcional, no coletor): abre o link de cada card e completa o que faltou (readDetail).
 * Quando os cards são linhas de uma tabela, os nomes dos campos vêm do cabeçalho das colunas.
 */
const hx = require('./htmlxpath');
const scrape = require('./contemplated-scrape');
const terms = require('./contemplated-terms');

const { classes, units, isInside, sameKind, walkElements, fold, safeNodes, resolveUrl, baseOf, closest, DATA_URL, stepFor } = scrape._h;

const PAGE_KINDS = {
  tabela: 'Tabela (linhas e colunas)',
  listagem: 'Listagem (cards / blocos)',
};

/* ------------------------- Textos do card ------------------------- */

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head', 'select', 'option', 'textarea', 'iframe']);
// Elementos que não são um card (formatação de texto, campos, células)
const NOT_CARD = new Set(['br', 'hr', 'img', 'input', 'button', 'label', 'i', 'b', 'strong', 'em', 'small', 'sup', 'sub', 'u', 's', 'del', 'strike', 'mark',
  'abbr', 'code', 'font', 'td', 'th', 'thead', 'tbody', 'tfoot', 'col', 'colgroup', 'caption', 'picture', 'source', 'video', 'audio', 'canvas', 'map', 'meta', 'link']);
const STRIKE_CLASS = /(^|\s)(line-through|riscado|preco-antigo|preco_antigo|old-price|price-old|price--old|strike|strikethrough|de-por)(\s|$)/i;
const HIDE_CLASS = /(^|\s)(hidden|d-none|sr-only|visually-hidden|invisible|is-hidden)(\s|$)/i;
// "hidden md:block" (Tailwind) e "d-none d-md-block" (Bootstrap) aparecem na tela do computador
const SHOW_CLASS = /(^|\s)(?:sm|md|lg|xl|2xl):(?:block|flex|inline|inline-block|inline-flex|grid|table|contents)(\s|$)|(^|\s)d-(?:sm|md|lg|xl|xxl)-(?:block|flex|inline|inline-block|inline-flex|grid|table)(\s|$)/;

function isHidden(el) {
  const a = el.attrs || {};
  if ('hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style || '')) return true;
  const c = a.class || '';
  return HIDE_CLASS.test(c) && !SHOW_CLASS.test(c);
}
const isStrike = (el) => ['s', 'del', 'strike'].includes(el.tag) || STRIKE_CLASS.test(el.attrs?.class || '') || /line-through/i.test(el.attrs?.style || '');

/** Textos visíveis na ordem da página: { t, f (sem acento, minúsculo), el, strike, alt (texto da imagem), src }. */
function segmentsOf(root) {
  const out = [];
  const walk = (el, strike) => {
    for (const c of el.children || []) {
      if (c.type === 'text') {
        const t = hx.squash(c.text);
        if (t && /[\p{L}\p{N}$#%+]/u.test(t)) out.push({ t, f: fold(t), el: c.parent || el, strike });
        continue;
      }
      if (c.type !== 'element' || SKIP.has(c.tag) || isHidden(c)) continue;
      if (c.tag === 'img') {
        const alt = hx.squash(c.attrs.alt || c.attrs.title || '');
        out.push({ t: alt, f: fold(alt), el: c, alt: true, src: c.attrs.src || '' });
        continue;
      }
      walk(c, strike || isStrike(c));
    }
  };
  walk(root, false);
  return out;
}

/* ------------------------- Formatos ------------------------- */

const hasMoney = (t) => /R\$\s*-?\d/i.test(t) || /(^|[^\d.,])\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?![\d.,]|\s*%)/.test(t);
const COMBO = /(\d{1,4})\s*(?:x|×)\s*(?:de\s*)?(?:R\$\s*)?(\d[\d.,]*\d|\d)/gi;
const hasCombo = (t) => /\d{1,4}\s*(?:x|×)\s*(?:de\s*)?(?:R\$\s*)?\d/i.test(t);
/** Trecho das parcelas: do primeiro "N x valor" ao último ("3 x R$ 2.897,00 + 76 x R$ 2.059,30"). */
function comboText(t) {
  const all = [...String(t).matchAll(COMBO)];
  if (!all.length) return null;
  const a = all[0].index;
  const last = all[all.length - 1];
  const head = String(t).slice(a, last.index + last[0].length);
  return hx.squash(head.replace(/\s*\+\s*/g, ' + '));
}
/** Junta os pedaços do valor: "R$" + "40.000" + ",50" → "R$ 40.000,50". */
const joinTexts = (list) => list.reduce((acc, t) => (!acc ? t : /\d$/.test(acc) && /^[,.]\d/.test(t) ? acc + t : `${acc} ${t}`), '');
/** Primeiro valor em dinheiro do texto (sem percentuais e sem a quantidade de parcelas). strict: sem número solto. */
function firstMoney(t, strict = false) {
  const s = String(t || '');
  const pass = (re, ok = () => true) => {
    for (const m of s.matchAll(re)) {
      const after = s.slice(m.index + m[0].length);
      if (/^\s*%/.test(after) || /^\s*(?:x|×)(?![a-z])/i.test(after) || !ok(m[0])) continue;
      return hx.squash(m[0]).replace(/[.,]$/, '');
    }
    return null;
  };
  return pass(/R\$\s*-?\d[\d.,]*/gi) || pass(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?!\d)/g) || pass(/\d+,\d{2}(?!\d)/g)
    || (strict ? null : pass(/\d{3,}(?![\d.,])/g, (v) => Number(v) >= 100));
}
/** Valor em reais de um texto no formato brasileiro ("R$ 1.234,56" → 1234.56). */
function moneyValue(s) {
  const m = /-?\d[\d.,]*/.exec(String(s || '').replace(/R\$\s*/i, ''));
  if (!m) return null;
  let t = m[0].replace(/[.,]$/, '');
  const lc = t.lastIndexOf(',');
  const ld = t.lastIndexOf('.');
  if (lc > -1 && ld > -1) t = lc > ld ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (lc > -1) t = /,\d{3}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (ld > -1 && /\.\d{3}$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** Primeiro número inteiro curto fora dos valores em dinheiro (ex.: "84 meses" → "84"). */
function firstInt(t) {
  const s = String(t || '').replace(/R\$\s*-?\d[\d.,]*/gi, ' ').replace(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?/g, ' ').replace(/\d+,\d{2}/g, ' ');
  const m = /(?:^|[^\d])(\d{1,3})(?!\d)(?!\s*%)/.exec(s);
  return m ? m[1] : null;
}

/* ------------------------- Nomes dos campos ------------------------- */

// Nome do campo escrito no card (já sem acento e em minúsculas), na ordem de prioridade
const LABELS = [
  ['credito', /^(?:valor (?:do|de|da) )?(?:credito|carta(?: de credito)?|credito (?:disponivel|contemplado|liberado|da carta|total))$|^valor do bem$/],
  ['entrada', /^(?:valor (?:da|de|do) )?(?:entrada|agio)(?: (?:minima|total|a vista|sugerida))?$/],
  ['saldo', /^saldo(?: devedor| a pagar| restante| devedor atual)?$/],
  ['prazo', /^(?:prazo(?: restante| a pagar)?|parcelas (?:restantes|a pagar|a vencer)|meses restantes|n(?:o|º|°|r)?\.? ?(?:de )?parcelas|numero de parcelas|qtd\.? (?:de )?parcelas|quantidade de parcelas)$/],
  ['parcela', /^(?:valor (?:da|das|de) )?(?:parcela|parcelas|mensalidade|prestacao|prestacoes)(?: mensal| mensais| atual)?$/],
  ['administradora', /^(?:administradora|adm\.?|instituicao|banco)$/],
  ['segmento', /^(?:segmento|tipo(?: de bem| do bem)?|categoria|bem|produto)$/],
  ['status', /^(?:status|situacao|disponibilidade)$/],
  ['grupo', /^grupo$/],
  ['cota', /^cota$/],
  ['codigo', /^(?:codigo|cod\.?|id|anuncio|referencia|ref\.?)$/],
];
const NUMERIC = new Set(['credito', 'entrada', 'saldo', 'prazo', 'parcela', 'grupo', 'cota', 'codigo']);
const SEG_WORDS = /^(?:bens? )?(?:imove(?:l|is)|imobiliari[oa]s?|casas?|apartamentos?|terrenos?|veiculos?(?: leves| pesados)?|automove(?:l|is)|autos?|carros?|motos?|motocicletas?|caminhao|caminhoes|pesados?|leves?|move(?:l|is)|servicos?)$/;
const STATUS_WORDS = /^(?:disponivel|disponiveis|reservad[ao]s?|vendid[ao]s?|em negociacao|negociando|indisponivel|esgotad[ao]|bloquead[ao])$/;
const STATUS_IN = /\b(em negociacao|reservad[ao]|vendid[ao]|indisponivel)\b/;
const GENERIC_ALT = /^(?:logo(?:tipo|marca)?|imagem|image|img|foto|icone|icon|banner|thumb(?:nail)?|avatar|selo|badge|seta|check)\b/;
const bare = (f) => String(f || '').replace(/^[\s•·|*:-]+|[\s:–—|•·*.!-]+$/g, '');

/** Nome de campo no texto: { key } (só o nome) ou { key, value } ("Grupo 1234", "Crédito: R$ 100.000,00", "Anúncio 1001"). */
function labelOf(s) {
  if (!s || s.alt || s.strike || s.t.length > 70) return null;
  const f = bare(s.f);
  for (const [k, re] of LABELS) if (re.test(f)) return { key: k };
  const accept = (k, v) => (NUMERIC.has(k) ? /\d/.test(v) : k === 'segmento' ? SEG_WORDS.test(bare(fold(v))) : k === 'status' ? STATUS_WORDS.test(bare(fold(v))) : false);
  const colon = s.t.indexOf(':');
  if (colon > 0 && colon <= 32) {
    const lf = bare(fold(s.t.slice(0, colon)));
    const v = hx.squash(s.t.slice(colon + 1));
    if (v) for (const [k, re] of LABELS) if (re.test(lf) && (accept(k, v) || (!NUMERIC.has(k) && v.length <= 60))) return { key: k, value: v };
  }
  const w = s.t.split(' ');
  for (let n = Math.min(3, w.length - 1); n >= 1; n--) {
    const lf = bare(fold(w.slice(0, n).join(' ')).replace(/\s*(?:n[º°o]|#)$/, ''));
    const v = w.slice(n).join(' ').replace(/^(?:n[º°o]\.?|[#:º°.-])\s*/i, '').trim();
    if (!lf || !v) continue;
    for (const [k, re] of LABELS) if (re.test(lf) && accept(k, v)) return { key: k, value: v };
  }
  return null;
}

/** Valor do campo a partir dos textos que vêm depois do nome. Devolve { campo: texto } ou null. */
function pickValue(key, texts) {
  const joined = joinTexts(texts);
  if (!joined) return null;
  if (key === 'credito' || key === 'entrada' || key === 'saldo') {
    const m = firstMoney(joined);
    return m ? { [key]: m } : null;
  }
  if (key === 'parcela' || key === 'prazo') {
    if (hasCombo(joined)) return { parcelas: comboText(joined) };
    if (key === 'parcela') {
      const m = firstMoney(joined, true);
      if (m) return { parcela: m };
    }
    const n = firstInt(joined);
    return n ? { prazo: n } : null;
  }
  if (key === 'grupo' || key === 'cota' || key === 'codigo') {
    const m = /#?\s*([A-Za-z0-9][\w./-]*)/.exec(texts[0]);
    return m && /\d/.test(m[1]) ? { [key]: m[1].replace(/[.,]$/, '') } : null;
  }
  const t = hx.squash(texts[0]);
  if (!t || t.length > 80) return null;
  if (key === 'status') {
    const f = bare(fold(t));
    const m = STATUS_WORDS.test(f) ? t : (STATUS_IN.exec(f) || [])[1];
    return m ? { status: m } : null;
  }
  return { [key]: t };
}

/* ------------------------- Administradoras conhecidas ------------------------- */

// Nomes comuns no mercado de cartas contempladas (o coletor soma o cadastro de administradoras e a base de termos)
const KNOWN_ADMINS = ['Porto', 'Porto Seguro', 'Embracon', 'Itaú', 'Itaú Unibanco', 'Bradesco', 'Santander', 'Caixa', 'Banco do Brasil', 'BB', 'Rodobens', 'Magalu',
  'Magazine Luiza', 'HS', 'Remaza', 'Primo Rossi', 'Ademicon', 'Mapfre', 'Sicredi', 'Sicoob', 'Volkswagen', 'Honda', 'Yamaha', 'Chevrolet', 'Toyota', 'Canopus',
  'Servopa', 'Unicoob', 'Gazin', 'Âncora', 'Racon', 'Disal', 'Breitkopf', 'Randon', 'Conseg', 'Mycon', 'Unifisa', 'Savol', 'Zema', 'Bancorbrás', 'Stellantis',
  'Renault', 'Nissan', 'Hyundai', 'Scania', 'Volvo', 'Mercedes-Benz', 'Tradição', 'Multimarcas', 'Govesa', 'Banrisul', 'BRB', 'Agibank'];
const words = (t) => fold(t).replace(/[^a-z0-9]+/g, ' ').trim();

/** Contexto da leitura: os nomes de administradora reconhecidos (conhecidos + os informados pelo coletor). */
function context(extraAdmins = []) {
  const admins = new Set();
  for (const n of [...KNOWN_ADMINS, ...extraAdmins]) {
    if (!n) continue;
    for (const w of [words(n), words(terms.cleanAdminName(n))]) if (w.length >= 2) admins.add(w);
  }
  return { admins };
}
function isAdmin(t, ctx) {
  if (!t || t.length > 50) return false;
  return ctx.admins.has(words(t)) || ctx.admins.has(words(terms.cleanAdminName(t)));
}
/** Nome da administradora no nome do arquivo do logo ("…/logo-magalu.png" → "magalu"). */
function adminFromSrc(src, ctx) {
  const m = /([^/\\?#]+?)\.(?:png|jpe?g|svg|webp|gif|avif)(?:[?#].*)?$/i.exec(String(src || ''));
  if (!m) return null;
  const w = words(m[1]).split(' ').filter((x) => !/^(logo|logos|logotipo|marca|img|image|icon|icone|small|big|\d+|x\d+)$/.test(x)).join(' ');
  return w && ctx.admins.has(w) ? w : null;
}

/* ------------------------- Apanhado de cada card ------------------------- */

/** Cabeçalho da tabela da linha (card que é uma linha): coluna → campo pelo nome da coluna. */
function headerFields(tr) {
  const table = closest(tr, ['table']);
  if (!table) return null;
  const head = (safeNodes('.//thead//tr | .//tr[th]', table) || [])[0];
  if (!head || head === tr) return null;
  const cells = head.children.filter((c) => c.type === 'element' && (c.tag === 'th' || c.tag === 'td'));
  const map = cells.map((c) => {
    const t = hx.squash(hx.textOf(c));
    const l = t ? labelOf({ t, f: fold(t) }) : null;
    return l && !l.value ? l.key : null;
  });
  return map.some(Boolean) ? map : null;
}

/**
 * Campos do card pelos nomes escritos nele (e, sem nome, pelo formato). detail: página de uma carta só (sem o crédito
 * pelo maior valor). Devolve { raw, how } (how: campo → "nome" | "formato" | "maior valor" | "cabeçalho").
 */
function readCard(card, ctx, { detail = false } = {}) {
  const segs = segmentsOf(card);
  const raw = {};
  const how = {};
  const used = new Set();
  const lab = segs.map((s) => labelOf(s));
  const set = (vals, src, idx = []) => {
    if (!vals) return false;
    let any = false;
    for (const [k, v] of Object.entries(vals)) {
      if (v == null || v === '' || raw[k]) continue;
      // Parcelas juntas ("120 x R$ 1.500,00") valem como parcela e prazo: não sobrescrevem o que já veio
      if (k === 'parcelas' && raw.parcela && raw.prazo) continue;
      raw[k] = v;
      how[k] = src;
      any = true;
    }
    if (any) idx.forEach((j) => used.add(j));
    return any;
  };
  const textual = (j) => !segs[j].alt;

  // 0) Linha de tabela: o nome do campo vem do cabeçalho da coluna
  if (card.tag === 'tr') {
    const map = headerFields(card);
    if (map) {
      const cells = card.children.filter((c) => c.type === 'element' && (c.tag === 'td' || c.tag === 'th'));
      cells.forEach((cell, i) => {
        if (!map[i]) return;
        const idx = segs.map((s, j) => (isInside(s.el, cell) && textual(j) && !s.strike ? j : -1)).filter((j) => j >= 0);
        if (idx.length) set(pickValue(map[i], idx.map((j) => segs[j].t)), 'cabeçalho', idx);
      });
    }
  }

  // 1) Pelo nome do campo: o valor é o texto que vem depois dele, no mesmo bloco do campo, até o próximo nome
  const nextText = (i, dir) => {
    for (let j = i + dir; j >= 0 && j < segs.length; j += dir) if (textual(j)) return j;
    return -1;
  };
  segs.forEach((s, i) => {
    const l = lab[i];
    if (!l) return;
    if (l.value != null) {
      set(pickValue(l.key, [l.value]), 'nome', [i]);
      return;
    }
    if (raw[l.key] && l.key !== 'parcela' && l.key !== 'prazo') return;
    // Bloco do campo: o ancestral mais próximo do nome que tem outro texto
    let box = s.el;
    for (;;) {
      const a = nextText(i, 1);
      const b = nextText(i, -1);
      if ((a >= 0 && isInside(segs[a].el, box)) || (b >= 0 && isInside(segs[b].el, box))) break;
      if (box === card || !box.parent || box.parent.type !== 'element') break;
      box = box.parent;
    }
    const after = [];
    for (let j = i + 1; j < segs.length && isInside(segs[j].el, box); j++) {
      if (!textual(j)) continue;
      if (lab[j]) break;
      if (!segs[j].strike && !used.has(j)) after.push(j);
    }
    if (after.length && set(pickValue(l.key, after.map((j) => segs[j].t)), 'nome', after)) return;
    // Valor antes do nome ("R$ 100.000 · crédito")
    const before = nextText(i, -1);
    if (!after.length && before >= 0 && isInside(segs[before].el, box) && !lab[before] && !segs[before].strike && !used.has(before)) {
      if (set(pickValue(l.key, [segs[before].t]), 'nome', [before])) return;
    }
    // Fileira de nomes com a fileira de valores embaixo: o valor na mesma posição
    if (!after.length) {
      const names = segs.map((x, j) => (isInside(x.el, box) && textual(j) ? j : -1)).filter((j) => j >= 0);
      if (names.length >= 2 && names.every((j) => lab[j])) {
        let sib = null;
        const kids = box.parent ? box.parent.children.filter((c) => c.type === 'element') : [];
        sib = kids[kids.indexOf(box) + 1] || null;
        if (sib) {
          const vals = segs.map((x, j) => (isInside(x.el, sib) && textual(j) && !x.strike ? j : -1)).filter((j) => j >= 0);
          const at = vals[names.indexOf(i)];
          if (at != null && !lab[at] && !used.has(at)) set(pickValue(l.key, [segs[at].t]), 'nome', [at]);
        }
      }
    }
  });

  const free = (j) => textual(j) && !used.has(j) && !segs[j].strike && !lab[j];
  // 2) "R$ 15.000,00 + 59 x R$ 850,00": entrada + parcelas
  segs.forEach((s, j) => {
    if (!free(j)) return;
    const m = /^(R\$\s*\d[\d.,]*)\s*\+\s*(\d{1,4}\s*(?:x|×)\s*(?:de\s*)?(?:R\$\s*)?\d[\d.,]*)/i.exec(s.t);
    if (m) {
      set({ entrada: m[1], parcelas: comboText(m[2]) }, 'formato', [j]);
      return;
    }
    const p = /^\+\s*(\d{1,4}\s*(?:x|×)\s*(?:de\s*)?(?:R\$\s*)?\d[\d.,]*)/i.exec(s.t);
    const prev = nextText(j, -1);
    if (p && prev >= 0 && free(prev) && /^R\$\s*\d[\d.,]*$/i.test(segs[prev].t) && !hasCombo(segs[prev].t)) set({ entrada: segs[prev].t, parcelas: comboText(p[1]) }, 'formato', [prev, j]);
  });
  // 3) Parcelas sem nome ("120x R$ 1.500,00" ou "3 x R$ 2.897,00 + 76 x R$ 2.059,30", em um ou mais textos)
  if (!raw.parcelas && !raw.parcela) {
    for (let j = 0; j < segs.length; j++) {
      if (!free(j) || !hasCombo(segs[j].t)) continue;
      const idx = [j];
      for (let k = nextText(j, 1); k >= 0 && free(k) && /^\+/.test(segs[k].t) && hasCombo(segs[k].t); k = nextText(k, 1)) idx.push(k);
      if (set({ parcelas: comboText(idx.map((x) => segs[x].t).join(' ')) }, 'formato', idx)) break;
    }
  }
  // 4) Segmento, status, código e administradora pelo formato
  if (!raw.segmento) {
    const j = segs.findIndex((s, x) => (free(x) || s.alt) && s.f && SEG_WORDS.test(bare(s.f)));
    if (j >= 0) set({ segmento: segs[j].t }, 'formato', [j]);
  }
  if (!raw.status) {
    for (let j = 0; j < segs.length; j++) {
      if (!free(j) || segs[j].t.length > 80) continue;
      const f = bare(segs[j].f);
      const m = STATUS_WORDS.test(f) ? segs[j].t : (STATUS_IN.exec(f) || [])[1];
      if (m && set({ status: m }, 'formato', [j])) break;
    }
  }
  if (!raw.codigo) {
    const j = segs.findIndex((s, x) => free(x) && /^#\s*[A-Za-z0-9][\w.-]{2,}$/.test(s.t) && /\d/.test(s.t));
    if (j >= 0) set({ codigo: segs[j].t.replace(/^#\s*/, '') }, 'formato', [j]);
  }
  if (!raw.administradora) {
    let j = segs.findIndex((s, x) => free(x) && isAdmin(s.t, ctx));
    if (j < 0) j = segs.findIndex((s) => s.alt && isAdmin(s.t, ctx));
    if (j >= 0) set({ administradora: segs[j].t }, 'formato', [j]);
    else {
      const k = segs.findIndex((s) => s.alt && adminFromSrc(s.src, ctx));
      if (k >= 0) set({ administradora: adminFromSrc(segs[k].src, ctx) }, 'logo', []);
      else {
        // Logo com o nome (alt) que não é ícone, segmento ou status
        const a = segs.findIndex((s) => s.alt && s.t && s.t.length <= 40 && s.t.split(' ').length <= 4 && !GENERIC_ALT.test(s.f) && !SEG_WORDS.test(bare(s.f)) && !STATUS_WORDS.test(bare(s.f)) && !/\d/.test(s.t));
        if (a >= 0 && !detail) set({ administradora: segs[a].t }, 'logo', []);
      }
    }
  }
  // 5) Crédito sem nome: o maior valor em dinheiro do card (o crédito é sempre o maior)
  if (!raw.credito && !detail) {
    let best = null;
    segs.forEach((s, j) => {
      if (!free(j) || !hasMoney(s.t) || hasCombo(s.t)) return;
      const v = moneyValue(firstMoney(s.t));
      if (v != null && (!best || v > best.v)) best = { v, j, t: firstMoney(s.t) };
    });
    if (best) set({ credito: best.t }, 'maior valor', [best.j]);
  }
  return { raw, how };
}

/** Página de uma carta (aberta pelo link do card): os campos pelos nomes, no conteúdo principal da página. */
function readDetail(doc, ctx) {
  const root = (safeNodes('//main', doc) || [])[0] || (safeNodes('//*[@role="main"]', doc) || [])[0] || (safeNodes('//article', doc) || [])[0] || (safeNodes('//body', doc) || [])[0] || doc;
  return readCard(root, ctx, { detail: true }).raw;
}

/* ------------------------- Link de cada card ------------------------- */

const SOCIAL = /(^|\.)(wa\.me|whatsapp\.com|t\.me|telegram\.me|facebook\.com|fb\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|youtu\.be|tiktok\.com|google\.com)$/i;
const LINK_WORDS = /\b(ver|veja|detalhes?|saiba|mais|abrir|cota|carta|quero|comprar|reservar|oferta|anuncio|simular|interesse)\b/;
const noHash = (u) => String(u || '').replace(/#.*$/, '');

/** Links do card (o próprio card, o link em volta, os links e endereços data-* e onclick de dentro) com a nota de cada um. */
function linkOptions(card, base, pageUrl) {
  const out = [];
  const page = noHash(pageUrl);
  const add = (href, el, w) => {
    const raw = String(href ?? '').trim();
    if (!raw || /#$/.test(raw) || /^(mailto|tel|javascript):/i.test(raw)) return;
    const u = resolveUrl(raw, base);
    if (!u) return;
    let x;
    try {
      x = new URL(u);
    } catch {
      return;
    }
    if (SOCIAL.test(x.hostname)) return;
    // A própria página (âncora, favoritar); a rota depois do # (#/cota/123) vale
    if (noHash(u) === page && !/[/=]/.test(x.hash)) return;
    let score = w;
    if (LINK_WORDS.test(fold(`${hx.textOf(el)} ${el.attrs['aria-label'] || ''} ${el.attrs.title || ''}`))) score += 4;
    if (/\d/.test(x.pathname + x.search + x.hash)) score += 2;
    out.push({ url: u, score });
  };
  const scan = (x, w) => {
    if (x.tag === 'a' && x.attrs.href) add(x.attrs.href, x, w);
    for (const a of DATA_URL) if (x.attrs[a]) add(x.attrs[a], x, w);
    const oc = x.attrs.onclick;
    const m = oc && (/location(?:\.href)?\s*=\s*(['"])(.+?)\1/.exec(oc) || /location\.(?:assign|replace)\(\s*(['"])(.+?)\1/.exec(oc) || /window\.open\(\s*(['"])(.+?)\1/.exec(oc));
    if (m) add(m[2], x, w);
  };
  scan(card, 3);
  const up = closest(card, ['a']);
  if (up) scan(up, 3);
  walkElements(card, (x) => scan(x, 1));
  return out;
}

/** O link de cada card (null quando não tem): o mais provável de abrir a carta, sem os links repetidos em todos os cards. */
function cardLinks(nodes, doc, pageUrl) {
  const base = baseOf(doc, pageUrl || 'https://parceiro.exemplo/');
  const opts = nodes.map((c) => linkOptions(c, base, pageUrl || base));
  const freq = new Map();
  opts.forEach((list) => new Set(list.map((o) => o.url)).forEach((u) => freq.set(u, (freq.get(u) || 0) + 1)));
  const shared = (u) => nodes.length >= 3 && freq.get(u) > nodes.length / 2;
  return opts.map((list) => list.filter((o) => !shared(o.url)).sort((a, b) => b.score - a.score)[0]?.url || null);
}

/* ------------------------- Apanhado geral: os cards da página ------------------------- */

/** Quantos textos com valor em dinheiro cada elemento tem (contando os de dentro). */
function moneyCounts(doc) {
  const m = new Map();
  const walk = (el) => {
    let n = 0;
    for (const c of el.children || []) {
      if (c.type === 'text') {
        if (hasMoney(c.text)) n++;
      } else if (c.type === 'element' && !SKIP.has(c.tag)) n += walk(c);
    }
    m.set(el, n);
    return n;
  };
  walk(doc);
  return m;
}
const depthOf = (el) => {
  let d = 0;
  for (let x = el; x && x.parent; x = x.parent) d++;
  return d;
};

/** Blocos irmãos do mesmo tipo com valores em dinheiro (candidatos a cards): { parent, cards }. */
function cardGroups(doc, money, min) {
  const out = [];
  walkElements(doc, (p) => {
    if (SKIP.has(p.tag) || isHidden(p)) return;
    const kids = (p.children || []).filter((c) => c.type === 'element' && !SKIP.has(c.tag) && !NOT_CARD.has(c.tag));
    if (kids.length < 2) return;
    const groups = [];
    for (const c of kids) {
      const g = groups.find((x) => sameKind(x[0], c));
      if (g) g.push(c);
      else groups.push([c]);
    }
    for (const g of groups) {
      const cards = g.filter((c) => (money.get(c) || 0) >= min && !isHidden(c));
      if (cards.length >= 2 && cards.length >= g.length * 0.5) out.push({ parent: p, cards });
    }
  });
  return out;
}

const exactCls = (t) => `contains(concat(" ",normalize-space(@class)," ")," ${t} ")`;
const looseCls = (t) => `contains(@class,"${t}")`;
const okToken = (t) => t && !/["'\\[\]]/.test(t);
/** Id que não muda a cada acesso (sem os gerados pelo site: phx-F1a2b3c4d5…, uuid, números longos). */
function stableId(id) {
  if (!okToken(id) || /^(?:phx-|ember\d|react-|radix-|headlessui-|mui-|:r|__)/i.test(id) || /[0-9a-f]{8}-?[0-9a-f]{4}/i.test(id) || /\d{5,}/.test(id)) return false;
  return !(String(id).match(/[A-Za-z0-9]{8,}/g) || []).some((w) => /\d/.test(w) && /[A-Z]/.test(w) && /[a-z]/.test(w));
}

/** Caminho a partir do bloco com id fixo mais próximo (ou da raiz) até o pai dos cards. */
function structuralPath(parent, tail) {
  const steps = [];
  for (let x = parent; x && x.type === 'element'; x = x.parent) {
    if (x.attrs?.id && stableId(x.attrs.id) && x.tag !== 'html' && x.tag !== 'body') return `//*[@id="${x.attrs.id}"]${steps.length ? `/${steps.join('/')}` : ''}/${tail}`;
    steps.unshift(stepFor(x));
  }
  return `/${steps.join('/')}/${tail}`;
}

/** Desce do invólucro (um bloco só dentro, sem texto próprio) até o card de verdade. */
function tighten(el, money) {
  let x = el;
  for (let guard = 0; guard < 12; guard++) {
    const kids = (x.children || []).filter((c) => c.type === 'element' && !SKIP.has(c.tag) && !isHidden(c));
    const own = (x.children || []).some((c) => c.type === 'text' && hx.squash(c.text));
    if (own || kids.length !== 1 || NOT_CARD.has(kids[0].tag) || (money.get(kids[0]) || 0) < (money.get(x) || 0)) return x;
    x = kids[0];
  }
  return x;
}
/** Prefixo comum dos ids dos cards (ex.: quota-…), quando todos têm. */
function idPrefix(cards) {
  const ids = cards.map((c) => c.attrs?.id || '');
  if (ids.some((i) => !i || !okToken(i))) return null;
  let p = ids[0];
  for (const i of ids.slice(1)) while (p && !i.startsWith(p)) p = p.slice(0, -1);
  const m = /^(.*?[A-Za-z][-_:])/.exec(p);
  return m && m[1].length >= 3 && ids.every((i) => i.length > m[1].length) ? m[1] : null;
}

/**
 * XPath dos cards do grupo: pela classe (ou par de classes) que só os cards têm; sem classe que sirva, pelo caminho até
 * o bloco que reúne os cards. Devolve { path, nodes } com os cards (e os iguais em outros blocos da página).
 */
function pathFor(doc, group, money) {
  const cards = group.cards;
  const tag = cards[0].tag;
  let common = classes(cards[0]).filter(okToken);
  for (const c of cards.slice(1)) {
    const s = new Set(classes(c));
    common = common.filter((t) => s.has(t));
  }
  const sameTag = [];
  walkElements(doc, (x) => {
    if (x.tag === tag) sameTag.push(x);
  });
  const judge = (toks) => {
    const found = units(sameTag.filter((x) => {
      const s = new Set(classes(x));
      return toks.every((t) => s.has(t));
    }));
    if (!cards.every((c) => found.includes(c))) return null;
    return { toks, found, bad: found.filter((x) => !(money.get(x) >= 1)).length };
  };
  const better = (a, b) => !b || a.bad < b.bad || (a.bad === b.bad && (a.found.length < b.found.length || (a.found.length === b.found.length && a.toks.length < b.toks.length)));
  let best = null;
  for (const t of common) {
    const j = judge([t]);
    if (j && better(j, best)) best = j;
  }
  if (!best || best.bad) {
    const toks = common.slice(0, 16);
    for (let i = 0; i < toks.length; i++) {
      for (let k = i + 1; k < toks.length; k++) {
        const j = judge([toks[i], toks[k]]);
        if (j && better(j, best)) best = j;
      }
    }
  }
  const rows = tag === 'tr';
  // Ids com o mesmo começo (quota-01a2…, card_12…)
  const pre = !rows && idPrefix(cards);
  if (pre && (!best || best.bad)) {
    const path = `//${tag}[starts-with(@id,"${pre}")]`;
    const nodes = units(safeNodes(path, doc) || []);
    if (cards.every((c) => nodes.includes(c))) return { path, nodes };
  }
  if (best && !best.bad && !rows) {
    const loose = `//${tag}${best.toks.map((t) => `[${looseCls(t)}]`).join('')}`;
    const exact = `//${tag}${best.toks.map((t) => `[${exactCls(t)}]`).join('')}`;
    const ln = units(safeNodes(loose, doc) || []);
    const path = ln.length === best.found.length && best.found.every((x) => ln.includes(x)) ? loose : exact;
    return { path, nodes: units(safeNodes(path, doc) || []) };
  }
  const tail = rows ? 'tr[td]' : best && best.toks.length ? `${tag}${best.toks.map((t) => `[${exactCls(t)}]`).join('')}` : tag;
  const path = structuralPath(group.parent, tail);
  const nodes = units(safeNodes(path, doc) || []);
  return cards.every((c) => nodes.includes(c)) ? { path, nodes } : { path: structuralPath(group.parent, rows ? 'tr[td]' : tag), nodes: cards };
}

/** Nota dos candidatos: quantos cards e quantos campos cada um mostra (em até 5 cards). */
function rankGroups(groups, ctx) {
  for (const g of groups) {
    const sample = g.cards.slice(0, 5);
    const fields = sample.reduce((t, c) => t + Object.keys(readCard(c, ctx).raw).length, 0) / sample.length;
    g.fields = fields;
    g.score = g.cards.length * (1 + fields / 4);
    g.depth = depthOf(g.parent);
  }
  return groups.sort((a, b) => b.score - a.score || b.depth - a.depth);
}

/**
 * Os cards da página. itemPath (opcional): o XPath informado — de vários cards, de um card só, de algo dentro de um card
 * ou do bloco que reúne os cards; prevPath: o caminho da primeira página (na continuação). Devolve
 * { nodes, path, how ('anterior' | 'informado' | 'ajustado' | 'automatico'), notes, adjusted }.
 */
function findCards(doc, { itemPath = '', prevPath = null, ctx } = {}) {
  const notes = [];
  const money = moneyCounts(doc);
  const keep = (list) => list.filter((n) => (money.get(n) || 0) >= 1);
  if (prevPath) {
    const prev = keep(units(safeNodes(prevPath, doc) || []));
    if (prev.length) return { nodes: prev, path: prevPath, how: 'anterior', notes, adjusted: false };
  }
  let groups = cardGroups(doc, money, 2);
  if (!groups.length) groups = cardGroups(doc, money, 1).filter((g) => g.cards.length >= 3);
  rankGroups(groups, ctx);
  let given = null;
  if (String(itemPath || '').trim()) {
    try {
      given = units(hx.xpathNodes(itemPath, doc));
    } catch (e) {
      notes.push(`XPath do card: ${String(e.message).replace(/\.$/, '')}; o CRM procurou os cards sozinho.`);
      given = null;
    }
  }
  const adopt = (g0, how, note) => {
    const inner = g0.cards.map((c) => tighten(c, money));
    const g = inner.every((c) => c.tag === inner[0].tag) && inner.some((c, i) => c !== g0.cards[i]) ? { ...g0, cards: inner } : g0;
    const r = pathFor(doc, g, money);
    const nodes = keep(r.nodes);
    if (note) notes.push(note.replace('{n}', nodes.length));
    if (r.nodes.length > nodes.length) notes.push(`${r.nodes.length - nodes.length} bloco(s) sem valor em R$ ignorado(s).`);
    return { nodes, path: r.path, how, notes, adjusted: true };
  };
  if (given && given.length) {
    // Os cards achados que batem com o XPath informado
    for (const g of groups) {
      const inner = g.cards.map((c) => tighten(c, money));
      const cardOf = (u) => g.cards.findIndex((c, i) => isInside(u, c) || isInside(u, inner[i]));
      const at = given.map(cardOf);
      const hit = at.filter((i) => i >= 0).length;
      if (hit && hit >= given.length * 0.5) {
        const same = hit === given.length && given.length === g.cards.length && given.every((u, i) => u === g.cards[at[i]] || u === inner[at[i]]) && new Set(at).size === given.length;
        if (same) return { nodes: keep(given), path: itemPath.trim(), how: 'informado', notes, adjusted: false };
        const cardsThemselves = given.every((u, i) => at[i] < 0 || u === g.cards[at[i]] || u === inner[at[i]]);
        return adopt(g, 'ajustado', cardsThemselves
          ? (given.length === 1 ? 'O XPath apontava para um card só; a coleta usa os {n} cards da lista.' : 'O XPath achava só parte dos cards; a coleta usa os {n} cards da lista.')
          : 'O XPath apontava para um ponto dentro de cada card; a coleta usa os {n} cards inteiros (com todos os campos).');
      }
      // O XPath achava os invólucros dos cards (um card dentro de cada)
      const wrap = g.cards.map((c) => given.findIndex((u) => isInside(c, u)));
      if (wrap.every((i) => i >= 0) && new Set(wrap).size === given.length && given.length === g.cards.length) return { nodes: keep(given), path: itemPath.trim(), how: 'informado', notes, adjusted: false };
      if (given.some((u) => g.cards.every((c) => isInside(c, u)))) return adopt(g, 'ajustado', 'O XPath apontava para o bloco que reúne os cards; a coleta usa cada um dos {n} cards.');
    }
    const nodes = keep(given);
    if (nodes.length >= 2 || (nodes.length === 1 && !groups.length)) {
      if (given.length > nodes.length) notes.push(`${given.length - nodes.length} bloco(s) sem valor em R$ ignorado(s).`);
      if (nodes.length === 1) notes.push('Um card só nesta página.');
      return { nodes, path: itemPath.trim(), how: 'informado', notes, adjusted: false };
    }
  }
  if (given && !given.length) notes.push('O XPath do card não achou nada nesta página; o CRM procurou os cards sozinho.');
  else if (given) notes.push('O XPath do card não achou os cards (só blocos sem valor em R$); o CRM procurou os cards sozinho.');
  if (groups.length) return adopt(groups[0], 'automatico', `Cards achados sozinhos: {n} (o bloco que se repete com valores em R$).`);
  return { nodes: [], path: String(itemPath || '').trim(), how: 'automatico', notes: [...notes, 'Nenhum bloco com valores em R$ se repete nesta página.'], adjusted: false };
}

/* ------------------------- Leitura da listagem ------------------------- */

/**
 * Lê a página de listagem: os cards, o link de cada um e os campos pelos nomes. fields: os campos preenchidos na
 * configuração (caminho, expressão ou valor fixo) valem por cima do reconhecido. admins: nomes de administradora do
 * CRM (cadastro e base de termos). Devolve { nodes, plan, notes, adjusted, items, cards }.
 */
function readListing(doc, { itemPath = '', fields = {}, prevPlan = null, pageUrl = '', labels = {}, admins = [] } = {}) {
  const ctx = context(admins);
  const found = findCards(doc, { itemPath, prevPath: prevPlan?.item_path || null, ctx });
  const notes = found.notes.slice();
  const nodes = found.nodes;
  const conf = Object.fromEntries(Object.entries(fields || {}).filter(([, f]) => f && (f.path || f.value || f.term)));
  const plan = { kind: 'listagem', item_path: found.path, fields: scrape.planFields(doc, nodes, nodes, conf, labels, true, notes), page_values: prevPlan?.page_values || {} };
  let over = [];
  const termFound = {};
  try {
    over = Object.keys(conf).length ? scrape.readItems(doc, nodes, plan, conf, plan.page_values, termFound) : [];
  } catch {
    over = [];
  }
  const links = cardLinks(nodes, doc, pageUrl);
  const stats = {};
  // Como cada campo foi reconhecido nos cards (pelo nome, pelo formato, pelo logo…): o modo mais comum de cada um
  const hows = {};
  const order = Object.keys(labels).length ? Object.keys(labels) : null;
  const items = nodes.slice(0, 2000).map((card, i) => {
    const { raw, how } = readCard(card, ctx);
    if (!raw.link && links[i]) {
      raw.link = links[i];
      how.link = 'link';
    }
    for (const [k, v] of Object.entries(over[i] || {})) {
      if (!v) continue;
      raw[k] = v;
      how[k] = 'configuração';
    }
    const out = {};
    for (const k of order || Object.keys(raw)) if (raw[k]) out[k] = raw[k];
    Object.keys(out).forEach((k) => {
      stats[k] = (stats[k] || 0) + 1;
      const h = (hows[k] ||= {});
      h[how[k] || 'nome'] = (h[how[k] || 'nome'] || 0) + 1;
    });
    return out;
  });
  const howOf = Object.fromEntries(Object.entries(hows).map(([k, h]) => [k, Object.entries(h).sort((a, b) => b[1] - a[1])[0][0]]));
  return {
    nodes, plan, notes, adjusted: found.adjusted, items, term_found: termFound,
    cards: { count: nodes.length, path: found.path, how: found.how, links: items.filter((x) => x.link).length, fields: stats, field_how: howOf },
  };
}

module.exports = {
  PAGE_KINDS, KNOWN_ADMINS, readListing, readCard, readDetail, findCards, cardLinks, context, labelOf, comboText, hasCombo,
  // Para as tabelas (contemplated-tables.js)
  isAdmin, hasMoney, moneyValue, stableId, SEG_WORDS, STATUS_WORDS, SOCIAL, LINK_WORDS,
};
