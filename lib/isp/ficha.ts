import { z } from "zod";

const id = z.string().regex(/^[1-9]\d{0,14}$/);
const contrato = z.object({
  id, local: z.string().max(60), plano: z.string().max(80),
  status: z.enum(["ativo","inativo","outro"]),
  internet: z.enum(["ativa","bloqueada","indefinida"]),
}).strict();

export const ficha = z.object({
  contratos: z.array(contrato).max(100),
  consulta: z.string().datetime(),
  leitura: z.object({
    contrato: id,
    sessao: z.enum(["online","offline","indefinida"]),
    atualizacao: z.string().datetime().nullable(),
    rx: z.number().min(-60).max(10).nullable(),
    sinal_em: z.string().datetime().nullable(),
    vinculo: z.enum(["unico","indisponivel","ambiguo"]),
  }).strict().nullable(),
}).strict();

export type Ficha = z.infer<typeof ficha>;
export function validarFicha(raw: unknown, escolha: string | null) {
  const data = ficha.parse(raw);
  const ids = new Set(data.contratos.map(c => c.id));
  if (ids.size !== data.contratos.length || (data.leitura?.contrato ?? null) !== escolha ||
      (escolha && !ids.has(escolha))) throw Error("vinculo");
  return data;
}
export function recente(data: string | null, agora: number) {
  if (!data) return false;
  const idade = agora - Date.parse(data);
  return idade >= 0 && idade <= 30 * 60_000;
}
