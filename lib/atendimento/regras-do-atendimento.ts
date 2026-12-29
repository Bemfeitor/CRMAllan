/**
 * As regras do atendimento que a organização configura: os motivos oferecidos ao
 * encerrar, se a tag é obrigatória e a meta de espera do Painel de atendimento.
 *
 * Moram em `organizations.settings.atendimento`. Leitura tolerante: campo ausente
 * ou inválido vale o padrão, porque um jsonb antigo não pode travar o encerramento.
 */
import { z } from "zod";

export const MOTIVOS_PADRAO: readonly string[] = [
  "Resolvido",
  "Cliente não respondeu",
  "Encaminhado para outro canal",
  "Engano ou spam",
];
export const META_DE_ESPERA_PADRAO_MIN = 5;
export const MOTIVO_MAX = 60;

const motivoSchema = z.string().trim().min(1).max(MOTIVO_MAX);

export const regrasDoAtendimentoSchema = z
  .object({
    motivos: z
      .array(motivoSchema)
      .min(1)
      .max(20)
      .transform((lista) => [...new Set(lista)]),
    tag_obrigatoria: z.boolean(),
    meta_espera_min: z.number().int().min(1).max(1440),
  })
  .strict();

export type RegrasDoAtendimento = z.infer<typeof regrasDoAtendimentoSchema>;

export function lerRegrasDoAtendimento(settings: unknown): RegrasDoAtendimento {
  const bloco = ((settings as Record<string, unknown> | null)?.atendimento ?? {}) as Record<string, unknown>;
  const campos = regrasDoAtendimentoSchema.shape;
  return {
    motivos: campos.motivos.catch([...MOTIVOS_PADRAO]).parse(bloco.motivos),
    tag_obrigatoria: campos.tag_obrigatoria.catch(false).parse(bloco.tag_obrigatoria),
    meta_espera_min: campos.meta_espera_min.catch(META_DE_ESPERA_PADRAO_MIN).parse(bloco.meta_espera_min),
  };
}
