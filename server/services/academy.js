'use strict';
/**
 * Vero Academy (plataforma de treinamentos) ligada ao CRM:
 *
 * - Menu Treinamentos: GET /api/academy/abrir abre o Academy numa nova guia, já logado com a conta do CRM
 *   (login único). Sem sessão no CRM, leva à tela inicial do site (LP de consórcios). O Academy só aceita
 *   entrar por aqui: quem tentar acessar por fora é mandado de volta para esta rota.
 * - Avisos: o Academy envia ao sino do CRM os avisos de cada pessoa (ex.: nova dúvida de colaborador para o
 *   líder), e o item Treinamentos mostra quantos ainda não foram vistos.
 * - Cadastro espelhado: cada pessoa entra no Academy com o perfil daqui (administrador, gestor → líder, demais →
 *   colaborador), a equipe, as equipes que lidera e o cargo. Ao salvar um usuário ou uma equipe, o CRM avisa o Academy
 *   na hora; desativar alguém (ou tirar o módulo Treinamentos) tranca o acesso lá. O Academy também confere a lista
 *   completa (GET /api/integracoes/academy/usuarios) a cada 6 horas.
 *
 * Configuração (Vercel › Settings › Environment Variables), nos dois projetos:
 *   ACADEMY_URL          endereço do Academy (ex.: https://academy.veroconsorciosbr.com.br)
 *   CRM_ACADEMY_SECRET   segredo compartilhado, o mesmo valor no CRM e no Academy (mínimo de 32 caracteres)
 *   ACADEMY_SEM_LOGIN_URL (opcional) para onde vai quem não está logado no CRM; padrão: /lp/ (LP de consórcios)
 */
const crypto = require('node:crypto');
const { HttpError, normalizeEmail, safeEqual, nowIso } = require('../util');

const TOKEN_SECONDS = 60;
const KIND = 'academy';
// Tipos de aviso do Academy → nível do sino do CRM
const LEVEL = { deadline_overdue: 'danger', deadline_near: 'warn', question_posted: 'warn', validation_pending: 'warn', access_pending: 'warn', request_received: 'warn', assessment_graded: 'ok', certificate_available: 'ok', submission_reviewed: 'ok', access_released: 'ok' };

function config(env = process.env) {
  const url = String(env.ACADEMY_URL || '').trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\/+$/, '');
  const secret = String(env.CRM_ACADEMY_SECRET || '').trim();
  if (!/^https?:\/\/[^\s/]+/.test(url) || secret.length < 32) return null;
  return { url, secret };
}

const enabled = () => !!config();

/** Uma chave por finalidade, derivada do segredo (a mesma derivação do Academy). */
const key = (secret, purpose) => crypto.createHmac('sha256', secret).update(`vero-academy:${purpose}`).digest();

/**
 * Equipe da pessoa e equipes que ela lidera. A Academy espelha: a mesma equipe existe lá (ligada pelo id daqui) e o
 * líder da equipe no CRM é líder dela na Academy (acompanha o progresso e as dúvidas do time).
 */
function links(db, user) {
  const team = user.team_id ? db.prepare('SELECT id, name FROM teams WHERE id = ?').get(user.team_id) : null;
  const leads = db.prepare('SELECT id, name FROM teams WHERE leader_id = ? ORDER BY name').all(user.id);
  return { team: team ? { id: String(team.id), name: team.name } : null, leads: leads.map((t) => ({ id: String(t.id), name: t.name })) };
}

/** Cadastro de uma pessoa como a Academy espelha (ativa = ativa no CRM e com o módulo Treinamentos). */
function person(db, u) {
  return {
    crm_user_id: String(u.id), email: normalizeEmail(u.email), name: u.name, role: u.role, job_title: u.job_title || null,
    ...links(db, u), active: !!u.active && require('../permissions').hasModule(u, 'treinamentos'),
  };
}

/** Token de login único: quem está logado no CRM, válido por 60 segundos e uma única vez (o Academy guarda o jti). */
function signToken(cfg, user, now = Date.now(), extra = {}) {
  const iat = Math.floor(now / 1000);
  const payload = {
    iss: 'vero-crm', aud: 'vero-academy', sub: String(user.id), email: normalizeEmail(user.email), name: user.name, role: user.role,
    job_title: user.job_title || null, ...extra, iat, exp: iat + TOKEN_SECONDS, jti: crypto.randomBytes(18).toString('base64url'),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', key(cfg.secret, 'sso')).update(body).digest('base64url')}`;
}

/** Caminho dentro do Academy (impede mandar a pessoa para outro site). */
function safePath(p) {
  const s = String(p || '');
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') && s.length <= 300 && !/[\r\n]/.test(s) ? s : '/';
}

function noLoginUrl(env = process.env) {
  return String(env.ACADEMY_SEM_LOGIN_URL || '').trim() || '/lp/';
}

/**
 * GET /api/academy/abrir[?destino=/caminho]: com sessão no CRM, segue para o Academy já logado;
 * sem sessão, vai para a LP de consórcios. Abrir pelo menu (sem destino) marca os avisos do Academy como vistos;
 * pelo sino, o próprio clique marca só aquele aviso.
 */
function open(db, req, res, query = {}) {
  const redirect = (location) => {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end();
  };
  const user = require('../auth').currentUser(db, req);
  if (!user) return redirect(noLoginUrl());
  const cfg = config();
  if (!cfg) return redirect('/#/treinamentos');
  // Senha provisória: troca primeiro no CRM (o Academy também recusaria a conta sem a troca)
  if (user.must_change_password) return redirect('/#/meu-cadastro');
  if (!require('../permissions').hasModule(user, 'treinamentos')) return redirect('/#/painel');
  if (!query.destino) db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND kind = ? AND read_at IS NULL').run(nowIso(), user.id, KIND);
  const token = signToken(cfg, user, Date.now(), links(db, user));
  return redirect(`${cfg.url}/api/auth/crm-sso?token=${encodeURIComponent(token)}&next=${encodeURIComponent(safePath(query.destino))}`);
}

/**
 * POST /api/integracoes/academy/notificacoes (chamada pelo Academy, servidor a servidor):
 * { source, items: [{ email, title, body, path, type }] } → avisos no sino do CRM de cada pessoa.
 */
function receiveNotifications(db, req, body = {}) {
  const cfg = config();
  if (!cfg) throw new HttpError(404, 'Integração com o Academy não configurada.');
  const expected = `Bearer ${key(cfg.secret, 'notify').toString('base64url')}`;
  if (!safeEqual(String(req.headers.authorization || ''), expected)) throw new HttpError(401, 'Credencial do Academy inválida.');
  const source = String(body.source || 'Academy').trim().slice(0, 60) || 'Academy';
  const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
  const notifications = require('./notifications');
  let delivered = 0;
  for (const it of items) {
    const email = normalizeEmail(it && it.email);
    const title = String((it && it.title) || '').trim();
    if (!email || !title) continue;
    const u = db.prepare('SELECT id FROM users WHERE lower(email) = ? AND active = 1').get(email);
    if (!u) continue;
    // O link abre o Academy no ponto do aviso (e marca o aviso como visto)
    const link = `/api/academy/abrir?destino=${encodeURIComponent(safePath(it.path))}`;
    delivered += notifications.notify(db, u.id, { kind: KIND, level: LEVEL[it.type] || 'info', title: `${source}: ${title}`, body: it.body ? String(it.body) : null, link });
  }
  return { delivered };
}

/** Avisos do Academy ainda não vistos (contador do item Treinamentos no menu). */
const USER_COLUMNS = 'id, name, email, role, team_id, active, modules, job_title';

/** Chave de quem chama (o Academy, servidor a servidor) para o cadastro espelhado. */
function checkSyncKey(cfg, req) {
  const expected = `Bearer ${key(cfg.secret, 'sync').toString('base64url')}`;
  if (!safeEqual(String(req.headers.authorization || ''), expected)) throw new HttpError(401, 'Credencial do Academy inválida.');
}

/** GET /api/integracoes/academy/usuarios (chamada pelo Academy): todas as pessoas, para a conferência periódica. */
function listPeople(db, req) {
  const cfg = config();
  if (!cfg) throw new HttpError(404, 'Integração com o Academy não configurada.');
  checkSyncKey(cfg, req);
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY id LIMIT 5000`).all();
  return { users: rows.map((u) => person(db, u)) };
}

/**
 * Avisa o Academy na hora quando alguém muda no CRM (perfil, equipe, liderança, cargo, desativação, módulo Treinamentos).
 * Se o Academy não responder, a conferência periódica dele acerta depois; o CRM segue normalmente.
 */
async function pushPeople(db, ids, fetchImpl = fetch) {
  const cfg = config();
  const unique = [...new Set(ids.map(Number).filter(Boolean))].slice(0, 500);
  if (!cfg || !unique.length) return null;
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id IN (${unique.map(() => '?').join(',')})`).all(...unique);
  try {
    const res = await fetchImpl(`${cfg.url}/api/integracoes/crm/usuarios`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key(cfg.secret, 'sync').toString('base64url')}` },
      body: JSON.stringify({ users: rows.map((u) => person(db, u)) }),
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) console.warn(`[academy] o Academy recusou a atualização de usuários (${res.status})`);
    return res.ok;
  } catch (err) {
    console.warn(`[academy] não foi possível avisar o Academy: ${err.message}`);
    return false;
  }
}

/** Equipe salva: avisa o líder anterior, o novo e os membros (nome da equipe e liderança). */
async function pushTeam(db, teamId, previousLeaderId) {
  if (!config()) return null;
  const t = db.prepare('SELECT leader_id FROM teams WHERE id = ?').get(teamId);
  const members = db.prepare('SELECT id FROM users WHERE team_id = ? LIMIT 400').all(teamId).map((r) => r.id);
  return pushPeople(db, [previousLeaderId, t && t.leader_id, ...members]);
}

function unreadCount(db, user) {
  if (!enabled()) return 0;
  return db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = ? AND read_at IS NULL').get(user.id, KIND).n;
}

module.exports = { config, enabled, signToken, safePath, open, receiveNotifications, unreadCount, listPeople, pushPeople, pushTeam, person, links, KIND };
