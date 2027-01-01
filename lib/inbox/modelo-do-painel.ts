/**
 * O MODELO DO PAINEL DE ATENDIMENTO de cada pessoa: como as ações aparecem na janela de atendimento.
 *
 * Mora no `raw_user_meta_data`, como as abas da Inbox e a lateral do contato: é escolha da pessoa, e
 * vale em qualquer computador. Valor torto ou ausente é o painel de sempre.
 */
import { z } from "zod";

export const MODELOS_DO_PAINEL = ["atual", "atalhos", "copiloto", "situacao"] as const;

export type ModeloDoPainel = (typeof MODELOS_DO_PAINEL)[number];

export const CHAVE_DO_MODELO = "modelo_do_painel";

export const modeloDoPainelSchema = z.enum(MODELOS_DO_PAINEL);

export function lerModeloDoPainel(metadata: unknown): ModeloDoPainel {
  const valor = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>)[CHAVE_DO_MODELO] : undefined;
  return modeloDoPainelSchema.catch("atual").parse(valor);
}
