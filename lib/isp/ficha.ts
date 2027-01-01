import { z } from "zod";

const id = z.string().regex(/^[1-9]\d{0,14}$/);
export const contrato = z.object({
  id, local: z.string().max(60), plano: z.string().max(80),
  status: z.enum(["ativo","inativo","outro"]),
  internet: z.enum(["ativa","bloqueada","indefinida"]),
  // Por que está bloqueada. Ausente em leitor antigo.
  bloqueio: z.enum(["atraso","manual"]).nullable().optional(),
}).strict();

export const ficha = z.object({
  contratos: z.array(contrato).max(100),
  consulta: z.string().datetime(),
  porta: z.object({
    olt: z.number().int().positive(), slot: z.number().int().nonnegative(),
    pon: z.number().int().nonnegative(), onu: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().nullable(), fora: z.number().int().nonnegative().nullable(),
  }).strict().optional(),
  leitura: z.object({
    contrato: id,
    sessao: z.enum(["online","offline","indefinida"]),
    atualizacao: z.string().datetime().nullable(),
    rx: z.number().min(-60).max(10).nullable(),
    sinal_em: z.string().datetime().nullable(),
    vinculo: z.enum(["unico","indisponivel","ambiguo"]),
  }).strict().nullable(),
  // Ausente em leitor antigo ou sem porta cadastrada. Nunca equivale a "sem incidente".
  coletivo: z.object({
    estado: z.enum(["normal","suspeita","recuperacao"]),
    inicio: z.string().datetime().nullable(),
    afetados: z.number().int().min(0),
    portas: z.number().int().min(0),
    consulta: z.string().datetime(),
  }).strict().nullable().optional(),
}).strict();

export type Ficha = z.infer<typeof ficha>;
export function validarFicha(raw: unknown, escolha: string | null) {
  const data = ficha.parse(raw);
  const ids = new Set(data.contratos.map(c => c.id));
  if (ids.size !== data.contratos.length || (data.leitura?.contrato ?? null) !== escolha ||
      (escolha && !ids.has(escolha)) || (!escolha && (data.coletivo || data.porta))) throw Error("vinculo");
  return data;
}
export type Bloqueio = "atraso" | "manual";
/** `motivo` completa a leitura que não diz por que a internet está bloqueada. */
export function internetDoContrato(c: Pick<z.infer<typeof contrato>, "internet" | "bloqueio">, motivo?: Bloqueio | null): string {
  if (c.internet !== "bloqueada") return c.internet === "ativa" ? "Internet liberada" : "Internet sem situação clara";
  const por = c.bloqueio ?? motivo;
  return por === "atraso" ? "Internet bloqueada por atraso" : por === "manual" ? "Internet com bloqueio manual" : "Internet bloqueada";
}
export function recente(data: string | null, agora: number, minutos = 30) {
  if (!data) return false;
  const idade = agora - Date.parse(data);
  return idade >= 0 && idade <= minutos * 60_000;
}

/**
 * O IXC renova a hora de quem está online a cada 20 minutos, mais ou menos, e para de renovar quando o acesso cai.
 * Essa hora parada não prova a hora da queda: outra mudança no cadastro também a altera.
 * Por isso "offline" vale pela hora da consulta, e "online" só com a hora renovada.
 */
export function sessaoNaHora(
  rede: { sessao: "online" | "offline" | "indefinida"; atualizacao: string | null } | null | undefined, consulta: string, agora: number,
): "online" | "offline" | null {
  if (!rede || rede.sessao === "indefinida") return null;
  return recente(rede.sessao === "offline" ? consulta : rede.atualizacao, agora) ? rede.sessao : null;
}

// O observador óptico lê a cada 5 minutos. Três ciclos perdidos invalidam a situação da porta.
export const VALIDADE_COLETIVO_MIN = 15;

export type SituacaoColetiva = "indisponivel" | "normal" | "suspeita" | "recuperacao";
export function situacaoColetiva(data: Ficha, agora: number): SituacaoColetiva {
  const c = data.coletivo;
  return c && recente(c.consulta, agora, VALIDADE_COLETIVO_MIN) ? c.estado : "indisponivel";
}

// Em partes para a tela traduzir cada frase; `orientacao` as junta para o resumo.
export function partesDaOrientacao(data: Ficha, agora: number): string[] {
  const rede = data.leitura;
  const linha = data.contratos.find(c => c.id === rede?.contrato);
  if (!rede || !linha) return ["Selecione o contrato."];
  const coletiva = situacaoColetiva(data, agora);
  // O bloqueio é do contrato e continua valendo durante um incidente.
  const bloqueio = linha.internet === "bloqueada" ? ["Há também bloqueio no ERP para conferir."] : [];
  if (coletiva === "suspeita")
    return ["Suspeita de falha coletiva na porta deste acesso. Não proponha manutenção individual. Acione a operação de rede.", ...bloqueio];
  if (coletiva === "recuperacao")
    return ["Porta em recuperação após suspeita de falha coletiva. Aguarde a confirmação antes de propor manutenção individual.", ...bloqueio];
  if (rede.vinculo === "ambiguo") return ["Mais de um equipamento possível. Encaminhe para conferência."];
  if (linha.internet === "bloqueada") return ["Confira o motivo do bloqueio no ERP."];
  const sessao = sessaoNaHora(rede, data.consulta, agora);
  // Aparelho desligado não manda sinal novo: a falta dele não esconde a queda.
  if (sessao === "offline") return ["Sessão ausente no cadastro. Confira incidentes na região."];
  if (!sessao || !recente(rede.sinal_em, agora) || rede.rx === null)
    return ["Diagnóstico parcial. Verifique as fontes antes de concluir."];
  return ["Sessão ativa no cadastro. Verifique se o sintoma ocorre também por cabo."];
}
export function orientacao(data: Ficha, agora: number): string {
  return partesDaOrientacao(data, agora).join(" ");
}

const ROTULO_COLETIVO: Record<SituacaoColetiva, string> = {
  indisponivel: "sem leitura recente", normal: "sem indício na última leitura",
  suspeita: "suspeita de falha coletiva", recuperacao: "em recuperação",
};
export function rotuloColetivo(data: Ficha, agora: number) {
  return ROTULO_COLETIVO[situacaoColetiva(data, agora)];
}

const TETO_DO_MOTIVO = 500; // transferConversationSchema.reason

// Texto para o motivo da transferência. Leitura vencida sai como desconhecida.
export function resumoParaTransferencia(data: Ficha, agora: number, idioma: string, motivo?: Bloqueio | null): string | null {
  const rede = data.leitura;
  const linha = data.contratos.find(c => c.id === rede?.contrato);
  if (!rede || !linha) return null;
  const hora = new Date(data.consulta).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" });
  return [
    `Contrato #${linha.id} (${linha.local}), ${linha.status}. ${internetDoContrato(linha, motivo)} no IXC.`,
    `Sessão: ${sessaoNaHora(rede, data.consulta, agora) ?? "sem leitura recente"}.`,
    `RX: ${recente(rede.sinal_em, agora) && rede.rx !== null ? rede.rx + " dBm" : "sem leitura recente"}.`,
    `Porta: ${rotuloColetivo(data, agora)}.`,
    orientacao(data, agora),
    `Leitura IXC em ${hora}.`,
  ].join(" ").slice(0, TETO_DO_MOTIVO);
}
