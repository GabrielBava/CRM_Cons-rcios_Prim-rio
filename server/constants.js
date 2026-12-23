'use strict';
/**
 * Listas fixas usadas pelas regras de negócio. Listas editáveis ficam na tabela "options".
 */

// attempt = conta como tentativa de contato; outbound = comunicação iniciada pela empresa
const ACTIVITY_TYPES = {
  ligacao_realizada: { label: 'Ligação realizada', channel: 'ligacao', outbound: true, attempt: true, call: true },
  tentativa_sem_atendimento: { label: 'Tentativa sem atendimento', channel: 'ligacao', outbound: true, attempt: true, call: true },
  ligacao_recebida: { label: 'Ligação recebida', channel: 'ligacao', call: true },
  mensagem_enviada: { label: 'Mensagem enviada', channel: 'whatsapp', outbound: true, attempt: true },
  mensagem_recebida: { label: 'Mensagem recebida', channel: 'whatsapp' },
  email_enviado: { label: 'E-mail enviado', channel: 'email', outbound: true, attempt: true },
  email_recebido: { label: 'E-mail recebido', channel: 'email' },
  direct_enviado: { label: 'Direct enviado (Instagram)', channel: 'direct', outbound: true, attempt: true },
  direct_recebido: { label: 'Direct recebido (Instagram)', channel: 'direct' },
  linkedin_enviado: { label: 'DM enviada (LinkedIn)', channel: 'linkedin', outbound: true, attempt: true },
  linkedin_recebido: { label: 'DM recebida (LinkedIn)', channel: 'linkedin' },
  conversa_presencial: { label: 'Conversa presencial', channel: 'presencial' },
  conversa_video: { label: 'Conversa por vídeo', channel: 'video' },
  reuniao_agendada: { label: 'Reunião agendada', system: true },
  reuniao_realizada: { label: 'Reunião realizada' },
  reuniao_nao_realizada: { label: 'Reunião não realizada', system: true },
  observacao: { label: 'Observação' },
  tarefa: { label: 'Tarefa', system: true },
  mudanca_etapa: { label: 'Mudança de etapa', system: true },
  simulacao: { label: 'Simulação', system: true },
  proposta: { label: 'Proposta', system: true },
  cadastro: { label: 'Cadastro', system: true },
  preferencia: { label: 'Preferência de contato', system: true },
  financeiro: { label: 'Financeiro', system: true },
  pos_venda: { label: 'Pós-venda', system: true },
};

const CALL_ATTEMPT_TYPES = ['ligacao_realizada', 'tentativa_sem_atendimento'];
const OUTBOUND_TYPES = Object.entries(ACTIVITY_TYPES)
  .filter(([, v]) => v.outbound)
  .map(([k]) => k);
const ATTEMPT_TYPES = Object.entries(ACTIVITY_TYPES)
  .filter(([, v]) => v.attempt)
  .map(([k]) => k);

// Resultados de ligação que indicam que não houve conversa
const NO_ANSWER_RESULTS = ['nao_atendida', 'ocupado', 'caixa_postal', 'numero_invalido', 'interrompida'];

const RELATIONSHIPS = { prospect: 'Prospect', lead: 'Lead', cliente: 'Cliente' };
const LEAD_STATUS = {
  novo: 'Novo',
  em_contato: 'Em contato',
  qualificado: 'Qualificado',
  desqualificado: 'Desqualificado',
  nutricao: 'Em nutrição',
  convertido: 'Convertido em cliente',
};
const CLIENT_STATUS = { ativo: 'Ativo', inativo: 'Inativo' };
const OPP_STATUS = { aberta: 'Aberta', ganha: 'Ganha', perdida: 'Perdida', pausada: 'Pausada (nutrição)' };
const PRIORITIES = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
const PROPOSAL_STATUS = {
  rascunho: 'Gerada (não enviada)',
  apresentada: 'Enviada ao cliente',
  em_analise: 'Em análise pelo cliente',
  aprovada: 'Aceita',
  recusada: 'Recusada',
  expirada: 'Expirada',
  substituida: 'Substituída',
};
const SIMULATION_STATUS = {
  em_elaboracao: 'Em elaboração',
  salva: 'Salva',
  enviada: 'Enviada ao cliente',
  cancelada: 'Cancelada',
};
const TASK_TYPES = {
  primeiro_contato: 'Primeiro contato',
  ligar: 'Ligar',
  retorno: 'Retorno',
  reuniao: 'Reunião (R1/R2)',
  one_on_one: 'One-on-one (1:1 com o líder)',
  follow_up: 'Follow-up',
  follow_up_proposta: 'Follow-up de proposta',
  revisar_proposta: 'Revisar proposta',
  enviar_proposta: 'Enviar proposta',
  pre_venda: 'Pré-venda',
  documentacao: 'Documentação',
  venda: 'Venda',
  onboarding: 'Onboarding do cliente',
  financeiro: 'Financeiro',
  pos_venda: 'Pós-venda',
  outra: 'Outra',
};
const TASK_PRIORITIES = { normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };

/*
 * Régua de follow-up da proposta (dias corridos a partir do envio; sábado e domingo passam para segunda):
 * Dia 0, Dia 2, Dia 5, Dia 7 e Dia 14 (o ciclo da proposta de consórcio fecha em 14 dias). Cada passo traz o roteiro da
 * ligação e o modelo de mensagem do WhatsApp ({nome}, {consultor}, {link}, {proposta} e {valor} são trocados pelos dados
 * da proposta).
 */
const PROPOSAL_CADENCE = [
  {
    step: 'D0', days: 0, title: 'Dia 0 · Envio da proposta',
    script: 'Envie o link da proposta e confirme se o cliente conseguiu abrir. Explique como ela foi montada (crédito, parcela, prazo e estratégia) e combine quando vocês voltam a conversar.',
    whatsapp: 'Olá, {nome}! Tudo bem? Aqui é {consultor}, da Vero. Conforme conversamos, segue a sua proposta ({proposta}), montada a partir do que você me contou. Você vê todos os detalhes neste link: {link}\nNo fim da página você pode tirar dúvidas ou avançar. Qualquer coisa, é só me chamar por aqui.',
  },
  {
    step: 'D2', days: 2, title: 'Dia 2 · Dúvidas, objeções e nova reunião',
    script: 'Pergunte se ficou alguma dúvida ou objeção (valor, parcela, prazo, contemplação, administradora). Se houver, trate a objeção e ofereça uma reunião rápida para revisar a proposta juntos.',
    whatsapp: 'Oi, {nome}! Conseguiu ver a proposta com calma? Ficou alguma dúvida sobre a parcela, o prazo ou a contemplação? Se preferir, marcamos uma conversa rápida de 15 minutos para eu te mostrar os pontos principais. Qual o melhor horário para você? {link}',
  },
  {
    step: 'D5', days: 5, title: 'Dia 5 · Relacionamento e acompanhamento',
    script: 'Contato leve, de relacionamento, sem pressão: retome o objetivo do cliente e use um gancho (cada assembleia que passa é uma chance a menos de contemplação; o bem e a parcela são reajustados).',
    whatsapp: 'Oi, {nome}, tudo bem? Passando só para lembrar do seu objetivo: cada mês que passa é uma assembleia a menos para você ser contemplado. Sem pressa, quando quiser seguimos juntos. A proposta continua aqui: {link}',
  },
  {
    step: 'D7', days: 7, title: 'Dia 7 · Ajuste e interesse',
    script: 'Confirme se a proposta faz sentido e se o cliente tem interesse. Se algo não encaixou, ofereça um ajuste: outro crédito, prazo, parcela ou estratégia de lance (nova versão da proposta).',
    whatsapp: '{nome}, queria entender se a proposta ficou do jeito que você precisa. Se algo não encaixou (valor do crédito, parcela ou prazo), eu ajusto para você. Ainda faz sentido seguir com o seu projeto?',
  },
  {
    step: 'D14', days: 14, title: 'Dia 14 · Encerramento do ciclo da proposta',
    script: 'Peça uma decisão clara. Com interesse, siga para o aceite e a pré-venda; sem interesse, encerre a proposta (recusada, com o motivo) ou combine retomar mais à frente.',
    whatsapp: 'Oi, {nome}! Estou encerrando o ciclo da sua proposta ({proposta}). Para eu me organizar: você tem interesse em seguir agora? Se sim, te passo o próximo passo hoje mesmo; se não for o momento, encerro a proposta por aqui e fico à disposição quando quiser retomar. Obrigado pela confiança!',
  },
];
/** Passos de réguas antigas nas colunas da régua atual (D1, D3 e D10; e D9 e D21, da régua de 21 dias). */
const PROPOSAL_CADENCE_LEGACY = { D1: 'D2', D3: 'D5', D9: 'D7', D10: 'D7', D21: 'D14' };
const MEETING_OUTCOMES = { realizada: 'Realizada', nao_compareceu: 'Não compareceu (no-show)', remarcada: 'Remarcada', cancelada: 'Cancelada' };
const CONTACT_CHANNELS = { todos: 'Todos os canais', ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail', sms: 'SMS' };
const DATA_REQUEST_TYPES = {
  acesso: 'Acesso aos dados',
  correcao: 'Correção de dados',
  oposicao: 'Oposição a contato',
  eliminacao: 'Eliminação / anonimização',
  portabilidade: 'Portabilidade',
  outra: 'Outra',
};
const INTEGRATION_STATUS = {
  pendente: 'Integração pendente',
  em_teste: 'Em teste (não validada)',
  ativa: 'Ativa (validada)',
  erro: 'Com erro',
  desativada: 'Desativada',
};

// Campos de mapeamento aceitos para eventos da discadora
const DIALER_FIELDS = {
  external_call_id: 'ID da chamada na discadora (obrigatório)',
  lead_ref: 'ID do lead no CRM (código ou UID)',
  phone: 'Telefone discado',
  started_at: 'Data/hora de início',
  ended_at: 'Data/hora de término',
  duration_seconds: 'Duração (segundos)',
  agent_ref: 'Usuário/agente',
  technical_status: 'Status técnico',
  result: 'Resultado da tentativa',
  classification: 'Observação ou classificação',
  recording_url: 'Link da gravação',
  direction: 'Direção (entrada/saída)',
  call_origin: 'Origem da chamada',
};

module.exports = {
  ACTIVITY_TYPES,
  CALL_ATTEMPT_TYPES,
  OUTBOUND_TYPES,
  ATTEMPT_TYPES,
  NO_ANSWER_RESULTS,
  RELATIONSHIPS,
  LEAD_STATUS,
  CLIENT_STATUS,
  OPP_STATUS,
  PRIORITIES,
  PROPOSAL_STATUS,
  SIMULATION_STATUS,
  TASK_TYPES,
  TASK_PRIORITIES,
  PROPOSAL_CADENCE,
  PROPOSAL_CADENCE_LEGACY,
  MEETING_OUTCOMES,
  CONTACT_CHANNELS,
  DATA_REQUEST_TYPES,
  INTEGRATION_STATUS,
  DIALER_FIELDS,
};
