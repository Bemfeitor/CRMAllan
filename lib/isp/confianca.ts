/**
 * O DESBLOQUEIO DE CONFIANÇA PEDIDO AO AGENTE: conferir se o titular tem direito e, tendo, liberar.
 *
 * A regra (uma vez por mês do calendário, só bloqueio por atraso) e a trava contra repetição ficam no
 * Dell, o único lugar que escreve no IXC. Aqui só se confere o turno e se escolhe o contrato.
 */
import type pg from "pg";
import { z } from "zod";

import { acessoDoTurno, papelDoTurno, type Turno } from "@/lib/isp/agentes";
import { NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { diaBr, falhou, lerVinculo, mesmo } from "@/lib/isp/recepcao";

const SITUACOES = ["tem_direito", "usada_no_mes", "ativa", "sem_bloqueio", "nao_permitido", "conferir"] as const;
export type SituacaoDaConfianca = (typeof SITUACOES)[number];
const codigo = z.string().regex(/^[1-9]\d{0,14}$/);

const consulta = z.object({
  consulta: z.string().datetime(),
  contratos: z.array(z.object({
    id: codigo, plano: z.string().max(80), situacao: z.enum(SITUACOES), ultima: z.string().date().nullable(),
  }).strict()).max(100),
}).strict();

const liberacao = z.object({
  resultado: z.enum(["liberada", "sem_direito", "desligada", "incerta"]),
  situacao: z.enum([...SITUACOES, "inativo"]),
}).strict();

/** O Dell pede ao IXC e relê o contrato antes de responder: a ponte espera 22 segundos por esta. */
const PRAZO_DA_LIBERACAO_MS = 23_500;

async function ler(pool: pg.Pool, t: Turno) {
  const cfg = acessoDoTurno(t);
  const vinculo = await lerVinculo(pool, t);
  if (!vinculo) return null;
  const { contratos } = await perguntarAoLeitor(cfg, "agente/confianca", { "X-Customer": vinculo.customer_id }, consulta);
  if (!mesmo(await lerVinculo(pool, t), vinculo)) throw new Error("turno");
  return { cfg, vinculo, contratos };
}

export type ContratoNaConfianca = { contrato: string; plano: string; situacao: SituacaoDaConfianca; ultima_liberacao: string | null };
const paraOModelo = (contratos: z.infer<typeof consulta>["contratos"]): ContratoNaConfianca[] =>
  contratos.map(({ id, plano, situacao, ultima }) => ({ contrato: id, plano, situacao, ultima_liberacao: ultima && diaBr(ultima) }));

export async function consultarConfianca(pool: pg.Pool, t: Turno) {
  if (papelDoTurno(t) !== "resumo") return { resultado: "indisponivel" } as const;
  try {
    const lido = await ler(pool, t);
    if (!lido) return { resultado: "identificar_primeiro" } as const;
    return { resultado: "consulta_ao_vivo", contratos: paraOModelo(lido.contratos) } as const;
  } catch (causa) {
    return falhou(t, "confianca", causa);
  }
}

export type Liberacao =
  | { resultado: "indisponivel" | "identificar_primeiro" }
  | { resultado: "escolher_contrato"; contratos: ContratoNaConfianca[] }
  | { resultado: "sem_direito"; situacao: SituacaoDaConfianca }
  /** `incerta` = o pedido pode ter chegado ao IXC, mas o contrato não confirmou. */
  | { resultado: "liberada" | "desligada" | "incerta"; contrato: string };

export async function liberarConfianca(pool: pg.Pool, t: Turno, pedido: { contrato?: string }): Promise<Liberacao> {
  if (papelDoTurno(t) !== "resumo") return { resultado: "indisponivel" };
  let lido;
  try {
    lido = await ler(pool, t);
  } catch (causa) {
    return falhou(t, "confianca", causa);
  }
  if (!lido) return { resultado: "identificar_primeiro" };
  const { cfg, vinculo, contratos } = lido;
  // O número do contrato vem do modelo: só vale se for do titular conferido.
  const candidatos = pedido.contrato ? contratos.filter((c) => c.id === pedido.contrato) : contratos;
  const comDireito = candidatos.filter((c) => c.situacao === "tem_direito");
  const escolhido = comDireito[0];
  if (!escolhido) {
    const situacao = candidatos.length === 1 ? candidatos[0]!.situacao : "conferir";
    return { resultado: "sem_direito", situacao };
  }
  if (comDireito.length > 1) return { resultado: "escolher_contrato", contratos: paraOModelo(comDireito) };
  try {
    const r = await perguntarAoLeitor(
      cfg, "agente/confianca/liberar", { "X-Customer": vinculo.customer_id, "X-Contract": escolhido.id }, liberacao,
      undefined, PRAZO_DA_LIBERACAO_MS,
    );
    // Sem conferir o turno de novo: a internet já voltou, e esconder isso seria pior.
    if (r.resultado !== "sem_direito") return { resultado: r.resultado, contrato: escolhido.id };
    return { resultado: "sem_direito", situacao: r.situacao === "inativo" ? "conferir" : r.situacao };
  } catch (causa) {
    falhou(t, "liberar_confianca", causa);
    // Recusa da ponte acontece antes do pedido ao IXC. Qualquer outra falha pode ter vindo depois.
    return causa instanceof NadaNoLeitor ? { resultado: "indisponivel" } : { resultado: "incerta", contrato: escolhido.id };
  }
}
