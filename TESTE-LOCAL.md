# Vero Consórcios — instalação local e roteiro de testes

CRM, simulador e landing page rodando juntos na sua máquina, como seria no ar: o visitante se cadastra na LP, o lead
cai no CRM e é distribuído pela roleta; o especialista gera a proposta no simulador e ela volta para o CRM.

## 1. Instalar

1. Instale o **Node.js 22 LTS ou superior** em <https://nodejs.org> (botão "LTS"). Não há outra dependência.
2. Descompacte o arquivo `vero-consorcios-local.zip` numa pasta (ex.: `Documentos/vero-consorcios`).
3. Inicie:
   - **Windows:** dois cliques em `iniciar-windows.bat`;
   - **Mac ou Linux:** no Terminal, dentro da pasta, rode `./iniciar-mac-linux.sh`;
   - ou, em qualquer sistema: `npm run local`.
4. O navegador abre a landing page. Os endereços:

| O quê | Endereço | Acesso |
|---|---|---|
| CRM | <http://localhost:3000/> | `admin@demo.local` · senha `demo12345` |
| LP Consórcios (geral) | <http://localhost:3000/lp/> | pública |
| LP Planejamento | <http://localhost:3000/lp/lp-planejamento.html> | pública |
| Simulador | <http://localhost:3000/simulador/> | aberto pelo CRM |

Outros usuários da demonstração (mesma senha): `gestora@demo.local` (líder), `consultor1@demo.local` e
`consultor2@demo.local` (especialistas, participam da roleta), `leitura@demo.local` (somente leitura) e
`novo@demo.local` (especialista recém-contratado: troca a senha no primeiro acesso e segue a trilha de integração).

Na primeira execução o banco `data/local.db` é criado com dados fictícios. Para recomeçar do zero, pare o servidor
(Ctrl+C) e apague `data/local.db` (e `data/local.db.key`). Para começar sem dados de demonstração e criar o seu
administrador: `LOCAL_VAZIO=1 npm run local` (Windows: `set LOCAL_VAZIO=1` antes).

Use dois navegadores (ou uma janela anônima) para ver ao mesmo tempo o administrador e um especialista.

## 1.1 Testar numa máquina virtual (opcional)

Use uma máquina virtual (VM) para testar num computador "limpo", sem mexer no seu, ou para deixar o sistema no ar
para outras pessoas. A pasta já traz o instalador `deploy/instalar-ubuntu.sh` (Node.js, serviço que sobe sozinho,
dados de demonstração e, com domínio, HTTPS automático) e o `Vagrantfile` (VM local com um comando).

**Opção A — VM no seu computador, automática (VirtualBox + Vagrant)**

1. Instale o [VirtualBox](https://www.virtualbox.org/wiki/Downloads) e o [Vagrant](https://developer.hashicorp.com/vagrant/install).
2. **Windows:** dois cliques em `iniciar-vm-windows.bat` (dentro da pasta `vero-consorcios`).
   **Mac/Linux:** no terminal, entre na pasta onde está o arquivo `Vagrantfile` (`cd vero-consorcios`) e rode `vagrant up`.
   Na primeira vez ele baixa o Ubuntu 24.04 e instala tudo (cerca de 5 a 10 minutos).
   Se aparecer "A Vagrant environment or target machine is required", o comando foi rodado fora da pasta do `Vagrantfile`.
   Descompacte o zip antes (botão direito › Extrair tudo); o atalho não funciona com o zip ainda aberto.
   A janela do atalho fica aberta no fim (com as mensagens e o endereço); se algo falhar, copie o texto dela.
3. Acesse no navegador do seu computador: <http://localhost:8080/> (CRM), <http://localhost:8080/lp/> e
   <http://localhost:8080/simulador/>. Login: `admin@demo.local` · `demo12345`.
4. `vagrant halt` desliga a VM; `vagrant up` liga de novo; `vagrant destroy` apaga tudo para recomeçar do zero.

**Opção B — VM no VirtualBox, passo a passo (sem Vagrant)**

1. Baixe o Ubuntu Server 24.04 em <https://ubuntu.com/download/server> e crie uma VM no VirtualBox (2 GB de RAM, 20 GB de disco).
2. Em Configurações › Rede › Avançado › Redirecionamento de portas, crie a regra: porta do hospedeiro 8080 → porta do convidado 3000.
3. Instale o Ubuntu (marque "Install OpenSSH server"), copie o zip para a VM (ex.: `scp -P 2222 vero-consorcios-local.zip usuario@localhost:`,
   com mais uma regra 2222 → 22) e, dentro da VM: `unzip vero-consorcios-local.zip && cd vero-consorcios && sudo bash deploy/instalar-ubuntu.sh`.
4. Acesse <http://localhost:8080/> no seu computador.

**Opção C — VM na nuvem, como seria "de verdade" (recomendado para o teste completo)**

Uma VM na internet permite testar o que depende de endereço público: a LP hospedada na HostGator enviando leads, o link da
ficha aberto no celular do cliente, o Google Agenda (o Google exige um endereço de retorno) e o e-mail.

1. Contrate uma VM Ubuntu 24.04 com 1 a 2 GB de RAM (ex.: VPS da HostGator, DigitalOcean, AWS Lightsail ou Google Cloud).
2. No DNS do seu domínio, crie um registro **A** `crm` apontando para o IP da VM (ex.: `crm.veroconsorciosbr.com.br`).
3. Envie o zip para a VM (`scp vero-consorcios-local.zip root@IP-DA-VM:`) e, nela:
   `unzip vero-consorcios-local.zip && cd vero-consorcios && sudo DOMINIO=crm.veroconsorciosbr.com.br bash deploy/instalar-ubuntu.sh`
4. Pronto: <https://crm.veroconsorciosbr.com.br/> com certificado HTTPS automático. Para começar sem dados fictícios, use `DEMO=0`.
5. Google Agenda, SMTP e origens da LP ficam em `/etc/vero-consorcios.env` (exemplos comentados no arquivo) ou nas telas de
   Configurações; depois de alterar o arquivo: `sudo systemctl restart vero-consorcios`.

**Opção D — Windows Sandbox (rápido, Windows 10/11 Pro)**

Ative "Área Restrita do Windows" em Recursos do Windows, abra-a, copie o zip para dentro, instale o Node.js 22 LTS e dê dois
cliques em `iniciar-windows.bat`. Ao fechar a área restrita, tudo é apagado.

## 2. Roteiro de testes

### A. Landing page → CRM (simulador da LP)

1. Abra <http://localhost:3000/lp/>, escolha **Imóvel** (ou Veículo), ajuste o valor e clique **Simular agora**.
2. Preencha nome e sobrenome, e-mail, celular, preferência de contato e horário; marque os dois aceites; envie.
3. No CRM (`admin@demo.local`), abra **CRM**: o card aparece em **Tentativa de contato**, já com um especialista.
   - Origem: **Landing page**; campanha "LP · Simulador Imóvel" (ou a `utm_campaign` do link).
   - Negócio com **objetivo Aquisição**, categoria, crédito (e parcela, se simulou pela parcela) e a temperatura.
   - Preferência de contato e horário na ficha (2. Origem); anotação com o resumo da simulação.
4. Entre como o especialista escolhido (`consultor1` ou `consultor2`): ele recebe a notificação "Novo lead para você" e
   a tarefa **Primeiro contato** na agenda, com prazo de 1 hora.
5. Repita escolhendo **Investimento**: o negócio entra com **objetivo Alavancagem**.

### B. Landing page → CRM (Mecanismo de Alavancagem Financeira)

1. Na LP, vá até **Soluções › Mecanismo de Alavancagem**, ajuste o crédito e clique **Montar estratégia de alavancagem**.
2. Preencha os dados, "quando pretende iniciar", contato e horário; aceite e envie.
3. No CRM: lead em **Tentativa de contato**, **objetivo Alavancagem**, categoria imóvel, prazo pela resposta
   ("De imediato" ou "1 a 3 meses" = curto; "6 a 12 meses" = médio) e a simulação mostrada na anotação.
4. Envie de novo com o **mesmo telefone ou e-mail**: o cadastro **não é duplicado** (recebe a nova origem). Se o
   objetivo for diferente do negócio aberto, um **segundo negócio** é criado para o mesmo cliente.

### C. Distribuição (roleta)

- A roleta distribui **na hora** em que o lead chega (participantes em **Prospects e leads › Roleta**).
- Desative todos os participantes e envie um lead pela LP: ele fica na **fila** e administradores e líderes recebem
  aviso. Reative um especialista: em até **15 minutos** a rotina distribui a fila sozinha (ou distribua manualmente).
- Leads sem contato no prazo aparecem em **Prospects e leads** para redistribuição.

### D. Qualificação, temperatura e R1

1. Abra o negócio, **Editar qualificação**: complete objetivo, prazo, parcela e lance; a temperatura muda
   (quente: prazo curto + valor + lance ou parcela).
2. **Anexar transcrição da R1**: use um .txt com linhas "Descrição: valor" (ex.: `Crédito desejado: R$ 300.000,00`,
   `Prazo desejado: curto`, `Origem do lance: FGTS`) ou o modelo em Excel; confira e aplique.

### E. Proposta: CRM → simulador → CRM

1. Com o negócio aberto, clique **Gerar proposta** (cadastro ou negócio). O simulador abre com o nome e o WhatsApp do
   cliente e a proposta **PR-…** é criada no CRM como rascunho.
2. No simulador, ajuste administradora, plano, crédito e prazo; clique **Gerar proposta (PDF)** e depois
   **Gerar proposta** na prévia.
3. O PDF é baixado **e enviado ao CRM**: a proposta recebe crédito, prazo, parcela inicial, taxas e adesão; o PDF fica
   em **Documentos** do cliente; o especialista é notificado.
4. No CRM, marque a proposta como **apresentada**: começa a esteira de follow-up (D0 a D10).
5. Pelo menu **Simulador** o simulador abre no **modo simulação**: "Gerar proposta" fica inativo.

### F. Link de cadastro do cliente e pré-venda

1. Na ficha, **Link cadastro** gera o link para o cliente completar os dados (abra-o numa janela anônima).
2. Marque a proposta como **aceita**: abre a pré-venda (link, conferência, termo de adesão com as cotas, contrato,
   pagamento e comprovante). Com o comprovante, a venda vai para **Vendas** aguardando a alocação; o líder confirma
   e o cliente entra no pós-venda (linha do tempo D+N), com as comissões geradas.

### G. Novo especialista (primeiro acesso e integração)

1. Entre como `novo@demo.local` (senha `demo12345`): a plataforma pede a troca da senha provisória antes de tudo.
2. No Painel inicial aparece "Sua integração na Vero": complete Meu cadastro (foto, WhatsApp e cargo), leia "Conheça a Vero"
   (posicionamento, cores e tipografia) e o "Kit do especialista" (WhatsApp Business, LinkedIn e a capa com o logo da Vero).
3. Concluídas as etapas, o treinamento de consórcios (7 módulos) aparece em Treinamentos; ao terminar, a liderança é avisada.
4. Para criar um especialista de verdade: Usuários › Novo usuário (senha provisória e trilha marcadas por padrão).

### H. R1: agendamento, Google Agenda, presença e modelo

1. No Pipeline, arraste um card até **R1** (ou abra o lead e clique em **Ganho**): abre o pop-up "Agendar R1" (cliente,
   e-mail, data, início e término de 15 em 15 minutos, 30 minutos por padrão, título "[R1] Cliente | Vero Consórcios").
   Se faltar a qualificação (objetivo, valor estimado, prioridade e, no consórcio, a categoria), os campos aparecem no pop-up.
2. Com o `config.env` deste pacote, o Google já está configurado: no pop-up clique em **Conectar Google Agenda** (uma vez)
   e depois em **Agendar R1**. O evento entra na sua agenda com o Google Meet, o cliente recebe o convite e a confirmação
   por e-mail (`noreply@`), e o link do Meet fica salvo na R1. Sem o Google, use "Abrir no Google Agenda" e cole o link.
3. **Baixar modelo da R1** (ou Abrir): o modelo oficial da Vero com seu nome, foto, WhatsApp e e-mail e o nome do cliente.
4. **R1 feita:** entre no Meet no horário e peça para alguém de fora da empresa entrar (ex.: um celular sem a sua conta).
   Em até 5 minutos (ou no botão "Verificar presença" da tarefa) a reunião vira "R1 feita" com o horário.
   Só você na sala, ou só colegas da Vero, não conta.
5. Cliente faltou? No bloco **R1** do painel do lead clique em **Não compareceu**: o cartão fica na coluna R1 com a marca
   **NS** (amarela). **Remarcar** abre a nova data e o cartão ganha a marca **R** (azul); o mesmo link do Meet continua valendo.
6. **Concluir** a R1 libera o **Agendar R2** (arraste o card para R2 ou use o bloco R2). Concluir a R2 leva o negócio para Negociação.
7. **Perdido** só aparece liberado depois de registrar uma atividade (Telefone, WhatsApp, E-mail ou Direct) e pede o motivo MP1 a MP9.
8. No painel lateral: engrenagem para **trocar o responsável** (com motivo) e **Editar** no bloco do negócio (área, co-responsável,
   valor estimado e qualificação).

### H3. Calendário e Comunicação

1. **Operacional › Calendário:** veja o seu dia, semana, mês ou um período. Estão ali as R1 e R2, os one-on-ones, as tarefas
   e as atividades registradas. O calendário só mostra: clique num item para ver os detalhes (não dá para agendar por ele).
   Como líder (gestora@demo.local), escolha "Toda a equipe" ou uma pessoa no seletor "Calendário de".
2. **Gestão do time › One-on-ones:** a líder marca o one-on-one com alguém do time; ele aparece no calendário dos dois.
3. **Comunicação › Inbox:** chat interno. "Conversa" fala com uma pessoa; "Grupo" cria um grupo. Anexe arquivos pelo clipe.
   O número vermelho no menu mostra as mensagens não lidas.
4. **Comunicação › Tickets:** "+ Novo ticket" com título, responsável, categoria, prazo, descrição e anexos. O responsável
   começa a atuar, devolve (pedindo o que falta) ou conclui com a entrega; o solicitante responde, reabre ou cancela.
5. **Comunicação › WhatsApp:** na demonstração está em modo de teste (as mensagens ficam só no CRM). Para ligar o número
   oficial, o administrador preenche Configurações › Integrações › WhatsApp da empresa (ou as chaves `WHATSAPP_*` do
   `config.env`) e cadastra o webhook na Meta. No painel do lead, "WhatsApp da empresa" abre a conversa com o cliente.

### H4. Painel do lead, regras do funil, produtos, diagnóstico e IA Vero

1. **Pipeline:** clique no nome de um lead. O painel mostra só a etapa (a troca é no pipeline), **Ganho** (verde) e
   **Perdido** (vermelho), o telefone (clique copia), **WhatsApp da empresa** e **Abrir cadastro completo**.
2. **Detalhes:** ingresso no CRM e primeiro contato (fixos), prazo para agendar a R1 (3 dias após o 1º contato) e a
   previsão de fechamento (altere a data: salva sozinha).
3. **Atividades:** use o bloco "Registrar atividade" (Telefone, WhatsApp, E-mail, Direct, LinkedIn ou Contato); os totais
   por canal ficam no topo. Num lead em "Lead", registrar uma atividade já leva o cartão para "Tentativa de contato".
4. **Regras ao arrastar:** Lead → Tentativa pede o registro da tentativa; Tentativa → Qualificação abre a qualificação com
   "Concluir qualificação"; Qualificação → R1 abre o agendamento da R1; R2 → Negociação pede a proposta (escolha a área:
   consórcio, seguros, planejamento ou investimentos).
5. **Agendas:** contadores (agendadas, realizadas, remarcadas, no-show) e os blocos R1/R2 com Concluir, Não compareceu e Remarcar.
6. **Produtos:** "Adicionar" em cada área (consórcio, planejamento, seguros, investimentos) com a oportunidade, descrição,
   valor (ou faixa de captação) e observação. O topo soma o potencial.
7. **Diagnóstico:** "Realizar diagnóstico financeiro" abre a ferramenta numa nova guia com os dados do cliente; o que for
   preenchido volta ao CRM (a pílula "Vero CRM" no canto mostra "Salvo no CRM"). Também em Ferramentas › Planejamento
   financeiro (escolha o cliente).
8. **IA Vero:** resumo, próximo passo, canal, BANT, SPIN, objeções com resposta para o WhatsApp e o chat com perguntas
   prontas. A liderança cadastra objeções, dicas e mensagens em Ferramentas › Base da IA Vero.
9. **Pipeline › Perdidos** (gestora ou admin): onde cada lead foi perdido e os motivos (MP) por etapa.
10. **Ferramentas:** separadas por área; o Simulador de consórcio abre com a senha da equipe (a do arquivo original).

### H5. Tela responsiva, filtros do pipeline e painel do lead v5

1. **Tamanhos de tela:** redimensione a janela (ou abra num notebook e num monitor grande): letras, colunas do pipeline e o
   painel do lead acompanham a largura; entre 761 e 1279px o menu começa recolhido.
2. **Pipeline › Filtros:** a busca, a ordenação e o botão Filtros ficam numa linha. Escolha área, etapa, data de criação ou
   valor mínimo/máximo: os filtros aparecem como etiquetas (o "×" remove).
3. **Painel do lead:** o ícone ao lado do nome abre o cadastro completo; telefone, WhatsApp, Ganho e Perdido ficam na mesma linha.
4. **IA Vero › Chat:** clique em "O que foi combinado" ou escreva uma pergunta e tecle Enter. O relógio mostra as conversas
   anteriores, o lápis inicia uma nova e "N fontes" lista o que a IA consultou. Veja também Análise e Resumo.
5. **Agendas:** o botão "Agendar R2" fica bloqueado até a R1 ser concluída.
6. **Arquivos:** "Anexar arquivo" com tipo (extrato, apólice, carteira...), descrição, objetivo e observações.

### H6. Painel 360, recomendações, propostas e BI do time

1. **Painel inicial:** o botão de filtro (canto direito) troca o período (dia, semana, quinzena, mês ou data). Confira os 7
   indicadores, o gráfico de ganhos/perdidos, o calendário de 5 dias, o pipeline horizontal (leads, R$ e TMA) e os insights.
2. **Painel do lead › Recomendações:** preencha nome e telefone numa linha e clique em **+**: o cadastro abre com "Indicado
   por". Salve: o kanban abre com a etiqueta **Indicação** no cartão; volte ao lead de origem e veja a linha verde.
3. **Propostas:** alterne **Kanban** (colunas Dia 0 a Dia 14) e **Lista**. Em uma proposta, abra **Opções › Link da proposta**,
   copie o endereço e abra numa janela anônima (ou no celular): a página segue o modelo do PDF e, ao voltar, o status muda para
   **Lido**, com tempo e acessos. Na página, escreva uma dúvida e toque em **Tirar dúvidas** (aparece no CRM, com tarefa); depois
   toque em **Avançar**: a proposta fica aceita e a página leva à ficha cadastral da pré-venda.
4. **Gerar PDF** abre a versão para imprimir/salvar em PDF; **WhatsApp** abre o modelo da mensagem do passo da régua.
5. **Nova proposta › Consórcio › Carta contemplada:** informe crédito, entrada e parcelas restantes.
6. **Gestão do time › BI** (líder ou administrador): troque período, colaborador e área; abra "Como cada indicador é
   calculado" no fim da página.

### H7. Diagnóstico pelo lead, cadastro em blocos, triagem e tarefas de aproximação

1. **Novo lead** (botão do topo): veja os blocos Dados, Origem, Área e Geral. Digite um telefone já usado por outro cliente e
   saia do campo: aparece o alerta, mas o cadastro salva normalmente (com o aviso dos códigos parecidos).
2. **Painel do lead › Atividades › Registrar:** escolha o canal; o resultado muda conforme o canal. Escolha "Não atendeu" e a
   próxima ação "Nova tentativa" com data: na aba **Tarefas** aparece a tarefa com a etiqueta **Aproximação**, sem Cancelar.
   Clique em **Concluir**: o mesmo registro abre (o que foi feito, resultado, próxima ação).
3. **Qualificação › Triagem:** responda as 6 perguntas com interesse "Sim" e salve: o lead vai para Qualificação. Tente
   agendar a R1 num lead sem triagem: o agendamento pede as 6 respostas.
4. **Agendas:** data em destaque, Concluir na linha de cima, Remarcar e Não compareceu abaixo e "Confirmar presença".
5. **Diagnóstico:** em **Ferramentas › Planejamento financeiro › Diagnóstico financeiro**, escolha o cliente: o painel abre na aba Diagnóstico. No lead
   da demonstração com diagnóstico concluído, veja Nota/Estrela Vero, Bússola e Matriz e clique em **Gerar proposta**
   (Modelo de implementação ou Plataforma Exclusiva). Abra `ferramentas/diagnostico-financeiro.html` direto: aparece a trava.
6. **Propostas › Gerar proposta** no painel: Consórcio abre o simulador; Planejamento só com diagnóstico concluído; Seguros e
   Investimentos desabilitados. Em qualquer proposta, o botão **Opções** abre Link, PDF e WhatsApp.
7. **Menu:** grupo **Ferramentas e Treinamentos** só com os itens Ferramentas e Treinamentos; **Gestão do time** com
   Organograma, Dashboard, BI e Distribuição de leads.
8. **BI:** No-show R1 e R2 separados, TMA (tempo na etapa) e TME (sem atividade) em horas, taxa de conversão e receita com
   planejamento. Aceite uma proposta de planejamento e veja a receita subir.
9. **Ferramentas (Simulador e Diagnóstico Vero v1):** em **Ferramentas**, Consórcio mostra só o **Simulador de consórcio** e
   Planejamento só o **Diagnóstico financeiro**. No simulador, escolha o cliente: a nova guia mostra "Simulação para
   <cliente>" e, depois da senha da equipe, nome, telefone e e-mail do cliente entram nos campos dele. O mesmo acontece em
   **Gerar simulação** (aba Propostas da página do lead, que também registra a simulação) e no botão **Simulador de
   consórcio** do painel lateral. Para trocar os arquivos: `node scripts/build-tools.js --diag Diagnostico-Vero.html --sim
   Simulador_Consorcio_Vero.html`.
10. **Integrações e WhatsApp Lite** (dados de demonstração em modo de teste):
    - **Integrações** como administrador: cartões em Mensageria, Voz, Marketing, Produtividade e Sistema. Como
      `consultor1@demo.local`: só WhatsApp Lite, Instagram e LinkedIn (em breve) e Google Agenda.
    - **Conectar como no WhatsApp Web** como `consultor2@demo.local`: em **Comunicação › WhatsApp**, clique em **Conectar
      meu WhatsApp**: o QR Code aparece ao lado das instruções. Use **Simular leitura** (modo de teste) e veja "WhatsApp
      conectado".
    - **WhatsApp Lite** em Integrações como `consultor2@demo.local`: "Meu WhatsApp" do Especialista 1 aparece com "Só ver" e o
      número que você acabou de conectar aparece como seu. No menu ⋯, **Acesso dos membros**: mude o Especialista 1 para
      "Só ver" ou "Ver e enviar" e use "Acesso para todos".
    - **Comunicação › WhatsApp** como `consultor1@demo.local`: filtros Todas / Não lidas / Minhas, iniciais do responsável
      (ED) e etapa do lead em cada conversa. Abra uma conversa do "Meu WhatsApp": envie texto com emoji, um anexo
      (até 3 MB) e, se o navegador permitir o microfone, um áudio. Clique em **Ver**: aba Lead (Agendar R1, Gerar proposta,
      Fechamento), IA Vero e Histórico.
    - **Pipeline:** os cartões de Felipe Rocha, Henrique Dias e Lucas Ferreira mostram o ícone do WhatsApp; clique para
      abrir a conversa.
    - Como `consultor2@demo.local`, as conversas do número do Especialista 1 aparecem só para leitura e o **Ver** explica que
      o lead é de outro especialista.
11. **Agente de IA no WhatsApp** (dados de demonstração):
    - **Integrações › Agente de IA** como administrador: número central "Central Vero", números dos últimos 30 dias, horários
      da R1, critério de fit, o provedor (Gemini por padrão; troque para Claude e veja os campos mudarem) e o aviso de que
      falta a chave (para a IA responder de verdade, crie a chave grátis no Google AI Studio e cole no campo "Chave da API
      do Gemini"; com a chave, "Buscar os modelos da conta" lista os modelos disponíveis).
    - **Comunicação › WhatsApp** como `consultor1@demo.local`: **Juliana Prado** está com a marca **IA** e a faixa **IA
      atendendo** (teste **Assumir conversa** e **Devolver para a IA**); **Ricardo Souza** já teve a triagem feita e a R1
      agendada pela IA (etapa R1 no pipeline) e está "Com o especialista".
12. **WhatsApp real e agente de IA no seu computador (antes da VPS):** siga `deploy/whatsapp-lite/teste-no-computador/LEIA-ME.md`
    (Docker Desktop, conectar o número pelo QR Code, chave do Gemini e modo de teste com o número que faz o papel de lead).

### H8. LPs ligadas ao CRM e rastreio (UTM)

1. Abra <http://localhost:3000/lp/?utm_source=meta&utm_medium=pago_social&utm_campaign=consorcio_imovel_2026-11> (LP
   Consórcios), simule e envie seus dados. No CRM, o lead aparece no pipeline com origem **LP (landing page)**, área
   Consórcio e a nota **Formulário da LP** (aba Notas) com a simulação e a campanha.
2. Abra <http://localhost:3000/lp/lp-planejamento.html>, responda as 4 perguntas e envie: lead com área **Planejamento
   financeiro** e as respostas (objetivo, prazo, renda e se consegue guardar) na nota. Como você entrou antes pelo link da
   Meta, a nota mostra esse "primeiro contato com a Vero".
3. **Ferramentas › LPs e rastreio:** gere um link com UTM, veja o desempenho por LP, fonte ou campanha, cadastre uma LP nova
   (ex.: Seguros) em **Editar LPs** e baixe o arquivo da LP já com o endereço do CRM.

### H2. Menu lateral e Gestão do time

1. O botão no canto superior esquerdo recolhe o menu (fica só o símbolo da Vero e os ícones); clique de novo para expandir.
2. Entre como **gestora@demo.local** ou admin: **Gestão do time › Organograma** (quem lidera quem, com os números do mês;
   botão One-on-ones) e **Dashboard** (leads, tentativas, R1 agendadas/feitas, no-show R1 e R2, remarcações, R2, vendas, SLA e
   motivos de perda).

### I. Planos, proposta e nova versão

1. Planos: cada plano tem código (ex.: HS-IMV-200) e chave Ativo/Inativo; só os ativos aparecem na proposta e no simulador.
   **+ Novo plano** abre o cadastro em blocos (Administradora, Características, Modalidade de parcelas, Lances, Crédito e
   Observações); **Ver** mostra a ficha do plano. Teste os filtros (segmento, novo ou em andamento, comitê, faixa de crédito)
   e a ordenação (ex.: crédito máximo, decrescente).
2. Gerar proposta: no simulador escolha a administradora e o plano. Taxas, seguro, adesão, reajuste, modalidades, lances e
   fidelidade vêm do plano (travados); informe o crédito e a **estratégia**. Um crédito fora do incremento mostra o motivo
   embaixo do campo. "Outros" libera as condições.
2a. Administradoras: **Editar** tem o dia da assembleia e o limite de subida; **Documentos** anexa contrato, termos e e-mails.
3. Na proposta, **Criar nova versão**: o simulador abre com as condições anteriores e o botão **Atualizar proposta**; o PDF
   e os novos valores entram na mesma proposta como versão 2.

### J. Ficha do cliente (link)

1. Abra o link da ficha numa janela anônima: aparece, no centro da tela, "Olá, Nome Sobrenome" e o pedido dos 4 últimos
   dígitos do celular; depois a ficha abre também centralizada.
2. Deixe um campo obrigatório vazio e clique em Salvar: ele fica em vermelho e o que foi digitado continua lá.
3. Documentos obrigatórios: identificação e comprovante de endereço, em foto ou PDF.
4. Na pré-venda, **Enviar para o cliente por e-mail** dispara na hora o e-mail de `noreply@veroconsorciosbr.com.br`
   (SMTP do `config.env`). Sem SMTP, mostra o e-mail pronto para copiar.

### K. Colaboradores, Central de documentos e Relatórios

1. **Colaboradores** (menu Administração): abra "Gestora Demo (líder)" e veja identificação, organização, contrato CLT e
   jornada, remuneração híbrida, benefícios e descontos, contrato anexado e histórico. Em "Editar cadastro", troque o
   modelo para PJ: aparecem razão social e CNPJ e somem os campos de jornada.
2. **Central de documentos**: pastas padrão; "Fiscal e tributário › Certidões negativas" tem uma certidão vencendo e o
   "Alvará" está vencido (alerta no topo e no sino). Abra um documento: baixar, enviar nova versão e ver as anteriores.
3. **Relatórios**: como administrador, veja Financeiro › "Saldos, projeção e excedente de caixa" e exporte em Excel; como
   `consultor1@demo.local`, só aparece "Meu desempenho", sem botão de exportar.
4. **Conexão BI**: Configurações › Integrações › Conexão BI › Gerar token e abra
   `http://localhost:3000/api/bi/vendas?formato=csv&token=SEU_TOKEN` no navegador.

### L. Pós-venda (tela geral)

1. Menu **Pós-venda**: o topo mostra Funil, NPS, Estratégia de lance, Inadimplência e Indicações; clique em cada um para
   abrir a aba. Na aba Funil, troque entre **Kanban** e **Lista**.
2. **Estratégia de lance**: na cota sem estratégia, **Cadastrar** → "Vai ofertar lance? Sim", tipo Lance livre, 30%,
   embutido 25%, FGTS e um PDF como recibo. **Histórico** mostra os registros numerados com o recibo.
3. **NPS**: veja as barras dos pilares contra a meta, o alerta do detrator (**Registrar tratativa** com o retorno dado ao
   cliente) e o KPI por especialista. Na ficha do cliente (aba Pós-venda), gere uma pesquisa e abra o link no celular:
   as 7 notas de 1 a 5 são obrigatórias; com nota até 8 aparece "o que faltou" e o motivo.
4. **Inadimplência**: na cota em atraso, engrenagem → **Registrar baixa** sem comprovante (fica aguardando a 2ª
   validação). Tente **Validar baixa** com o mesmo usuário (é recusado); entre como `gestora@demo.local` e valide.
   **Histórico** mostra quem registrou e quem conferiu. Teste também **Registro de contato** e **Desfazer baixa**.
5. **Indicações**: com a estratégia de todas as cotas cadastrada, o cliente fica apto. Engrenagem → **Enviar link pelo
   WhatsApp**, copie o link e abra numa janela anônima: cadastre duas indicações (uma com contato por e-mail) e envie.
   De volta ao CRM, o status fica "Respondido", o número de indicações abre a aba Recomendações do cliente e o
   responsável recebe a tarefa e o aviso no sino.
6. Configurações › Geral: nota mínima e score mínimo para indicar, intervalo entre pesquisas e e-mails dos alertas.

### N. Contemplada (cartas contempladas)

Os parceiros, as cartas e as compras da demonstração são fictícios (administradoras Alfa, Beta e Gama).

1. Menu **Contemplada › Painel**: o topo mostra o estoque e a última coleta (a fonte "Ofertas da semana" falhou de
   propósito, e as cartas dela aparecem com o selo **dado desatualizado**). Veja os destaques de imóvel e veículo (ao lado
   da quantidade de cartas disponíveis, o **crédito disponível** somado do segmento), use os
   filtros (**Desejado** com crédito 250.000 e a margem, mínimo e máximo de CET, parcela e entrada) e a ordenação. A tabela é enxuta: a coluna
   Carta traz o segmento e o status embaixo do código, e a Fonte só o parceiro com a data e a hora da extração (o resto
   no balão). Arraste a **régua de comissão** discreta no canto superior direito (0 a 10%, de 0,1 em 0,1; as setas do
   teclado também mudam): a entrada e o CET de todas as cartas mudam, e o Ranking usa a mesma régua.
2. **Junção manual:** marque duas cartas de imóvel da mesma administradora e abra o carrinho: somas e o fluxo "do mês X
   ao Y". Marque uma de outra administradora (ou de veículo): o aviso diz que não podem ser juntadas, e o Simulador não
   deixa gerar a proposta. **Junção automática:** crédito 550.000, entrada disponível e parcela máxima: as opções saem
   ordenadas por CET, sempre da mesma administradora e do mesmo segmento.
3. **Simulador** (do carrinho, na aba Simulador ou em Ferramentas): escolha o cliente. Na etapa 2, clique em **Imóvel**,
   digite o crédito 250.000 (margem ±3%) e **Buscar cartas**: os cartões trazem as opções dentro do pedido (**Cota** ou
   **Junção**, a de menor CET primeiro), com a entrada, a parcela, o CET e o prazo. Troque para 550.000, a entrada de
   **200 mil** (atalho) e a parcela 5.000: aparecem duas junções, uma da Alfa e uma da Beta. Com **Prazo mínimo** 140, a
   da Beta sai (uma das cartas tem 120 meses). Com a entrada 20.000 e a parcela 1.000, nada cabe e o aviso sugere
   aumentar a margem ou a entrada, ou diminuir o prazo mínimo. **Usar esta** leva
   a opção para o resumo; **Escolher as cartas na lista** continua com a escolha manual. Confirme e **Gerar proposta**. Abra o link
   numa janela anônima (o parceiro não aparece) e veja a proposta em **Propostas**.
4. **Comunidade:** ícone do WhatsApp na carta → texto editável → **Disparar** (modo de teste: aparece como simulado) →
   o envio fica no histórico da carta. **Ranking:** em Imóvel, o **Match Perfeito** mostra 4
   cartas no carrossel; embaixo, os quatro blocos com as 5 primeiras (role o bloco para ver as outras). Em Veículo,
   nenhuma carta da demonstração passa de 70 meses, e o bloco do Match avisa.
   **Dupla checagem:** em Parceiros e coleta, **Carta manual** de veículo com crédito 80.000, entrada 20.000, prazo 60 e
   parcela R$ 30: a carta aparece na lista do Painel, mas não no Ranking nem nos destaques (o Ranking diz "1 com valores
   que não fecham ficaram de fora"), e o detalhe dela mostra "parcela abaixo de R$ 50 (erro do site)".
5. **Parceiros e coleta** (`admin@demo.local` ou `gestora@demo.local`): parceiros, configurações (campos por XPath e por
   JSON) e o histórico das execuções. **Novo parceiro** abre o cadastro em blocos (Cadastro, Contatos, Endereço com a busca
   pelo CEP e login do site). No topo da lista, a **barra de filtro**: digite parte do nome, da cidade ou do site de um
   parceiro, escolha **Compram cartas** ou **Inativos** e troque a ordem (coleta mais recente, mais antiga ou nome): a contagem mostra "N de M
   parceiros" e **Limpar filtro** volta à lista inteira. Os sites da demonstração não existem: **Testar** e **Coletar** mostram o erro de acesso
   (é o esperado). A coleta de verdade, com um site de teste, é coberta pelo `npm test`. Como administrador, abra
   **Contemplada › Configurações** (item próprio no menu e nas abas: comissão padrão, coleta diária, alerta de queda,
   aprovadores e comunidade; os alertas da coleta vão só para o sino, sem e-mail).
   **Base de termos** (na mesma tela): em "Como os parceiros escrevem hoje", clique em **Criar termo** numa linha (ex.:
   "Gama Adm. (fictícia)" → "ADMINISTRADORA GAMA (FICTÍCIA)") e salve: o aviso conta as cartas padronizadas e o filtro de
   administradora do Painel junta os nomes. No cartão de um parceiro, **+ Termo** cria um termo só dele (ex.: segmento
   "Linha amarela" → Veículo). Remover o termo devolve as cartas ao nome lido do site.
   **Comunidade pelo link** (administrador, em Contemplada › Configurações): escolha o número, cole um link de convite
   qualquer no formato `https://chat.whatsapp.com/…` e clique em **Reconhecer**: no modo de teste, o CRM acha o grupo de
   avisos da comunidade de teste. **Escolher na lista** mostra "Comunidade › Avisos" primeiro e a comunidade em si
   desabilitada (não recebe mensagens). Com o WhatsApp Lite de verdade, um número fora da comunidade recebe a opção
   **Entrar com o número pelo link**, e o CRM avisa se ele não for administrador do grupo de avisos.
6. **Scraper (HTML da página e navegação):** em Parceiros, **+ Configuração** num parceiro abre o formulário em cinco
   etapas (acesso ao portal, página das cotas, HTML da página, onde estão as cartas e navegação). Os sites da
   demonstração não existem, então **Testar acesso** mostra um erro (é o esperado). Teste pelo HTML: preencha o
   nome e um endereço qualquer (ex.: `https://parceiro.exemplo/cotas`); na etapa 3, **Colar HTML**, cole o exemplo
   abaixo (uma tabela sem `<tbody>`, como muitos portais mandam) e **Usar este HTML**; na etapa 4, cole os caminhos como o
   Chrome copia: carta `//*[@id="cotas"]/tbody/tr[2]`, crédito `//*[@id="cotas"]/tbody/tr[2]/td[2]` e entrada
   `//*[@id="cotas"]/tbody/tr[2]/td[3]`; e clique em **Testar no HTML anexado**: o teste acha as 3 linhas (não só a
   primeira), lista todas as cartas lidas e os **ajustes automáticos**, e **Usar estes caminhos** troca pelos caminhos
   ajustados (`//*[@id="cotas"]/tbody/tr[td]` e `td[2]`). Na etapa 5, escolha **Clique no botão de próxima página
   (XPath)**: aparece o campo do XPath do botão (`//a[@id="prox"]`), o máximo sobe para 10 páginas e o teste mostra a
   próxima página que o coletor pediria. Salve: a lista mostra "botão de próxima página · até N páginas" e o selo **HTML anexado**; ao editar de novo,
   o HTML aparece com o nome, o tamanho e a data (o conteúdo não volta para a tela) e **Remover** apaga o anexo. Na
   etapa 3, "Como pegar o HTML da página" explica como salvar a página de um portal de verdade. A coleta com navegação
   (próxima página, carregar mais, rolar para baixo e `__doPostBack`) é coberta pelo `npm test` com um site de teste.

   ```html
   <html><body><table id="cotas">
     <tr><th>Administradora</th><th>Crédito</th><th>Entrada</th></tr>
     <tr><td>Administradora Alfa (fictícia)</td><td>R$ 100.000,00</td><td>R$ 30.000,00</td></tr>
     <tr><td>Administradora Beta (fictícia)</td><td>R$ 200.000,00</td><td>R$ 60.000,00</td></tr>
     <tr><td>Administradora Gama (fictícia)</td><td>R$ 300.000,00</td><td>R$ 90.000,00</td></tr>
   </table><a id="prox" href="?p=2">Próxima</a></body></html>
   ```
7. **Listagem em cards, URL base e parcela composta:** em **+ Configuração**, preencha o nome e um endereço qualquer
   (ex.: `https://parceiro.exemplo/cartas`); na etapa 3, **Colar HTML** com o exemplo abaixo (dois cards, sem tabela) e
   **Usar este HTML**. Na etapa 4, escolha **Listagem (cards / blocos)**: o XPath do card fica opcional, aparece **Abrir
   a página de cada card** e o aviso de que os campos são opcionais. **Testar no HTML anexado**: o **apanhado geral da
   listagem** mostra 2 cards, 2 com link, o caminho achado sozinho (`//div[contains(@class,"oferta-box")]`) e os campos
   reconhecidos em cada card; a lista traz a coluna **Card** com o código (1001, 1002) e o **Abrir**. No primeiro card,
   a entrada antiga riscada (R$ 54.000,00) não conta (fica R$ 45.000,00) e "3 x R$ 2.897,00 + 76 x R$ 2.059,30" vira
   parcela de R$ 2.091,11 (média ponderada) em 76 meses (o maior prazo, não os 79 do card). Marque **Abrir a página de
   cada card** e teste de novo: no HTML anexado o teste avisa o que a coleta completaria pela página de cada card (grupo
   e cota) e que só o "Testar no site" abre as páginas. Na etapa 5, escolha **Trocar a página no endereço (URL base)** e
   cole `https://parceiro.exemplo/cartas?page=87`: o número sai sozinho (`…/cartas?page=`) e a prévia mostra as páginas
   1, 2… até o máximo (o limite da varredura). Salve: a lista mostra "listagem (cards) + página de cada card · URL base +
   número da página". A coleta de verdade (as páginas `?page=N` até a vazia, a página de cada card, o reaproveitamento na
   coleta seguinte e a retomada quando o tempo acaba) é coberta pelo `npm test` com um site de teste. No detalhe de uma
   carta coletada com parcela composta, **Parcelas no site** mostra a composição como estava no anúncio.

   ```html
   <html><body><div class="lista">
     <div class="oferta-box"><span>Administradora Alfa (fictícia)</span><span>Bens imóveis</span><span>Anúncio 1001</span>
       <div><span>Entrada</span><s>R$ 54.000,00</s> <span>R$ 45.000,00</span></div>
       <div><span>Prazo</span><span>79</span></div>
       <div><span>Parcela</span><span>3 x R$ 2.897,00 + 76 x R$ 2.059,30</span></div>
       <p>Crédito</p><p>R$ 147.000,00</p><a href="/cota/1001">Ver cota</a></div>
     <div class="oferta-box"><span>Administradora Beta (fictícia)</span><span>Bens móveis</span><span>Anúncio 1002</span>
       <div><span>Entrada</span><span>R$ 12.000,00</span></div>
       <div><span>Prazo</span><span>60</span></div>
       <div><span>Parcela</span><span>R$ 750,00</span></div>
       <p>Crédito</p><p>R$ 40.000,00</p><a href="/cota/1002">Ver cota</a></div>
   </div></body></html>
   ```
8. **Tabela: reconhecer campos, nome da coluna, termo de procura, ativar e apagar:** crie um **Novo parceiro** para o teste (ex.: "Parceiro
   Teste") e, nele, **+ Configuração**: preencha o nome e um endereço qualquer (ex.: `https://parceiro.exemplo/cotas`). A
   caixa **Ativa** começa desmarcada (a configuração nova só entra na coleta depois de validada no site). Na etapa 3,
   **Colar HTML** com o exemplo abaixo (tabela com cabeçalho, parcelas juntas e grupo e cota na mesma coluna) e **Usar
   este HTML**: o CRM já **reconhece os campos** e mostra o teste no fim do formulário (nada vai para o formulário antes
   de validar): o tipo da página (Tabela), a tabela
   (`//table[@id="estoque"]`), o mapa (cada coluna, o nome na página, o campo do CRM, como foi ligado, o exemplo e o
   caminho; "Ágio" vira entrada, "Parcelas" com "120x R$ 1.500,00" vira parcelas juntas, "Ação" vira o link de cada
   linha) e a prévia (2 de 2 cartas válidas); grupo e cota saem da mesma coluna pelo termo de procura (`Grupo {valor}` e
   `Cota {valor}`). Clique em **Não validar**: aparece a coluna **Fiel?**; marque só a primeira linha (cada carta) e o
   crédito e **Manter os marcados**: os outros campos ficam em branco e em amarelo na tabela dos campos, com o que foi
   achado como lembrete. **Reconhecer campos** de novo e, agora, **Validar**: tudo vai para o formulário. **Tabela
   incompleta:** cole o mesmo HTML com `<p>Mostrando 1 a 2 de 450 registros</p>` depois do `</table>`: o teste avisa "A
   página diz que tem 450 linha(s), mas este HTML traz só 2." e explica o código-fonte (Ctrl+U). O botão **Reconhecer campos** refaz a busca (no HTML anexado ou, sem ele, no site) e **Modelo padrão de
   campos** lista os nomes que o CRM reconhece. Na tabela de campos, a coluna **Nome da coluna** vem com o nome de cada
   coluna ("Valor do crédito (R$)"; só aparece na tabela, não na listagem nem na API JSON), a coluna **Termo de procura**
   mostra um exemplo em cada campo (`R$`, `{valor}x`…), "Como cada campo é lido" explica as colunas e as travas (prazo até
   300, parcela acima de R$ 300 fora de veículo) e "Mostrar a expressão avançada" mostra a coluna da expressão. **Testar
   no HTML anexado**: "De onde vem cada campo" mostra a coluna de cada campo, "confere com o nome da coluna" e, no grupo e
   na cota, em quantas cartas o termo foi achado. **Dupla validação:** troque o caminho do Crédito para `td[4]` (a coluna
   do Ágio) e teste de novo: as cartas saem iguais, com a nota "Dupla validação — Crédito: o XPath cai na coluna 4
   ("Ágio") nesta página; lida a coluna 3 ("Valor do crédito (R$)") pelo nome." e, no mapa, "lida pela coluna do nome";
   **Usar estes caminhos** devolve `td[3]` ao formulário. Salve: a linha aparece como **inativa**, com o botão **Ativar**. Clique
   em **Ativar**: o CRM testa no site antes; como o site do exemplo não existe, a configuração continua desativada e a
   linha mostra "Não ativada: …" (com um site de verdade, ela ativa e já começa a coleta). Por fim, a lixeira do
   **Parceiro Teste**: a confirmação diz que saem as cartas coletadas e o histórico delas, as coletas, as configurações,
   o HTML e os termos do parceiro (as cartas cadastradas à mão ficam, sem o parceiro). A base viva (a carta que saiu do
   site sai do painel), a ativação aprovada, o aviso só no sino, as travas de prazo e parcela e a **fonte de dados da
   página** (tabela montada por JavaScript, fonte declarada, "Carregar mais" e rolagem que só funcionam com JavaScript,
   lidos até a última carta) são cobertos pelo `npm test` com um site de teste fictício.

   ```html
   <html><body><table id="estoque">
     <thead><tr><th>Administradora</th><th>Tipo</th><th>Valor do crédito (R$)</th><th>Ágio</th><th>Parcelas</th><th>Grupo/Cota</th><th>Ação</th></tr></thead>
     <tbody>
       <tr><td>Administradora Alfa (fictícia)</td><td>Imóvel</td><td>R$ 200.000,00</td><td>R$ 60.000,00</td><td>120x R$ 1.500,00</td><td>Grupo 1010 · Cota 21</td><td><a href="/cota/1">Ver</a></td></tr>
       <tr><td>Administradora Beta (fictícia)</td><td>Veículo</td><td>R$ 80.000,00</td><td>R$ 24.000,00</td><td>60x R$ 1.100,00</td><td>Grupo 2020 · Cota 7</td><td><a href="/cota/2">Ver</a></td></tr>
     </tbody>
   </table></body></html>
   ```
9. **Compras:** a CP-000001 aguarda aprovação (só quem aprova vê, em **Aguardando aprovação**): **Aprovar e trazer para
   o CRM** e ela entra em análise. Numa compra em análise, informe a oferta, **Gerar a proposta (link)** e **Ver a
   página**; abra o link numa janela anônima e aceite: a compra vai para negociação. Teste o **leitor de extrato** colando um texto com "Administradora:", "Crédito:", "Parcelas pagas:".
10. LP de compra (sem a LP publicada, pelo terminal):
   ```bash
   curl -s -X POST http://localhost:3000/api/publico/compra-contemplada -H 'Content-Type: application/json' \
     -d '{"nome":"Vendedor Teste","telefone":"(11) 97000-1099","administradora":"Administradora Alfa (fictícia)","credito":"200 mil","aceite_privacidade":true}'
   ```
   A resposta traz o código (`CP-…`), e a compra aparece em Compras › Aguardando aprovação (com o e-mail configurado,
   cada aprovador recebe Aprovar e Recusar; com `"email"` no corpo, o vendedor recebe a confirmação "Recebemos a sua carta").
   Aviso no grupo: em Contemplada › Configurações › **Aviso das cartas da LP no WhatsApp**, escolha o número do
   WhatsApp Lite (no modo de teste, conecte com **Simular leitura** do QR Code), cole um link de convite, **Reconhecer**, **Enviar
   mensagem de teste** e **Salvar configuração**. O envio seguinte pelo terminal aparece em Integrações › Avisos por
   WhatsApp ("Carta oferecida pela LP") e no histórico da compra (**Aviso no WhatsApp**).
11. Como `consultor1@demo.local`: Painel, Ranking e Simulador aparecem; Parceiros e Compras, não. Numa janela estreita
   (celular), cada carta vira um cartão com o rótulo de cada valor.

### M. Demais módulos

Painel inicial (funil visual e ranking), Agenda, Metas, Comissões, Pós-venda (seção L),
Financeiro (contas a pagar e a receber), Administradoras (senha do portal), Relatórios, Usuários e Configurações.

## 3. Para colocar no ar (oficial)

- **CRM:** um servidor com Node.js 22+, atrás de HTTPS (Nginx, Caddy ou o balanceador da nuvem), com
  `HOST=0.0.0.0`, `CRM_DB` num disco com backup e `CRM_SECRET_KEY` definida (ver README).
- **Landing pages:** a LP Consórcios vai como `index.html` da hospedagem e a LP Planejamento como
  `lp-planejamento.html`. Baixe as duas em **Ferramentas › LPs e rastreio › Baixar** (já saem com o endereço do CRM,
  `PUBLIC_URL`) ou gere com `node scripts/preparar-lp.js public/lp/index.html index.html --lp consorcios --area consorcio
  --crm https://crm.veroconsorciosbr.com.br`. Para aceitar leads só dos seus sites, use
  `LP_ALLOWED_ORIGINS=https://veroconsorciosbr.com.br` (o padrão `*` aceita qualquer site).
- **Simulador:** servido pelo CRM (`/simulador/`), no mesmo endereço, para devolver as propostas ao CRM.
- O endpoint da LP tem limite de envios por IP, exige o aceite da Política de Privacidade e não duplica cadastros.

## 4. Versão de teste na Vercel com o banco no Supabase

1. **Supabase** (projeto `vero-crm-teste`): em **Project Settings › Database**, defina a senha do banco (Reset database
   password) e guarde. Clique em **Connect** › **Session pooler** e copie o endereço
   `postgresql://postgres.<ref>:[YOUR-PASSWORD]@aws-…-sa-east-1.pooler.supabase.com:5432/postgres`, trocando
   `[YOUR-PASSWORD]` pela senha. Na senha, troque `@` por `%40`, `#` por `%23`, `/` por `%2F` e `:` por `%3A`. Se o
   endereço for `aws-0-…` e o projeto estiver em `aws-1-…` (ou o contrário), o CRM tenta o outro sozinho. O pacote zip
   traz `variaveis-vercel.txt` com todas as variáveis já preenchidas (fora do repositório, que é público).
2. **GitHub:** a Vercel publica o branch principal (`main`). Leve o branch de trabalho para o `main` (pull request) ou, na
   Vercel, escolha o branch de trabalho em **Settings › Git › Production Branch**.
3. **Vercel:** **Add New › Project**, importe `GabrielBava/CRM_Cons-rcios_Prim-rio`, Framework Preset **Other** (o
   `vercel.json` já define tudo). Em **Environment Variables** (marque **Production** e **Preview**; depois de mudar
   variáveis, faça **Redeploy** do último deploy — o erro "mkdir '/var/task/data'" ou "DATABASE_URL não está nesta
   publicação" indica variável ausente naquele ambiente):
   - `DATABASE_URL` = o endereço do passo 1;
   - `CRM_SECRET_KEY` = uma chave longa (ex.: `openssl rand -base64 32`; está no `config.env` do pacote);
   - `PUBLIC_URL` = `https://crm.veroconsorciosbr.com.br`;
   - `CRON_SECRET` = uma senha longa qualquer;
   - versão de teste: `CRM_DEMO` = `1` e `DEMO_PASSWORD` = a senha dos usuários de demonstração;
   - Google e e-mail: as variáveis `GOOGLE_*` e `SMTP_*` do `config.env`.
4. **Deploy.** O primeiro acesso cria as tabelas (schema `crm` no Supabase) e os dados de demonstração — pode levar uns
   segundos. Entre com `admin@demo.local` e a `DEMO_PASSWORD`. No Supabase, **Table Editor › schema crm** mostra os dados.
   **Conferência:** abra `/api/saude` no endereço do CRM. `{"ok":true,"tipo":"postgres"}` indica servidor e banco no
   ar. A página 404 da Vercel (`NOT_FOUND`) ou "Erro 404" na tela de login indicam que a Vercel publicou um branch sem o
   servidor (o `main` antigo, sem a pasta `api/` e o `vercel.json`): refaça o passo 2 e publique de novo
   (**Deployments › ⋯ › Redeploy**). Um erro 503 traz a mensagem do banco (senha ou endereço do Supabase).
5. **Domínio:** na Vercel, **Settings › Domains › Add** `crm.veroconsorciosbr.com.br`; no DNS do domínio, crie o registro
   **CNAME** `crm` com o valor que a Vercel mostrar. O HTTPS é automático.
6. **Para valer (produção):** tire `CRM_DEMO`/`DEMO_PASSWORD`, apague o schema `crm` no Supabase (SQL Editor:
   `drop schema crm cascade;`) e abra o CRM: a tela de primeiro acesso cria o administrador. O schema `crm_teste`
   (cópia antiga) pode ser apagado.
