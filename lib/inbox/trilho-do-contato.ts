/**
 * O TRILHO DA JANELA DE ATENDIMENTO: em que aba cada bloco do contato aparece
 * quando o template pede o formato `janela`.
 *
 * É o mesmo contrato de `abas-do-contato.ts` (um `Record` fechado no catálogo de
 * módulos, então bloco novo sem aba não compila), com outra divisão. A ficha do
 * assinante (`instalacao`) não entra no mapa: ela é UMA consulta que vale para
 * seis abas, e por isso o trilho a mantém montada e só troca o recorte.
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

const ABAS_DA_FICHA = ["inicio", "cliente", "financeiro", "suporte", "incidentes", "rede"] as const;

/** O recorte da ficha do assinante em cada aba. `nenhuma` = montada, mas a aba aberta não a mostra. */
export type SecaoDaFicha = "tudo" | "nenhuma" | (typeof ABAS_DA_FICHA)[number];

export function secaoDaFicha(aba: AbaDoTrilho): SecaoDaFicha {
  return ABAS_DA_FICHA.find((a) => a === aba) ?? "nenhuma";
}

/** Abas que só existem para provedor: sem a capacidade, não aparecem. */
const SO_PROVEDOR: ReadonlySet<AbaDoTrilho> = new Set(["incidentes", "rede"]);

export function abasDoTrilho(provedor: boolean) {
  return ABAS_DO_TRILHO.filter((a) => provedor || !SO_PROVEDOR.has(a.id));
}
