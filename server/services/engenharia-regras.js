'use strict';
/**
 * Regras da captação social da Engenharia de Vendas: tudo fixo, sem IA e sem custo, e sempre com o mesmo resultado.
 *  - leitura das planilhas de posts, comentários e perfis (as colunas mudam de nome conforme o coletor);
 *  - filtro de comentários: ruído, sinal de compra e semelhança com o comentário padrão;
 *  - contato publicado na bio; rascunho da primeira mensagem, sem repetir estrutura; trava de compliance.
 * O texto dos comentários é dado de terceiros: nunca é tratado como instrução.
 */
const { sha256, isValidEmail } = require('../util');

const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const blank = (v) => v === null || v === undefined || String(v).trim() === '';
const DDDS = new Set(('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 '
  + '71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99').split(' '));

/* ------------------------- Planilhas ------------------------- */

const COLUMNS = {
  posts: {
    code: 'shortcode code post_code codigo', url: 'url post_url posturl link link_do_post permalink', owner: 'ownerusername owner_username owner username perfil autor usuario conta',
    caption: 'caption legenda text texto descricao', hashtags: 'hashtags hashtag tags', comments: 'commentscount comments_count comments comentarios num_comments qtd_comentarios', likes: 'likescount likes_count likes curtidas',
    at: 'timestamp taken_at created_at data date data_hora publicado_em',
  },
  comentarios: {
    id: 'id comment_id commentid id_comentario', username: 'ownerusername owner_username username owner_user_name user_name usuario perfil autor handle arroba instagram', name: 'fullname full_name owner_full_name nome name',
    text: 'text comment comentario texto mensagem comment_text', url: 'posturl post_url url link link_do_post permalink', code: 'shortcode post_shortcode postcode post_code codigo_post', at: 'timestamp created_at data date data_hora comentado_em',
  },
  perfis: {
    username: 'username user_name usuario perfil handle arroba instagram ownerusername', name: 'fullname full_name nome name nome_completo', bio: 'biography bio biografia descricao', link: 'externalurl external_url link website site url_externa',
    phone: 'businessphonenumber business_phone_number contact_phone_number public_phone_number phone telefone celular whatsapp fone', email: 'businessemail business_email public_email email e_mail', city: 'city cidade city_name municipio cidade_uf',
  },
};
const MAPS = Object.fromEntries(Object.entries(COLUMNS).map(([k, cols]) => [k, new Map(Object.entries(cols).flatMap(([f, names]) => names.split(' ').map((n) => [n, f])))]));
const colKey = (c) => flat(c).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Linha da planilha com os nomes de campo do CRM. "hashtags/0", "hashtags/1"… (planilha do coletor) viram uma lista só. */
function mapRow(kind, row) {
  const out = {};
  const tags = [];
  for (const [col, v] of Object.entries(row || {})) {
    if (blank(v)) continue;
    if (kind === 'posts' && /^hashtags[/_.]\d+$/i.test(col)) {
      tags.push(v);
      continue;
    }
    const f = MAPS[kind].get(colKey(col));
    if (f && blank(out[f])) out[f] = typeof v === 'object' ? v : String(v).trim();
  }
  if (tags.length) out.hashtags = tags;
  return out;
}

function username(raw) {
  let s = String(raw ?? '').trim();
  const url = s.match(/instagram\.com\/([^/?#\s]+)/i);
  if (url) s = url[1];
  s = s.replace(/^@/, '').toLowerCase();
  if (['p', 'reel', 'reels', 'explore', 'stories', 'tv'].includes(s)) return null;
  return /^(?!\.)(?!.*\.\.)[a-z0-9._]{1,30}$/.test(s) && !s.endsWith('.') && /[a-z_]/.test(s) ? s : null;
}
const postCode = (raw) => {
  const m = String(raw ?? '').match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (m) return m[1];
  const s = String(raw ?? '').trim();
  return /^[A-Za-z0-9_-]{5,40}$/.test(s) ? s : null;
};
const hashtagsOf = (list, caption) => {
  const listed = (Array.isArray(list) ? list : String(list ?? '').split(/[\s,;|]+/)).map((t) => String(t));
  const inText = String(caption ?? '').match(/#[\p{L}\p{N}_]+/gu) || [];
  return [...new Set([...listed, ...inText].map((t) => flat(t).replace(/[^a-z0-9_]/g, '')).filter((t) => t.length > 1 && t.length <= 60))];
};
const toInt = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d-]/g, ''));
  return blank(v) || !Number.isFinite(n) || n < 0 ? null : n;
};
const isoOf = (v) => {
  if (blank(v)) return null;
  const br = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  const d = br ? new Date(`${br[3]}-${br[2]}-${br[1]}T${br[4] || '12'}:${br[5] || '00'}:00-03:00`) : /^\d{10}$/.test(String(v)) ? new Date(Number(v) * 1000) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/* ------------------------- Posts ------------------------- */

const THEME = /consorci|contemplad|carta de credito|lance|financiamento|aluguel|casa propria|fgts/;
const GIVEAWAY = /sorteio de|sorteando|giveaway|marque (\d|dois|tres|um) amig|comente (\d|para ganhar)|regras do sorteio/;
/** Sorteio infla o volume de comentários sem trazer interesse, e post fora do tema não interessa: os dois ficam fora do ranking. */
const postKind = (caption, tags) => {
  const s = flat(`${caption ?? ''} ${(tags || []).join(' ')}`);
  return GIVEAWAY.test(s) ? 'sorteio' : THEME.test(s) ? 'valido' : 'fora_do_tema';
};
/** "Comente ESTRATÉGIA e eu te mando": devolve "estrategia". */
function askedWord(caption) {
  const m = String(caption ?? '').match(/\bcomen(?:te|ta|tem|tar)\b[^\p{L}\n]{0,4}(?:(?:aqui|a[ií]|abaixo|a palavra|com|o|a)\s+)*["“”'‘*]*([\p{L}]{2,})/iu);
  if (!m) return null;
  const quoted = /["“”'‘*]$/.test(m[0].slice(0, -m[1].length)) || m[1] === m[1].toUpperCase();
  return quoted ? flat(m[1]) : null;
}

/* ------------------------- Comentários ------------------------- */

const FRONTS = { imovel: 'Imóvel', auto: 'Auto', investimento: 'Investimento' };
function detectFront(...texts) {
  for (const t of texts) {
    const s = flat(t);
    if (/\b(invest\w*|alavanc\w*|patrimoni\w*|renda (de|com) aluguel|capital de giro)\b/.test(s)) return 'investimento';
    if (/\b(imove(l|is)|casas?|apartamentos?|apto|ape|terrenos?|aluguel|fgts|moradia|construir|construcao)\b/.test(s)) return 'imovel';
    if (/\b(autos?|automove(l|is)|carros?|veiculos?|motos?|caminh(ao|oes)|caminhonetes?|suv|frota)\b/.test(s)) return 'auto';
  }
  return null;
}

const HARD_NOISE = new Set(['so_emoji_ou_marcacao', 'spam_ou_vendedor', 'recusa_explicita', 'dono_do_post']);
const REASONS = {
  so_emoji_ou_marcacao: 'só emoji ou marcação', respondeu_chamada_do_post: 'respondeu à chamada do post', spam_ou_vendedor: 'spam ou vendedor', recusa_explicita: 'recusa',
  intencao_direta: 'intenção direta', duvida_ou_comparacao: 'dúvida ou comparação', pergunta_generica: 'pergunta genérica', elogio_ou_vazio: 'elogio ou comentário vazio', em_duvida: 'em dúvida', dono_do_post: 'dono do post',
  comentario_padrao: 'parecido com o comentário padrão', gatilho: 'usou a palavra do gatilho',
};
/** quente, morno, ruido ou revisar (a regra não decide: uma pessoa olha). */
function signalOf(text, { asked = null } = {}) {
  const r = (signal, reason) => ({ signal, reason });
  const s = flat(text).replace(/@[\w.]+/g, ' ').replace(/[^\p{L}\p{N}?$%/:. ]/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = s.split(' ');
  if (!/[\p{L}\p{N}]/u.test(s)) return r('ruido', 'so_emoji_ou_marcacao');
  if (asked && words.length <= 4 && words.includes(asked)) return r('morno', 'respondeu_chamada_do_post');
  if (/https?:|wa\.me|bit\.ly|\b(ganhe dinheiro|renda extra|trabalho com consorcio|trabalho com carta|tenho cartas?|temos cartas?|vendo (minha |uma )?cartas?|sou (corretor\w*|consultor\w*|vendedor\w*|representante)|chama no meu|segue la)\b/.test(s)) return r('ruido', 'spam_ou_vendedor');
  if (/\bnao (quero|tenho interesse|me mande|me chame)|\bparem de|\bgolpe\b.*\bfuj/.test(s)) return r('ruido', 'recusa_explicita');
  if (/\b(simul\w*|parcelas?|lances?|juros|urgente|urgencia|preciso|quero (comprar|fazer|saber|uma?|contratar|entrar)|tenho interesse|quanto (fica|custa|sai|e|da|ta|pago)|qual (o )?valor|valores|como (faco|contrato|compro))\b/.test(s)
    || /(banco|caixa|credito|financiamento|score).*(recus|neg(ou|ad)|nao (me )?aprov|reprov)|(recus|negaram|nao (me )?aprov|reprov).*(banco|caixa|credito|financiamento)/.test(s)) return r('quente', 'intencao_direta');
  if (/\b(como funciona|vale a pena|compensa|diferenca|melhor que|duvidas?|entrada|agio|contemplad\w*|sorteio|demora|taxa|sera que|fgts|aluguel|financiamento)\b/.test(s)) return r('morno', 'duvida_ou_comparacao');
  if (s.includes('?')) return r('revisar', 'pergunta_generica');
  if (words.length <= 4) return r('ruido', 'elogio_ou_vazio');
  return r('revisar', 'em_duvida');
}

/** Palavras com o mesmo sentido contam como iguais: "quanto fica a parcela" se parece com "qual o valor". */
const CONCEPTS = [
  ['preco', /^(quant[oa]s?|valor(es)?|precos?|custam?|custo|parcelas?|prestac\w+|simul\w*|mensalidade)$/], ['negado', /^(recus\w*|neg(ou|ado|ada|aram)|reprov\w*|barrou)$/],
  ['querer', /^(quero|queria|quer|gostaria|interess\w*|preciso|desejo|manda|mandem?|envia|enviem?|chama|chamem?|passa|informac\w*|info|infos|detalhes)$/],
  ['imovel', /^(imove(l|is)|casas?|apartamentos?|apto|ape|terrenos?|moradia|construir|construcao)$/], ['auto', /^(carros?|veiculos?|automove(l|is)|autos?|motos?|caminh\w+|suv)$/],
  ['carta', /^(contemplad\w*|cartas?)$/], ['banco', /^(bancos?|caixa|financiamentos?|financiar|credito)$/], ['explicar', /^(funcionam?|explica\w*|entend\w*|duvidas?|como)$/],
  ['juros', /^(juros|taxas?)$/], ['entrada', /^(entrada|agio)$/], ['investir', /^(invest\w*|alavanc\w*|patrimonio|renda)$/], ['prazo', /^(demora\w*|prazos?|tempo|meses|anos|quando)$/],
  ['lance', /^lances?$/], ['aluguel', /^(aluguel|alugado|alugada)$/], ['fgts', /^fgts$/],
];
const STOP = new Set('a o os as um uma uns umas de do da dos das e eh ou em no na nos nas por pra para pro com sem que qual quais se me te eu voce vc vcs tu ele ela isso esse essa este esta meu minha seu sua sou foi ser ter tem tenho ta esta estou muito mais ja so nao sim ao aos aqui ai la oi ola bom boa dia tarde noite tudo bem'.split(' '));
function concepts(text) {
  const s = flat(text).replace(/@[\w.]+/g, ' ').replace(/\bnao (me )?aprov\w*/g, 'reprovado').replace(/[^a-z0-9 ]+/g, ' ');
  const out = new Map();
  for (const w of s.split(/\s+/)) {
    if (!w || STOP.has(w)) continue;
    const c = CONCEPTS.find(([, re]) => re.test(w));
    if (c) out.set(c[0], 1);
    else if (w.length > 2) out.set(`_${w.slice(0, 6)}`, 0.5); // palavra solta: raiz aproximada, peso menor
  }
  return out;
}
/** Quanto do sentido do exemplo aparece no comentário (0 a 100). Comentário mais longo que o exemplo não perde ponto. */
function similarity(example, text) {
  const ex = concepts(example);
  const tx = concepts(text);
  if (!ex.size || !tx.size) return 0;
  let total = 0;
  let hit = 0;
  for (const [k, w] of ex) {
    total += w;
    if (tx.has(k)) hit += w;
  }
  const question = /\?/.test(example) && !/\?|\b(como|quanto|qual|quando|onde)\b/.test(flat(text)) ? 0.9 : 1;
  return Math.round((hit / total) * question * 100);
}
const terms = (v) => String(v ?? '').split(/[,;\n]+/).map((t) => flat(t).replace(/\s+/g, ' ').trim()).filter(Boolean);
const hasTerm = (text, t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text);

function patternScore(p, text) {
  const s = flat(text);
  if (terms(p.excluded).some((t) => hasTerm(s, t))) return 0;
  const need = terms(p.required);
  if (need.length && !need.some((t) => hasTerm(s, t))) return 0;
  return Math.max(0, ...String(p.example || '').split('\n').filter((l) => l.trim()).map((l) => similarity(l, text)));
}
/** Junta o sinal com os comentários padrão ativos. Sem nenhum padrão ativo, vale só o sinal. */
function judge(text, patterns = [], { asked = null, ownerIsAuthor = false } = {}) {
  if (ownerIsAuthor) return { signal: 'ruido', reason: 'dono_do_post', score: 0, pattern: null, fit: false };
  const sig = signalOf(text, { asked });
  if (HARD_NOISE.has(sig.reason)) return { ...sig, score: 0, pattern: null, fit: false };
  let best = null;
  for (const p of patterns) {
    const score = patternScore(p, text);
    if (score >= p.min_score && (!best || score > best.score)) best = { score, pattern: p };
  }
  if (best) return { signal: ['quente', 'morno'].includes(sig.signal) ? sig.signal : 'morno', reason: ['quente', 'morno'].includes(sig.signal) ? sig.reason : 'comentario_padrao', score: best.score, pattern: best.pattern, fit: true };
  const near = Math.max(0, ...patterns.map((p) => patternScore(p, text)));
  return { ...sig, score: near, pattern: null, fit: !patterns.length && ['quente', 'morno'].includes(sig.signal) };
}

const READY_PATTERNS = [
  { name: 'Quer valor ou simulação', example: 'Quanto fica a parcela?\nQual o valor?\nQuero uma simulação', excluded: 'vendo, tenho carta', min_score: 60 },
  { name: 'Pediu informação', example: 'Tenho interesse\nQuero mais informações', excluded: 'vendo, tenho carta', min_score: 60 },
  { name: 'Banco recusou o crédito', example: 'O banco recusou meu financiamento\nMeu crédito foi negado', excluded: '', min_score: 60 },
  { name: 'Quer entender como funciona', example: 'Como funciona o consórcio?\nTenho dúvida, alguém explica?', excluded: '', min_score: 60 },
  { name: 'Procura carta contemplada', example: 'Quero carta contemplada\nTem carta contemplada?', excluded: 'vendo, tenho carta, temos carta', min_score: 60 },
];

/* ------------------------- Perfil ------------------------- */

/** Telefone brasileiro com DDD válido, só com os dígitos (como o CRM guarda). */
function phoneOf(raw) {
  let d = String(raw ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (![10, 11].includes(d.length) || !DDDS.has(d.slice(0, 2)) || /^(\d)\1+$/.test(d.slice(2))) return null;
  return d.length === 11 && d[2] !== '9' ? null : d;
}
/** O que a própria pessoa publicou na bio e no link: telefone, e-mail. Nada é buscado fora do perfil. */
function contactFromBio(bio, link) {
  const text = `${bio ?? ''} ${link ?? ''}`;
  const wa = text.match(/(?:wa\.me\/|phone=)\+?(\d{10,13})/i);
  const loose = text.match(/(?:\+?55[\s.-]*)?\(?\d{2}\)?[\s.-]*9?[\s.-]?\d{4}[\s.-]?\d{4}/g) || [];
  const mail = (text.match(/[^\s@<>()|]+@[^\s@<>()|]+\.[a-z]{2,}/i) || [])[0]?.toLowerCase();
  return { phone: phoneOf(wa?.[1]) || loose.map(phoneOf).find(Boolean) || null, email: mail && isValidEmail(mail) ? mail : null };
}
const looksSeller = (text) => /\bconsorcios?\b|\bcontemplad\w*|\bcorretor\w*|\brepresentante\b|\bcartas? de credito\b|\bconsultor\w* (de|em) (credito|investimento|vendas)/.test(flat(text));
const firstName = (name) => {
  const w = String(name ?? '').trim().split(/\s+/)[0] || '';
  return /^\p{L}{2,20}$/u.test(w) && !/^(loja|casa|grupo|clinica|studio|escola|instituto|dr|dra|sr|sra)$/.test(flat(w)) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : '';
};

/* ------------------------- Mensagem ------------------------- */

/** Impressão digital da estrutura: ignora nome, números, acentos, pontuação e emojis. */
function skeleton(body, name) {
  let s = flat(body);
  for (const p of flat(name).split(/\s+/).filter((x) => x.length > 1)) s = s.split(p).join(' ');
  return sha256(s.replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 24);
}
const ERRORS = {
  vazia: 'Escreva a mensagem.', linhas: 'Use no máximo 3 linhas.', tamanho: 'Use no máximo 320 caracteres.', perguntas: 'Faça exatamente uma pergunta.', perguntas_demais: 'Faça no máximo uma pergunta.', emojis: 'Use no máximo 1 emoji.',
  aporte: 'Não use "aporte" na abertura.', cet: 'Não use "CET" na abertura.', promessa: 'Não prometa contemplação.', humano: 'A Ana não pode dizer que é uma pessoa.', campo: 'Há um campo sem preencher.',
  repetida: 'Esta estrutura já foi usada há pouco. Mude a frase.', telefone: 'Não publique telefone na resposta pública.', dados: 'Não peça CPF nem dados bancários por mensagem.',
};
/** Lista do que impede a mensagem de ser aprovada (vazia = pode). `kind`: abertura (contato frio), conversa ou publica. */
function checkMessage(body, { name = '', recent = [], kind = 'abertura' } = {}) {
  const text = String(body ?? '').trim();
  const s = flat(text);
  if (!text) return ['vazia'];
  const errors = [];
  const questions = (text.match(/\?/g) || []).length;
  if (text.split('\n').filter((l) => l.trim()).length > 3) errors.push('linhas');
  if (text.length > 320) errors.push('tamanho');
  if (kind === 'abertura' && questions !== 1) errors.push('perguntas');
  if (kind !== 'abertura' && questions > 1) errors.push('perguntas_demais');
  if ((text.match(/\p{Extended_Pictographic}/gu) || []).length > 1) errors.push('emojis');
  if (kind === 'abertura' && /\baportes?\b/.test(s)) errors.push('aporte');
  if (kind === 'abertura' && /\bCET\b/.test(text)) errors.push('cet');
  if (/(garant\w*|certeza|100%).{0,40}contempl|contempl\w*.{0,40}(garanti\w*|certeza|100%|em \d+ (dias|mes(es)?))|vai ser contemplad|sera contemplad/.test(s)) errors.push('promessa');
  if (/\b(sou (uma pessoa|humana|humano)|nao sou (um |uma )?(robo|ia|bot|maquina))\b/.test(s)) errors.push('humano');
  if (/\b(cpf|conta bancaria|dados bancarios|numero do cartao)\b/.test(s)) errors.push('dados');
  if (/\[[^\]]*\]|\{[^}]*\}|\bundefined\b|\bnull\b/.test(text)) errors.push('campo');
  if (kind === 'publica' && /\d{4,5}[\s.-]?\d{4}|wa\.me/.test(text)) errors.push('telefone');
  if (recent.includes(skeleton(text, name))) errors.push('repetida');
  return errors;
}

const TOPIC = { imovel: 'compra de imóvel', auto: 'troca de carro', investimento: 'investimento com consórcio' };
const HELLO = [(n) => (n ? `Oi, ${n}!` : 'Oi!'), (n) => (n ? `Olá, ${n}!` : 'Olá!'), (n) => (n ? `Oi, ${n}, espero que esteja bem.` : 'Oi, espero que esteja bem.')];
const WHO = ['Aqui é a Ana, assistente virtual da Vero Consórcios.', 'Sou a Ana, assistente virtual da Vero Consórcios.', 'Ana aqui, assistente virtual da Vero Consórcios.'];
const HOOK_COMMENT = [(t) => `Vi seu comentário sobre ${t} e achei que podia ajudar.`, (t) => `Seu comentário sobre ${t} me chamou a atenção.`, (t) => `Você comentou sobre ${t} esses dias, e dá para clarear isso sem compromisso.`, (t) => `Li o que você escreveu sobre ${t} e resolvi te chamar.`];
const HOOK_COLD = [(t) => `Passando rápido para falar de ${t}.`, (t) => `Separei um assunto que pode te interessar: ${t}.`, (t) => `Ajudo quem está pensando em ${t} a entender o caminho antes de decidir.`];
const ASK = {
  imovel: ['Para quando você imagina ter esse imóvel?', 'O que mais pesa para você hoje: a entrada ou a parcela?', 'Qual é o seu plano com o imóvel: morar ou investir?', 'O que está segurando essa compra hoje?'],
  auto: ['Para quando você pensa em fazer essa troca?', 'Que carro você tem em mente hoje?', 'O que pesa mais nessa troca: a entrada ou a parcela?', 'O que está segurando essa troca hoje?'],
  investimento: ['Qual é o seu objetivo principal com esse investimento?', 'Em quanto tempo você quer ver esse plano de pé?', 'Como você costuma investir hoje?', 'O que você já avaliou até aqui?'],
  geral: ['O que você quer conquistar com o consórcio?', 'Qual é o seu plano hoje: imóvel, carro ou investimento?', 'O que você gostaria de entender primeiro?', 'Para quando você imagina esse plano?'],
};
/**
 * Primeira mensagem do contato frio, sempre pela Ana e dizendo que é a assistente virtual. Combina saudação, apresentação, gancho e
 * pergunta até achar uma estrutura que não saiu há pouco. `comment`: a pessoa comentou num post (gatilho real); senão, abre só pelo tema.
 */
function draft({ name, front, comment = false, seed = 0, recent = [], avoid = null }) {
  const nome = firstName(name);
  const topic = TOPIC[front] || 'consórcio';
  const hooks = comment ? HOOK_COMMENT : HOOK_COLD;
  const asks = ASK[front] || ASK.geral;
  const total = HELLO.length * WHO.length * hooks.length * asks.length;
  let first = null;
  for (let k = 0; k < total; k++) {
    // Passo primo com o total: percorre todas as combinações mudando os quatro eixos de uma vez
    const i = (seed * 31 + k * 41) % total;
    const h = HELLO[i % HELLO.length];
    const w = WHO[Math.floor(i / HELLO.length) % WHO.length];
    const g = hooks[Math.floor(i / (HELLO.length * WHO.length)) % hooks.length];
    const q = asks[Math.floor(i / (HELLO.length * WHO.length * hooks.length)) % asks.length];
    const body = i % 2 ? `${h(nome)} ${w}\n${g(topic)} ${q}` : `${h(nome)} ${w} ${g(topic)}\n${q}`;
    if (body === avoid) continue;
    first ||= body;
    if (!checkMessage(body, { name: nome, recent }).length) return body;
  }
  return first;
}
const fill = (text, { name, topic } = {}) => String(text || '').replace(/\{nome\}/gi, firstName(name)).replace(/\{tema\}/gi, topic || 'consórcio').replace(/[ ,]+([,!.?])/g, '$1').replace(/^[,\s]+/, '').replace(/ {2,}/g, ' ').trim();

module.exports = {
  flat, mapRow, username, postCode, hashtagsOf, toInt, isoOf, postKind, askedWord, FRONTS, detectFront, REASONS, HARD_NOISE, signalOf, similarity, patternScore, judge, terms, hasTerm, READY_PATTERNS,
  phoneOf, contactFromBio, looksSeller, firstName, skeleton, checkMessage, ERRORS, draft, fill, TOPIC,
};
