-- =====================================================================
-- Vero Consórcios (ERP/CRM) — DDL completo do banco (SQLite)
-- Gerado por scripts/ddl.js a partir de um banco novo, com todas as migrações aplicadas.
-- 117 tabelas · 310 chaves estrangeiras declaradas · 107 índices
--
-- Observações
--  - O SQLite verifica as chaves estrangeiras na gravação (PRAGMA foreign_keys = ON), não na criação:
--    as tabelas podem ser criadas em qualquer ordem. Aqui estão agrupadas por módulo.
--  - Datas e horas: texto ISO 8601 (AAAA-MM-DD ou AAAA-MM-DDTHH:MM:SS.sssZ). Valores: REAL em reais.
--  - Listas configuráveis (origem, etapa, categoria…) guardam o código; o rótulo fica em options(list, value).
--  - Relacionamentos sem FOREIGN KEY declarada estão listados no fim deste arquivo.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------
-- Acesso, configuração e auditoria
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','gestor','consultor','leitura')),
  team_id INTEGER REFERENCES teams(id),
  dialer_agent_ref TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT,
  modules TEXT NOT NULL DEFAULT '{}',
  phone TEXT,
  whatsapp TEXT,
  job_title TEXT,
  birth_date TEXT,
  photo TEXT,
  bio TEXT,
  specialties TEXT NOT NULL DEFAULT '[]',
  pix_key TEXT,
  professional_reg TEXT,
  password_changed_at TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  onboarding TEXT NOT NULL DEFAULT '{}',
  google_refresh_token_enc TEXT,
  google_email TEXT,
  google_connected_at TEXT,
  google_sub TEXT,
  google_scopes TEXT
);

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  leader_id INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS options (
  id INTEGER PRIMARY KEY,
  list TEXT NOT NULL,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  flags TEXT NOT NULL DEFAULT '{}',
  UNIQUE (list, value)
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_fields (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL CHECK (entity IN ('contact','opportunity')),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('text','number','date','select','boolean','textarea')),
  options TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (entity, key)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  contact_id INTEGER,
  action TEXT NOT NULL,
  changes TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_contact ON audit_log(contact_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);

-- ---------------------------------------------------------------------
-- Cadastros (prospects, leads e clientes)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  uid TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('PF','PJ')),
  relationship TEXT NOT NULL DEFAULT 'prospect' CHECK (relationship IN ('prospect','lead','cliente')),
  lead_status TEXT NOT NULL DEFAULT 'novo',
  client_status TEXT,
  name TEXT NOT NULL,
  trade_name TEXT,
  legal_name TEXT,
  doc TEXT,
  state_registration TEXT,
  phone1 TEXT, phone1_norm TEXT,
  phone2 TEXT, phone2_norm TEXT,
  whatsapp TEXT,
  whatsapp_norm TEXT,
  email TEXT,
  email_norm TEXT,
  city TEXT,
  state TEXT,
  birth_date TEXT,
  profession TEXT,
  segment TEXT,
  company_size TEXT,
  website TEXT,
  origin TEXT,
  campaign TEXT,
  first_contact_at TEXT,
  initial_notes TEXT,
  pref_channel TEXT,
  pref_time TEXT,
  pref_phone TEXT,
  pref_frequency TEXT,
  contact_restriction TEXT,
  pref_updated_at TEXT,
  pref_source TEXT,
  optouts TEXT NOT NULL DEFAULT '[]',
  custom TEXT NOT NULL DEFAULT '{}',
  owner_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  converted_at TEXT,
  merged_into_id INTEGER REFERENCES contacts(id),
  anonymized_at TEXT,
  rg TEXT,
  birthplace TEXT,
  nationality TEXT,
  sex TEXT,
  marital_status TEXT,
  property_regime TEXT,
  mother_name TEXT,
  income_range TEXT,
  net_worth_range TEXT,
  spouse_name TEXT,
  spouse_doc TEXT,
  spouse_profession TEXT,
  spouse_income_range TEXT,
  opening_date TEXT,
  main_activity TEXT,
  revenue_range TEXT,
  temperature TEXT,
  referred_by_id INTEGER REFERENCES contacts(id),
  nps_score INTEGER,
  nps_comment TEXT,
  nps_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  inactive_reason TEXT,
  inactivated_at TEXT,
  assigned_at TEXT,
  assigned_by INTEGER REFERENCES users(id),
  postsale_owner_id INTEGER REFERENCES users(id),
  postsale_started_at TEXT,
  rg_issuer TEXT,
  bank_name TEXT,
  bank_agency TEXT,
  bank_account TEXT,
  pay_first_method TEXT,
  pay_method TEXT,
  confirm_call_at TEXT,
  referral_status TEXT,
  referral_status_at TEXT,
  referral_token_hash TEXT,
  referral_token TEXT,
  referral_link_expires_at TEXT,
  referral_link_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_contacts_doc ON contacts(doc);
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email_norm);
CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id);
CREATE INDEX IF NOT EXISTS idx_contacts_phone1 ON contacts(phone1_norm);
CREATE INDEX IF NOT EXISTS idx_contacts_phone2 ON contacts(phone2_norm);
CREATE INDEX IF NOT EXISTS idx_contacts_whats ON contacts(whatsapp_norm);

CREATE TABLE IF NOT EXISTS addresses (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  type TEXT NOT NULL DEFAULT 'residencial',
  is_primary INTEGER NOT NULL DEFAULT 0,
  cep TEXT,
  street TEXT,
  number TEXT,
  complement TEXT,
  district TEXT,
  city TEXT,
  state TEXT,
  ibge TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_addr_contact ON addresses(contact_id);

CREATE TABLE IF NOT EXISTS company_contacts (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES contacts(id),
  name TEXT NOT NULL,
  role TEXT,
  email TEXT,
  email_norm TEXT,
  phone TEXT,
  phone_norm TEXT,
  whatsapp TEXT,
  whatsapp_norm TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  pref_channel TEXT,
  pref_time TEXT,
  optouts TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cc_company ON company_contacts(company_id);
CREATE INDEX IF NOT EXISTS idx_cc_phone ON company_contacts(phone_norm);

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  name TEXT NOT NULL,
  doc TEXT,
  relation TEXT NOT NULL DEFAULT 'socio',
  share_pct REAL,
  email TEXT,
  phone TEXT,
  is_legal_rep INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partners_contact ON partners(contact_id);

CREATE TABLE IF NOT EXISTS contact_origins (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  origin TEXT,
  campaign_name TEXT,
  platform TEXT,
  platform_lead_id TEXT,
  campaign_id TEXT,
  adset_id TEXT,
  ad_id TEXT,
  received_at TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  other_params TEXT,
  source_ref TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_origins_contact ON contact_origins(contact_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_origin_platform_lead ON contact_origins(platform, platform_lead_id) WHERE platform_lead_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  company_contact_id INTEGER REFERENCES company_contacts(id),
  channel TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('consentimento','oposicao')),
  source TEXT,
  notes TEXT,
  recorded_at TEXT NOT NULL,
  recorded_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS data_requests (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta',
  details TEXT,
  resolution TEXT,
  requested_at TEXT NOT NULL,
  resolved_at TEXT,
  created_by INTEGER REFERENCES users(id),
  resolved_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS client_links (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  submissions INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  token TEXT,
  first_used_at TEXT,
  access_count INTEGER NOT NULL DEFAULT 0,
  revoked_by INTEGER,
  revoke_reason TEXT,
  verify_hash TEXT,
  verify_expires_at TEXT,
  verify_fails INTEGER NOT NULL DEFAULT 0,
  verify_locked_until TEXT,
  verified_at TEXT,
  draft TEXT,
  draft_at TEXT,
  consent_at TEXT,
  consents TEXT,
  support_count INTEGER NOT NULL DEFAULT 0,
  support_last_at TEXT
);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  proposal_id INTEGER REFERENCES proposals(id),
  contract_id INTEGER REFERENCES contracts(id),
  finance_entry_id INTEGER,
  doc_type TEXT NOT NULL DEFAULT 'outro',
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  status TEXT NOT NULL DEFAULT 'recebido' CHECK (status IN ('pendente','recebido','aprovado','recusado','removido')),
  valid_until TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'equipe',
  uploaded_by INTEGER REFERENCES users(id),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  description TEXT,
  purpose TEXT
);
CREATE INDEX IF NOT EXISTS idx_attach_contact ON attachments(contact_id);

CREATE TABLE IF NOT EXISTS attachment_opportunities (
  attachment_id INTEGER NOT NULL REFERENCES attachments(id),
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  PRIMARY KEY (attachment_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY,
  filename TEXT,
  origin TEXT,
  campaign TEXT,
  mapping TEXT,
  total_rows INTEGER,
  created_count INTEGER,
  duplicate_count INTEGER,
  error_count INTEGER,
  errors TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  name TEXT,
  phone TEXT,
  whatsapp TEXT,
  email TEXT,
  recommended_by TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','diagnostico')),
  position INTEGER NOT NULL DEFAULT 0,
  lead_contact_id INTEGER REFERENCES contacts(id),
  registered_at TEXT,
  registered_by INTEGER REFERENCES users(id),
  removed_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  via TEXT,
  proximity TEXT,
  known_from TEXT,
  prior_notice INTEGER,
  best_contact TEXT,
  consent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_referrals_contact ON referrals(contact_id);

-- ---------------------------------------------------------------------
-- Funil, atividades e distribuição
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pipeline_stages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'aberta' CHECK (kind IN ('aberta','ganho','perdido','nutricao')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  key TEXT,
  playbook TEXT,
  rot_days INTEGER,
  training_id INTEGER
);

CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  uid TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  company_contact_id INTEGER REFERENCES company_contacts(id),
  title TEXT,
  product_id INTEGER REFERENCES products(id),
  stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id),
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','ganha','perdida','pausada')),
  priority TEXT NOT NULL DEFAULT 'media',
  credit_category TEXT,
  credit_value REAL,
  term_months INTEGER,
  installment_min REAL,
  installment_max REAL,
  quotas INTEGER,
  payment_modality TEXT,
  strategy TEXT,
  strategy_validated_by INTEGER REFERENCES users(id),
  strategy_validated_at TEXT,
  contemplation_type TEXT,
  bid_own_resources REAL,
  fgts_available REAL,
  embedded_bid_interest TEXT,
  urgency TEXT,
  objective TEXT,
  qualification_criteria TEXT,
  next_action TEXT,
  next_action_at TEXT,
  lost_reason TEXT,
  lost_notes TEXT,
  pause_reason TEXT,
  custom TEXT NOT NULL DEFAULT '{}',
  stage_entered_at TEXT NOT NULL,
  last_activity_at TEXT,
  closed_at TEXT,
  owner_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  triage TEXT,
  triaged_at TEXT,
  triaged_by INTEGER REFERENCES users(id),
  objective_type TEXT,
  product_type TEXT,
  credit_purpose TEXT,
  financial_moment TEXT,
  employment_type TEXT,
  has_fgts TEXT,
  decision_maker TEXT,
  existing_products TEXT,
  existing_consortium_value REAL,
  existing_consortium_admin TEXT,
  existing_financing_balance REAL,
  existing_financing_cet REAL,
  existing_financing_bank TEXT,
  credit_purpose_type TEXT,
  has_bid_resources TEXT,
  had_consortium TEXT,
  has_financing TEXT,
  decision_notes TEXT,
  housing_purpose TEXT,
  bid_source TEXT,
  has_property TEXT,
  property_type TEXT,
  property_value REAL,
  property_free_liens TEXT,
  pays_rent TEXT,
  rent_value REAL,
  temperature TEXT,
  temperature_reason TEXT,
  business_area TEXT NOT NULL DEFAULT 'consorcio', r1_won_at TEXT,
  co_owner_id INTEGER REFERENCES users(id),
  expected_close_date TEXT,
  qualified_at TEXT,
  qualified_by INTEGER REFERENCES users(id),
  lost_from_stage_id INTEGER REFERENCES pipeline_stages(id)
);
CREATE INDEX IF NOT EXISTS idx_opp_contact ON opportunities(contact_id);
CREATE INDEX IF NOT EXISTS idx_opp_owner ON opportunities(owner_id);
CREATE INDEX IF NOT EXISTS idx_opp_stage ON opportunities(stage_id);

CREATE TABLE IF NOT EXISTS stage_history (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  from_stage_id INTEGER REFERENCES pipeline_stages(id),
  to_stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id),
  from_stage_name TEXT,
  to_stage_name TEXT NOT NULL,
  seconds_in_previous INTEGER,
  reason TEXT,
  user_id INTEGER REFERENCES users(id),
  moved_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sh_opp ON stage_history(opportunity_id);

CREATE TABLE IF NOT EXISTS r1_transcripts (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  filename TEXT,
  content TEXT NOT NULL,
  fields TEXT,
  applied TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_r1_opp ON r1_transcripts(opportunity_id);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  company_contact_id INTEGER REFERENCES company_contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  type TEXT NOT NULL,
  channel TEXT,
  direction TEXT,
  result TEXT,
  duration_seconds INTEGER,
  notes TEXT,
  next_action TEXT,
  return_at TEXT,
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT,
  call_event_id INTEGER,
  ref_type TEXT,
  ref_id INTEGER,
  user_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_act_contact ON activities(contact_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_act_type ON activities(type, occurred_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_act_external ON activities(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  type TEXT NOT NULL DEFAULT 'retorno',
  title TEXT NOT NULL,
  notes TEXT,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','concluida','cancelada')),
  outcome TEXT,
  assigned_to INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  completed_by INTEGER REFERENCES users(id),
  source_activity_id INTEGER REFERENCES activities(id),
  priority TEXT NOT NULL DEFAULT 'normal',
  proposal_id INTEGER REFERENCES proposals(id),
  cadence_step TEXT,
  pre_sale_id INTEGER,
  sale_id INTEGER,
  ends_at TEXT,
  attendee_email TEXT,
  meeting_url TEXT,
  google_event_id TEXT,
  calendar_status TEXT,
  attendance_status TEXT,
  attendance_checked_at TEXT,
  attendance_detail TEXT,
  attended_at TEXT,
  calendar_owner_id INTEGER REFERENCES users(id),
  confirmation_sent_at TEXT,
  meeting_kind TEXT,
  rescheduled_from INTEGER REFERENCES tasks(id),
  confirmed_at TEXT,
  confirm_requested_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(status, due_at);

CREATE TABLE IF NOT EXISTS distribution_log (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  from_user INTEGER REFERENCES users(id),
  to_user INTEGER NOT NULL REFERENCES users(id),
  method TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('user','team')),
  user_id INTEGER REFERENCES users(id),
  team_id INTEGER REFERENCES teams(id),
  target_credit REAL,
  target_sales INTEGER,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_goal ON goals(month, scope, COALESCE(user_id, 0), COALESCE(team_id, 0));

-- ---------------------------------------------------------------------
-- Catálogo: administradoras e planos
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS administrators (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  cnpj TEXT,
  website TEXT,
  portal_url TEXT,
  portal_login TEXT,
  direct_name TEXT,
  direct_phone TEXT,
  direct_email TEXT,
  commercial_name TEXT,
  commercial_phone TEXT,
  commercial_email TEXT,
  manager_name TEXT,
  manager_phone TEXT,
  manager_email TEXT,
  payout_day INTEGER,
  payout_method TEXT,
  payout_policy TEXT,
  payout_schedule TEXT NOT NULL DEFAULT '[]',
  commission_schedule TEXT NOT NULL DEFAULT '[]',
  chargeback_policy TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  portal_password_enc TEXT,
  portal_password_updated_at TEXT,
  portal_password_updated_by INTEGER,
  assembly_day INTEGER,
  deadline_day INTEGER
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  administrator TEXT,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  administrator_id INTEGER REFERENCES administrators(id),
  plan_code TEXT,
  admin_fee_pct REAL,
  reserve_fund_pct REAL,
  term_months INTEGER,
  term_options TEXT,
  embedded_bid INTEGER NOT NULL DEFAULT 0,
  embedded_bid_pct REAL,
  fixed_bid INTEGER NOT NULL DEFAULT 0,
  fixed_bid_pct REAL,
  adhesion INTEGER NOT NULL DEFAULT 0,
  adhesion_pct REAL,
  adhesion_months INTEGER,
  insurance_pct REAL,
  readjustment_index TEXT,
  readjustment_other TEXT,
  credit_min REAL,
  credit_max REAL,
  credit_step REAL,
  commission_schedule TEXT,
  notes TEXT,
  group_code TEXT,
  person_type TEXT,
  committee INTEGER NOT NULL DEFAULT 0,
  group_status TEXT,
  readjustment_rate REAL,
  installment_modes TEXT,
  reducer_other_pct REAL,
  reducer_base TEXT,
  bid_base TEXT,
  fidelity_bid INTEGER NOT NULL DEFAULT 0,
  fidelity_pct REAL,
  fidelity_month INTEGER,
  assembly_day INTEGER,
  deadline_day INTEGER
);

-- ---------------------------------------------------------------------
-- Simulações e propostas
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS simulations (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  link_id INTEGER REFERENCES simulation_links(id),
  external_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  credit_value REAL,
  term_months INTEGER,
  installment REAL,
  payment_modality TEXT,
  strategy TEXT,
  view_url TEXT,
  status TEXT NOT NULL DEFAULT 'salva',
  version INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  raw_payload TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sim_external ON simulations(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS simulation_versions (
  id INTEGER PRIMARY KEY,
  simulation_id INTEGER NOT NULL REFERENCES simulations(id),
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS simulation_links (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  created_by INTEGER REFERENCES users(id),
  origin_screen TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  first_used_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  simulation_id INTEGER REFERENCES simulations(id),
  version INTEGER NOT NULL DEFAULT 1,
  previous_id INTEGER REFERENCES proposals(id),
  product_id INTEGER REFERENCES products(id),
  credit_value REAL,
  term_months INTEGER,
  initial_installment REAL,
  payment_modality TEXT,
  admin_fee_pct REAL,
  reserve_fund_pct REAL,
  insurance_pct REAL,
  other_costs TEXT,
  readjustment_index TEXT,
  readjustment_assumptions TEXT,
  strategy TEXT,
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','apresentada','em_analise','aprovada','recusada','expirada','substituida')),
  link_url TEXT,
  valid_until TEXT,
  notes TEXT,
  presented_at TEXT,
  owner_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  simulator_token_hash TEXT,
  simulator_token_expires_at TEXT,
  generated_at TEXT,
  pdf_attachment_id INTEGER REFERENCES attachments(id),
  accepted_at TEXT,
  accepted_channel TEXT,
  accepted_by INTEGER REFERENCES users(id),
  refusal_reason TEXT,
  category TEXT,
  sent_channel TEXT,
  last_response_at TEXT,
  last_response TEXT,
  refusal_notes TEXT,
  refused_at TEXT,
  retake_at TEXT,
  has_adhesion INTEGER,
  adhesion_pct REAL,
  adhesion_months INTEGER,
  reducer_pct REAL,
  readjustment_rate REAL,
  bid_deduction TEXT,
  contemplation_month INTEGER,
  embedded_bid_pct REAL,
  quotas INTEGER,
  quota_split_strategy TEXT,
  quota_values TEXT,
  quota_split_notes TEXT,
  administrator_id INTEGER REFERENCES administrators(id),
  plan_other INTEGER NOT NULL DEFAULT 0,
  public_token TEXT,
  link_created_at TEXT,
  link_first_opened_at TEXT,
  link_last_opened_at TEXT,
  link_views INTEGER NOT NULL DEFAULT 0,
  link_seconds INTEGER NOT NULL DEFAULT 0,
  link_max_scroll INTEGER,
  link_advanced_at TEXT,
  link_advanced_note TEXT,
  consortium_kind TEXT,
  entry_value REAL,
  remaining_installments INTEGER,
  diagnostic_id INTEGER REFERENCES diagnostics(id),
  pricing TEXT,
  plan_model TEXT,
  area TEXT NOT NULL DEFAULT 'consorcio',
  description TEXT,
  sim_snapshot TEXT,
  link_questions INTEGER NOT NULL DEFAULT 0,
  link_last_question_at TEXT,
  link_last_question TEXT,
  pdf_count INTEGER NOT NULL DEFAULT 0,
  pdf_last_at TEXT,
  pdf_last_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_prop_opp ON proposals(opportunity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_proposals_public_token ON proposals(public_token) WHERE public_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS proposal_views (
  id INTEGER PRIMARY KEY,
  proposal_id INTEGER NOT NULL REFERENCES proposals(id),
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  max_scroll INTEGER NOT NULL DEFAULT 0,
  sections TEXT,
  device TEXT
);
CREATE INDEX IF NOT EXISTS idx_proposal_views ON proposal_views(proposal_id);

-- ---------------------------------------------------------------------
-- Pré-venda, vendas, cancelamentos e comissões
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pre_sales (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  proposal_id INTEGER REFERENCES proposals(id),
  plan_id INTEGER REFERENCES products(id),
  first_sale INTEGER NOT NULL DEFAULT 1,
  client_link_id INTEGER REFERENCES client_links(id),
  status TEXT NOT NULL DEFAULT 'link_gerado',
  sent_via TEXT,
  sent_at TEXT,
  accessed_at TEXT,
  completed_at TEXT,
  reviewed_at TEXT,
  credit_value REAL,
  term_months INTEGER,
  installment_value REAL,
  adhesion_number TEXT,
  adhesion_at TEXT,
  contract_sent_at TEXT,
  contract_signed_at TEXT,
  boleto_value REAL,
  boleto_due TEXT,
  boleto_issued_at TEXT,
  sale_id INTEGER,
  alert_status TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  notes TEXT,
  owner_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payment_method TEXT,
  payment_sent_at TEXT,
  payment_date TEXT,
  payment_attachment_id INTEGER,
  proof_by INTEGER,
  proof_at TEXT,
  signed_via TEXT,
  step_order TEXT
);
CREATE INDEX IF NOT EXISTS idx_presale_contact ON pre_sales(contact_id);

CREATE TABLE IF NOT EXISTS pre_sale_quotas (
  id INTEGER PRIMARY KEY,
  pre_sale_id INTEGER NOT NULL REFERENCES pre_sales(id),
  sale_id INTEGER REFERENCES sales(id),
  position INTEGER NOT NULL DEFAULT 1,
  credit_value REAL NOT NULL,
  group_code TEXT,
  quota_code TEXT,
  contract_number TEXT,
  allocated_on TEXT,
  allocated_by INTEGER REFERENCES users(id),
  contract_id INTEGER REFERENCES contracts(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_psq_presale ON pre_sale_quotas(pre_sale_id);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  proposal_id INTEGER REFERENCES proposals(id),
  pre_sale_id INTEGER REFERENCES pre_sales(id),
  plan_id INTEGER REFERENCES products(id),
  administrator_id INTEGER REFERENCES administrators(id),
  seller_id INTEGER REFERENCES users(id),
  category TEXT,
  credit_value REAL NOT NULL,
  term_months INTEGER,
  installment_value REAL,
  group_code TEXT,
  quota_code TEXT,
  adhesion_number TEXT,
  adhesion_date TEXT,
  boleto_value REAL,
  boleto_due TEXT,
  status TEXT NOT NULL DEFAULT 'aguardando_alocacao' CHECK (status IN ('aguardando_pagamento','aguardando_alocacao','confirmada','cancelada')),
  payment_date TEXT,
  payment_attachment_id INTEGER REFERENCES attachments(id),
  confirmed_at TEXT,
  confirmed_by INTEGER REFERENCES users(id),
  contract_id INTEGER REFERENCES contracts(id),
  cancelled_at TEXT,
  cancel_reason TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payment_method TEXT,
  allocation_checked_at TEXT,
  allocation_checked_by INTEGER,
  allocated_on TEXT,
  formalization_by INTEGER,
  quotas_count INTEGER,
  allocation_notes TEXT,
  alert_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_seller ON sales(seller_id, status);

CREATE TABLE IF NOT EXISTS cancellations (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  sale_id INTEGER NOT NULL UNIQUE REFERENCES sales(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  seller_id INTEGER REFERENCES users(id),
  responsible_id INTEGER REFERENCES users(id),
  cancelled_on TEXT NOT NULL,
  days_after_sale INTEGER,
  within_7_days INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  description TEXT NOT NULL,
  chargeback_total REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS commission_entries (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'comissao' CHECK (kind IN ('comissao','estorno','bonus')),
  installment_no INTEGER,
  competence TEXT NOT NULL,
  base_value REAL,
  pct REAL,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'prevista' CHECK (status IN ('prevista','liberada','paga','cancelada')),
  release_on TEXT,
  paid_at TEXT,
  paid_by INTEGER REFERENCES users(id),
  cancellation_id INTEGER REFERENCES cancellations(id),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comm_user ON commission_entries(user_id, competence);

-- ---------------------------------------------------------------------
-- Produtos contratados e pós-venda
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  proposal_id INTEGER REFERENCES proposals(id),
  product_id INTEGER REFERENCES products(id),
  category TEXT,
  administrator TEXT,
  group_code TEXT,
  quota_code TEXT,
  credit_value REAL,
  term_months INTEGER,
  contracted_at TEXT,
  quotas INTEGER,
  status TEXT,
  payment_modality TEXT,
  strategy TEXT,
  notes TEXT,
  owner_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sale_id INTEGER,
  contract_number TEXT,
  installment_value REAL,
  due_day INTEGER,
  first_due_date TEXT,
  contemplated_at TEXT,
  contemplation_type TEXT,
  bid_value REAL,
  acquired_asset TEXT,
  seller_id INTEGER REFERENCES users(id),
  sale_value REAL,
  installment_initial REAL,
  adhesion_date TEXT,
  next_readjustment_date TEXT,
  available_credit REAL,
  contemplation_credit REAL,
  net_to_pay REAL,
  client_choice TEXT,
  payment_method TEXT
);

CREATE TABLE IF NOT EXISTS finance_entries (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  contract_id INTEGER REFERENCES contracts(id),
  type TEXT NOT NULL DEFAULT 'parcela',
  installment_number INTEGER,
  description TEXT,
  due_date TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_vencer' CHECK (status IN ('a_vencer','pago','negociado','cancelado')),
  paid_at TEXT,
  paid_amount REAL,
  payment_method TEXT,
  notes TEXT,
  alert_task_id INTEGER REFERENCES tasks(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fin_contact ON finance_entries(contact_id);
CREATE INDEX IF NOT EXISTS idx_fin_due ON finance_entries(status, due_date);

CREATE TABLE IF NOT EXISTS finance_issues (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  contract_id INTEGER REFERENCES contracts(id),
  description TEXT NOT NULL,
  amount REAL,
  agreement TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','em_negociacao','resolvida')),
  opened_at TEXT NOT NULL,
  resolved_at TEXT,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS post_sale_items (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  contract_id INTEGER REFERENCES contracts(id),
  item TEXT NOT NULL,
  done_at TEXT,
  done_by INTEGER REFERENCES users(id),
  notes TEXT,
  skipped INTEGER NOT NULL DEFAULT 0,
  alerted_at TEXT,
  UNIQUE (contact_id, contract_id, item)
);

CREATE TABLE IF NOT EXISTS nps_surveys (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  contract_id INTEGER REFERENCES contracts(id),
  token_hash TEXT NOT NULL UNIQUE,
  token TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  first_access_at TEXT,
  last_access_at TEXT,
  answered_at TEXT,
  score INTEGER,
  answers TEXT,
  comment TEXT,
  cancelled_at TEXT,
  cancelled_by INTEGER REFERENCES users(id),
  cancel_reason TEXT,
  dissatisfaction_reason TEXT,
  treated_at TEXT,
  treated_by INTEGER REFERENCES users(id),
  treatment_notes TEXT,
  pillar_score REAL,
  open_answers TEXT,
  alert INTEGER NOT NULL DEFAULT 0,
  alert_reasons TEXT,
  alert_email_at TEXT,
  alert_email_status TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  treatment_feedback TEXT
);
CREATE INDEX IF NOT EXISTS idx_nps_contact ON nps_surveys(contact_id);

CREATE TABLE IF NOT EXISTS bid_strategies (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL UNIQUE REFERENCES contracts(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  will_bid INTEGER NOT NULL DEFAULT 0,
  bid_type TEXT,
  bid_pct REAL,
  use_embedded INTEGER NOT NULL DEFAULT 0,
  use_fgts INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  embedded_pct REAL,
  attachment_id INTEGER
);

CREATE TABLE IF NOT EXISTS bid_strategy_history (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  will_bid INTEGER NOT NULL DEFAULT 0,
  bid_type TEXT,
  bid_pct REAL,
  use_embedded INTEGER NOT NULL DEFAULT 0,
  use_fgts INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  embedded_pct REAL,
  attachment_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bid_hist_contract ON bid_strategy_history(contract_id, created_at);

-- ---------------------------------------------------------------------
-- Treinamentos
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS trainings (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'texto' CHECK (kind IN ('pdf','video','texto','link')),
  content TEXT,
  video_url TEXT,
  file BLOB,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER,
  required_roles TEXT NOT NULL DEFAULT '[]',
  due_days INTEGER,
  quiz TEXT NOT NULL DEFAULT '[]',
  pass_score INTEGER NOT NULL DEFAULT 70,
  duration_min INTEGER,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  track TEXT
);

CREATE TABLE IF NOT EXISTS training_progress (
  training_id INTEGER NOT NULL REFERENCES trainings(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  first_opened_at TEXT,
  last_opened_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  quiz_score INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (training_id, user_id)
);

-- ---------------------------------------------------------------------
-- Integrações
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS integrations (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','em_teste','ativa','erro','desativada')),
  config TEXT NOT NULL DEFAULT '{}',
  token_hash TEXT,
  token_hint TEXT,
  last_event_at TEXT,
  last_error TEXT,
  last_error_at TEXT,
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_logs (
  id INTEGER PRIMARY KEY,
  integration TEXT NOT NULL,
  event_type TEXT NOT NULL,
  external_id TEXT,
  status TEXT NOT NULL,
  message TEXT,
  payload TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intlog ON integration_logs(integration, created_at);

CREATE TABLE IF NOT EXISTS inbound_events (
  id INTEGER PRIMARY KEY,
  integration TEXT NOT NULL,
  external_id TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processado','sem_vinculo','erro','duplicado')),
  contact_id INTEGER REFERENCES contacts(id),
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbound ON inbound_events(integration, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS call_events (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'discadora',
  external_call_id TEXT,
  lead_ref TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  phone TEXT,
  phone_norm TEXT,
  started_at TEXT,
  ended_at TEXT,
  duration_seconds INTEGER,
  agent_ref TEXT,
  user_id INTEGER REFERENCES users(id),
  technical_status TEXT,
  result TEXT,
  result_raw TEXT,
  classification TEXT,
  recording_url TEXT,
  call_origin TEXT,
  raw_payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('vinculado','sem_vinculo','erro','descartado')),
  error_message TEXT,
  candidates TEXT,
  activity_id INTEGER REFERENCES activities(id),
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_call_status ON call_events(status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_call_external ON call_events(provider, external_call_id) WHERE external_call_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- Pessoas (RH)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','ferias','afastado','desligado')),
  status_since TEXT,
  status_until TEXT,
  status_reason TEXT,
  full_name TEXT NOT NULL,
  social_name TEXT,
  cpf TEXT,
  rg TEXT,
  rg_issuer TEXT,
  birth_date TEXT,
  sex TEXT,
  marital_status TEXT,
  nationality TEXT,
  mother_name TEXT,
  education TEXT,
  pis TEXT,
  ctps TEXT,
  ctps_series TEXT,
  phone TEXT,
  personal_email TEXT,
  corporate_email TEXT,
  cep TEXT,
  street TEXT,
  number TEXT,
  complement TEXT,
  district TEXT,
  city TEXT,
  state TEXT,
  emergency_name TEXT,
  emergency_relation TEXT,
  emergency_phone TEXT,
  job_title TEXT,
  job_function TEXT,
  team_id INTEGER REFERENCES teams(id),
  leader_id INTEGER REFERENCES employees(id),
  cost_center_id INTEGER REFERENCES fin_cost_centers(id),
  work_regime TEXT,
  work_location TEXT,
  admission_date TEXT,
  probation_end TEXT,
  termination_date TEXT,
  termination_type TEXT,
  termination_reason TEXT,
  contract_type TEXT NOT NULL DEFAULT 'clt' CHECK (contract_type IN ('clt','pj','estagio','prestador','socio')),
  pj_company_name TEXT,
  pj_trade_name TEXT,
  pj_cnpj TEXT,
  pj_municipal_reg TEXT,
  pj_tax_regime TEXT,
  internship_institution TEXT,
  internship_course TEXT,
  internship_supervisor TEXT,
  partner_share_pct REAL,
  work_schedule TEXT,
  weekly_hours REAL,
  daily_hours REAL,
  break_minutes INTEGER,
  time_tracking TEXT,
  pay_model TEXT NOT NULL DEFAULT 'fixa' CHECK (pay_model IN ('fixa','variavel','hibrida')),
  base_salary REAL,
  variable_description TEXT,
  variable_target REAL,
  variable_cap REAL,
  pay_day INTEGER,
  bank_name TEXT,
  bank_agency TEXT,
  bank_account TEXT,
  bank_account_type TEXT,
  pix_key TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);

CREATE TABLE IF NOT EXISTS employee_contracts (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  contract_type TEXT,
  title TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  ended_at TEXT,
  status TEXT NOT NULL DEFAULT 'vigente' CHECK (status IN ('vigente','encerrado','rascunho')),
  monthly_value REAL,
  notes TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  content BLOB,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emp_contracts ON employee_contracts(employee_id);

CREATE TABLE IF NOT EXISTS employee_benefits (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  kind TEXT NOT NULL CHECK (kind IN ('beneficio','desconto')),
  type TEXT NOT NULL,
  description TEXT,
  value_type TEXT NOT NULL DEFAULT 'valor' CHECK (value_type IN ('valor','percentual')),
  amount REAL,
  company_cost REAL,
  start_date TEXT,
  end_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emp_benefits ON employee_benefits(employee_id);

CREATE TABLE IF NOT EXISTS employee_files (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  category TEXT NOT NULL DEFAULT 'outro',
  title TEXT,
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emp_files ON employee_files(employee_id);

CREATE TABLE IF NOT EXISTS employee_history (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emp_history ON employee_history(employee_id, created_at);

-- ---------------------------------------------------------------------
-- Central de documentos
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS doc_folders (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES doc_folders(id),
  name TEXT NOT NULL,
  description TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  system INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_documents (
  id INTEGER PRIMARY KEY,
  folder_id INTEGER NOT NULL REFERENCES doc_folders(id),
  title TEXT NOT NULL,
  description TEXT,
  doc_number TEXT,
  issuer TEXT,
  issue_date TEXT,
  expires_at TEXT,
  tags TEXT,
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  previous_id INTEGER REFERENCES company_documents(id),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','substituido','arquivado')),
  expiry_alerted_at TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_company_docs ON company_documents(folder_id, status);

-- ---------------------------------------------------------------------
-- Produtos do lead, diagnóstico financeiro e IA Vero
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_products (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  area TEXT NOT NULL CHECK (area IN ('consorcio','planejamento','seguros','investimentos')),
  sub_type TEXT,
  description TEXT,
  value REAL,
  value_range TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'potencial' CHECK (status IN ('potencial','em_andamento','convertido','descartado')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_products ON lead_products(contact_id, area);

CREATE TABLE IF NOT EXISTS diagnostics (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  status TEXT NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','concluido')),
  data TEXT,
  summary TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  pricing TEXT
);
CREATE INDEX IF NOT EXISTS idx_diagnostics_contact ON diagnostics(contact_id);

CREATE TABLE IF NOT EXISTS ai_knowledge (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('objecao','pergunta','dica','mensagem')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  stage_key TEXT,
  area TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  likes INTEGER NOT NULL DEFAULT 0,
  dislikes INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  engine TEXT,
  rating INTEGER,
  created_at TEXT NOT NULL,
  thread TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_messages ON ai_messages(contact_id, user_id, id);

-- ---------------------------------------------------------------------
-- Comunicação (Inbox, Tickets e WhatsApp)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS chat_conversations (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('direta','grupo')),
  title TEXT,
  direct_key TEXT UNIQUE,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  last_message_at TEXT
);

CREATE TABLE IF NOT EXISTS chat_members (
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_read_id INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id),
  user_id INTEGER REFERENCES users(id),
  body TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  content BLOB,
  system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages ON chat_messages(conversation_id, id);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'outro',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('baixa','normal','alta','urgente')),
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','em_andamento','devolvido','concluido','cancelado')),
  requester_id INTEGER NOT NULL REFERENCES users(id),
  assignee_id INTEGER NOT NULL REFERENCES users(id),
  due_date TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  resolution TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON tickets(assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_tickets_requester ON tickets(requester_id, status);

CREATE TABLE IF NOT EXISTS ticket_events (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_events ON ticket_events(ticket_id, id);

CREATE TABLE IF NOT EXISTS ticket_files (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  event_id INTEGER REFERENCES ticket_events(id),
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_files ON ticket_files(ticket_id);

CREATE TABLE IF NOT EXISTS wa_conversations (
  id INTEGER PRIMARY KEY,
  wa_id TEXT NOT NULL UNIQUE,
  contact_id INTEGER REFERENCES contacts(id),
  profile_name TEXT,
  assigned_to INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','encerrada')),
  unread INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT,
  last_inbound_at TEXT,
  created_at TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'oficial',
  instance_id INTEGER REFERENCES wa_instances(id),
  peer TEXT,
  ai_status TEXT,
  ai_reason TEXT,
  ai_updated_at TEXT,
  ai_lock_at TEXT,
  ai_seen_id INTEGER,
  ai_turns INTEGER NOT NULL DEFAULT 0,
  ai_resume_at TEXT,
  lid TEXT
);
CREATE INDEX IF NOT EXISTS idx_wa_conv_assigned ON wa_conversations(assigned_to, last_message_at);
CREATE INDEX IF NOT EXISTS idx_wa_conv_contact ON wa_conversations(contact_id);
CREATE INDEX IF NOT EXISTS idx_wa_conv_instance ON wa_conversations(instance_id, last_message_at);
CREATE INDEX IF NOT EXISTS idx_wa_conv_lid ON wa_conversations(lid);
CREATE INDEX IF NOT EXISTS idx_wa_conv_peer ON wa_conversations(peer);

CREATE TABLE IF NOT EXISTS wa_messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES wa_conversations(id),
  wamid TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT,
  media_id TEXT,
  media_mime TEXT,
  filename TEXT,
  status TEXT NOT NULL DEFAULT 'pendente',
  error TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  status_at TEXT,
  media_store_id INTEGER REFERENCES wa_media(id),
  duration INTEGER,
  ai INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_wa_messages ON wa_messages(conversation_id, id);

-- ---------------------------------------------------------------------
-- Financeiro da empresa
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS fin_accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  bank TEXT,
  agency TEXT,
  number TEXT,
  pix_key TEXT,
  type TEXT NOT NULL DEFAULT 'corrente',
  opening_balance REAL NOT NULL DEFAULT 0,
  opening_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_cost_centers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_categories (
  id INTEGER PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('pagar','receber')),
  group_name TEXT,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_partners (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fornecedor' CHECK (kind IN ('fornecedor','pagador','ambos')),
  doc TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  administrator_id INTEGER REFERENCES administrators(id),
  default_category_id INTEGER REFERENCES fin_categories(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_payment_methods (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_titles (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('pagar','receber')),
  description TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pontual','parcelada','recorrente','assinatura')),
  partner_id INTEGER REFERENCES fin_partners(id),
  category_id INTEGER REFERENCES fin_categories(id),
  cost_center_id INTEGER REFERENCES fin_cost_centers(id),
  payment_method_id INTEGER REFERENCES fin_payment_methods(id),
  account_id INTEGER REFERENCES fin_accounts(id),
  responsible_id INTEGER REFERENCES users(id),
  total_value REAL,
  installment_value REAL,
  installments INTEGER,
  periodicity TEXT,
  first_due TEXT,
  end_date TEXT,
  renewal_date TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 1,
  invoice_number TEXT,
  invoice_date TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado','cancelado')),
  cancel_reason TEXT,
  renewal_alerted_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fin_titles_dir ON fin_titles(direction, status);

CREATE TABLE IF NOT EXISTS fin_installments (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES fin_titles(id),
  number INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','pago','cancelado')),
  paid_at TEXT,
  paid_amount REAL,
  paid_by INTEGER REFERENCES users(id),
  account_id INTEGER REFERENCES fin_accounts(id),
  payment_method_id INTEGER REFERENCES fin_payment_methods(id),
  file_id INTEGER,
  late_reason TEXT,
  late_reason_at TEXT,
  late_reason_by INTEGER REFERENCES users(id),
  alerted_at TEXT,
  reminded_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fin_inst_due ON fin_installments(status, due_date);
CREATE INDEX IF NOT EXISTS idx_fin_inst_title ON fin_installments(title_id);

CREATE TABLE IF NOT EXISTS fin_allocations (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES fin_titles(id),
  competence TEXT NOT NULL,
  amount REAL NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS fin_notes (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES fin_titles(id),
  installment_id INTEGER REFERENCES fin_installments(id),
  kind TEXT NOT NULL DEFAULT 'observacao',
  text TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_files (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES fin_titles(id),
  installment_id INTEGER REFERENCES fin_installments(id),
  kind TEXT NOT NULL DEFAULT 'comprovante',
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------
-- Outras
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS administrator_files (
  id INTEGER PRIMARY KEY,
  administrator_id INTEGER NOT NULL REFERENCES administrators(id),
  doc_type TEXT NOT NULL DEFAULT 'outro',
  title TEXT,
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  content BLOB NOT NULL,
  notes TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  removed_at TEXT,
  removed_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_administrator_files ON administrator_files(administrator_id);

CREATE TABLE IF NOT EXISTS blog_feed_items (
  id INTEGER PRIMARY KEY,
  source_id INTEGER REFERENCES blog_sources(id),
  kind TEXT NOT NULL CHECK (kind IN ('mercado','parceiro')),
  url TEXT NOT NULL,
  url_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT,
  content_html TEXT,
  image_url TEXT,
  author TEXT,
  published_at TEXT,
  collected_at TEXT NOT NULL,
  area TEXT,
  status TEXT NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','validada','aproveitada','descartada')),
  notes TEXT,
  manual INTEGER NOT NULL DEFAULT 0,
  community_sent_at TEXT,
  community_sent_by INTEGER REFERENCES users(id),
  post_id INTEGER REFERENCES blog_posts(id),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_blog_items_list ON blog_feed_items(kind, status, collected_at);
CREATE INDEX IF NOT EXISTS idx_blog_items_source ON blog_feed_items(source_id);

CREATE TABLE IF NOT EXISTS blog_media (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha TEXT NOT NULL,
  content BLOB NOT NULL,
  alt TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blog_metrics_daily (
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  cta INTEGER NOT NULL DEFAULT 0,
  leads INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (slug, day)
);
CREATE INDEX IF NOT EXISTS idx_blog_metrics_day ON blog_metrics_daily(day);

CREATE TABLE IF NOT EXISTS blog_posts (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  old_slugs TEXT NOT NULL DEFAULT '[]',
  title TEXT NOT NULL,
  excerpt TEXT,
  quick_answer TEXT,
  body_md TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'guia',
  tags TEXT NOT NULL DEFAULT '[]',
  author TEXT NOT NULL DEFAULT 'redacao',
  kind TEXT NOT NULL DEFAULT 'artigo' CHECK (kind IN ('artigo','noticia')),
  origin TEXT NOT NULL DEFAULT 'proprio' CHECK (origin IN ('proprio','mercado','parceiro','importado')),
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','revisao','agendado','publicado','arquivado')),
  source_name TEXT,
  source_url TEXT,
  noindex INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  seo_title TEXT,
  seo_description TEXT,
  cover_id INTEGER REFERENCES blog_media(id),
  cta_lp TEXT,
  cta_title TEXT,
  cta_text TEXT,
  cta_label TEXT,
  tools TEXT NOT NULL DEFAULT '[]',
  materials TEXT NOT NULL DEFAULT '[]',
  scheduled_at TEXT,
  published_at TEXT,
  first_published_at TEXT,
  views_base INTEGER NOT NULL DEFAULT 0,
  likes_total INTEGER NOT NULL DEFAULT 0,
  feed_item_id INTEGER,
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_blog_posts_status ON blog_posts(status, published_at);

CREATE TABLE IF NOT EXISTS blog_sources (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('mercado','parceiro')),
  name TEXT NOT NULL,
  site_url TEXT,
  feed_url TEXT,
  areas TEXT NOT NULL DEFAULT '[]',
  keywords TEXT,
  authorized INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_status TEXT,
  last_error TEXT,
  last_new INTEGER,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cont_letter_events (
  id INTEGER PRIMARY KEY,
  letter_id INTEGER NOT NULL REFERENCES cont_letters(id),
  run_id INTEGER,
  kind TEXT NOT NULL,
  changes TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cont_letter_events ON cont_letter_events(letter_id, id);

CREATE TABLE IF NOT EXISTS cont_letters (
  id INTEGER PRIMARY KEY,
  code TEXT,
  source_id INTEGER REFERENCES cont_sources(id),
  partner_id INTEGER REFERENCES cont_partners(id),
  external_key TEXT,
  administrator_name TEXT,
  administrator_id INTEGER REFERENCES administrators(id),
  segment TEXT NOT NULL DEFAULT 'imovel',
  credit REAL NOT NULL,
  down_payment REAL NOT NULL DEFAULT 0,
  term INTEGER,
  installment REAL,
  balance REAL,
  group_code TEXT,
  quota TEXT,
  status TEXT NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel','reservada','vendida','indisponivel')),
  origin TEXT NOT NULL DEFAULT 'coleta' CHECK (origin IN ('coleta','manual')),
  source_url TEXT,
  extracted_at TEXT,
  first_seen_at TEXT,
  last_seen_at TEXT,
  missing_since TEXT,
  stale INTEGER NOT NULL DEFAULT 0,
  confidence INTEGER,
  hash TEXT,
  raw TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cont_letters_key ON cont_letters(source_id, external_key);
CREATE INDEX IF NOT EXISTS idx_cont_letters_status ON cont_letters(status, segment);

CREATE TABLE IF NOT EXISTS cont_partners (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  site TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  notes TEXT,
  auth_mode TEXT NOT NULL DEFAULT 'none' CHECK (auth_mode IN ('none','form','json')),
  login_url TEXT,
  username TEXT,
  password_enc TEXT,
  login_user_field TEXT,
  login_pass_field TEXT,
  login_extra TEXT,
  login_token_path TEXT,
  login_token_header TEXT,
  login_token_prefix TEXT,
  login_steps TEXT,
  headers TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  trade_name TEXT,
  doc TEXT,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'vendedor',
  owner_name TEXT,
  owner_phone TEXT,
  support_name TEXT,
  support_phone TEXT,
  cep TEXT,
  state TEXT,
  city TEXT,
  street TEXT,
  district TEXT,
  number TEXT
);

CREATE TABLE IF NOT EXISTS cont_purchase_events (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES cont_purchases(id),
  kind TEXT NOT NULL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cont_purchase_events ON cont_purchase_events(purchase_id, id);

CREATE TABLE IF NOT EXISTS cont_purchases (
  id INTEGER PRIMARY KEY,
  code TEXT,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','lp')),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','recusada','em_analise','proposta','negociacao','comprada','perdida')),
  seller_name TEXT NOT NULL,
  seller_phone TEXT,
  seller_email TEXT,
  administrator_name TEXT,
  administrator_id INTEGER REFERENCES administrators(id),
  segment TEXT,
  group_code TEXT,
  quota TEXT,
  contemplated INTEGER NOT NULL DEFAULT 1,
  credit REAL,
  paid_installments INTEGER,
  remaining_installments INTEGER,
  installment REAL,
  balance REAL,
  paid_amount REAL,
  asking_price REAL,
  offered_price REAL,
  offer_valid_until TEXT,
  notes TEXT,
  extract_data TEXT,
  extract_name TEXT,
  extract_mime TEXT,
  extract_file TEXT,
  meta TEXT,
  approval_tokens TEXT,
  approval_expires_at TEXT,
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decided_via TEXT,
  decline_reason TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  owner_id INTEGER REFERENCES users(id),
  public_token TEXT,
  link_created_at TEXT,
  link_opened_at TEXT,
  link_views INTEGER NOT NULL DEFAULT 0,
  accepted_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cont_purchases_status ON cont_purchases(status, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cont_purchases_token ON cont_purchases(public_token);

CREATE TABLE IF NOT EXISTS cont_runs (
  id INTEGER PRIMARY KEY,
  source_id INTEGER REFERENCES cont_sources(id),
  partner_id INTEGER REFERENCES cont_partners(id),
  trigger TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'rodando' CHECK (status IN ('rodando','ok','alerta','erro')),
  pages INTEGER NOT NULL DEFAULT 0,
  found INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  missing INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  log TEXT,
  user_id INTEGER REFERENCES users(id),
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_cont_runs_source ON cont_runs(source_id, id);

CREATE TABLE IF NOT EXISTS cont_source_html (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL UNIQUE REFERENCES cont_sources(id),
  name TEXT,
  html TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cont_sources (
  id INTEGER PRIMARY KEY,
  partner_id INTEGER NOT NULL REFERENCES cont_partners(id),
  name TEXT NOT NULL,
  segment TEXT,
  mode TEXT NOT NULL DEFAULT 'html' CHECK (mode IN ('html','json')),
  url TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  body TEXT,
  headers TEXT,
  page_param TEXT,
  page_start INTEGER NOT NULL DEFAULT 1,
  max_pages INTEGER NOT NULL DEFAULT 1,
  item_path TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_status TEXT,
  last_count INTEGER,
  last_error TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  nav_mode TEXT,
  nav_xpath TEXT,
  nav_url TEXT,
  page_kind TEXT,
  card_open INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cont_sources_partner ON cont_sources(partner_id);

CREATE TABLE IF NOT EXISTS cont_terms (
  id INTEGER PRIMARY KEY,
  partner_id INTEGER REFERENCES cont_partners(id),
  kind TEXT NOT NULL CHECK (kind IN ('administradora','segmento')),
  term TEXT NOT NULL,
  term_key TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'igual' CHECK (mode IN ('igual','contem')),
  replacement TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cont_terms ON cont_terms(kind, partner_id);

CREATE TABLE IF NOT EXISTS ev_comments (
  id INTEGER PRIMARY KEY,
  external_id TEXT NOT NULL UNIQUE,
  profile_id INTEGER NOT NULL REFERENCES ev_profiles(id) ON DELETE CASCADE,
  post_id INTEGER REFERENCES ev_posts(id),
  pattern_id INTEGER REFERENCES ev_patterns(id) ON DELETE SET NULL,
  body TEXT,
  signal TEXT,
  reason TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  fit INTEGER NOT NULL DEFAULT 0,
  commented_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ev_comments_post ON ev_comments(post_id);
CREATE INDEX IF NOT EXISTS idx_ev_comments_profile ON ev_comments(profile_id);

CREATE TABLE IF NOT EXISTS ev_dms (
  id INTEGER PRIMARY KEY,
  external_id TEXT NOT NULL UNIQUE,
  event_id INTEGER NOT NULL REFERENCES ev_events(id) ON DELETE CASCADE,
  body TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ev_dms_event ON ev_dms(event_id, occurred_at);

CREATE TABLE IF NOT EXISTS ev_events (
  id INTEGER PRIMARY KEY,
  external_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  username TEXT NOT NULL,
  profile_id INTEGER REFERENCES ev_profiles(id) ON DELETE SET NULL,
  contact_id INTEGER REFERENCES contacts(id),
  trigger_id INTEGER REFERENCES ev_triggers(id) ON DELETE SET NULL,
  post_code TEXT,
  body TEXT,
  signal TEXT,
  reason TEXT,
  front TEXT,
  stage TEXT NOT NULL DEFAULT 'novo',
  source TEXT NOT NULL DEFAULT 'manual',
  occurred_at TEXT NOT NULL,
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ig_id TEXT,
  waiting_since TEXT
);
CREATE INDEX IF NOT EXISTS idx_ev_events_contact ON ev_events(contact_id);
CREATE INDEX IF NOT EXISTS idx_ev_events_profile ON ev_events(profile_id);
CREATE INDEX IF NOT EXISTS idx_ev_events_stage ON ev_events(stage, occurred_at);

CREATE TABLE IF NOT EXISTS ev_log (
  id INTEGER PRIMARY KEY,
  profile_id INTEGER REFERENCES ev_profiles(id) ON DELETE CASCADE,
  event_id INTEGER REFERENCES ev_events(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  detail TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ev_log_event ON ev_log(event_id);
CREATE INDEX IF NOT EXISTS idx_ev_log_profile ON ev_log(profile_id);

CREATE TABLE IF NOT EXISTS ev_messages (
  id INTEGER PRIMARY KEY,
  flow TEXT NOT NULL,
  channel TEXT NOT NULL,
  agent TEXT NOT NULL,
  persona TEXT NOT NULL DEFAULT 'ana',
  profile_id INTEGER REFERENCES ev_profiles(id) ON DELETE SET NULL,
  contact_id INTEGER REFERENCES contacts(id),
  event_id INTEGER REFERENCES ev_events(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  body_original TEXT,
  skeleton TEXT,
  status TEXT NOT NULL DEFAULT 'rascunho',
  refuse_reason TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  sent_by INTEGER REFERENCES users(id),
  sent_at TEXT,
  reply_body TEXT,
  reply_at TEXT,
  outcome TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  external_id TEXT,
  reply_ref TEXT,
  sending_at TEXT,
  send_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_ev_messages_contact ON ev_messages(contact_id);
CREATE INDEX IF NOT EXISTS idx_ev_messages_event ON ev_messages(event_id);
CREATE INDEX IF NOT EXISTS idx_ev_messages_ext ON ev_messages(external_id);
CREATE INDEX IF NOT EXISTS idx_ev_messages_profile ON ev_messages(profile_id);
CREATE INDEX IF NOT EXISTS idx_ev_messages_status ON ev_messages(flow, status);

CREATE TABLE IF NOT EXISTS ev_patterns (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  example TEXT NOT NULL,
  required TEXT,
  excluded TEXT,
  min_score INTEGER NOT NULL DEFAULT 60,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ev_post_tags (
  post_id INTEGER NOT NULL REFERENCES ev_posts(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_ev_tags ON ev_post_tags(tag);

CREATE TABLE IF NOT EXISTS ev_posts (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  url TEXT,
  owner TEXT,
  caption TEXT,
  kind TEXT NOT NULL DEFAULT 'valido',
  comments INTEGER,
  likes INTEGER,
  asked_word TEXT,
  posted_at TEXT,
  collected_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ev_profiles (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'garimpo',
  status TEXT NOT NULL DEFAULT 'novo',
  suggested INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  temperature TEXT,
  front TEXT,
  name TEXT,
  bio TEXT,
  link TEXT,
  phone TEXT,
  phone_norm TEXT,
  email TEXT,
  email_norm TEXT,
  city TEXT,
  notes TEXT,
  discard_reason TEXT,
  opted_out_at TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  enriched_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ig_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_ev_profiles_contact ON ev_profiles(contact_id);
CREATE INDEX IF NOT EXISTS idx_ev_profiles_ig ON ev_profiles(ig_id);
CREATE INDEX IF NOT EXISTS idx_ev_profiles_status ON ev_profiles(source, status);

CREATE TABLE IF NOT EXISTS ev_reviews (
  id INTEGER PRIMARY KEY,
  agent TEXT NOT NULL,
  ref_type TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (agent, ref_type, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_ev_reviews_at ON ev_reviews(created_at);

CREATE TABLE IF NOT EXISTS ev_spend (
  id INTEGER PRIMARY KEY,
  campaign TEXT NOT NULL,
  campaign_key TEXT NOT NULL,
  platform TEXT NOT NULL,
  day_from TEXT NOT NULL,
  day_to TEXT NOT NULL,
  amount REAL NOT NULL,
  impressions INTEGER,
  clicks INTEGER,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ev_spend_days ON ev_spend(day_to, day_from);

CREATE TABLE IF NOT EXISTS ev_triggers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comentario',
  post_code TEXT,
  keywords TEXT,
  public_reply TEXT,
  dm_body TEXT,
  front TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS installment_events (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  competence TEXT,
  kind TEXT NOT NULL,
  channel TEXT,
  notes TEXT,
  attachment_id INTEGER REFERENCES attachments(id),
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inst_events_contract ON installment_events(contract_id, created_at);

CREATE TABLE IF NOT EXISTS installment_records (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  competence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aguardando_validacao',
  amount REAL,
  paid_at TEXT,
  attachment_id INTEGER REFERENCES attachments(id),
  first_by INTEGER REFERENCES users(id),
  first_at TEXT,
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (contract_id, competence)
);

CREATE TABLE IF NOT EXISTS wa_agent_log (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES wa_conversations(id),
  contact_id INTEGER REFERENCES contacts(id),
  action TEXT NOT NULL,
  detail TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wa_agent_log ON wa_agent_log(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_agent_log_action ON wa_agent_log(action, created_at);

CREATE TABLE IF NOT EXISTS wa_automation_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  contact_id INTEGER REFERENCES contacts(id),
  task_id INTEGER REFERENCES tasks(id),
  user_id INTEGER REFERENCES users(id),
  phone TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  wamid TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wa_automation_ref ON wa_automation_log(kind, contact_id, task_id, user_id);
CREATE INDEX IF NOT EXISTS idx_wa_automation_status ON wa_automation_log(status, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_automation_wamid ON wa_automation_log(wamid);

CREATE TABLE IF NOT EXISTS wa_instance_access (
  instance_id INTEGER NOT NULL REFERENCES wa_instances(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  level TEXT NOT NULL CHECK (level IN ('nenhum','ver','enviar')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (instance_id, user_id)
);

CREATE TABLE IF NOT EXISTS wa_instances (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  instance_key TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'evolution',
  phone TEXT,
  profile_name TEXT,
  status TEXT NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','conectado','desconectado')),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  access_all TEXT NOT NULL DEFAULT 'nenhum' CHECK (access_all IN ('nenhum','ver','enviar')),
  only_known INTEGER NOT NULL DEFAULT 1,
  webhook_token TEXT NOT NULL,
  qr TEXT,
  qr_at TEXT,
  connected_at TEXT,
  last_event_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ignored_count INTEGER NOT NULL DEFAULT 0,
  ignored_at TEXT,
  ignored_reason TEXT,
  ignored_peer TEXT,
  ignored_seen TEXT,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wa_instances_owner ON wa_instances(owner_id);

CREATE TABLE IF NOT EXISTS wa_media (
  id INTEGER PRIMARY KEY,
  mime TEXT NOT NULL,
  filename TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------
-- Relacionamentos lógicos (usados pela aplicação, sem FOREIGN KEY declarada)
-- ---------------------------------------------------------------------
-- activities.call_event_id -> call_events.id
-- activities.ref_id -> (ref_type).id   (polimórfico: ref_type indica a tabela (proposal, contract, finance_entry, sale…))
-- administrators.portal_password_updated_by -> users.id
-- attachments.finance_entry_id -> finance_entries.id
-- audit_log.entity_id -> (entity).id   (polimórfico: entity indica a tabela)
-- audit_log.contact_id -> contacts.id   (cadastro afetado (para o histórico da ficha))
-- client_links.revoked_by -> users.id
-- contracts.sale_id -> sales.id   (venda que originou o produto contratado)
-- fin_installments.file_id -> fin_files.id   (comprovante da baixa)
-- pipeline_stages.training_id -> trainings.id
-- pre_sales.sale_id -> sales.id
-- pre_sales.payment_attachment_id -> attachments.id   (comprovante de pagamento)
-- pre_sales.proof_by -> users.id
-- sales.allocation_checked_by -> users.id
-- sales.formalization_by -> users.id
-- tasks.pre_sale_id -> pre_sales.id
-- tasks.sale_id -> sales.id
