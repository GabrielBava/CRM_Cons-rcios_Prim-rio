// Abas da Engenharia de Vendas e o que as telas do módulo dividem.
import { subnav } from '../ui.js';

export const PAGES = [
  ['painel', 'Painel', 'painel'], ['radar', 'Radar de Leads', 'diagnostico'], ['garimpo', 'Garimpo Social', 'buscar'], ['interacao', 'Interação do Perfil', 'instagram'],
  ['outbound', 'Caçador Outbound', 'enviar'], ['campanhas', 'Campanhas', 'investimentos'], ['agentes', 'Agentes', 'ia'], ['custos', 'Custos e tarifas', 'financeiro'],
];
export const tabs = (active) => subnav(PAGES.map(([k, label]) => [`#/engenharia/${k}`, label, k]), active);
/** "90% de 20 conferidos": quantas decisões do agente uma pessoa conferiu e quantas estavam certas. */
export const accuracyText = (a) => (a?.conferidos ? `${a.pct.toLocaleString('pt-BR')}% de ${a.conferidos.toLocaleString('pt-BR')} ${a.conferidos === 1 ? 'conferido' : 'conferidos'}` : 'nada conferido');
export const COLOR_NAME = { verde: 'Verde', amarelo: 'Amarelo', vermelho: 'Vermelho', nenhum: 'Sem contato' };
