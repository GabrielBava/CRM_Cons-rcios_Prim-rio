# Modelo de dados

Gerado por `scripts/ddl.js` (rode `node scripts/ddl.js` depois de mudar o esquema). O DDL completo está em [`DDL.sql`](DDL.sql).

**117 tabelas**, **310 chaves estrangeiras** declaradas e **17 relacionamentos lógicos** (sem FOREIGN KEY no banco, garantidos pela aplicação).

## Visão geral do fluxo comercial

```mermaid
erDiagram
  users ||--o{ contacts : "responsável"
  teams ||--o{ users : "equipe"
  contacts ||--o{ opportunities : "negócios"
  pipeline_stages ||--o{ opportunities : "etapa"
  opportunities ||--o{ stage_history : "histórico"
  opportunities ||--o{ r1_transcripts : "transcrições R1"
  contacts ||--o{ activities : "atividades"
  contacts ||--o{ tasks : "tarefas"
  opportunities ||--o{ simulations : "simulações"
  opportunities ||--o{ proposals : "propostas"
  products ||--o{ proposals : "plano"
  administrators ||--o{ products : "planos"
  proposals ||--o| pre_sales : "aceite"
  proposals ||--o{ proposal_views : "acessos do cliente"
  contacts ||--o{ referrals : "recomendações"
  pre_sales ||--o{ pre_sale_quotas : "cotas"
  pre_sales ||--o| sales : "comprovante"
  sales ||--o{ contracts : "cotas alocadas"
  sales ||--o{ commission_entries : "comissões"
  sales ||--o| cancellations : "cancelamento"
  contacts ||--o{ contracts : "produtos contratados"
  contracts ||--o{ finance_entries : "parcelas do cliente"
  contracts ||--o| bid_strategies : "estratégia de lance"
  contacts ||--o{ post_sale_items : "pós-venda"
  contacts ||--o{ nps_surveys : "NPS"
```

## Visão geral do financeiro da empresa

```mermaid
erDiagram
  fin_titles ||--o{ fin_installments : "ocorrências"
  fin_titles ||--o{ fin_allocations : "rateio por competência"
  fin_titles ||--o{ fin_notes : "observações"
  fin_titles ||--o{ fin_files : "arquivos"
  fin_partners ||--o{ fin_titles : "fornecedor / pagador"
  fin_categories ||--o{ fin_titles : "categoria"
  fin_cost_centers ||--o{ fin_titles : "centro de custo"
  fin_accounts ||--o{ fin_installments : "conta da baixa"
  fin_payment_methods ||--o{ fin_installments : "forma de pagamento"
  administrators ||--o{ fin_partners : "administradora"
  users ||--o{ fin_titles : "responsável"
```

## Chaves estrangeiras por tabela

### Acesso, configuração e auditoria

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `users` | `team_id` | `teams(id)` | — |
| `teams` | `leader_id` | `users(id)` | — |
| `sessions` | `user_id` | `users(id)` | — |
| `settings` | — | — | sem chave estrangeira |
| `options` | — | — | sem chave estrangeira |
| `counters` | — | — | sem chave estrangeira |
| `custom_fields` | — | — | sem chave estrangeira |
| `notifications` | `user_id` | `users(id)` | — |
| `audit_log` | `user_id` | `users(id)` | — |

### Cadastros (prospects, leads e clientes)

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `contacts` | `owner_id` | `users(id)` | — |
| `contacts` | `created_by` | `users(id)` | — |
| `contacts` | `updated_by` | `users(id)` | — |
| `contacts` | `merged_into_id` | `contacts(id)` | — |
| `contacts` | `referred_by_id` | `contacts(id)` | — |
| `contacts` | `assigned_by` | `users(id)` | — |
| `contacts` | `postsale_owner_id` | `users(id)` | — |
| `addresses` | `contact_id` | `contacts(id)` | — |
| `addresses` | `created_by` | `users(id)` | — |
| `company_contacts` | `company_id` | `contacts(id)` | — |
| `company_contacts` | `created_by` | `users(id)` | — |
| `partners` | `contact_id` | `contacts(id)` | — |
| `partners` | `created_by` | `users(id)` | — |
| `contact_origins` | `contact_id` | `contacts(id)` | — |
| `contact_origins` | `created_by` | `users(id)` | — |
| `consents` | `contact_id` | `contacts(id)` | — |
| `consents` | `company_contact_id` | `company_contacts(id)` | — |
| `consents` | `recorded_by` | `users(id)` | — |
| `data_requests` | `contact_id` | `contacts(id)` | — |
| `data_requests` | `created_by` | `users(id)` | — |
| `data_requests` | `resolved_by` | `users(id)` | — |
| `client_links` | `contact_id` | `contacts(id)` | — |
| `client_links` | `created_by` | `users(id)` | — |
| `attachments` | `contact_id` | `contacts(id)` | — |
| `attachments` | `proposal_id` | `proposals(id)` | — |
| `attachments` | `contract_id` | `contracts(id)` | — |
| `attachments` | `uploaded_by` | `users(id)` | — |
| `attachments` | `reviewed_by` | `users(id)` | — |
| `attachment_opportunities` | `attachment_id` | `attachments(id)` | — |
| `attachment_opportunities` | `opportunity_id` | `opportunities(id)` | — |
| `imports` | `created_by` | `users(id)` | — |
| `referrals` | `contact_id` | `contacts(id)` | — |
| `referrals` | `lead_contact_id` | `contacts(id)` | — |
| `referrals` | `registered_by` | `users(id)` | — |
| `referrals` | `created_by` | `users(id)` | — |

### Funil, atividades e distribuição

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `pipeline_stages` | — | — | sem chave estrangeira |
| `opportunities` | `contact_id` | `contacts(id)` | — |
| `opportunities` | `company_contact_id` | `company_contacts(id)` | — |
| `opportunities` | `product_id` | `products(id)` | — |
| `opportunities` | `stage_id` | `pipeline_stages(id)` | — |
| `opportunities` | `strategy_validated_by` | `users(id)` | — |
| `opportunities` | `owner_id` | `users(id)` | — |
| `opportunities` | `created_by` | `users(id)` | — |
| `opportunities` | `updated_by` | `users(id)` | — |
| `opportunities` | `triaged_by` | `users(id)` | — |
| `opportunities` | `co_owner_id` | `users(id)` | — |
| `opportunities` | `qualified_by` | `users(id)` | — |
| `opportunities` | `lost_from_stage_id` | `pipeline_stages(id)` | — |
| `stage_history` | `opportunity_id` | `opportunities(id)` | — |
| `stage_history` | `from_stage_id` | `pipeline_stages(id)` | — |
| `stage_history` | `to_stage_id` | `pipeline_stages(id)` | — |
| `stage_history` | `user_id` | `users(id)` | — |
| `r1_transcripts` | `opportunity_id` | `opportunities(id)` | — |
| `r1_transcripts` | `created_by` | `users(id)` | — |
| `activities` | `contact_id` | `contacts(id)` | — |
| `activities` | `company_contact_id` | `company_contacts(id)` | — |
| `activities` | `opportunity_id` | `opportunities(id)` | — |
| `activities` | `user_id` | `users(id)` | — |
| `activities` | `created_by` | `users(id)` | — |
| `tasks` | `contact_id` | `contacts(id)` | — |
| `tasks` | `opportunity_id` | `opportunities(id)` | — |
| `tasks` | `assigned_to` | `users(id)` | — |
| `tasks` | `created_by` | `users(id)` | — |
| `tasks` | `completed_by` | `users(id)` | — |
| `tasks` | `source_activity_id` | `activities(id)` | — |
| `tasks` | `proposal_id` | `proposals(id)` | — |
| `tasks` | `calendar_owner_id` | `users(id)` | — |
| `tasks` | `rescheduled_from` | `tasks(id)` | — |
| `distribution_log` | `contact_id` | `contacts(id)` | — |
| `distribution_log` | `from_user` | `users(id)` | — |
| `distribution_log` | `to_user` | `users(id)` | — |
| `distribution_log` | `by_user` | `users(id)` | — |
| `goals` | `user_id` | `users(id)` | — |
| `goals` | `team_id` | `teams(id)` | — |
| `goals` | `created_by` | `users(id)` | — |

### Catálogo: administradoras e planos

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `administrators` | — | — | sem chave estrangeira |
| `products` | `administrator_id` | `administrators(id)` | — |

### Simulações e propostas

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `simulations` | `contact_id` | `contacts(id)` | — |
| `simulations` | `opportunity_id` | `opportunities(id)` | — |
| `simulations` | `link_id` | `simulation_links(id)` | — |
| `simulations` | `user_id` | `users(id)` | — |
| `simulation_versions` | `simulation_id` | `simulations(id)` | — |
| `simulation_versions` | `created_by` | `users(id)` | — |
| `simulation_links` | `contact_id` | `contacts(id)` | — |
| `simulation_links` | `opportunity_id` | `opportunities(id)` | — |
| `simulation_links` | `created_by` | `users(id)` | — |
| `proposals` | `contact_id` | `contacts(id)` | — |
| `proposals` | `opportunity_id` | `opportunities(id)` | — |
| `proposals` | `simulation_id` | `simulations(id)` | — |
| `proposals` | `previous_id` | `proposals(id)` | — |
| `proposals` | `product_id` | `products(id)` | — |
| `proposals` | `owner_id` | `users(id)` | — |
| `proposals` | `created_by` | `users(id)` | — |
| `proposals` | `pdf_attachment_id` | `attachments(id)` | — |
| `proposals` | `accepted_by` | `users(id)` | — |
| `proposals` | `administrator_id` | `administrators(id)` | — |
| `proposals` | `diagnostic_id` | `diagnostics(id)` | — |
| `proposals` | `pdf_last_by` | `users(id)` | — |
| `proposal_views` | `proposal_id` | `proposals(id)` | — |

### Pré-venda, vendas, cancelamentos e comissões

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `pre_sales` | `contact_id` | `contacts(id)` | — |
| `pre_sales` | `opportunity_id` | `opportunities(id)` | — |
| `pre_sales` | `proposal_id` | `proposals(id)` | — |
| `pre_sales` | `plan_id` | `products(id)` | — |
| `pre_sales` | `client_link_id` | `client_links(id)` | — |
| `pre_sales` | `owner_id` | `users(id)` | — |
| `pre_sales` | `created_by` | `users(id)` | — |
| `pre_sale_quotas` | `pre_sale_id` | `pre_sales(id)` | — |
| `pre_sale_quotas` | `sale_id` | `sales(id)` | — |
| `pre_sale_quotas` | `allocated_by` | `users(id)` | — |
| `pre_sale_quotas` | `contract_id` | `contracts(id)` | — |
| `sales` | `contact_id` | `contacts(id)` | — |
| `sales` | `opportunity_id` | `opportunities(id)` | — |
| `sales` | `proposal_id` | `proposals(id)` | — |
| `sales` | `pre_sale_id` | `pre_sales(id)` | — |
| `sales` | `plan_id` | `products(id)` | — |
| `sales` | `administrator_id` | `administrators(id)` | — |
| `sales` | `seller_id` | `users(id)` | — |
| `sales` | `payment_attachment_id` | `attachments(id)` | — |
| `sales` | `confirmed_by` | `users(id)` | — |
| `sales` | `contract_id` | `contracts(id)` | — |
| `sales` | `created_by` | `users(id)` | — |
| `cancellations` | `sale_id` | `sales(id)` | — |
| `cancellations` | `contact_id` | `contacts(id)` | — |
| `cancellations` | `seller_id` | `users(id)` | — |
| `cancellations` | `responsible_id` | `users(id)` | — |
| `cancellations` | `created_by` | `users(id)` | — |
| `commission_entries` | `sale_id` | `sales(id)` | — |
| `commission_entries` | `user_id` | `users(id)` | — |
| `commission_entries` | `paid_by` | `users(id)` | — |
| `commission_entries` | `cancellation_id` | `cancellations(id)` | — |

### Produtos contratados e pós-venda

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `contracts` | `contact_id` | `contacts(id)` | — |
| `contracts` | `opportunity_id` | `opportunities(id)` | — |
| `contracts` | `proposal_id` | `proposals(id)` | — |
| `contracts` | `product_id` | `products(id)` | — |
| `contracts` | `owner_id` | `users(id)` | — |
| `contracts` | `created_by` | `users(id)` | — |
| `contracts` | `seller_id` | `users(id)` | — |
| `finance_entries` | `contact_id` | `contacts(id)` | — |
| `finance_entries` | `contract_id` | `contracts(id)` | — |
| `finance_entries` | `alert_task_id` | `tasks(id)` | — |
| `finance_entries` | `created_by` | `users(id)` | — |
| `finance_issues` | `contact_id` | `contacts(id)` | — |
| `finance_issues` | `contract_id` | `contracts(id)` | — |
| `finance_issues` | `created_by` | `users(id)` | — |
| `post_sale_items` | `contact_id` | `contacts(id)` | — |
| `post_sale_items` | `contract_id` | `contracts(id)` | — |
| `post_sale_items` | `done_by` | `users(id)` | — |
| `nps_surveys` | `contact_id` | `contacts(id)` | — |
| `nps_surveys` | `contract_id` | `contracts(id)` | — |
| `nps_surveys` | `created_by` | `users(id)` | — |
| `nps_surveys` | `cancelled_by` | `users(id)` | — |
| `nps_surveys` | `treated_by` | `users(id)` | — |
| `bid_strategies` | `contract_id` | `contracts(id)` | — |
| `bid_strategies` | `contact_id` | `contacts(id)` | — |
| `bid_strategies` | `updated_by` | `users(id)` | — |
| `bid_strategy_history` | `contract_id` | `contracts(id)` | — |
| `bid_strategy_history` | `contact_id` | `contacts(id)` | — |
| `bid_strategy_history` | `created_by` | `users(id)` | — |

### Treinamentos

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `trainings` | `created_by` | `users(id)` | — |
| `training_progress` | `training_id` | `trainings(id)` | — |
| `training_progress` | `user_id` | `users(id)` | — |

### Integrações

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `integrations` | `validated_by` | `users(id)` | — |
| `integration_logs` | — | — | sem chave estrangeira |
| `inbound_events` | `contact_id` | `contacts(id)` | — |
| `call_events` | `contact_id` | `contacts(id)` | — |
| `call_events` | `user_id` | `users(id)` | — |
| `call_events` | `activity_id` | `activities(id)` | — |

### Pessoas (RH)

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `employees` | `user_id` | `users(id)` | — |
| `employees` | `team_id` | `teams(id)` | — |
| `employees` | `leader_id` | `employees(id)` | — |
| `employees` | `cost_center_id` | `fin_cost_centers(id)` | — |
| `employees` | `created_by` | `users(id)` | — |
| `employee_contracts` | `employee_id` | `employees(id)` | — |
| `employee_contracts` | `created_by` | `users(id)` | — |
| `employee_benefits` | `employee_id` | `employees(id)` | — |
| `employee_files` | `employee_id` | `employees(id)` | — |
| `employee_files` | `uploaded_by` | `users(id)` | — |
| `employee_history` | `employee_id` | `employees(id)` | — |
| `employee_history` | `user_id` | `users(id)` | — |

### Central de documentos

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `doc_folders` | `parent_id` | `doc_folders(id)` | — |
| `doc_folders` | `created_by` | `users(id)` | — |
| `company_documents` | `folder_id` | `doc_folders(id)` | — |
| `company_documents` | `previous_id` | `company_documents(id)` | — |
| `company_documents` | `uploaded_by` | `users(id)` | — |

### Produtos do lead, diagnóstico financeiro e IA Vero

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `lead_products` | `contact_id` | `contacts(id)` | — |
| `lead_products` | `opportunity_id` | `opportunities(id)` | — |
| `lead_products` | `created_by` | `users(id)` | — |
| `diagnostics` | `contact_id` | `contacts(id)` | — |
| `diagnostics` | `opportunity_id` | `opportunities(id)` | — |
| `diagnostics` | `created_by` | `users(id)` | — |
| `ai_knowledge` | `created_by` | `users(id)` | — |
| `ai_messages` | `contact_id` | `contacts(id)` | — |
| `ai_messages` | `user_id` | `users(id)` | — |

### Comunicação (Inbox, Tickets e WhatsApp)

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `chat_conversations` | `created_by` | `users(id)` | — |
| `chat_members` | `conversation_id` | `chat_conversations(id)` | — |
| `chat_members` | `user_id` | `users(id)` | — |
| `chat_messages` | `conversation_id` | `chat_conversations(id)` | — |
| `chat_messages` | `user_id` | `users(id)` | — |
| `tickets` | `requester_id` | `users(id)` | — |
| `tickets` | `assignee_id` | `users(id)` | — |
| `tickets` | `contact_id` | `contacts(id)` | — |
| `ticket_events` | `ticket_id` | `tickets(id)` | — |
| `ticket_events` | `user_id` | `users(id)` | — |
| `ticket_files` | `ticket_id` | `tickets(id)` | — |
| `ticket_files` | `event_id` | `ticket_events(id)` | — |
| `ticket_files` | `uploaded_by` | `users(id)` | — |
| `wa_conversations` | `contact_id` | `contacts(id)` | — |
| `wa_conversations` | `assigned_to` | `users(id)` | — |
| `wa_conversations` | `instance_id` | `wa_instances(id)` | — |
| `wa_messages` | `conversation_id` | `wa_conversations(id)` | — |
| `wa_messages` | `user_id` | `users(id)` | — |
| `wa_messages` | `media_store_id` | `wa_media(id)` | — |

### Financeiro da empresa

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `fin_accounts` | — | — | sem chave estrangeira |
| `fin_cost_centers` | — | — | sem chave estrangeira |
| `fin_categories` | — | — | sem chave estrangeira |
| `fin_partners` | `administrator_id` | `administrators(id)` | — |
| `fin_partners` | `default_category_id` | `fin_categories(id)` | — |
| `fin_payment_methods` | — | — | sem chave estrangeira |
| `fin_titles` | `partner_id` | `fin_partners(id)` | — |
| `fin_titles` | `category_id` | `fin_categories(id)` | — |
| `fin_titles` | `cost_center_id` | `fin_cost_centers(id)` | — |
| `fin_titles` | `payment_method_id` | `fin_payment_methods(id)` | — |
| `fin_titles` | `account_id` | `fin_accounts(id)` | — |
| `fin_titles` | `responsible_id` | `users(id)` | — |
| `fin_titles` | `created_by` | `users(id)` | — |
| `fin_installments` | `title_id` | `fin_titles(id)` | — |
| `fin_installments` | `paid_by` | `users(id)` | — |
| `fin_installments` | `account_id` | `fin_accounts(id)` | — |
| `fin_installments` | `payment_method_id` | `fin_payment_methods(id)` | — |
| `fin_installments` | `late_reason_by` | `users(id)` | — |
| `fin_allocations` | `title_id` | `fin_titles(id)` | — |
| `fin_notes` | `title_id` | `fin_titles(id)` | — |
| `fin_notes` | `installment_id` | `fin_installments(id)` | — |
| `fin_notes` | `user_id` | `users(id)` | — |
| `fin_files` | `title_id` | `fin_titles(id)` | — |
| `fin_files` | `installment_id` | `fin_installments(id)` | — |
| `fin_files` | `uploaded_by` | `users(id)` | — |

### Outras

| Tabela | Coluna | Referência | Regra |
|---|---|---|---|
| `administrator_files` | `administrator_id` | `administrators(id)` | — |
| `administrator_files` | `uploaded_by` | `users(id)` | — |
| `administrator_files` | `removed_by` | `users(id)` | — |
| `blog_feed_items` | `source_id` | `blog_sources(id)` | — |
| `blog_feed_items` | `community_sent_by` | `users(id)` | — |
| `blog_feed_items` | `post_id` | `blog_posts(id)` | — |
| `blog_feed_items` | `reviewed_by` | `users(id)` | — |
| `blog_feed_items` | `created_by` | `users(id)` | — |
| `blog_media` | `created_by` | `users(id)` | — |
| `blog_metrics_daily` | — | — | sem chave estrangeira |
| `blog_posts` | `cover_id` | `blog_media(id)` | — |
| `blog_posts` | `created_by` | `users(id)` | — |
| `blog_posts` | `updated_by` | `users(id)` | — |
| `blog_sources` | `created_by` | `users(id)` | — |
| `cont_letter_events` | `letter_id` | `cont_letters(id)` | — |
| `cont_letter_events` | `user_id` | `users(id)` | — |
| `cont_letters` | `source_id` | `cont_sources(id)` | — |
| `cont_letters` | `partner_id` | `cont_partners(id)` | — |
| `cont_letters` | `administrator_id` | `administrators(id)` | — |
| `cont_letters` | `created_by` | `users(id)` | — |
| `cont_partners` | `created_by` | `users(id)` | — |
| `cont_purchase_events` | `purchase_id` | `cont_purchases(id)` | — |
| `cont_purchase_events` | `user_id` | `users(id)` | — |
| `cont_purchases` | `administrator_id` | `administrators(id)` | — |
| `cont_purchases` | `decided_by` | `users(id)` | — |
| `cont_purchases` | `contact_id` | `contacts(id)` | — |
| `cont_purchases` | `owner_id` | `users(id)` | — |
| `cont_purchases` | `created_by` | `users(id)` | — |
| `cont_runs` | `source_id` | `cont_sources(id)` | — |
| `cont_runs` | `partner_id` | `cont_partners(id)` | — |
| `cont_runs` | `user_id` | `users(id)` | — |
| `cont_source_html` | `source_id` | `cont_sources(id)` | — |
| `cont_source_html` | `created_by` | `users(id)` | — |
| `cont_sources` | `partner_id` | `cont_partners(id)` | — |
| `cont_sources` | `created_by` | `users(id)` | — |
| `cont_terms` | `partner_id` | `cont_partners(id)` | — |
| `cont_terms` | `created_by` | `users(id)` | — |
| `ev_comments` | `profile_id` | `ev_profiles(id)` | ON DELETE CASCADE |
| `ev_comments` | `post_id` | `ev_posts(id)` | — |
| `ev_comments` | `pattern_id` | `ev_patterns(id)` | ON DELETE SET NULL |
| `ev_dms` | `event_id` | `ev_events(id)` | ON DELETE CASCADE |
| `ev_events` | `profile_id` | `ev_profiles(id)` | ON DELETE SET NULL |
| `ev_events` | `contact_id` | `contacts(id)` | — |
| `ev_events` | `trigger_id` | `ev_triggers(id)` | ON DELETE SET NULL |
| `ev_log` | `profile_id` | `ev_profiles(id)` | ON DELETE CASCADE |
| `ev_log` | `event_id` | `ev_events(id)` | ON DELETE CASCADE |
| `ev_log` | `user_id` | `users(id)` | — |
| `ev_messages` | `profile_id` | `ev_profiles(id)` | ON DELETE SET NULL |
| `ev_messages` | `contact_id` | `contacts(id)` | — |
| `ev_messages` | `event_id` | `ev_events(id)` | ON DELETE SET NULL |
| `ev_messages` | `approved_by` | `users(id)` | — |
| `ev_messages` | `sent_by` | `users(id)` | — |
| `ev_messages` | `created_by` | `users(id)` | — |
| `ev_patterns` | `created_by` | `users(id)` | — |
| `ev_post_tags` | `post_id` | `ev_posts(id)` | ON DELETE CASCADE |
| `ev_posts` | — | — | sem chave estrangeira |
| `ev_profiles` | `contact_id` | `contacts(id)` | — |
| `ev_reviews` | `user_id` | `users(id)` | — |
| `ev_spend` | `created_by` | `users(id)` | — |
| `ev_triggers` | `created_by` | `users(id)` | — |
| `installment_events` | `contract_id` | `contracts(id)` | — |
| `installment_events` | `contact_id` | `contacts(id)` | — |
| `installment_events` | `attachment_id` | `attachments(id)` | — |
| `installment_events` | `user_id` | `users(id)` | — |
| `installment_records` | `contract_id` | `contracts(id)` | — |
| `installment_records` | `contact_id` | `contacts(id)` | — |
| `installment_records` | `attachment_id` | `attachments(id)` | — |
| `installment_records` | `first_by` | `users(id)` | — |
| `installment_records` | `validated_by` | `users(id)` | — |
| `wa_agent_log` | `conversation_id` | `wa_conversations(id)` | — |
| `wa_agent_log` | `contact_id` | `contacts(id)` | — |
| `wa_automation_log` | `contact_id` | `contacts(id)` | — |
| `wa_automation_log` | `task_id` | `tasks(id)` | — |
| `wa_automation_log` | `user_id` | `users(id)` | — |
| `wa_instance_access` | `instance_id` | `wa_instances(id)` | ON DELETE CASCADE |
| `wa_instance_access` | `user_id` | `users(id)` | — |
| `wa_instances` | `owner_id` | `users(id)` | — |
| `wa_media` | — | — | sem chave estrangeira |

## Relacionamentos lógicos (sem FOREIGN KEY declarada)

Colunas acrescentadas por migração (o SQLite não permite incluir chave estrangeira em coluna existente) ou polimórficas. A aplicação valida esses vínculos.

| Tabela | Coluna | Referência | Observação |
|---|---|---|---|
| `activities` | `call_event_id` | `call_events(id)` | — |
| `activities` | `ref_id` | `(ref_type)(id)` | polimórfico: ref_type indica a tabela (proposal, contract, finance_entry, sale…) |
| `administrators` | `portal_password_updated_by` | `users(id)` | — |
| `attachments` | `finance_entry_id` | `finance_entries(id)` | — |
| `audit_log` | `entity_id` | `(entity)(id)` | polimórfico: entity indica a tabela |
| `audit_log` | `contact_id` | `contacts(id)` | cadastro afetado (para o histórico da ficha) |
| `client_links` | `revoked_by` | `users(id)` | — |
| `contracts` | `sale_id` | `sales(id)` | venda que originou o produto contratado |
| `fin_installments` | `file_id` | `fin_files(id)` | comprovante da baixa |
| `pipeline_stages` | `training_id` | `trainings(id)` | — |
| `pre_sales` | `sale_id` | `sales(id)` | — |
| `pre_sales` | `payment_attachment_id` | `attachments(id)` | comprovante de pagamento |
| `pre_sales` | `proof_by` | `users(id)` | — |
| `sales` | `allocation_checked_by` | `users(id)` | — |
| `sales` | `formalization_by` | `users(id)` | — |
| `tasks` | `pre_sale_id` | `pre_sales(id)` | — |
| `tasks` | `sale_id` | `sales(id)` | — |

## Colunas por tabela

### Acesso, configuração e auditoria

**`users`** — `id` (PK), `name`, `email`, `password_hash`, `role`, `team_id` (FK), `dialer_agent_ref`, `active`, `created_at`, `updated_at`, `last_login_at`, `modules`, `phone`, `whatsapp`, `job_title`, `birth_date`, `photo`, `bio`, `specialties`, `pix_key`, `professional_reg`, `password_changed_at`, `must_change_password`, `onboarding`, `google_refresh_token_enc`, `google_email`, `google_connected_at`, `google_sub`, `google_scopes`

**`teams`** — `id` (PK), `name`, `created_at`, `leader_id` (FK)

**`sessions`** — `token_hash` (PK), `user_id` (FK), `created_at`, `expires_at`

**`settings`** — `key` (PK), `value`

**`options`** — `id` (PK), `list`, `value`, `label`, `position`, `active`, `flags`

**`counters`** — `name` (PK), `value`

**`custom_fields`** — `id` (PK), `entity`, `key`, `label`, `type`, `options`, `position`, `active`

**`notifications`** — `id` (PK), `user_id` (FK), `kind`, `level`, `title`, `body`, `link`, `created_at`, `read_at`

**`audit_log`** — `id` (PK), `entity`, `entity_id`, `contact_id`, `action`, `changes`, `user_id` (FK), `created_at`

### Cadastros (prospects, leads e clientes)

**`contacts`** — `id` (PK), `code`, `uid`, `kind`, `relationship`, `lead_status`, `client_status`, `name`, `trade_name`, `legal_name`, `doc`, `state_registration`, `phone1`, `phone1_norm`, `phone2`, `phone2_norm`, `whatsapp`, `whatsapp_norm`, `email`, `email_norm`, `city`, `state`, `birth_date`, `profession`, `segment`, `company_size`, `website`, `origin`, `campaign`, `first_contact_at`, `initial_notes`, `pref_channel`, `pref_time`, `pref_phone`, `pref_frequency`, `contact_restriction`, `pref_updated_at`, `pref_source`, `optouts`, `custom`, `owner_id` (FK), `created_by` (FK), `updated_by` (FK), `created_at`, `updated_at`, `converted_at`, `merged_into_id` (FK), `anonymized_at`, `rg`, `birthplace`, `nationality`, `sex`, `marital_status`, `property_regime`, `mother_name`, `income_range`, `net_worth_range`, `spouse_name`, `spouse_doc`, `spouse_profession`, `spouse_income_range`, `opening_date`, `main_activity`, `revenue_range`, `temperature`, `referred_by_id` (FK), `nps_score`, `nps_comment`, `nps_at`, `active`, `inactive_reason`, `inactivated_at`, `assigned_at`, `assigned_by` (FK), `postsale_owner_id` (FK), `postsale_started_at`, `rg_issuer`, `bank_name`, `bank_agency`, `bank_account`, `pay_first_method`, `pay_method`, `confirm_call_at`, `referral_status`, `referral_status_at`, `referral_token_hash`, `referral_token`, `referral_link_expires_at`, `referral_link_sent_at`

**`addresses`** — `id` (PK), `contact_id` (FK), `type`, `is_primary`, `cep`, `street`, `number`, `complement`, `district`, `city`, `state`, `ibge`, `created_by` (FK), `created_at`, `updated_at`, `notes`

**`company_contacts`** — `id` (PK), `company_id` (FK), `name`, `role`, `email`, `email_norm`, `phone`, `phone_norm`, `whatsapp`, `whatsapp_norm`, `is_primary`, `pref_channel`, `pref_time`, `optouts`, `notes`, `active`, `created_by` (FK), `created_at`, `updated_at`

**`partners`** — `id` (PK), `contact_id` (FK), `name`, `doc`, `relation`, `share_pct`, `email`, `phone`, `is_legal_rep`, `active`, `created_by` (FK), `created_at`, `updated_at`

**`contact_origins`** — `id` (PK), `contact_id` (FK), `origin`, `campaign_name`, `platform`, `platform_lead_id`, `campaign_id`, `adset_id`, `ad_id`, `received_at`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `other_params`, `source_ref`, `created_by` (FK), `created_at`

**`consents`** — `id` (PK), `contact_id` (FK), `company_contact_id` (FK), `channel`, `status`, `source`, `notes`, `recorded_at`, `recorded_by` (FK)

**`data_requests`** — `id` (PK), `contact_id` (FK), `type`, `status`, `details`, `resolution`, `requested_at`, `resolved_at`, `created_by` (FK), `resolved_by` (FK)

**`client_links`** — `id` (PK), `token_hash`, `contact_id` (FK), `created_by` (FK), `created_at`, `expires_at`, `last_used_at`, `submissions`, `revoked_at`, `token`, `first_used_at`, `access_count`, `revoked_by`, `revoke_reason`, `verify_hash`, `verify_expires_at`, `verify_fails`, `verify_locked_until`, `verified_at`, `draft`, `draft_at`, `consent_at`, `consents`, `support_count`, `support_last_at`

**`attachments`** — `id` (PK), `contact_id` (FK), `proposal_id` (FK), `contract_id` (FK), `finance_entry_id`, `doc_type`, `filename`, `mime`, `size`, `content`, `status`, `valid_until`, `notes`, `source`, `uploaded_by` (FK), `reviewed_by` (FK), `reviewed_at`, `created_at`, `description`, `purpose`

**`attachment_opportunities`** — `attachment_id` (PK) (FK), `opportunity_id` (PK) (FK)

**`imports`** — `id` (PK), `filename`, `origin`, `campaign`, `mapping`, `total_rows`, `created_count`, `duplicate_count`, `error_count`, `errors`, `created_by` (FK), `created_at`

**`referrals`** — `id` (PK), `contact_id` (FK), `name`, `phone`, `whatsapp`, `email`, `recommended_by`, `notes`, `source`, `position`, `lead_contact_id` (FK), `registered_at`, `registered_by` (FK), `removed_at`, `created_by` (FK), `created_at`, `updated_at`, `via`, `proximity`, `known_from`, `prior_notice`, `best_contact`, `consent_at`

### Funil, atividades e distribuição

**`pipeline_stages`** — `id` (PK), `name`, `position`, `kind`, `active`, `created_at`, `key`, `playbook`, `rot_days`, `training_id`

**`opportunities`** — `id` (PK), `code`, `uid`, `contact_id` (FK), `company_contact_id` (FK), `title`, `product_id` (FK), `stage_id` (FK), `status`, `priority`, `credit_category`, `credit_value`, `term_months`, `installment_min`, `installment_max`, `quotas`, `payment_modality`, `strategy`, `strategy_validated_by` (FK), `strategy_validated_at`, `contemplation_type`, `bid_own_resources`, `fgts_available`, `embedded_bid_interest`, `urgency`, `objective`, `qualification_criteria`, `next_action`, `next_action_at`, `lost_reason`, `lost_notes`, `pause_reason`, `custom`, `stage_entered_at`, `last_activity_at`, `closed_at`, `owner_id` (FK), `created_by` (FK), `updated_by` (FK), `created_at`, `updated_at`, `triage`, `triaged_at`, `triaged_by` (FK), `objective_type`, `product_type`, `credit_purpose`, `financial_moment`, `employment_type`, `has_fgts`, `decision_maker`, `existing_products`, `existing_consortium_value`, `existing_consortium_admin`, `existing_financing_balance`, `existing_financing_cet`, `existing_financing_bank`, `credit_purpose_type`, `has_bid_resources`, `had_consortium`, `has_financing`, `decision_notes`, `housing_purpose`, `bid_source`, `has_property`, `property_type`, `property_value`, `property_free_liens`, `pays_rent`, `rent_value`, `temperature`, `temperature_reason`, `business_area`, `r1_won_at`, `co_owner_id` (FK), `expected_close_date`, `qualified_at`, `qualified_by` (FK), `lost_from_stage_id` (FK)

**`stage_history`** — `id` (PK), `opportunity_id` (FK), `from_stage_id` (FK), `to_stage_id` (FK), `from_stage_name`, `to_stage_name`, `seconds_in_previous`, `reason`, `user_id` (FK), `moved_at`

**`r1_transcripts`** — `id` (PK), `opportunity_id` (FK), `filename`, `content`, `fields`, `applied`, `created_by` (FK), `created_at`

**`activities`** — `id` (PK), `contact_id` (FK), `company_contact_id` (FK), `opportunity_id` (FK), `type`, `channel`, `direction`, `result`, `duration_seconds`, `notes`, `next_action`, `return_at`, `occurred_at`, `source`, `external_id`, `call_event_id`, `ref_type`, `ref_id`, `user_id` (FK), `created_by` (FK), `created_at`

**`tasks`** — `id` (PK), `contact_id` (FK), `opportunity_id` (FK), `type`, `title`, `notes`, `due_at`, `status`, `outcome`, `assigned_to` (FK), `created_by` (FK), `created_at`, `updated_at`, `completed_at`, `completed_by` (FK), `source_activity_id` (FK), `priority`, `proposal_id` (FK), `cadence_step`, `pre_sale_id`, `sale_id`, `ends_at`, `attendee_email`, `meeting_url`, `google_event_id`, `calendar_status`, `attendance_status`, `attendance_checked_at`, `attendance_detail`, `attended_at`, `calendar_owner_id` (FK), `confirmation_sent_at`, `meeting_kind`, `rescheduled_from` (FK), `confirmed_at`, `confirm_requested_at`

**`distribution_log`** — `id` (PK), `contact_id` (FK), `from_user` (FK), `to_user` (FK), `method`, `by_user` (FK), `created_at`

**`goals`** — `id` (PK), `month`, `scope`, `user_id` (FK), `team_id` (FK), `target_credit`, `target_sales`, `created_by` (FK), `updated_at`

### Catálogo: administradoras e planos

**`administrators`** — `id` (PK), `code`, `name`, `cnpj`, `website`, `portal_url`, `portal_login`, `direct_name`, `direct_phone`, `direct_email`, `commercial_name`, `commercial_phone`, `commercial_email`, `manager_name`, `manager_phone`, `manager_email`, `payout_day`, `payout_method`, `payout_policy`, `payout_schedule`, `commission_schedule`, `chargeback_policy`, `notes`, `active`, `created_at`, `updated_at`, `portal_password_enc`, `portal_password_updated_at`, `portal_password_updated_by`, `assembly_day`, `deadline_day`

**`products`** — `id` (PK), `name`, `category`, `administrator`, `description`, `active`, `created_at`, `updated_at`, `administrator_id` (FK), `plan_code`, `admin_fee_pct`, `reserve_fund_pct`, `term_months`, `term_options`, `embedded_bid`, `embedded_bid_pct`, `fixed_bid`, `fixed_bid_pct`, `adhesion`, `adhesion_pct`, `adhesion_months`, `insurance_pct`, `readjustment_index`, `readjustment_other`, `credit_min`, `credit_max`, `credit_step`, `commission_schedule`, `notes`, `group_code`, `person_type`, `committee`, `group_status`, `readjustment_rate`, `installment_modes`, `reducer_other_pct`, `reducer_base`, `bid_base`, `fidelity_bid`, `fidelity_pct`, `fidelity_month`, `assembly_day`, `deadline_day`

### Simulações e propostas

**`simulations`** — `id` (PK), `code`, `contact_id` (FK), `opportunity_id` (FK), `link_id` (FK), `external_id`, `source`, `credit_value`, `term_months`, `installment`, `payment_modality`, `strategy`, `view_url`, `status`, `version`, `notes`, `raw_payload`, `user_id` (FK), `created_at`, `updated_at`

**`simulation_versions`** — `id` (PK), `simulation_id` (FK), `version`, `snapshot`, `created_at`, `created_by` (FK)

**`simulation_links`** — `id` (PK), `token_hash`, `contact_id` (FK), `opportunity_id` (FK), `created_by` (FK), `origin_screen`, `created_at`, `expires_at`, `first_used_at`, `last_used_at`, `revoked_at`

**`proposals`** — `id` (PK), `code`, `contact_id` (FK), `opportunity_id` (FK), `simulation_id` (FK), `version`, `previous_id` (FK), `product_id` (FK), `credit_value`, `term_months`, `initial_installment`, `payment_modality`, `admin_fee_pct`, `reserve_fund_pct`, `insurance_pct`, `other_costs`, `readjustment_index`, `readjustment_assumptions`, `strategy`, `status`, `link_url`, `valid_until`, `notes`, `presented_at`, `owner_id` (FK), `created_by` (FK), `created_at`, `updated_at`, `simulator_token_hash`, `simulator_token_expires_at`, `generated_at`, `pdf_attachment_id` (FK), `accepted_at`, `accepted_channel`, `accepted_by` (FK), `refusal_reason`, `category`, `sent_channel`, `last_response_at`, `last_response`, `refusal_notes`, `refused_at`, `retake_at`, `has_adhesion`, `adhesion_pct`, `adhesion_months`, `reducer_pct`, `readjustment_rate`, `bid_deduction`, `contemplation_month`, `embedded_bid_pct`, `quotas`, `quota_split_strategy`, `quota_values`, `quota_split_notes`, `administrator_id` (FK), `plan_other`, `public_token`, `link_created_at`, `link_first_opened_at`, `link_last_opened_at`, `link_views`, `link_seconds`, `link_max_scroll`, `link_advanced_at`, `link_advanced_note`, `consortium_kind`, `entry_value`, `remaining_installments`, `diagnostic_id` (FK), `pricing`, `plan_model`, `area`, `description`, `sim_snapshot`, `link_questions`, `link_last_question_at`, `link_last_question`, `pdf_count`, `pdf_last_at`, `pdf_last_by` (FK)

**`proposal_views`** — `id` (PK), `proposal_id` (FK), `started_at`, `last_seen_at`, `seconds`, `max_scroll`, `sections`, `device`

### Pré-venda, vendas, cancelamentos e comissões

**`pre_sales`** — `id` (PK), `code`, `contact_id` (FK), `opportunity_id` (FK), `proposal_id` (FK), `plan_id` (FK), `first_sale`, `client_link_id` (FK), `status`, `sent_via`, `sent_at`, `accessed_at`, `completed_at`, `reviewed_at`, `credit_value`, `term_months`, `installment_value`, `adhesion_number`, `adhesion_at`, `contract_sent_at`, `contract_signed_at`, `boleto_value`, `boleto_due`, `boleto_issued_at`, `sale_id`, `alert_status`, `cancelled_at`, `cancel_reason`, `notes`, `owner_id` (FK), `created_by` (FK), `created_at`, `updated_at`, `payment_method`, `payment_sent_at`, `payment_date`, `payment_attachment_id`, `proof_by`, `proof_at`, `signed_via`, `step_order`

**`pre_sale_quotas`** — `id` (PK), `pre_sale_id` (FK), `sale_id` (FK), `position`, `credit_value`, `group_code`, `quota_code`, `contract_number`, `allocated_on`, `allocated_by` (FK), `contract_id` (FK), `created_at`, `updated_at`

**`sales`** — `id` (PK), `code`, `contact_id` (FK), `opportunity_id` (FK), `proposal_id` (FK), `pre_sale_id` (FK), `plan_id` (FK), `administrator_id` (FK), `seller_id` (FK), `category`, `credit_value`, `term_months`, `installment_value`, `group_code`, `quota_code`, `adhesion_number`, `adhesion_date`, `boleto_value`, `boleto_due`, `status`, `payment_date`, `payment_attachment_id` (FK), `confirmed_at`, `confirmed_by` (FK), `contract_id` (FK), `cancelled_at`, `cancel_reason`, `notes`, `created_by` (FK), `created_at`, `updated_at`, `payment_method`, `allocation_checked_at`, `allocation_checked_by`, `allocated_on`, `formalization_by`, `quotas_count`, `allocation_notes`, `alert_sent_at`

**`cancellations`** — `id` (PK), `code`, `sale_id` (FK), `contact_id` (FK), `seller_id` (FK), `responsible_id` (FK), `cancelled_on`, `days_after_sale`, `within_7_days`, `reason`, `description`, `chargeback_total`, `created_by` (FK), `created_at`

**`commission_entries`** — `id` (PK), `sale_id` (FK), `user_id` (FK), `kind`, `installment_no`, `competence`, `base_value`, `pct`, `amount`, `status`, `release_on`, `paid_at`, `paid_by` (FK), `cancellation_id` (FK), `notes`, `created_at`, `updated_at`

### Produtos contratados e pós-venda

**`contracts`** — `id` (PK), `code`, `contact_id` (FK), `opportunity_id` (FK), `proposal_id` (FK), `product_id` (FK), `category`, `administrator`, `group_code`, `quota_code`, `credit_value`, `term_months`, `contracted_at`, `quotas`, `status`, `payment_modality`, `strategy`, `notes`, `owner_id` (FK), `created_by` (FK), `created_at`, `updated_at`, `sale_id`, `contract_number`, `installment_value`, `due_day`, `first_due_date`, `contemplated_at`, `contemplation_type`, `bid_value`, `acquired_asset`, `seller_id` (FK), `sale_value`, `installment_initial`, `adhesion_date`, `next_readjustment_date`, `available_credit`, `contemplation_credit`, `net_to_pay`, `client_choice`, `payment_method`

**`finance_entries`** — `id` (PK), `code`, `contact_id` (FK), `contract_id` (FK), `type`, `installment_number`, `description`, `due_date`, `amount`, `status`, `paid_at`, `paid_amount`, `payment_method`, `notes`, `alert_task_id` (FK), `created_by` (FK), `created_at`, `updated_at`

**`finance_issues`** — `id` (PK), `contact_id` (FK), `contract_id` (FK), `description`, `amount`, `agreement`, `due_date`, `status`, `opened_at`, `resolved_at`, `created_by` (FK), `updated_at`

**`post_sale_items`** — `id` (PK), `contact_id` (FK), `contract_id` (FK), `item`, `done_at`, `done_by` (FK), `notes`, `skipped`, `alerted_at`

**`nps_surveys`** — `id` (PK), `code`, `contact_id` (FK), `contract_id` (FK), `token_hash`, `token`, `created_by` (FK), `created_at`, `expires_at`, `first_access_at`, `last_access_at`, `answered_at`, `score`, `answers`, `comment`, `cancelled_at`, `cancelled_by` (FK), `cancel_reason`, `dissatisfaction_reason`, `treated_at`, `treated_by` (FK), `treatment_notes`, `pillar_score`, `open_answers`, `alert`, `alert_reasons`, `alert_email_at`, `alert_email_status`, `version`, `treatment_feedback`

**`bid_strategies`** — `id` (PK), `contract_id` (FK), `contact_id` (FK), `will_bid`, `bid_type`, `bid_pct`, `use_embedded`, `use_fgts`, `notes`, `updated_by` (FK), `updated_at`, `embedded_pct`, `attachment_id`

**`bid_strategy_history`** — `id` (PK), `contract_id` (FK), `contact_id` (FK), `will_bid`, `bid_type`, `bid_pct`, `use_embedded`, `use_fgts`, `notes`, `created_by` (FK), `created_at`, `embedded_pct`, `attachment_id`

### Treinamentos

**`trainings`** — `id` (PK), `title`, `category`, `description`, `kind`, `content`, `video_url`, `file`, `file_name`, `file_mime`, `file_size`, `required_roles`, `due_days`, `quiz`, `pass_score`, `duration_min`, `position`, `active`, `created_by` (FK), `created_at`, `updated_at`, `track`

**`training_progress`** — `training_id` (PK) (FK), `user_id` (PK) (FK), `first_opened_at`, `last_opened_at`, `open_count`, `completed_at`, `quiz_score`, `attempts`

### Integrações

**`integrations`** — `key` (PK), `name`, `status`, `config`, `token_hash`, `token_hint`, `last_event_at`, `last_error`, `last_error_at`, `validated_by` (FK), `validated_at`, `notes`, `updated_at`

**`integration_logs`** — `id` (PK), `integration`, `event_type`, `external_id`, `status`, `message`, `payload`, `created_at`

**`inbound_events`** — `id` (PK), `integration`, `external_id`, `payload`, `status`, `contact_id` (FK), `error_message`, `attempts`, `received_at`, `processed_at`

**`call_events`** — `id` (PK), `provider`, `external_call_id`, `lead_ref`, `contact_id` (FK), `phone`, `phone_norm`, `started_at`, `ended_at`, `duration_seconds`, `agent_ref`, `user_id` (FK), `technical_status`, `result`, `result_raw`, `classification`, `recording_url`, `call_origin`, `raw_payload`, `status`, `error_message`, `candidates`, `activity_id` (FK), `attempts`, `received_at`, `processed_at`

### Pessoas (RH)

**`employees`** — `id` (PK), `code`, `user_id` (FK), `status`, `status_since`, `status_until`, `status_reason`, `full_name`, `social_name`, `cpf`, `rg`, `rg_issuer`, `birth_date`, `sex`, `marital_status`, `nationality`, `mother_name`, `education`, `pis`, `ctps`, `ctps_series`, `phone`, `personal_email`, `corporate_email`, `cep`, `street`, `number`, `complement`, `district`, `city`, `state`, `emergency_name`, `emergency_relation`, `emergency_phone`, `job_title`, `job_function`, `team_id` (FK), `leader_id` (FK), `cost_center_id` (FK), `work_regime`, `work_location`, `admission_date`, `probation_end`, `termination_date`, `termination_type`, `termination_reason`, `contract_type`, `pj_company_name`, `pj_trade_name`, `pj_cnpj`, `pj_municipal_reg`, `pj_tax_regime`, `internship_institution`, `internship_course`, `internship_supervisor`, `partner_share_pct`, `work_schedule`, `weekly_hours`, `daily_hours`, `break_minutes`, `time_tracking`, `pay_model`, `base_salary`, `variable_description`, `variable_target`, `variable_cap`, `pay_day`, `bank_name`, `bank_agency`, `bank_account`, `bank_account_type`, `pix_key`, `notes`, `created_by` (FK), `created_at`, `updated_at`

**`employee_contracts`** — `id` (PK), `employee_id` (FK), `contract_type`, `title`, `start_date`, `end_date`, `ended_at`, `status`, `monthly_value`, `notes`, `filename`, `mime`, `size`, `content`, `created_by` (FK), `created_at`, `updated_at`

**`employee_benefits`** — `id` (PK), `employee_id` (FK), `kind`, `type`, `description`, `value_type`, `amount`, `company_cost`, `start_date`, `end_date`, `active`, `created_at`, `updated_at`

**`employee_files`** — `id` (PK), `employee_id` (FK), `category`, `title`, `filename`, `mime`, `size`, `content`, `uploaded_by` (FK), `created_at`

**`employee_history`** — `id` (PK), `employee_id` (FK), `kind`, `text`, `user_id` (FK), `created_at`

### Central de documentos

**`doc_folders`** — `id` (PK), `parent_id` (FK), `name`, `description`, `position`, `system`, `created_by` (FK), `created_at`, `updated_at`

**`company_documents`** — `id` (PK), `folder_id` (FK), `title`, `description`, `doc_number`, `issuer`, `issue_date`, `expires_at`, `tags`, `filename`, `mime`, `size`, `content`, `version`, `previous_id` (FK), `status`, `expiry_alerted_at`, `uploaded_by` (FK), `created_at`, `updated_at`

### Produtos do lead, diagnóstico financeiro e IA Vero

**`lead_products`** — `id` (PK), `contact_id` (FK), `opportunity_id` (FK), `area`, `sub_type`, `description`, `value`, `value_range`, `notes`, `status`, `created_by` (FK), `created_at`, `updated_at`

**`diagnostics`** — `id` (PK), `contact_id` (FK), `opportunity_id` (FK), `status`, `data`, `summary`, `created_by` (FK), `created_at`, `updated_at`, `completed_at`, `pricing`

**`ai_knowledge`** — `id` (PK), `kind`, `title`, `content`, `stage_key`, `area`, `active`, `likes`, `dislikes`, `created_by` (FK), `created_at`, `updated_at`

**`ai_messages`** — `id` (PK), `contact_id` (FK), `user_id` (FK), `role`, `content`, `engine`, `rating`, `created_at`, `thread`

### Comunicação (Inbox, Tickets e WhatsApp)

**`chat_conversations`** — `id` (PK), `kind`, `title`, `direct_key`, `created_by` (FK), `created_at`, `last_message_at`

**`chat_members`** — `conversation_id` (PK) (FK), `user_id` (PK) (FK), `last_read_id`, `joined_at`, `left_at`

**`chat_messages`** — `id` (PK), `conversation_id` (FK), `user_id` (FK), `body`, `filename`, `mime`, `size`, `content`, `system`, `created_at`

**`tickets`** — `id` (PK), `code`, `title`, `description`, `category`, `priority`, `status`, `requester_id` (FK), `assignee_id` (FK), `due_date`, `contact_id` (FK), `resolution`, `created_at`, `updated_at`, `started_at`, `completed_at`

**`ticket_events`** — `id` (PK), `ticket_id` (FK), `user_id` (FK), `kind`, `body`, `created_at`

**`ticket_files`** — `id` (PK), `ticket_id` (FK), `event_id` (FK), `filename`, `mime`, `size`, `content`, `uploaded_by` (FK), `created_at`

**`wa_conversations`** — `id` (PK), `wa_id`, `contact_id` (FK), `profile_name`, `assigned_to` (FK), `status`, `unread`, `last_message_at`, `last_inbound_at`, `created_at`, `channel`, `instance_id` (FK), `peer`, `ai_status`, `ai_reason`, `ai_updated_at`, `ai_lock_at`, `ai_seen_id`, `ai_turns`, `ai_resume_at`, `lid`

**`wa_messages`** — `id` (PK), `conversation_id` (FK), `wamid`, `direction`, `kind`, `body`, `media_id`, `media_mime`, `filename`, `status`, `error`, `user_id` (FK), `created_at`, `status_at`, `media_store_id` (FK), `duration`, `ai`

### Financeiro da empresa

**`fin_accounts`** — `id` (PK), `name`, `bank`, `agency`, `number`, `pix_key`, `type`, `opening_balance`, `opening_date`, `active`, `created_at`

**`fin_cost_centers`** — `id` (PK), `name`, `description`, `active`, `created_at`

**`fin_categories`** — `id` (PK), `direction`, `group_name`, `name`, `position`, `active`, `created_at`

**`fin_partners`** — `id` (PK), `name`, `kind`, `doc`, `email`, `phone`, `notes`, `administrator_id` (FK), `default_category_id` (FK), `active`, `created_at`

**`fin_payment_methods`** — `id` (PK), `name`, `active`, `position`, `created_at`

**`fin_titles`** — `id` (PK), `code`, `direction`, `description`, `kind`, `partner_id` (FK), `category_id` (FK), `cost_center_id` (FK), `payment_method_id` (FK), `account_id` (FK), `responsible_id` (FK), `total_value`, `installment_value`, `installments`, `periodicity`, `first_due`, `end_date`, `renewal_date`, `auto_renew`, `invoice_number`, `invoice_date`, `notes`, `status`, `cancel_reason`, `renewal_alerted_at`, `created_by` (FK), `created_at`, `updated_at`

**`fin_installments`** — `id` (PK), `title_id` (FK), `number`, `due_date`, `amount`, `status`, `paid_at`, `paid_amount`, `paid_by` (FK), `account_id` (FK), `payment_method_id` (FK), `file_id`, `late_reason`, `late_reason_at`, `late_reason_by` (FK), `alerted_at`, `reminded_at`, `notes`, `created_at`, `updated_at`

**`fin_allocations`** — `id` (PK), `title_id` (FK), `competence`, `amount`, `notes`

**`fin_notes`** — `id` (PK), `title_id` (FK), `installment_id` (FK), `kind`, `text`, `user_id` (FK), `created_at`

**`fin_files`** — `id` (PK), `title_id` (FK), `installment_id` (FK), `kind`, `filename`, `mime`, `size`, `content`, `uploaded_by` (FK), `created_at`

### Outras

**`administrator_files`** — `id` (PK), `administrator_id` (FK), `doc_type`, `title`, `filename`, `mime`, `size`, `content`, `notes`, `uploaded_by` (FK), `created_at`, `removed_at`, `removed_by` (FK)

**`blog_feed_items`** — `id` (PK), `source_id` (FK), `kind`, `url`, `url_hash`, `title`, `summary`, `content_html`, `image_url`, `author`, `published_at`, `collected_at`, `area`, `status`, `notes`, `manual`, `community_sent_at`, `community_sent_by` (FK), `post_id` (FK), `reviewed_by` (FK), `reviewed_at`, `created_by` (FK)

**`blog_media`** — `id` (PK), `filename`, `mime`, `size`, `sha`, `content`, `alt`, `created_by` (FK), `created_at`

**`blog_metrics_daily`** — `slug` (PK), `day` (PK), `views`, `likes`, `shares`, `cta`, `leads`, `updated_at`

**`blog_posts`** — `id` (PK), `slug`, `old_slugs`, `title`, `excerpt`, `quick_answer`, `body_md`, `category`, `tags`, `author`, `kind`, `origin`, `status`, `source_name`, `source_url`, `noindex`, `featured`, `seo_title`, `seo_description`, `cover_id` (FK), `cta_lp`, `cta_title`, `cta_text`, `cta_label`, `tools`, `materials`, `scheduled_at`, `published_at`, `first_published_at`, `views_base`, `likes_total`, `feed_item_id`, `created_by` (FK), `updated_by` (FK), `created_at`, `updated_at`

**`blog_sources`** — `id` (PK), `kind`, `name`, `site_url`, `feed_url`, `areas`, `keywords`, `authorized`, `active`, `last_run_at`, `last_status`, `last_error`, `last_new`, `created_by` (FK), `created_at`, `updated_at`

**`cont_letter_events`** — `id` (PK), `letter_id` (FK), `run_id`, `kind`, `changes`, `user_id` (FK), `created_at`

**`cont_letters`** — `id` (PK), `code`, `source_id` (FK), `partner_id` (FK), `external_key`, `administrator_name`, `administrator_id` (FK), `segment`, `credit`, `down_payment`, `term`, `installment`, `balance`, `group_code`, `quota`, `status`, `origin`, `source_url`, `extracted_at`, `first_seen_at`, `last_seen_at`, `missing_since`, `stale`, `confidence`, `hash`, `raw`, `notes`, `created_by` (FK), `created_at`, `updated_at`

**`cont_partners`** — `id` (PK), `name`, `site`, `contact_name`, `contact_phone`, `notes`, `auth_mode`, `login_url`, `username`, `password_enc`, `login_user_field`, `login_pass_field`, `login_extra`, `login_token_path`, `login_token_header`, `login_token_prefix`, `login_steps`, `headers`, `active`, `created_by` (FK), `created_at`, `updated_at`, `trade_name`, `doc`, `email`, `role`, `owner_name`, `owner_phone`, `support_name`, `support_phone`, `cep`, `state`, `city`, `street`, `district`, `number`

**`cont_purchase_events`** — `id` (PK), `purchase_id` (FK), `kind`, `note`, `user_id` (FK), `created_at`

**`cont_purchases`** — `id` (PK), `code`, `origin`, `status`, `seller_name`, `seller_phone`, `seller_email`, `administrator_name`, `administrator_id` (FK), `segment`, `group_code`, `quota`, `contemplated`, `credit`, `paid_installments`, `remaining_installments`, `installment`, `balance`, `paid_amount`, `asking_price`, `offered_price`, `offer_valid_until`, `notes`, `extract_data`, `extract_name`, `extract_mime`, `extract_file`, `meta`, `approval_tokens`, `approval_expires_at`, `decided_by` (FK), `decided_at`, `decided_via`, `decline_reason`, `contact_id` (FK), `owner_id` (FK), `public_token`, `link_created_at`, `link_opened_at`, `link_views`, `accepted_at`, `created_by` (FK), `created_at`, `updated_at`

**`cont_runs`** — `id` (PK), `source_id` (FK), `partner_id` (FK), `trigger`, `status`, `pages`, `found`, `inserted`, `updated`, `unchanged`, `missing`, `rejected`, `error`, `log`, `user_id` (FK), `started_at`, `finished_at`

**`cont_source_html`** — `id` (PK), `source_id` (FK), `name`, `html`, `size`, `created_by` (FK), `created_at`

**`cont_sources`** — `id` (PK), `partner_id` (FK), `name`, `segment`, `mode`, `url`, `method`, `body`, `headers`, `page_param`, `page_start`, `max_pages`, `item_path`, `fields`, `active`, `last_run_at`, `last_status`, `last_count`, `last_error`, `created_by` (FK), `created_at`, `updated_at`, `nav_mode`, `nav_xpath`, `nav_url`, `page_kind`, `card_open`

**`cont_terms`** — `id` (PK), `partner_id` (FK), `kind`, `term`, `term_key`, `mode`, `replacement`, `created_by` (FK), `created_at`, `updated_at`

**`ev_comments`** — `id` (PK), `external_id`, `profile_id` (FK), `post_id` (FK), `pattern_id` (FK), `body`, `signal`, `reason`, `score`, `fit`, `commented_at`, `created_at`

**`ev_dms`** — `id` (PK), `external_id`, `event_id` (FK), `body`, `occurred_at`, `created_at`

**`ev_events`** — `id` (PK), `external_id`, `kind`, `username`, `profile_id` (FK), `contact_id` (FK), `trigger_id` (FK), `post_code`, `body`, `signal`, `reason`, `front`, `stage`, `source`, `occurred_at`, `closed_at`, `created_at`, `updated_at`, `ig_id`, `waiting_since`

**`ev_log`** — `id` (PK), `profile_id` (FK), `event_id` (FK), `action`, `detail`, `user_id` (FK), `created_at`

**`ev_messages`** — `id` (PK), `flow`, `channel`, `agent`, `persona`, `profile_id` (FK), `contact_id` (FK), `event_id` (FK), `body`, `body_original`, `skeleton`, `status`, `refuse_reason`, `approved_by` (FK), `approved_at`, `sent_by` (FK), `sent_at`, `reply_body`, `reply_at`, `outcome`, `created_by` (FK), `created_at`, `updated_at`, `external_id`, `reply_ref`, `sending_at`, `send_error`

**`ev_patterns`** — `id` (PK), `name`, `example`, `required`, `excluded`, `min_score`, `active`, `created_by` (FK), `created_at`, `updated_at`

**`ev_post_tags`** — `post_id` (PK) (FK), `tag` (PK)

**`ev_posts`** — `id` (PK), `code`, `url`, `owner`, `caption`, `kind`, `comments`, `likes`, `asked_word`, `posted_at`, `collected_at`, `created_at`, `updated_at`

**`ev_profiles`** — `id` (PK), `username`, `source`, `status`, `suggested`, `score`, `temperature`, `front`, `name`, `bio`, `link`, `phone`, `phone_norm`, `email`, `email_norm`, `city`, `notes`, `discard_reason`, `opted_out_at`, `contact_id` (FK), `enriched_at`, `created_at`, `updated_at`, `ig_id`

**`ev_reviews`** — `id` (PK), `agent`, `ref_type`, `ref_id`, `verdict`, `note`, `user_id` (FK), `created_at`

**`ev_spend`** — `id` (PK), `campaign`, `campaign_key`, `platform`, `day_from`, `day_to`, `amount`, `impressions`, `clicks`, `notes`, `created_by` (FK), `created_at`, `updated_at`

**`ev_triggers`** — `id` (PK), `name`, `kind`, `post_code`, `keywords`, `public_reply`, `dm_body`, `front`, `active`, `created_by` (FK), `created_at`, `updated_at`

**`installment_events`** — `id` (PK), `contract_id` (FK), `contact_id` (FK), `competence`, `kind`, `channel`, `notes`, `attachment_id` (FK), `user_id` (FK), `created_at`

**`installment_records`** — `id` (PK), `contract_id` (FK), `contact_id` (FK), `competence`, `status`, `amount`, `paid_at`, `attachment_id` (FK), `first_by` (FK), `first_at`, `validated_by` (FK), `validated_at`, `notes`, `created_at`, `updated_at`

**`wa_agent_log`** — `id` (PK), `conversation_id` (FK), `contact_id` (FK), `action`, `detail`, `tokens_in`, `tokens_out`, `created_at`

**`wa_automation_log`** — `id` (PK), `kind`, `contact_id` (FK), `task_id` (FK), `user_id` (FK), `phone`, `body`, `status`, `error`, `attempts`, `wamid`, `created_at`, `sent_at`

**`wa_instance_access`** — `instance_id` (PK) (FK), `user_id` (PK) (FK), `level`, `updated_at`

**`wa_instances`** — `id` (PK), `name`, `instance_key`, `provider`, `phone`, `profile_name`, `status`, `owner_id` (FK), `access_all`, `only_known`, `webhook_token`, `qr`, `qr_at`, `connected_at`, `last_event_at`, `created_at`, `updated_at`, `ignored_count`, `ignored_at`, `ignored_reason`, `ignored_peer`, `ignored_seen`, `synced_at`

**`wa_media`** — `id` (PK), `mime`, `filename`, `size`, `data`, `created_at`
