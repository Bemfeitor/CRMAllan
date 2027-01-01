import { ZodError, type ZodType } from "zod";

import type { AcessoIsp } from "@/lib/isp/acesso";

/** O leitor respondeu que não há o que mostrar (404): vínculo, título ou organização que não confere. */
export class NadaNoLeitor extends Error {}

/**
 * O motivo da falha para a linha de log, sem repetir nada do que o leitor devolveu: resposta fora do
 * contrato pode trazer cadastro de cliente, e a mensagem de validação cita o que recebeu.
 */
export function motivoDaFalha(causa: unknown): string {
  if (causa instanceof ZodError || causa instanceof SyntaxError) return "leitor: resposta fora do contrato";
  // Pelo nome: o prazo chega como DOMException, que nem todo ambiente trata como Error.
  const nome = (causa as { name?: unknown } | null)?.name;
  if (nome === "TimeoutError") return "leitor: prazo esgotado";
  if (nome === "AbortError") return "leitor: pedido cancelado";
  if (!(causa instanceof Error)) return "leitor: falha desconhecida";
  if (causa instanceof TypeError) return "leitor: sem conexão";
  return /^leitor: status \d{3}$/.test(causa.message) ? causa.message : "leitor: falha interna";
}

/** Os únicos caminhos que alteram algo no provedor. Os outros são GET, e a ponte recusa o verbo trocado. */
const ALTERAM = ["agente/confianca/liberar", "agente/acao"] as const;

/**
 * Uma pergunta ao leitor do ERP, sempre em loopback. Os parâmetros vão em cabeçalho: documento em URL
 * fica em registro de acesso.
 */
export async function perguntarAoLeitor<T>(
  acesso: AcessoIsp,
  caminho: "identificar" | "assinante" | "cobranca" | "instalacao" | "painel" | "servicos" | "saude" | "agente/servicos"
    // As do agente de IA: a ponte só abre estas ao processo dele, com resposta reduzida.
    | "agente/identificar" | "agente/financeiro" | "agente/cobranca" | "agente/confianca" | (typeof ALTERAM)[number],
  cabecalhos: Record<string, string>,
  schema: ZodType<T>,
  sinal?: AbortSignal,
  prazoMs = 11_000,
): Promise<T> {
  const prazo = AbortSignal.timeout(prazoMs);
  const res = await fetch(`http://127.0.0.1:${acesso.port}/v1/${caminho}`, {
    method: (ALTERAM as readonly string[]).includes(caminho) ? "POST" : "GET", cache: "no-store", redirect: "error",
    signal: sinal ? AbortSignal.any([sinal, prazo]) : prazo,
    headers: { Authorization: "Bearer " + acesso.secret, "X-Organization": acesso.organization_id, ...cabecalhos },
  });
  if (res.status === 404) throw new NadaNoLeitor();
  if (!res.ok) throw new Error(`leitor: status ${res.status}`);
  return schema.parse(await res.json());
}
