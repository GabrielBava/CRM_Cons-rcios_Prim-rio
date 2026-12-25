'use strict';
/**
 * Busca do Instagram 24 horas.
 *
 * Na Vercel não há processo fixo: com o CRM fechado, nada roda. O relógio fica no Supabase (extensões pg_cron e pg_net, sem custo) e chama
 * GET /api/rotinas/instagram a cada 5 minutos. Essa chamada faz só a busca, de propósito: um acesso comum à API também roda as outras
 * rotinas vencidas (avisos por WhatsApp, roleta de leads), e elas não devem disparar de madrugada.
 *
 * A chave da chamada é criada ao ligar, fica no agendamento do próprio banco e aqui só o hash.
 */
const { getSetting, setSetting } = require('../db');
const { badRequest, nowIso, randomToken, sha256 } = require('../util');

const KEY = 'instagram_relogio';
const JOB = 'crm_instagram_24h';
const CLEAN = `${JOB}_limpeza`;
const SILENCE = 20 * 60000; // sem sinal há mais tempo que isto, algo parou
const PATH = '/api/rotinas/instagram';

const load = (db) => getSetting(db, KEY) || {};

/** Nulo quando não se aplica: no servidor fixo, a busca já roda sozinha o tempo todo. */
function state(db) {
  if (!db.isPostgres) return null;
  const c = load(db);
  const seen = Date.parse(c.ultima || c.desde || 0);
  return { ligado: !!c.hash, ultima: c.ultima || null, parado: !!c.hash && Date.now() - seen > SILENCE };
}

/** Confere a chave da chamada e anota que o relógio deu sinal. */
function accept(db, key) {
  const c = load(db);
  if (!c.hash || !key || sha256(key) !== c.hash) return false;
  setSetting(db, KEY, { ...c, ultima: nowIso() });
  return true;
}

/** A chamada em SQL. O endereço e a chave só têm caracteres seguros (conferidos em `on`). */
const ping = (origin, key) => `SELECT net.http_get(url := '${origin}${PATH}', headers := '{"x-crm-rotina":"${key}"}'::jsonb, timeout_milliseconds := 30000)`;

function on(db, base) {
  if (!db.isPostgres) throw badRequest('Neste servidor a busca já roda sozinha o tempo todo.');
  let u = null;
  try {
    u = new URL(base);
  } catch { /* endereço inválido: avisa abaixo */ }
  if (u?.protocol !== 'https:' || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(u.origin)) throw badRequest('Abra o CRM pelo endereço publicado (https) para ligar a busca 24 horas.');
  const key = randomToken(24);
  try {
    const has = db.queryRaw("SELECT extname FROM pg_extension WHERE extname IN ('pg_cron', 'pg_net')").map((r) => r.extname);
    if (!has.includes('pg_cron')) db.execRaw('CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog');
    if (!has.includes('pg_net')) db.execRaw('CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions');
    db.execRaw(`SELECT cron.schedule('${JOB}', '*/5 * * * *', $job$${ping(u.origin, key)}$job$)`);
    // O pg_cron anota cada chamada e guarda para sempre: aqui ficam só os últimos 3 dias destas duas tarefas
    db.execRaw(`SELECT cron.schedule('${CLEAN}', '41 6 * * *', $job$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days' AND jobid IN (SELECT jobid FROM cron.job WHERE jobname IN ('${JOB}', '${CLEAN}'))$job$)`);
  } catch (e) {
    console.error('Falha ao ligar a busca 24 horas:', e.message);
    throw badRequest('O Supabase não deixou ligar a busca 24 horas. No painel dele, ative o pg_cron em Integrations › Cron e o pg_net em Database › Extensions, e tente de novo.');
  }
  setSetting(db, KEY, { hash: sha256(key), desde: nowIso() });
  // A primeira chamada sai já, para a tela confirmar que o caminho funciona
  db.execRaw(ping(u.origin, key));
}

function off(db) {
  if (!load(db).hash) return;
  setSetting(db, KEY, {}); // daqui em diante a chamada é recusada, mesmo se o agendamento continuar no Supabase
  try {
    db.execRaw(`SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('${JOB}', '${CLEAN}')`);
  } catch (e) {
    console.error('Falha ao tirar o agendamento da busca 24 horas:', e.message);
  }
}

module.exports = { state, accept, on, off };
