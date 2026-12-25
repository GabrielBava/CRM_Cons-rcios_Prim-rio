# Especificação funcional: Vero Consórcios, ERP/CRM de consórcios primários

Este documento descreve o que está **implementado** nesta versão e o que ainda depende de definição. Os itens seguem a lista de entrega pedida.

---

## 1. Telas e navegação

O menu lateral vira um menu recolhível no celular. A barra superior tem **busca global** (nome, telefone, e-mail, CPF/CNPJ, código `C-`, `OP-`, `PR-`, `SIM-`, `CT-` ou UID), o botão **+ Novo lead** e, no canto direito, o **sino de notificações** e o **menu do usuário** (foto, nome e cargo; Meu cadastro, Alterar senha e Sair). Detalhes na seção 14.

O menu lateral segue a estrutura de ERP do consórcio, com 17 itens. Os itens 14 a 17 ficam no grupo **Administração**. Cada usuário vê apenas os itens liberados para ele (seção 9).

| Item do menu | Conteúdo |
|---|---|
| **1. Painel inicial** | Leads recebidos, propostas em andamento (com o potencial ponderado pela chance de fechamento), vendas no mês, comissões a receber no mês, meta do mês (quanto falta e o ritmo por dia útil), agenda de hoje, funil por etapa, propostas que pedem atenção, ranking, aniversariantes e treinamentos pendentes. Traz também **ações sugeridas para hoje** (urgentes, leads sem contato, propostas com alta chance, pré-vendas paradas, vendas aguardando pagamento). O administrador e o líder podem ver por especialista. |
| **2. Prospects e leads** | Fila (administrador e líder) dos cadastros recebidos ainda sem especialista, por canal, com tempo de espera. Distribuição manual, pela **roleta** ou redistribuição (seção 13). |
| **3. CRM** | Funil em 10 etapas com regras de passagem (seção 3), lista de leads e prospects, ligações e atividades, importação. Cartões com nome, ID do cadastro, origem e valor das propostas; ordenação; ações em massa; painel lateral de consulta (seção 14). A ficha do cadastro e a página do negócio ficam aqui. |
| **4. Agendas e tarefas** | **Central** do especialista: tudo o que ele precisa fazer numa fila só, atrasadas primeiro (da mais estourada para a menos) e depois as próximas (7 dias), com 5 itens à vista e o resto rolando. Junta as tarefas (ligações e retornos, follow-up de proposta, outras), o que as reuniões pedem (**confirmar a R1/R2** com o cliente, **registrar o resultado** da reunião que já passou, **follow-up da reunião realizada** sem contato depois e **remarcar quem não compareceu**) e o **retorno de WhatsApp** (conversas esperando resposta). Cada item traz a ação que o conclui: **WhatsApp com a mensagem pronta** (confirmação com data, horário e link; proposta com o link da régua; remarcação; follow-up), enviado pelo WhatsApp do CRM e registrado no histórico (sem número no CRM, abre o WhatsApp do aparelho e registra depois), **Ligar** (abre o telefone e o registro da ligação com resultado e próxima ação), **Responder** o WhatsApp na própria fila, **Cliente confirmou**, **Realizada / Não compareceu / Remarcar** e **Concluir**. Filtros por tipo com contadores e indicadores (atrasadas, para hoje, WhatsApp sem resposta, reuniões a confirmar). O líder vê a fila de um especialista ou da equipe toda. Também: **Semana** (calendário) e **Lista completa**. |
| **5. Simulador** | Abre o simulador para uma simulação rápida (modo simulação). **Não emite proposta**: propostas nascem no item 6, a partir do cadastro do cliente. |
| **6. Propostas** | **Esteira de propostas** (Gerada, Enviada, D0, D+1, D+2, D+3, D+5, D+10, Aceitas e **Recusadas** com o motivo) e **Panorama geral** (cliente, valor, categoria, data, chance de fechamento, próximo follow-up e alertas). Seção 13. |
| **7. Clientes** | Código, nome, situação (ativo/inativo), contato, responsável pós-venda, especialista da venda, quantidade de cartas, crédito contratado, próxima ação e última atividade. Filtros: busca, situação, PF/PJ, responsável pós-venda, especialista e categoria (só imóvel, só veículo, só serviço ou mais de uma). O especialista vê só os seus; o administrador vê todos. Aba de produtos contratados e financeiro dos clientes. |
| **8. Metas** | Metas mensais de crédito e de número de vendas por especialista e por equipe, com realizado, quanto falta e ritmo por dia útil. |
| **9. Pré-venda** | Do aceite da proposta até o boleto: link de cadastro, acompanhamento (gerada, enviada, acessada, concluída), alertas de pré-venda parada e etapas da adesão. |
| **10. Vendas** | Vendas com ID único (`VD-`), aguardando pagamento até a confirmação com comprovante. |
| **11. Pós-venda** | Depois do pagamento: tela geral com o topo (Funil, NPS, Estratégia de lance, Inadimplência e Indicações), régua de onboarding em kanban, NPS por pilares com alertas, estratégia de contemplação por cota, inadimplência com dupla validação e coleta de indicações por link (seção 26). |
| **12. Comissões e cancelamentos** | Comissões do mês (o especialista vê só as suas), cancelamentos com motivo e responsável, e o índice de cancelamento por especialista. |
| **13. Treinamentos** | Materiais em PDF, vídeo, link ou texto por tema, com questionário e acompanhamento da equipe. |
| **Contemplada** | Estoque de cartas contempladas dos parceiros (coleta diária às 05h): painel com filtros, destaques, junção manual e automática, ranking com o Match Perfeito, simulador do módulo contemplado (proposta por link), disparo para a comunidade no WhatsApp, Parceiros (líder e administrador) e Compras de cartas. Seção 27. |
| **Engenharia de Vendas** | Somente administrador: quanto custa cada lead até virar cliente (MQL, SQL, custo por etapa, CAC), campanhas com o custo de cada lead, agentes e tarifas. Seção 28. |
| **14. Administradoras** | Somente administrador: identificação, contatos, portal, política de repasse e tabela de comissão. |
| **15. Planos** | Condições de cada plano por administradora e faixa de crédito com incremento. |
| **16. Relatórios** | Relatórios com "Como é calculado" e exportação CSV. |
| **17. Usuários** | Usuários, equipes com líder, perfis e liberação de telas por usuário. |
| Configurações | Etapas e regras do funil, listas, campos, integrações, parâmetros gerais (inclusive o site para onde o usuário vai ao sair e o responsável pós-venda padrão) e auditoria. |

## 2. Campos de cada cadastro

**Campos básicos (cadastro rápido).** Só o **nome** é obrigatório:

- ID único automático: código `C-000001` e UID;
- data e hora de criação;
- nome;
- tipo PF/PJ;
- telefone principal e secundário;
- e-mail;
- cidade e UF;
- empresa ou nome fantasia;
- CPF/CNPJ (opcional, com validação dos dígitos);
- responsável;
- origem;
- campanha;
- data do primeiro contato;
- observações iniciais;
- dados de campanha digital (plataforma, ID do lead, da campanha, do conjunto e do anúncio, data de recebimento e UTMs).

Os campos **recomendados** aparecem destacados. Um aviso lista o que falta completar.

**Pessoa física:**

- nome completo;
- CPF;
- data de nascimento;
- e-mail, telefone e WhatsApp;
- cidade e UF;
- profissão ou atividade;
- preferências (canal, melhor horário, telefone preferencial, frequência, restrição, data e origem da preferência);
- consentimentos e oposições;
- observações.

**Pessoa jurídica:**

- razão social e nome fantasia;
- CNPJ;
- inscrição estadual;
- segmento;
- porte ou faixa;
- cidade e UF;
- site;
- **contatos vinculados** (nome, cargo, e-mail, telefone, WhatsApp, principal, preferências, oposições, observações), cada um com histórico próprio e sempre ligado à empresa.

**Configurável:** o administrador pode ocultar campos padrão desnecessários (minimização de dados), definir quais são recomendados e criar **campos adicionais** (texto, número, data, lista, sim/não) para cadastros e oportunidades.

**Estados separados:**

- relacionamento: `prospect`, `lead`, `cliente`;
- status do lead: `novo`, `em contato`, `qualificado`, `desqualificado`, `em nutrição`, `convertido`;
- status do cliente: `ativo`, `inativo`;
- status da oportunidade: `aberta`, `ganha`, `perdida`, `pausada`;
- status da proposta e status da simulação têm seus próprios valores.

## 3. Etapas do funil e regras de movimentação

O pipeline é o mesmo para todas as áreas da empresa (consórcio, planejamento financeiro, seguros e investimentos; cada negócio tem a **área responsável** e um co-responsável opcional) e tem 8 etapas principais e 2 arquivadas:

0. **Prospect**: contato ainda sem interesse demonstrado
1. **Lead**: demonstrou interesse (um lead já entra aqui)
2. **Tentativa de contato**: ligações, WhatsApp, e-mail e direct
3. **Qualificação**
4. **R1**: reunião de diagnóstico agendada (o "Ganho" do pré-vendas)
5. **R2**: apresentação da proposta e da estratégia
6. **Negociação**
7. **Venda** (tipo ganho)
- **Nutrição futura** (arquivado)
- **Perdido** (arquivado; motivo MP1 Preço, MP2 Momento, MP3 Empresa, MP4 Perfil/Qualificação, MP5 Tempo, MP6 Processo, MP7 Cadastro, MP8 Decisor, MP9 Sem contato)

**Regras de passagem (modelo Pipedrive).** O negócio só entra numa etapa quando cumpre os critérios dela, verificados no servidor:

| Etapa | Critérios padrão para entrar |
|---|---|
| Lead | Telefone, WhatsApp ou e-mail cadastrado; origem informada |
| Tentativa de contato | Sem restrição (Prospect e Lead vão direto) |
| Qualificação | Objetivo, valor estimado e prioridade (curto, médio ou longo prazo); no consórcio, também a categoria |
| R1 | R1 agendada (pendente ou realizada; um no-show não conta) |
| R2 | R1 realizada e R2 agendada |
| Negociação | R2 realizada (concluir a R2 move sozinho) |
| Venda | Venda com pagamento confirmado |

- **Ganho:** no painel do lead, até a R1, o botão verde abre o agendamento da R1; ao salvar, o negócio vai direto para a coluna R1 (as etapas puladas continuam exigindo os seus critérios, e o pop-up pede a qualificação que faltar).
- **Reuniões:** o bloco R1/R2 do painel tem Concluir, Remarcar, Não compareceu e Confirmar presença. No-show deixa a marca **NS** no cartão da coluna R1 até a remarcação (marca **R**); a remarcação mantém o link do Meet e atualiza o evento do Google Agenda.
- **Perdido** só depois de ao menos uma atividade registrada (o administrador pode forçar, com justificativa).
- **Cartão:** área, origem e campanha, valor estimado, temperatura e PF/PJ, SLA da atividade (no prazo, atenção, estourado), score de 0 a 100 e próxima ação.
- A passagem é **sequencial**: não é possível pular etapas. O administrador pode forçar, com justificativa, e a passagem fica registrada na auditoria como "etapa forçada".
- **Venda** só é alcançada pela confirmação do pagamento em Vendas (aceite → pré-venda → boleto → pagamento). Não se arrasta um negócio para Venda.
- Voltar etapas é permitido, com motivo.
- **Perdido** exige o motivo MP. **Nutrição futura** exige o motivo e a data para retomar o contato, e cria a tarefa de retorno.
- A página do negócio mostra o cartão **"Para avançar para…"** com os critérios cumpridos e pendentes e o roteiro (playbook) da etapa.
- Em Configurações › Etapas do funil, o administrador marca os critérios de cada etapa, liga ou desliga a passagem sequencial, e define o roteiro e os dias para considerar o negócio parado em cada etapa.
- Cada movimentação grava a etapa anterior, a nova etapa, o usuário, a data, o tempo na etapa anterior e o motivo.
- A venda transforma o cadastro em **cliente** sem perder histórico.

## 4. Estrutura dos registros e vínculos

```
Usuário ──┬─< Cadastro (PF/PJ) ──< Contato da empresa (PJ)
Equipe ───┘        │
                   ├─< Origem (campanha, IDs da plataforma, UTM)   — várias entradas, sem duplicar o cadastro
                   ├─< Consentimento/oposição (histórico) ; Solicitação do titular (LGPD)
                   ├─< Atividade (linha do tempo) ─ opcional: oportunidade, contato da empresa, evento da discadora
                   ├─< Tarefa ─ opcional: oportunidade
                   ├─< Oportunidade ──< Histórico de etapas
                   │        ├─< Simulação ──< Versões ; Link do simulador (token)
                   │        └─< Proposta (v1 → v2 → …, cadeia por "versão anterior")
                   └─< Produto contratado (contrato) ─ opcional: oportunidade, proposta
Auditoria: toda criação ou alteração relevante (quem, quando, antes → depois)
```

- Todos os registros têm ID interno e **código legível** (`C-`, `OP-`, `SIM-`, `PR-`, `CT-`). Cadastros e oportunidades também têm **UID** para integrações.
- Todo registro guarda criador, responsável, data de criação e data da última alteração.
- Um cliente pode ter várias oportunidades, propostas e produtos. Um contrato novo **nunca** sobrescreve um anterior.
- Observações são **acrescentadas** à linha do tempo, e o histórico não é apagado.

## 5. Registro manual e automático de ligações

**Manual (disponível agora).** Botão "Registrar atividade":

- tipos: ligação realizada, tentativa sem atendimento, ligação recebida, mensagem enviada ou recebida, e-mail enviado ou recebido, conversa presencial ou por vídeo, reunião realizada, observação;
- data e hora;
- resultado (lista configurável);
- duração (mm:ss);
- canal;
- oportunidade e contato da empresa;
- observação;
- próxima ação e data de retorno (esta cria uma tarefa).

O registro manual segue estas regras:

- Atividades registram fatos passados. Ações futuras são tarefas.
- Contatos ativos (ligação, mensagem ou e-mail enviados) são **recusados** quando o cadastro ou o contato da empresa tem oposição ao canal.
- A primeira tentativa muda o lead de "novo" para "em contato" e registra a data do primeiro contato. O primeiro contato efetivo muda o relacionamento de prospect para lead.

**Automático (discadora).** Recebido por webhook, com mapeamento configurável e ID externo para idempotência. O lead é vinculado pelo ID ou pelo telefone. Eventos sem vínculo entram em uma fila de conferência, com vínculo manual, reprocessamento e descarte. Os erros ficam registrados. O resultado nunca é presumido. A origem aparece como "via discadora". Detalhes em [`INTEGRACOES.md`](INTEGRACOES.md).

## 6. Fluxo do simulador

1. "Criar simulação para este lead" gera um token temporário de uso restrito a um único lead e abre `URL?crm_token=…`.
2. O simulador consulta o contexto de pré-preenchimento (nome, telefone, e-mail, tipo de pessoa, IDs do lead e da oportunidade, interesse). **O contexto não inclui CPF nem CNPJ.**
3. O consultor completa o plano no simulador.
4. O simulador envia o resultado. O CRM valida o token e o vínculo com o lead e a oportunidade.
5. O CRM grava a simulação:
   - código e ID externo;
   - data;
   - lead e oportunidade;
   - usuário;
   - crédito, prazo e parcela;
   - modalidade e estratégia;
   - link de consulta;
   - status;
   - **versão** (as anteriores ficam no histórico).
6. A simulação aparece na linha do tempo e permite "Gerar proposta", com os dados pré-preenchidos.

Enquanto o simulador não estiver integrado, o botão aparece desativado com a etiqueta "Integração pendente", e o consultor pode **registrar a simulação manualmente**.

## 7. Relatórios e indicadores

Todos os relatórios aceitam filtros de período, usuário, origem, etapa, produto e status. Cada relatório exibe a própria definição e pode ser exportado em CSV.

| Relatório | Definição resumida |
|---|---|
| Leads por origem | Cadastros criados no período por origem. Conversão = cadastros com venda ÷ leads do grupo. |
| Leads por campanha | Entradas de origem no período por campanha e plataforma. Conversão = cadastros com venda ÷ cadastros distintos. |
| Ligações e tentativas | Por dia: tentativas, efetivas, sem atendimento, recebidas, via discadora ou manual, duração média. Também traz uma tabela por resultado. |
| Taxa de contato | Por tentativa = efetivas ÷ tentativas. Por lead = leads com contato efetivo ÷ leads tentados. Os resultados "efetivos" são configuráveis. |
| Reuniões | Agendadas (criadas no período), com data no período, realizadas, não comparecimento, remarcadas, canceladas. Comparecimento = realizadas ÷ (realizadas + não compareceu). |
| Simulações e propostas | Por mês: simulações (manuais ou do simulador), propostas (1ª versão), novas versões, apresentadas, aprovadas, recusadas, expiradas. |
| Conversão entre etapas | Coorte de oportunidades criadas no período. "Atingiu" = chegou à etapa ou a uma posterior. Conversão para a próxima etapa e conversão acumulada. |
| Vendas concluídas | Oportunidades ganhas no período, com crédito e contratos. |
| Motivos de perda | Perdas no período por motivo, com participação e crédito perdido. |
| Tempo médio por etapa | Média do tempo na etapa, considerando as saídas no período, mais a idade atual das oportunidades em cada etapa. |
| Pendências | Oportunidades sem próxima ação, com ação vencida ou paradas, e tarefas atrasadas por responsável. |
| Resultado por usuário | Leads novos, tentativas, efetivas, taxa, reuniões realizadas, simulações, propostas, vendas, crédito, conversão da coorte. |

Os relatórios mostram dados pessoais apenas quando necessário (nome e código). Telefone e e-mail não aparecem nos relatórios.

## 8. Integrações implementadas e pendentes

| Integração | Implementado no CRM | Pendente |
|---|---|---|
| Discadora | Webhook, token, mapeamento de campos e resultados, idempotência, fila sem vínculo, reprocessamento, testador de mapeamento, lista exportável | Escolha do fornecedor, mapeamento real, validação com eventos reais |
| Simulador | Link com token temporário, endpoint de contexto, endpoint de retorno com validação e versionamento, registro manual | Implementar no simulador a leitura do `crm_token`, a chamada de contexto e o envio do resultado. Configurar a URL. |
| Meta Ads | Campos de origem (IDs e UTMs), importação CSV, API de entrada de leads com deduplicação | Conector direto (app Meta, webhooks, Graph API) ou ferramenta intermediária |
| Agente de IA (WhatsApp) | No número central, a IA (Gemini ou Claude, à escolha, ou um fluxo do n8n na VPS) atende, faz a triagem, registra no CRM e agenda a R1 quando há fit; passa ao especialista nos casos definidos | Chave do Gemini ou da Anthropic e conector do WhatsApp Lite (ou número oficial). No n8n: VPS com o n8n (`deploy/n8n`), token do n8n gerado no CRM. |
| WhatsApp | API oficial (Cloud API da Meta) com recebimento e envio; **WhatsApp Lite** (número do especialista por QR Code, servidor compatível com a Evolution API v2) com acesso por membro (Sem acesso, Só ver, Ver e enviar); endpoint de registro de mensagens de outros provedores com idempotência e vínculo por telefone | Conta da Meta e servidor do WhatsApp Lite configurados pelo administrador (há modo de teste para os dois). |
| Agenda externa (Google Agenda / Outlook) | Cadastro da integração com status "pendente" | Sincronização das reuniões e tarefas |
| Pesquisa de NPS por link | Link para o cliente responder, histórico, cancelamento justificado e tarefa para detratores | — |
| Simulador de propostas | "Gerar proposta" abre o simulador com nome e contato do cliente (endereço configurável em Configurações › Geral) | Retorno automático da proposta gerada para o CRM; valores da simulação no CRM |
| Consulta de CEP (ViaCEP) | Busca do endereço pelo CEP na ficha e na página do cliente. Se a consulta falhar, o endereço é preenchido manualmente. | — |
| Importação/exportação | CSV (`;` ou `,`) com mapeamento, prévia, deduplicação e erros por linha. Exportação CSV compatível com Excel. | Leitura direta de `.xlsx` (hoje é preciso salvar como CSV) |

## 9. Permissões

As permissões são verificadas **no servidor** em todas as consultas e alterações, não apenas escondendo botões. O modelo segue os ERPs de mercado:

- o **perfil** define quais registros o usuário enxerga (escopo de dados);
- os **módulos** definem quais telas ele acessa. Cada perfil tem um conjunto padrão, e o administrador pode **incluir ou retirar telas** de um usuário específico em Usuários, sem mudar o escopo de dados. Usuários e Configurações são sempre exclusivos do administrador.

| Perfil | Escopo de dados | Telas padrão |
|---|---|---|
| Administrador | Todos os registros e todas as funções | Todas |
| Líder de equipe | Registros da própria equipe e leads sem responsável; distribui leads na equipe; acompanha metas, comissões e cancelamentos do time; registra cancelamentos | Comerciais + Prospects e leads + Relatórios |
| Especialista | Só os próprios leads, clientes, propostas, vendas e comissões | Painel, CRM, Agenda, Simulador, Propostas, Clientes, Metas, Pré-venda, Vendas, Pós-venda, Comissões, Treinamentos |
| Somente leitura | Consulta os registros da equipe, sem editar nem exportar dados pessoais | Painel, CRM, Clientes, Propostas, Pós-venda, Treinamentos |

A **Contemplada** (seção 27) tem dois módulos: **Cartas contempladas** (painel, ranking, junção e simulador), liberado para todos os perfis (o somente leitura consulta, sem gerar proposta nem disparar para a comunidade), e **Compras de cartas contempladas**, liberado para o líder e o administrador (ou para quem o administrador liberar em Usuários). Parceiros e coleta: só líder e administrador; a configuração do módulo e a comunidade: só o administrador; aprovar as compras da LP: administrador ou os aprovadores configurados.

A **Engenharia de Vendas** (seção 28) é exclusiva do administrador: não pode ser liberada para outro perfil em Usuários, e o servidor recusa o acesso.

O módulo **Financeiro** (caixa da empresa, seção 17) vem liberado só para o administrador; a Visão geral é sempre exclusiva dele. Quem não tem o módulo, mas é responsável por algum lançamento, vê no menu apenas Contas a pagar e Contas a receber, com os próprios lançamentos.

**Exportação em CSV** é exclusiva do administrador (verificada no servidor). A lista para a discadora continua disponível para líderes e especialistas. Transferir negócios entre responsáveis é permitido ao administrador e ao líder (dentro da equipe).

A aba **Perfis e permissões** (Usuários) mostra essa matriz. Um líder sem equipe vê apenas os próprios registros. Quando um especialista tenta cadastrar alguém que já pertence a outro responsável, ele recebe o alerta de duplicidade **sem ver os dados** do cadastro.

## 10. Segurança e prevenção de duplicidade

**Duplicidade**

- Antes de criar ou alterar um cadastro, o CRM verifica telefone (normalizado, com ou sem +55), e-mail, CPF e CNPJ, inclusive nos contatos das empresas.
- Havendo coincidência, o usuário pode abrir o cadastro existente ou confirmar "Criar mesmo assim". A confirmação fica registrada na auditoria.
- A **mesclagem** (gestor ou administrador) move atividades, oportunidades, propostas, simulações, origens, consentimentos, tarefas e contratos. Ela completa os campos vazios do cadastro de destino e soma as oposições a contato. O cadastro de origem fica marcado como mesclado.
- Nas integrações, a idempotência usa o ID externo, com índices únicos no banco: chamada da discadora, lead da plataforma, mensagem do WhatsApp e simulação.

**Segurança**

- Senhas armazenadas com scrypt.
- Sessão em cookie HttpOnly e SameSite=Lax, com renovação e expiração.
- Bloqueio temporário após 5 tentativas de login.
- Proteção CSRF por cabeçalho próprio.
- CSP restritiva, `X-Frame-Options: DENY` e `Referrer-Policy: no-referrer`.
- Tokens de integração guardados apenas como hash.
- Token do simulador aleatório, temporário, restrito a um lead, armazenado como hash e revogado na anonimização.

**Privacidade (LGPD)**

- Campos desnecessários podem ser ocultados.
- CPF e CNPJ são mascarados em listas e buscas.
- Preferências e consentimentos ficam registrados com data e origem.
- A oposição bloqueia contatos ativos e retira o cadastro da lista da discadora.
- Solicitações do titular (acesso, correção, oposição, eliminação, portabilidade) são registradas com resolução.
- A **anonimização** (administrador, com motivo) remove dados pessoais e preserva os indicadores.
- O link da gravação e o texto das mensagens só são guardados se a opção estiver habilitada.
- Exportações ficam registradas na auditoria.
- O CRM não armazena dados de cartão ou conta bancária. Os documentos enviados (identificação, comprovantes, contrato social) ficam no banco, com acesso restrito ao escopo do usuário, e o conteúdo é apagado quando o documento é removido ou o cadastro é anonimizado.
- O link para o cliente e o link da pesquisa são aleatórios, temporários e guardados como hash. Enquanto estão ativos, o endereço também fica disponível para a equipe copiar; ele é apagado quando o link é revogado, expira, é respondido (pesquisa) ou o cadastro é inativado. O link de cadastro só permite alterar os campos externos (cadastro, endereço e documentos).

## 11. Campos e regras que ainda dependem de definição

1. **Discadora:** fornecedor, formato do payload, códigos de resultado, identificação dos agentes e política de guarda das gravações.
2. **Simulador:** URL, implementação dos dois endpoints do lado do simulador, lista oficial de modalidades e estratégias do simulador (hoje são texto livre no retorno) e prazo de validade desejado para o link.
3. **Meta Ads:** conexão direta ou uso de ferramenta intermediária, formulários e campos do Lead Ads, responsável padrão dos leads recebidos.
4. **WhatsApp:** provedor, se o texto das mensagens será armazenado e se haverá envio a partir do CRM (exige regras de consentimento e modelos aprovados).
5. **Administradoras e planos:** cadastrar as administradoras, planos e tabelas de comissão reais (a demonstração usa dados fictícios).
6. **Critérios comerciais:** critério formal de lead qualificado, resultados que contam como "contato efetivo" (o padrão é Atendida, Contato realizado e Retorno solicitado) e prazo para considerar um lead parado (padrão de 7 dias).
7. **Estrutura da equipe:** equipes, líderes, participantes e pesos da roleta, e se a roleta automática deve ser ligada para os leads recebidos pelas integrações.
8. **LGPD:** base legal por finalidade, prazo de retenção e rotina de eliminação, encarregado (DPO) e texto de consentimento nos formulários de captação.
9. **Status de contrato e pós-venda:** valores definitivos (hoje: em formalização, ativo, contemplado, quitado, cancelado). As etapas do checklist de pós-venda podem ser ajustadas em Configurações › Listas.
11. **Agenda externa:** escolha entre Google Agenda e Outlook.
12. **Simulador:** retorno automático da proposta para o CRM (hoje a proposta é criada no CRM ao clicar em "Nova proposta" e os valores são registrados manualmente) e bloqueio da emissão de proposta no modo simulação do lado do simulador.
13. **E-mail automático (SMTP):** o link da pré-venda é enviado pelo WhatsApp ou pelo programa de e-mail do especialista; o envio direto pelo CRM depende de configurar um serviço de envio.
14. **Boleto e assinatura:** emissão do boleto e assinatura do contrato continuam nos sistemas da administradora; o CRM registra as datas e o comprovante.
10. **Hospedagem:** servidor, HTTPS, backup e política de acesso externo.

## 12. Módulo ERP: ficha em 9 blocos, financeiro, pré-venda e pós-venda

Implementa a ficha aprovada na página de proposta (`docs/proposta-ficha/index.html`). Os campos marcados como **externos** podem ser atualizados pelo próprio cliente por link. Os **internos** são só da empresa. Sempre que possível, os campos são listas configuráveis (Configurações › Listas) para alimentar indicadores.

| Bloco | Tipo | Conteúdo |
|---|---|---|
| 1. Cadastro | Externo | PF: nome, CPF, RG, data de nascimento, naturalidade, nacionalidade, sexo, estado civil, regime de bens (casado ou união estável), nome da mãe, profissão, faixa de renda e de patrimônio. PJ: razão social, nome fantasia, CNPJ, IE, data de abertura, atividade, faixa de faturamento e representante legal. Campos com a marca **venda** são exigidos para concluir a venda. |
| 2. Origem | Interno | Origem, campanha, UTMs, **indicado por** (vínculo com outro cadastro, com lista de indicações feitas) e **temperatura** (fria, morna, quente). |
| 3. Endereço | Externo | Vários endereços (residencial, comercial, correspondência, cobrança), um principal, com observação. Ao digitar o CEP o endereço é buscado automaticamente; se não for localizado, o preenchimento é manual. |
| 4. Negócio | Interno | Qualificação da primeira reunião: objetivo, tipo de produto (primário ou contemplada, no mesmo funil), finalidade do crédito, prazo, momento financeiro, tipo de contratação, FGTS, **quem decide a compra**, produtos que já possui. Consórcio: valor e administradora. Financiamento: saldo devedor, CET e banco. |
| 5. Financeiro | Interno | Parcelas e demais valores que o cliente paga. Situações: a vencer, pago, negociado, cancelado e **em atraso** (calculado). Geração de parcelas a partir do contrato. Pendências financeiras. |
| 6. Propostas | — | "Gerar simulação" registra apenas a data, a hora e quem gerou (sem simulação manual). "Gerar proposta" abre o simulador de propostas com o nome completo e o contato do cliente preenchidos; a proposta gerada é registrada com link e anexo. Aprovar exige o **canal e a data do aceite** e abre a **pré-venda** (seção 13). Recusar exige o **motivo da recusa** (lista). |
| 7. Agenda e tarefas | Interno | Tarefas e reuniões. Novos tipos: pré-venda e financeiro. Sincronização com agenda externa: **integração pendente**. |
| 8. Produtos contratados | Externo | Lançados somente na conclusão da venda (não há cadastro avulso na ficha). Lista com categoria (Imóvel, Veículo, Serviço), administradora e grupo/cota. Contrato: nº na administradora, grupo e cota, valor da parcela, dia de vencimento, primeira parcela, **vendedor** e **valor da venda**, contemplação (data, tipo, lance e bem adquirido). |
| 9. Histórico | — | Linha do tempo com filtro por **fase**: pré-venda (antes da primeira proposta), venda (depois da primeira proposta) e pós-venda (depois da conversão em cliente). |

**Cabeçalho da ficha.** Ao lado do nome aparece só PF ou PJ. Abaixo, cartões com ID, tipo (prospect, lead ou cliente), status (ativo ou inativo), responsável, origem, valor em oportunidades em andamento e a marca de indicação. Botões: Registrar atividade, Nova tarefa, Novo negócio, Link cadastro e Gerar proposta. O menu lateral acompanha o tipo do registro (cliente em "Clientes"; prospect e lead em "Prospects e leads"). No resumo, o botão do WhatsApp abre a conversa com o cliente, e o cartão exibido é o de pré-venda (prospect e lead) ou o de pós-venda (cliente).

**Status ativo/inativo.** Inativar pede um motivo opcional, revoga automaticamente o link de cadastro e impede gerar link ou pesquisa até reativar. Para clientes, o status do cliente acompanha esse campo.

**Relacionamentos.** PF: dados do cônjuge (nome, CPF, profissão, renda), exibidos quando o estado civil pede. PJ: sócios (nome, CPF, participação, relação) e contatos da empresa.

**Documentos.** Os obrigatórios são enviados pela própria lista: o formulário pede só o arquivo (obrigatório), a venda vinculada, a validade e a observação. Um anexo pode valer para mais de uma venda (negócio) do cliente. "Anexar arquivo" oferece apenas os tipos que não são obrigatórios, para não haver sobreposição. Arquivos anexados pela equipe entram aprovados; os enviados pelo cliente pelo link ficam "aguardando validação" até o vendedor abrir em "Verificar" e aprovar ou reprovar (com motivo). Só documentos aprovados e dentro da validade contam para a venda. Situações: pendente, aguardando validação, aprovado, reprovado, vencido ou removido. A lista exigida para PF e para PJ é definida em Configurações › Geral. Padrão PF: identificação, comprovante de endereço, comprovante de renda e comprovante de estado civil. Padrão PJ: contrato social, cartão CNPJ, comprovante de endereço, faturamento e documento do representante.

**Checklist de venda (pré-venda).** A pré-venda só pode ser conferida pela equipe (e o cliente só conclui o cadastro pelo link) com a ficha completa: campos marcados como obrigatórios na venda (Configurações › Campos), endereço principal completo, dados do cônjuge e regime de bens quando aplicável, e documentos exigidos recebidos ou aprovados. O CRM informa exatamente o que falta. A regra pode ser desligada em Configurações › Geral.

**Pré-venda.** Tela com o percentual da ficha, as pendências agrupadas (cadastro, relacionamentos, endereço, documentos) e o atalho para completar cada item.

**Link para o cliente.** Só existe um link ativo por cadastro: enquanto ele vale, o botão "Link cadastro" mostra o link para copiar (sem gerar outro). Depois de revogado, com o cadastro ativo, é possível gerar um novo. A ficha mostra quando o link foi gerado e por quem, o primeiro e o último acesso do cliente, a quantidade de acessos e de envios, e o histórico de links. Na ficha, o botão "Link cadastro" gera um endereço (`#/ficha/<token>`) que o cliente abre sem login para conferir e atualizar cadastro, endereço (com busca por CEP) e documentos. Cada envio fica no histórico com a origem "cliente" e cria a tarefa "Conferir dados atualizados pelo cliente" para o responsável. O link expira no prazo configurado (1 a 60 dias) e pode ser revogado.

**Financeiro.** Quem paga é sempre o cliente, e a empresa acompanha para avisar. Parcelas vencidas e não pagas aparecem em atraso na ficha, na tela Parcelas dos clientes (`#/parcelas-clientes`) e no painel ("Parcelas em atraso"). Cada atraso gera uma tarefa do tipo financeiro para o **responsável financeiro** definido em Configurações › Geral (ou para o responsável pelo cliente). A tarefa é concluída automaticamente quando a parcela é paga, negociada ou cancelada. Relatórios: **Financeiro** (previsto, recebido, em atraso e adimplência por mês de vencimento) e **Vendas por vendedor**.

**Pós-venda.** Checklist por cliente com etapas configuráveis: 1ª parcela confirmada, onboarding, cadastro de estratégia de lance (marcado automaticamente ao salvar a estratégia), cadastro de recebimento de boletos e pedido de indicação.

**Pesquisa de satisfação (NPS) por link.** A equipe gera o link (`#/nps/<token>`, validade configurável) e o cliente responde, sem login, a nota de 0 a 10 e quatro avaliações de 1 a 5 (atendimento, clareza, agilidade e confiança), com comentário opcional. O histórico mostra cada pesquisa com a data de geração, quem gerou, o acesso do cliente, a situação (aguardando resposta, respondida, expirada ou cancelada) e as respostas. Só existe uma pesquisa pendente por vez. Pesquisas nunca são excluídas: são canceladas com justificativa obrigatória. Notas de 0 a 6 criam uma tarefa de pós-venda para o responsável.

**Estratégia de lance por produto.** Para cada produto contratado (com categoria, administradora, grupo/cota e crédito): se vai ofertar lance e o tipo (embutido, fixo ou livre). No lance livre, informa-se o percentual e se usará o lance embutido e o FGTS.

**Itens recusados na aprovação** (não implementados): PEP, evento de origem, página de conversão, responsáveis por fase, checklist de FGTS, transcrição automática da R1 e visões adicionais da agenda.

## 13. Módulo ERP: prospects, propostas, pré-venda, vendas, comissões, metas e treinamentos

**Prospects e leads (distribuição).** Cadastros recebidos sem especialista (integrações, importação ou cadastro do administrador) entram na fila, com canal, tempo de espera e totais das últimas 24 horas e 7 dias. O administrador ou o líder distribui manualmente, pela **roleta** ou redistribui. A roleta tem dois modos: sequencial com peso (1 a 5) ou para quem tem a menor carteira. Pode filtrar participantes por canal e ser automática para os leads recebidos pelas integrações. Cada distribuição cria a tarefa "Primeiro contato" com prazo configurável (padrão de 1 hora; recomendação de mercado: primeiro contato em até 5 minutos) e fica no histórico.

**Propostas.** Toda proposta nasce do cadastro do cliente (ID), que precisa ter nome e telefone ou WhatsApp. "Nova proposta" cria o registro e abre o simulador já com o nome e o contato. Ao marcar a proposta como **enviada ao cliente**, o CRM cria a **esteira de follow-up** em dias úteis (horário de Brasília):

| Passo | Quando | Objetivo |
|---|---|---|
| D0 | Fim do mesmo dia (só se enviada até 13h) | Confirmar o recebimento e tirar dúvidas |
| D+1 | 10h | Tirar dúvidas e reforçar o objetivo |
| D+2 | 10h | Cenários (lance, prazo, parcela) |
| D+3 | 10h | Prova social e urgência real |
| D+5 | 10h | Nova condição ou ajuste |
| D+10 | 10h, prioridade alta | Decisão: fechar, nova versão, nutrição ou perdido |

A resposta do cliente (positiva, dúvidas, sem resposta, negativa) é registrada; a negativa cria a tarefa "Revisar proposta". A **recusa** exige o motivo (lista de mercado: não é o momento, parcela, prazo, crédito, taxa de administração, insegurança com a contemplação, preferiu financiamento, concorrente, decisor não aprovou, renda, parou de responder, desistiu, outro), com detalhe opcional e data para **retomar o contato** (gera a tarefa). Os motivos marcados como recuperáveis e o resumo "Motivos de recusa" formam a base para um trabalho de recuperação (closer). A **chance de fechamento** (5 a 95%) considera temperatura do lead, R1 realizada, decisor definido, parcela dentro da capacidade, resposta do cliente, follow-ups em dia e tempo sem decisão, e gera a classificação alta, média ou baixa e o **potencial ponderado**. Alertas: follow-up atrasado, validade vencendo ou vencida, e mais de 10 dias sem decisão. Aceite, recusa ou expiração encerram a esteira. O aceite abre a pré-venda.

**Pré-venda.** Aberta automaticamente no aceite da proposta (ou manualmente). Na **primeira venda** do cliente, gera o link da **Ficha Cadastral do Participante**, enviado por WhatsApp ou e-mail com uma mensagem pronta. A página do cliente traz instruções passo a passo, o aviso de privacidade (LGPD), a concordância e o botão **Concluir cadastro**, que só funciona com a ficha e os documentos completos. Clientes com venda anterior pulam o link (dados já cadastrados, só conferência).

Etapas: link gerado → acessado pelo cliente → concluído pelo cliente → conferido pela equipe → termo de adesão (plano e crédito, validados pela faixa e incremento do plano) → contrato enviado → contrato assinado → boleto emitido (a venda é registrada e aguarda o pagamento). A tela acompanha geradas, enviadas, acessadas, concluídas e **paradas**: sem acesso ou sem conclusão depois de 24 horas (configurável), o CRM cria a tarefa **urgente** "Revisar pré-venda" para o especialista.

**Vendas.** Cada venda tem um ID único (`VD-000001`) com plano, administradora, cliente, crédito, nº e data da adesão e boleto. Fica **aguardando pagamento** até o especialista anexar o comprovante e confirmar. A confirmação:

- lança o produto contratado na ficha do cliente;
- move o negócio para Venda;
- gera as comissões;
- registra o canal e o horário preferidos do cliente;
- cria a tarefa de **onboarding**.

A venda pode ser cancelada antes do pagamento, com motivo.

**Comissões.** Tabela em parcelas por administradora (o plano pode ter tabela própria), em % do crédito. Exemplo: 0,3% no mês da venda, liberada se a cota não for cancelada em 7 dias, depois 0,1% + 0,1% + 0,1% = 0,6%. Cada parcela fica **prevista** durante a carência e até o mês de competência, depois **liberada**, e o administrador marca como **paga**. O especialista vê só as suas: a receber no mês, liberado, pago, estornos e previsão dos próximos 3 meses.

**Cancelamentos.** Registrados pelo líder ou administrador, com motivo da lista, descrição concreta (mínimo de 10 caracteres) e **especialista responsável**. As parcelas ainda não pagas são canceladas, e as já pagas geram **estorno** para o responsável, conforme a política da administradora (estornar ou não, e até quantos dias após a venda). O **índice de cancelamento** por especialista (cancelamentos ÷ vendas, últimos 12 meses, com os cancelados em até 7 dias) entra em alerta a partir de 10%, para desestimular vendas "empurradas".

**Metas.** O administrador cadastra, por mês, a meta de crédito e de número de vendas por especialista e por equipe (se a meta da equipe ficar em branco, vale a soma das individuais). Pode copiar as metas do mês anterior. O realizado considera as vendas com pagamento confirmado no mês. O painel mostra o progresso, quanto falta e o ritmo necessário por dia útil.

**Treinamentos.** O administrador publica materiais (PDF de até 15 MB, vídeo do YouTube ou Vimeo incorporado, link ou texto) por tema: fundamentos, lances, FGTS, cálculos, processo comercial, administradoras, compliance e LGPD, ferramentas. Cada material pode ser **obrigatório por perfil**, com prazo e questionário com nota mínima (o gabarito não é enviado a quem faz o treinamento). A equipe vê o progresso; o administrador acompanha acessos, conclusões e notas de cada usuário.

**Administradoras.** Somente o administrador vê e edita. Campos:

- ID (`ADM-`), nome, CNPJ e site;
- contatos: direto, comercial e gerente de conta;
- portal: endereço, usuário e senha (cifrada; só o administrador vê, e cada consulta fica na auditoria);
- assembleia: dia padrão do mês e limite de subida (vencimento do boleto/adesão);
- repasse: dia, forma, regras e tabela opcional;
- tabela de comissão do especialista e política de estorno;
- documentos: contrato, termos, e-mails de mudança de remuneração (ver seção 25).

Os demais perfis veem só o nome e as datas de assembleia, para escolher o plano.

**Planos.** Cadastro em blocos (ver seção 25):

- Administradora: administradora, nome, código, grupo, tipo de pessoa, ativo, comitê, grupo novo ou em andamento, assembleia e limite de subida;
- Características: segmento, taxa de administração, fundo de reserva, prazo e prazos alternativos, seguro prestamista, adesão (% e diluição), índice de reajuste (modelo da lista + % ao ano);
- Modalidade de parcelas: integral e redutores da lista, redutor de exceção e base do redutor;
- Lances: embutido, fixo, fidelidade (% e mês) e base do lance;
- Crédito: **faixa de crédito com incremento**. Exemplo: HS de R$ 100 mil a R$ 180 mil de 10 em 10 mil, de 5 em 5 mil, ou valor livre. A faixa é validada na proposta, no termo de adesão e no simulador;
- Observações e tabela de comissão própria (opcional).

## 14. Menu do usuário, notificações, CRM, clientes e pós-venda

**Menu do usuário (topo à direita).** Foto (ou iniciais), nome e cargo. Opções: **Meu cadastro**, **Alterar senha** e **Sair**. Ao sair, o usuário vai para o site da empresa definido em Configurações › Geral (em branco, volta para a tela de login). O bloco de usuário e o botão Sair saíram do canto inferior esquerdo.

**Meu cadastro.** O próprio usuário mantém:

- foto do perfil (recortada e reduzida no navegador);
- nome, telefone, WhatsApp comercial e data de nascimento;
- cargo, registro ou certificação e especialidades (imóvel, veículo, serviço);
- apresentação para os clientes;
- chave PIX para o pagamento das comissões.

E-mail de acesso, perfil e equipe ficam com o administrador. A tela mostra o último acesso, a data da última troca de senha e as sessões ativas.

**Alterar senha.** Senha atual (com botão de olho para mostrar), nova senha e confirmação. Regras verificadas no navegador e no servidor:

- pelo menos 8 caracteres;
- letras e números;
- sem o nome ou o e-mail;
- diferente da atual;
- fora da lista de senhas comuns.

Há também:

- medidor de força da senha;
- limite de 5 tentativas com a senha atual errada (bloqueio de 15 minutos);
- encerramento das sessões abertas em outros aparelhos;
- notificação "Sua senha foi alterada".

**Notificações (sino).** O sino mostra a contagem de não lidas e é atualizado a cada minuto. Cada aviso leva à tela correspondente; há "marcar todas como lidas". Eventos:

- lead distribuído para você;
- leads aguardando distribuição (administradores e líderes);
- negócios transferidos para você;
- tarefa atribuída por outra pessoa;
- cliente abriu ou concluiu a ficha cadastral;
- pré-venda parada;
- documento enviado pelo cliente;
- venda confirmada (especialista e líder);
- comissão liberada;
- cancelamento registrado;
- pesquisa de satisfação respondida;
- treinamento obrigatório publicado;
- senha alterada.

**CRM (funil).**

- **Cartões:** cada cartão mostra o nome, o **ID do cadastro** (o mesmo desde prospect até cliente), a **origem** e o **valor da negociação**. O valor é o da maior proposta ativa; sem proposta, o crédito desejado, identificado como tal.
- **Ordenação:** "Ordenar por" próxima atividade, valor da negociação, data de entrada do lead ou data de criação do negócio, com o botão de seta para crescente ou decrescente. Quem não tem o dado vai para o fim.
- **Mover em massa:** o botão liga a seleção nos cartões (e "selecionar todos" por coluna). Há duas ações:
  - **Mover para etapa:** perda com motivo, nutrição com motivo e data. As regras do funil são validadas cartão a cartão, e os que não puderem ser movidos são listados.
  - **Transferir responsável** (administrador e líder): escolhe o novo responsável e a coluna do funil de destino. Cadastro, negócios abertos e tarefas pendentes passam para ele, que é notificado.
- **Busca:** nome, código (C-…, OP-…), telefone (qualquer parte dos dígitos) ou e-mail.
- **Filtros:** categoria (imóvel, veículo, serviço) no lugar de produto. Para o administrador e o líder, "Funil de" mostra o funil de outro usuário.
- **Painel lateral:** clicar no nome (botão esquerdo) abre o resumo à direita sem sair do funil: contato, origem, responsável, negócio, propostas, tarefas, últimas atividades e "Mover etapa". O botão do meio do mouse (ou Ctrl+clique) abre o cadastro em uma nova guia. O seletor "Mover para" abaixo dos cartões foi removido; a mudança de etapa é feita arrastando o cartão ou pelo painel.

**Pós-venda.** Começa na confirmação do pagamento e fica sempre ligado ao cadastro. O responsável pós-venda é o padrão da empresa (Configurações › Geral) ou o especialista da venda, e pode ser trocado pelo administrador ou líder.

- **Checklist:** 1ª parcela paga, onboarding, cadastro de lance, cadastro do recebimento do boleto, preferências de contato e pedido de indicação. Itens marcados automaticamente:
  - a 1ª parcela, quando o pagamento é baixado no financeiro;
  - a estratégia de lance, ao salvá-la;
  - as preferências, quando informadas na confirmação da venda.

  Indicadores por item pendente e filtros por situação e responsável.
- **Satisfação (NPS):**
  - NPS do período (% promotores − % detratores), taxa de resposta e distribuição.
  - Motivos de insatisfação: o cliente escolhe o motivo principal quando dá nota até 8, e a equipe pode ajustar na tratativa.
  - Médias das avaliações complementares.
  - **Alertas:** detratores sem tratativa, pesquisas sem resposta há mais de 5 dias, pesquisas expiradas e clientes há mais de 30 dias sem pesquisa, com botão para enviar.
  - **Histórico:** todas as pesquisas, com quem enviou, a nota, o comentário e a **tratativa** (o que foi combinado, por quem e quando). Detratores geram tarefa urgente e notificação.
- **Estratégias de lance:** por carta (grupo e cota), a estratégia atual e o **histórico de cada alteração** com quem cadastrou, data e hora. Filtros por situação (com ou sem estratégia) e tipo de lance.

## 15. Identidade visual

Aplicada a partir do manual da marca v1.0 em todas as telas, inclusive a ficha e a pesquisa abertas pelo cliente. Só a aparência mudou: rotas, campos, regras e permissões continuam iguais.

- **Paleta:** azul-noite #0D1B2A, marinho #1B263B, ardósia #415A77, aço #778DA9, névoa #E0E1DD e aço-claro #A9B8CB. Estados com cor e rótulo escrito: sucesso (oportunidade, concluído), atenção (hoje, prazo) e perigo (urgente, atrasado).
- **Temas:** escuro (padrão) e claro com os mesmos nomes de tokens. Sem escolha do usuário, vale o tema do sistema operacional; a escolha feita no botão Claro/Escuro fica salva no navegador.
- **Tipografia:** Famels (substituída pela Manrope até a licença) em títulos e números; Poppins em textos, rótulos e botões. Escala: título 2rem, indicador 1,75rem, texto 0,88rem, rótulos 0,7–0,8rem. Caixa de sentença, sem textos em caixa alta.
- **Forma:** moldura com raio 28, menu lateral flutuante (230 px, raio 20), cards com raio 18, campos com raio 8 e botões, abas, filtros e etiquetas em pílula. Sombras suaves, vidro na moldura e no topo e luzes ambientes no fundo. Cards clicáveis sobem 2 px ao passar o mouse (desligado com "reduzir movimento").
- **Ícones:** traço 1,7 no estilo Lucide: 18 px no menu e 14–16 px em botões e indicadores.
- **Logo:** Vero Consórcios, com a versão de texto claro no tema escuro e a de texto escuro no tema claro (troca automática). O "V" é o ícone da aba.
- **Botões:** um botão primário por área (névoa no tema escuro e azul-noite no claro); os demais são pílulas de vidro.
- **Tom de voz:**
  - plural correto ("1 tarefa", "2 tarefas");
  - número em destaque no início das ações sugeridas;
  - valores curtos nos resumos ("R$ 1,4 mi", "R$ 63,6 mil");
  - menu sem numeração.
- **Celular:**
  - a moldura ocupa a tela e o menu abre por cima;
  - os indicadores ficam em duas colunas;
  - tabelas viram cartões ou rolam na horizontal sem estourar a página.


## 16. Qualificação em blocos, propostas, pré-venda com várias cotas, venda e pós-venda em funil

**Negócio: qualificação em 5 blocos.** A tela do negócio, a aba "4. Negócio" da ficha e o formulário seguem os mesmos blocos, com o indicador "Qualificação X de Y" e o que falta perguntar:

- **Necessidade:** objetivo, finalidade do crédito (lista configurável), categoria de interesse, tipo de produto, crédito desejado, plano de interesse e detalhe da finalidade.
- **Prazo:** prioridade do crédito (curto = até 3 meses, médio = até 12 meses, longo = 24 meses ou mais), contemplação de interesse e prazo do plano.
- **Capacidade:** parcela ideal (o que o cliente considera confortável), parcela máxima (até onde pode chegar), momento financeiro e fonte de renda.
- **Estratégia:** recurso próprio para lance (sim, não, não sabe) e valor, FGTS e valor (PF), lance embutido, quantidade de cotas, estratégia e modalidade.
- **Decisão:** fator decisor (sozinho, cônjuge, sócio, família, outro), quem mais participa e experiência: já teve consórcio (administradora e crédito contratado) e financiamento atual.

Em Lead e Tentativa de contato o especialista busca o máximo dessas respostas. Para o futuro modelo de R1, `POST /api/oportunidades/:id/qualificacao` recebe os dados extraídos da transcrição e **completa só os campos vazios** (ver INTEGRACOES.md).

**Painel lateral do lead.** Blocos **Contato** e **Informações de negócio**: etapa, categoria de interesse, objetivo e finalidade, tipo de produto, crédito desejado, prazo objetivo, capacidade de parcela (ideal e máxima), urgência, se já teve consórcio (administradora e crédito) e próxima ação.

**Proposta (pop-up).**

- **Identificação:** código e versão, status, cliente, negócio, simulação, responsável, datas, validade e link.
- **Características do plano** (os mesmos campos do simulador de propostas):
  - plano, administradora, categoria, crédito, prazo, parcela e modalidade com fator redutor;
  - taxa de administração, fundo de reserva e seguro prestamista;
  - **adesão: sim ou não, percentual e em quantas vezes é diluída**;
  - índice de reajuste e taxa estimada, lance embutido, abatimento do lance (parcela ou prazo) e projeção de contemplação.

  Taxas, adesão e prazo vêm do plano quando ficam em branco. O pop-up avisa o que falta em relação ao simulador.
- **Estratégia e divisão das cotas:** estratégia, quantidade de cotas, lógica da divisão (lista configurável: cota única, cotas iguais, grupos diferentes, valores diferentes, prazos diferentes) e o crédito de cada cota. A soma precisa bater com o crédito.
- **Observações:** o especialista inclui e salva em qualquer status (inclusive aceita ou recusada); fica no histórico.

**Pré-venda.** Segue o padrão do mercado (como nas administradoras do tipo HS Consórcios: a adesão é a assinatura do contrato e a 1ª parcela precisa ser compensada antes da assembleia):

1. link gerado e enviado;
2. acessado e concluído pelo cliente;
3. conferido pela equipe;
4. **termo de adesão:** plano, nº da proposta de adesão e **grupo, cota e nº do contrato de cada cota**, com o botão "+ Adicionar cota" (ex.: crédito de R$ 1 milhão em 4 cotas de R$ 250 mil = 4 contratos);
5. contrato assinado (data e se digital ou físico);
6. pagamento enviado (Pix ou boleto, valor e vencimento);
7. **comprovante anexado:** conclui a pré-venda e leva a venda para Vendas.

A ordem contrato/pagamento é configurável em Configurações › Geral; cada pré-venda mantém a ordem com que começou.

**Venda.** Nasce com o comprovante, no status **aguardando alocação**. O especialista acompanha no portal da administradora e usa **Informar alocação** (marca cada cota alocada e corrige grupo, cota ou contrato). O **time (líder ou administrador)** usa **Confirmar venda**. Na confirmação:

- cada cota vira um produto contratado do cliente, todos com o **mesmo ID de venda**;
- o negócio vai para "Venda" e o cadastro vira cliente;
- as comissões são geradas;
- começa o pós-venda.

Vendas sem alocação depois do prazo avisam o especialista e o líder.

**Remuneração da formalização.** Quem cuida da pré-venda, anexa o comprovante e confere a alocação é o especialista:

- a comissão só é gerada quando a venda é confirmada (cota alocada);
- o indicador "Formalização pelo especialista" mostra quantas vendas ele formalizou no prazo (comprovante e alocação em até N dias após o pagamento);
- o **bônus de formalização** (% do crédito, configurável; 0 = desligado) é pago quando o próprio especialista anexou o comprovante e informou a alocação no prazo. Ele aparece em Comissões e é cancelado ou estornado junto com a venda.

**Pós-venda em funil (farm).** Linha do tempo a partir da confirmação da venda. Os prazos são configuráveis e o fim de semana passa para segunda-feira:

| Etapa | Prazo |
|---|---|
| Confirmar a 1ª parcela paga (marcada pelo comprovante) | D+0 |
| Onboarding | D+1 |
| Acesso do cliente ao aplicativo e à cota | D+5 |
| Como vai receber o boleto | D+7 |
| Cadastro da estratégia de lance | D+10 |
| Preferências de contato | D+15 |
| Pesquisa NPS (marcada quando o cliente responde) | D+30 |
| Pedido de indicações | D+35 |

O pedido de indicações só é feito para promotores (nota mínima configurável). Com nota abaixo, a etapa é dispensada automaticamente para tratar a satisfação primeiro.

> Régua atualizada na seção 26: D+1 onboarding (kit), D+5 acessos, D+10 estratégia, D+45 satisfação, D+50 indicações e D+60 relacionamento.

- **Tarefas:** a próxima etapa vira tarefa na agenda do responsável pós-venda; ao concluir uma etapa, a seguinte é criada.
- **Alertas:** etapas atrasadas geram aviso (uma vez) e aparecem em vermelho no funil.
- **Telas:** o funil mostra os clientes por etapa atual (com a lista como alternativa). Cada etapa pode ser marcada como feita, reaberta ou "não se aplica" (com motivo).
- **Cartas:** o pós-venda e o resumo do cliente mostram o **código da venda e o valor** no lugar da contagem de cartas.

## 17. Financeiro da empresa: visão geral, contas a pagar, contas a receber e cadastros

Controle financeiro das atividades da empresa (não confundir com as parcelas que o cliente paga à administradora, que ficam na ficha e em Parcelas dos clientes). O menu lateral tem o grupo **Financeiro** com quatro itens.

**Modelo.** Cada lançamento é um **título** (despesa ou receita, com código CP-000001 ou CR-000001) com uma ou mais **ocorrências**:

| Tipo | Como gera as ocorrências |
|---|---|
| Pontual (spot) | Uma ocorrência. |
| Parcelada | N parcelas mensais: valor total dividido em partes iguais (a última ajusta os centavos) ou o valor de cada parcela (ex.: "1500; 1500; 1200"). |
| Recorrente | Mensal ou anual, com data de fim opcional. Sem fim, as ocorrências ficam geradas 12 meses à frente e a rotina diária completa o horizonte. |
| Assinatura | Mensal ou anual, com **data de renovação** (padrão: 12 meses após o 1º vencimento) e renovação automática sim/não. Aviso 15 dias antes; com renovação automática o ciclo avança, sem ela as cobranças param na data. |

Situação de cada ocorrência: **em aberto**, **pago/recebido**, **atrasado** (em aberto com vencimento passado, calculado) ou cancelado.

**1. Visão geral (só o administrador).**

- Indicadores: saldo atual (soma das contas bancárias), resultado do mês (entradas − saídas realizadas), a pagar e a receber até o fim do mês (com o atrasado), saldo projetado em 30 dias.
- Alertas: atrasos (com o responsável e o motivo informado ou "ainda não informado"), vencimentos do dia, assinaturas que renovam ou terminam em 30 dias, pagamentos sem comprovante e saldo projetado negativo.
- Contas bancárias com saldo, entradas e saídas; últimos 6 meses realizados; despesas do mês por categoria.
- Bloco **Contas a pagar** e depois bloco **Contas a receber**: em aberto até o fim do mês, atrasado, próximos 30 dias, realizado no mês, próximos vencimentos e últimas operações. Cada item abre o detalhe; os botões abrem a tela específica.

**2. Contas a pagar.** Lista com filtros (situação, categoria, centro de custo, fornecedor, responsável, tipo, mês e busca) e indicadores clicáveis. O padrão mostra **atrasados e o que vence nos próximos 30 dias**. Cada despesa tem: descrição, fornecedor ou parceiro, categoria, centro de custo, responsável, forma de pagamento (boleto, TED ou dinheiro; Pix, cartão e débito automático podem ser ativados), conta de saída, valor, periodicidade, vencimento, fim ou renovação, nº do documento e observação.

- **Pagar (baixa):** data, valor (juros, multa ou desconto), conta, forma e **comprovante** (PDF ou imagem, até 8 MB). O comprovante também pode ser anexado depois; a tela aponta os pagos sem comprovante.
- **Atraso:** no dia seguinte ao vencimento, o responsável e o administrador recebem a notificação (uma vez por ocorrência). O responsável usa **Motivo do atraso**; o motivo fica no histórico e vai para o administrador.
- **Alterar ocorrência:** vencimento ou valor de uma ocorrência em aberto, sempre com o motivo (ex.: "novo boleto emitido em virtude de erro na data").
- **Observações:** cada lançamento tem o histórico de observações, baixas, estornos, alterações e arquivos (boleto, nota fiscal, contrato, comprovante).
- **Estornar** uma baixa (com motivo) e **encerrar/cancelar** o lançamento (as ocorrências em aberto são canceladas; as pagas ficam no histórico).
- Lembrete ao responsável 3 dias antes do vencimento.

**3. Contas a receber.** Mesma estrutura, com **instituição pagadora** (normalmente a administradora), **motivo** (comissão de venda, comissão recorrente, bonificação ou campanha, prêmio por meta, intermediação, venda de carta contemplada, consultoria, outros), responsável e **conta de entrada** (várias contas bancárias).

- **Rateio por competência:** uma nota pontual ou parcelada pode ser distribuída pelos meses a que se refere. Exemplo: nota de R$ 100.000,00 recebida em outubro = outubro R$ 40.000, setembro R$ 30.000, agosto R$ 20.000 e julho R$ 10.000. A soma precisa fechar o total e cada mês aparece uma vez.
- O rateio **não altera o caixa nem os meses já fechados**: entradas e saídas continuam na data do recebimento. Ele alimenta a visão **Por competência**, que mostra as receitas dos últimos 12 meses pelo mês de referência. Sem rateio, a nota entra no mês de emissão (ou do 1º vencimento); recorrentes, no mês de cada vencimento.

**4. Cadastros** (vinculados uma vez e escolhidos nos lançamentos):

- **Categorias de despesa** já cadastradas: Pessoal (salários e pró-labore, comissões de especialistas e parceiros, encargos, profissionais PJ), Estrutura (aluguel e condomínio, energia/água/internet, telefonia, material de escritório, limpeza), Tecnologia (software e assinaturas: CRM, discadora, simulador; equipamentos), Marketing e vendas (tráfego pago Meta e Google Ads, marketing e conteúdo, compra de leads, eventos e brindes), Impostos e financeiro (Simples/ISS, tarifas bancárias, contabilidade, juros e multas), Jurídico e regulatório, Outros.
- **Categorias de receita** já cadastradas: Administradoras (comissão de venda, comissão recorrente, bonificação ou campanha, prêmio por meta), Serviços (intermediação, venda de carta contemplada, consultoria), Outros (reembolsos, rendimentos, outras receitas).
- **Centros de custo:** Comercial, Marketing, Administrativo, Operação e pós-venda, Tecnologia e Diretoria.
- **Parceiros:** fornecedores (pagamos), pagadores (recebemos) ou ambos, com CNPJ/CPF, contato e vínculo opcional com a administradora.
- **Contas bancárias:** banco, agência, conta, Pix, tipo (corrente, poupança, pagamento, investimento, caixa) e saldo inicial com a data. O saldo atual soma as entradas e desconta as saídas registradas a partir dessa data.
- **Formas de pagamento.**

Cadastros são desativados, não apagados, para manter o histórico.

**Permissões.** O módulo é do administrador por padrão e pode ser liberado a outro usuário em Usuários. Quem não tem o módulo, mas é responsável por um lançamento, vê só os próprios lançamentos em Contas a pagar e Contas a receber: dá baixa, anexa comprovante, informa o motivo do atraso e registra observações. Não cria lançamentos nem acessa cadastros ou a visão geral.

**API.** `GET /api/financeiro/visao-geral`, `GET|POST /api/financeiro/cadastros[/:tipo]`, `GET /api/financeiro/lancamentos`, `GET /api/financeiro/competencia`, `POST /api/financeiro/titulos`, `GET|PATCH /api/financeiro/titulos/:id` (+ `/cancelar`, `/observacoes`, `/rateio`, `/arquivos`), `POST /api/financeiro/parcelas/:id/baixa`, `/estorno`, `/atraso` e `PATCH /api/financeiro/parcelas/:id`.

## 18. Entrada de leads, temperatura, transcrição da R1, painel e produto contratado

**Importação de base de leads.** O popup **Novo lead** tem os botões **Baixar modelo Excel** e **Importar base de leads**.

- O modelo (.xlsx) traz as colunas obrigatórias em destaque (Nome; Telefone ou E-mail) e as opcionais (WhatsApp, Telefone 2, Tipo, CPF/CNPJ, Empresa, Cidade, UF, Profissão, Origem, Campanha, Crédito desejado, Observações, E-mail do responsável, ID do lead, Data de recebimento), além da aba **Instruções** com a descrição de cada coluna e as origens aceitas.
- A importação aceita .xlsx ou .csv. Antes de gravar, o CRM lê as colunas (mapeamento automático, ajustável) e **valida cada linha**: nome, telefone ou e-mail e crédito.
- **Duplicados são removidos**: cadastros que já existem (telefone, e-mail, CPF/CNPJ ou ID do lead) e linhas repetidas no arquivo ficam fora; a lista dos removidos aparece na prévia e pode ser baixada em Excel. Só os cadastros novos viram cards no funil.
- O responsável pode ser um usuário ou **a roleta** (distribuição na hora).

**Leads de formulário direto em Tentativa de contato.** Leads com nome e telefone ou e-mail vindos de Meta Ads, Instagram, Facebook, LinkedIn, TikTok, landing page ou site (lista configurável `auto_tentativa_origins`) começam na etapa **Tentativa de contato**, por qualquer entrada (API, importação ou cadastro manual).

**Roleta automática.** Ligada por padrão. Quando um lead entra sem responsável, a roleta distribui **no mesmo momento** e cria a tarefa de primeiro contato. A cada **15 minutos** uma rotina verifica a fila de Prospects e leads e distribui o que tiver ficado sem especialista (ex.: canal sem participante ativo); se ainda sobrar, avisa administradores e líderes.

**Temperatura do negócio.** Calculada a cada alteração da qualificação, em todas as etapas do funil:

| Temperatura | Regra |
|---|---|
| Quente | Prazo curto (até 3 meses), valor do crédito definido e lance ou parcela informados |
| Morno | Objetivo e valor definidos, sem prazo curto ou sem lance/parcela |
| Frio | Só curiosidade: sem valor nem prazo |

Lance informado = recurso próprio para lance, valor do lance, FGTS. A temperatura aparece ao lado do nome nos cartões e na lista do CRM, no título do negócio (com o que falta para esquentar), no painel lateral e na ficha (o campo deixou de ser manual). O cadastro acompanha o negócio aberto mais recente; a probabilidade das propostas usa a temperatura.

**Novos campos da qualificação.** Necessidade: **moradia — morar ou investir** (quando a categoria é imóvel). Estratégia: **quanto tem para lance** e **de onde vem o lance** (reserva, FGTS, reserva e FGTS, venda de um bem), **possui imóvel?** com tipo (apartamento, casa, casa em condomínio, terreno, sala comercial, galpão, rural, outro), valor e **livre de ônus** (só aparece com "possui imóvel = sim"), **paga aluguel?** e valor do aluguel.

**Transcrição da R1.** Na tela do negócio e em **Editar qualificação**, o botão **Anexar transcrição da R1** recebe o arquivo da reunião (.txt, .docx, .xlsx ou .csv). O CRM identifica os campos (pela descrição ou pela chave), mostra o valor lido e o entendido e **preenche só os campos vazios**; a transcrição fica anexada ao negócio. Há um modelo em Excel (Campo, Descrição, Tipo, Opções, Valor) para o futuro agente de IA (ver INTEGRACOES.md, seção 6).

**Valores em reais.** Todos os campos de valor (crédito, parcela, lance, FGTS, imóvel, aluguel, metas, cotas, financeiro) usam o formato R$ 1.234,56.

**Simulador.** Aberto pelo menu **Simulador**, entra no modo simulação: o botão "Gerar proposta (PDF)" fica inativo. Propostas só pela tela Propostas.

**Painel inicial.** O funil de vendas aparece em forma de funil: uma faixa por etapa (Prospect → Negociação e Venda no mês), com a quantidade de cards, o valor (proposta ativa ou crédito desejado), a participação no funil e a contagem quente/morno/frio; Nutrição e Perdidos ficam ao lado. O **ranking do mês** mostra a foto (ou as iniciais) do especialista, o cargo, o número de vendas e o valor vendido.

**Produto contratado.** Campos: **contrato da cota** (nº na administradora), **crédito contratado** e **crédito disponível** (separados), **parcela inicial** (da contratação) e **parcela atual** (ajustada pelo pós-venda nos reajustes), **data da contratação** (a venda), **data da adesão** (alocação na administradora) e **próximo reajuste** (padrão: 12 meses após a adesão). Contemplação: data, tipo (sorteio, lance livre, fixo, **fidelidade**, **retido**, combinação), valor do lance, **crédito disponível na contemplação**, **líquido a pagar** e **escolha do cliente** (faturamento ou venda da carta).

**Administradoras.** Acesso ao portal com endereço, usuário e **senha**. A senha fica cifrada no banco (AES-256-GCM com a chave `CRM_SECRET_KEY` ou o arquivo `<banco>.key`, criado na primeira execução e que deve entrar no backup), não aparece em listagens e só o administrador consegue ver; cada consulta fica na auditoria.


## 19. Calendário 360 e Comunicação (Inbox, Tickets e WhatsApp)

**Cartão do pipeline (padronizado).** Todos os cartões têm os mesmos campos, na mesma ordem: **nome** do lead, **score** do lead (0 a 100), **valor da oportunidade** (maior proposta ativa ou o crédito desejado), **responsável**, **telefone** (WhatsApp ou celular), **área - campanha**, **próxima atividade** (em vermelho quando atrasada). Ficam só dois sinais discretos ao lado do nome: o ícone do WhatsApp (com as não lidas) e as marcas NS (não compareceu) e R (remarcada). A borda esquerda continua indicando o SLA.

**Avisos por WhatsApp para o responsável (Integrações › Avisos por WhatsApp).** Quando chega um **novo lead** para o especialista (cadastro feito por outra pessoa, landing page, API, roleta ou agente de IA) e quando uma **R1 é agendada** na agenda dele (opcionalmente também a R2), o CRM manda um WhatsApp para ele pelo número do WhatsApp Lite escolhido, com modelos editáveis e variáveis ({{nome_lead}}, {{origem}}, {{campanha}}, {{origem_campanha}}, {{telefone_lead}}, {{responsavel}}, {{link_lead}}, {{data_reuniao}}, {{horario_reuniao}}, {{link_reuniao}}, {{tipo_reuniao}}). Padrão: não avisa quando o próprio responsável fez a ação. O WhatsApp de cada pessoa vem de Meu perfil (WhatsApp comercial ou telefone); quem não tem aparece na tela. Os avisos entram numa fila e saem logo depois da ação (e pela rotina, que tenta de novo as falhas até 3 vezes). Botão **Enviar teste para mim** e a lista dos últimos avisos com a situação de cada um.

**Calendário (Operacional).** Visão somente leitura, por dia, semana, mês ou período, de tudo o que a pessoa tem para fazer e do que já fez: R1 e R2 (com no-show e presença confirmada), one-on-ones, tarefas (pendentes, atrasadas e concluídas) e as atividades registradas (ligações, WhatsApp, e-mail, direct, conversas e notas). Filtros por tipo, com contadores. O especialista vê o próprio calendário; o líder escolhe uma pessoa da equipe ou a equipe inteira; o administrador, qualquer pessoa, um time ou a empresa. O calendário não cria nada: as reuniões nascem no Pipeline e em Agendas e tarefas, e os one-on-ones em Gestão do time.

**One-on-one (Gestão do time).** O líder (ou o administrador) marca o one-on-one com alguém da equipe, com início, término, pauta e link opcional. Vira uma tarefa do tipo "One-on-one" do liderado e aparece no calendário dos dois.

**Inbox.** Chat interno entre colaboradores: conversa direta (uma por par de pessoas) ou grupo (quem cria inclui, retira e renomeia; qualquer participante pode sair). Mensagens de até 4.000 caracteres, anexos de até 15 MB, separação por dia, atualização automática e contador de não lidas no menu. Só os participantes leem a conversa e os anexos.

**Tickets.** Chamado interno com título, descrição, responsável, categoria (marketing, comercial, operacional, financeiro, TI, RH, jurídico, outro), prioridade, prazo e anexos. Fluxo: **aberto → em andamento → devolvido** (o responsável pede o que falta, com motivo) **→ respondido → concluído** (com a entrega e anexos); o solicitante pode reabrir um concluído ou cancelar; o responsável ou o administrador transfere. Cada passo fica no andamento do ticket e avisa a outra parte no sino. Caixas: "Para mim", "Abertos por mim" e "Todos" (administrador) ou "Do meu time" (líder). Prazo vencido aparece em vermelho.

**WhatsApp da empresa.** Conversas com clientes pelo número oficial (API do WhatsApp Business), ligadas ao cadastro pelo telefone e ao responsável pelo cliente; cada mensagem entra no histórico do lead. Texto livre até 24 horas depois da última mensagem do cliente; fora disso, a conversa recomeça com um modelo aprovado. Conversas de números sem cadastro podem ser vinculadas ou virar lead. Detalhes técnicos em `docs/INTEGRACOES.md`, seção 10.

## 20. Painel do lead v4, regras de passagem, funil de perdidos, produtos, diagnóstico, IA Vero e ferramentas por área

**Painel do lead (à direita, uma coluna).** Topo enxuto: nome, PF/PJ, temperatura, área, score e SLA; a etapa aparece como etiqueta (a troca de etapa é feita só no pipeline, arrastando o cartão); botões **Ganho** (verde) e **Perdido** (vermelho) em destaque; o telefone do cliente (clique copia o número), **WhatsApp da empresa** (abre a conversa no WhatsApp interno do CRM) e **Abrir cadastro completo**. Abas em carrossel: **IA Vero**, Detalhes, Atividades, Qualificação, Agendas, Produtos, Diagnóstico, Tarefas, Notas, Propostas e Histórico.
- **Detalhes:** datas do lead — ingresso no CRM e primeiro contato (registradas pelo sistema, não editáveis), **prazo para agendar a R1** (3 dias depois do primeiro contato: em dia, vence hoje ou vencido; "R1 agendada" quando já há R1) e **previsão de fechamento** (editável).
- **Atividades:** bloco em destaque "Registrar atividade" com Telefone, WhatsApp, E-mail, Direct, LinkedIn e Contato (outros tipos); escolhe o sentido (fiz o contato / o cliente fez contato), a observação, a próxima ação e o retorno. No topo, o total de atividades por canal (clique filtra a lista).
- **Agendas:** contadores de reuniões (agendadas, realizadas, remarcadas e no-show), os blocos da R1 e da R2 (Concluir, Não compareceu, Remarcar, confirmar presença) e o histórico de agendas.
- **Qualificação:** os blocos da qualificação e o botão **Concluir qualificação**.

**Regras de passagem do pipeline.**
| Passagem | Regra |
| --- | --- |
| Prospect → Lead | livre |
| Lead → Tentativa de contato | ao menos uma tentativa de contato registrada (telefone, WhatsApp, e-mail, direct ou LinkedIn). Arrastando, abre o pop-up para escolher o canal e registrar; registrar a atividade pelo painel já leva o lead para Tentativa (o Prospect também vai direto). |
| Tentativa → Qualificação | qualificação com ao menos um campo preenchido e **concluída** ("Concluir qualificação"); arrastando, abre o formulário da qualificação. |
| Qualificação → R1 | só com a R1 agendada (o pop-up de agendamento abre ao arrastar ou no Ganho); sem agenda possível, o lead é dado como perdido com o motivo (MP). |
| R1 → R2 | R1 realizada e R2 agendada. |
| R2 → Negociação | proposta gerada (consórcio, seguros, planejamento financeiro ou investimentos) — ela aparece em Propostas. Gerar a proposta com a R2 em andamento leva o negócio para Negociação; concluir a R2 sem proposta mantém em R2 com o aviso. |
O **Ganho** antes da hora pede, no mesmo pop-up, o canal do contato (quando ainda não há tentativa registrada) e os campos da qualificação (quando não foi concluída). O administrador pode forçar uma passagem com justificativa (auditada).

**Propostas por área.** Consórcio (pelo simulador ou registro com administradora e plano) ou seguros, planejamento financeiro e investimentos (descrição, valor, validade, link e observações). A área aparece na lista de Propostas e no painel.

**Pipeline de perdidos (líder e administrador).** Botão "Perdidos" no Pipeline: espelho do funil comercial (sem Venda) com os leads perdidos na etapa em que estavam, o total por etapa e os motivos (MP) mais frequentes em cada coluna e no período (filtros de responsável, área, origem, categoria e período).

**Produtos (cross-sell e up-sell).** Quatro áreas, cada uma com as oportunidades: **Consórcio** (imóvel, veículo, pesados, serviços), **Planejamento financeiro** (fluxo de caixa, gestão de dívidas, sucessório/tributário, aposentadoria), **Seguros** (vida/família, automóvel/frota, residencial/empresarial, saúde) e **Investimentos** (reserva de emergência, migração de carteira, aporte único, previdência; com o volume estimado de captação em faixas). Cada item tem descrição, valor, observação e situação (potencial, em andamento, convertido, descartado); o topo soma o potencial mapeado por área.

**Diagnóstico financeiro.** Aba do lead e Ferramentas › Planejamento financeiro (escolhendo o cliente). "Realizar diagnóstico financeiro" abre a ferramenta da Vero Planejamento numa nova guia, já com nome, e-mail, telefone, nascimento e profissão do cliente e com o especialista como consultor; tudo o que é preenchido volta ao CRM automaticamente (abre de qualquer computador). A aba mostra a situação (em andamento ou concluído — a coleta finalizada conclui), objetivos, plano de ação e contagens, e o link "Abrir diagnóstico completo". A Estrela Vero e a matriz de oportunidades entram no resumo quando a ferramenta passar a enviar esses números.

**IA Vero (aba antes de Detalhes).** Assistente comercial interno: resumo do lead, próximo passo por etapa, alertas (SLA, prazo da R1, no-show, proposta sem resposta), canal e horário recomendados (histórico do lead, oposição a contato e taxa de resposta da equipe), checklist BANT com a pergunta para cada item faltante, perguntas SPIN por etapa, objeções no WhatsApp com resposta pronta (copiar ou enviar pelo WhatsApp da empresa), mensagens prontas, oportunidades de cross-sell, score e como subir. Chat com perguntas pré-prontas ("Como seguir o próximo follow-up?", "Qual canal tentar?", "Objeção: está caro"...). A IA cresce com a **Base da IA Vero** (Ferramentas: objeções, perguntas, dicas e mensagens cadastradas pela liderança) e com as avaliações 👍/👎 da equipe. Opcional: IA generativa (Claude) nas perguntas livres — ver `docs/INTEGRACOES.md`, seção 11.

**Ferramentas por área.** Consórcio: só o **Simulador de consórcio** da Vero (escolhendo o cliente, abre numa nova guia com nome, telefone e e-mail dele preenchidos depois da senha da equipe; também por "Gerar simulação" na aba Propostas do lead e pelo botão do painel lateral). Planejamento financeiro: só o **Diagnóstico financeiro** (escolhendo o cliente, abre ligado ao lead). Seguros e Investimentos (em breve) e Geral (Base da IA Vero, kit do especialista, manual da marca, importar leads, LPs e rastreio). Simulador de propostas e modelos da R1 saíram desta tela (o modelo da R1 continua no agendamento e no Pipeline). Arquivos gerados por `node scripts/build-tools.js --diag <arquivo> --sim <arquivo>`.

## 21. Design responsivo, filtros do pipeline e painel do lead v5

**Design responsivo.** A fonte base acompanha a largura da tela (cerca de 14,5px em notebooks de 1280–1440px, 16px em Full HD e 18px em 2560px), e textos, espaçamentos, colunas do pipeline e o painel do lead crescem ou encolhem juntos. O conteúdo aproveita monitores grandes (sem a largura fixa de 1400px), os indicadores do painel inicial ficam em 6 colunas a partir de 1200px e em 3 em tablets, tabelas largas rolam dentro do cartão e os pop-ups se ajustam à tela. Sem escolha salva, o menu lateral fica recolhido em telas de 761 a 1279px (notebooks menores e tablets na horizontal); recolher/expandir salva a escolha. No celular, o menu abre pelo botão, o painel do lead ocupa a tela e as colunas do pipeline rolam na horizontal. Telas conferidas em 1280×720, 1366×768, 1536×864, 1920×1080, 2560×1440, 1024×768, 768×1024 e 390×844, sem rolagem horizontal da página.

**Pipeline — filtros.** Uma linha só: busca, ordenação (com o sentido), botão **Filtros** (com o número de filtros ativos), arquivados e mover em massa. O botão abre o painel com: responsável (líder e administrador), área, origem, etapa, próxima ação, prioridade, data de criação (de/até), valor (mínimo/máximo — valor da maior proposta ativa ou o crédito desejado) e fechadas nos últimos dias. Os filtros ativos aparecem como etiquetas removíveis abaixo da barra; "Limpar filtros" zera tudo. Valem para o kanban e a lista.

**Painel do lead v5.**
- **Topo:** nome com o ícone de cadastro ao lado (abre o cadastro completo), etiquetas (relação, temperatura, área, score, SLA) e uma linha com o telefone (clique copia), WhatsApp da empresa e os botões **Ganho** e **Perdido** (só texto, verde e vermelho). A linha de etapa/dias/responsável saiu.
- **IA Vero:** subabas **Chat**, **Análise** e **Resumo**. O chat abre numa "Nova conversa" com o orbe animado da IA, os atalhos **Objeções**, **Próximo passo**, **O que foi combinado** e **Mensagem pronta**, o campo "Pergunte algo sobre esta negociação…" (Enter envia, Shift+Enter quebra a linha), o número de **fontes** consultadas (cadastro, negócio, atividades, qualificação, reuniões, propostas, produtos, diagnóstico e base da IA) e o **histórico** de conversas anteriores. Análise reúne próximo passo, alertas, canal, BANT, score, oportunidades, SPIN, objeções e mensagens; Resumo conta quem é o lead, em que pé está, o que foi combinado, o que está em aberto e as oportunidades.
- **Detalhes:** bloco **Dados** (ID, nome completo, telefone, e-mail, origem/campanha, responsável, score e empresa para PJ) e bloco **Negociação** (área, valor da oportunidade editável em R$, objetivo, categoria, prioridade e próxima ação), com data de cadastro, data do primeiro contato e prazo da cadência travados e a previsão de fechamento editável.
- **Atividades:** registro por Telefone, WhatsApp, E-mail, Direct e LinkedIn (o botão "Contato" saiu) e o histórico com canal, tipo/resultado, data e hora e quem registrou.
- **Agendas:** contadores Agendadas, Realizadas, Remarcadas e No-show; blocos R1 e R2 com os botões prontos. A R1 mostra a situação (agendada, concluída ou não participou); a **R2 fica bloqueada até a R1 ser agendada e concluída** (também conferido no servidor).
- **Produtos:** "Potencial mapeado" com o valor em R$ e, por área (Consórcio, Planejamento, Seguros, Investimentos), o nome em cima, "Potencial mapeado" discreto e o valor em destaque.
- **Arquivos (nova):** anexar extratos, apólices, carteira de investimentos/administrada, declaração de IR, contratos de outras instituições e outros, com tipo, descrição, objetivo, observações e vínculo ao negócio; baixar, editar e remover (quem anexou, líder ou administrador). Até 8 MB por arquivo.

## 22. Painel inicial 360, recomendações, propostas com link rastreável, BI do time e menu Consórcios

**Painel inicial 360.** Um botão único de filtro (**Dia, Semana, Quinzena, Mês ou Data específica**; o líder e o administrador também escolhem de quem é a visão). Topo: **Leads recebidos (24 horas)** (e no período), **Taxa de conversão** (negócios ganhos ÷ leads recebidos no período), **Tempo médio de resposta** (hh:mm:ss, do lead recebido ao primeiro contato), **Propostas em andamento**, **Vendas no mês/período (R$)**, **Taxa de conversão de propostas** (aceitas ÷ decididas no período) e **Agendas de hoje** (reuniões, tarefas e atrasadas). Abaixo: **Ganhos e perdidos dos últimos 7 dias** (barras verdes e vermelhas por dia), **Calendário de 5 dias** (reuniões primeiro, depois tarefas), **Pipeline horizontal** com o cenário geral (leads, R$ em oportunidade, temperatura, vendas no mês) e, por etapa, leads, R$ e **TMA em horas** (tempo médio que os negócios ficam na etapa: saídas dos últimos 90 dias ou, sem saídas, a idade média dos cards); por fim **Ranking da squad**, **Meta do mês** e **Insights da Vero IA** (ações do dia e leitura dos números, com Regenerar e Copiar).

**Recomendações (aba do painel do lead).** Ordem das abas: IA Vero, Detalhes, Atividades, Tarefas, Qualificação, Diagnóstico, Agendas, Produtos, Propostas, Notas, Arquivos, **Recomendações**, Histórico. A aba mostra 5 linhas (pode adicionar até 30) com nome, telefone, WhatsApp, e-mail e quem recomendou, salvando sozinha. As indicações registradas no **diagnóstico financeiro** entram automaticamente, com "quem recomendou" = o cliente (as apagadas não voltam). O **+** abre o cadastro de novo lead com o quadro "Indicado por" e o comentário da indicação; ao salvar, o lead entra no pipeline do usuário, a tela vai para o **kanban** (o cartão traz a etiqueta **Indicação**), o responsável recebe o aviso e a linha da recomendação fica **verde** com o código do lead.

**Propostas.** Todas as propostas em um lugar: consórcio (simulador ou registro), **carta contemplada** (crédito, entrada/ágio, parcelas restantes e administradora), **planejamento financeiro** (gerada sozinha quando o diagnóstico é concluído e precificado — valor à vista no Pix/boleto e no cartão), seguros e investimentos.
- **Régua de follow-up (ciclo de 14 dias):** Dia 0 (envio), Dia 2 (dúvidas, objeções e nova reunião), Dia 5 (relacionamento), Dia 7 (ajuste e interesse) e Dia 14 (encerramento do ciclo, prioridade alta) — dias corridos; sábado e domingo passam para segunda. O Dia 0 é no próprio dia (17h30) se enviada até as 16h. Cada passo tem roteiro e modelo de mensagem do WhatsApp. Tarefas de réguas antigas (Dia 9 e Dia 21) aparecem nas colunas Dia 7 e Dia 14.
- **Kanban** por próximo passo da régua: Gerada, Dia 0, Dia 2, Dia 5, Dia 7, Dia 14, Aceitas e Recusadas. **Lista** com ID da proposta, cliente, área/categoria, valor, status, usuário, data e hora de geração, régua (dias feitos, próximo e atrasados), status do link, tempo na proposta, quantidade de acessos e opções.
- **Link da proposta (rastreável):** página on-line no **mesmo modelo do PDF** (tom branco: cabeçalho com data e hora de emissão, indicadores, características do plano, formas de contemplação, panorama de alavancagem e simulação de aquisição, vindos do resumo que o simulador envia com o PDF; sem o resumo, as condições cadastradas), seguida de **Como funciona a contratação** (1 Pré-venda, 2 Adesão, 3 Contratação, 4 Suporte), do aviso **Importante** e do bloco de ações do cliente: campo de texto, **Tirar dúvidas** (amarelo) e **Avançar** (verde). Endereço: `/proposta/<código>` no CRM ou, configurado, no site da Vero (`https://veroconsorciosbr.com.br/proposta/<código>`, sem "crm."). O CRM registra cada abertura (data e hora), o tempo com a página visível, até onde rolou e as seções vistas. Status: **Aguardando**, **Lido** e **Avançar**. A visualização da equipe ("Ver como o cliente") não conta como acesso. O link pode ser trocado (o anterior deixa de abrir). A página mostra só o primeiro nome do cliente (sem CPF, contato ou endereço) e não é indexada.
- **Tirar dúvidas:** a dúvida vai para o histórico do lead, vira tarefa de retorno (prioridade alta, 30 minutos) e chega como notificação no CRM e no WhatsApp do especialista (Avisos por WhatsApp). Até 5 dúvidas por hora por proposta. Na tela: indicador **Com dúvida**, filtro e etiqueta no cartão; o diálogo do link lista as dúvidas.
- **Avançar = aceite:** a proposta passa a **aceita** (canal "Link da proposta (botão Avançar)"), a régua encerra, a pré-venda abre com o link da ficha cadastral e o cliente é levado direto para ela (ele mesmo preenche os dados do termo de adesão). O especialista recebe aviso no CRM e no WhatsApp (proposta, cliente, valor e categoria). Se o aceite automático não fechar (ex.: cadastro sem celular), fica a tarefa "Cliente quer avançar".
- **Proteção do link do cliente:** impressão (a página impressa sai só com o aviso), Ctrl+P, Ctrl+S, Ctrl+U, botão direito, copiar e arrastar ficam bloqueados; o texto da dúvida continua editável. O menu do próprio navegador não tem como ser bloqueado por completo; o link segue sendo o único lugar com a proposta atualizada.
- **Opções:** Link da proposta (copiar, ver como o cliente, acessos, dúvidas e PDFs), **Gerar PDF** (o PDF do simulador ou a versão on-line pronta para imprimir/salvar em PDF) e **Modelo de mensagem (WhatsApp)** do passo da régua, com o link, abrindo o WhatsApp Web — e, na primeira mensagem, marcando a proposta como enviada (inicia a régua).
- **PDF no histórico:** cada PDF gerado (simulador de propostas, Simulador Vero de Ferramentas, versão para imprimir) ou baixado (anexo da proposta) entra no histórico do lead e da proposta, com quem, quando e por onde — controle de PDFs enviados por fora.
- **Simulador Vero (Ferramentas):** ao gerar o PDF no simulador aberto para um cliente, a ponte do CRM manda o PDF e o resumo da proposta; a proposta entra em Propostas (rascunho do negócio aberto; gerar de novo antes do envio atualiza a mesma), com crédito, parcela, prazo, taxas, administradora e categoria lidos do resumo e o PDF anexado. O simulador mostra "Abrir em Propostas no CRM".
- **PDF do simulador de propostas** no tom branco do modelo original da proposta, com "Emitido em <data> às <hora>" e o aviso "Importante".

**BI do time** (Gestão do time › BI do time; só líder e administrador). Filtros: período (dia, semana, quinzena, mês vigente ou data específica/intervalo), time, colaborador da squad e área. Indicadores com a comparação contra o período anterior de mesmo tamanho: pipeline geral (qtd) e valor em pipeline, leads recebidos e movimentados, taxa de agendamento, no-show, realização de R1 e R2, TMR, TMA e TME (hh:mm:ss), ligações realizadas, tarefas criadas, concluídas e em atraso, win rate, ciclo médio de vendas, receita gerada e ticket médio; **funil de conversão por etapa** (dos negócios criados no período: quantos chegaram a cada etapa, % da etapa anterior, % do topo e tempo médio), **motivos de perda (MP)**, ranking por colaborador e **Insights da Vero IA** (Regenerar e Copiar). As definições ficam em "Como cada indicador é calculado", na própria tela.

**Menu lateral.** Novo bloco **Consórcios** com Administradoras e Planos (saíram de Administração).

## 23. Diagnóstico pelo lead, cadastro em blocos, triagem, tarefas de aproximação, menu e validações do BI

**Diagnóstico financeiro.** É gerado só pelo painel do lead (aba **Diagnóstico**). No menu **Ferramentas › Diagnóstico financeiro**, o especialista escolhe o cliente e o painel dele abre na aba Diagnóstico; aberta fora do CRM (sem `?crm`), a ferramenta mostra a trava "gere pelo painel do lead". Dentro da ferramenta ficam escondidos Novo cliente, Carregar exemplo, Importar e Exportar backup. Não há botão para refazer: o lead tem um diagnóstico, que pode ser continuado. Concluído, o painel mostra o **resumo**: **Nota Vero** e **Estrela Vero** (8 pilares com a nota de cada um), **Bússola Financeira** (Norte, nota e dimensões) e **Matriz de Oportunidade** (até 12 oportunidades com área, produto, prioridade, prazo e potencial). O responsável recebe o aviso da conclusão.

**Proposta do planejamento pelo diagnóstico.** Botão **Gerar proposta** no resumo, com dois modelos: **Modelo de implementação** (o especialista implementa o plano com o cliente) e **Plataforma Exclusiva** (acompanhamento contínuo na plataforma da Vero). O valor vem da precificação do diagnóstico e pode ser ajustado (à vista e cartão recalculam). Cada modelo é uma proposta; gerar de novo antes do envio atualiza a mesma; depois de enviada, só uma nova versão. A página do cliente mostra o modelo, o resumo e as entregas. *As descrições e entregas dos dois modelos são textos iniciais para a Vero validar.*

**Novo lead em blocos.** **Dados** (nome completo ou empresa, telefone principal, telefone secundário, WhatsApp, e-mail), **Origem** (origem do lead, campanha/ação, CPF/CNPJ e CEP opcionais), **Área** (área de interesse, responsável = usuário que cadastra, sem troca, e tipo Prospect ou Lead) e **Geral** (observações). Telefone, WhatsApp, e-mail ou CPF/CNPJ já existentes na base geram **só um alerta** (ao sair do campo e no aviso após salvar): o cadastro é salvo assim mesmo. CNPJ (14 dígitos) cadastra como PJ. O CEP vira o endereço principal (completado depois).

**Painel do lead.**
- **Atividades:** sem os botões "cliente fez contato / recebi o contato". Ao registrar, o **resultado** muda conforme o canal (ligação: atendeu, não atendeu, caixa postal…; mensagem, e-mail e direct: respondeu, visualizou, sem resposta…) e a **próxima ação** é uma lista (nova tentativa, ligar, WhatsApp, e-mail, retorno, agendar R1, enviar material, follow-up) com data e hora. Sem contato, a sugestão é "Nova tentativa".
- **Tarefas:** sempre da mais recente para a mais antiga. A tarefa criada pela próxima ação de uma atividade é de **aproximação** (etiqueta): não pode ser cancelada, só concluída — e concluir abre o mesmo registro (o que foi feito, resultado e próxima ação). Sem contato, a nova próxima ação cria outra tarefa, até conseguir o contato e dar o ganho.
- **Qualificação:** em cima, a **Triagem** com 6 perguntas — Interesse (sim/não), Existe dor/necessidade?, Impacto (prazo), É o decisor?, Faixa de investimento e Faixa de renda. Com as 6 respostas e interesse "sim", o lead vai para Qualificação e a **R1 é liberada** (agendar a R1 sem triagem é bloqueado; a tela de agendamento também mostra as 6 perguntas). A qualificação detalhada abaixo é opcional. Negócios que já tinham R1 ou qualificação concluída antes desta versão seguem sem exigir a triagem.
- **Agendas:** a data da reunião em destaque; **Concluir** ocupando a linha; abaixo **Remarcar** e **Não compareceu**; abaixo o texto **Confirmar presença**. Sem o botão Modelo da R1 (continua em Ferramentas).
- **Propostas:** **Gerar proposta** mostra 4 ícones na ordem Consórcio, Planejamento, Seguros e Investimentos. Consórcio sempre habilitado (abre o simulador com o nome e o contato do cliente; carta contemplada pelo link abaixo); Planejamento habilitado quando o diagnóstico do lead está concluído; Seguros e Investimentos desabilitados.
- **Recomendações:** só nome, telefone, WhatsApp e e-mail; quem indicou é o próprio lead do painel (o **+** cadastra a indicação dele).

**Opções da proposta.** Link da proposta, Gerar PDF e Mensagem do WhatsApp ficam num único botão **Opções**, que abre o menu (kanban, lista, detalhe e painel do lead).

**Menu lateral.**
- **Ferramentas e Treinamentos:** só os itens **Ferramentas** (por área: simuladores, diagnóstico financeiro, modelo da R1, Base da IA Vero, kit do especialista, manual da marca e importação) e **Treinamentos** (abas Materiais, Integração e, para o administrador, Acompanhamento da equipe).
- **Gestão do time:** só **Organograma**, **Dashboard**, **BI** e **Distribuição de leads** (as mesmas abas no topo das quatro telas). One-on-ones viraram um botão no Organograma.

**Validações dos indicadores (BI e painel inicial).**
| Indicador | Definição |
|---|---|
| Taxa de conversão | negócios ganhos no período ÷ leads recebidos no período |
| TMA | tempo médio que os negócios ficam em cada etapa (saídas de etapas abertas no período), em horas; no funil, o TMA de cada etapa |
| Receita gerada | crédito vendido (vendas não canceladas) + valor de planejamento vendido (propostas de planejamento aceitas); ticket = receita ÷ vendas |
| Taxa de agendamento | R1 agendadas ÷ leads recebidos no período |
| No-show | separado: **R1** (R1 com no-show ÷ R1 realizadas + no-show) e **R2** (idem) — também no Dashboard |
| TME | tempo médio que os leads em andamento estão **sem nenhuma atividade registrada** (desde a última atividade de contato ou, sem atividade, desde a atribuição), medido no fim do período, em horas |
| Leads movimentados | negócios que mudaram de etapa no período |
| Win rate | ganhos ÷ (ganhos + perdidos) fechados no período |

A duração média das ligações (o antigo "TMA de atendimento") continua no BI com esse nome.

## 24. LPs (consórcio e planejamento) ligadas ao CRM e rastreio de campanhas (UTM)

**LPs.** A **LP Consórcios** é a LP geral (o `index.html` da hospedagem) e a **LP Planejamento** fica em `lp-planejamento.html`. Cada envio de formulário entra no CRM na hora: o cadastro com origem **LP (landing page)**, o negócio em **Tentativa de contato** com a **área** do formulário (consórcio — simulador ou Mecanismo de Alavancagem — ou planejamento financeiro) e a roleta distribui o lead. Tudo o que a pessoa preencheu (simulação, crédito, parcela e prazo; ou objetivo, prazo, renda familiar e se consegue guardar; preferência e horário de contato; aceites) fica nas **observações do cadastro** e na nota **Formulário da LP**, a primeira da aba Notas do painel do lead, junto com a campanha (UTM), o primeiro contato com a Vero e a página. Telefone ou e-mail já cadastrado não duplica: entra a nova origem e o negócio da área é completado ou aberto (ex.: cliente de planejamento que simula consórcio ganha um segundo negócio, de consórcio).

**LPs futuras** (seguros, investimentos e temas específicos) usam o mesmo envio, com a área e as respostas livres; o CRM registra todas as respostas, mesmo as que não conhece.

**Rastreio (UTM).** Um script único (`vero-rastreio.js`), embutido nas LPs, guarda por 90 dias o primeiro e o último toque (UTMs, gclid/fbclid e outros identificadores de clique, página e site de origem) e identifica o canal quando não há UTM. Assim, quem clica num anúncio e volta dias depois direto pela LP continua atribuído ao anúncio. **Ferramentas › LPs e rastreio** (líder e administrador): LPs cadastradas (o administrador inclui as novas), gerador de links no **padrão de UTM da Vero** (`utm_campaign = área_tema_aaaa-mm`, fontes e mídias padronizadas), desempenho por LP, formulário, área, fonte, mídia, campanha ou criativo (entradas, cadastros, com R1, ganhos e conversão) e o botão **Baixar** a LP já configurada com o endereço do CRM.

## 25. Tela Consórcios: planos em blocos, filtros, listas de seleção, administradora e simulador

**Cadastro do plano em blocos.** O formulário e a ficha do plano (botão **Ver**, para todo o time) seguem os blocos:

| Bloco | Campos |
|---|---|
| Administradora | Administradora, nome, código, grupo, tipo de pessoa (PF, PJ ou ambas), ativo, comitê (sim/não), grupo novo (em formação) ou em andamento, dia da assembleia e limite de subida (em branco = padrão da administradora) |
| Características | Segmento, taxa administrativa, fundo de reserva, prazo, outros prazos, seguro prestamista (% a.m.; em branco = sem seguro), adesão (%) e diluição (meses), índice de reajuste e % ao ano |
| Modalidade de parcelas | Modalidades aceitas (Integral, Redutor 50%, Redutor 25% e as que forem cadastradas na lista), redutor de exceção (ex.: 30%) e se o redutor incide só no crédito ou no crédito + taxas |
| Lances | Lance embutido (% máximo), lance fixo (%), lance fidelidade (% de embutido e a partir de qual mês) e base do lance (crédito ou crédito + taxas) |
| Crédito | Crédito mínimo, máximo e incremento |
| Observações | Campo livre; comissão específica do plano (opcional, recolhida) |

Regras: tipo de pessoa padrão "ambas"; um plano só PF (ou só PJ) não aceita proposta para cliente do outro tipo. Lance fidelidade exige o % e o mês (dentro do prazo). Reajuste **pré-fixado** exige o % ao ano; nos demais índices o % é a estimativa usada na projeção.

**Reajuste (modelo e %).** A lista **Índices de reajuste** traz os modelos (INCC, IPCA, IGP-M, INPC, Pré-fixado, variação do preço do bem, outro) e aceita exceções da administradora. Planos antigos com "pré-fixado 5%" ou "6%" passaram a "Pré-fixado" com 5% ou 6% ao ano.

**Lista de planos.** Colunas: Código, Plano (com selos de comitê e de tipo de pessoa), Situação, Segmento, Novo (sim/não), TA (%), FR (%), Prazo, Reajuste, Adesão (sim/não), R$ mínimo e R$ máximo. Filtros: busca (plano, código, grupo ou administradora), administradora, segmento, novo ou em andamento, situação, comitê e faixa de crédito (de/até: planos cuja faixa cruza o intervalo). Ordenação por código, plano, administradora, crédito mínimo e máximo, taxa, fundo de reserva, prazo, novo/andamento, situação ou comitê, crescente ou decrescente.

**Listas de seleção** (abaixo da lista de planos; o administrador acrescenta outras quando precisar). As opções antigas ficam inativas e continuam valendo nos registros já feitos:

- Segmentos de crédito: Imóvel, Veículo, Serviços;
- Estratégias: Aquisição, Alavancagem patrimonial, Alavancagem financeira, Investimento;
- Modalidades de parcela: Integral, Redutor 50%, Redutor 25% (o % no nome, como "Redutor 30%", ensina o redutor ao simulador; "Integral" não pode ser desativada);
- Tipos de contemplação: Sorteio, Lance embutido, Lance fixo, Lance livre, Lance fidelidade, Lance retido/troca.

**Administradora.** Dia padrão da assembleia e limite de subida (ex.: assembleia dia 21, subida até o dia 15), base da futura régua de ações; cada plano pode ter os seus. A ficha do plano mostra as próximas datas. Botão **Documentos**: anexa contrato, termos, e-mails (.eml/.msg) e comunicados de remuneração (até 8 MB cada), com tipo, título e observação; baixar e remover ficam na auditoria; só o administrador acessa.

**Simulador com todos os dados do plano.** No simulador do CRM (Gerar proposta e menu Simulador), o especialista escolhe a administradora e o plano; o simulador preenche e trava taxa de administração, fundo de reserva, seguro, adesão, índice (pré-fixado com a taxa do plano), base do lance e base do redutor, mostra só as modalidades do plano (com o redutor de exceção), liga ou desliga o lance embutido, o fixo e a fidelidade conforme o plano e confere a faixa e o incremento do crédito (o motivo aparece embaixo do campo). O especialista informa o **crédito** e a **estratégia** (lista do CRM, obrigatória para gerar a proposta). A proposta volta ao CRM com o plano, a modalidade da lista (Redutor 50%/25% ou parcela reduzida com o %), a estratégia e o reajuste. O plano **Outros** libera todos os campos. O Simulador Vero v1 (Ferramentas) é um arquivo protegido por senha e não recebe os planos.

## 26. Tela Pós-venda: topo, régua de onboarding, NPS por pilares, estratégia por cota, inadimplência e indicações

**Topo da tela.** Cinco indicadores clicáveis, cada um abre a sua aba: **Funil** (clientes em andamento, com etapa atrasada e com a régua concluída), **NPS** (NPS de 12 meses, score dos pilares, alertas sem tratativa e pesquisas a enviar), **Estratégia de lance** (cotas com estratégia, sem estratégia e com recibo), **Inadimplência** (cotas em atraso e valor, vencimentos em 7 dias, baixas aguardando a 2ª validação e adimplência da competência) e **Indicações** (recebidas, clientes aptos, links aguardando e respostas). O especialista vê os seus clientes e os que tem como responsável pós-venda; o líder e o administrador veem o time e filtram por responsável.

**Régua de onboarding (aba Funil).** Kanban por etapa, a partir da confirmação da venda (prazos em Configurações › Geral):

| Etapa | Prazo | O que é |
|---|---|---|
| Onboarding (kit) | D+1 | Agenda do onboarding e kit de boas-vindas |
| Acessos | D+5 | Acesso à cota (aplicativo) e onboarding |
| Estratégia | D+10 | Estratégia de contemplação e preferência de contato |
| Satisfação | D+45 | Pesquisa de satisfação (1ª da régua) |
| Indicações | D+50 | Conhecimento do ecossistema e coleta de indicações |
| Relacionamento | D+60 | Cadência de relacionamento, lances e suporte |

Cada coluna mostra o prazo, a descrição e quantos estão atrasados; o cartão traz as vendas, a próxima etapa e o botão **Linha do tempo**. A visão **Lista** continua disponível, com a troca do responsável pós-venda.

**Estratégia de contemplação por cota (aba Estratégia de lance).** Uma linha por cota: administradora e segmento, grupo, cota e código, crédito, cliente e responsável, se vai ofertar lance, FGTS, tipo de lance (embutido, fixo, livre, fidelidade ou retido/troca) com o % do crédito (livre e fixo), % de embutido, recibo, observação e o último registro. **Cadastrar/Novo registro** abre o formulário com a identificação da cota e aceita o recibo (PDF ou imagem, até 8 MB). Cada registro entra no histórico numerado (1, 2, 3…) com quem registrou, data, hora e o recibo. Filtros: busca, situação, tipo de lance, FGTS e responsável.

**NPS por pilares (aba NPS).** A pesquisa (`#/nps/<token>`) tem a nota de 0 a 10 e sete pilares de 1 a 5, todos obrigatórios:

| Pilar | Peso | Meta | Responsável | Ação quando fica abaixo |
|---|---|---|---|---|
| Empresa & Marca | 15% | 4,2 | Liderança / Marca | Ticket de reputação e revisão da comunicação |
| Processo (Jornada & CRM) | 15% | 4,2 | Ops / Pós-venda | Auditar o SLA de handoff e os gargalos no CRM |
| Venda (R1 / Proposta) | 15% | 4,3 | Comercial / Gestão | Revisar a gravação e a proposta com o closer |
| Especialista & Atendimento | 15% | 4,4 | Coordenação do pós-venda | Coaching individual e plano de retorno |
| Clareza & Transparência | 15% | 4,5 | Pós-venda / Compliance | Reunião de alinhamento de regras (obrigatória) |
| Onboarding | 10% | 4,3 | Onboarding | Checklist de ativação e contato em 24 h |
| Estratégia de Cota | 15% | 4,2 | Especialista de cota | Reunião de reavaliação estratégica |

Perguntas abertas por condição: "o que faltou" aparece com nota até 8 ou algum pilar até 3; "o que funcionou melhor" com nota 9 ou mais ou algum pilar 4 ou mais; "o que mudaria" sempre (opcional). O **score dos pilares** é a média ponderada × 20 (0 a 100%). **Alerta** quando a nota é de detrator (0 a 6) ou algum pilar fica em 3 ou menos: tarefa de tratativa para o responsável e e-mail (texto e HTML) para os e-mails da direção configurados, os administradores ativos e o líder do time do especialista; o especialista não recebe o e-mail. A aba mostra os KPIs, as barras de cada pilar contra a meta, os alertas (registrar tratativa ou enviar pesquisa), os motivos, o **KPI por especialista** e o histórico com as respostas, a situação do e-mail e a tratativa com o **retorno dado ao cliente**. A 1ª pesquisa sai na régua e as seguintes a cada período configurado (30 a 365 dias; padrão 90).

**Inadimplência (aba Inadimplência).** Uma linha por cota ativa na competência escolhida: cliente, administradora, segmento, grupo/cota, crédito, meio de pagamento (Pix, boleto, cartão ou débito), status (pago, aguardando validação, em atraso com os dias, vence hoje, a vencer, sem vencimento), competências anteriores em aberto, meses ativos, competência, vencimento (dia base da cota ou o dia da 1ª parcela) e valor da parcela. Filtros: competência, busca, vencimentos próximos (3, 7, 15 ou 30 dias), status (inadimplentes, não pagas e os demais), meio de pagamento, administradora, responsável e faixas de parcela e crédito. A engrenagem de cada linha tem:

- **Registrar baixa:** com comprovante a parcela fica paga na hora; sem comprovante fica aguardando a 2ª validação, que precisa ser feita por outra pessoa do time (dupla validação). Aceita competências anteriores em aberto.
- **Validar baixa**, **Anexar comprovante** (confirma a baixa pendente), **Registro de contato** (ligação, WhatsApp ou e-mail, com o que foi combinado; atalhos para o WhatsApp, a ligação e o e-mail), **Observação** e **Meio de pagamento**.
- **Histórico:** baixas por competência (quem registrou, data da confirmação e quem conferiu, comprovante) e todos os registros.
- **Desfazer baixa:** só líder ou administrador, com motivo; fica no histórico.

A parcela paga aqui também baixa o lançamento da mesma competência no Financeiro do cliente.

**Indicações (aba Indicações).** Checklist por cliente com três bolinhas (verde = concluída, amarela = em andamento, sem cor = não realizada): onboarding, estratégia e pesquisa. O cliente fica **apto** com as três concluídas, NPS a partir da nota mínima (padrão 9) e score dos pilares a partir do mínimo (padrão 80%); o motivo aparece quando não está apto. Status da coleta: não iniciada, link enviado, respondido, sem retorno e concluída ("concluída" marca a etapa Indicações da régua). A engrenagem tem **Enviar link pelo WhatsApp** (mensagem com o nome do cliente, editável, botão para abrir o WhatsApp e copiar), **Liberar coleta antes da régua** (líder ou administrador, com justificativa), **Alterar status** e **Ver indicações recebidas**. A página do cliente (`#/indicar/<token>`, validade configurável, padrão 30 dias) recebe várias indicações por envio (até 10, e 50 por link): nome completo, telefone com DDD, e-mail opcional (obrigatório se a melhor forma de contato for e-mail), grau de proximidade, de onde se conhecem, se o cliente já avisou a pessoa e a melhor forma de contato, com o consentimento (LGPD). As indicações entram na aba Recomendações do cliente (com o selo "pelo link do cliente" e os detalhes informados), geram a tarefa "Cadastrar as indicações" para o responsável e um aviso no sino que abre a aba.

**Configurações › Geral.** Nota mínima e score mínimo para indicar, intervalo entre pesquisas, e-mails da direção para os alertas e os prazos da régua.

## 27. Tela Contemplada: painel de cartas, junção, ranking, simulador, parceiros, coleta diária, compras e comunidade

**Menu Contemplada.** Cada página do módulo tem o seu item no menu lateral e a sua aba no topo: **Painel**, **Ranking**, **Simulador**, **Parceiros e coleta** (só líder e administrador), **Compras** (módulo próprio, seção 9) e **Configurações** (só administrador). O parceiro de onde veio cada carta aparece só para a equipe: a proposta, a página do cliente e a mensagem da comunidade nunca mostram a fonte.

**Painel de cartas.** Topo com o estoque (total, imóvel, veículo, disponíveis, reservadas e com dado desatualizado) e a última coleta; **destaques** de imóvel e de veículo (menor CET, menor entrada, menor taxa de parcela e as novas das últimas 36 horas), com a quantidade de cartas disponíveis do segmento e, ao lado, o **crédito disponível** (a soma do crédito dessas cartas, ex.: "17 disponível(is) · R$ 4.001.000 em crédito"). Filtros, nesta ordem: segmento, administradora (várias), status (padrão disponível e reservada; "todas" inclui vendidas e indisponíveis), **Desejado** (crédito ou entrada, com a margem ao lado; padrão 10%), **CET**, **parcela** e **entrada**, cada um com mínimo e máximo (a entrada já com a comissão da régua), parceiro, busca (código, administradora, grupo, cota ou parceiro), ordenação com a direção (crescente ou decrescente) e **Limpar filtros**. Ordenação: mais recente, crédito, parcela, % de entrada, prazo, CET, taxa de parcela e % do saldo devedor (com a direção). Cada carta (`CT-`) mostra segmento, administradora, grupo e cota, crédito, entrada em R$ e % (com a comissão somada), prazo, parcela e **taxa de parcela**, saldo devedor em R$ e % do crédito, CET ao mês e ao ano, fonte, data e hora da extração e o selo **dado desatualizado**. A tabela é enxuta para caber mais cartas na tela: a coluna **Carta** traz o código e, embaixo, o segmento (com o ícone) e o status; a coluna **Fonte** traz só o parceiro e, embaixo, a data e a hora da extração (a configuração e o "também em" outros parceiros ficam no balão ao passar o mouse e no detalhe da carta). A mesma carta em mais de um parceiro (mesma administradora, segmento, crédito, entrada, prazo e parcela) aparece uma vez, com a coleta mais recente. No celular, cada carta vira um cartão em duas colunas com o rótulo de cada valor.

| Métrica | Cálculo |
|---|---|
| Entrada % | (entrada do site + comissão) ÷ crédito |
| Taxa de parcela | parcela ÷ crédito |
| Saldo devedor | o informado pelo site; sem ele, prazo × parcela. % do saldo = saldo ÷ crédito |
| Custo total | entrada + saldo − crédito (em % do crédito) |
| CET | taxa mensal que iguala o valor financiado (crédito − entrada) às parcelas restantes; ao ano = (1 + mês)¹² − 1 |

**Régua de comissão.** Discreta, no canto superior direito do Painel e do Ranking (no Simulador, no cabeçalho do resumo): de 0 a 10%, de 0,1 em 0,1, somada à entrada de todas as cartas e junções; vale para o painel, os destaques, o ranking, a junção, o simulador, a comunidade e a proposta. Cada pessoa ajusta a sua (fica guardada na sessão do navegador); o administrador define onde a régua começa (padrão 3%). A base é a entrada (padrão) ou o crédito.

**Base de termos (líder e administrador, em Parceiros).** Cada parceiro escreve a administradora e o segmento de um jeito ("Consórcio Magalu", "Magazine Luiza", "Bens Imóveis", "bens móveis"); a base deixa tudo no padrão do CRM para a junção, os filtros e o ranking juntarem as mesmas cartas. Sem cadastro nenhum, a palavra "Consórcio(s)" (e "Administradora de Consórcios", "S.A.", "Ltda.") no começo ou no fim do nome já sai ("Consórcio Magalu" → MAGALU, "Consórcio Banco do Brasil" → BANCO DO BRASIL), "bens imóveis" vira imóvel e "bens móveis" e "automóveis" viram veículo. Cada **termo** tem o tipo (administradora ou segmento), como o parceiro escreve, a comparação (**igual**: o nome inteiro; **contém**: a palavra dentro do nome), como fica no CRM (administradora: nome livre com sugestões; segmento: imóvel, veículo ou serviços) e vale para **todos os parceiros** ou **só um** (os do parceiro valem antes dos gerais; acento, maiúsculas e espaços não contam). A tela mostra os termos, os termos de cada parceiro dentro do cartão dele (com "+ Termo" já com o parceiro) e **como os parceiros escrevem hoje** (o texto lido do site, como aparece no painel e quantas cartas), com "Criar termo" em cada linha. Ao salvar, remover ou **Aplicar no estoque**, as cartas já coletadas são padronizadas na hora a partir do texto original guardado (histórico "padronizada"), sem duplicar na coleta seguinte; a carta cadastrada à mão também passa pela base.

**Administradora em caixa alta e sem espaços nas pontas.** Todo nome de administradora das cartas (coletado, cadastrado à mão, ligado a uma administradora do CRM ou vindo de um termo) é gravado em **caixa alta**, sem espaço no começo nem no fim (inclusive os espaços invisíveis que alguns sites mandam) e com um espaço só entre as palavras: "Yamaha", "YAMAHA " e "yamaha" viram YAMAHA e contam como a mesma no filtro, no ranking e na junção. O estoque que já existia é refeito uma vez na primeira abertura do módulo, sem gerar alteração no histórico das cartas.

**Junção manual.** O botão **junção** (ou a caixa de seleção da linha) põe a carta no carrinho lateral (até 12 cartas), que mostra o resumo ao confirmar: soma do crédito, entrada (do site + comissão), saldo, parcela inicial, prazo, total pago, custo total e CET; o **fluxo por faixa** ("do mês 1 ao 120: R$ 3.400,00 · 2 cartas"), já que cada carta tem o seu prazo; e os avisos (carta sem prazo ou parcela, dado desatualizado). **Cartas de administradoras ou de segmentos diferentes não podem ser juntadas:** o carrinho mostra o motivo e a proposta não é gerada até tirar a carta que não combina (a carta sem administradora informada também não entra em junção). Do carrinho: **Simulador** (proposta para um cliente) e **Comunidade**.

**Junção automática.** Informe o crédito (ou a entrada) que o cliente procura, a tolerância (padrão 3%), a entrada disponível, a parcela máxima, o segmento, as administradoras e o máximo de cartas (padrão 4, até 6). O CRM procura as combinações entre as cartas disponíveis e sem dado desatualizado, **sempre da mesma administradora e do mesmo segmento**, e mostra até 20, ordenadas por CET, entrada e quantidade de cartas: parceiros (só a equipe), somas, os valores de cada carta e o fluxo por faixa de meses.

**Ranking.** Por segmento, só com cartas disponíveis e sem dado desatualizado. No topo, o **Match Perfeito**: um carrossel de cartas únicas (sem junção) que fecham os quatro critérios ao mesmo tempo: **entrada bruta** (sem a comissão) abaixo de **35%** do crédito, **taxa de parcela** abaixo de **1%**, **CET** abaixo de **1,2% ao mês** e **prazo** acima de **150 meses** em imóvel ou de **70 meses** em veículo e serviços; a composição mais baixa de entrada, taxa e CET vem primeiro (até 24 cartas). O saldo devedor não entra no Match. Sem nenhuma, o bloco diz que nenhuma carta fecha os critérios. Embaixo, **quatro blocos**: menor entrada, menor taxa de parcela, menor CET e menor % do saldo devedor, com a comissão da régua: cada um mostra as **5 primeiras** e, rolando o bloco, carrega as seguintes até o fim da lista. As cartas com valores que não fecham (dupla checagem, na coleta diária) ficam de fora, e a página diz quantas ficaram.

**Simulador (módulo contemplado).** Também em Ferramentas › Simulador de contempladas. O **cliente vem primeiro** (obrigatório). Na **etapa 2 (Cartas)**, os filtros de qualificação ficam numa caixa só: o **segmento** em botões (Todos, Imóvel, Veículo, Serviços), o **crédito desejado** com a **margem** em atalhos (±1, 2, 3, 5 e 10%; padrão 3%), a **entrada disponível** (atalhos de 50, 100 e 200 mil), a **parcela que cabe no bolso** (na junção, a soma das parcelas), a administradora e o **prazo mínimo** em meses (ex.: no mínimo 140; vale para cada carta). **Buscar cartas** procura, entre as cartas disponíveis, sem dado desatualizado e com valores que fecham, a **cota única ou a junção** (até 4 cartas, **sempre da mesma administradora e do mesmo segmento**) e mostra até 8 opções em cartões, com o título **Cota** ou **Junção** (crédito e a diferença para o pedido, entrada com a comissão da régua e o %, parcela inicial, CET, prazo, administradora e segmento e, na junção, as cartas), nesta ordem: 1) **dentro do pedido** (crédito na margem, entrada e parcela até o informado), a de menor CET primeiro; 2) sem nenhuma exata, **as mais próximas** do crédito (até ±30%, ou 3 vezes a margem), ainda dentro da entrada e da parcela; 3) se nem assim, as que **passam um pouco** da entrada ou da parcela (até 50% acima), com a diferença em cada cartão. Sem nenhuma opção, o aviso sugere aumentar a margem ou a entrada, ou diminuir o prazo mínimo. **Usar esta** leva a opção para o resumo (etapa 3) e **Ver carta** abre o detalhe; a escolha manual continua em "Escolher as cartas na lista". O pedido fica no endereço da página (crédito, margem, entrada, parcela, prazo mínimo e segmento). **Gerar proposta** cria uma proposta de carta contemplada (`PR-`) no negócio de consórcio aberto do cliente (ou num novo), com **link e sem PDF**: crédito, entrada (com a comissão), parcela inicial, prazo e o fluxo por faixa de meses, sem o parceiro. A proposta cai na tela de Propostas e cada carta registra o envio no histórico.

**Carta.** O detalhe traz os dados, o link do anúncio, as **parcelas no site** quando o anúncio mostra a parcela composta ("3 x R$ 2.897,00 + 76 x R$ 2.059,30", com a explicação da média ponderada e do maior prazo usados na carta) e o **histórico** com rótulos legíveis: nova, alterada ("parcela: R$ 2.190,00 → R$ 2.150,00"), status alterado à mão, proposta e comunidade. A carta que saiu do site sai do estoque junto com o histórico (base viva, abaixo); a proposta e a mensagem já enviadas guardam a foto da carta. A carta coletada muda só o status (reservada, vendida…) e as observações (o resto vem do site); a carta cadastrada à mão (oferta recebida por WhatsApp de um parceiro, por exemplo) muda tudo. Quando os valores da carta não fecham (dupla checagem, na coleta diária), o detalhe mostra o motivo e a carta fica fora dos destaques, do ranking, da junção automática e das sugestões do simulador até o valor ser corrigido.

**Comunidade no WhatsApp.** O botão do WhatsApp na carta ou no carrinho monta o texto pelo **modelo editável** (uma mensagem por carta, ou a junção; cartas de administradoras ou segmentos diferentes saem sempre uma por mensagem), revisado na tela antes do **Disparar**. O envio sai pelo WhatsApp Lite para o **grupo de avisos** da comunidade (exclusiva das cartas contempladas) e fica no histórico das cartas. O administrador cola o **link de convite** da comunidade (WhatsApp › comunidade › Convidar via link) e clica em **Reconhecer**: o CRM lê o convite sem entrar, acha o grupo de avisos da comunidade (a comunidade em si não recebe mensagens), confere se o número participa e se é **administrador** (no grupo de avisos só os administradores mandam mensagem) e avisa o que falta; se o número ainda não está na comunidade, oferece **Entrar com o número pelo link**. A lista "Escolher na lista" mostra os grupos de avisos primeiro, como "Comunidade › Avisos", e a comunidade em si desabilitada. Um grupo escolhido antes (sem o tipo) é conferido no primeiro envio: se for a comunidade, o CRM passa a usar o grupo de avisos dela e corrige a configuração. Número fora do grupo dá erro claro na tela. Variáveis: `{segmento}`, `{administradora}`, `{credito}`, `{entrada}`, `{entrada_pct}`, `{parcelas}`, `{parcela}`, `{prazo}`, `{saldo}`, `{cet}`, `{codigo}`, `{taxa_parcela}` e, na junção, `{fluxo}`, `{cartas}` e `{quantidade}`.

**Parceiros (líder e administrador).** O cadastro do parceiro é em blocos: **Cadastro** (CNPJ/CPF, conferido e sem repetir entre parceiros; razão social ou nome; nome fantasia, que é o nome mostrado nas telas quando preenchido; e-mail; **comprador, vendedor ou os dois**; site), **Contatos** (nome e telefone do **proprietário**, do **comercial** e do **atendimento**), **Endereço** (CEP com busca automática, estado, cidade, logradouro, bairro, número e observação) e **login** do site. Só o nome é obrigatório. O cartão do parceiro mostra os contatos com o link do WhatsApp, a cidade e o e-mail. Na ficha da carta, o líder e o administrador têm **Perguntar ao parceiro**: abre o WhatsApp do comercial (sem ele, do atendimento ou do proprietário) com a pergunta pronta se a carta ainda está disponível (código no site, segmento, crédito, entrada sem a comissão, parcelas e o link); nada é enviado sozinho. O parceiro que só compra não entra no filtro de parceiros do painel e serve para a intermediação (filtro **Compram cartas** em Parceiros). O **login**: sem login, pelo formulário do site (endereço, nomes dos campos de usuário e senha, campos extras; os campos escondidos da página são enviados juntos) ou por API JSON (caminho do token na resposta, cabeçalho e prefixo). A senha fica cifrada no banco e nunca volta para a tela. **Testar acesso** (no cadastro do parceiro e na etapa 1 da configuração) faz o login com os dados da tela, ainda sem salvar (senha em branco usa a salva), e abre o site ou a página das cotas com a sessão: diz se o login passou, os cookies recebidos (só os nomes), o título e o HTTP da página aberta e avisa se ela ainda pede senha; não grava nada. Cada parceiro tem **várias configurações** (por página ou segmento), cadastradas em cinco etapas e **ativadas com validação** (abaixo):

1. **Acesso ao portal:** o resumo do login do parceiro, com **Editar acesso** (abre o cadastro do parceiro por cima) e **Testar acesso**. O login vale para todas as configurações do parceiro.
2. **Página das cotas:** nome, segmento fixo ou lido do site, formato (página HTML com XPath ou API JSON), o endereço (link) da tela com as cotas e GET ou POST (com corpo e cabeçalhos).
3. **HTML da página (opcional, só no formato HTML):** **Anexar arquivo .html** ou **Colar HTML** da página das cotas como o navegador mostra, já logado (Ctrl+S › "Página da Web, somente HTML", ou Inspecionar › no `<html>`, botão direito › Copiar › Copiar elemento). O CRM guarda a página limpa (sem scripts, estilos, comentários e imagens embutidas; até 3 MB depois de limpa), uma por configuração, e nunca a devolve na lista: só o nome, o tamanho e a data. Serve para testar e ajustar os caminhos sem depender do site e para comparar com a página que o coletor recebe; **Remover** apaga o anexo.
4. **Onde estão as cartas:** o **tipo da página** (só no formato HTML): **Tabela** (o **XPath da tabela**: cada linha com dados vira uma carta e cada coluna, um campo; o botão **Reconhecer campos**, abaixo, acha a tabela e preenche tudo) ou **Listagem (cards / blocos)** (cada carta é um bloco; o CRM acha os cards e reconhece os campos sozinho, abaixo); o XPath da tabela ou de cada carta (ou o caminho da lista no JSON) e, para cada campo (código, administradora, segmento, **crédito** e **entrada**, obrigatórios na tabela, prazo, parcela, "parcelas juntas" como "120 x R$ 1.500,00", saldo, status, grupo, cota e link), o **caminho**, o **nome da coluna** (só na tabela: a dupla validação, abaixo), o **termo de procura** (abaixo) e o **valor fixo**; a **expressão** regular fica escondida em "Mostrar a expressão avançada" (aparece sozinha quando algum campo já usa). A etapa explica as colunas e as travas e mostra o **modelo padrão de campos** (os nomes de coluna que o CRM reconhece para cada campo). Na listagem, o XPath do card e os campos são opcionais (o que for preenchido vale por cima do reconhecido) e a opção **Abrir a página de cada card** completa o que faltar no card.
5. **Navegação da listagem:** como ir além da primeira página (abaixo), com o máximo de páginas, cliques ou rolagens (1 a 100), a **URL padrão das páginas** no modo URL base, a primeira página e, em "Numeração no endereço (opcional)", o parâmetro de página (ou o `{pagina}` no endereço).

**Filtro dos parceiros.** No topo de Parceiros e coleta (pensado para 20, 30 parceiros): busca pelo nome, cidade, contato, telefone, CNPJ/CPF ou endereço na internet (o site do parceiro ou a página de uma configuração, sem contar acento nem maiúsculas), tipo (vendem ou compram cartas), situação (todos, ativos ou inativos) e ordem: **coleta mais recente** (os nunca coletados no fim), **coleta mais antiga** (os nunca coletados primeiro: é o dado mais velho) ou nome. A contagem mostra "N de M parceiros", **Limpar filtro** volta à lista inteira e cada parceiro mostra a última coleta (a mais recente entre as configurações dele). O filtro fica guardado enquanto o CRM estiver aberto.

**Caminhos copiados do navegador.** O XPath pode ser colado como o Chrome copia (Inspecionar › Copiar › Copiar XPath ou Copiar XPath completo): a página é lida como o navegador a monta, com o `tbody` que o navegador põe nas tabelas que vêm sem ele, e o coletor ajusta sozinho os casos que pegavam só a primeira linha. A carta que aponta para uma linha só (`.../tr[2]`, `.../div[1]`) vira todas as linhas ou cartões iguais da lista (sem a linha de títulos); a carta que aponta para a tabela ou o bloco inteiro vira as linhas ou os cartões dentro dele (guiado pelos campos); o campo com o caminho inteiro (`//*[@id="grade"]/tbody/tr[2]/td[3]`) ou começando por `//` (que lia a primeira linha da página para todas as cartas) passa a ser lido dentro de cada carta (`td[3]`). O campo que fica fora das cartas (um título da página, por exemplo) vale para todas as cartas daquela página. O teste lista os **ajustes automáticos** e oferece **Usar estes caminhos** (troca os caminhos do formulário pelos ajustados; a coleta já usa os ajustes mesmo sem trocar). Caminhos já certos não mudam.

**Tabela pelo XPath da tabela.** O XPath da carta pode ser o da tabela inteira (`//table[@id="cotas"]`, ou o `tbody`): cada linha com dados vira uma carta e os campos são lidos dentro de cada linha (`td[4]` é a 4ª coluna). Ficam de fora a linha de títulos (no `thead`, só com `th` ou com os nomes das colunas), as linhas de uma célula só (grupo como "Imóveis" ou aviso) e as linhas sem dados; o teste diz quantas linhas viraram cartas e quantas ficaram de fora. A coleta guarda o XPath da tabela como foi informado. O XPath de uma linha ou célula continua valendo (vira todas as linhas iguais, como antes).

**Reconhecer campos (tabela).** Para não depender de mandar o HTML todo dia: o HTML anexado serve para o CRM começar a qualificar a página, e a coleta diária lê o site. O botão **Reconhecer campos** (etapa 4, tipo Tabela) procura a tabela das cotas no HTML anexado ou, sem ele, no site (com o login): a tabela do XPath informado (ou a que contém a linha ou célula informada) ou, sem XPath, a tabela com mais linhas e colunas em R$. Os nomes das colunas vêm do cabeçalho (`thead` ou linha de `th`), da primeira linha quando ela traz os nomes, dos atributos `data-label` das células (tabela responsiva) ou da tabela de títulos separada logo acima (tabelas com rolagem, como DataTables). Cada coluna é ligada ao campo do CRM:

- **pelo nome**, conforme o modelo padrão (ex.: crédito: "Crédito", "Valor do crédito", "Carta de crédito", "Valor da carta", "Valor do bem"; entrada: "Entrada", "Ágio", "Valor da entrada", "Investimento"; prazo: "Prazo", "Plano", "Parcelas restantes", "Nº de parcelas", "Meses"; parcela: "Parcela", "Valor da parcela", "Mensalidade", "Prestação"; administradora: "Administradora", "Adm.", "Banco", "Instituição"; segmento: "Segmento", "Tipo", "Tipo de bem", "Categoria"; status: "Status", "Situação", "Disponibilidade"; código: "Código", "Cód.", "ID", "Anúncio", "Referência"; saldo, grupo e cota pelo nome), sem contar acento, maiúsculas e o "(R$)" do nome, e conferido pelos valores: "Parcelas" com "150x R$ 2.100,00" vira parcelas juntas; "Parcelas" só com números vira prazo; duas colunas com o mesmo campo: vale a primeira, com aviso;
- **pelo formato dos valores**, quando a coluna não tem nome reconhecido: "120 x R$ 1.500,00" (parcelas juntas), nome de administradora, segmento, status, "120x"/"120 meses" (prazo) e os valores em R$ pela ordem de grandeza (o maior é o crédito; depois a entrada e a parcela);
- **o link de cada linha** ("Ver detalhes", "Reservar"), quando a coluna tem links diferentes em cada linha (WhatsApp, redes sociais, e-mail e telefone ficam de fora): `td[9]//a/@href`;
- **a linha de grupo** acima das cartas ("Imóveis", "Veículos" ou o nome da administradora) vira o segmento (ou a administradora) das cartas de baixo: `preceding-sibling::tr[count(*)=1][1]`;
- **grupo e cota escritos com o nome na célula** ("Grupo 1234 · Cota 12") saem cada um pelo termo de procura (`Grupo {valor}`, `Cota {valor}`).

O resultado mostra a tabela achada (XPath estável: pelo `id`, por uma classe que só ela tem, pelo `id` do bloco em volta ou pela posição), quantas linhas têm dados, o **mapa** (# da coluna, nome na página, campo do CRM, como foi ligado, exemplo e caminho), os campos sem coluna (crédito, entrada, prazo, parcela, administradora, segmento), os avisos e a **prévia das cartas** com esse mapa (quantas válidas, com os valores já normalizados). **Validar** preenche o XPath da tabela e os caminhos (e os termos) no formulário; os termos e valores fixos dos campos sem coluna continuam. Ao anexar o HTML, o reconhecimento roda sozinho e mostra o teste no fim do formulário, sem mexer no formulário antes de validar (abaixo). Depois: **Testar no site** para conferir na página de verdade e **salvar** a configuração.

**Validar ou não validar o reconhecimento.** O reconhecimento escolhe o **tipo da página** pelo que achou (tabela com uma carta por linha ou listagem em cards) e avisa quando muda o tipo que estava no formulário; os caminhos do formulário que eram do outro tipo ficam de fora (o valor fixo e o termo sem caminho continuam). O teste mostra como leu, campo a campo de onde veio cada valor (coluna, linha de grupo, nome no card…), o caminho ou o termo, exemplos e em quantas cartas veio valor, e a lista das cartas lidas. Conferido com a tela do site: **Validar** leva o tipo da página, o caminho das cartas e todos os campos para o formulário; **Não validar** abre a coluna **Fiel?**: o que for marcado (o caminho das cartas e cada campo) vai para o formulário e o resto fica em branco, **marcado em amarelo** na tabela dos campos, com o que o reconhecimento achou como lembrete e o aviso "Ajuste os campos marcados em amarelo". Nada é gravado até salvar a configuração.

**Tabela incompleta (ex.: o site diz 450 linhas e o HTML traz 100).** O reconhecimento, o teste e a coleta leem o total que a página anuncia ("Mostrando 1 a 100 de 450 registros", "450 resultados", "Página 1 de 5", busca da tabela ativa) e os botões de página dos programas de tabela (DataTables e parecidos) e avisam quando vieram menos linhas. O motivo mais comum: o HTML copiado pelo F12 (Copiar outerHTML) ou salvo como página completa guarda só a página da tabela que estava na tela; o **código-fonte** (Ctrl+U › Ctrl+A › Ctrl+C e "Colar HTML", ou "Salvar como › somente HTML") costuma trazer todas as linhas, e o **Testar no site** lê a página que o site entrega ao coletor. Se nem o código-fonte traz tudo, o site carrega as linhas aos poucos: configure a navegação (etapa 5) ou use o modo API (JSON) com o endereço que a tabela chama (F12 › Rede › Fetch/XHR). Na coleta, o aviso vai para o registro da execução.

**Termo de procura** (antes "termo fixo"). Um texto que ajuda a achar o valor no campo que vem junto de outro texto (ex.: a parcela dentro de "150x R$ 2.100,00", o grupo em "Grupo 1234 · Cota 12"): sem `{valor}`, o valor é o que vem logo à direita do termo (`R$` pega 2.100,00; nas **parcelas juntas**, o prazo da esquerda vem junto: "150x R$ 2.100,00" → 150 × 2.100,00). Para outra posição, use `{valor}` no lugar do valor: `{valor}x` pega 150; `{valor} meses` pega 120; `Grupo {valor}` pega 1234; `Adm: {valor}` pega o nome até o próximo rótulo. Se o campo não tem o termo, vale o texto do próprio campo quando ele já é o valor ("1.500,00" ou só "1500"), e o termo procura no texto da carta. O valor esperado depende do campo: em R$ (crédito, entrada, parcela e saldo: "2.100,00", "250 mil"), número de parcelas (prazo), código (grupo, cota e código) ou texto (os demais, até o próximo rótulo ou "R$"). Acento, maiúsculas, espaços e os dois-pontos do termo não contam. Com caminho, o termo procura dentro do campo e, se não achar, no texto da carta; sem caminho, no texto da carta inteira (na API JSON, nos valores do item). Depois do termo vale a expressão avançada, se houver; sem nada achado, vale o **valor fixo** (que agora serve também de reserva para o caminho e o termo). Até 120 caracteres, um `{valor}` só e algum texto fixo além dele; o teste mostra quantas cartas tiveram o termo achado no campo, no texto da carta ou sem achar. Sem termo, o valor em reais de um campo em R$ é o número logo depois do "R$" ("150x R$ 2.100,00" → 2.100,00; "Cota 12 - R$ 300.000,00" → 300.000,00), e o "mil"/"mi" só conta colado no número.

**Nome da coluna (dupla validação).** Na tabela, cada campo guarda também o nome da coluna como aparece no topo dela ("Valor do crédito"); o **Reconhecer campos** já preenche. A cada página, o coletor confere se o caminho (XPath) cai na coluna desse nome. Se a página mudou (uma coluna a mais ou a menos, como a de seleção que aparece no HTML salvo pelo navegador e não no site, ou as colunas em outra ordem), ele lê a coluna pelo nome e deixa a nota "Dupla validação — Crédito: o XPath cai na coluna 3 ("Entrada") nesta página; lida a coluna 2 ("Valor do crédito") pelo nome.". Só o nome, sem caminho, também funciona (o campo é achado pelo nome). Acento, maiúsculas, espaços e "(R$)" não contam; sem coluna de nome igual, vale a única coluna cujo nome o modelo padrão liga ao mesmo campo ("Crédito" acha "Valor do crédito"). No teste, o mapa mostra a conferência de cada campo: confere com o nome, lida pela coluna do nome (o caminho caía em outra), achada pelo nome, nenhuma coluna com esse nome, coluna sem nome ou confira (a coluna tem outro nome). O campo não aparece na listagem (cards) nem na API JSON.

**Travas de prazo e parcela.** O prazo é um número inteiro de até **300** parcelas (só administradora com "Clube" no nome vai até 600); acima disso, o prazo fica vazio com a nota "prazo de N parcelas acima da trava". A parcela fica acima de **R$ 300** (veículo pode ser menor): de R$ 50 a R$ 300 em imóvel ou serviço, a parcela é descartada com a nota (ou vira o prazo, quando é um número inteiro de até 300 e o prazo está vazio) e a confiança cai; abaixo de R$ 50 continua a dupla checagem (erro do site). As **parcelas juntas** valem como "120x 1.500,37", "120 x R$ 1.500,37", "120 1500" ou só "1500" (a parcela), e vencem a parcela lida em outra coluna quando as duas não batem (a coluna era outra coisa, como uma taxa de transferência em R$). O reconhecimento não liga a coluna em R$ sem nome de parcela ao campo parcela quando as parcelas juntas já têm coluna.

**Listagem (cards / blocos).** Para o site que mostra cada carta num bloco (card) em vez de uma linha de tabela. Primeiro o **apanhado geral da listagem**: o CRM acha sozinho o bloco que se repete na página com valores em R$ (o grupo com mais cards e mais campos reconhecidos), o caminho desses cards (por uma classe do card; os `id` que o site gera a cada acesso, como `phx-…`, códigos aleatórios e números longos, ficam fora) e o **link de cada card** para a página da carta (o link do card ou o que envolve o card; ficam fora o "#" de favoritar, WhatsApp e redes sociais, e-mail, telefone e o link igual em mais da metade dos cards, como "Fale conosco"). Depois o **apanhado de cada card**: os campos pelos nomes escritos no card ("Crédito", "Valor de entrada", "Entrada", "Parcelas", "Prazo", "Saldo devedor", "Grupo", "Cota", "Anúncio", "Código"…), com o valor depois do nome ou embaixo dele; o preço antigo riscado e o texto escondido não contam; sem os nomes, "R$ 15.000,00 + 59 x R$ 850,00" vira entrada e parcelas e o maior valor em R$ vira o crédito; o código ("Anúncio 1001", "#ABC-0001"), o segmento (imóvel, veículo, "bens móveis"…), o status ("em negociação" vira reservada) e a administradora (pelo nome, entre as conhecidas do mercado, as cadastradas no CRM e as da base de termos, pelo texto da imagem ou pelo nome do arquivo do logo). O **XPath de um card** é opcional e serve de dica: se aponta para um card só, para parte dos cards, para um ponto dentro de cada card ou para o bloco que reúne os cards, a coleta usa todos os cards da lista e o teste avisa; se não acha nada (ou está incompleto), o CRM procura os cards sozinho e avisa. **Abrir a página de cada card** (opcional): o coletor abre o link de cada card que ficou sem algum campo (grupo, cota, prazo, parcela, administradora, segmento…), com pausa entre as páginas, e completa só os campos vazios (nunca o código nem o link); o card já aberto numa coleta anterior e igual na lista não é aberto de novo; até 150 páginas de card por coleta (as demais ficam para a coleta seguinte). O teste mostra o apanhado geral (cards, links, caminho e quantos cards tiveram cada campo reconhecido), a coluna **Card** com o código e o **Abrir** de cada carta e as 3 primeiras páginas de card com o que cada uma completou (com a opção desligada, o que falta). A listagem vale para a página HTML (a API JSON já vem com os campos).

**Navegação da listagem (cinco modos).**

- **Sem nenhuma ação (padrão):** todas as cotas estão na mesma página; coleta só a página do endereço (ou as páginas da numeração no endereço, se informada).
- **Rolar para baixo:** para a página que carrega mais cotas ao rolar. O coletor não roda JavaScript: segue o que a página indica para a próxima carga (`<link rel="next">`, o endereço da carga em `hx-get` ou `data-next-url`/`data-next`, o botão "Carregar mais" ou o link "Próxima"); sem indicação (a carga é feita por JavaScript), segue pela **fonte de dados da página** (abaixo) até acabar.
- **Clique no botão de próxima página (XPath):** informe o XPath do botão "Próxima"; o coletor segue o botão página a página até ele sumir ou ficar desativado.
- **Clique no botão de carregar mais (XPath):** informe o XPath do botão "Carregar mais"; o coletor busca as cotas que o botão traz (página inteira, trecho de HTML ou JSON com o HTML das cartas e o endereço da carga seguinte), sem contar de novo as que já leu. Se o botão só funciona com JavaScript, a varredura completa vai pela **fonte de dados da página** (abaixo).
- **Trocar a página no endereço (URL base):** para o site que troca só o número da página no fim do endereço (`…/cartas?page=2`). Informe a **URL padrão das páginas**, o endereço sem o número (`…/cartas?page=`; colar o endereço de uma página, `…/cartas?page=87`, tira o número sozinho; com o número no meio do endereço, use `{pagina}` no lugar dele): o coletor lê a página 1, 2, 3… até o **máximo de páginas** (o limite da varredura, até 100) e para antes na página vazia ou só com cartas já lidas. A etapa mostra a prévia das páginas que serão lidas e o teste, a primeira, a segunda e a última.

Para "clicar", o coletor lê o que o botão faria: o link (`href`), o endereço no `onclick` ou nos atributos `data-*`/`hx-get`, o envio do formulário (botão de envio) e o `__doPostBack` das páginas ASP.NET (envia o formulário da página com o `__VIEWSTATE`, como o navegador). O trecho seguinte que vem sem endereço próprio segue pela página ou pelo deslocamento do pedido anterior (`page=2` → 3, `offset=20` → 40; o parâmetro vazio, `…?offset=`, vale o começo) até o site responder que acabou. Botão ou rolagem que só funcionam com JavaScript seguem pela fonte de dados da página (abaixo); sem fonte achada, o teste avisa e mostra os endereços tentados (a saída é a API JSON do site). A coleta para quando a página vem vazia ou só com cartas já lidas, o botão some ou fica desativado, o pedido se repete ou chega ao máximo de páginas; a mesma carta em duas páginas conta uma vez. Os modos com botão valem para a página HTML; na API JSON, use a URL base ou a numeração no endereço.

**Fonte de dados da página (varredura completa).** O coletor não roda JavaScript; quando a página monta as cartas por JavaScript, ele busca os dados de onde a própria página busca. Procura quando a página declara a fonte (`data-source="api:…"` e afins), quando a tabela vem vazia no HTML do site (só os nomes das colunas: a nota "Tabela sem linhas com dados nesta página…") e, na navegação, quando o botão ou a rolagem só funcionam com JavaScript. Os lugares, nesta ordem: a fonte declarada, os dados embutidos na página (JSON num `<script>`), os endereços de dados escritos nos scripts da página e nos arquivos de script dela (até 4; bibliotecas como jQuery e serviços de terceiros conhecidos ficam de fora). São no máximo 5 endereços de dados tentados por página (além dos arquivos de script), com as mesmas pausas e o mesmo User-Agent da coleta. A resposta (JSON) vira uma tabela com os nomes dos campos como nomes de coluna ("valor-do-credito" → "valor do credito"), lida pelo modelo padrão de campos e ligada aos campos da configuração: pelo nome reconhecido, pelo **nome da coluna** informado no campo ou pelo formato dos valores. A fonte que traz mais cartas do que o HTML substitui a página, e as páginas seguintes vêm da própria fonte (o endereço seguinte informado na resposta, `has_more: false` encerra, ou a página seguinte do mesmo endereço). Na navegação, a fonte que traz outras cartas entra depois das cartas do HTML, como as páginas seguintes; se o endereço achado traz as mesmas cartas da página (a primeira página da fonte, como o endereço montado no script `"/api/cartas?offset=" + n` ou `$.get("/api/cartas", { page: n })`), o coletor pede a página seguinte da fonte (o parâmetro vazio do endereço ou o parâmetro de página usado junto dele no script). O teste mostra o quadro **Fonte de dados da página** (o endereço, onde foi achado, quantos itens, quantas cartas o HTML trazia e como cada campo foi ligado às colunas dos dados) ou os endereços tentados; no HTML anexado, o CRM não acessa o site e só mostra a fonte declarada. O registro da coleta diz de onde vieram as cartas.

**Testar** abre a página (com o login) sem gravar nada, no site (**Testar no site**) ou no HTML anexado (**Testar no HTML anexado**, sem acessar o site; também na lista, pelo botão Testar): quantas cartas o caminho encontrou, **todas as cartas lidas** (até 200, com o motivo das rejeitadas), **de onde vem cada campo** (a coluna e o nome dela na página, a linha de grupo, a página, o texto da carta pelo termo de procura ou o valor fixo, com o caminho, o termo, a conferência pelo nome da coluna, quantas cartas tiveram valor, um exemplo e as colunas da tabela que ficaram sem campo), a fonte de dados da página (quando usada), as 5 primeiras em detalhe (bruto e normalizado), os ajustes automáticos, a navegação (até 3 páginas no teste, com as cartas novas de cada uma e o motivo do fim) e um trecho da página para ajustar os caminhos. Se o site devolve 0 cartas e o HTML anexado tem cartas, o teste avisa que elas aparecem por JavaScript e sugere a API JSON do site. **Coletar** roda só aquela configuração. A tela mostra a última coleta de cada configuração (com o modo de navegação, o máximo de páginas e o selo "HTML anexado") e o **histórico das execuções** (início, parceiro e configuração, disparo, status, páginas, encontradas, novas, alteradas, saíram, rejeitadas e erro, com o registro passo a passo, incluindo os ajustes automáticos e a navegação de cada página).

**Ativar, desativar e apagar.** A configuração nova começa **desativada** (fora da coleta diária). **Ativar** (o botão na linha da configuração desativada, ou "Ativa" marcada ao salvar) testa a configuração **no site** antes: com cartas válidas, ativa (e o parceiro, se estava desativado) e a tela já começa a coleta dela; sem, fica desativada, com o motivo na linha e no aviso ("Não ativada: o site respondeu HTTP 404", "nenhuma carta válida…"). A configuração cadastrada pela API sem informar "ativa" continua ativa como antes. **Desativar** (a configuração ou o parceiro) tira da coleta e marca as cartas dela como desatualizadas (fora dos destaques e do ranking) até a próxima coleta boa. **Apagar o parceiro** limpa tudo dele: as cartas coletadas (que saem do painel) e o histórico delas, as coletas, as configurações, o HTML anexado e os termos do parceiro; as cartas cadastradas à mão com ele ficam no estoque, sem o parceiro. **Apagar a configuração** limpa as cartas coletadas por ela (com o histórico), as coletas e o HTML. Não dá para apagar durante a coleta daquele parceiro; a confirmação diz quantas cartas saem.

**Coleta diária (05h).** Uma vez por dia, às 05h17 de Brasília (agendamento da Vercel; no servidor fixo, o relógio confere a cada 15 minutos entre 05h e 08h), antes de o time abrir o CRM às 8h:

1. **Bruto:** cada configuração ativa é lida página a página.
2. **Normalização:** valores em R$ ("R$ 250.000,00", "250 mil", "1,2 mi"), "120 x R$ 1.500,00", segmento, status e a administradora ligada à cadastrada no CRM. **Parcela composta** ("3 x R$ 2.897,00 + 76 x R$ 2.059,30" ou "3 x R$ 2.656,70 + 83 x R$ 1.811,50"): a parcela é a **média ponderada** pelo número de parcelas de cada faixa (R$ 2.091,11 e R$ 1.840,98) e o prazo é o **maior** (76 e 83 meses), mesmo que o site mostre a soma no prazo (79 e 86); a composição como estava no site fica no detalhe da carta. Valem as **travas de prazo e parcela** (prazo inteiro até 300, ou 600 em clube; parcela acima de R$ 300, menos em veículo; acima). Sem crédito ou entrada (ou com entrada maior que o crédito), a carta é rejeitada. **Dupla checagem dos valores** (erro do site: a carta não entra no estoque): parcela única abaixo de **R$ 50** (a parcela composta, pela média ponderada, fica fora dessa regra); parcela maior ou igual ao crédito; entrada abaixo de 1% do crédito; saldo devedor fora da faixa de 0,5 a 2 vezes parcela × prazo; e entrada mais saldo devedor (ou parcela × prazo) abaixo de 90% do crédito. O motivo aparece no teste e na contagem das rejeitadas. A mesma checagem vale para as cartas que já estão no estoque (manuais ou de coletas antigas): elas continuam na lista do painel, para corrigir, mas ficam fora dos destaques, do ranking, da junção automática e das sugestões do simulador; o ranking diz quantas ficaram de fora e o detalhe da carta mostra o motivo.
3. **Deduplicação e confiança:** chave do anúncio no parceiro ou, sem ela, a assinatura da carta; confiança de 0 a 100 conforme o que veio completo.
4. **Gravação idempotente com histórico:** carta nova, alterada (com o que mudou) ou igual; cada carta guarda o parceiro, a configuração, o link, a primeira e a última vez vista e a data e hora da extração.
5. **Fim da execução (base viva):** o estoque não guarda histórico de carta que não existe mais: a cada coleta boa, cada configuração fica só com as cartas que o site mostrou; as que não apareceram (vendidas ou retiradas pelo parceiro) **saem do estoque e do painel**, com o histórico delas (as cadastradas à mão não mudam), e as que voltaram a aparecer deixam de ser desatualizadas. **Erro** (site fora do ar, login recusado) ou **alerta** (nenhuma carta ou queda brusca acima do limite, padrão 50%) não apagam nada: as cartas daquela fonte ficam como **dado desatualizado** (selo no painel, fora dos destaques, do ranking e da junção automática; a junção manual avisa). Depois de um ajuste na configuração (salva depois da última coleta boa), a quantidade nova vira a referência, sem alerta de queda.
6. **Alertas antes das 8h:** com erro ou alerta, aviso no **sino** dos administradores. A coleta não manda e-mail (cada envio tem custo no provedor).

Regras da coleta: uma execução por vez (trava) e espera aleatória curta antes de começar; pausa entre páginas (e entre os cliques e rolagens da navegação e as páginas dos cards); até 2 novas tentativas por página (erro de rede, HTTP 429 ou 5xx) com espera aleatória e respeito ao `Retry-After`; as fontes que falharam ganham uma segunda tentativa no fim da fila. Na Vercel, cada execução tem até 60 segundos: a fila guarda onde parou (a página, o próximo pedido da navegação, as cartas já lidas e, na listagem com a página de cada card, a página lida e o card onde parou) e a própria execução chama a continuação. **Coleta educada:** o CRM se identifica no User-Agent (`VeroCRM-Coletor/1.0`, com o site da Vero), sem rotação de IP nem disfarce; endereços da rede local e da nuvem são recusados. **LGPD:** só dados de oferta das cartas; nenhum dado pessoal é coletado.

**Configurações (administrador, Contemplada › Configurações).** Página própria do módulo, no menu lateral e nas abas (antes ficava no fim de Parceiros e coleta): comissão padrão (onde a régua começa, de 0 a 10%) e base; coleta diária ligada ou desligada; limite da queda brusca (10 a 90%; o aviso vai para o sino); aprovadores das compras pela LP (padrão: os administradores); responsável pelas compras aprovadas; comunidade (número do WhatsApp Lite, link de convite, grupo de avisos e os dois modelos de mensagem); aviso das cartas da LP no WhatsApp (ligado ou desligado, número do WhatsApp Lite e o grupo reconhecido pelo link de convite, com a mensagem de teste).

**Compras de cartas contempladas (Contemplada › Compras).** A Vero compra cotas contempladas de quem quer vender; fica separado das propostas de venda.

- **Entrada:** manual (a equipe cadastra e a compra entra **em análise**) ou pela **LP de compra** (`POST /api/publico/compra-contemplada`, `docs/INTEGRACOES.md` §22), que fica **aguardando aprovação**. Cada aprovador recebe um e-mail com os dados da cota, o extrato anexo e os botões **Aprovar** e **Recusar** (link pessoal, válido por 15 dias, que abre uma página de confirmação; repetir o clique só mostra a decisão já tomada). Quem aprova também decide pela tela. Aprovada, a compra entra no painel em análise, ligada ao cadastro com o mesmo telefone ou e-mail (ou a um cadastro novo) e com o responsável das compras; recusada ou sem resposta, **nada entra no CRM**. Na entrada pela LP, o vendedor que informou o e-mail recebe a confirmação com o código e os próximos passos (até 3 por endereço em 24 horas), e o grupo de avisos escolhido no WhatsApp recebe a carta (sem telefone nem e-mail do vendedor), pela fila dos avisos, com novas tentativas se o envio falhar; os dois ficam no histórico da compra.
- **Funil** (kanban e lista): Em análise → Proposta enviada → Em negociação → Comprada (pede o valor) ou Perdida (pede o motivo). Os totais de cada etapa mostram a quantidade, as ofertas da Vero, o valor pedido pelos vendedores ainda sem oferta e o crédito.
- **Detalhe:** vendedor, cota (administradora, segmento, grupo e cota, contemplada, crédito, parcelas pagas e restantes, parcela, saldo devedor, valor já pago), valor pedido, oferta e validade, responsável, extrato (para baixar) e histórico.
- **Leitor de extrato:** o PDF ou a foto do extrato é lido pela IA do CRM (Claude ou Gemini, o escolhido em Integrações › IA); o texto colado é lido pela IA ou, sem ela, por padrões. Preenche só os campos da cota (nada de dado pessoal).
- **Proposta de compra por link** (sem PDF): exige o valor da oferta; a página `/compra/<código>` mostra a cota, a oferta, a validade e os 4 passos (análise do extrato e da cota, proposta e aceite, transferência da cota, pagamento). O vendedor **aceita on-line**: a compra vai para negociação e o responsável e o líder são avisados. As aberturas do vendedor ficam registradas (o "Ver a página" da equipe não conta); renovar o link invalida o anterior; oferta vencida não pode ser aceita.

## 28. Engenharia de Vendas: painel, radar, captação social, campanhas, agentes e custos

Menu próprio, no topo, **só para o administrador** (módulo `engenharia`, em `ADMIN_ONLY`). No painel, só o gasto por campanha (tabela `ev_spend`) e as tarifas (`settings.engenharia_vendas`) são informados aqui; o resto é lido do CRM. Regras em `server/services/engenharia.js`, tela em `public/js/views/engenharia.js`, contas testadas em `test/engenharia.test.js`.

**Painel.** Período (dia, semana, quinzena, mês vigente ou datas) comparado com o anterior de mesmo tamanho:

| Indicador | Conta |
|---|---|
| Lead | Cadastro novo no período (mesclados não contam) |
| MQL | Triagem concluída com interesse, na data em que foi concluída |
| SQL | Qualificação concluída ou R1 agendada, na primeira das duas datas |
| Cliente novo | Primeira venda não cancelada do cadastro; as seguintes são **expansão** e não dividem o CAC |
| Custo por lead | Gasto lançado por campanha ÷ leads que chegaram por essas campanhas |
| Custo por MQL, por SQL e CAC | Custo total do período ÷ MQL, SQL ou clientes novos do período |
| Custo por ligação | Ligações pelas tarifas (por chamada, por minuto ou as duas) ÷ ligações feitas |
| Custo por mensagem | Mensagens da API oficial pelas tarifas ÷ mensagens enviadas por ela. O WhatsApp Lite não cobra por mensagem |

- Quem pula uma etapa conta nas anteriores, com a data da etapa seguinte.
- Os indicadores contam pela data de cada evento; o **funil** e a tabela por frente seguem quem **entrou** no período.
- **Custo total** = anúncios + ligações + mensagens + IA + categorias do Financeiro escolhidas em Custos e tarifas (pela data de vencimento; por padrão, o grupo Marketing e vendas).
- **Anúncios não contam duas vezes:** vale o maior valor entre o lançado por campanha e a categoria de tráfego pago do Financeiro. O que passa do lançado aparece como "Anúncios sem campanha".
- **Sem tarifa, sem custo inventado:** o valor fica de fora, e o painel mostra o que falta e onde informar.

**Campanhas.** Gasto por campanha e período (lançamento manual; um gasto de vários dias entra na proporção dos dias do período), com leads, MQL, SQL, R1, vendas, crédito, custo por etapa e CAC. O gasto se liga aos leads pelo **nome da campanha**: a `utm_campaign` ou o nome na plataforma do primeiro contato, sem diferenciar maiúsculas, acentos e espaços. Abrindo a campanha, cada lead aparece com o seu custo: a parte dele no anúncio mais ligações, mensagens e IA.

**Agentes.** O que cada agente (P1 a P6) faz, a situação real, o que gerou no período e o **acerto**. P1 e P2 são a IA do WhatsApp (ligada e configurada em Integrações); P3 e P4 preparam e uma pessoa aprova ("Com a sua aprovação"); P6 são as regras de duplicados e a roleta; P5 ainda não tem motor ligado ao CRM. Acerto = decisões certas ÷ decisões que uma pessoa conferiu (`ev_reviews`, uma por decisão). Sem conferência, aparece "nada conferido".

### 28.1 Radar de Leads

Toda a base (cadastros do CRM e pessoas da captação que ainda não viraram lead) em uma tabela só, atualizada a cada minuto. Regras em `server/services/engenharia-radar.js`, tela em `public/js/views/engenharia-radar.js`.

- Colunas: nome, telefone, e-mail, origem e agente (Inbound/P1, Outbound/P3…), pontos de contato, ligação, WhatsApp, persona, retorno, data do último envio de WhatsApp e DM. Ponto de contato = o que **nós** fizemos: ligação, mensagem enviada ou DM enviada.
- Cores, por canal e geral: **verde** = respondeu ou atendeu; **amarelo** = contato feito, dentro do prazo de espera; **vermelho** = a pessoa espera a nossa resposta há mais de 15 minutos, ninguém chamou, sem retorno depois do prazo (48 h) ou do limite de tentativas, ou pediu para sair; **vazio** = sem contato no canal. Prazo e tentativas são ajustáveis (`settings.engenharia_radar`).
- Filtros por canal, persona, cor, resposta e origem, com ordenação. Abrindo a pessoa: histórico com o texto de cada mensagem, o número usado, a conferência "O agente acertou?" e a trilha.

### 28.2 Garimpo Social (P3)

Cinco etapas, com origem e trilha de cada pessoa. Regras em `engenharia-regras.js` (funções puras) e `engenharia-social.js`; tela em `public/js/views/engenharia-social.js`.

1. **Hashtags:** importa posts (CSV, Excel ou JSON), ordena por volume de comentários e lista onde coletar. Sorteio e post fora do tema não entram na conta.
2. **Comentário padrão:** exemplos do que interessa, com palavras obrigatórias e proibidas, semelhança mínima e campo de teste.
3. **Perfis:** importa comentários, sugere quem combina e deixa o resto em dúvida. Ruído **não é guardado**. Separar conta como acerto do agente; descartar uma sugestão, como erro.
4. **Enriquecer:** nome, bio, telefone, e-mail e cidade, só do que é público ou informado pela pessoa. Quem já é contato do CRM é reconhecido e não recebe mensagem fria.
5. **Envio:** situação de cada pessoa, da fila do Caçador ao CRM.

### 28.3 Interação do Perfil (P3)

Comentários nos nossos posts e DMs. Quatro etapas ligadas e desligadas **separadamente** (começam desligadas): captura pela integração, resposta automática, triagem e encaminhamento ao CRM. Gatilhos por palavra e por post preparam a resposta pública (com variações) e a DM; a mensagem fica para aprovar. Entrada à mão, por planilha ou por `POST /api/integracoes/n8n/instagram` (token do n8n), que só registra com a captura ligada. O mesmo evento não entra duas vezes.

**Instagram conectado** (`docs/INTEGRACOES.md` §24): os comentários e as DMs entram sozinhos e a mensagem aprovada sai pelo botão **Enviar pelo Instagram**; a resposta que a própria pessoa escreve e assina sai por **Enviar agora**, sem a etapa de aprovação. Tudo dentro dos limites da Meta (uma DM por comentário em até 7 dias; conversa aberta por 24 horas). A resposta da pessoa continua a mesma conversa. Com a **busca 24 horas** ligada, as mensagens entram mesmo com o CRM fechado; ela só busca, nunca envia.

### 28.4 Caçador Outbound (P4)

Fila própria do contato frio, separada da Interação. Cada mensagem é escrita para a pessoa, cita o gatilho real e não repete as últimas 90. Aprovar exige passar nas travas: até 3 linhas, uma pergunta, no máximo um emoji, sem promessa de contemplação, sem "aporte" nem "CET", Ana identificada como assistente virtual. Ritmo por canal: 20 por dia, 2 a 6 minutos entre envios, segunda a sexta das 8h às 20h e sábado das 9h às 13h no fuso do lead. Resposta com interesse cria o lead com a origem e a conversa.

**Vale para os três:** nada é enviado sozinho (aprovar e mandar enviar são de uma pessoa); quem pede para sair sai de todas as filas e não volta por outra planilha; mesclar cadastros leva a captação junto e anonimizar apaga os dados. Tabelas `ev_posts`, `ev_patterns`, `ev_profiles`, `ev_comments`, `ev_triggers`, `ev_events`, `ev_dms`, `ev_messages`, `ev_reviews` e `ev_log`. Testes em `test/engenharia-social.test.js` e `test/instagram.test.js`.

## 29. Guia Blog: posts, números por post, Mercado e blogs parceiros

Menu lateral, grupo **Blog** (módulo `blog`: líder e administrador; o consultor não vê): **Posts**, **Mercado** e **Blogs parceiros**; a **Configuração** fica nas abas da guia (só administrador). Integração e regras técnicas em `docs/INTEGRACOES.md` §25.

- **Posts** (`#/blog/posts`): indicadores do período (no ar e agendados, em produção, acessos, **no ar sem acesso**, curtidas e compartilhamentos, cliques para as LPs, leads do blog); gráfico de acessos por dia; filtros por período (7, 30, 90 e 365 dias), situação, categoria, origem (próprio, Mercado, parceiro, arquivo do blog) e busca; tabela com capa, título, situação, acessos (período e total), curtidas, cliques na LP, leads e última alteração. Aviso no topo quando o blog ainda não se conectou ou não sincroniza há mais de 30 minutos.
- **Editor** (`#/blog/posts/novo` e `#/blog/posts/<id>`): título, endereço (gerado do título, editável), resumo, resposta rápida, texto em Markdown com **Escrever/Visualizar**; ao lado: Publicação (categoria, tipo, autor, data, destaque, agendar), Capa (JPEG, PNG, WebP ou GIF até 3 MB), Chamada para a LP (LP cadastrada, título, texto e botão), Ferramentas e materiais do blog, SEO (título, descrição, `noindex`), Fonte (nome e link) e Números do post (acessos, curtidas, compartilhamentos, cliques e leads, com os últimos 30 dias). Ações: salvar, enviar para revisão, publicar, agendar, voltar para rascunho, arquivar, restaurar e excluir (só quem nunca foi publicado). Sair com alterações não salvas pede confirmação.
- **Situações:** rascunho → revisão → agendado ou publicado → arquivado. Publicar exige ao menos 300 caracteres de texto e uma categoria do blog. Agendado entra no ar sozinho na hora marcada (o blog atualiza em até 2 minutos).
- **Mercado** (`#/blog/mercado`): notícias coletadas das fontes de mercado (e as coladas pelo link), com filtros de situação (novas, validadas, descartadas, viraram post) e tema; em cada uma: **Validar**, **Comunidade** (texto pronto para o grupo, editável), **Criar post** (resumo com crédito ou texto com IA) e **Descartar**. Abaixo, as fontes (site, RSS achado, temas, palavras-chave, última coleta e erro) e **Coletar agora**.
- **Blogs parceiros** (`#/blog/parceiros`): o mesmo fluxo para os blogs dos parceiros, separado no menu. Cada parceiro pode ser marcado como **autorizou por escrito republicar os textos na íntegra**; sem essa marca, só resumo com link. Aviso de direitos autorais no topo.
- **Configuração** (`#/blog/configuracao`, administrador): endereço do blog, **Gerar token de conexão** (mostra as linhas `CRM_URL=` e `CRM_BLOG_TOKEN=` para o `.env` do blog), comunidade do WhatsApp (instância, grupo e modelo do texto), IA para os rascunhos (Claude ou Gemini, a configurada em Integrações) e coleta automática (ligada e intervalo de 3, 6, 12 ou 24 horas).
- **Integrações:** o cartão **Blog** (grupo Marketing) mostra a situação da conexão e abre a Configuração.
