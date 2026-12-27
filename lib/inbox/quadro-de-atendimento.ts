/**
 * O QUADRO DE ATENDIMENTO: as colunas da Inbox quando o template da organização
 * pede o formato `janela` (`lib/aparencia/catalogo.ts`).
 *
 * As consultas e a régua da espera são as do Painel de atendimento
 * (`painel-de-atendimento.ts`). O que muda é a pergunta de cada coluna: lá é
 * "quem está esperando resposta?"; aqui é "com quem está a conversa?".
 *
 *   - Na automação: o automático está no comando.
 *   - Em andamento: tem uma pessoa responsável.
 *   - Em espera: ninguém assumiu e o automático não responde.
 *   - Encerrados hoje: fechadas no dia da organização.
 */

import { automaticoNoComando, montarColunas, type ConversaDoPainel } from "./painel-de-atendimento";

export interface ConversaDoQuadro extends ConversaDoPainel {
  assigned_to_user_id?: string | null;
}

/** `esperandoDesde` ausente = ninguém espera resposta nesta conversa agora. */
export type CartaoDoQuadro<C extends ConversaDoQuadro> = C & { esperandoDesde?: string };

export interface ColunasDoQuadro<C extends ConversaDoQuadro> {
  emAndamento: CartaoDoQuadro<C>[];
  emEspera: CartaoDoQuadro<C>[];
  naAutomacao: CartaoDoQuadro<C>[];
  encerradosHoje: C[];
}

const instante = (iso: string | null | undefined, semData: number) => (iso ? new Date(iso).getTime() : semData);

export function montarQuadro<C extends ConversaDoQuadro>(
  conversas: C[],
  { fuso, automaticoDaOrg, agora = new Date() }: { fuso: string | null | undefined; automaticoDaOrg: boolean | undefined; agora?: Date },
): ColunasDoQuadro<C> {
  const { aguardando, emAtendimento, atendidosHoje } = montarColunas(conversas, fuso, agora);
  const quadro: ColunasDoQuadro<C> = { emAndamento: [], emEspera: [], naAutomacao: [], encerradosHoje: atendidosHoje };
  for (const c of [...aguardando, ...emAtendimento] as CartaoDoQuadro<C>[]) {
    if (automaticoNoComando(c, automaticoDaOrg)) quadro.naAutomacao.push(c);
    else if (c.assigned_to_user_id) quadro.emAndamento.push(c);
    else quadro.emEspera.push(c);
  }
  const recentePrimeiro = (a: C, b: C) => instante(b.last_message_at, 0) - instante(a.last_message_at, 0);
  quadro.emAndamento.sort(recentePrimeiro);
  quadro.naAutomacao.sort(recentePrimeiro);
  // Quem espera há mais tempo em cima; sem ninguém esperando, vai para o fim.
  quadro.emEspera.sort((a, b) => instante(a.esperandoDesde, Infinity) - instante(b.esperandoDesde, Infinity) || recentePrimeiro(a, b));
  return quadro;
}

export interface TempoDecorrido {
  d: number;
  h: number;
  m: number;
  s: number;
}

/** O tempo do atendimento, do início ao encerramento (ou a agora). `null` sem início. */
export function tempoDecorrido(inicio: string | null | undefined, fim: string | null | undefined, agora: Date): TempoDecorrido | null {
  if (!inicio) return null;
  const total = Math.floor(((fim ? new Date(fim).getTime() : agora.getTime()) - new Date(inicio).getTime()) / 1000);
  if (Number.isNaN(total)) return null;
  const seg = Math.max(0, total);
  return { d: Math.floor(seg / 86_400), h: Math.floor(seg / 3600) % 24, m: Math.floor(seg / 60) % 60, s: seg % 60 };
}
