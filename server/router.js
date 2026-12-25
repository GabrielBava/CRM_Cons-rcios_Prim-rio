'use strict';
/**
 * Roteador da API, independente do servidor HTTP. É usado pelo servidor Node (server/app.js)
 * e pela versão de teste que roda inteira no navegador (preview/).
 */
const { HttpError, toCSV } = require('./util');
const auth = require('./auth');
const contacts = require('./services/contacts');
const opps = require('./services/opportunities');
const activities = require('./services/activities');
const tasks = require('./services/tasks');
const clients = require('./services/clients');
const sims = require('./services/simulations');
const proposals = require('./services/proposals');
const dialer = require('./services/dialer');
const inbound = require('./services/inbound');
const integrations = require('./services/integrations');
const insights = require('./services/insights');
const people = require('./services/people');
const documents = require('./services/documents');
const reports = require('./services/reports');
const io = require('./services/importexport');
const admin = require('./services/admin');
const record = require('./services/record');
const finance = require('./services/finance');
const core = require('./core');
const perms = require('./permissions');
const catalog = require('./services/catalog');
const sales = require('./services/sales');
const goals = require('./services/goals');
const distribution = require('./services/distribution');
const trainings = require('./services/trainings');
const home = require('./services/home');
const pipeline = require('./services/pipeline');
const profile = require('./services/profile');
const notifications = require('./services/notifications');
const postsale = require('./services/postsale');
const treasury = require('./services/treasury');
const meetings = require('./services/meetings');
const contemp = require('./services/contemplated');
const contColl = require('./services/contemplated-collect');
const contBuy = require('./services/contemplated-buy');
const engenharia = require('./services/engenharia');
const engRadar = require('./services/engenharia-radar');
const engSocial = require('./services/engenharia-social');
const instagram = require('./services/instagram');
const blog = require('./services/blog');
const blogFeeds = require('./services/blog-feeds');
const academy = require('./services/academy');

function createRouter(db) {
  const routes = [];
  const waauto = require('./services/waautomation');
  const add = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:([a-z_]+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
    routes.push({ method, re, keys, handler, opts });
  };

  /* ---------- Público / sessão ---------- */
  add('GET', '/api/setup', () => ({ needs_setup: auth.needsSetup(db) }), { public: true });
  add('POST', '/api/setup', ({ req, res, body }) => auth.setup(db, req, res, body), { public: true });
  add('POST', '/api/login', ({ req, res, body }) => auth.login(db, req, res, body), { public: true });
  add('POST', '/api/logout', ({ req, res }) => auth.logout(db, req, res), { public: true });
  // Menu Treinamentos: abre o Vero Academy já logado (sem sessão no CRM, leva à LP de consórcios)
  add('GET', '/api/academy/abrir', ({ req, res, query }) => academy.open(db, req, res, query), { public: true });

  /* ---------- Integrações externas (autenticação por token da integração) ---------- */
  add('POST', '/api/integracoes/discadora/eventos', ({ req, body }) => {
    const integ = integrations.authenticate(db, 'discadora', req);
    return { resultados: dialer.ingest(db, integ, body) };
  }, { integration: true });
  add('GET', '/api/integracoes/simulador/contexto', ({ req, query }) => {
    integrations.authenticate(db, 'simulador', req);
    return sims.context(db, query.token);
  }, { integration: true });
  add('POST', '/api/integracoes/simulador/simulacoes', ({ req, body }) => {
    const integ = integrations.authenticate(db, 'simulador', req);
    return sims.receiveFromSimulator(db, integ, body);
  }, { integration: true });
  add('POST', '/api/integracoes/leads', ({ req, body }) => {
    const integ = integrations.authenticate(db, 'api_leads', req);
    return { resultados: inbound.receiveLeads(db, integ, body) };
  }, { integration: true });
  // Blog (veroconsorciosbr.com.br/blog): conteúdo publicado, capas, números por post e leads dos formulários
  add('GET', '/api/integracoes/blog/conteudo', ({ req, query }) => blog.content(db, integrations.authenticate(db, 'blog', req), query), { integration: true });
  add('GET', '/api/integracoes/blog/midia/:id', ({ req, params, res }) => {
    integrations.authenticate(db, 'blog', req);
    const m = blog.integrationMedia(db, params.id);
    res.writeHead(200, { 'Content-Type': m.mime, 'Content-Length': m.content.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', ETag: `"${m.sha}"` });
    res.end(m.content);
    return undefined;
  }, { integration: true });
  add('POST', '/api/integracoes/blog/sincronizar', async ({ req, body }) => {
    const out = blog.sync(db, integrations.authenticate(db, 'blog', req), body);
    // A sincronização roda em segundo plano no blog: aproveita para a coleta de Mercado e Parceiros, quando vence
    out.coleta = await blogFeeds.cronTick(db, { budgetMs: 25000 }).catch((e) => ({ error: e.message }));
    return out;
  }, { integration: true, bodyLimit: 8e6 });
  add('POST', '/api/integracoes/blog/leads', ({ req, body }) => ({ resultados: blog.receiveLeads(db, integrations.authenticate(db, 'blog', req), body) }), { integration: true });
  // Avisos do Vero Academy para o sino do CRM (autenticação pelo segredo compartilhado CRM_ACADEMY_SECRET)
  add('POST', '/api/integracoes/academy/notificacoes', ({ req, body }) => academy.receiveNotifications(db, req, body), { integration: true });
  add('GET', '/api/integracoes/academy/usuarios', ({ req }) => academy.listPeople(db, req), { integration: true });
  add('POST', '/api/integracoes/whatsapp/mensagens', ({ req, body }) => {
    const integ = integrations.authenticate(db, 'whatsapp', req);
    return { resultados: inbound.receiveMessages(db, integ, body) };
  }, { integration: true });

  /* ---------- Usuário ---------- */
  add('GET', '/api/me', ({ user }) => user);
  add('POST', '/api/me/senha', ({ req, user, body }) => auth.changePassword(db, req, user, body));
  add('GET', '/api/perfil', ({ user }) => profile.getProfile(db, user));
  add('PATCH', '/api/perfil', ({ user, body }) => (profile.saveProfile(db, user, body), profile.getProfile(db, user)));
  add('POST', '/api/perfil/foto', ({ user, body }) => profile.savePhoto(db, user, body), { bodyLimit: 1e6 });
  add('GET', '/api/notificacoes', ({ user, query }) => notifications.list(db, user, query));
  add('POST', '/api/notificacoes/lidas', ({ user, body }) => notifications.markRead(db, user, body));
  add('GET', '/api/meta', ({ user }) => admin.meta(db, user));
  add('GET', '/api/busca', ({ user, query }) => contacts.globalSearch(db, user, query.q));
  add('GET', '/api/dashboard', ({ user, query }) => reports.dashboard(db, user, query));
  add('GET', '/api/inicio', ({ user, query }) => home.home(db, user, query));

  /* ---------- Distribuição de prospects e leads ---------- */
  add('GET', '/api/distribuicao', ({ user, query }) => distribution.queue(db, user, query));
  add('POST', '/api/distribuicao', ({ user, body }) => distribution.distribute(db, user, body));
  add('PATCH', '/api/distribuicao/roleta', ({ user, body }) => (distribution.saveRoleta(db, user, body), { ok: true }));

  /* ---------- Administradoras e planos ---------- */
  add('GET', '/api/administradoras', ({ user }) => catalog.listAdministrators(db, user));
  add('POST', '/api/administradoras', ({ user, body }) => ({ id: catalog.saveAdministrator(db, user, body) }));
  add('POST', '/api/administradoras/:id/senha', ({ user, params }) => catalog.revealPortalPassword(db, user, params.id));
  // Documentos da administradora (contrato, termo, e-mail de remuneração): só o administrador
  add('GET', '/api/administradoras/:id/arquivos', ({ user, params }) => catalog.listAdministratorFiles(db, user, params.id));
  add('POST', '/api/administradoras/:id/arquivos', ({ user, params, body }) => ({ id: catalog.uploadAdministratorFile(db, user, params.id, body) }), { bodyLimit: 12e6 });
  add('GET', '/api/administradoras/arquivos/:fid', ({ user, params, res }) => {
    const f = catalog.getAdministratorFile(db, user, params.fid);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  add('POST', '/api/administradoras/arquivos/:fid/remover', ({ user, params }) => (catalog.removeAdministratorFile(db, user, params.fid), { ok: true }));
  add('GET', '/api/planos', ({ query }) => catalog.listPlans(db, query));
  // Simulador servido pelo CRM: administradoras e planos ativos (sessão do usuário logado)
  add('GET', '/api/simulador/planos', () => catalog.simulatorPlans(db));
  // Simulador de consórcio (Ferramentas › Consórcio): nome e contato do cliente escolhido para a simulação
  const fmtPhoneBR = (v) => {
    const d = String(v || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return String(v || '');
  };
  add('GET', '/api/simulador/cliente/:id', ({ user, params }) => {
    const c = core.loadContact(db, user, params.id);
    return {
      id: c.id, codigo: c.code, nome: c.name, telefone: fmtPhoneBR(c.whatsapp || c.phone1 || c.phone2), email: c.email || '',
      consultor: { nome: user.name, email: user.email, telefone: fmtPhoneBR(user.whatsapp || user.phone) },
      crm_url: `#/leads/${c.id}`,
    };
  });
  add('POST', '/api/planos', ({ user, body }) => ({ id: catalog.savePlan(db, user, body) }));
  add('GET', '/api/planos/:id/verificar-credito', ({ params, query }) => {
    const plan = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(params.id));
    return { error: catalog.creditError(plan, Number(query.valor)) };
  });

  /* ---------- Propostas: panorama, esteira e início pelo simulador ---------- */
  add('GET', '/api/propostas-panorama', ({ user, query }) => (perms.requireModule(user, 'propostas'), proposals.panorama(db, user, query)));
  add('POST', '/api/propostas/iniciar', ({ user, body }) => proposals.startProposal(db, user, body));
  add('POST', '/api/propostas/:id/resposta', ({ user, params, body }) => (proposals.registerResponse(db, user, params.id, body), { ok: true }));

  /* ---------- Financeiro da empresa (contas a pagar e a receber) ---------- */
  add('GET', '/api/financeiro/visao-geral', ({ user }) => treasury.overview(db, user));
  add('GET', '/api/financeiro/cadastros', ({ user, query }) => treasury.catalogs(db, user, { all: query.todos === '1' }));
  add('POST', '/api/financeiro/cadastros/:tipo', ({ user, params, body }) => treasury.saveCatalog(db, user, params.tipo, body));
  add('GET', '/api/financeiro/lancamentos', ({ user, query }) => treasury.listItems(db, user, query));
  add('GET', '/api/financeiro/competencia', ({ user, query }) => treasury.competence(db, user, query));
  add('POST', '/api/financeiro/titulos', ({ user, body }) => treasury.createTitle(db, user, body));
  add('GET', '/api/financeiro/titulos/:id', ({ user, params }) => treasury.getTitle(db, user, params.id));
  add('PATCH', '/api/financeiro/titulos/:id', ({ user, params, body }) => treasury.updateTitle(db, user, params.id, body));
  add('POST', '/api/financeiro/titulos/:id/cancelar', ({ user, params, body }) => treasury.cancelTitle(db, user, params.id, body));
  add('POST', '/api/financeiro/titulos/:id/observacoes', ({ user, params, body }) => treasury.addNote(db, user, params.id, body));
  add('POST', '/api/financeiro/titulos/:id/rateio', ({ user, params, body }) => treasury.saveAllocations(db, user, params.id, body));
  add('POST', '/api/financeiro/titulos/:id/arquivos', ({ user, params, body }) => treasury.uploadFile(db, user, params.id, body), { bodyLimit: 12e6 });
  add('GET', '/api/financeiro/arquivos/:id', ({ user, params, res }) => {
    const f = treasury.getFile(db, user, params.id);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  add('POST', '/api/financeiro/parcelas/:id/baixa', ({ user, params, body }) => treasury.settle(db, user, params.id, body), { bodyLimit: 12e6 });
  add('POST', '/api/financeiro/parcelas/:id/estorno', ({ user, params, body }) => treasury.reopen(db, user, params.id, body));
  add('PATCH', '/api/financeiro/parcelas/:id', ({ user, params, body }) => treasury.editInstallment(db, user, params.id, body));
  add('POST', '/api/financeiro/parcelas/:id/atraso', ({ user, params, body }) => treasury.lateReason(db, user, params.id, body));

  /* ---------- Pré-venda, vendas, comissões e cancelamentos ---------- */
  add('GET', '/api/pre-vendas', ({ user, query }) => (perms.requireModule(user, 'prevenda'), sales.listPreSales(db, user, query)));
  add('POST', '/api/pre-vendas', ({ user, body }) => sales.openPreSale(db, user, body));
  add('GET', '/api/pre-vendas/:id', ({ user, params, query }) => {
    const ps = sales.getPreSale(db, user, params.id);
    // O endereço da página do cliente é o mesmo desta aplicação (informado pela interface)
    const base = /^https?:\/\/[^\s#]+$/.test(query.base || '') ? query.base : '';
    const url = ps.link_token ? `${base}#/ficha/${ps.link_token}` : null;
    return { ...ps, link_url: url, message: url ? sales.presaleMessage(db, ps, url) : null };
  });
  add('POST', '/api/pre-vendas/:id/enviado', ({ user, params, body }) => (sales.markSent(db, user, params.id, body), { ok: true }));
  // Ficha por e-mail (modelo da Vero, remetente noreply@veroconsorciosbr.com.br): envia pelo SMTP ou devolve o e-mail pronto
  add('POST', '/api/pre-vendas/:id/enviar-email', async ({ user, params, body }) => {
    const ps = sales.getPreSale(db, user, params.id);
    const base = /^https?:\/\/[^\s#]+$/.test(body.base || '') ? body.base : '';
    if (!ps.link_token) throw new HttpError(409, 'O link de cadastro desta pré-venda não está ativo.');
    return sales.sendFichaEmail(db, user, ps.contact_id, `${base}#/ficha/${ps.link_token}`, { preSaleId: ps.id, logoUrl: body.logo_url });
  });
  add('POST', '/api/cadastros/:id/link-cliente/enviar-email', async ({ user, params, body }) => {
    const c = core.loadContact(db, user, params.id, { write: true });
    const link = record.activeClientLink(db, c.id);
    if (!link?.token) throw new HttpError(409, 'Gere o link de cadastro antes de enviar por e-mail.');
    const base = /^https?:\/\/[^\s#]+$/.test(body.base || '') ? body.base : '';
    return sales.sendFichaEmail(db, user, c.id, `${base}#/ficha/${link.token}`, { logoUrl: body.logo_url });
  });
  add('GET', '/api/cadastros/:id/link-cliente/mensagem', ({ user, params, query }) => {
    const c = core.loadContact(db, user, params.id);
    const link = record.activeClientLink(db, c.id);
    if (!link?.token) return { active: false };
    const base = /^https?:\/\/[^\s#]+$/.test(query.base || '') ? query.base : '';
    return { active: true, ...sales.presaleMessage(db, { contact_name: c.name, contact_email: c.email, contact_whatsapp: c.whatsapp, contact_phone: c.phone1, owner_id: c.owner_id }, `${base}#/ficha/${link.token}`) };
  });
  /* ---------- E-mail (SMTP) ---------- */
  add('GET', '/api/email/status', ({ user }) => require('./services/mailer').smtpStatus(db, user));
  add('PUT', '/api/email/config', ({ user, body }) => require('./services/mailer').saveSmtp(db, user, body));
  add('POST', '/api/email/teste', async ({ user, body }) => {
    if (user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador.');
    const mailer = require('./services/mailer');
    const mail = mailer.fichaEmail(db, { name: user.name, url: `${/^https?:\/\//.test(body.base || '') ? body.base : ''}#/`, consultant: user.name, logoUrl: body.logo_url });
    return mailer.sendMail(db, { to: body.to || user.email, subject: `[Teste] ${mail.subject}`, text: mail.text, html: mail.html });
  });
  add('POST', '/api/pre-vendas/:id/avancar', ({ user, params, body }) => sales.advancePreSale(db, user, params.id, body), { bodyLimit: 12e6 });
  add('POST', '/api/pre-vendas/:id/cotas', ({ user, params, body }) => sales.savePreSaleQuotas(db, user, params.id, body));
  add('POST', '/api/pre-vendas/:id/cancelar', ({ user, params, body }) => (sales.cancelPreSale(db, user, params.id, body), { ok: true }));
  add('GET', '/api/vendas', ({ user, query }) => (perms.requireModule(user, 'vendas'), sales.listSales(db, user, query)));
  add('GET', '/api/vendas/:id', ({ user, params }) => sales.getSale(db, user, params.id));
  add('POST', '/api/vendas/:id/alocacao', ({ user, params, body }) => sales.registerAllocation(db, user, params.id, body));
  add('POST', '/api/vendas/:id/confirmar', ({ user, params, body }) => sales.confirmSale(db, user, params.id, body), { bodyLimit: 12e6 });
  add('POST', '/api/vendas/:id/cancelar', ({ user, params, body }) => (sales.cancelPendingSale(db, user, params.id, body), { ok: true }));
  add('POST', '/api/vendas/:id/cancelamento', ({ user, params, body }) => sales.registerCancellation(db, user, params.id, body));
  add('GET', '/api/comissoes', ({ user, query }) => (perms.requireModule(user, 'comissoes'), sales.listCommissions(db, user, query)));
  add('POST', '/api/comissoes/pagar', ({ user, body }) => sales.payCommissions(db, user, body));
  add('GET', '/api/cancelamentos', ({ user, query }) => (perms.requireModule(user, 'comissoes'), sales.listCancellations(db, user, query)));
  add('GET', '/api/cancelamentos/indicadores', ({ user, query }) => (perms.requireModule(user, 'comissoes'), sales.cancellationIndicators(db, user, query)));
  add('POST', '/api/publico/ficha/concluir', ({ body }) => record.publicComplete(db, body.token, body.key, body.consents), { public: true });
  add('POST', '/api/publico/ficha/rascunho', ({ body }) => record.publicDraft(db, body.token, body), { public: true, bodyLimit: 2e5 });
  add('POST', '/api/publico/ficha/suporte', ({ body }) => record.publicSupport(db, body.token, body), { public: true });
  add('POST', '/api/publico/ficha/verificar', ({ body }) => record.publicVerify(db, body.token, body), { public: true });

  /* ---------- Metas ---------- */
  add('GET', '/api/metas', ({ user, query }) => goals.goalsBoard(db, user, query));
  add('POST', '/api/metas', ({ user, body }) => (goals.saveGoals(db, user, body), { ok: true }));
  add('POST', '/api/metas/copiar', ({ user, body }) => goals.copyGoals(db, user, body));

  /* ---------- Treinamentos ---------- */
  add('GET', '/api/treinamentos', ({ user }) => (perms.requireModule(user, 'treinamentos'), trainings.listTrainings(db, user)));
  add('POST', '/api/treinamentos', ({ user, body }) => ({ id: trainings.saveTraining(db, user, body) }), { bodyLimit: 22e6 });
  add('GET', '/api/treinamentos/acompanhamento', ({ user }) => trainings.tracking(db, user));
  add('GET', '/api/treinamentos/:id', ({ user, params }) => (perms.requireModule(user, 'treinamentos'), trainings.getTraining(db, user, params.id)));
  add('GET', '/api/treinamentos/:id/arquivo', ({ user, params, res }) => {
    const t = trainings.getFile(db, user, params.id);
    return sendBinary(res, t.file_name, t.file_mime, t.file);
  });
  add('POST', '/api/treinamentos/:id/concluir', ({ user, params, body }) => trainings.complete(db, user, params.id, body));

  /* ---------- Regras do funil ---------- */
  add('GET', '/api/funil/regras', () => ({ rules: Object.entries(pipeline.RULES).map(([key, r]) => ({ key, label: r.label, hint: r.hint })), stage_rules: pipeline.stageRules(db), sequential: require('./db').getSetting(db, 'funnel_sequential') !== false }));
  add('GET', '/api/oportunidades/:id/criterios', ({ user, params, query }) => {
    const o = opps.loadOpp(db, user, params.id);
    const c = db.prepare('SELECT * FROM contacts WHERE id = ?').get(o.contact_id);
    // stage_id: critérios de uma etapa específica (usado ao arrastar o cartão); sem ele, os da próxima etapa
    const next = query.stage_id ? db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(Number(query.stage_id)) : pipeline.nextStage(db, o);
    return { next_stage: next, criteria: next ? pipeline.evaluate(db, o, c, next) : [] };
  });

  /* ---------- Cadastros ---------- */
  add('GET', '/api/cadastros', ({ user, query }) => contacts.listContacts(db, user, query));
  add('POST', '/api/cadastros', ({ user, body }) => {
    // Indicação vinda da aba Recomendações: confere o acesso ao cadastro de origem antes de criar
    const ref = body.referral_id ? db.prepare('SELECT contact_id, lead_contact_id FROM referrals WHERE id = ? AND removed_at IS NULL').get(Number(body.referral_id)) : null;
    if (body.referral_id && !ref) throw require('./util').badRequest('Recomendação não encontrada.');
    if (ref) {
      core.loadContact(db, user, ref.contact_id);
      if (ref.lead_contact_id) throw require('./util').conflict('Esta indicação já foi cadastrada no CRM.');
      body.referred_by_id = ref.contact_id;
    }
    // Cadastro e vínculo com a recomendação na mesma transação
    const r = require('./db').tx(db, () => {
      const created = contacts.createContact(db, user, body);
      if (ref) require('./services/referrals').markRegistered(db, user, body.referral_id, created.id, body.referral_note);
      return created;
    });
    // Cadastrado sem responsável: a roleta distribui na hora (sem esperar a rotina de 15 minutos)
    const c = db.prepare('SELECT owner_id FROM contacts WHERE id = ?').get(r.id);
    if (c && !c.owner_id) require('./services/distribution').autoDistribute(db, r.id);
    return r;
  });
  add('POST', '/api/cadastros/verificar-duplicidade', ({ user, body }) => ({ duplicates: contacts.checkDuplicates(db, user, body, body.exclude_id ? Number(body.exclude_id) : undefined) }));
  add('GET', '/api/cadastros/:id', ({ user, params }) => contacts.getContact(db, user, params.id));
  add('PATCH', '/api/cadastros/:id', ({ user, params, body }) => contacts.updateContact(db, user, params.id, body));
  add('GET', '/api/cadastros/:id/historico', ({ user, params, query }) => activities.listActivities(db, user, { ...query, contact_id: params.id, limit: query.limit || 300 }));
  add('GET', '/api/cadastros/:id/auditoria', ({ user, params }) => contacts.contactAudit(db, user, params.id));
  add('POST', '/api/cadastros/:id/contatos', ({ user, params, body }) => ({ id: contacts.addCompanyContact(db, user, params.id, body) }));
  add('PATCH', '/api/contatos-empresa/:id', ({ user, params, body }) => contacts.updateCompanyContact(db, user, params.id, body));
  add('POST', '/api/cadastros/:id/consentimentos', ({ user, params, body }) => contacts.recordConsent(db, user, params.id, body));
  add('POST', '/api/cadastros/:id/solicitacoes', ({ user, params, body }) => ({ id: contacts.createDataRequest(db, user, params.id, body) }));
  add('PATCH', '/api/solicitacoes/:id', ({ user, params, body }) => (contacts.resolveDataRequest(db, user, params.id, body), { ok: true }));
  add('POST', '/api/cadastros/:id/anonimizar', ({ user, params, body }) => (contacts.anonymizeContact(db, user, params.id, body.reason), { ok: true }));
  add('POST', '/api/cadastros/:id/mesclar', ({ user, params, body }) => contacts.mergeContacts(db, user, params.id, body.source_id));
  add('POST', '/api/cadastros/:id/origens', ({ user, params, body }) => {
    const c = require('./core').loadContact(db, user, params.id, { write: true });
    const id = contacts.insertOrigin(db, user, c.id, body);
    require('./core').audit(db, user, 'contact', c.id, 'origem_adicionada', body, c.id);
    return { id };
  });

  /* ---------- Ficha: endereços, sócios, anexos, pré-venda, link do cliente, pós-venda ---------- */
  add('GET', '/api/cep/:cep', ({ params }) => record.lookupCep(params.cep));
  add('POST', '/api/cadastros/:id/enderecos', ({ user, params, body }) => ({ id: record.saveAddress(db, user, params.id, body) }));
  add('POST', '/api/enderecos/:id/remover', ({ user, params }) => (record.deleteAddress(db, user, params.id), { ok: true }));
  add('POST', '/api/cadastros/:id/socios', ({ user, params, body }) => ({ id: record.savePartner(db, user, params.id, body) }));
  add('POST', '/api/cadastros/:id/anexos', ({ user, params, body }) => ({ id: record.uploadAttachment(db, user, params.id, body) }), { bodyLimit: 12e6 });
  add('GET', '/api/cadastros/:id/anexos', ({ user, params }) => record.listAttachments(db, core.loadContact(db, user, params.id).id));
  add('GET', '/api/anexos/:id', ({ user, params, res }) => {
    const a = record.getAttachment(db, user, params.id);
    // PDF da proposta baixado pela equipe: fica no histórico da proposta (controle de PDFs enviados por fora)
    if (a.proposal_id && a.doc_type === 'proposta') {
      try {
        proposals.logPdf(db, user, a.proposal_id, { kind: 'download' });
      } catch (e) {
        console.error('Falha ao registrar o download do PDF da proposta:', e.message);
      }
    }
    return sendBinary(res, a.filename, a.mime, a.content);
  });
  add('PATCH', '/api/anexos/:id', ({ user, params, body }) => (record.reviewAttachment(db, user, params.id, body), { ok: true }));
  add('GET', '/api/cadastros/:id/checklist-venda', ({ user, params }) => record.saleChecklist(db, core.loadContact(db, user, params.id)));
  add('POST', '/api/cadastros/:id/link-cliente', ({ user, params }) => record.createClientLink(db, user, params.id));
  add('POST', '/api/cadastros/:id/link-cliente/revogar', ({ user, params, body }) => ({ revogados: record.revokeClientLinks(db, user, params.id, body) }));
  add('GET', '/api/cadastros/:id/link-cliente', ({ user, params }) => {
    const c = core.loadContact(db, user, params.id);
    return { active: record.activeClientLink(db, c.id), history: record.clientLinkHistory(db, c.id) };
  });
  add('POST', '/api/cadastros/:id/nps', ({ user, params, body }) => record.createNps(db, user, params.id, body));
  add('POST', '/api/nps/:id/cancelar', ({ user, params, body }) => (record.cancelNps(db, user, params.id, body), { ok: true }));
  add('POST', '/api/contratos/:id/estrategia-lance', ({ user, params, body }) => ({ ok: true, ...record.saveBidStrategy(db, user, params.id, body) }), { bodyLimit: 12e6 });
  add('POST', '/api/cadastros/:id/simulacao-rapida', ({ user, params, body }) => sims.registerQuick(db, user, { ...body, contact_id: params.id }));
  add('POST', '/api/cadastros/:id/simulador-proposta', ({ user, params, body }) => record.proposalSimulatorLink(db, user, params.id, body));
  // Simulador Vero (Ferramentas): a ponte do CRM manda o PDF gerado e o resumo da proposta, que entra em Propostas
  add('POST', '/api/simulador/cliente/:id/proposta', ({ user, params, body }) => proposals.fromToolPdf(db, user, params.id, body), { bodyLimit: 12e6 });
  add('GET', '/api/publico/nps', ({ query }) => record.publicNpsForm(db, query.token), { public: true });
  add('POST', '/api/publico/nps', ({ body }) => record.publicNpsSubmit(db, body.token, body), { public: true });

  /* ---------- Landing page e simulador (sem login; liberados para outros domínios via CORS) ---------- */
  const cors = (req, res) => {
    // LP_ALLOWED_ORIGINS (ex.: https://veroconsorcios.com.br) tem prioridade sobre a configuração; "*" aceita qualquer site
    const allowed = process.env.LP_ALLOWED_ORIGINS ? process.env.LP_ALLOWED_ORIGINS.split(',').map((x) => x.trim()) : require('./db').getSetting(db, 'lp_allowed_origins') || [];
    const origin = req.headers.origin;
    if (origin && (allowed.includes('*') || allowed.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', allowed.includes('*') ? '*' : origin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  };
  const preflight = ({ req, res }) => {
    cors(req, res);
    res.writeHead(204);
    res.end();
  };
  const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'local';
  add('OPTIONS', '/api/publico/lp/leads', preflight, { integration: true });
  add('POST', '/api/publico/lp/leads', ({ req, res, body }) => {
    cors(req, res);
    return require('./services/landing').receive(db, body, { ip: clientIp(req) });
  }, { integration: true, bodyLimit: 50e3 });
  // LPs e rastreio (líder e administrador): LPs cadastradas, padrão de UTM, desempenho e o arquivo da LP configurado
  const reqOrigin = (req) => `${String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket?.encrypted ? 'https' : 'http')}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  add('GET', '/api/lps', ({ user, req }) => require('./services/landing').overview(db, user, { origin: reqOrigin(req) }));
  add('PUT', '/api/lps', ({ user, body }) => ({ pages: require('./services/landing').saveLpPages(db, user, body.pages) }));
  add('GET', '/api/lps/desempenho', ({ user, query }) => require('./services/landing').performance(db, user, query));
  add('GET', '/api/lps/:slug/arquivo', ({ user, params, req, res }) => {
    const f = require('./services/landing').lpFile(db, user, params.slug, { origin: reqOrigin(req) });
    return sendBinary(res, f.filename, 'text/html; charset=utf-8', f.html);
  });
  add('OPTIONS', '/api/publico/simulador/proposta', preflight, { integration: true });
  add('POST', '/api/publico/simulador/proposta', ({ req, res, body }) => {
    cors(req, res);
    return proposals.receiveFromSimulator(db, body);
  }, { integration: true, bodyLimit: 12e6 });
  add('GET', '/api/pos-venda', ({ user, query }) => (perms.requireModule(user, 'posvenda'), postsale.overview(db, user, query)));
  add('GET', '/api/pos-venda/nps', ({ user, query }) => (perms.requireModule(user, 'posvenda'), postsale.npsBoard(db, user, query)));
  add('POST', '/api/pos-venda/nps/:id/tratativa', ({ user, params, body }) => (postsale.treatNps(db, user, params.id, body), { ok: true }));
  add('GET', '/api/pos-venda/lances', ({ user, query }) => (perms.requireModule(user, 'posvenda'), postsale.bidBoard(db, user, query)));
  add('GET', '/api/pos-venda/lances/:id/historico', ({ user, params }) => postsale.bidHistory(db, user, params.id));
  // Topo da tela (Funil, NPS, Estratégia de lance, Inadimplência e Indicações), inadimplência e indicações
  add('GET', '/api/pos-venda/resumo', ({ user, query }) => (perms.requireModule(user, 'posvenda'), postsale.dashboard(db, user, query)));
  add('GET', '/api/pos-venda/parcelas', ({ user, query }) => (perms.requireModule(user, 'posvenda'), require('./services/delinquency').board(db, user, query)));
  add('POST', '/api/pos-venda/parcelas/:id/acao', ({ user, params, body }) => require('./services/delinquency').action(db, user, params.id, body), { bodyLimit: 12e6 });
  add('GET', '/api/pos-venda/parcelas/:id/historico', ({ user, params }) => require('./services/delinquency').history(db, user, params.id));
  add('GET', '/api/pos-venda/indicacoes', ({ user, query }) => (perms.requireModule(user, 'posvenda'), require('./services/referral-collect').board(db, user, query)));
  add('POST', '/api/pos-venda/indicacoes/:id/link', ({ user, params, body }) => require('./services/referral-collect').createLink(db, user, params.id, body));
  add('POST', '/api/pos-venda/indicacoes/:id/status', ({ user, params, body }) => (require('./services/referral-collect').setStatus(db, user, params.id, body), { ok: true }));
  add('GET', '/api/publico/indicacoes', ({ query }) => require('./services/referral-collect').publicForm(db, query.token), { public: true });
  add('POST', '/api/publico/indicacoes', ({ body }) => require('./services/referral-collect').publicSubmit(db, body.token, body), { public: true });
  add('POST', '/api/pos-venda/:id/responsavel', ({ user, params, body }) => (postsale.setOwner(db, user, params.id, body), { ok: true }));
  add('POST', '/api/cadastros/:id/pos-venda', ({ user, params, body }) => (record.togglePostSale(db, user, params.id, body), { ok: true }));
  add('GET', '/api/publico/ficha', ({ query, req }) => record.publicForm(db, query.token, req.headers['x-ficha-key'] || query.key), { public: true });
  add('GET', '/api/publico/cep/:cep', ({ params, query, req }) => record.publicCep(db, query.token, params.cep, req.headers['x-ficha-key'] || query.key), { public: true });
  add('POST', '/api/publico/ficha', ({ body }) => record.publicSubmit(db, body.token, body), { public: true });
  add('POST', '/api/publico/ficha/anexo', ({ body }) => record.publicUpload(db, body.token, body), { public: true, bodyLimit: 12e6 });

  /* ---------- Financeiro ---------- */
  add('GET', '/api/financeiro', ({ user, query }) => finance.listEntries(db, user, query));
  add('POST', '/api/financeiro', ({ user, body }) => finance.createEntry(db, user, body));
  add('PATCH', '/api/financeiro/:id', ({ user, params, body }) => (finance.updateEntry(db, user, params.id, body), { ok: true }));
  add('POST', '/api/financeiro/pendencias', ({ user, body }) => ({ id: finance.saveIssue(db, user, body) }));
  add('GET', '/api/cadastros/:id/financeiro', ({ user, params }) => finance.contactFinance(db, user, params.id));
  add('POST', '/api/contratos/:id/gerar-parcelas', ({ user, params, body }) => finance.generateInstallments(db, user, params.id, body));

  /* ---------- Oportunidades e funil ---------- */
  add('GET', '/api/funil', ({ user, query }) => opps.board(db, user, query));
  add('GET', '/api/oportunidades', ({ user, query }) => opps.listOpportunities(db, user, query));
  add('POST', '/api/oportunidades', ({ user, body }) => opps.createOpportunity(db, user, body));
  add('GET', '/api/oportunidades/:id', ({ user, params }) => opps.getOpportunity(db, user, params.id));
  add('PATCH', '/api/oportunidades/:id', ({ user, params, body }) => opps.updateOpportunity(db, user, params.id, body));
  add('POST', '/api/oportunidades/lote', ({ user, body }) => opps.bulkAction(db, user, body));
  // "Ganho" (R1 agendada): o lead vai de Prospect, Lead, Tentativa ou Qualificação direto para a R1 (critérios das etapas puladas continuam valendo)
  add('POST', '/api/oportunidades/:id/etapa', ({ user, params, body }) => {
    const to = db.prepare('SELECT key FROM pipeline_stages WHERE id = ?').get(Number(body.stage_id));
    return opps.moveStage(db, user, params.id, body, { allowSkip: !!body.ganho && to?.key === 'r1' });
  });
  add('POST', '/api/oportunidades/:id/validar-estrategia', ({ user, params }) => (opps.validateStrategy(db, user, params.id), { ok: true }));
  // Qualificação vinda de fora (ex.: transcrição da R1): completa só os campos vazios
  add('POST', '/api/oportunidades/:id/qualificacao', ({ user, params, body }) => opps.fillQualification(db, user, params.id, body));
  add('PUT', '/api/oportunidades/:id/triagem', ({ user, params, body }) => opps.saveTriage(db, user, params.id, body));
  add('POST', '/api/oportunidades/:id/concluir-qualificacao', ({ user, params, body }) => opps.concludeQualification(db, user, params.id, body));
  add('GET', '/api/funil/perdidos', ({ user, query }) => opps.lostBoard(db, user, query));

  /* ---------- Produtos do lead (cross-sell/up-sell), diagnóstico financeiro e IA Vero ---------- */
  const referrals = require('./services/referrals');
  add('GET', '/api/cadastros/:id/recomendacoes', ({ user, params }) => referrals.listReferrals(db, user, params.id));
  add('PUT', '/api/cadastros/:id/recomendacoes', ({ user, params, body }) => referrals.saveReferrals(db, user, params.id, body));
  const leadProducts = require('./services/leadproducts');
  const diagnostics = require('./services/diagnostics');
  const assistant = require('./services/assistant');
  add('GET', '/api/cadastros/:id/produtos', ({ user, params }) => leadProducts.listProducts(db, user, params.id));
  add('POST', '/api/produtos-lead', ({ user, body }) => leadProducts.saveProduct(db, user, body));
  add('PATCH', '/api/produtos-lead/:id', ({ user, params, body }) => leadProducts.saveProduct(db, user, { ...body, id: params.id }));
  add('DELETE', '/api/produtos-lead/:id', ({ user, params }) => leadProducts.deleteProduct(db, user, params.id));
  add('GET', '/api/cadastros/:id/diagnostico', ({ user, params }) => diagnostics.forContact(db, user, params.id));
  add('POST', '/api/diagnosticos', ({ user, body }) => diagnostics.start(db, user, body));
  add('GET', '/api/diagnosticos/:id/dados', ({ user, params }) => diagnostics.forTool(db, user, params.id));
  add('PUT', '/api/diagnosticos/:id/dados', ({ user, params, body }) => diagnostics.saveFromTool(db, user, params.id, body), { bodyLimit: 5e6 });
  add('POST', '/api/diagnosticos/:id/concluir', ({ user, params }) => diagnostics.conclude(db, user, params.id));
  add('POST', '/api/diagnosticos/:id/proposta', ({ user, params, body }) => diagnostics.generateProposal(db, user, params.id, body));
  add('GET', '/api/ia/status', ({ user }) => assistant.status(db, user));
  add('PUT', '/api/ia/config', ({ user, body }) => assistant.saveConfig(db, user, body));
  add('GET', '/api/ia/modelos-gemini', ({ user }) => assistant.geminiModels(db, user));
  add('GET', '/api/ia/leads/:id', ({ user, params }) => assistant.insights(db, user, params.id));
  add('GET', '/api/ia/leads/:id/conversa', ({ user, params, query }) => assistant.history(db, user, params.id, query));
  add('POST', '/api/ia/leads/:id/conversa', ({ user, params, body }) => assistant.chat(db, user, params.id, body));
  add('POST', '/api/ia/avaliar', ({ user, body }) => assistant.rate(db, user, body));
  add('GET', '/api/ia/conhecimento', () => assistant.listKnowledge(db));
  add('POST', '/api/ia/conhecimento', ({ user, body }) => assistant.saveKnowledge(db, user, body));
  add('PATCH', '/api/ia/conhecimento/:id', ({ user, params, body }) => assistant.saveKnowledge(db, user, { ...body, id: params.id }));
  // Transcrição da R1: anexar, conferir os campos identificados e aplicar (só completa campos vazios)
  add('GET', '/api/r1/campos', () => require('./services/r1').templateFields(db));
  add('POST', '/api/oportunidades/:id/transcricoes', ({ user, params, body }) => require('./services/r1').attachTranscript(db, user, params.id, body), { bodyLimit: 4e6 });
  add('GET', '/api/oportunidades/:id/transcricoes/:tid', ({ user, params }) => require('./services/r1').getTranscript(db, user, params.id, params.tid));
  add('POST', '/api/oportunidades/:id/transcricoes/:tid/aplicar', ({ user, params }) => require('./services/r1').applyTranscript(db, user, params.id, params.tid));

  /* ---------- Atividades e tarefas ---------- */
  add('GET', '/api/atividades', ({ user, query }) => activities.listActivities(db, user, query));
  add('POST', '/api/atividades', ({ user, body }) => ({ id: activities.createActivity(db, user, body) }));
  // Central de agendas e tarefas: a fila do especialista (atrasadas primeiro) e as ações feitas por ela
  const central = require('./services/central');
  add('GET', '/api/central', ({ user, query, req }) => central.central(db, user, query, req));
  add('POST', '/api/central/whatsapp', ({ user, body }) => central.sendWhatsapp(db, user, body));
  add('POST', '/api/central/feito', ({ user, body }) => central.registerDone(db, user, body));
  add('GET', '/api/tarefas', ({ user, query }) => tasks.listTasks(db, user, query));
  add('POST', '/api/tarefas', ({ user, body }) => ({ id: tasks.createTask(db, user, body) }));
  add('PATCH', '/api/tarefas/:id', async ({ user, params, body }) => {
    tasks.updateTask(db, user, params.id, body);
    // Reagendou ou cancelou uma R1 sincronizada: o Google Agenda acompanha (e avisa o cliente)
    const google = body.due_at !== undefined || body.title !== undefined || body.action === 'cancelar' ? await meetings.syncTaskToGoogle(db, params.id) : null;
    return { ok: true, google };
  });
  add('PATCH', '/api/tarefas/:id/link', ({ user, params, body }) => meetings.setMeetingUrl(db, user, params.id, body));
  // Presença na R1 pelo Google Meet (a rotina confere a cada 5 minutos; o botão confere na hora)
  add('POST', '/api/tarefas/:id/presenca', ({ user, params }) => meetings.checkAttendance(db, params.id, user));

  /* ---------- R1 e Google Agenda ---------- */
  add('GET', '/api/r1/contexto', ({ user, query, req }) => meetings.r1Context(db, user, query.contact_id, req, query.kind));
  add('POST', '/api/r1/agendar', ({ user, body, req }) => meetings.scheduleR1(db, user, body, req));
  // R1 e R2: agendar (kind), concluir ou não compareceu, remarcar e confirmar presença
  add('POST', '/api/reunioes/agendar', ({ user, body, req }) => meetings.scheduleR1(db, user, body, req));
  add('POST', '/api/reunioes/:id/resultado', ({ user, params, body }) => meetings.meetingResult(db, user, params.id, body));
  add('POST', '/api/reunioes/:id/remarcar', ({ user, params, body, req }) => meetings.rescheduleMeeting(db, user, params.id, body, req));
  add('POST', '/api/reunioes/:id/confirmar', ({ user, params, body }) => meetings.confirmMeeting(db, user, params.id, body));
  add('GET', '/api/integracao', ({ user }) => require('./services/onboarding').status(db, user));
  add('POST', '/api/integracao/:step/concluir', ({ user, params }) => require('./services/onboarding').completeStep(db, user, params.step));
  add('GET', '/api/r1/modelo', ({ user, res, query }) => meetings.serveR1Model(db, user, res, query));
  add('GET', '/api/r1/modelo-config', ({ user }) => meetings.r1ModelConfig(db, user));
  add('PUT', '/api/r1/modelo-config', ({ user, body }) => meetings.saveR1ModelConfig(db, user, body), { bodyLimit: 4e6 });
  add('GET', '/api/google/status', ({ user, req }) => meetings.googleStatus(db, user, req));
  add('POST', '/api/google/conectar', ({ user, req, body }) => meetings.connectUrl(db, user, req, { popup: !!body?.popup }));
  add('POST', '/api/google/desconectar', ({ user }) => (meetings.disconnect(db, user), { ok: true }));
  add('PUT', '/api/google/config', ({ user, body, req }) => (meetings.saveGoogleConfig(db, user, body), meetings.googleStatus(db, user, req)));
  add('GET', '/api/google/retorno', ({ req, res, query }) => meetings.oauthCallback(db, req, res, query), { public: true });

  /* ---------- Simulações, propostas e contratos ---------- */
  add('GET', '/api/simulacoes', ({ user, query }) => sims.listSimulations(db, user, query));
  add('POST', '/api/simulacoes', ({ user, body }) => sims.createManual(db, user, body));
  add('POST', '/api/simulacoes/link', ({ user, body }) => sims.createLink(db, user, body));
  add('GET', '/api/simulacoes/:id', ({ user, params }) => sims.getSimulation(db, user, params.id));
  add('PATCH', '/api/simulacoes/:id', ({ user, params, body }) => (sims.updateManual(db, user, params.id, body), { ok: true }));
  add('GET', '/api/propostas', ({ user, query }) => proposals.listProposals(db, user, query));
  add('POST', '/api/propostas', ({ user, body }) => proposals.createProposal(db, user, body));
  add('GET', '/api/propostas/:id', ({ user, params }) => proposals.getProposal(db, user, params.id));
  add('PATCH', '/api/propostas/:id', ({ user, params, body }) => (proposals.updateProposal(db, user, params.id, body), { ok: true }));
  add('POST', '/api/propostas/:id/status', ({ user, params, body }) => (proposals.changeStatus(db, user, params.id, body), { ok: true }));
  // Link da proposta para o cliente (versão on-line rastreável) e modelos de mensagem do WhatsApp
  add('GET', '/api/propostas/:id/link', ({ user, params }) => proposals.linkDetails(db, user, params.id));
  add('POST', '/api/propostas/:id/link', ({ user, params, body }) => proposals.ensureLink(db, user, params.id, { renew: body.renew === true }));
  add('GET', '/api/propostas/:id/whatsapp', ({ user, params }) => proposals.whatsappTemplates(db, user, params.id));
  // PDF da proposta: "Gerar PDF" no CRM fica no histórico (quem gerou e quando)
  add('POST', '/api/propostas/:id/pdf', ({ user, params, body }) => proposals.logPdf(db, user, params.id, body));
  // Página da proposta para hospedar no site da Vero (ex.: veroconsorciosbr.com.br/proposta): arquivo único, já configurado
  add('GET', '/api/propostas-pagina/arquivo', ({ user, req, res }) => {
    const f = require('./services/proposalpage').siteFile(db, user, { origin: reqOrigin(req) });
    return sendBinary(res, f.filename, 'text/html; charset=utf-8', f.html);
  });
  /*
   * Página da proposta para o cliente (sem login, pelo token do link). Pode estar no próprio CRM (/proposta/<token>) ou no
   * site da Vero (endereço público configurado): o domínio do site é liberado para chamar estas rotas (CORS). As
   * chamadas são simples (sem cabeçalhos próprios), por isso não passam pela verificação de sessão do CRM.
   */
  const proposalCors = (req, res) => {
    const origin = req.headers.origin;
    if (!origin) return;
    const allowed = new Set();
    const allow = (u) => {
      try {
        const x = new URL(u);
        allowed.add(x.origin);
        const twin = x.hostname.startsWith('www.') ? x.hostname.slice(4) : `www.${x.hostname}`;
        allowed.add(`${x.protocol}//${twin}${x.port ? `:${x.port}` : ''}`);
      } catch {
        /* endereço inválido na configuração */
      }
    };
    allow(require('./db').getSetting(db, 'proposal_public_url'));
    const lpOrigins = process.env.LP_ALLOWED_ORIGINS ? process.env.LP_ALLOWED_ORIGINS.split(',').map((x) => x.trim()) : require('./db').getSetting(db, 'lp_allowed_origins') || [];
    for (const o of lpOrigins) if (o && o !== '*') allow(o);
    if (!allowed.has(origin)) return;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  };
  for (const pth of ['/api/publico/proposta', '/api/publico/proposta/evento', '/api/publico/proposta/avancar', '/api/publico/proposta/duvida']) {
    add('OPTIONS', pth, ({ req, res }) => {
      proposalCors(req, res);
      res.writeHead(204);
      res.end();
    }, { public: true, integration: true });
  }
  add('GET', '/api/publico/proposta', ({ req, res, query }) => (proposalCors(req, res), proposals.publicOpen(db, query.token, { team: query.equipe === '1', device: query.device, origin: reqOrigin(req) })), { public: true, integration: true });
  add('POST', '/api/publico/proposta/evento', ({ req, res, body }) => (proposalCors(req, res), proposals.publicEvent(db, body.token, body)), { public: true, integration: true, bodyLimit: 20e3 });
  add('POST', '/api/publico/proposta/avancar', ({ req, res, body }) => (proposalCors(req, res), proposals.publicAdvance(db, body.token, body, { origin: reqOrigin(req) })), { public: true, integration: true, bodyLimit: 20e3 });
  add('POST', '/api/publico/proposta/duvida', ({ req, res, body }) => (proposalCors(req, res), proposals.publicQuestion(db, body.token, body)), { public: true, integration: true, bodyLimit: 20e3 });
  add('POST', '/api/propostas/:id/nova-versao', ({ user, params, body }) => proposals.newVersion(db, user, params.id, body));
  /* ---------- Contemplada: estoque de cartas, junção, ranking, comunidade, parceiros (coleta) e compras ---------- */
  add('GET', '/api/contempladas', ({ user, query }) => contemp.list(db, user, query));
  add('POST', '/api/contempladas', ({ user, body }) => contemp.createLetter(db, user, body));
  add('GET', '/api/contempladas/config', ({ user }) => contemp.uiConfig(db, user));
  add('PUT', '/api/contempladas/config', ({ user, body }) => contemp.saveConfig(db, user, body));
  add('GET', '/api/contempladas/destaques', ({ user, query }) => contemp.highlights(db, user, query));
  add('GET', '/api/contempladas/ranking', ({ user, query }) => contemp.ranking(db, user, query));
  add('POST', '/api/contempladas/juncao', ({ user, body }) => contemp.combine(db, user, body));
  add('POST', '/api/contempladas/juncao/automatica', ({ user, body }) => contemp.autoCombine(db, user, body));
  add('POST', '/api/contempladas/sugestoes', ({ user, body }) => contemp.suggest(db, user, body));
  add('POST', '/api/contempladas/proposta', ({ user, body }) => contemp.toProposal(db, user, body));
  add('POST', '/api/contempladas/comunidade/texto', ({ user, body }) => contemp.communityText(db, user, body));
  add('POST', '/api/contempladas/comunidade/enviar', ({ user, body }) => contemp.sendCommunity(db, user, body));
  add('GET', '/api/contempladas/comunidade/grupos', ({ user, query }) => contemp.communityGroups(db, user, query.instancia));
  add('POST', '/api/contempladas/comunidade/convite', ({ user, body }) => contemp.communityFromLink(db, user, body));
  add('GET', '/api/contempladas/parceiros', ({ user }) => contColl.overview(db, user));
  add('POST', '/api/contempladas/parceiros', ({ user, body }) => contColl.savePartner(db, user, null, body));
  add('POST', '/api/contempladas/parceiros/testar-acesso', ({ user, body }) => contColl.testAccess(db, user, body));
  add('PATCH', '/api/contempladas/parceiros/:id', ({ user, params, body }) => contColl.savePartner(db, user, params.id, body));
  add('DELETE', '/api/contempladas/parceiros/:id', ({ user, params }) => contColl.removePartner(db, user, params.id));
  // Configuração de coleta: o HTML da página pode vir anexado (até 3 MB, dentro do limite de 4,5 MB da Vercel)
  add('POST', '/api/contempladas/parceiros/:id/fontes', ({ user, params, body }) => contColl.saveSource(db, user, params.id, null, body), { bodyLimit: 4.4e6 });
  add('POST', '/api/contempladas/fontes/testar', ({ user, body }) => contColl.testSource(db, user, body), { bodyLimit: 4.4e6 });
  add('POST', '/api/contempladas/fontes/reconhecer', ({ user, body }) => contColl.recognizeSource(db, user, body), { bodyLimit: 4.4e6 });
  add('PATCH', '/api/contempladas/fontes/:id', ({ user, params, body }) => contColl.saveSource(db, user, null, params.id, body), { bodyLimit: 4.4e6 });
  add('DELETE', '/api/contempladas/fontes/:id', ({ user, params }) => contColl.removeSource(db, user, params.id));
  add('POST', '/api/contempladas/fontes/:id/ativar', ({ user, params }) => contColl.activateSource(db, user, params.id));
  add('POST', '/api/contempladas/fontes/:id/coletar', ({ user, params }) => contColl.collectNow(db, user, { sourceId: params.id }));
  add('POST', '/api/contempladas/coletar', ({ user, body }) => (body.continuar ? contColl.continueNow(db, user) : contColl.collectNow(db, user)));
  add('GET', '/api/contempladas/coletas', ({ user, query }) => contColl.listRuns(db, user, query));
  add('GET', '/api/contempladas/termos', ({ user }) => contColl.termsOverview(db, user));
  add('POST', '/api/contempladas/termos', ({ user, body }) => contColl.saveTerm(db, user, null, body));
  add('POST', '/api/contempladas/termos/aplicar', ({ user }) => contColl.applyTermsNow(db, user));
  add('PATCH', '/api/contempladas/termos/:id', ({ user, params, body }) => contColl.saveTerm(db, user, params.id, body));
  add('DELETE', '/api/contempladas/termos/:id', ({ user, params }) => contColl.removeTerm(db, user, params.id));
  add('GET', '/api/contempladas/compras', ({ user, query }) => contBuy.list(db, user, query));
  add('POST', '/api/contempladas/compras', ({ user, body }) => contBuy.create(db, user, body), { bodyLimit: 4.4e6 });
  add('POST', '/api/contempladas/compras/aviso-teste', ({ user, body }) => contBuy.noticeTest(db, user, body));
  add('GET', '/api/contempladas/compras/:id', ({ user, params, req }) => contBuy.get(db, user, params.id, { req }));
  add('PATCH', '/api/contempladas/compras/:id', ({ user, params, body }) => contBuy.update(db, user, params.id, body), { bodyLimit: 4.4e6 });
  add('POST', '/api/contempladas/compras/:id/etapa', ({ user, params, body }) => contBuy.setStage(db, user, params.id, body));
  add('POST', '/api/contempladas/compras/:id/decisao', ({ user, params, body }) => contBuy.decide(db, user, params.id, body));
  add('POST', '/api/contempladas/compras/:id/link', ({ user, params, body, req }) => contBuy.ensureLink(db, user, params.id, { renew: !!body.renovar, req }));
  add('GET', '/api/contempladas/compras/:id/extrato', ({ user, params, res }) => {
    const f = contBuy.extractFile(db, user, params.id);
    return sendBinary(res, f.name, f.mime, f.buffer);
  });
  add('POST', '/api/contempladas/extrato', ({ user, body }) => contBuy.readExtract(db, user, body), { bodyLimit: 4.4e6 });
  add('GET', '/api/contempladas/:id', ({ user, params, query }) => contemp.getLetter(db, user, params.id, query));
  add('PATCH', '/api/contempladas/:id', ({ user, params, body }) => contemp.updateLetter(db, user, params.id, body));
  // LP de compra (outro domínio, via CORS), aprovação pelo e-mail e proposta de compra (páginas do próprio CRM)
  add('OPTIONS', '/api/publico/compra-contemplada', preflight, { integration: true });
  add('POST', '/api/publico/compra-contemplada', ({ req, res, body }) => {
    cors(req, res);
    return contBuy.lpIntake(db, body, { ip: clientIp(req), req });
  }, { integration: true, bodyLimit: 4.4e6 });
  add('GET', '/api/publico/compra-contemplada/decisao', ({ query }) => contBuy.decisionInfo(db, query.token), { public: true });
  add('POST', '/api/publico/compra-contemplada/decisao', ({ body }) => contBuy.decideByToken(db, body), { public: true, bodyLimit: 10e3 });
  add('GET', '/api/publico/compra', ({ query }) => contBuy.publicOffer(db, query.token, { team: query.equipe === '1' }), { public: true });
  add('POST', '/api/publico/compra/aceite', ({ body }) => contBuy.acceptOffer(db, body), { public: true, bodyLimit: 10e3 });
  add('GET', '/api/clientes', ({ user, query }) => (perms.requireModule(user, 'clientes'), clients.listClients(db, user, query)));
  add('GET', '/api/contratos', ({ user, query }) => clients.listContracts(db, user, query));
  add('POST', '/api/contratos', ({ user, body }) => clients.createContract(db, user, body));
  add('PATCH', '/api/contratos/:id', ({ user, params, body }) => (clients.updateContract(db, user, params.id, body), { ok: true }));

  /* ---------- Filas de integração ---------- */
  add('GET', '/api/discadora/eventos', ({ user, query }) => dialer.listEvents(db, user, query));
  add('POST', '/api/discadora/previa', ({ user, body }) => dialer.preview(db, user, body));
  add('POST', '/api/discadora/eventos/:id/vincular', ({ user, params, body }) => dialer.linkManually(db, user, params.id, body.contact_id, body.company_contact_id));
  add('POST', '/api/discadora/eventos/:id/reprocessar', ({ user, params }) => dialer.reprocess(db, user, params.id));
  add('POST', '/api/discadora/eventos/:id/descartar', ({ user, params, body }) => (dialer.discard(db, user, params.id, body.reason), { ok: true }));
  add('GET', '/api/entradas', ({ user, query }) => inbound.listInbound(db, user, query));
  add('POST', '/api/entradas/:id/reprocessar', ({ user, params, body }) => inbound.reprocessInbound(db, user, params.id, body.contact_id));
  add('POST', '/api/entradas/:id/descartar', ({ user, params, body }) => (inbound.discardInbound(db, user, params.id, body.reason), { ok: true }));

  /* ---------- Relatórios, importação e exportação ---------- */
  // Catálogo por perfil: especialista vê só "Meu desempenho" (sem exportar); RH, financeiro e vendas gerais por permissão
  add('GET', '/api/relatorios', ({ user }) => (perms.requireModule(user, 'relatorios'), insights.catalog(user)));
  add('GET', '/api/relatorios-pacote.xlsx', ({ user, query, res }) => {
    const x = insights.packageXlsx(db, user, query);
    return sendBinary(res, x.filename, XLSX_MIME, x.content);
  });
  add('GET', '/api/relatorios/:key', ({ user, params, query }) => (perms.requireModule(user, 'relatorios'), insights.run(db, user, params.key, query)));
  add('GET', '/api/relatorios/:key/csv', ({ user, params, query, res }) => {
    perms.requireModule(user, 'relatorios');
    insights.requireExport(user);
    const r = insights.run(db, user, params.key, query);
    const csv = toCSV(r.columns, r.totals ? [...r.rows, r.totals] : r.rows);
    return sendFile(res, `relatorio-${params.key}.csv`, csv);
  });
  add('GET', '/api/relatorios/:key/xlsx', ({ user, params, query, res }) => {
    perms.requireModule(user, 'relatorios');
    const x = insights.reportXlsx(db, user, params.key, query);
    return sendBinary(res, x.filename, XLSX_MIME, x.content);
  });

  /* ---------- Conexão BI (Power BI, Looker Studio, Excel): token da integração "bi" ---------- */
  // Leitura com o token da integração "bi" (cabeçalho Authorization ou ?token=, para o Looker Studio e o Excel)
  const biAuth = (req, query) => {
    const integ = integrations.getIntegration(db, 'bi');
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : String(query.token || '');
    if (!token || !integ.token_hash || !require('./util').safeEqual(require('./util').sha256(token), integ.token_hash)) throw new HttpError(401, 'Token da Conexão BI inválido. Gere o token em Configurações › Integrações › Conexão BI.');
    if (integ.status === 'desativada') throw new HttpError(503, 'A Conexão BI está desativada em Configurações › Integrações.');
    return integ;
  };
  add('GET', '/api/bi', ({ req, query }) => (biAuth(req, query), insights.biIndex(db, require('./services/meetings').publicUrl(db, req))), { integration: true });
  add('GET', '/api/bi/:base', ({ req, query, params, res }) => {
    biAuth(req, query);
    const d = insights.biDataset(db, params.base);
    integrations.logEvent(db, 'bi', 'leitura', null, 'ok', `Base ${params.base}: ${d.linhas} linha(s)`, null);
    if (query.formato === 'csv') {
      const cols = d.dados.length ? Object.keys(d.dados[0]).map((k) => ({ key: k, label: k })) : [];
      return sendFile(res, `${params.base}.csv`, toCSV(cols, d.dados));
    }
    return d;
  }, { integration: true });

  /* ---------- Gestão do time (líder e administrador) ---------- */
  add('GET', '/api/time/organograma', ({ user }) => require('./services/team').orgChart(db, user));
  add('GET', '/api/time/one-on-ones', ({ user }) => require('./services/calendar').listOneOnOnes(db, user));
  add('POST', '/api/time/one-on-ones', ({ user, body }) => require('./services/calendar').scheduleOneOnOne(db, user, body));

  /* ---------- Calendário 360 (somente leitura) ---------- */
  add('GET', '/api/calendario', ({ user, query }) => require('./services/calendar').events(db, user, query));

  /* ---------- Comunicação: Inbox (chat interno), Tickets e WhatsApp da empresa ---------- */
  const comms = require('./services/comms');
  const wa = require('./services/whatsapp');
  add('GET', '/api/comunicacao/resumo', ({ user }) => comms.summary(db, user));
  add('GET', '/api/inbox/pessoas', ({ user }) => comms.directory(db, user));
  add('GET', '/api/inbox/conversas', ({ user }) => comms.listConversations(db, user));
  add('POST', '/api/inbox/conversas', ({ user, body }) => (body.user_id ? comms.openDirect(db, user, body.user_id) : comms.createGroup(db, user, body)));
  add('PATCH', '/api/inbox/conversas/:id', ({ user, params, body }) => comms.updateGroup(db, user, params.id, body));
  add('GET', '/api/inbox/conversas/:id/mensagens', ({ user, params, query }) => comms.messages(db, user, params.id, query));
  add('POST', '/api/inbox/conversas/:id/mensagens', ({ user, params, body }) => comms.sendMessage(db, user, params.id, body), { bodyLimit: 22e6 });
  add('GET', '/api/inbox/arquivos/:id', ({ user, params, res }) => {
    const f = comms.chatFile(db, user, params.id);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  add('GET', '/api/tickets', ({ user, query }) => comms.listTickets(db, user, query));
  add('POST', '/api/tickets', ({ user, body }) => comms.createTicket(db, user, body), { bodyLimit: 80e6 });
  add('GET', '/api/tickets/:id', ({ user, params }) => comms.getTicket(db, user, params.id));
  add('POST', '/api/tickets/:id/acao', ({ user, params, body }) => comms.ticketAction(db, user, params.id, body), { bodyLimit: 80e6 });
  add('GET', '/api/tickets/arquivos/:id', ({ user, params, res }) => {
    const f = comms.ticketFile(db, user, params.id);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  const walite = require('./services/walite');
  // Avisos por WhatsApp para o responsável (novo lead, R1 agendada)
  add('GET', '/api/whatsapp/avisos', ({ user }) => waauto.view(db, user));
  add('PUT', '/api/whatsapp/avisos', ({ user, body }) => waauto.save(db, user, body));
  add('POST', '/api/whatsapp/avisos/teste', ({ user, body }) => waauto.sendTest(db, user, body));
  add('GET', '/api/whatsapp/status', ({ user, req }) => wa.status(db, user, req));
  add('PUT', '/api/whatsapp/config', ({ user, body }) => wa.saveConfig(db, user, body));
  // WhatsApp Lite: antes de listar ou mostrar, busca no conector as mensagens que o aviso (webhook) não trouxe
  add('GET', '/api/whatsapp/conversas', async ({ user, query }) => {
    await walite.syncAll(db).catch(() => null);
    return wa.listConversations(db, user, query);
  });
  add('POST', '/api/whatsapp/conversas', ({ user, body }) => wa.startConversation(db, user, body));
  add('GET', '/api/whatsapp/conversas/:id', async ({ user, params, query }) => {
    await walite.syncConversation(db, params.id).catch(() => null);
    return wa.getConversation(db, user, params.id, query);
  });
  add('PATCH', '/api/whatsapp/conversas/:id', ({ user, params, body }) => wa.updateConversation(db, user, params.id, body));
  add('POST', '/api/whatsapp/conversas/:id/mensagens', ({ user, params, body }) => wa.sendMessage(db, user, params.id, body), { bodyLimit: 4.5e6 });
  add('GET', '/api/whatsapp/midia/:id', async ({ user, params, res }) => {
    const f = await wa.media(db, user, params.id);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  // WhatsApp Lite (QR Code): números conectados pelos usuários num servidor compatível com a Evolution API
  const waagent = require('./services/waagent');
  add('GET', '/api/whatsapp/agente', ({ user, req }) => waagent.view(db, user, req));
  add('PUT', '/api/whatsapp/agente', ({ user, body, req }) => waagent.save(db, user, body, req));
  add('POST', '/api/whatsapp/agente/n8n/token', ({ user }) => require('./services/n8n').rotateToken(db, user));
  add('POST', '/api/whatsapp/conversas/:id/ia', ({ user, params, body }) => waagent.control(db, user, params.id, body));
  add('GET', '/api/whatsapp/lite', ({ user, req }) => walite.overview(db, user, req));
  add('PUT', '/api/whatsapp/lite/config', ({ user, body }) => walite.saveConfig(db, user, body));
  add('POST', '/api/whatsapp/lite/instancias', ({ user, req, body }) => walite.createInstance(db, user, req, body));
  add('GET', '/api/whatsapp/lite/instancias/:id', ({ user, params, query }) => walite.instanceStatus(db, user, params.id, { refresh: query.atualizar === '1' }));
  add('PATCH', '/api/whatsapp/lite/instancias/:id', ({ user, params, body }) => walite.updateInstance(db, user, params.id, body));
  add('DELETE', '/api/whatsapp/lite/instancias/:id', ({ user, params }) => walite.removeInstance(db, user, params.id));
  add('POST', '/api/whatsapp/lite/instancias/:id/reconectar', ({ user, params, req }) => walite.reconnect(db, user, params.id, req));
  add('POST', '/api/whatsapp/lite/instancias/:id/conferir', ({ user, params, req }) => walite.checkReceiving(db, user, params.id, req));
  add('POST', '/api/whatsapp/lite/instancias/:id/desconectar', ({ user, params }) => walite.disconnect(db, user, params.id));
  add('POST', '/api/whatsapp/lite/instancias/:id/simular-conexao', ({ user, params, body }) => walite.simulateConnect(db, user, params.id, body));
  add('GET', '/api/whatsapp/lite/instancias/:id/acesso', ({ user, params }) => walite.members(db, user, params.id));
  add('PUT', '/api/whatsapp/lite/instancias/:id/acesso', ({ user, params, body }) => walite.setMemberAccess(db, user, params.id, body));
  // Webhook de cada instância (o endereço leva o segredo da instância)
  add('POST', '/api/whatsapp/lite/webhook/:token', ({ params, body }) => walite.receiveWebhook(db, params.token, body), { integration: true, bodyLimit: 4.5e6 });
  // Agente de IA no n8n (fluxo na VPS): token próprio, gerado em Integrações › Agente de IA no WhatsApp
  const n8n = require('./services/n8n');
  add('GET', '/api/integracoes/n8n/status', ({ req }) => n8n.status(db, req), { integration: true });
  add('GET', '/api/integracoes/n8n/conhecimento', ({ req }) => n8n.knowledge(db, req), { integration: true });
  add('POST', '/api/integracoes/n8n/mensagem', ({ req, body }) => n8n.message(db, req, body), { integration: true, bodyLimit: 4.5e6 });
  add('POST', '/api/integracoes/n8n/acao/:acao', ({ req, params, body }) => n8n.action(db, req, params.acao, body), { integration: true });
  add('POST', '/api/integracoes/n8n/acao', ({ req, body }) => n8n.action(db, req, body.acao, body), { integration: true });
  add('POST', '/api/integracoes/n8n/responder', ({ req, body }) => n8n.reply(db, req, body), { integration: true });
  // Conversas devolvidas à IA com mensagens do lead esperando resposta (o fluxo de retomada do n8n confere a cada minuto)
  add('GET', '/api/integracoes/n8n/pendentes', ({ req }) => n8n.pending(db, req), { integration: true });
  add('POST', '/api/integracoes/n8n/retomar', ({ req }) => n8n.resume(db, req), { integration: true });
  // Webhook da Meta (API oficial do WhatsApp Business): verificação (GET) e mensagens/status (POST)
  add('GET', '/api/whatsapp/webhook', ({ query, res }) => wa.verifyWebhook(db, query, res), { integration: true });
  add('POST', '/api/whatsapp/webhook', ({ req, body }) => wa.receiveWebhook(db, req, body), { integration: true, bodyLimit: 4e6 });

  add('GET', '/api/time/squad', ({ user, query }) => require('./services/team').squadDashboard(db, user, query));
  /* ---------- Engenharia de Vendas (só o administrador): painel, campanhas e gastos, agentes e custos ---------- */
  add('GET', '/api/engenharia/painel', ({ user, query }) => engenharia.dashboard(db, user, query));
  add('GET', '/api/engenharia/campanhas', ({ user, query }) => engenharia.campaigns(db, user, query));
  add('GET', '/api/engenharia/campanhas/leads', ({ user, query }) => engenharia.campaignLeads(db, user, query));
  add('POST', '/api/engenharia/gastos', ({ user, body }) => engenharia.saveSpend(db, user, null, body));
  add('PATCH', '/api/engenharia/gastos/:id', ({ user, params, body }) => engenharia.saveSpend(db, user, params.id, body));
  add('DELETE', '/api/engenharia/gastos/:id', ({ user, params }) => engenharia.removeSpend(db, user, params.id));
  add('GET', '/api/engenharia/agentes', ({ user, query }) => engenharia.agents(db, user, query));
  add('GET', '/api/engenharia/config', ({ user }) => engenharia.configView(db, user));
  add('PUT', '/api/engenharia/config', ({ user, body }) => engenharia.saveConfig(db, user, body));
  // Radar de Leads
  add('GET', '/api/engenharia/radar', ({ user, query }) => engRadar.list(db, user, query));
  add('GET', '/api/engenharia/radar/:tipo/:id', ({ user, params }) => engRadar.detail(db, user, params.tipo, params.id));
  add('PUT', '/api/engenharia/radar/regras', ({ user, body }) => engRadar.saveRules(db, user, body));
  add('POST', '/api/engenharia/conferir', ({ user, body }) => engRadar.verify(db, user, body));
  // Garimpo Social (P3)
  add('POST', '/api/engenharia/garimpo/importar', ({ user, body }) => engSocial.importRows(db, user, body), { bodyLimit: 4e6 });
  add('GET', '/api/engenharia/garimpo/hashtags', ({ user }) => engSocial.hashtags(db, user));
  add('GET', '/api/engenharia/garimpo/padroes', ({ user }) => engSocial.patterns(db, user));
  add('POST', '/api/engenharia/garimpo/padroes', ({ user, body }) => engSocial.savePattern(db, user, null, body));
  add('POST', '/api/engenharia/garimpo/padroes/prontos', ({ user }) => engSocial.readyPatterns(db, user));
  add('POST', '/api/engenharia/garimpo/padroes/testar', ({ user, body }) => engSocial.testComment(db, user, body));
  add('PATCH', '/api/engenharia/garimpo/padroes/:id', ({ user, params, body }) => engSocial.savePattern(db, user, params.id, body));
  add('DELETE', '/api/engenharia/garimpo/padroes/:id', ({ user, params }) => engSocial.removePattern(db, user, params.id));
  add('GET', '/api/engenharia/garimpo/pessoas', ({ user, query }) => engSocial.people(db, user, query));
  add('POST', '/api/engenharia/garimpo/pessoas/decidir', ({ user, body }) => engSocial.decide(db, user, body));
  add('POST', '/api/engenharia/garimpo/pessoas/fila', ({ user, body }) => engSocial.enqueue(db, user, body));
  add('GET', '/api/engenharia/garimpo/pessoas/:id', ({ user, params }) => engSocial.person(db, user, params.id));
  add('PATCH', '/api/engenharia/garimpo/pessoas/:id', ({ user, params, body }) => engSocial.savePerson(db, user, params.id, body));
  add('POST', '/api/engenharia/garimpo/pessoas/:id/crm', ({ user, params }) => engSocial.createLead(db, user, params.id));
  add('DELETE', '/api/engenharia/garimpo/pessoas/:id', ({ user, params }) => engSocial.erasePerson(db, user, params.id));
  // Interação do Perfil (P3): cada etapa liga e desliga sozinha. O aviso do n8n usa o mesmo token do agente do WhatsApp
  add('GET', '/api/engenharia/interacao', ({ user, query }) => engSocial.interaction(db, user, query));
  add('PUT', '/api/engenharia/interacao/etapas', ({ user, body }) => engSocial.saveStages(db, user, body));
  add('POST', '/api/engenharia/interacao/gatilhos', ({ user, body }) => engSocial.saveTrigger(db, user, null, body));
  add('PATCH', '/api/engenharia/interacao/gatilhos/:id', ({ user, params, body }) => engSocial.saveTrigger(db, user, params.id, body));
  add('DELETE', '/api/engenharia/interacao/gatilhos/:id', ({ user, params }) => engSocial.removeTrigger(db, user, params.id));
  add('POST', '/api/engenharia/interacao/eventos', ({ user, body }) => engSocial.addEvent(db, user, body));
  add('POST', '/api/engenharia/interacao/importar', ({ user, body }) => engSocial.importEvents(db, user, body), { bodyLimit: 4e6 });
  add('GET', '/api/engenharia/interacao/eventos/:id', ({ user, params }) => engSocial.event(db, user, params.id));
  add('POST', '/api/engenharia/interacao/eventos/:id/enviar', ({ user, params, body }) => instagram.reply(db, user, params.id, body));
  add('POST', '/api/engenharia/interacao/eventos/:id/:acao', ({ user, params, body }) => engSocial.eventAction(db, user, params.id, params.acao, body));
  // Instagram conectado (API oficial da Meta): o código de acesso entra por aqui e nunca volta para a tela
  add('GET', '/api/engenharia/instagram', ({ user }) => instagram.view(db, user));
  add('POST', '/api/engenharia/instagram/conectar', ({ user, body }) => instagram.connect(db, user, body));
  add('POST', '/api/engenharia/instagram/desconectar', ({ user }) => instagram.disconnect(db, user));
  add('PATCH', '/api/engenharia/instagram', ({ req, user, body }) => instagram.saveOptions(db, user, body, meetings.publicUrl(db, req)));
  add('POST', '/api/engenharia/instagram/buscar', ({ user, body }) => instagram.syncNow(db, user, body));
  add('POST', '/api/integracoes/n8n/instagram', ({ req, body }) => engSocial.receive(db, req, body), { integration: true });
  // Caçador Outbound (P4) e as mensagens das duas filas
  add('GET', '/api/engenharia/outbound', ({ user, query }) => engSocial.outbound(db, user, query));
  add('POST', '/api/engenharia/outbound/leads', ({ user, body }) => engSocial.pullLeads(db, user, body));
  add('PUT', '/api/engenharia/outbound/regras', ({ user, body }) => engSocial.saveOutboundRules(db, user, body));
  add('POST', '/api/engenharia/mensagens/:id/enviar', ({ user, params }) => instagram.send(db, user, params.id));
  add('POST', '/api/engenharia/mensagens/:id/:acao', ({ user, params, body }) => engSocial.messageAction(db, user, params.id, params.acao, body));
  add('GET', '/api/time/bi', ({ user, query }) => require('./services/bi').teamDashboard(db, user, query));

  /* ---------- Colaboradores (RH) ---------- */
  add('GET', '/api/colaboradores', ({ user, query }) => people.listEmployees(db, user, query));
  add('GET', '/api/colaboradores/cadastros', ({ user }) => people.catalogs(db, user));
  add('POST', '/api/colaboradores', ({ user, body }) => people.saveEmployee(db, user, body));
  add('GET', '/api/colaboradores/:id', ({ user, params }) => people.getEmployee(db, user, params.id));
  add('PATCH', '/api/colaboradores/:id', ({ user, params, body }) => people.saveEmployee(db, user, { ...body, id: params.id }));
  add('POST', '/api/colaboradores/:id/beneficios', ({ user, params, body }) => people.saveBenefit(db, user, params.id, body));
  add('DELETE', '/api/colaboradores/:id/beneficios/:bid', ({ user, params }) => people.deleteBenefit(db, user, params.id, params.bid));
  add('POST', '/api/colaboradores/:id/contratos', ({ user, params, body }) => people.saveContract(db, user, params.id, body), { bodyLimit: 15e6 });
  add('GET', '/api/colaboradores-contratos/:id/arquivo', ({ user, params, res }) => {
    const c = people.getContractFile(db, user, params.id);
    return sendBinary(res, c.filename, c.mime, c.content);
  });
  add('POST', '/api/colaboradores/:id/arquivos', ({ user, params, body }) => people.uploadFile(db, user, params.id, body), { bodyLimit: 15e6 });
  add('GET', '/api/colaboradores-arquivos/:id', ({ user, params, res }) => {
    const f = people.getFile(db, user, params.id);
    return sendBinary(res, f.filename, f.mime, f.content);
  });
  add('DELETE', '/api/colaboradores-arquivos/:id', ({ user, params }) => people.deleteFile(db, user, params.id));

  /* ---------- Central de documentos (somente administrador) ---------- */
  add('GET', '/api/documentos', ({ user, query }) => documents.browse(db, user, query));
  add('POST', '/api/documentos/pastas', ({ user, body }) => documents.saveFolder(db, user, body));
  add('DELETE', '/api/documentos/pastas/:id', ({ user, params }) => documents.deleteFolder(db, user, params.id));
  add('POST', '/api/documentos', ({ user, body }) => documents.saveDocument(db, user, body), { bodyLimit: 30e6 });
  add('GET', '/api/documentos/:id', ({ user, params }) => documents.getDocument(db, user, params.id));
  add('GET', '/api/documentos/:id/arquivo', ({ user, params, res, query }) => {
    const d = documents.download(db, user, params.id);
    if (query.ver === '1' && /^(application\/pdf|image\/)/.test(d.mime || '')) {
      res.writeHead(200, { 'Content-Type': d.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; plugin-types application/pdf" });
      res.end(d.content);
      return undefined;
    }
    return sendBinary(res, d.filename, d.mime, d.content);
  });
  add('DELETE', '/api/documentos/:id', ({ user, params, query }) => documents.removeDocument(db, user, params.id, { permanent: query.definitivo === '1' }));
  add('GET', '/api/exportar/:entity', ({ user, params, query, res }) => {
    const { filename, content } = io.exportData(db, user, params.entity, query);
    return sendFile(res, filename, content);
  });
  add('POST', '/api/importacao/previa', ({ user, body }) => io.preview(db, user, body), { bodyLimit: 15e6 });
  add('POST', '/api/importacao', ({ user, body }) => io.commit(db, user, body), { bodyLimit: 15e6 });
  add('GET', '/api/importacoes', ({ user }) => io.listImports(db, user));

  /* ---------- Blog: posts, números, Mercado e Parceiros ---------- */
  add('GET', '/api/blog/config', ({ user }) => blog.uiConfig(db, user));
  add('PATCH', '/api/blog/config', ({ user, body }) => blog.saveConfig(db, user, body));
  add('POST', '/api/blog/conectar', ({ user }) => blog.connect(db, user));
  add('GET', '/api/blog/posts', ({ user, query }) => blog.listPosts(db, user, query));
  add('POST', '/api/blog/posts', ({ user, body }) => blog.savePost(db, user, body), { bodyLimit: 1e6 });
  add('GET', '/api/blog/posts/:id', ({ user, params }) => blog.getPost(db, user, params.id));
  add('PUT', '/api/blog/posts/:id', ({ user, params, body }) => blog.savePost(db, user, { ...body, id: params.id }), { bodyLimit: 1e6 });
  add('POST', '/api/blog/posts/:id/acao', ({ user, params, body }) => blog.postAction(db, user, params.id, body));
  add('DELETE', '/api/blog/posts/:id', ({ user, params }) => blog.deletePost(db, user, params.id));
  add('POST', '/api/blog/midia', ({ user, body }) => blog.uploadMedia(db, user, body), { bodyLimit: 5e6 });
  add('GET', '/api/blog/midia/:id', ({ user, params, res }) => {
    perms.requireModule(user, 'blog');
    const m = blog.media(db, params.id);
    res.writeHead(200, { 'Content-Type': m.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
    res.end(m.content);
    return undefined;
  });
  add('GET', '/api/blog/itens', ({ user, query }) => blogFeeds.listItems(db, user, query));
  add('POST', '/api/blog/itens', ({ user, body }) => blogFeeds.addItem(db, user, body));
  add('PATCH', '/api/blog/itens/:id', ({ user, params, body }) => blogFeeds.updateItem(db, user, params.id, body));
  add('POST', '/api/blog/itens/:id/rascunho', ({ user, params, body }) => blogFeeds.createDraft(db, user, params.id, body));
  add('GET', '/api/blog/itens/:id/comunidade', ({ user, params }) => blogFeeds.communityPreview(db, user, params.id));
  add('POST', '/api/blog/itens/:id/comunidade', ({ user, params, body }) => blogFeeds.sendCommunity(db, user, params.id, body));
  add('GET', '/api/blog/fontes', ({ user, query }) => blogFeeds.listSources(db, user, query.tipo));
  add('POST', '/api/blog/fontes', ({ user, body }) => blogFeeds.saveSource(db, user, body));
  add('DELETE', '/api/blog/fontes/:id', ({ user, params }) => blogFeeds.removeSource(db, user, params.id));
  add('POST', '/api/blog/coletar', ({ user, body }) => blogFeeds.collectNow(db, user, body));

  /* ---------- Administração ---------- */
  add('GET', '/api/usuarios', ({ user }) => admin.listUsers(db, user));
  add('POST', '/api/usuarios', async ({ user, body }) => {
    const id = admin.saveUser(db, user, body);
    await academy.pushPeople(db, [id]); // Vero Academy: perfil, equipe, cargo e desativação valem lá na hora
    return { id };
  });
  add('GET', '/api/permissoes', ({ user }) => admin.permissionsMatrix(db, user));
  add('GET', '/api/equipes', () => admin.listTeams(db));
  add('POST', '/api/equipes', async ({ user, body }) => {
    const before = body.id ? db.prepare('SELECT leader_id FROM teams WHERE id = ?').get(Number(body.id)) : null;
    const id = admin.saveTeam(db, user, body);
    await academy.pushTeam(db, id, before && before.leader_id); // Vero Academy: nome da equipe e liderança
    return { id };
  });
  add('POST', '/api/opcoes', ({ user, body }) => ({ id: admin.saveOption(db, user, body) }));
  add('GET', '/api/produtos', () => admin.listProducts(db));
  add('POST', '/api/produtos', ({ user, body }) => ({ id: admin.saveProduct(db, user, body) }));
  add('POST', '/api/campos', ({ user, body }) => ({ id: admin.saveCustomField(db, user, body) }));
  add('GET', '/api/etapas', () => opps.listStages(db, true));
  add('POST', '/api/etapas', ({ user, body }) => ({ id: opps.saveStage(db, user, body) }));
  add('POST', '/api/etapas/ordem', ({ user, body }) => (opps.reorderStages(db, user, body.ids), { ok: true }));
  add('PATCH', '/api/configuracoes', ({ user, body }) => (admin.saveSettings(db, user, body), { ok: true }));
  add('GET', '/api/integracoes', ({ user }) => integrations.listIntegrations(db, user));
  add('GET', '/api/integracoes/painel', ({ user, req }) => integrations.panel(db, user, req));
  add('PATCH', '/api/integracoes/:key', ({ user, params, body }) => (integrations.updateIntegration(db, user, params.key, body), { ok: true }));
  add('POST', '/api/integracoes/:key/token', ({ user, params }) => ({ token: integrations.rotateToken(db, user, params.key) }));
  add('GET', '/api/integracoes/:key/logs', ({ user, params, query }) => integrations.listLogs(db, user, params.key, query));
  add('GET', '/api/auditoria', ({ user, query }) => admin.globalAudit(db, user, query));

  function sendFile(res, filename, content) {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.end(content);
    return undefined;
  }

  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  function sendBinary(res, filename, mime, content) {
    res.writeHead(200, {
      'Content-Type': mime || 'application/octet-stream',
      // Nome ASCII para compatibilidade e nome original codificado (RFC 5987)
      'Content-Disposition': `attachment; filename="${String(filename).normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '_') || 'arquivo'}"; filename*=UTF-8''${encodeURIComponent(String(filename))}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
    return undefined;
  }

  function parseBody(req, limit) {
    const raw = req.rawBody == null ? '' : String(req.rawBody);
    if (raw.length > limit) throw new HttpError(413, 'Conteúdo muito grande.');
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'JSON inválido.');
    }
  }

  /**
   * Trata uma requisição da API. req: { method, url, headers, socket, rawBody }.
   * res: objeto com setHeader(), writeHead(), end() e headersSent (compatível com http.ServerResponse).
   */
  async function dispatch(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      let route = null;
      let match = null;
      for (const r of routes) {
        if (r.method !== req.method) continue;
        match = url.pathname.match(r.re);
        if (match) {
          route = r;
          break;
        }
      }
      if (!route) {
        const exists = routes.some((r) => r.re.test(url.pathname));
        throw new HttpError(exists ? 405 : 404, exists ? 'Método não permitido.' : 'Rota não encontrada.');
      }
      const params = {};
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(match[i + 1])));
      const query = Object.fromEntries(url.searchParams.entries());
      let user = null;
      if (!route.opts.public && !route.opts.integration) {
        user = auth.currentUser(db, req);
        if (!user) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
        // Senha provisória: só a troca de senha e o básico da tela ficam liberados
        require('./services/onboarding').assertPasswordChanged(user, req.method, url.pathname);
      }
      // Proteção CSRF: requisições de sessão que alteram dados exigem cabeçalho próprio da aplicação
      if (!route.opts.integration && req.method !== 'GET' && req.headers['x-requested-with'] !== 'crm') {
        throw new HttpError(403, 'Requisição recusada (cabeçalho de segurança ausente).');
      }
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? parseBody(req, route.opts.bodyLimit || 2e6) : {};
      const result = await route.handler({ req, res, user, params, query, body });
      // Avisos por WhatsApp que a ação colocou na fila (novo lead, R1 agendada): saem antes da resposta
      if (req.method !== 'GET') await waauto.flush(db).catch((e) => console.error('Falha ao enviar os avisos por WhatsApp:', e.message));
      if (res.headersSent) return;
      json(200, result === undefined ? { ok: true } : result);
    } catch (e) {
      if (res.headersSent) return;
      if (e instanceof HttpError) return json(e.status, { error: e.message, details: e.details });
      if (e && /UNIQUE constraint failed/.test(e.message || '')) return json(409, { error: 'Registro duplicado: já existe um item com esse identificador.' });
      console.error(e);
      json(500, { error: 'Erro interno. A operação não foi concluída.' });
    }
  }

  /** Fila de distribuição: a cada 15 minutos a roleta distribui os leads que ainda estão sem especialista. */
  async function queueSweep() {
    let r = null;
    try {
      r = require('./services/distribution').queueSweep(db);
    } catch (e) {
      console.error('Falha na distribuição automática da fila:', e.message);
    }
    // Leads distribuídos pela rotina: os avisos por WhatsApp saem na hora
    await waauto.flush(db).catch((e) => console.error('Falha ao enviar os avisos por WhatsApp:', e.message));
    return r;
  }

  /** Rotina de manutenção: expiração de propostas vencidas. */
  function sweep() {
    queueSweep();
    try {
      opps.syncAllTemperatures(db);
    } catch (e) {
      console.error('Falha ao recalcular a temperatura dos negócios:', e.message);
    }
    try {
      proposals.expireSweep(db);
    } catch (e) {
      console.error('Falha ao expirar propostas:', e.message);
    }
    try {
      finance.overdueSweep(db);
    } catch (e) {
      console.error('Falha ao verificar atrasos:', e.message);
    }
    try {
      sales.presaleSweep(db);
      sales.allocationSweep(db);
      sales.commissionSweep(db);
      require('./services/postsale').timelineSweep(db);
    } catch (e) {
      console.error('Falha na rotina de pré-venda/comissões:', e.message);
    }
    try {
      treasury.sweep(db);
    } catch (e) {
      console.error('Falha na rotina do financeiro:', e.message);
    }
    try {
      documents.expirySweep(db);
      people.contractSweep(db);
    } catch (e) {
      console.error('Falha nos alertas de documentos e contratos:', e.message);
    }
  }

  /** Presença na R1 pelo Google Meet: a cada 5 minutos confere as reuniões em andamento. Também envia os avisos por WhatsApp da fila e busca o que chegou no Instagram. */
  async function meetSweep() {
    await Promise.all([waauto.flush(db).catch((e) => console.error('Falha ao enviar os avisos por WhatsApp:', e.message)), instagram.tick(db)]);
    try {
      return await meetings.attendanceSweep(db);
    } catch (e) {
      console.error('Falha na verificação de presença da R1:', e.message);
      return null;
    }
  }

  /** Coleta das cartas contempladas: começa a do dia (agendamento das 05h) e continua a fila pendente. */
  async function contSweep(opts = {}) {
    try {
      return await contColl.cronTick(db, opts);
    } catch (e) {
      console.error('Falha na coleta das contempladas:', e.message);
      return { error: e.message };
    }
  }

  /** Blog: agendados que venceram vão ao ar; no servidor fixo, também a coleta de Mercado e Parceiros (quando vence). */
  async function blogSweep({ collect = true } = {}) {
    try {
      blog.duePublish(db);
      return collect ? await blogFeeds.cronTick(db) : null;
    } catch (e) {
      console.error('Falha na rotina do blog:', e.message);
      return { error: e.message };
    }
  }

  return { dispatch, sweep, queueSweep, meetSweep, contSweep, blogSweep };
}

module.exports = { createRouter };
