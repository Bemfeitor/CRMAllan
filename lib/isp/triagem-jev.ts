import { decidirNoPonto } from "@/lib/ai/decisao/ponto";
import { demandas, local, termos, type Tema, type Triagem } from "./copiloto";
export async function triagem(org: string, entrada: string[]): Promise<Triagem> {
  const palavras = entrada.map(termos).find((t) => local(t) !== "geral") ?? [];
  const tema = local(palavras);
  if (palavras.length)
    try {
      const r = await decidirNoPonto({
        organizationId: org,
        ponto: "intent_router",
        estado: { palavras },
        perguntas: {
          roteador: {
            tipo: "choice",
            instrucao:
              "Identifique a demanda do assinante. Use pagamento somente quando ele relata ter pago. Boleto ou Pix são financeiro. Sem acesso geral é offline.",
            criterios: demandas,
          },
        },
        tetoMs: 1400,
      });
      const a = r.ok ? r.respostas.roteador : null;
      if (
        a?.tipo === "choice" &&
        a.confianca >= 0.7 &&
        Object.hasOwn(demandas, a.escolha) &&
        a.escolha !== "geral"
      )
        return { tema: a.escolha as Tema, fonte: "Jev" };
    } catch {}
  return { tema, fonte: "Regras locais" };
}
