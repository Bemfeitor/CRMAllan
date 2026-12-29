/**
 * A natureza do departamento (`attendant_sectors.kind`): `comercial` vende e usa
 * negócio, valor, ganho e perda; `atendimento` cuida de quem já é cliente.
 */
export const TIPOS_DE_DEPARTAMENTO = ["comercial", "atendimento"] as const;
export type TipoDeDepartamento = (typeof TIPOS_DE_DEPARTAMENTO)[number];

interface Departamento {
  id: string;
  kind?: string | null;
}

/**
 * A conversa mostra os campos de negócio e venda?
 *
 * Só no departamento comercial. Sem departamento, a resposta depende da
 * organização: quem nunca separou atendimento de venda continua vendo tudo.
 */
export function mostraVendas(departamentos: readonly Departamento[], sectorId: string | null | undefined): boolean {
  const atual = sectorId ? departamentos.find((d) => d.id === sectorId) : undefined;
  if (atual) return atual.kind !== "atendimento";
  return !departamentos.some((d) => d.kind === "atendimento");
}
