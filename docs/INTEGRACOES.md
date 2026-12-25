# Integrações: contratos do lado do CRM

Este documento descreve **os pontos de conexão que o CRM expõe**. O CRM não assume nenhum endpoint, credencial ou recurso de plataforma externa. Cada fornecedor (discadora, simulador, provedor de WhatsApp, conector da Meta) precisa ser configurado de acordo com a própria documentação, com o mapeamento de campos ajustado no CRM.

## Status das integrações

| Status | Significado |
|---|---|
| **Integração pendente** | Padrão. Eventos são recusados (HTTP 503). Nenhuma conexão é assumida. |
| **Em teste (não validada)** | Recebe eventos para homologação. Exige token gerado. |
| **Ativa (validada)** | Só pode ser marcada por um administrador depois de pelo menos um evento real processado com sucesso. Registra quem validou e quando. |
| **Com erro** | Aparece automaticamente quando o último evento de uma integração habilitada falhou. |
| **Desativada** | Eventos recusados. |

Situação nesta versão:

| Integração | Situação |
|---|---|
| Discadora | Endpoint implementado. **Fornecedor não definido: integração pendente.** |
| Simulador | Fluxo de link e retorno implementado no CRM. **Depende de implementação no simulador: integração pendente.** Enquanto isso, a simulação pode ser registrada manualmente. |
| Meta Ads (Lead Ads) | **Conector direto não implementado.** Leads podem chegar pela API de entrada de leads por meio de uma ferramenta intermediária. |
| WhatsApp | **API oficial do WhatsApp Business (Cloud API da Meta):** webhook de recebimento e envio de mensagens implementados (seção 10); precisa da conta da Meta conectada (número, token e App Secret). Há também o endpoint genérico de registro de mensagens de outros provedores (seção 4). |
| WhatsApp Lite (QR Code) | **Número do próprio especialista (Business ou pessoal) lido por QR Code** num servidor compatível com a Evolution API v2 (seção 18). Precisa do servidor configurado pelo administrador; sem ele, há o modo de teste. |
| Sites parceiros de cartas contempladas | **Coletor implementado** (seção 22): cada parceiro é cadastrado em Contemplada › Parceiros (login, endereço e caminhos XPath/JSON). Nenhum site é assumido: sem parceiro cadastrado, não há coleta. |
| LP de compra de cartas contempladas | Endpoint implementado (seção 22). **A LP em si (formulário no site da Vero) ainda precisa ser publicada** apontando para o endpoint. |
| Instagram | Comentários dos nossos posts e DMs entram na Engenharia de Vendas › Interação do Perfil, e as respostas aprovadas saem de lá. Só o administrador (seção 24). |
| LinkedIn, Google Ads, LinkedIn Ads | Aparecem na tela Integrações como **Em breve**. |
| API de entrada de leads | Implementada (endpoint próprio do CRM). |
| Blog (veroconsorciosbr.com.br/blog) | **Implementada** (seção 25): o blog busca os posts publicados no CRM e devolve acessos, curtidas, compartilhamentos, cliques para as LPs e leads. Precisa do token gerado em Blog › Configuração no `.env` do blog. |
| Notícias de mercado e blogs parceiros | **Leitor de RSS implementado** (seção 25.4): nenhuma fonte é assumida; cada portal ou parceiro é cadastrado na guia Blog. |
| Qualificação pela R1 (transcrição) | Endpoint implementado no CRM. **O modelo que lê a transcrição da reunião ainda não existe: integração futura.** |

## Autenticação

Cada integração tem um token próprio, gerado em **Configurações › Integrações**. O token é exibido uma única vez, e o banco guarda apenas o hash.

```
Authorization: Bearer <token>
```

O cabeçalho alternativo `X-CRM-Token: <token>` também é aceito. Os endpoints de integração não usam a sessão de usuário.

## Mapeamento de campos

Todos os campos recebidos passam por um mapeamento configurável (campo do CRM → nome ou caminho no payload, por exemplo `dados.telefone`). Os valores abaixo são os **padrões**. Campos ausentes ficam vazios e não são inventados.

---

## 1. Discadora: `POST /api/integracoes/discadora/eventos`

Aceita um evento, uma lista de eventos ou `{ "eventos": [...] }`, com no máximo 500 por requisição.

| Campo do CRM | Campo padrão no payload | Observação |
|---|---|---|
| ID da chamada | `id_chamada` | **Obrigatório.** Chave de idempotência. |
| ID do lead no CRM | `id_lead` | Código (`C-000123`) ou UID do cadastro |
| Telefone discado | `telefone` | Usado para localizar o lead quando não há ID |
| Início / término | `inicio` / `fim` | ISO 8601, `DD/MM/AAAA HH:MM` ou timestamp Unix |
| Duração | `duracao_segundos` | Segundos ou `mm:ss`. Se ausente, é calculada a partir de início e fim. |
| Agente | `agente` | Comparado com o "ID do agente na discadora" do usuário ou com o e-mail |
| Status técnico | `status_tecnico` | Guardado como informado |
| Resultado | `resultado` | Convertido pelo **mapa de resultados** |
| Classificação | `classificacao` | Observação livre |
| Gravação | `gravacao_url` | Guardada **somente** se a opção estiver habilitada |
| Direção | `direcao` | `entrada`/`inbound` gera "ligação recebida" |
| Origem | `origem` | Padrão: `discadora` |

**Regras de processamento**

1. Sem ID da chamada, o evento é guardado com erro (não há como evitar duplicidade) e pode ser reprocessado depois que o mapeamento for corrigido.
2. Se o ID da chamada já foi processado, o evento é marcado como `duplicado` e **não gera nova atividade**. Um índice único no banco garante isso.
3. Vínculo: primeiro pelo ID do lead. Se não houver, pelo telefone (telefones do cadastro e dos contatos da empresa). Se houver zero ou mais de um cadastro correspondente, o evento vai para a **fila sem vínculo**, em **Ligações e atividades › Eventos da discadora**, para vínculo manual.
4. Resultado: sem informação, fica `nao_informado`. Um código que não está no mapa vira `outro`, e o valor original é preservado. O CRM nunca presume sucesso.
5. Resultados de não atendimento geram "Tentativa sem atendimento". Os demais geram "Ligação realizada".
6. Cadastros com oposição a ligações recebem o registro com um alerta, e a lista exportada para a discadora (**Prospects e leads › Lista para discadora**) já exclui esses cadastros.
7. Eventos com erro ou sem vínculo podem ser **reprocessados** ou **descartados** (com motivo). Todos ficam em **Registros**.

**Mapa de resultados** (configurável, um por linha): `CODIGO_DA_DISCADORA=valor_do_crm`. Os valores do CRM são os itens da lista "Resultados de ligação".

Resposta: `{ "resultados": [ { "status": "vinculado|duplicado|sem_vinculo|erro", "event_id": 1, "activity_id": 10 } ] }`

O botão **Testar mapeamento** simula o processamento de um payload sem gravar nada.

---

## 2. Simulador

### Fluxo

1. Na tela do lead ou da oportunidade, o consultor clica em **"Criar simulação para este lead"**. Enquanto a integração estiver pendente, o botão fica desativado com a etiqueta "Integração pendente".
2. O CRM gera um **token aleatório de 256 bits**, válido por *N* horas (padrão 24, configurável), vinculado a **um único** lead e, opcionalmente, a uma oportunidade. O banco guarda apenas o hash, a origem (tela), o usuário e o horário de criação.
3. O CRM abre `URL_DO_SIMULADOR?crm_token=<token>`. **Nenhum dado pessoal vai na URL.**
4. O simulador consulta os dados de pré-preenchimento:

```
GET /api/integracoes/simulador/contexto?token=<crm_token>
Authorization: Bearer <token da integração>
```

```json
{
  "id_lead": "uuid", "codigo_lead": "C-000123",
  "id_oportunidade": "uuid", "codigo_oportunidade": "OP-000045",
  "tipo_pessoa": "PF", "nome": "…", "empresa": null, "telefone": "…", "email": "…",
  "consultor": { "nome": "…", "email": "…" },
  "interesse": { "categoria": "imovel", "credito": 300000, "prazo_meses": 200, "modalidade_pagamento": null, "estrategia": null },
  "expira_em": "2026-09-28T12:00:00.000Z"
}
```

A resposta não inclui CPF nem CNPJ.

5. Ao salvar ou enviar a simulação, o simulador devolve:

```
POST /api/integracoes/simulador/simulacoes
Authorization: Bearer <token da integração>
```

| Campo padrão | Uso |
|---|---|
| `token` | **Obrigatório.** O `crm_token` recebido |
| `id_simulacao` | **Obrigatório.** ID da simulação no simulador (usado para versionar) |
| `id_lead` / `id_oportunidade` | Opcionais. Se informados, **precisam coincidir** com o token, senão a resposta é 409. |
| `credito`, `prazo_meses`, `parcela` | Valores simulados |
| `modalidade_pagamento`, `estrategia` | Texto |
| `link_consulta` | URL (http/https) para consultar a simulação |
| `status` | `em_elaboracao`, `salva`, `enviada`, `cancelada` |
| `observacoes`, `usuario` (e-mail) | Opcionais |

**Validações:** o token precisa ser válido, não expirado e não revogado. Uma simulação existente de outro lead é recusada. O mesmo `id_simulacao` gera **nova versão**, e a versão anterior fica guardada no histórico. Um reenvio idêntico não cria versão.

Resposta: `{ "id_simulacao_crm": "SIM-000010", "versao": 2, "lead": "C-000123" }`

Enquanto o simulador não estiver integrado, use **"Registrar simulação manual"**.

---

## 3. API de entrada de leads: `POST /api/integracoes/leads`

Serve para formulários do site, ferramentas intermediárias e, no futuro, um conector da Meta. Aceita um lead, uma lista ou `{ "leads": [...] }`.

Campos padrão: `id_lead_plataforma`, `plataforma` (ex.: `meta_ads`), `nome`, `telefone`, `email`, `tipo_pessoa` (`PF`/`PJ`), `empresa`, `cidade`, `estado`, `origem` (valor da lista de origens), `id_campanha`, `nome_campanha`, `id_conjunto_anuncios`, `id_anuncio`, `data_recebimento`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `observacoes`.

**Deduplicação**

- Mesmo `plataforma` + `id_lead_plataforma`: `duplicado`, nada é criado.
- Telefone ou e-mail de um cadastro existente: `existente`. O cadastro recebe **um novo registro de origem** e uma anotação no histórico, sem criar duplicata.
- Correspondência com mais de um cadastro: `sem_vinculo`, para revisão em **Ligações e atividades › Entradas**.
- Sem correspondência: `criado`, com relacionamento "lead" e o responsável padrão configurado. Sem responsável padrão, **a roleta distribui na hora** (sem esperar a rotina de 15 minutos).
- Leads de formulário (origens Meta Ads, Instagram, Facebook, LinkedIn, TikTok, landing page e site, configuráveis em `auto_tentativa_origins`) chegam com nome e contato e entram direto na etapa **Tentativa de contato**, com a tarefa de primeiro contato para o especialista.

## 4. WhatsApp (outros provedores): `POST /api/integracoes/whatsapp/mensagens`

Endpoint genérico para **registrar no histórico** mensagens vindas de um provedor intermediário. Para conversar pelo número oficial da empresa dentro do CRM, use a integração direta com a API oficial (seção 10).

Campos padrão: `id_mensagem` (obrigatório, usado para idempotência), `telefone`, `direcao` (`entrada`/`saida`), `data`, `tipo`, `texto`.

O texto só é guardado se a opção "Armazenar o texto das mensagens" estiver ativa. Caso contrário, o histórico registra `[conteúdo da mensagem não armazenado]`. Mensagens sem cadastro correspondente vão para a fila de entradas.

## 5. Meta Ads

O conector direto (webhooks da Graph API, verificação do app e busca do lead) **não foi implementado** e não pode ser marcado como "em teste" ou "ativo". Os campos para os IDs de lead, campanha, conjunto de anúncios e anúncio, e para as UTMs, já existem no cadastro (aba **Origens**), na importação CSV e na API de entrada de leads.

## 6. Qualificação pela R1: `POST /api/oportunidades/:id/qualificacao`

Base para o futuro modelo de R1: depois da reunião, um processo lê a transcrição, extrai as respostas da qualificação e envia ao CRM. **Só os campos vazios são preenchidos**; o que o especialista já preencheu fica como está. A chamada usa a sessão de um usuário com acesso ao negócio.

```json
{
  "source": "r1_transcricao",
  "fields": {
    "objective_type": "aquisicao",
    "credit_purpose_type": "moradia",
    "credit_value": 400000,
    "urgency": "medio",
    "installment_min": 2500,
    "installment_max": 3200,
    "has_bid_resources": "sim",
    "bid_own_resources": 50000,
    "has_fgts": "sim",
    "decision_maker": "conjuge",
    "decision_notes": "Decide com a esposa, Ana.",
    "had_consortium": "sim",
    "existing_consortium_admin": "Administradora X",
    "existing_consortium_value": 120000
  }
}
```

Resposta: `filled` (campos preenchidos agora), `ignored` (já tinham valor ou não são aceitos) e `qualification` (`filled` de `total` campos essenciais e o que ainda falta). Os valores das listas seguem os códigos de Configurações › Listas (objetivo, finalidade do crédito, urgência, decisor etc.). O preenchimento fica no histórico do negócio e na auditoria.

Campos novos aceitos: `housing_purpose` (morar/investir), `bid_source` (reserva, fgts, reserva_fgts, venda_bem, outro), `has_property`, `property_type` (apartamento, casa, terreno…), `property_value`, `property_free_liens`, `pays_rent` e `rent_value`.

**Arquivo da transcrição (tela do negócio).** `POST /api/oportunidades/:id/transcricoes` recebe `{ filename, text }` (o navegador converte .docx e .xlsx em texto), guarda a transcrição e devolve os campos identificados (`items`: chave, descrição, valor lido, valor entendido, se vai preencher). `POST /api/oportunidades/:id/transcricoes/:tid/aplicar` completa os campos vazios. Formatos lidos:

- linhas "Descrição: valor" no texto (ex.: `Crédito desejado: R$ 300.000,00`, `Prazo desejado: curto`, `Origem do lance: FGTS`);
- planilha com as colunas **Campo** (chave ou descrição) e **Valor** — o modelo sai em `GET /api/r1/campos` e no botão "Modelo da transcrição";
- planilha com um campo por coluna (cabeçalho na 1ª linha, valores na 2ª).

O futuro agente de IA que ler a transcrição pode gerar qualquer um desses formatos ou chamar diretamente o endpoint `/qualificacao`.

## 7. Google Agenda (R1 com Google Meet)

- **Configuração (administrador):** Configurações › Integrações › Google Agenda, ou as variáveis `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (no `config.env`). No Google Cloud Console: ativar a **Google Calendar API** e a **Google Meet REST API**, criar um ID do cliente OAuth "Aplicativo da Web" com os URIs de redirecionamento autorizados `https://SEU-CRM/api/google/retorno` (produção, `PUBLIC_URL`), `http://localhost:3000/api/google/retorno` (teste no computador) e `http://localhost:8080/api/google/retorno` (máquina virtual), e os escopos `calendar.events` e `meetings.space.readonly` na tela de consentimento. Enquanto o app estiver em modo "Teste" no Google, inclua o e-mail de cada especialista em "Usuários de teste".
- **Conexão (cada especialista):** Meu cadastro › Google Agenda › Conectar. O CRM guarda só o token de atualização, cifrado (AES-256-GCM).
- **Agendamento:** `POST /api/r1/agendar` cria a tarefa "Reunião (R1)" e o evento na agenda principal do responsável pelo cliente (`events.insert` com `conferenceDataVersion=1` e `sendUpdates=all`): Google Meet, convite ao e-mail do cliente e o link salvo na tarefa. Reagendar ou cancelar a tarefa atualiza (ou exclui) o evento.
- **Agenda do especialista:** o evento vai para a agenda do responsável pelo cliente. Se ele ainda não conectou o Google, vale a agenda de quem está agendando, com o especialista convidado. O pop-up oferece "Conectar Google Agenda" (a autorização abre noutra guia e o pop-up segue o agendamento).
- **Confirmação por e-mail:** além do convite do Google, o cliente recebe "Reunião confirmada" do `noreply@` com data, horário, botão "Entrar na reunião" e o contato do especialista (com o arquivo `.ics` quando o Google não enviou o convite).
- **Presença (R1 feita):** a rotina de 5 minutos (e o botão "Verificar presença", `POST /api/tarefas/:id/presenca`) consulta `conferenceRecords` e `participants` da sala do Meet (filtro `space.meeting_code`). Participante da empresa: conta Google conectada por um usuário do CRM (identificador `sub`), nome igual ao de um usuário do CRM, ou e-mail do domínio interno (`internal_domain`, padrão `veroconsorciosbr.com.br`, quando o Google informa). De fora: convidado sem conta, telefone ou outra conta Google. Regra: pelo menos 2 participantes e ao menos 1 de fora → a reunião é concluída como "Realizada" (R1 feita) no horário em que o cliente e alguém da empresa estavam na sala. Se a reunião acabou há mais de 2 horas sem cliente, fica "Cliente não entrou no Meet" e o especialista é avisado para registrar o resultado. Conexões feitas antes desta versão precisam ser refeitas (Meu cadastro › Reconectar) para liberar a permissão do Meet.
- **Sem integração:** a tarefa é criada no CRM e o especialista abre o evento já preenchido no Google Agenda (`calendar.google.com/calendar/render?action=TEMPLATE…`) e cola o link do Meet na reunião.

## 8. E-mail (SMTP): remetente noreply (ficha de adesão, R1 agendada e compra de cartas)

- **Configuração:** Configurações › Integrações › E-mail, ou no `config.env` (na Vercel, nas variáveis do projeto): `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY` (`tls` = 465, `starttls` = 587), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_FROM_NAME` e `SMTP_REPLY_TO`. As variáveis valem mais que a tela.
- **Resend (remetente da Vero):** servidor `smtp.resend.com`, porta 465 (SSL/TLS), usuário `resend` e, como senha, a chave da API do Resend (com o domínio `veroconsorciosbr.com.br` verificado no Resend). Remetente `noreply@veroconsorciosbr.com.br`. A chave fica só no CRM (tela ou `SMTP_PASSWORD`), nunca no código. Depois de salvar, use **Enviar e-mail de teste para mim**. Outro provedor também serve (ex.: Titan, `smtp.titan.email`, porta 465).
- **Respostas:** o campo **Respostas vão para** (`SMTP_REPLY_TO`, padrão `admin@veroconsorciosbr.com.br`) entra no cabeçalho `Reply-To` de todo e-mail do CRM: ninguém responde ao `noreply@`, e uma resposta, se houver, chega ao admin. É também o e-mail de contato que a confirmação da compra de carta mostra ao vendedor.
- **Entrega (DNS do domínio):** mantenha os registros que o Resend pede (DKIM `resend._domainkey` e o subdomínio de envio) e publique um DMARC, por exemplo `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:admin@veroconsorciosbr.com.br`, para os provedores confiarem no remetente.
- **R1 agendada:** ao agendar, o cliente recebe a confirmação (data, horário, link do Meet e contato do especialista).
- **Envio:** `POST /api/pre-vendas/:id/enviar-email` ou `POST /api/cadastros/:id/link-cliente/enviar-email`: e-mail em HTML (passo a passo e botão "Acessar minha ficha") com versão em texto. Sem SMTP, a resposta traz o e-mail pronto (`html`, `text`, `mailto`) para o especialista enviar pelo próprio programa.
- **Segurança da ficha:** `POST /api/publico/ficha/verificar` confere os 4 últimos dígitos do celular e devolve uma chave de acesso de 2 horas (cabeçalho `X-Ficha-Key` ou campo `key`). Sem a chave, a ficha mostra só a saudação. Cinco tentativas erradas bloqueiam o link por 15 minutos e avisam o especialista.

## 9. Conexão BI (Power BI, Looker Studio, Excel)

- **Token:** Configurações › Integrações › Conexão BI › Gerar token (exibido uma vez). Envie no cabeçalho `Authorization: Bearer <token>` ou no endereço (`?token=`), para ferramentas que não aceitam cabeçalho.
- **Bases:** `GET /api/bi` lista as bases e os endereços. `GET /api/bi/<base>` devolve `{ base, gerado_em, linhas, dados: [...] }`; `?formato=csv` devolve CSV (separador `;`). Bases: `vendas`, `comissoes`, `funil`, `propostas`, `financeiro` (parcelas a pagar e a receber), `colaboradores`, `beneficios`, `metas`, `atividades`.
- **Privacidade:** clientes aparecem só pelo código; CPF, RG, telefone, e-mail e dados bancários de clientes e colaboradores não saem pela conexão BI. Cada leitura fica nos registros da integração.
- **Power BI:** Obter dados › Web › `https://SEU-CRM/api/bi/vendas?formato=csv&token=…` (ou JSON com o cabeçalho Authorization em "Avançado"). Agende a atualização no Power BI Service.
- **Relatórios em Excel:** cada relatório exporta `.xlsx` (`GET /api/relatorios/:key/xlsx`) e o administrador exporta o pacote completo (`GET /api/relatorios-pacote.xlsx?grupo=`).

## 10. WhatsApp da empresa (API oficial do WhatsApp Business)

Tela: **Comunicação › WhatsApp**. Configuração: **Configurações › Integrações › WhatsApp da empresa** ou no `config.env`.

- **Credenciais (Meta for Developers, app do tipo Empresa com o produto WhatsApp):** `WHATSAPP_PHONE_NUMBER_ID` (WhatsApp › Configuração da API), `WHATSAPP_TOKEN` (token permanente de um Usuário do sistema no Gerenciador de Negócios, com `whatsapp_business_messaging` e `whatsapp_business_management`), `WHATSAPP_APP_SECRET` (Configurações do app › Básico: confere a assinatura `X-Hub-Signature-256` de cada evento), `WHATSAPP_VERIFY_TOKEN` (qualquer texto; o mesmo é informado na Meta) e, se preciso, `WHATSAPP_API_VERSION` (padrão `v21.0`). Pela tela, o token e o App Secret ficam cifrados no banco.
- **Webhook:** `https://SEU-CRM/api/whatsapp/webhook`. `GET` responde o `hub.challenge` quando `hub.verify_token` confere; `POST` recebe `messages` (texto, botão, lista, localização, imagem, documento, áudio e vídeo) e `statuses` (enviada, entregue, lida, falhou). Assine o campo **messages**. O endereço precisa ser HTTPS público (`PUBLIC_URL`).
- **Conversas:** cada número (`wa_id`) vira uma conversa, ligada ao cadastro pelo WhatsApp/telefone (com ou sem o nono dígito) e atribuída ao responsável pelo cliente. Número sem cadastro: aparece em "Sem cadastro" e a gestão é avisada; a conversa pode ser vinculada a um cadastro ou virar lead. Escopo: especialista vê as suas, líder as da equipe, administrador todas.
- **Envio:** `POST /api/whatsapp/conversas/:id/mensagens` com `body` (texto livre, só até 24 horas depois da última mensagem do cliente) ou `template` + `language` + `params` (modelo aprovado no Gerenciador do WhatsApp, obrigatório fora da janela). Respeita a oposição a contato por WhatsApp do cadastro.
- **Histórico:** cada mensagem recebida ou enviada entra no histórico do lead como atividade de WhatsApp (`mensagem_recebida` / `mensagem_enviada`, origem `whatsapp`).
- **Mídia:** `GET /api/whatsapp/midia/:id` baixa a foto, o áudio ou o documento recebido pela API da Meta.
- **Modo de teste:** sem a conta conectada, o administrador pode ligar o modo de teste: as mensagens ficam só no CRM (marcadas "teste"), para treinar a equipe.

## 11. IA Vero: motor interno e IA generativa opcional (Gemini ou Claude)

Tela: aba **IA Vero** do painel do lead. Configuração: **Configurações › Integrações › IA Vero** (administrador).

- **Motor interno (padrão):** regras da plataforma sobre os dados do CRM (etapa, atividades, qualificação, reuniões, propostas, produtos e diagnóstico) e a Base da IA Vero. Sem custo e sem enviar dados para fora.
- **IA generativa (opcional):** responde as perguntas livres do chat com o provedor escolhido em Configurações › Integrações › IA generativa: **Google Gemini** (padrão; modelo `gemini-3.8-flash`, trocável) ou **Anthropic Claude** (`claude-opus-5-5`, `claude-sonnet-5-5` ou `claude-haiku-5-5`), com os dados do lead como contexto (resumo, etapa, próximo passo, alertas, canal, BANT, itens em aberto e oportunidades; sem CPF). A troca de provedor vale na hora. Chaves: `GEMINI_API_KEY` (ou `GOOGLE_API_KEY`) e `ANTHROPIC_API_KEY` no ambiente, ou salvas cifradas pela tela. O Claude usa a biblioteca oficial (`@anthropic-ai/sdk`, já nas dependências) com o fallback de modelo do lado da Anthropic (`server-side-fallback-2026-07-01`, `fallbacks: "default"`; não vai para o Haiku, que não tem). O Gemini usa a API REST oficial (`https://generativelanguage.googleapis.com/v1/models/{modelo}:generateContent`, chave no cabeçalho `x-goog-api-key`), no mesmo formato da biblioteca oficial do Google (`@google/genai`). Recusa, limite de uso (no plano gratuito do Gemini há limite por minuto e por dia), chave inválida ou falha de rede: a resposta sai do motor interno, com o aviso.
- **Plano gratuito do Gemini e LGPD:** no plano gratuito, os termos do Google permitem usar as entradas e saídas da API para melhorar os produtos dele, com possível revisão humana. Para conversas com dados de clientes, prefira o plano pago do Gemini (ativando a cobrança no Google AI Studio) ou o Claude.
- **Conversas:** cada "Nova conversa" do chat é uma conversa própria (`thread`). `POST /api/ia/leads/:id/conversa` `{ message, thread? }` devolve a resposta e o `thread`; `GET /api/ia/leads/:id/conversa` lista as conversas (primeira pergunta e data) e, com `?thread=`, traz as mensagens. Na IA generativa, só a conversa atual vai como histórico.
- **Modelos do Gemini:** `GET /api/ia/modelos-gemini` lista ao vivo os modelos de texto da conta (botão "Buscar os modelos da conta").
- **Rotas:** `GET /api/ia/leads/:id` (insights, com as fontes consultadas e "o que foi combinado"), `GET|POST /api/ia/leads/:id/conversa` (conversas e pergunta), `POST /api/ia/avaliar` (👍/👎 na resposta ou no item da base), `GET|POST|PATCH /api/ia/conhecimento` (base; cadastro pela liderança), `GET /api/ia/status`, `PUT /api/ia/config` (administrador).

## 12. Diagnóstico financeiro (ferramenta da Vero Planejamento)

- **Abrir:** `POST /api/diagnosticos` `{ contact_id, opportunity_id? }` devolve a URL `ferramentas/diagnostico-financeiro.html?crm=<id>#/clientes/crm-<id>` (o lead tem um diagnóstico: a chamada retoma o existente; não há "refazer").
- **Ponte:** a página busca `GET /api/diagnosticos/:id/dados` (cadastro para preencher, consultor e o diagnóstico salvo) e grava o cliente no armazenamento do navegador que a ferramenta lê; cada alteração volta por `PUT /api/diagnosticos/:id/dados` `{ data }` (até 4 MB; coleta ou recomendações finalizadas concluem). `POST /api/diagnosticos/:id/concluir` conclui manualmente. `GET /api/cadastros/:id/diagnostico` traz o atual (com o resumo) e o histórico.
- **Resultado:** cada salvamento envia também `resultado` = `{ estrela: { nota, pilares[] }, matriz: [até 12], bussola: { nota, norte, dimensoes[] } }`, calculado pela própria ferramenta; o CRM guarda o último válido no resumo do diagnóstico e mostra no painel do lead.
- **Trava:** sem `?crm`, a ferramenta mostra "gere pelo painel do lead" (e, quando o CRM não responde — como na versão de teste —, oferece o modo de demonstração, que não salva). Com `?crm`, ficam escondidos Novo cliente, Carregar exemplo, Importar e Exportar backup, e a navegação fica presa ao cliente do CRM. A IA da própria ferramenta (chave informada pelo usuário nas configurações dela) chama `api.anthropic.com` direto do navegador.

## Exportação para discadora

**Prospects e leads › Lista para discadora** gera um CSV com `id_lead;nome;telefone;telefone_2;responsavel`, respeitando os filtros da tela. A lista exclui automaticamente cadastros com oposição a ligações ou a todos os canais, cadastros sem telefone e cadastros anonimizados. O `id_lead` é o que a discadora deve devolver nos eventos.

## 13. Link da proposta para o cliente (página pública rastreável)

- **Endereço:** `https://SEU-CRM/proposta/<código>` (página `public/proposta/`; o código tem 24 caracteres aleatórios e é criado em Propostas › Opções › Link da proposta; "Gerar novo link" invalida o anterior). Os links antigos `#/proposta/<código>` redirecionam para o novo endereço.
- **No site da Vero (sem "crm." no endereço):** Configurações › Geral › **Baixar a página da proposta para o site** gera um `index.html` único (estilo, script e logotipos embutidos, já com `window.VERO_PROPOSTA = { api: '<endereço do CRM>' }`). No site (ex.: HostGator), crie a pasta `public_html/proposta`, envie o `index.html` e um `.htaccess` com `RewriteEngine On`, `RewriteCond %{REQUEST_FILENAME} !-f` e `RewriteRule ^([A-Za-z0-9_-]{16,64})/?$ index.html [L]`. Depois preencha **Endereço público da proposta** (`https://veroconsorciosbr.com.br/proposta`): o link enviado ao cliente passa a usar o site, e o CRM libera esse domínio (com e sem www) nas rotas da proposta (CORS). A visualização da equipe e o "Gerar PDF" continuam no CRM.
- **Rotas públicas (sem login, pelo token):** `GET /api/publico/proposta?token=…&device=mobile|desktop` (dados da página e abertura do acesso; `equipe=1` não registra acesso), `POST /api/publico/proposta/evento` (`token`, `view`, `seconds` até 120 por evento, `scroll` 0–100, `sections`), `POST /api/publico/proposta/duvida` (`token`, `question` de 3 a 1.000 caracteres; até 5 por hora) e `POST /api/publico/proposta/avancar` (`token`, `note` opcional → `{ accepted, ficha }`: aceite, pré-venda e endereço da ficha cadastral). As chamadas são simples (JSON como `text/plain`, sem cabeçalhos próprios), para funcionar também do site da Vero.
- **Dados expostos:** primeiro nome do cliente, código, condições e o resumo do simulador (sem o nome completo), nome/cargo/WhatsApp do consultor. Sem CPF, telefone, e-mail ou endereço do cliente. A página pede para não ser indexada (`noindex`).
- **Rotas da equipe:** `GET/POST /api/propostas/:id/link` (situação, acessos, dúvidas, PDFs, criar/trocar o link), `POST /api/propostas/:id/pdf` (registra o "Gerar PDF" no histórico), `GET /api/propostas/:id/whatsapp` (modelos da régua) e `GET /api/propostas-pagina/arquivo` (arquivo da página para o site; líder e administrador).
- **Resumo do simulador (`snapshot`):** o simulador envia, junto com o PDF, só o texto do PDF em blocos: `{ v: 1, issued, title, ident, kpis: [{label, value, sub, tone}], blocks: [{ kind: 'pairs'|'cards'|'table'|'text', title, group, group_sub, sub, items|cards|head+rows+tones|text }] }`. O CRM limita tamanhos, descarta o que não conhece e guarda em `proposals.sim_snapshot`; a página mostra tudo como texto. O leitor é `public/simulador/js/proposta-resumo.js` (`window.VeroResumoProposta.extrair()`).

## 14. Precificação do planejamento (diagnóstico → proposta)

A ponte da ferramenta de diagnóstico envia, junto com cada salvamento, a precificação calculada pela própria ferramenta (`precificacao`: valor, total à vista, total e parcelas no cartão, condição). Com o diagnóstico concluído, `POST /api/diagnosticos/:id/proposta` `{ model: 'implementacao' | 'plataforma', valor? }` gera a proposta de **planejamento** do modelo escolhido (valor da precificação ou o informado; à vista e cartão proporcionais). Gerar de novo antes do envio atualiza a mesma proposta; depois de enviada, recusa (crie nova versão). Para reaplicar a ponte num diagnóstico já gerado: `node scripts/build-tools.js --atualizar-ponte`.

**Diagnóstico Vero v1 (ponte própria).** A versão 1.0.0 do projeto `vero-diagnostico` já sai na marca e com a ponte dentro do app (`<meta name="vero-diagnostico" content="ponte-crm-1">`): com `?crm=<id>` ela usa `GET/PUT /api/diagnosticos/<id>/dados` e envia `{ data, resumo }`. O `resumo` (versão 1: `nota {valor, maximo}`, `estrela [{id, nome, pct, status}]`, `oportunidades [...]`, `precificacao {valor, pixTotal, cartaoTotal, parcelas, cartaoParcela, condicao, validadeDias}`, além de perfil, fluxo, patrimônio e reserva) vira a precificação e o resultado do CRM (Nota e Estrela Vero e Matriz de oportunidades; a Bússola não vem nesse resumo). Versão desconhecida é ignorada. `node scripts/build-tools.js --diag html/Diagnostico-Vero.html` só copia o arquivo e acrescenta a trava (sem `?crm`, não abre solto; ligado ao CRM, esconde Novo cliente, Carregar exemplo, Importar/Exportar, Duplicar e Excluir).

### 12.1 Simulador de consórcio ligado ao cliente

`ferramentas/simulador-consorcio.html?crm=<id do cadastro>` (Ferramentas › Consórcio escolhendo o cliente, "Gerar simulação" na aba Propostas do lead ou o botão "Simulador de consórcio" no painel lateral). A ponte do CRM (script `vero-crm`, acrescentado por `node scripts/build-tools.js --sim Simulador_Consorcio_Vero.html`) busca `GET /api/simulador/cliente/<id>` (sessão do CRM; só quem enxerga o lead) → `{ id, codigo, nome, telefone, email, consultor }`, mostra no canto "Simulação para <cliente>" e, depois da senha da equipe, preenche os campos de nome, telefone/WhatsApp e e-mail do cliente que estiverem vazios (também os que aparecem em etapas seguintes; campos do consultor, plano, grupo e valores não são tocados; o que o especialista digitar não é sobrescrito). Sem `?crm`, o simulador funciona sozinho. "Gerar simulação" também registra a data, a hora e quem gerou.

**PDF do Simulador Vero em Propostas.** Com `?crm=<id>`, a ponte também carrega o leitor do resumo e acompanha o PDF que o simulador entrega para download (o arquivo PDF gerado no navegador). Ao gerar, envia `POST /api/simulador/cliente/<id>/proposta` (sessão do CRM, quem pode editar o lead) com `{ pdf_base64, pdf_nome, snapshot }`: a proposta é criada (ou atualizada, enquanto for rascunho sem link) no negócio aberto do cliente, com os valores lidos do resumo pelo rótulo (Crédito, Parcela inicial, Prazo, Taxa administrativa, Fundo de reserva, Fator redutor, Adesão, Seguro prestamista, Abatimento do lance, Projeção de contemplação, Tipo do plano, Administradora), o PDF anexado (Documentos, tipo "Proposta") e o registro "PDF gerado" no histórico. O simulador mostra "Proposta PR-… criada em Propostas no CRM" e o atalho "Abrir em Propostas no CRM". Sem negócio aberto, avisa que é preciso abrir um.

## 15. Landing pages (LPs) e rastreio de campanhas (UTM)

- **LPs atuais:** `public/lp/index.html` (LP Consórcios, a geral — vai como `index.html` da hospedagem) e `public/lp/lp-planejamento.html` (LP Planejamento). O CRM também as serve em `/lp/` e `/lp/lp-planejamento.html`.
- **Envio:** `POST /api/publico/lp/leads` (sem login, CORS conforme `lp_allowed_origins`/`LP_ALLOWED_ORIGINS`, limite de 8 envios por IP a cada 10 minutos, aceite da Política de Privacidade obrigatório, campo-armadilha `website`).
  - Consórcio: simulador (`categoria`, `modo`, `credito`, `parcela`, `prazo`) e Mecanismo de Alavancagem (`tipo: "alavancagem_financeira"`, `credito`, `inicio`, `simulacao`) → área **consórcio**, qualificação preenchida (objetivo, crédito, parcela, prazo, urgência).
  - Planejamento: `tipo: "planejamento_financeiro"`, `objetivo`, `prazo`, `renda_familiar`, `consegue_guardar`, `origem: "LP Planejamento · <posição>"` → área **planejamento**.
  - LPs futuras: `area` (`consorcio`, `planejamento`, `seguros`, `investimentos`), `lp` (identificador cadastrado), `formulario` e `respostas` (`{ "Pergunta": "Resposta" }` ou `[{ pergunta, resposta }]`). Campos que o CRM não conhece também ficam registrados.
  - Comuns: `nome`, `email`, `celular`/`telefone`, `preferencia_contato`, `melhor_horario`, `aceite_privacidade`, `aceite_notificacoes`/`aceite_contato`, `pagina`, `utm` e `rastreio`.
- **No CRM:** cadastro com origem **LP (landing page)** e campanha = `utm_campaign` (ou o nome da LP); negócio na etapa Tentativa de contato com a **área** do formulário; tudo o que a pessoa preencheu nas **observações do cadastro** e na nota **Formulário da LP** (aba Notas do painel do lead); a origem (`contact_origins`) guarda as UTMs, `source_ref = lp:<lp>:<formulário>` e, em `other_params`, a LP, a página, o referrer, o canal, os identificadores de clique e o primeiro e o último toque. Telefone ou e-mail já cadastrado: não duplica, registra a nova origem e completa (ou abre) o negócio da mesma área. Sem responsável, a roleta distribui na hora.
- **Rastreio (`public/lp/vero-rastreio.js`):** guarda por 90 dias, no navegador, o primeiro e o último toque (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `utm_id`, `gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`, `msclkid`, `li_fat_id`, página, referrer e data). Sem UTM, identifica o canal (Google orgânico, Instagram, Facebook, LinkedIn, TikTok, YouTube, WhatsApp, outro site ou direto). Completa todo envio para `/api/publico/lp/leads` com `rastreio`, `utm`, `lp` e `area`. API: `VeroLP.endpoint()`, `VeroLP.enviar(dados)`, `VeroRastreio.utm()`, `VeroRastreio.dados()`.
- **Configuração da LP:** `window.VERO_LP = { crm, lp, area }` no `<head>`. `crm` = endereço do CRM (ex.: `https://crm.veroconsorciosbr.com.br`); vazio só quando a LP é servida pelo próprio CRM em `/lp/`.
- **Preparar uma LP (nova versão ou LP nova):** `node scripts/preparar-lp.js entrada.html saida.html --lp <identificador> --area <área> [--crm https://…]` embute a configuração e o rastreio (sem duplicar ao rodar de novo) e troca o `leadEndpoint:""` da LP pelo endereço do CRM. Sem `leadEndpoint`, use `VeroLP.enviar(...)` no envio do formulário.
- **Tela Ferramentas › LPs e rastreio** (líder e administrador): LPs cadastradas (`GET/PUT /api/lps`), **gerador de link com UTM** no padrão da Vero, **desempenho** (`GET /api/lps/desempenho?dias=30&por=lp|formulario|area|fonte|midia|campanha|conteudo`: entradas, cadastros, com R1, ganhos e conversão) e **Baixar** o arquivo da LP já com o endereço deste CRM (`GET /api/lps/<lp>/arquivo`, usa `PUBLIC_URL`).
- **Padrão de UTM:** minúsculas, sem acento e sem espaço; `utm_campaign = área_tema_aaaa-mm` (ex.: `consorcio_imovel_2026-11`, `planejamento_dividas_2026-11`); `utm_source` (google, meta, instagram, facebook, youtube, tiktok, linkedin, whatsapp, email, sms, parceiro, indicacao, evento, offline); `utm_medium` (cpc, pago_social, display, video, organico, email, mensagem, referencia, qrcode); `utm_content` = criativo; `utm_term` = público ou palavra-chave.

## 16. Domínio do CRM e cópia de teste no Supabase

- **Domínio `crm.veroconsorciosbr.com.br`:** no DNS do domínio, crie o registro **A** `crm` apontando para o IP do servidor e rode `sudo DOMINIO=crm.veroconsorciosbr.com.br DEMO=0 bash deploy/instalar-ubuntu.sh`. O instalador define `PUBLIC_URL`, liga o HTTPS (Caddy, certificado automático) e deixa o CRM só atrás do domínio. Depois: no Google Cloud, cadastre o retorno `https://crm.veroconsorciosbr.com.br/api/google/retorno`; no WhatsApp (Meta), o webhook `https://crm.veroconsorciosbr.com.br/api/whatsapp/webhook`; as LPs já enviam para `https://crm.veroconsorciosbr.com.br/api/publico/lp/leads`. Para aceitar leads só do site da Vero, use `LP_ALLOWED_ORIGINS=https://veroconsorciosbr.com.br,https://www.veroconsorciosbr.com.br`.
- **Fora dos buscadores:** o CRM responde `X-Robots-Tag: noindex, nofollow` e `/robots.txt` com `Disallow: /` (área restrita; as LPs oficiais ficam no site).
- **Cópia de teste no Supabase (`scripts/supabase-sync.js`, `npm run supabase`):** recria o schema `crm_teste` (Postgres) com todas as tabelas do CRM e copia os dados — um retrato do CRM para testes e BI; o CRM continua usando o próprio banco.
  - Arquivo: `CRM_DB=data/crm.db npm run supabase -- --arquivo crm_teste.sql` e cole no **SQL Editor** do Supabase (ou `psql "$URL_DO_BANCO" -f crm_teste.sql`).
  - Direto: `SUPABASE_ACCESS_TOKEN=sbp_… SUPABASE_PROJECT_REF=<ref do projeto> npm run supabase -- --enviar` (token pessoal em supabase.com › Account › Access Tokens; o `ref` está em Project Settings). Também lidos do `config.env`.
  - Opções: `--schema <nome>`, `--sem-dados`, `--sem-anexos`.
  - Segurança: sem a tabela de sessões; senhas, tokens, hashes e chaves cifradas como NULL; configurações com segredo (SMTP, Google) fora; RLS ligado em todas as tabelas, sem políticas, e o schema fora da API pública (anon/authenticated sem acesso). Dados pessoais dos clientes (CPF, telefone) vão junto: use um projeto Supabase só da Vero.
  - Tipos: INTEGER → bigint, REAL → double precision, TEXT → text, BLOB → bytea; `id` vira identity; índices simples e únicos recriados; chaves estrangeiras como `NOT VALID`.
  - **Projeto de teste:** `vero-crm-teste` (organização Vero Consórcios, região São Paulo), com o schema `crm_teste` carregado a partir de `supabase/crm_teste.sql` (dados de demonstração). Como recarregar: `supabase/LEIA-ME.md`.
  - Para o CRM rodar de fato sobre o Supabase (por exemplo, na Vercel), a camada de dados precisa ser migrada do SQLite para o Postgres: é outra etapa.

## 17. Vercel + Supabase (CRM sem servidor fixo, banco Postgres)

- **Como funciona:** com `DATABASE_URL` (Postgres do Supabase), o CRM grava tudo no Supabase, no schema `crm` (configurável em `CRM_PG_SCHEMA`); sem ela, continua no SQLite (`CRM_DB`). O mesmo código roda nos dois: o SQL do CRM é traduzido para o Postgres na hora (`server/pg/translate.js`) e um cliente Postgres próprio, sem dependências (`server/pg/protocol.js`, TLS + SCRAM), atende pela mesma interface síncrona (`server/pg/index.js` + `worker.js`).
- **Schema:** `server/pg/schema.sql`, gerado de `server/db.js` por `npm run pg:schema` (rode depois de mudar tabelas). Na primeira requisição de cada versão, o CRM aplica o schema (idempotente: cria o que falta, não apaga nada) e os valores iniciais, com bloqueio para duas instâncias não fazerem isso juntas.
- **Vercel:** `api/index.js` recebe todas as rotas `/api/*` (`vercel.json › rewrites`); `public/` é servido direto pela Vercel com os mesmos cabeçalhos de segurança do servidor; região `gru1` (São Paulo, perto do Supabase `sa-east-1`).
- **Rotinas periódicas** (distribuição da fila, temperaturas, propostas vencidas, financeiro, presença na R1): sem processo fixo, rodam no primeiro acesso à API depois do prazo (5, 15 e 60 minutos; a última execução fica no banco) e uma vez por dia pelo agendamento da Vercel (`/api/cron` às 05h17 de Brasília, protegido por `CRON_SECRET`; a mesma chamada começa a coleta das cartas contempladas, seção 22).
- **Variáveis na Vercel:** `DATABASE_URL` (obrigatória: Supabase › **Connect** › **Session pooler**, porta 5432 — a conexão direta é só IPv6 e o pooler de transação não guarda o schema da sessão), `CRM_SECRET_KEY` (sem ela, uma chave é criada e guardada no banco), `PUBLIC_URL=https://crm.veroconsorciosbr.com.br`, `CRON_SECRET`, as do Google e do SMTP do `config.env`, e para a **versão de teste** `CRM_DEMO=1` + `DEMO_PASSWORD` (banco vazio recebe os dados de demonstração na primeira requisição).
- **Limites da Vercel:** requisições e respostas de até 4,5 MB (anexos de até ~3 MB, por causa da codificação em base64); a primeira requisição depois de um tempo parado é mais lenta (a função "acorda" e conecta no banco); a verificação de presença da R1 pelo Meet roda quando o CRM está em uso.
- **Testes no Postgres:** `TEST_DATABASE_URL=postgresql://… npm run test:pg` roda a suíte inteira num schema limpo (apaga o schema `crm` desse banco: use um banco de teste).

## 18. Tela Integrações e WhatsApp Lite (QR Code)

### 18.1 Tela Integrações (menu Integrações)

Cartões por categoria, com a situação de cada conexão e o botão Conectar/Gerenciar (`GET /api/integracoes/painel`):

| Categoria | Integrações | Quem vê |
|---|---|---|
| Mensageria | WhatsApp Lite, WhatsApp Business (API oficial), Instagram, LinkedIn (em breve) | WhatsApp Lite e LinkedIn: todos (cada usuário conecta o seu). API oficial: líder e administrador. Instagram: só o administrador |
| Voz | Discadora | Líder e administrador |
| Marketing | Meta Ads, Google Ads (em breve), LinkedIn Ads (em breve) | Líder e administrador |
| Produtividade | Google Agenda | Todos (cada usuário conecta a sua) |
| Sistema | E-mail (SMTP), IA generativa, API de leads, Conexão BI | Líder e administrador |

- **Especialista e leitura** veem só as integrações de uso pessoal (marcadas "Usuário"). **Líder e administrador** veem todas.
- Credenciais da empresa (Meta, discadora, SMTP, IA, BI) continuam só com o administrador, em Configurações › Integrações; o líder vê a situação.

### 18.2 WhatsApp Lite: como funciona

- **Igual ao WhatsApp Web:** em **Comunicação › WhatsApp**, o usuário clica em **Conectar meu WhatsApp** (ou no ícone de QR Code no topo da lista) e o QR Code aparece na própria tela. No celular (Business ou pessoal): **Aparelhos conectados › Conectar um aparelho** e lê o código. A tela se atualiza sozinha quando conecta, e as conversas com os clientes passam a aparecer na lista. "Gerar outro QR Code" renova o código da mesma conexão. Também dá para conectar por Integrações › WhatsApp Lite › Nova instância.
- **Por que existe o conector:** o WhatsApp Web só recebe mensagens enquanto a aba está aberta. No CRM, quem fica "com a aba aberta" 24 horas é o conector (servidor compatível com a Evolution API, seção 18.4): ele mantém o aparelho conectado e repassa cada mensagem ao CRM, mesmo com o computador do especialista desligado. A Vercel não mantém conexões abertas entre uma requisição e outra, por isso o conector roda fora dela.
- As conversas vão para **Comunicação › WhatsApp**, junto com as do número oficial, com o canal e a instância indicados.
- **Privacidade (padrão):** só entram as conversas com números que já estão no CRM (lead ou cliente). Mensagens de amigos e família do número pessoal são ignoradas. O dono pode trocar para "Registrar todas as conversas" no menu ⋯ da instância.
- Grupos, listas de transmissão e canais são ignorados.

### 18.3 Acesso dos membros

| Nível | O que faz |
|---|---|
| Sem acesso | Não vê as conversas do número |
| Só ver | Lê as conversas (não responde e não abre o cadastro de lead de outro especialista) |
| Ver e enviar | Lê e responde pelo número |

- O **dono** da instância, o **líder** e o **administrador** têm sempre acesso completo e são os únicos que mudam o acesso, desconectam ou excluem.
- "Acesso para todos" define um nível mínimo para a equipe inteira; o nível individual mais alto prevalece.
- Abrir a conversa zera as não lidas só para quem atende (o responsável). O líder acompanhando não apaga o aviso do especialista. Uma resposta dada pelo celular também marca a conversa como vista.

### 18.4 Servidor (Evolution API v2)

O WhatsApp Lite usa um servidor compatível com a **Evolution API v2** (Baileys), hospedado pela Vero numa VPS ou contratado. O CRM não assume nenhum fornecedor.

- **Atenção ao "EvoGo":** o Evolution Go é outro produto (em Go), com outras rotas e outro formato de webhook; não é compatível com o CRM. Use a **Evolution API v2**.
- **Instalador para VPS (Locaweb ou outra, Ubuntu 22.04/24.04, a partir de 1 GB de RAM):** `deploy/whatsapp-lite/instalar-evolution.sh`, autocontido. Ele instala o Docker, cria 2 GB de swap quando a RAM é menor que 2 GB e gera em `/opt/vero-whatsapp` o Docker Compose: Evolution API **v2.3.8** com cache local (sem Redis), Postgres enxuto e Caddy com HTTPS automático, além dos registros com tamanho limitado. Parado, o conjunto usa cerca de 270 MB. Também instala o atalho `vero-whatsapp` (situacao, registros, reiniciar, dados). Rodar de novo mantém a chave, as senhas e os números conectados. Passo a passo completo (Locaweb, DNS na HostGator, CRM, QR Code e agente) em `deploy/whatsapp-lite/LEIA-ME.md`. A versão fica fixa: a partir da 2.4, a Evolution API exige ativação de licença.

- **Configuração (administrador):** Integrações › WhatsApp Lite › *Servidor do WhatsApp Lite*: endereço (`https://…`) e chave global (`apikey`), guardada cifrada no banco. Ou no ambiente: `EVOLUTION_API_URL` e `EVOLUTION_API_KEY` (têm prioridade sobre a tela). Ao salvar um endereço ou uma chave novos, o CRM confere o conector na hora (`GET /instance/fetchInstances`) e avisa se ele não respondeu, se o certificado HTTPS ainda não saiu ou se a chave foi recusada. A configuração é salva de qualquer jeito.
- **Webhook:** o CRM cadastra sozinho, ao criar a instância, `https://SEU-CRM/api/whatsapp/lite/webhook/<token da instância>` com os eventos `QRCODE_UPDATED`, `CONNECTION_UPDATE`, `MESSAGES_UPSERT` e `MESSAGES_UPDATE`. O endereço precisa ser HTTPS público (`PUBLIC_URL`). Cada instância tem um token próprio; token desconhecido recebe 401.
- **Chamadas usadas:** `POST /instance/create`, `POST /webhook/set/{instância}`, `GET /instance/connect/{instância}` (QR Code), `GET /instance/connectionState/{instância}`, `GET /instance/fetchInstances`, `DELETE /instance/logout/{instância}`, `DELETE /instance/delete/{instância}`, `POST /message/sendText`, `POST /message/sendMedia`, `POST /message/sendWhatsAppAudio` e `POST /chat/getBase64FromMediaMessage` (para baixar foto, áudio ou documento recebido).
- **Mensagens que não entram:** um número conectado com "Só conversas com cadastros do CRM" ignora quem ainda não está no CRM (exceto no número central com o agente de IA ligado). Cada mensagem ignorada é contada na instância, com o motivo e o número, e a linha da instância avisa "N mensagens recebidas não entraram no CRM".
- **Endereçamento novo do WhatsApp (LID):** a mensagem pode chegar com um identificador (`…@lid`) no lugar do número. O número vem em `remoteJidAlt`/`senderPn` quando o WhatsApp manda; o CRM guarda o LID na conversa (`wa_conversations.lid`) sempre que ele vem junto com o número e reconhece pelo LID as mensagens que chegam só com ele. LID nunca visto, sem número, fica contado como mensagem que não entrou.
- **Busca de mensagens no conector (sem depender do aviso):** ao listar as conversas e ao mostrar uma conversa do WhatsApp Lite (a tela consulta a conversa aberta a cada 5 segundos), o CRM busca no conector, no máximo a cada 6 segundos por número (`WA_LITE_SYNC_MS`), as mensagens desde a última busca, com 3 minutos de folga (`POST /chat/findMessages/{instância}` com `where.messageTimestamp.gte/lte`), e os status de entrega e leitura (`MessageUpdate`). É o mesmo caminho do envio, então as respostas aparecem mesmo quando o aviso do conector (webhook) não chega ao CRM. Mensagens já registradas não se repetem e a mesma mensagem que não entra é contada uma vez. O agente de IA e as notificações na hora continuam dependendo do aviso.
- **Conferir recebimento** (menu da instância, para quem gerencia o número): confere se o número está conectado, recadastra no conector o endereço de aviso (webhook) se estiver diferente do esperado ou sem os eventos, testa se o CRM responde pelo próprio endereço público (o mesmo que o conector usa; resposta 401/403 indica proteção por login na Vercel: defina `PUBLIC_URL`), busca as mensagens no conector na hora e aponta quando o último aviso é mais antigo que a última mensagem do conector (aviso não está chegando), mostra o último aviso do conector e as mensagens que não entraram, com a opção de registrar todas as conversas. **Reconectar** também recadastra o endereço de aviso. O endereço do conector colado por engano no campo "Endereço do CRM para o webhook" é recusado (e ignorado, se já estava salvo).
- **Diagnóstico na VPS:** `deploy/whatsapp-lite/diagnostico.sh` (ou `vero-whatsapp diagnostico`) mostra os números no conector, o webhook e o teste dele, as últimas mensagens (número, LID com ou sem número) e os erros recentes, sem a chave nem os números completos.
- **Modo de teste:** sem servidor configurado, o administrador pode ligar o modo de teste: o QR Code é ilustrativo e o botão **Simular leitura** conecta a instância; as mensagens ficam só no CRM.

### 18.5 Guia WhatsApp (Comunicação › WhatsApp)

- **Lista:** filtros **Todas**, **Não lidas** e **Minhas** (do responsável que está vendo), busca por nome, número e texto das mensagens, filtro por canal/número. Cada conversa mostra a foto/iniciais, as não lidas, as **iniciais do responsável** (ex.: GB) e a **etapa do lead no pipeline** (Lead, Tentativa de contato, Qualificação, R1, R2, Negociação…), identificada pelo número do contato.
- **Topo da conversa:** nome, número, etapa no pipeline, responsável e o canal (WhatsApp oficial ou WhatsApp Lite · nome da instância).
- **Mensagens:** separadores por dia, eventos do negócio ("Negócio criado em…", mudanças de etapa), confirmações de envio/entrega/leitura, foto, vídeo, áudio e documento.
- **Envio:** texto com emoji, anexos (foto, vídeo, documento) com legenda, gravação de áudio pelo microfone e modelos aprovados (número oficial). Limite de **3 MB por arquivo** (`WA_MAX_FILE_MB`), por causa do limite de 4,5 MB por requisição da Vercel. No número oficial, áudio precisa ser OGG ou MP3 (a gravação do navegador em WebM não é aceita pela Meta).
- **Ver:** painel ao lado com o lead (etapa, responsável, crédito, próxima ação), a **IA Vero** (perguntas sobre a conversa e o lead, com "Usar como resposta") e o **Histórico**. Botões para **converter a conversa**: Agendar reunião (R1/R2), Gerar proposta e Fechamento.
- **Pipeline:** o cartão do lead com conversa no WhatsApp mostra o ícone do WhatsApp (com as não lidas); clicar abre a conversa.

## 19. Agente de IA no WhatsApp (atendimento e qualificação no número central)

Tela: **Integrações › Agente de IA** (o administrador configura; o líder vê a situação e os números). Na conversa: faixa **IA atendendo** com o botão **Assumir conversa** / **Devolver para a IA**.

- **Onde atende:** só no **número central** da Vero: um número do WhatsApp Lite (conectado por QR Code no conector) ou o número oficial. Os números pessoais dos especialistas não são atendidos pela IA. Ao ligar o agente num número Lite, ele passa a registrar todas as conversas (não só as de quem já está no CRM), porque recebe leads novos.
- **Fluxo:** o lead escreve → número desconhecido vira **lead** (origem WhatsApp, nome do perfil do WhatsApp) e entra na distribuição → a IA responde, apresenta-se como assistente virtual e faz a **triagem** (as 6 perguntas da aba Qualificação: interesse, dor/necessidade, impacto/prazo, decisor, faixa de investimento, faixa de renda), registrando cada resposta no CRM (triagem completa com interesse leva o negócio para **Qualificação**) → com **fit** (critério configurável), oferece horários livres da agenda do especialista responsável e **agenda a R1** (com Google Meet e convite por e-mail quando configurados; o negócio vai para a coluna R1) → passa a conversa para o especialista e o avisa.
- **Passagem para uma pessoa:** quando o lead pede, reclama, já é cliente, pergunta valores, taxas, propostas ou contratos, envia algo que a IA não avalia, não tem fit, depois da R1 agendada, ou se a IA ficar indisponível (nesse caso o lead recebe uma mensagem de cortesia). Se alguém da equipe responder pelo CRM ou pelo celular, a IA para na hora. O especialista pode **Assumir** ou **Devolver para a IA** a qualquer momento.
- **Regras fixas:** não promete data de contemplação nem garante aprovação, rentabilidade ou taxa; não informa valores de parcela ou de proposta; não pede CPF, documentos, senhas ou cartão; diz que é uma IA se perguntarem; respeita quem pede para não receber mensagens e a oposição a contato por WhatsApp do cadastro.
- **Configuração:** número central, nome da assistente, provedor e modelo (Gemini: `gemini-3.8-flash` padrão; Claude: `claude-opus-5-5`, `claude-sonnet-5-5` ou `claude-haiku-5-5`), duração da R1, dias e horários para a R1, antecedência mínima, critério de fit e orientações extras. A Base da IA Vero (perguntas, objeções e mensagens) entra no conhecimento do agente.
- **Provedor:** **Google Gemini** (padrão, com plano gratuito) ou **Anthropic Claude**, escolhido na tela do agente e trocável a qualquer momento (cada um com o seu modelo). As chaves são as mesmas da IA generativa (seção 11) e podem ser informadas na própria tela do agente. No Gemini, as ferramentas vão como `functionDeclarations` (parâmetros em `parametersJsonSchema`), o resultado de cada ferramenta volta como `functionResponse` com papel `user` e o conteúdo do modelo é devolvido sem alterações (preserva as assinaturas de raciocínio). Limite do plano gratuito atingido: o lead recebe a mensagem de cortesia e a conversa passa para o especialista com o motivo "Limite de uso da IA atingido".
- **Funcionamento técnico:** o agente roda dentro da requisição do webhook (a Vercel não executa nada depois da resposta). Mensagens seguidas do lead são juntadas (espera de `WA_AGENT_DEBOUNCE_MS`, padrão 6 s) e uma trava por conversa impede duas respostas ao mesmo tempo. Chamada à IA (Gemini ou Claude) com ferramentas (`salvar_triagem`, `salvar_qualificacao`, `horarios_r1`, `agendar_r1`, `transferir_especialista`, `encerrar_sem_fit`), cache do prompt do sistema e fallback de modelo do lado da Anthropic.
- **Registro e custos:** cada ação fica em `wa_agent_log` (novo lead, triagem, R1 agendada, transferência, sem fit, erro) com os tokens usados. A tela mostra os números dos últimos 30 dias e, no Claude, uma estimativa do custo. Ordem de grandeza por lead qualificado (cerca de 10 mensagens): US$ 0,40 no Opus 5.5, US$ 0,20 no Sonnet 5.5, menos de US$ 0,02 no Haiku 5.5; no plano gratuito do Gemini, sem cobrança dentro dos limites.
- **Rotas:** `GET|PUT /api/whatsapp/agente` (configuração e números), `POST /api/whatsapp/conversas/:id/ia` `{ acao: "assumir" | "devolver" }`.
- **Modo de teste:** campo "Modo de teste: atender só estes números" (um por linha). Com a lista preenchida, a IA só responde a esses números, e conversas de outras pessoas com o número central não entram no CRM (útil para testar com um número pessoal). Vazio: a IA atende todos que escreverem para o número central.
- **Especialista padrão para leads novos:** quando a roleta não define ninguém, o lead criado pela IA fica com esse especialista (e a R1 é marcada na agenda dele).
- **Teste no computador antes da VPS:** `deploy/whatsapp-lite/teste-no-computador/` sobe no Docker Desktop o CRM de teste (dados de demonstração, banco próprio, sem ler o `config.env`), o conector Evolution API v2.3.8, o Postgres e o Redis, só em `localhost`. O conector avisa o CRM em `http://crm.vero.test:3000` (`EVOLUTION_WEBHOOK_BASE`). Passo a passo em `deploy/whatsapp-lite/teste-no-computador/LEIA-ME.md`.
- **Endereço do CRM para o webhook:** `EVOLUTION_WEBHOOK_BASE` (ou o campo na tela do servidor do WhatsApp Lite) troca o endereço que o conector usa para avisar as mensagens; padrão: o endereço público do CRM.
- **Acesso:** as conversas do número central que passaram para um especialista (responsável pela conversa ou pelo lead) aparecem para ele, que pode responder mesmo sem acesso ao número.


## 20. Avisos por WhatsApp para o responsável (novo lead e R1 agendada)

Tela: **Integrações › Avisos por WhatsApp** (o administrador configura; o líder vê). Serviço: `server/services/waautomation.js`.

- **Quando:** novo lead para o especialista (cadastro com responsável, landing page, API, agente de IA, e distribuição pela roleta ou manual) e R1 ou R2 agendada na agenda dele. O responsável recebe também quando ele próprio cadastrou o lead ou agendou a reunião; a opção "Não avisar quando o próprio responsável fez a ação" (`skip_self`, desligada por padrão) deixa esses avisos registrados como "Não enviado". O mesmo aviso não se repete para a mesma pessoa. Configurações salvas antes da revisão 2 passam a avisar o próprio responsável e a R2, mantendo os modelos.
- **Para quem:** o responsável, no **WhatsApp comercial** de Meu perfil (sem ele, o telefone), aceito em qualquer formato (+55, 0 + DDD, espaços). A tela mostra **Quem recebe**, com o número usado para cada pessoa. Sem número: o aviso fica registrado como "Responsável sem WhatsApp no perfil". Se o WhatsApp de alguém for o mesmo número que envia os avisos, a tela alerta: o aviso cai na conversa consigo mesmo e o WhatsApp não notifica.
- **Por onde:** o número do WhatsApp Lite escolhido (padrão: o número central do agente de IA ou o primeiro conectado), pela Evolution API (`/message/sendText`). Se o CRM marcou o número como desconectado (o aviso de conexão do conector pode não ter chegado), confere a conexão no conector antes de desistir. Não abre conversa de lead: o eco do aviso que o conector devolve é reconhecido e ignorado. Com o WhatsApp Lite em modo de teste, o envio é registrado como simulado.
- **Modelos:** editáveis, até 1.000 caracteres, com *negrito* do WhatsApp e variáveis {{nome_lead}}, {{origem}}, {{campanha}}, {{origem_campanha}}, {{telefone_lead}}, {{responsavel}}, {{link_lead}} e, na R1, {{data_reuniao}}, {{horario_reuniao}}, {{link_reuniao}} (o Meet, quando houver) e {{tipo_reuniao}}. Modelos padrão: "🚨 *NOVO LEAD NO CRM!*" (nome, origem, campanha) e "📅 *NOVA R1 AGENDADA!*" (lead, data, horário, link da call).
- **Envio:** fila `wa_automation_log`, preenchida na mesma transação do evento e enviada logo depois da requisição (o roteador envia a fila após cada ação que altera dados) e pelas rotinas (fila de leads a cada 15 minutos e a de 5 minutos), que tentam de novo as falhas (até 3 vezes nas últimas 6 horas). Situações: na fila, enviada, enviada (modo de teste), falhou (com o motivo), responsável sem WhatsApp, sem número para enviar.
- **API:** `GET/PUT /api/whatsapp/avisos`, `POST /api/whatsapp/avisos/teste` (envia ao próprio WhatsApp do administrador um exemplo com dados fictícios).


## 21. Agente de IA no n8n (fluxo na VPS, 24 horas)

Provedor **Fluxo do n8n na VPS** na tela do agente (seção 19). A IA roda num fluxo do n8n instalado na mesma VPS do conector (`deploy/n8n/instalar-n8n.sh`, guia em `deploy/n8n/LEIA-ME.md`); o CRM continua decidindo quando a IA atende e enviando as mensagens. Serviço: `server/services/n8n.js`.

- **Caminho:** o conector avisa o n8n de cada mensagem pelo webhook global (`WEBHOOK_GLOBAL_URL=http://n8n:5678/webhook/vero-whatsapp`, só `MESSAGES_UPSERT`, pela rede interna da VPS; de fora, o Caddy responde 403 nesse caminho). O aviso de cada número para o CRM continua (status, conexão, QR), com tentativas curtas (`WEBHOOK_REQUEST_TIMEOUT_MS=8000`, 2 tentativas) porque a Evolution envia o aviso do número antes do global.
- **Mesmas regras do agente do CRM** (`waagent.gate`): agente ligado, número central, modo de teste, conversa com o especialista (Assumir/Devolver, resposta de uma pessoa pelo CRM ou celular), conversa que a equipe já atendia, oposição a contato. Com o provedor n8n, o agente interno não responde (`onInbound` devolve nada); `ready` exige o token.
- **Token:** gerado em Integrações › Agente de IA no WhatsApp (`POST /api/whatsapp/agente/n8n/token`, só administrador), mostrado uma vez e guardado como hash em `settings.wa_agent.n8n_token_hash`. O n8n manda `Authorization: Bearer crm_n8n_...`. A tela mostra o endereço do CRM, o final do token e o último contato do n8n.
- **API (token do n8n):**
  - `GET /api/integracoes/n8n/status`: conferência (usada pelo instalador): agente ligado, provedor, número central, modo de teste.
  - `POST /api/integracoes/n8n/mensagem` com o corpo do aviso da Evolution (`{event, instance, data}`): registra a mensagem (sem duplicar a que chegou pelo aviso do número ou pela busca no conector; serve também de caminho de recebimento). Junta mensagens seguidas (`WA_AGENT_DEBOUNCE_MS`), pega a trava da conversa (espera até `N8N_WAIT_LOCK_MS`, padrão 35 s; trava de 180 s) e cria o lead se preciso. Resposta: `{atender, motivo, conversa_id, turno, sistema, mensagem, lead, modelo_gemini, urls: {acao, responder}}`. `sistema` = instruções do agente + dados do lead + histórico em texto; `mensagem` = as mensagens do cliente depois da última resposta. Motivos sem atendimento: `evento_ignorado`, `numero_desconhecido`, `mensagem_da_equipe`, `mensagem_ignorada`, `ia_desligada`, `fora_do_numero_central`, `modo_de_teste`, `com_especialista`, `equipe_ja_atendia`, `sem_token_n8n`, `agente_do_crm`, `nova_mensagem`, `ocupada`, `ja_respondida`, `bloqueado`.
  - `POST /api/integracoes/n8n/acao/:acao` `{conversa_id, turno, dados}`: as mesmas ferramentas do agente do CRM (`salvar_triagem`, `salvar_qualificacao`, `horarios_r1`, `agendar_r1`, `transferir_especialista`, `encerrar_sem_fit`). Campos vazios, nulos ou zero ficam de fora. Turno que não é o atual: 409.
  - `POST /api/integracoes/n8n/responder` `{conversa_id, turno, texto | erro, tokens_entrada, tokens_saida}`: o CRM envia pelo conector como mensagem da IA, registra o uso e libera a trava. Com `erro`, manda a mensagem de cortesia e passa ao especialista. Se o especialista assumiu durante o turno, não envia.
  - `GET /api/integracoes/n8n/pendentes` e `POST /api/integracoes/n8n/retomar`: conversas devolvidas à IA (botão "Devolver para a IA") com mensagens do lead sem resposta ficam marcadas (`wa_conversations.ai_resume_at`). O fluxo de retomada confere a cada minuto e chama o atendimento. `/retomar` pega a mais antiga e devolve o mesmo retorno de `/mensagem`, sem espera e com o aviso de retomada no roteiro.
  - `GET /api/integracoes/n8n/conhecimento`: documentos para a base de conhecimento: a base da IA do CRM, o critério de fit, as orientações e, com a opção ligada, as transcrições das R1 (até 200) sem e-mail, telefone, CPF/CNPJ e nome do cliente.
- **Devolver para a IA:** a mensagem de cortesia (falha da IA) não conta como resposta nem entra no histórico. Ao devolver, se houver mensagens do lead sem resposta de verdade, o agente do CRM responde na hora (sem a espera de mensagens seguidas). Com o provedor n8n, a conversa fica marcada para o fluxo de retomada (até 1 minuto). Sem nada pendente, a IA espera a próxima mensagem do lead.
- **Roteiro de qualificação:** o prompt do agente (CRM e n8n) conduz por etapas: abertura, as 6 perguntas da triagem (uma por mensagem, pulando as já respondidas), complemento, e a decisão (R1 com fit, encerrar sem fit). Toda mensagem termina com a próxima pergunta, nunca só com agradecimento. Os dados do lead trazem `faltam_na_triagem` e `proximo_passo`. A tela do agente mostra as falhas da IA das últimas 24 horas (`last_error`), com a causa provável; nelas, o lead recebe só a mensagem de cortesia.
- **Memória fixa (pasta do Drive):** no fluxo de atendimento, o nó "Diretrizes da Vero" remonta o texto de cada arquivo do Drive a partir dos trechos guardados (sem sobreposição; ordem por página e linha; até 15 mil caracteres por arquivo). O texto entra na mensagem de sistema da IA em toda mensagem, em ordem de nome e com até 40 mil caracteres no total: critérios de qualificação, regras, proibições, guardrails e objeções. O agente tenta de novo uma vez (5 s) antes de cair na mensagem de cortesia. Na falha, o nó "Conferir o Gemini" repete um pedido mínimo (`generateContent`, 1 token) ao mesmo modelo, com a mesma credencial, e manda ao CRM o motivo do Google. Exemplos: `PERMISSION_DENIED · SERVICE_DISABLED`, ou "The Gemini API free tier is not available for this project… set up billing". Isso porque o erro do agente vem genérico ("Forbidden - perhaps check your credentials?"). A tela do agente traduz o motivo: plano gratuito indisponível (ativar o faturamento), API desativada no projeto, chave inválida, restrição, limite, região, modelo. O instalador pergunta o link da pasta (`DRIVE_PASTA`) e o põe no fluxo do Drive; trocar a pasta reimporta só esse fluxo.
- **Fluxos** (`deploy/n8n/*.json`, gerados por `npm run n8n:fluxos` a partir das ferramentas do agente):
  - **Atendimento:** webhook → Configuração (`crm_url`) → É mensagem? → CRM - Conversa → IA atende? → agente (Gemini com o modelo do CRM, `base_de_conhecimento` em PGVector e as 6 ações como HTTP Request Tool com `$fromAI`) → Responder no WhatsApp; a saída de erro do agente → Avisar falha ao CRM.
  - **Base do CRM:** todo dia às 3h, troca a cópia do CRM na tabela `vero_conhecimento`.
  - **Google Drive:** a pasta é informada num lugar só (nó "Pasta do Drive", aceita o link ou o ID). A cada hora (ou em "Importar agora") lista a pasta, compara com a base pelo `modifiedTime` guardado nos metadados, apaga as versões antigas e os arquivos que saíram da pasta e importa os novos ou alterados. Google Docs saem como texto, Planilhas como CSV e Apresentações como PDF; imagens, áudios e vídeos ficam de fora. O instalador cria a tabela `vero_conhecimento` e a credencial "Google Drive (Vero)" em branco, já ligada ao fluxo (só se ainda não existir). Testado com um Google Drive simulado: importação inicial, nada a fazer sem mudanças, arquivo alterado, arquivo removido, arquivos de outra pasta e imagem ignorados, e a IA respondendo com o conteúdo do Drive.
  - Prompt para o construtor de IA do n8n: `deploy/n8n/PROMPT-N8N.md`.
- **VPS:** n8n 2.49.6 (banco interno SQLite; o n8n 2.x pede Postgres 17 e o do conector é o 15), base de conhecimento num Postgres 17 com pgvector separado (`base-ia`), `N8N_LISTEN_ADDRESS=0.0.0.0` (VPS sem IPv6 no Docker), execuções guardadas por 14 dias. O instalador do conector reconhece o n8n (`n8n.env` + `docker-compose.n8n.yml`, `COMPOSE_FILE` no `.env`) e o mantém ao rodar de novo. O n8n usa cerca de 400 MB: recomendado VPS de 2 GB.
- **Caminho até o CRM:** algumas redes de VPS (Locaweb) não alcançam os endereços novos da Vercel (64.29.17.x, 216.198.79.x): a conexão fica esperando até o tempo acabar. Os instaladores testam `GET /api/saude`. Se o caminho normal não responde, testam outros endereços da Vercel (76.76.21.21, 76.76.21.98, 216.198.79.1, 64.29.17.1; a Vercel atende o site em qualquer um deles). O primeiro que responder fica fixo em `extra_hosts` do conector e do n8n (`crm.env`, `docker-compose.crm.yml`). Isso também resolve o aviso do conector ao CRM (respostas dos leads). Sem nenhum caminho, o instalador do n8n mostra um bloco de diagnóstico (DNS, cada endereço, GitHub, Vercel e Google) e para. No instalador do conector, o teste é opcional (`CRM_URL=...`).
- **Testes:** `test/api.test.js` (token, mensagem repassada, ações, resposta, ocupada, turno expirado, R1, Assumir/Devolver, falha, modo de teste, base de conhecimento). Teste ponta a ponta feito com os instaladores (conector + n8n) e um Gemini simulado: triagem, horários, R1 agendada, consulta à base, falha do modelo, Assumir/Devolver e mensagens seguidas.

## 22. Cartas contempladas: coleta dos parceiros, LP de compra e comunidade

Tela e regras em `docs/ESPECIFICACAO.md` §27. Serviços: `server/services/contemplated.js` (painel, junção, proposta, comunidade), `contemplated-collect.js` (parceiros e coleta), `contemplated-scrape.js` (caminhos, termo de procura e navegação), `contemplated-tables.js` (reconhecimento das tabelas, mapa dos campos e dupla validação pelo nome da coluna), `contemplated-pagedata.js` (fonte de dados da página), `contemplated-cards.js` (listagem em cards), `contemplated-terms.js` (base de termos), `contemplated-buy.js` (compras) e `htmlxpath.js` (leitor de HTML e XPath próprio, sem dependências).

### 22.1 Coleta diária (agendamento)

- **Vercel:** `vercel.json › crons` chama `GET /api/cron` às **08h17 UTC (05h17 de Brasília)**, com `Authorization: Bearer <CRON_SECRET>` (no plano Hobby, a Vercel dispara em algum momento dentro da hora marcada, entre 05h e 05h59, ainda antes das 8h). A mesma chamada roda as rotinas diárias (antes às 06h17) e começa a coleta do dia (uma vez por dia, se a coleta estiver ligada na configuração). Cada execução usa até ~48 s; se a fila não terminou, a execução chama `GET /api/cron/contempladas?continuar=1` (mesmo token) antes de responder, e assim por diante até o fim (no máximo 60 continuações por fila).
- **Agendamento externo (opcional, ex.: n8n):** `GET /api/cron/contempladas` com o mesmo `Authorization: Bearer <CRON_SECRET>` começa a coleta do dia (se ainda não começou) ou continua a fila; `?continuar=1` só continua. Resposta: `{ ok, contempladas: { done | busy | idle, queue, summary } }`. Sem `CRON_SECRET` configurado, as duas rotas respondem 401.
- **Servidor fixo (VPS):** o relógio do próprio CRM confere a cada 15 minutos e começa a coleta entre 05h e 08h de Brasília (uma vez por dia).
- **Pela tela:** Contemplada › Parceiros e coleta › **Coletar agora** (todas as configurações) ou **Coletar** (uma): cada pedido processa ~25 s e a tela continua a fila sozinha enquanto estiver aberta; uma fila que ficou pela metade aparece com o botão **Continuar agora**.
- **Requisições:** `User-Agent: VeroCRM-Coletor/1.0 (+https://veroconsorciosbr.com.br; coleta de ofertas de cartas contempladas)`, cookies da sessão do login, pausa entre páginas, até 2 novas tentativas (erro de rede, 429 ou 5xx, respeitando `Retry-After` até 10 s), redirecionamentos conferidos um a um, resposta de até 8 MB e 20 s por pedido. Sem rotação de IP nem disfarce de navegador.
- **Endereços:** só `http(s)`. Endereços internos da nuvem (169.254.x, `metadata`, `.internal`) são sempre recusados; a rede local e os endereços privados também, exceto com `CONT_ALLOW_LOCAL=1` (só para testes). `CONT_PACE` (padrão 1) multiplica as pausas; os testes usam um valor menor.
- **Login dos parceiros:** formulário do site (o CRM abre a página, envia os campos escondidos junto com o usuário e a senha e guarda os cookies) ou API JSON (pega o token no caminho informado e manda no cabeçalho escolhido, ex.: `Authorization: Bearer`). A senha é cifrada com a chave do CRM (`CRM_SECRET_KEY`) e nunca volta para a tela nem para os registros.
- **Alertas:** fim da fila com erro ou alerta → aviso no sino dos administradores (notificação `contemplada_coleta`), **sem e-mail** (cada envio tem custo no provedor; a chave `alerta_emails` saiu da configuração). O resumo da última coleta fica em `settings.cont_ultima_coleta` (com `sumiram`: as cartas ativas que saíram do estoque) e aparece no topo do painel.
- **Base viva:** ao fim de uma coleta `ok`, a configuração fica só com as cartas desta coleta: as cartas coletadas (`origin = 'coleta'`) que não apareceram saem de `cont_letters`, com os eventos (`cont_letter_events`); `cont_runs.missing` conta as que estavam disponíveis ou reservadas. As cartas manuais não mudam; as propostas, a comunidade e a auditoria guardam a foto e o código, sem depender da carta. `erro` e `alerta` (nenhuma carta ou queda brusca) não apagam: marcam `stale = 1`. Configuração salva depois da última coleta boa (`cont_sources.updated_at` > `finished_at`) não gera alerta de queda.
- **Ativar com validação:** `POST /api/contempladas/fontes/:id/ativar` (líder e administrador) testa a configuração no site (sem a navegação) e responde `{ activated: true, found, valid, partner_activated }` (ativa a configuração e, se preciso, o parceiro) ou `{ activated: false, reason, found, valid }` (fica desativada, com `last_error = "Não ativada: …"`; auditoria `ativada` ou `ativacao_recusada`). `POST /api/contempladas/parceiros/:id/fontes` e `PATCH /api/contempladas/fontes/:id` com `active: true` (ou o PATCH que liga uma desativada) fazem a mesma validação e devolvem o resultado junto com o `id`; o POST sem `active` continua criando ativa, sem validação. `active: false` (na configuração ou no parceiro, que desliga todas as dele) marca as cartas como `stale`. A coleta de uma configuração desativada responde 400.
- **Apagar:** `DELETE /api/contempladas/parceiros/:id` apaga as cartas coletadas do parceiro (e os eventos), as coletas, os termos, o HTML, as configurações e o parceiro; as cartas manuais ligadas a ele ficam, sem `partner_id`/`source_id`. Resposta `{ removed: true, letters, manual_kept }`. `DELETE /api/contempladas/fontes/:id` faz o mesmo com a configuração: `{ removed: true, letters }`. Os dois tiram a configuração da fila e respondem 400 enquanto a coleta dela está rodando. A proposta com uma carta que saiu do estoque responde 404 ("Alguma carta selecionada não está mais no estoque…").
- **Base de termos** (tabela `cont_terms`): a normalização de cada carta passa a administradora e o segmento lidos do site pela base (termos do parceiro antes dos gerais; "igual" antes de "contém"; o mais longo primeiro; comparação sem acento, maiúsculas nem espaços) e, sem termo, tira "Consórcio(s)" do começo e do fim do nome. O texto original fica no bruto da carta. Rotas (líder e administrador): `GET /api/contempladas/termos` (termos, parceiros, sugestões e como os parceiros escrevem hoje), `POST /api/contempladas/termos`, `PATCH|DELETE /api/contempladas/termos/:id` e `POST /api/contempladas/termos/aplicar`; as que mudam a base refazem o estoque na hora (`applied: { checked, changed, kept_key }`) e mantêm a chave das cartas sem código no site, para a coleta seguinte não duplicar. Depois de uma atualização da padronização, a primeira abertura da tela (ou a primeira coleta) passa o estoque pela base uma vez (`settings.cont_padrao_versao`).

### 22.2 Scraper: HTML da página, caminhos ajustados, listagem em cards e navegação

- **Configuração** (`cont_sources`): `nav_mode` = `nenhuma` (padrão) | `rolar` | `proxima` | `carregar_mais` | `endereco`; `nav_xpath` (XPath do botão, obrigatório em `proxima` e `carregar_mais`, que valem só no formato HTML: no JSON, a resposta é 400); `nav_url` (URL padrão das páginas, obrigatória em `endereco`: o número da página entra no fim, ou no lugar de `{pagina}`/`{page}`; o endereço de uma página, como `…?page=87` ou `…/pagina/3`, é gravado sem o número); `max_pages` de 1 a 100 (páginas, cliques ou rolagens); `page_start` (primeira página); `page_kind` = `tabela` (padrão) | `listagem` (só no formato HTML; na listagem, `item_path` pode ficar vazio e crédito e entrada não são obrigatórios nos campos); `card_open` (`true`/`false`: abrir a página de cada card). `POST /api/contempladas/parceiros/:id/fontes` e `PATCH /api/contempladas/fontes/:id` aceitam também `page_html` (o HTML da página; pedido de até ~4,4 MB) com `page_html_name`, ou `remove_html: true`.
- **HTML anexado** (tabela `cont_source_html`, um por configuração): guardado limpo (sem `<script>`, `<style>`, comentários, conteúdo de `<svg>` e imagens `data:`), até 3 MB depois de limpo, com auditoria `html_anexado` e `html_removido`. `GET /api/contempladas/parceiros` devolve só `html: { name, size, created_at }` (ou `null`), o `nav_mode`, `nav_url`, `page_kind` e `card_open` de cada configuração (e `nav_modes` e `page_kinds` com os rótulos), nunca o conteúdo.
- **Testar:** `POST /api/contempladas/fontes/testar` com os campos da configuração (ou `source_id`) e, para testar sem acessar o site, `html` (com `html_name`) ou `use_html: true` (o anexado). Resposta: `origin` (`site` | `html`), `items_found`, `list` (até 200 cartas: `ok`, `reason`, administradora, segmento, crédito, entrada, prazo e parcela), `sample` (5, bruto e normalizado), `notes` (ajustes automáticos), `adjusted` e `effective` (`item_path` e o caminho de cada campo como a coleta usa), `nav` (`mode`, `label`, `limit`, `pages: [{ n, url, items, fresh, how }]`, `end` e, na URL base, `address: { base, first, second, last, pages }`), `hint` (ex.: 0 cartas no site e N no HTML anexado: as cartas aparecem por JavaScript), `sample_html` e `log`. Na listagem: `kind: "listagem"`, `cards: { count, path, how (automatico | informado | ajustado | anterior), links, fields: { campo: quantidade de cards } }`, `list` com `codigo` e `link` de cada card e `card_pages` (`{ off: true, count, missing }` com a opção desligada; `{ offline: true, count, missing }` no HTML anexado; ou `{ count, opened: [{ url, missing, got | error }] }`, até 3 páginas de card abertas no teste).
- **Testar acesso:** `POST /api/contempladas/parceiros/testar-acesso` `{ id?, ...dados do login, test_url? }` (líder e administrador): faz o login com os dados enviados por cima do cadastro salvo (senha em branco usa a salva), abre `test_url` (ou o site do parceiro) com a sessão e responde `{ ok, auth_mode, cookies (só os nomes), token, page: { url, status, title, asks_password, size }, warning, error, log }`. Não grava nada.
- **Listagem em cards** (`contemplated-cards.js`, sem dependências): os cards são o grupo de blocos irmãos que se repete com valores em R$ (pontuação: cards × (1 + campos reconhecidos ÷ 4)), descendo pelos invólucros de um filho só; o caminho usa a classe (ou as classes) que separa os cards do resto da página, o começo comum dos `id` (`starts-with(@id,"…")`) ou, sem isso, um caminho pela estrutura com os `id` estáveis (ficam fora os gerados: `phx-`, `ember`, `react`, `radix`, `headlessui`, `mui`, `:r`, `__`, uuid, 5 ou mais dígitos, letras e números misturados). O `item_path` informado é dica (acha o card inteiro a partir de um card, de parte dos cards, de um ponto dentro de cada card ou do bloco que reúne os cards). Campos pelos nomes (texto visível em ordem; `hidden`, `sr-only`, `d-none`, `aria-hidden` e `display:none` fora, a não ser reexibido em `md:`/`d-md-`; riscado — `line-through`, `<s>`, `<del>`, `<strike>` — fora); valor depois do nome dentro da caixa do campo, antes dele ou na linha de valores abaixo da linha de nomes; tabela com cabeçalho: cada coluna pelo nome do `<th>`. O link do card: `<a>` do card, o `<a>` em volta, os de dentro, `data-href`/`data-url`/`data-link` e `onclick` com `location`/`window.open`; sem `#` no fim, `mailto:`, `tel:`, `javascript:`, redes sociais e a própria página (a não ser rota com `#/`); o link presente em mais da metade de 3 ou mais cards sai. Administradoras conhecidas: a lista do mercado, as cadastradas ativas e os termos de administradora da base.
- **Página de cada card** (`card_open`): só para o card com link e sem algum campo (`credito`, `entrada`, `prazo`, `parcela`, `administradora`, `segmento`, `grupo`, `cota`); lê a área principal da página (`main`, `role="main"`, `article` ou `body`) pelos nomes, completa só os campos vazios e guarda o que leu no bruto da carta (`_card`) com a assinatura do card na lista (`_lista`): na coleta seguinte, o card igual usa o que foi guardado. Até 150 páginas por coleta, 15 s por página, pausa de 0,3 a 0,8 s entre elas e os 3 primeiros erros no registro. A fila guarda a página lida e o card onde parou (`pending`), e a navegação sai da página antes da abertura dos cards.
- **Parcela composta:** "3 x R$ 2.897,00 + 76 x R$ 2.059,30" (no campo parcela, parcelas ou prazo) → parcela pela média ponderada (2.091,11) e prazo pelo maior número de parcelas (76), por cima do prazo lido. `GET /api/contempladas/:id` devolve `composition: { text, parts: [{ n, value }], installment, term, count }` (ou `null`). `GET /api/contempladas/destaques` devolve, em cada segmento, `credit` (a soma do crédito das cartas de `total`).
- **Leitura do HTML** (`htmlxpath.js` e `contemplated-scrape.js`): `tbody` implícito nas tabelas (como o navegador), `html` e `body` implícitos nos trechos; caminho absoluto de campo lido dentro de cada carta; carta em `tr[n]`/`div[n]` generalizada para as linhas repetidas (até 3 níveis) e carta na tabela ou no bloco inteiro trocada pelas cartas de dentro, guiada pelos campos; linha só com `<th>` fora.
- **Navegação:** sem navegador e sem JavaScript, com os cookies da sessão, o mesmo User-Agent e as mesmas pausas. O "clique" vira o pedido que o botão faria: `href`; endereço no `onclick` (`location`, `location.assign/replace`, `window.open`); `data-url`, `data-href`, `data-next`, `hx-get` e `hx-post`; envio do formulário (com os campos e o botão); e `__doPostBack` (POST do formulário da página com `__EVENTTARGET` e `__EVENTARGUMENT`). Rolar para baixo procura `rel="next"`, `hx-get` com gatilho de rolagem, `data-next-url`, `data-next-page-url`, `data-load-more-url` e `data-next`, e os botões "Carregar mais"/"Próxima". Resposta em JSON: o HTML das cartas é a maior string com HTML; `next`, `next_url`, `nextUrl`, `next_page_url` ou `load_more_url` dão o pedido seguinte e `has_more: false` (ou `next: null`) encerra; sem essas chaves, o pedido seguinte troca a página (`page`, `pagina`, `pg`, `p`…) ou o deslocamento (`offset`, `start`, `skip`) do anterior. Botão desativado (`disabled`, `aria-disabled`, classes `disabled` e `aspNetDisabled`) ou sumido, pedido repetido e página vazia ou só com cartas já lidas encerram a navegação. A fila guarda o próximo pedido e as cartas já lidas (até 5.000 chaves) para a continuação.

- **Tabela pelo XPath da tabela:** com `page_kind = "tabela"`, o `item_path` que aponta para uma `table`, `tbody` ou `thead` vira as linhas com dados (`<item>//tr[td]`, sem as linhas de títulos, de uma célula só e vazias); a resposta do teste traz a nota "Tabela: N linha(s) com dados…" e `effective.item_path` continua o informado.
- **Reconhecer campos:** `POST /api/contempladas/fontes/reconhecer` (líder e administrador; mesmo corpo do Testar, com `html`/`use_html` ou o site; só formato HTML: no JSON, 400). Resposta: `{ ok, origin, table_path, rows, groups, header: { source, names }, columns: [{ n, header, key, how (nome | formato), dup, link, terms, example, filled, path }], fields: { campo: { path, term? } }, group: { key, path, count, examples } | null, missing, notes, tables, other_tables, keep, preview: { items, ok, list }, log }` ou `{ ok: false, error, notes }`. `GET /api/contempladas/parceiros` devolve `model: [{ key, names }]` (o modelo padrão de campos).
- **Termo de procura** (antes "termo fixo"): cada campo de `fields` aceita `term` (até 120 caracteres; um `{valor}` no máximo, com texto fixo além dele; sem `{valor}`, o valor é o que vem logo à direita do termo e, em `parcelas`, o prazo à esquerda vem junto: "150x R$ 2.100,00" com `R$` dá "150 x 2.100,00"; sem o termo no campo, vale o texto do próprio campo quando ele já é o valor). Valor esperado por campo: R$ (`credito`, `entrada`, `parcela`, `saldo`), número (`prazo`, até 4 dígitos), código (`grupo`, `cota`, `codigo`) ou texto (os demais). Procura no texto do campo e depois no texto da carta (células separadas por " | "; no JSON, os valores do item); a expressão (`regex`) vale depois do termo e o valor fixo (`value`) é a reserva quando nada é achado. O teste devolve `map: { fields: [{ key, label, path, term, regex, value, how, where (coluna | linha | grupo | fora | página | carta | valor fixo | texto da carta | json), column, header, filled, total, example, term_found: { campo, carta, nada } }], free_columns: [{ n, header }], header_source, columns }`.
- **Número em reais:** o valor de um campo em R$ é o número logo depois do "R$" ("150x R$ 2.100,00" → 2.100); "mil", "mi" e "k" só contam colados no número.
- **Nome da coluna (dupla validação):** cada campo de `fields` aceita `col` (até 80 caracteres; só na tabela da página HTML; vale também sem `path`). `checkColumns` (`contemplated-tables.js`) roda na leitura de cada página: o nome de cada coluna vem do cabeçalho (ou dos atributos `data-label`, `data-col`… das células) e cada campo confere a coluna onde o caminho cai. Com `col`, vale a coluna de nome igual (acento, maiúsculas, espaços e "(R$)" não contam) ou a única que o modelo padrão liga ao mesmo campo; sem `col`, o nome da coluna precisa combinar com o campo ("Entrada" não serve para o crédito). Coluna trocada (ex.: a coluna de seleção que o HTML salvo pelo navegador tem e o site não) ou caminho sem nada: o campo passa para a coluna certa (`td[3]` → `td[2]`, mantendo o resto do caminho) se os valores dela servem para o campo, a página é lida de novo e entra a nota "Dupla validação — …". O teste devolve `map.fields[].check` (`{ status: ok | trocada | pelo nome | sem coluna | sem nome | conferir, column, header, col?, from?, from_header? }`) e `effective` com o caminho corrigido; o reconhecimento devolve `col` em `fields` e `config`.
- **Travas de prazo e parcela** (`normalizeItem` em `contemplated-collect.js`): o prazo é o primeiro número inteiro que não é valor em reais, de 1 a 300 (600 quando a administradora tem "Clube" no nome); acima, fica vazio com a nota e −20 de confiança. A parcela única (não composta) de R$ 50 a R$ 300 fora de veículo é descartada com a nota (ou vira o prazo, quando é inteira, até 300, e o prazo está vazio), −20; abaixo de R$ 50, a dupla checagem rejeita a carta. Parcelas juntas sem "x" ("120 1500", "1500"): o prazo é o número inteiro até 300 com unidade ou junto de outro número e a parcela, o valor em reais (ou o maior número restante); quando a parcela de outra coluna difere mais de 2% da parcela das parcelas juntas, valem as parcelas juntas (nota "parcela das parcelas juntas"). O reconhecimento não liga a coluna em R$ sem nome de parcela ao campo `parcela` quando `parcelas` já tem coluna.
- **Fonte de dados da página** (`contemplated-pagedata.js`, sem dependências; sem JavaScript): `pageData` procura quando a página declara a fonte (`data-source`, `data-api`, `data-endpoint`, `data-json`, `data-feed`… ou valor `api:`/`json:`/`url:`/`fetch:` em qualquer `data-*`), quando o site traz a tabela sem linhas com dados (só o cabeçalho) e, na navegação `rolar` ou `carregar_mais`, quando o botão ou a rolagem só funcionam com JavaScript. Ordem: fonte declarada (até 3), JSON embutido em `<script>` (até 3), endereços de dados nos scripts da página e nos arquivos de script dela (até 4 arquivos, 2 endereços cada; bibliotecas e serviços de terceiros conhecidos fora); endereço de dados é o que tem `/api/`, `wp-json`, `.json`, `/rest/`, `graphql` ou o servidor `api.…`. No máximo 5 endereços tentados por página, com `Accept: application/json` e pausa aleatória. A resposta vira uma tabela (`toTable`: a maior lista de objetos, nomes de coluna pelos nomes dos campos, "valor-do-credito" → "valor do credito"), reconhecida pelo modelo padrão e ligada aos campos (`bindFields`: o campo reconhecido pelo nome, depois `col`, depois o formato dos valores; reconhecidos fora da configuração entram quando a coluna está livre). Fica a fonte com mais cartas (crédito e entrada) do que o HTML: substitui a página, e a página seguinte vem de `continueFrom` (endereço seguinte da resposta, `has_more: false`, ou `bumpPage`: `page`/`offset` do mesmo endereço, com o parâmetro vazio valendo o começo). Na navegação, a fonte com outras cartas (menos de 80% das cartas do HTML nela) entra como a página seguinte; a que traz as mesmas cartas (a primeira página da fonte) leva ao pedido da página seguinte (o parâmetro vazio do endereço ou o parâmetro de página usado perto do endereço no script). O teste devolve `data_source`: `{ used: true, continuation, url, how, count, html_items, columns, path, map: [{ key, label, column, name, how }], tried }`, `{ used: false, tried: [{ url, how, items, count } | { url, how, error }], html_items, scripts }` ou, no HTML anexado, `{ used: false, offline: true, declared: [{ url, how }] }`; o reconhecimento, com a tabela vazia no site, devolve `data_source` e `table_path` (a tabela de títulos da página). Registro da coleta: "fonte de dados da página: URL (como) · N item(ns)…".
- **Reconhecer e validar:** `POST /api/contempladas/fontes/reconhecer` reconhece a tabela ou a listagem em cards e escolhe o tipo. Além do mapa da tabela, a resposta traz `kind` (`tabela` | `listagem`), `kind_hint` (o tipo do formulário), `kind_changed`, `item_path` (o XPath da tabela ou o caminho dos cards), `config` (os campos para o formulário: na tabela, o caminho e o termo reconhecidos, mantendo o termo, a expressão e o valor fixo que o formulário já tinha; na listagem, só os do formulário, que valem por cima da leitura automática), `keep` (campos do formulário sem reconhecimento), `field_rows` (`key`, `source` = `reconhecido` | `formulário` | `automático` | `faltando`, `how`, `where`, `path`, `term`, `value`, `filled`, `total`, `examples`), `preview` (`items`, `ok`, `list` com até 200 cartas) e, na listagem, `cards` e `missing`. Com o tipo trocado, os campos do formulário com `path` perdem o caminho (e o termo e a expressão que dependiam dele), com a nota. A rota não grava nada: **Validar** e **Não validar** (os campos marcados como fiéis) só preenchem o formulário.
- **Tabela incompleta:** o reconhecimento e o teste (`POST /api/contempladas/fontes/testar`) devolvem `paging: { rows, total, from, to, filtered, pages: { at, of } | null, controls, plugin, short, advice: { level: danger | warn, title, tips } }` quando a página anuncia mais linhas do que as lidas ("Mostrando 1 a 100 de 450", "450 resultados", "filtrado de 450") ou mais páginas ("Página 1 de 5"), ou quando tem botões de página de um programa de tabela (DataTables, TablePress, wpDataTables, Ninja Tables, FooTable e grades por JavaScript). Na coleta, a primeira página com menos linhas do que o anunciado deixa o aviso no registro da execução.
- **Dupla checagem dos valores** (`crossCheck` em `contemplated.js`, chamada pela normalização depois da faixa do prazo): rejeita a carta com o motivo `… (erro do site)` quando a parcela única é menor que R$ 50 (`PARCELA_MIN`; a parcela composta fica fora), a parcela é maior ou igual ao crédito, a entrada é menor que 1% do crédito, o saldo devedor sai da faixa de 0,5 a 2 vezes parcela × prazo, ou entrada + saldo (ou parcela × prazo) fica abaixo de 90% do crédito. No estoque, `letterProblem` aplica a mesma regra: `GET /api/contempladas/ranking` e `GET /api/contempladas/destaques` (em cada segmento) devolvem `excluded` (quantas ficaram de fora), `GET /api/contempladas/:id` devolve `problem` (o motivo ou `null`) e a junção automática e as sugestões do simulador não usam essas cartas.

### 22.3 LP de compra: `POST /api/publico/compra-contemplada`

Para o formulário da LP onde o dono da carta oferece a cota à Vero (outro domínio, via CORS). Sem login; CORS conforme `LP_ALLOWED_ORIGINS` ou `lp_allowed_origins` (seção 15); até 6 envios por IP a cada 10 minutos (HTTP 429 depois disso); corpo de até ~4,4 MB.

```json
{
  "nome": "Nome do vendedor",
  "telefone": "(11) 90000-0000",
  "email": "vendedor@exemplo.com",
  "administradora": "Nome da administradora",
  "segmento": "imovel | veiculo | servico (ou o texto: Imóvel, Veículo…)",
  "grupo": "1234", "cota": "567", "contemplada": true,
  "credito": "250000", "parcelas_pagas": 40, "parcelas_restantes": 140,
  "valor_parcela": "1.580,00", "saldo_devedor": "221.200,00", "valor_pago": "63.200,00",
  "valor_desejado": "70.000,00", "observacoes": "texto livre",
  "extrato": { "nome": "extrato.pdf", "tipo": "application/pdf", "base64": "JVBERi0x..." },
  "utm": { "utm_source": "google", "utm_campaign": "compra-cartas" },
  "pagina": "https://veroconsorciosbr.com.br/vender-carta",
  "aceite_privacidade": true,
  "website": "",
  "situacao_carta": "contemplada | em_andamento | cancelada | nao_informada",
  "origem_carta": "propria | intermediacao",
  "preferencia_contato": "WhatsApp | Ligação", "melhor_horario": "Manhã | Tarde | Noite",
  "origem_lp": "venda-carta", "versao_termo": "1.0", "timestamp": "2026-12-24T12:00:00.000Z"
}
```

- **Campos da LP de venda (opcionais):** `situacao_carta`, `origem_carta`, `preferencia_contato`, `melhor_horario`, `origem_lp`, `versao_termo` e `timestamp` (hora do aceite) só aceitam os valores acima; outros valores são ignorados. Ficam na compra (linha abaixo da LP na tela) e entram na confirmação ao vendedor e no aviso do grupo. Sem extrato, a compra fica marcada como **sem extrato (triagem manual)**.
- **Obrigatórios:** `aceite_privacidade: true`; telefone (`telefone` ou `whatsapp`) ou e-mail; e a administradora e o crédito, ou o extrato. `website` é a armadilha para robôs (preenchido, a resposta é `ok` e nada é gravado). Valores aceitam texto ("R$ 250.000,00", "250 mil").
- **Extrato:** PDF, JPG, PNG ou WEBP de até 3 MB, em base64 (aceita também `data:<tipo>;base64,...`); o tipo é conferido pelo começo do arquivo. Vai anexo no e-mail de aprovação.
- **Resposta:** `200 { "ok": true, "codigo": "CP-000001", "confirmacao_email": true }` (`confirmacao_email`: a confirmação saiu para o e-mail do vendedor; a LP só fala do e-mail quando é `true`). Erros: `400 { "error": "..." }` (mensagem pronta para mostrar) ou `429`.
- **Depois do envio:** a compra fica **aguardando aprovação** e cada aprovador (lista da configuração ou, sem ela, os administradores) recebe o e-mail com os dados e os botões Aprovar e Recusar (`/compra/decisao.html?t=<token>&acao=aprovar|recusar`; token pessoal guardado só como hash, válido por 15 dias). Os administradores também recebem o aviso no sino. Sem e-mail configurado (SMTP), a decisão é feita pela tela de Compras.
- **Confirmação ao vendedor:** quando o vendedor informa o e-mail, ele recebe "Recebemos a sua carta" com o logo da Vero, o código, a situação, a origem, a administradora (a do cadastro ou o nome informado, se for só texto), o valor pedido, se o extrato veio e os próximos passos (com a versão sem extrato). No fim, o e-mail de contato da Vero (o de **Respostas vão para**, seção 8), o aviso de que é um e-mail automático, "Acompanhe a Vero nas redes sociais" (Instagram, Facebook, LinkedIn e YouTube) e o botão do site. O logo e os ícones das redes vêm do próprio CRM (`/img/vero-logo-dark.png` e `/img/redes/*.png`) quando o endereço do CRM é público (`PUBLIC_URL`, o endereço público salvo em Integrações › Google Agenda ou o endereço do pedido); num CRM local, o e-mail mostra o nome VERO em texto e as redes sem ícones. Não leva telefone, grupo, cota nem texto livre do formulário, e o nome só aparece se for um primeiro nome simples. No máximo 3 confirmações por endereço em 24 horas (maiúsculas e `+apelido` contam como o mesmo endereço). O resultado fica no histórico da compra (**Confirmação ao vendedor**).
- **Aviso no grupo do WhatsApp:** com o aviso ligado (Contemplada › Configurações › **Aviso das cartas da LP no WhatsApp**: número do WhatsApp Lite, link de convite do grupo, **Reconhecer**, **Enviar mensagem de teste**), cada carta da LP gera uma mensagem no grupo com o código, a situação, a origem, a administradora, o crédito, o valor pedido, se veio o extrato (ou "sem extrato: triagem manual"), o primeiro nome do vendedor com o contato preferido, a origem do envio (LP e UTM) e o link para aprovar. Sem telefone nem e-mail do vendedor. O envio passa pela fila dos avisos (seção 18, Integrações › Avisos por WhatsApp): sai na hora e, se falhar, o CRM tenta de novo até 3 vezes em 6 horas; cada tentativa fica registrada. O histórico da compra mostra **Aviso no WhatsApp** e, se o envio falhar, os administradores recebem um alerta no sino. O número escolhido precisa participar do grupo (uma comunidade em si não recebe mensagens: use o grupo de avisos dela). Teste: `POST /api/contempladas/compras/aviso-teste` (administrador; `{ instance_id, group_jid }` ou o grupo salvo).
- **Decisão pelo link:** `GET /api/publico/compra-contemplada/decisao?token=` (resumo para a página de confirmação) e `POST /api/publico/compra-contemplada/decisao` `{ token, acao: "aprovar" | "recusar", motivo }`. Repetir o clique só mostra a decisão já tomada.

### 22.4 Proposta de compra para o vendedor (página do CRM)

- `/compra/<código>` (`public/compra/`, mesmo modelo visual da proposta de venda): dados da cota, oferta, validade e os 4 passos. Dados: `GET /api/publico/compra?token=` (conta a abertura; com `&equipe=1`, a visualização da equipe pelo botão "Ver a página", não conta). Aceite: `POST /api/publico/compra/aceite` `{ token }` (recusado para oferta vencida ou compra encerrada).
- Na Vercel, `vercel.json › rewrites` leva `/compra/<código>` para `/compra/index.html`; no servidor fixo, o próprio CRM faz o mesmo.

### 22.5 Comunidade no WhatsApp

- Envio pelo **WhatsApp Lite** (seção 18): o administrador escolhe o número conectado e o grupo de avisos da comunidade em Contemplada › Configurações › Comunidade. O disparo manda o texto revisado na tela para o grupo (`POST /message/sendText/{instância}` com `number: "…@g.us"`) e registra o envio no histórico das cartas.
- **Pelo link de convite:** `POST /api/contempladas/comunidade/convite` `{ instance_id, link, entrar }` (administrador). O CRM lê o convite no conector sem entrar (`GET /group/inviteInfo/{instância}?inviteCode=`); se for uma comunidade, procura o grupo de avisos dela entre os grupos do número (`GET /group/fetchAllGroups/{instância}?getParticipants=false`: o grupo com `isCommunityAnnounce` ligado à comunidade por `linkedParent`) e confere o número nos participantes (`GET /group/findGroupInfos/{instância}?groupJid=`: participa e é administrador). Resposta: `{ ok: true, group: { id, label, kind: "avisos" | "grupo", … }, member, admin, warnings }` ou `{ ok: false, need_join: true, message }` quando o número não participa. Com `entrar: true`, o número entra pelo link (`GET /group/acceptInviteCode/{instância}?inviteCode=`) e o CRM procura o grupo de novo. Convite expirado ou redefinido: erro 400 com a mensagem para a tela.
- **Lista dos grupos:** `GET /api/contempladas/comunidade/grupos?instancia=` devolve cada grupo com `kind` (`avisos`, `grupo` ou `comunidade`), `label` ("Comunidade › Avisos") e `sendable` (a comunidade em si não recebe mensagens), com os grupos de avisos primeiro.
- **Configuração antiga:** um grupo salvo sem o tipo é conferido no primeiro envio; se for a comunidade em si, o CRM troca pelo grupo de avisos dela e grava a correção (auditoria `grupo_corrigido`). Envio para um grupo de onde o número saiu ("Group not found" no conector) vira um erro claro na tela.
- Sem o servidor do WhatsApp Lite configurado, o modo de teste simula o envio (aparece como "simulado"); sem modo de teste, a tela mostra o motivo e o texto para copiar.

### 22.6 Simulador: sugestões de cartas (etapa 2)

`POST /api/contempladas/sugestoes` (módulo Contemplada) `{ credito, margem?, entrada?, parcela?, segmento?, administradora?, prazo_min?, comissao? }`: `credito` é obrigatório (400 "Informe o crédito que o cliente procura."); `margem` em % (padrão 3, de 0 a 20); `entrada` e `parcela` são os limites do cliente (na junção, a soma); `prazo_min` é o prazo mínimo em meses de cada carta; `comissao` como na régua. A busca usa as cartas disponíveis, sem dado desatualizado, sem repetidas e com valores que fecham (dupla checagem), e procura a cota única e as junções de até 4 cartas **da mesma administradora e do mesmo segmento** (a carta sem administradora só entra como cota única), com corte pelas somas (até 400 mil combinações; `truncated` avisa o limite), em três modos: `exato` (crédito dentro da margem, entrada e parcela até o informado; ordem por CET, entrada e quantidade de cartas), `proximo` (sem exata: crédito até ±30%, ou 3 vezes a margem, ainda dentro da entrada e da parcela; ordem pela distância do crédito) e `acima` (só com entrada ou parcela informada e nada nos anteriores: até 50% acima delas). Resposta: `{ mode, options, pool, searched, truncated, commission, target: { credito, margem, entrada, parcela, segmento, administradora, prazo_min, … } }`; cada uma das até 8 opções tem `items` e `totals` como na junção automática e `fit: { credit_diff, credit_pct, in_margin, entry_over, installment_over }`.

A mesma regra vale nas outras rotas: `POST /api/contempladas/juncao/automatica` nunca mistura; `POST /api/contempladas/juncao` (a manual) devolve `mixed: true` e o motivo em `warnings`; `POST /api/contempladas/proposta` com cartas misturadas responde 400.

**Ranking:** `GET /api/contempladas/ranking?segmento=&comissao=&limit=` devolve `lists` (as quatro listas, cada uma com `key`, `total`, `offset` e `rows`; `limit` padrão 15, até 50) e `match: { total, criteria, rows }`. Para continuar um bloco: `&lista=entrada|taxa_parcela|cet|saldo&offset=` (só aquela lista, sem o `match`; outra `lista` responde 400).

**Parceiro:** `POST /api/contempladas/parceiros` e `PATCH /api/contempladas/parceiros/:id` aceitam, além do acesso ao site, `trade_name`, `doc` (CPF ou CNPJ válido e único), `email`, `role` (`vendedor`, `comprador` ou `ambos`), `owner_name`/`owner_phone`, `contact_name`/`contact_phone` (comercial), `support_name`/`support_phone` (atendimento), `cep`, `state`, `city`, `street`, `district`, `number` e `notes`. O CEP usa a mesma busca do cadastro de clientes (`GET /api/cep/:cep`).

### 22.7 Testes

`test/api.test.js` (os testes "Tela Contemplada"): site de teste local com login por formulário (senha errada primeiro) e API JSON com token; Testar sem gravar; rede local recusada sem `CONT_ALLOW_LOCAL`; coleta com normalização, administradora ligada à do CRM e a mesma carta em dois parceiros mostrada uma vez; nova coleta sem duplicar (só a carta que mudou conta como alterada) e carta que saiu do site; queda brusca e site fora do ar (segunda tentativa, dado desatualizado, nada apagado) com o aviso só no sino (nenhum e-mail); base viva (a carta que saiu do site sai do estoque e a proposta com ela responde 404); ativar com validação (recusada com o motivo, desativada não coleta, ativada pelo PATCH e pelo botão), desativar (cartas desatualizadas) e apagar o parceiro (cartas, coletas e configurações; a carta manual fica sem o parceiro); agendamento (`/api/cron/contempladas` com e sem o segredo, uma coleta por dia, continuação); painel, filtros, comissão, destaques e ranking; junção manual e automática; proposta com o cliente (sem o parceiro na página); comunidade (texto, grupos com o tipo, link de convite, a comunidade trocada pelo grupo de avisos, modo de teste, permissões) e, no teste do WhatsApp Lite com o conector simulado, o convite expirado, o número fora da comunidade, entrar pelo link e o aviso de administrador; base de termos (limpeza automática, termos gerais e do parceiro, estoque refeito, coleta seguinte sem duplicar, carta manual e remoção); LP de compra (armadilha, limite por IP, e-mails de aprovação com o extrato e os botões, aprovação e recusa pelo link e pela tela, confirmação ao vendedor com o limite por endereço, aviso no grupo do WhatsApp em modo de teste com a configuração, o teste e o texto sem telefone nem e-mail); proposta de compra, aceite e etapas; leitor de extrato por texto (padrões) e por PDF (IA com o Gemini simulado). O teste da listagem usa um site local com cards (nomes dos campos, entrada antiga riscada, "Anúncio", link "Ver cota" e favoritar `#`), a página de cada card (grupo, cota e saldo; reaproveitada na coleta seguinte; retomada quando o tempo acaba no meio da abertura), a URL base (`?page=N` até a página vazia; o endereço de uma página virando a base; erro sem a URL), outra vitrine sem links (código `#EMB-0001`, "120x R$", administradora pela imagem, cota em negociação como reservada) e a listagem numa tabela (nomes pelo cabeçalho), além da parcela composta (média ponderada e maior prazo), da composição no detalhe da carta e do crédito por segmento nos destaques. O teste do scraper usa um site local com tabela sem `<tbody>` e XPath copiado do Chrome (todas as linhas, campos com `//`), "Próxima" até o botão desativado, "Carregar mais" com o trecho seguinte em JSON, rolagem por `rel="next"`, página ASP.NET com `__doPostBack` e botão só de JavaScript (aviso); HTML anexado (guardado limpo, testado sem o site, fora da lista, removido) e Testar acesso (login por formulário com a senha errada e a certa). O teste da dupla validação usa um site local fictício (HTML salvo com a coluna de seleção e o site sem ela; o campo só com o nome da coluna; o termo de procura `R$` nas parcelas juntas; as travas de prazo, de parcela, de clube e de veículo), e o da varredura completa, o mesmo site com a fonte declarada (5 no HTML e 12 na fonte), a tabela montada por script (as bibliotecas fora, 8 + 4 pela resposta), o "Carregar mais" com o endereço montado no script (`"…?offset=" + off`) e a rolagem com a página à parte (`{ page: n }`), lidos até a última carta, e o HTML anexado mostrando só a fonte declarada. O teste das tabelas usa um site local com dados fictícios: o modelo padrão (nomes de coluna), reconhecer no HTML anexado e no site (tabela com `thead`, link de cada linha sem o WhatsApp, linhas de grupo como segmento, títulos numa tabela separada, página sem tabela e o 400 do JSON), o XPath da tabela como carta, o mapa de onde vem cada campo (coluna, grupo, texto da carta e colunas livres), o termo de procura (`R$ {valor}`, `{valor}x`, `Grupo {valor}` e o valor fixo como reserva), grupo e cota com o nome na célula, as validações do termo e a coleta com o XPath da tabela. Também: o reconhecimento com o tipo trocado (os caminhos do outro tipo ficam de fora, com a nota) e com o mesmo tipo (os campos do formulário ficam), a listagem com caminhos de tabela no formulário, a tabela incompleta (450 linhas anunciadas e 100 no HTML, com o aviso), a dupla checagem (as regras, a normalização, a carta manual com parcela de R$ 30 fora do ranking, dos destaques e da junção automática, com o motivo no detalhe) e as sugestões do simulador (cota única exata, junção exata, as mais próximas e as que passam da entrada). E mais três: a junção só da mesma administradora e do mesmo segmento (sugestões, automática, manual e proposta), o prazo mínimo e a menor CET conferida contra todas as combinações; o ranking em páginas com os limites do Match Perfeito, o filtro de entrada mínima e máxima e a administradora em caixa alta (espaços invisíveis e estoque antigo refeito sem histórico); e o cadastro do parceiro (validações, documento repetido, nome fantasia, comprador fora do filtro do painel e o contato na carta só para o líder e o administrador).

## 23. Vero Academy (treinamentos com login único)

O item **Treinamentos** do menu abre o Vero Academy numa nova guia, já logado com a conta do CRM. O Academy é a plataforma de treinamentos da Vero: trilhas, apostilas, avaliações e dúvidas.

**Quem está logado no CRM.** O CRM assina um token com quem é a pessoa: e-mail, nome, perfil, equipe, equipes que lidera e cargo.
- O token vale 60 segundos e uma única vez.
- O Academy confere a assinatura com o segredo compartilhado e abre a sessão.
- Só abre para quem está ativo e tem o módulo **Treinamentos** (Usuários › módulos).
- O perfil segue o CRM a cada entrada: administrador vira administrador, gestor vira líder, e especialista e leitura viram colaborador.
- Administradores e líderes confirmam a verificação em duas etapas do Academy.

**Cadastro espelhado.** O Academy é só para colaboradores internos e usa o cadastro daqui:
- **Equipes:** cada equipe do CRM existe no Academy com o mesmo nome. Renomear aqui renomeia lá.
- **Liderança:** o líder da equipe aqui é líder da mesma equipe lá. Ele acompanha o progresso, as validações e as dúvidas do time.
- **Cargo:** o cargo daqui filtra as trilhas recomendadas lá.
- **Na hora:** ao salvar um usuário ou uma equipe, o CRM avisa o Academy (`POST {ACADEMY_URL}/api/integracoes/crm/usuarios`).
- **Desativar:** desativar alguém aqui, ou tirar o módulo Treinamentos dessa pessoa, tranca o acesso no Academy na hora. O histórico de aprendizagem fica guardado. Reativar aqui libera de novo.
- **Conferência:** o Academy busca a lista completa (`GET /api/integracoes/academy/usuarios`) a cada 6 horas e quando o administrador de lá clica em **Atualizar do CRM**. Pessoas novas aparecem lá antes do primeiro acesso, para já receberem trilhas.
- Se o Academy estiver fora do ar, o CRM salva normalmente; a conferência acerta depois.

**Quem não está logado no CRM.** Vai para a tela inicial do site, a LP de consórcios (`/lp/`, ou o endereço de `ACADEMY_SEM_LOGIN_URL`).

**Quem tenta abrir o Academy por fora.** O Academy manda de volta para `GET /api/academy/abrir` do CRM:
- com sessão no CRM, a pessoa entra;
- sem sessão, cai na LP.

No Academy, e-mail e senha valem só como acesso de emergência de administradores.

**Senha provisória.** Quem ainda está com a senha provisória troca primeiro no CRM.

**Avisos.**
- O Academy envia ao sino do CRM os avisos de cada pessoa por `POST /api/integracoes/academy/notificacoes`. São avisos como nova dúvida de colaborador (para o líder da área e os administradores), prazos, avaliações e certificados.
- O item Treinamentos mostra quantos avisos ainda não foram vistos.
- Clicar num aviso abre o Academy no ponto certo (por exemplo, na dúvida, para responder).
- Abrir o Academy pelo menu marca os avisos dele como vistos.

**Configuração na Vercel.** Em Settings › Environment Variables, marque Production e Preview e, depois, faça Redeploy nos dois projetos.

| Projeto | Variável | Valor |
| --- | --- | --- |
| CRM | `ACADEMY_URL` | endereço do Academy (ex.: `https://academy.veroconsorciosbr.com.br`) |
| CRM | `CRM_ACADEMY_SECRET` | segredo gerado uma vez: `openssl rand -base64 48` |
| CRM (opcional) | `ACADEMY_SEM_LOGIN_URL` | para onde vai quem não está logado no CRM (padrão `/lp/`) |
| Academy | `CRM_URL` | endereço deste CRM (ex.: `https://crm.veroconsorciosbr.com.br`) |
| Academy | `CRM_ACADEMY_SECRET` | **o mesmo valor** cadastrado no CRM |

Sem essas variáveis, o item Treinamentos continua abrindo os materiais internos do CRM, como antes.

**Segurança.**
- O segredo nunca trafega. Dele saem chaves separadas: uma para assinar o login, uma para os avisos e uma para o cadastro (as duas últimas enviadas só por HTTPS).
- O destino depois do login é sempre um caminho dentro do Academy, sem redirecionamento para outros sites.
- Contas desligadas no Academy continuam bloqueadas.
- Cada entrada fica registrada na auditoria do Academy.

## 24. Instagram conectado (Engenharia de Vendas)

Liga a conta profissional da empresa ao CRM pela API oficial da Meta (`graph.facebook.com`, login unificado), sem custo. Só o administrador conecta, por **Integrações › Instagram** ou por **Engenharia de Vendas › Interação do Perfil › Conectar o Instagram**.

### 24.1 Como conectar

1. **Conta:** profissional (Empresa ou Criador de conteúdo) e pública. No aplicativo do Instagram: Configurações › Mensagens e respostas ao story › Controles de mensagem › Ferramentas conectadas › ligar "Permitir acesso às mensagens".
2. **Aplicativo da Meta:** em `developers.facebook.com`, criar o aplicativo com o caso de uso "Gerenciar mensagens e conteúdo no Instagram", ligado ao portfólio empresarial da Vero.
3. **Configuração:** Casos de uso › Personalizar › "Configuração da API com login unificado" › "Criar nova configuração" › "Usar esta configuração". Ela já vem com `instagram_basic`, `instagram_manage_messages` e `instagram_manage_comments`, que são as que o CRM usa. URL de redirecionamento, se pedir: `https://crm.veroconsorciosbr.com.br/`.
4. **Convite:** em "Gerar tokens de acesso" › "Adicionar conta", informar o @ da Vero e aceitar o convite em `instagram.com` › Configurações › Permissões de sites › Apps e sites › Convites de teste.
5. **Código:** "Gerar token" na linha da conta, escolher o portfólio e a conta da Vero e pular a conta de anúncios. O código aparece uma vez só.
6. **No CRM:** colar o código. Ele é conferido na Meta antes de ser guardado, fica cifrado (`CRM_SECRET_KEY`) e nunca volta para a tela. Se der acesso a mais de uma conta, a tela pergunta qual é a da Vero. Conectar liga a etapa 1 (Captura) da Interação.

Como a conta é da própria empresa, não é preciso análise do aplicativo pela Meta. A validade do código depende da configuração: quando a Meta informa uma data, o CRM mostra e avisa os administradores uma semana antes; a troca é feita em **Gerenciar › Trocar o código**. Se a Meta encerrar o acesso, os administradores recebem um aviso e a tela pede para reconectar; a mesma conta continua de onde parou.

O modelo anterior ("API com login do Instagram", códigos que começam com `IG`) não está mais disponível para aplicativos novos e não é aceito pelo CRM.

### 24.2 O que entra

- **Quando:** a cada 5 minutos com o CRM em uso, ao abrir a Interação e em **Buscar agora**. Na Vercel não há rotina com o CRM parado: o que chegou nesse tempo entra na próxima busca, a não ser com a busca 24 horas ligada.
- **Busca 24 horas:** Interação do Perfil › **Gerenciar** › "Buscar 24 horas, mesmo com o CRM fechado". O CRM cria no próprio Supabase (extensões `pg_cron` e `pg_net`) a tarefa `crm_instagram_24h`, que chama `GET /api/rotinas/instagram` a cada 5 minutos, e a `crm_instagram_24h_limpeza`, que guarda só 3 dias de registro. A chamada leva uma chave criada na hora (o CRM guarda o hash) e roda **só a busca**: um acesso comum à API também dispararia as outras rotinas vencidas, como os avisos por WhatsApp e a roleta, de madrugada. Se o relógio passa 20 minutos sem dar sinal, a tela avisa. Desmarcar ou desconectar apaga as tarefas. Se o Supabase recusar, ative `pg_cron` em Integrations › Cron e `pg_net` em Database › Extensions e tente de novo. Consumo medido: cerca de 0,15 s de processamento por chamada com a função parada (8.640 chamadas por mês).
- **Comentários** dos 50 posts mais recentes, com as respostas dentro deles, e **DMs**. A primeira busca traz os últimos 7 dias; as seguintes, desde a última completa.
- Passam pelas mesmas regras de gatilho, triagem e pedido para sair (`docs/ESPECIFICACAO.md` §28.3). O mesmo comentário ou DM não entra duas vezes, nem se já tinha sido registrado à mão.
- A resposta da pessoa continua a mesma conversa e volta a contar os 15 minutos. O que a equipe responde pelo aplicativo também é reconhecido e tira da fila o rascunho que sobrou.

### 24.3 O que sai

Nada sai sem uma pessoa mandar. São dois caminhos:

- **Mensagem da Ana** (gatilho ou escrita em nome dela): aprovar e depois **Enviar pelo Instagram**.
- **Resposta escrita e assinada por quem está no CRM:** **Escrever resposta › Enviar agora**. Escrever, assinar e enviar já é a aprovação, e as travas de texto são as mesmas. Se não puder sair, nada fica guardado e a tela diz o motivo; se o Instagram recusar, a resposta fica no cartão para tentar de novo. O rascunho que a Ana tinha no mesmo canal sai da fila. O mesmo texto não é aceito duas vezes em 5 minutos.

Regras da Meta, conferidas antes do envio:

| Envio | Limite |
|---|---|
| Resposta pública | Sem prazo, no próprio comentário |
| Primeira DM a quem comentou | Uma por comentário, até 7 dias depois dele |
| DM em conversa aberta | Até 24 horas depois da última mensagem da pessoa |
| DM para quem nunca nos procurou | Não é permitida: Garimpo e Caçador continuam pelo aplicativo |

Se a Meta não confirma o envio, a mensagem fica parada e a tela pergunta se ela saiu, para não mandar duas vezes. A busca resolve sozinha quando a mensagem aparece na conversa.

### 24.4 Rotas, dados e testes

`GET/PATCH /api/engenharia/instagram`, `GET /api/rotinas/instagram` (relógio do Supabase, com chave; `server/services/relogio.js`), `POST /api/engenharia/instagram/{conectar,desconectar,buscar}`, `POST /api/engenharia/mensagens/:id/enviar` e `POST /api/engenharia/interacao/eventos/:id/enviar` (Enviar agora). Código em `server/services/instagram.js` e `public/js/views/instagram.js`; as DMs que continuam uma conversa ficam em `ev_dms`. A entrada pelo n8n (`POST /api/integracoes/n8n/instagram`) continua valendo e não duplica. Testes com a Meta simulada em `test/instagram.test.js`.

**Se os posts têm comentários e a tela avisa que a Meta não entregou nenhum:** o aplicativo pode estar em modo de desenvolvimento. Publique-o no painel da Meta e busque de novo.

## 25. Blog: posts, números por post, Mercado e blogs parceiros

Tela e regras em `docs/ESPECIFICACAO.md` §29. Serviços: `server/services/blog.js` (posts, capas, números, integração) e `server/services/blog-feeds.js` (fontes, coleta por RSS, notícias, rascunhos e comunidade). O blog (repositório BlogVero) é um servidor Node separado, servido em `https://veroconsorciosbr.com.br/blog/<slug>` (pasta, não subdomínio).

### 25.1 Como o blog e o CRM conversam

- **O CRM é a fonte dos posts.** O blog pergunta ao CRM a cada 2 minutos se há versão nova (`GET /api/integracoes/blog/conteudo?versao=`) e guarda uma cópia em disco: se o CRM cair, o blog segue no ar com a última versão.
- **O blog devolve os números** a cada 5 minutos (`POST /api/integracoes/blog/sincronizar`) e cada lead na hora (`POST /api/integracoes/blog/leads`; se o CRM não responder, o lead fica numa fila no blog e vai na sincronização seguinte).
- **Quem chama é sempre o blog:** o CRM não precisa enxergar o servidor do blog. O token fica só no `.env` do blog (`CRM_URL`, `CRM_BLOG_TOKEN`), nunca no navegador.
- **Conectar:** Blog › Configuração › **Gerar token de conexão** (administrador). A tela mostra as duas linhas para colar no `.env` do blog (o token aparece uma vez; gerar de novo invalida o anterior). Reinicie o blog (`pm2 reload vero-blog`). Na primeira sincronização, os posts que já estavam em arquivo no blog entram no CRM com a origem **Arquivo do blog**.

### 25.2 Contrato (Bearer token da integração `blog`)

| Rota | O que faz |
|---|---|
| `GET /api/integracoes/blog/conteudo?versao=<v>` | `{ versao, gerado_em, posts, redirecionamentos: { antigo: novo }, removidos: [slug], lps: [{ slug, nome, area, url }] }`, ou `{ inalterado: true, versao }` quando nada mudou. Publica antes os agendados que venceram. Cada post: `slug, title, seoTitle, description, excerpt, quickAnswer, body` (Markdown), `category, tags, author, kind` (`artigo`/`noticia`), `date, updated, featured, noindex, views` (leituras de base), `tools, materials, cover { id, sha, mime } \| null, source { name, url } \| null, cta { lp, title, text, label } \| null`. |
| `GET /api/integracoes/blog/midia/:id` | Bytes da capa (JPEG, PNG, WebP ou GIF), com `ETag` = hash. O blog confere o hash antes de gravar. |
| `POST /api/integracoes/blog/sincronizar` | `{ metricas: [{ data, slug, views, likes, shares, cta, leads }], curtidas: { slug: n }, catalogo: { categorias, autores, ferramentas, materiais }, posts_arquivo: [...] }`. Os números são o **total do dia** (reenviar substitui, não soma); número enviado com um endereço antigo conta para o endereço atual do post. Também roda a coleta do Mercado e dos Parceiros quando ela vence (até ~25 s). Responde as contagens (`metricas`, `curtidas`, `importados`, `atualizados`, `coleta`). |
| `POST /api/integracoes/blog/leads` | `{ leads: [{ id, type, name, email, phone, materialId, topic, message, post, createdAt }] }` → `{ resultados }`. O contato entra com a origem **Blog**, `utm_source=blog` e `utm_campaign=<slug do post>`; o mesmo `id` não duplica. |

### 25.3 Endereços e LPs

- Endereço do post: `/blog/<slug>`. O slug é único, só com letras minúsculas, números e hífens, e não pode ser o nome de uma categoria ou página do blog (`busca`, `ferramentas`, `materiais` etc.).
- Trocar o endereço de um post publicado guarda o antigo: o blog responde **301** do antigo para o novo, e os números e as curtidas seguem o post.
- **Chamada para a LP** no fim do post: só as LPs cadastradas em Ferramentas › LPs e rastreio. O botão passa por `/blog/ir/<slug>` (conta o clique) e leva à LP com `utm_source=blog&utm_medium=post&utm_campaign=<slug>&utm_content=cta`. Lead que vem da LP com essas UTMs também conta para o post.

### 25.4 Mercado e blogs parceiros (leitor de RSS)

- **Fontes:** cadastradas na guia (Mercado: portais de notícias; Parceiros: blogs de parceiros). Basta o endereço do site: o CRM acha o RSS (`<link rel="alternate">`, depois `/feed`, `/rss`, `/rss.xml`, `/feed.xml`, `/atom.xml`, `/index.xml`). Filtros por tema e por palavras-chave.
- **Coleta educada:** respeita o `robots.txt` de cada site, `User-Agent: VeroCRM-Blog/1.0 (+https://veroconsorciosbr.com.br/blog; leitor de RSS)`, pausa entre fontes, até 30 itens por fonte, 15 s e 3 MB por pedido, redirecionamentos conferidos um a um e endereços internos recusados. Lê só o que o site publica no RSS (título, resumo, data e link); não abre as páginas das matérias.
- **Quando roda:** a cada 3, 6, 12 ou 24 horas (Blog › Configuração), pela rotina do CRM, pela sincronização do blog ou pelo botão **Coletar agora**. Notícia repetida (mesmo link, sem UTMs) não entra de novo.
- **Tema:** cada notícia é classificada em consórcio, planejamento, seguros, investimentos ou outros, pelo título e pelo resumo.
- **Do item ao post:** validar → **Criar rascunho** (resumo com crédito e link da fonte; com IA, texto novo a partir do resumo, sem prometer contemplação; ou, só para parceiro **com autorização registrada**, republicação do texto completo com `noindex` e crédito). O rascunho segue o fluxo normal de revisão e publicação.
- **Comunidade:** o item validado pode ir para a comunidade do WhatsApp (instância e grupo escolhidos em Blog › Configuração), com o texto revisado antes do envio.
- **Direitos autorais:** a Lei 9.610/98, art. 46, permite citar trechos curtos com crédito; reproduzir a matéria inteira exige autorização do autor. Por isso o padrão é o **resumo com link**; a republicação completa só aparece para o parceiro marcado como autorizado, e o post sai com `noindex` (a cópia não disputa a busca com o original).

### 25.5 Testes

`test/blog.test.js`: permissões (consultor sem a guia; líder publica); ciclo do post (slug validado, 300 caracteres para publicar, revisão, publicação, troca de endereço com redirecionamento, exclusão só de quem nunca foi publicado); token, conteúdo com versão, capa e agendamento; números por dia sem duplicar, curtidas, catálogo e importação dos posts em arquivo (o arquivo não sobrescreve o que foi editado no CRM); leads com origem Blog, inclusive pelo endereço antigo; Mercado (descoberta do RSS, `robots.txt`, tema, sem duplicar, notícia colada pelo link, validação, rascunho e comunidade); Parceiros (republicar só com autorização, rascunho com IA simulada); indicadores e configuração. No BlogVero, `test/crm.test.js` cobre o outro lado com um CRM falso.
