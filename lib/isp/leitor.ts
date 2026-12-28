import type { ZodType } from "zod";

import type { AcessoIsp } from "@/lib/isp/acesso";

/** O leitor respondeu que não há o que mostrar (404): vínculo, título ou organização que não confere. */
export class NadaNoLeitor extends Error {}

/**
 * Uma pergunta ao leitor do ERP, sempre GET e sempre em loopback. Os parâmetros vão em cabeçalho:
 * documento em URL fica em registro de acesso.
 */
export async function perguntarAoLeitor<T>(
  acesso: AcessoIsp,
  caminho: "identificar" | "assinante" | "cobranca" | "instalacao",
  cabecalhos: Record<string, string>,
  schema: ZodType<T>,
  sinal?: AbortSignal,
  prazoMs = 11_000,
): Promise<T> {
  const prazo = AbortSignal.timeout(prazoMs);
  const res = await fetch(`http://127.0.0.1:${acesso.port}/v1/${caminho}`, {
    method: "GET", cache: "no-store", redirect: "error",
    signal: sinal ? AbortSignal.any([sinal, prazo]) : prazo,
    headers: { Authorization: "Bearer " + acesso.secret, "X-Organization": acesso.organization_id, ...cabecalhos },
  });
  if (res.status === 404) throw new NadaNoLeitor();
  if (!res.ok) throw new Error("leitor");
  return schema.parse(await res.json());
}
