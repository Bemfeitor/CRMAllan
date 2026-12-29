import type { PipelineVocabulary } from "@/lib/kanban/types";

/**
 * Os funis prontos de quem ATENDE, e não vende.
 *
 * Só a última etapa encerra (`is_won`): "Resolvido" fecha o card. Não há etapa de
 * perda, porque atendimento que não se resolveu continua aberto.
 */
export const MODELOS_DE_FUNIL_DE_ATENDIMENTO = {
  suporte: {
    nome: "Suporte Técnico",
    etapas: ["Novo", "Em triagem", "Em atendimento", "Aguardando cliente", "Visita técnica", "Resolvido"],
  },
  financeiro: {
    nome: "Financeiro",
    etapas: ["Novo", "Em análise", "Cobrança enviada", "Aguardando pagamento", "Aguardando baixa", "Resolvido"],
  },
} as const;

export const CHAVES_DE_MODELO = ["suporte", "financeiro"] as const;
export type ModeloDeFunilDeAtendimento = (typeof CHAVES_DE_MODELO)[number];

/** Como o funil de atendimento chama o que está nos cards. */
export const VOCABULARIO_DE_ATENDIMENTO: Required<PipelineVocabulary> = {
  lead: "Cliente",
  deal: "Atendimento",
  won: "Resolvido",
  lost: "Não resolvido",
};
