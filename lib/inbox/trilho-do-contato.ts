/**
 * O TRILHO DA JANELA DE ATENDIMENTO: em que aba cada bloco do contato aparece
 * quando o template pede o formato `janela`.
 *
 * É o mesmo contrato de `abas-do-contato.ts` (um `Record` fechado no catálogo de
 * módulos, então bloco novo sem aba não compila), com outra divisão. A ficha do
 * assinante (`instalacao`) não entra no mapa: ela é UMA consulta que vale para
 * três abas, e por isso o trilho a mantém montada e só troca o recorte.
 */

import type { IdModuloDaLateral } from "./modulos-da-lateral";

export const ABAS_DO_TRILHO = [
  { id: "inicio", rotulo: "Início" },
  { id: "cliente", rotulo: "Cliente" },
  { id: "financeiro", rotulo: "Financeiro" },
  { id: "suporte", rotulo: "Suporte" },
  { id: "incidentes", rotulo: "Incidentes" },
  { id: "agendar", rotulo: "Agendar" },
  { id: "rede", rotulo: "Rede" },
] as const;

export type AbaDoTrilho = (typeof ABAS_DO_TRILHO)[number]["id"];

export const ABA_DO_BLOCO_NO_TRILHO: Record<Exclude<IdModuloDaLateral, "instalacao">, AbaDoTrilho> = {
  contato: "inicio",
  anotacoes: "inicio",
  tags: "inicio",
  carteira: "inicio",
  atividade: "inicio",
  anuncio: "cliente",
  "perfil-enriquecido": "cliente",
  memoria: "cliente",
  leads: "cliente",
  hospedagem: "cliente",
  compras: "financeiro",
  pedidos: "financeiro",
  demandas: "suporte",
  roteiros: "suporte",
  acervo: "suporte",
  tarefas: "agendar",
  followup: "agendar",
};

/** O recorte da ficha do assinante em cada aba que a mostra. */
export type SecaoDaFicha = "tudo" | "cliente" | "rede" | "incidentes";

export function secaoDaFicha(aba: AbaDoTrilho): SecaoDaFicha | null {
  return aba === "cliente" || aba === "rede" || aba === "incidentes" ? aba : null;
}

/** Abas que só existem para provedor: sem a capacidade, não aparecem. */
const SO_PROVEDOR: ReadonlySet<AbaDoTrilho> = new Set(["incidentes", "rede"]);

export function abasDoTrilho(provedor: boolean) {
  return ABAS_DO_TRILHO.filter((a) => provedor || !SO_PROVEDOR.has(a.id));
}

/** O que a tela diz quando o dado do ERP não está ligado a ela. Nunca um vazio mudo. */
export const AVISO_SEM_ERP: Partial<Record<AbaDoTrilho, string>> = {
  financeiro: "As faturas do ERP não estão conectadas a esta tela. Consulte a situação no ERP antes de informar o cliente.",
  suporte: "Os chamados do ERP não estão conectados a esta tela. As demandas abaixo são as registradas neste atendimento.",
};
