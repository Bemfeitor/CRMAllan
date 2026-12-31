/**
 * O PAINEL DO ASSINANTE: financeiro e conexão numa olhada, com uma análise por regra fixa.
 *
 * `null` num bloco = a fonte não respondeu ou não está ligada. A tela diz "sem leitura"; nunca "normal".
 */
import { z } from "zod";

import { vencida, type Fatura } from "@/lib/isp/assinante";
import { recente, type Ficha } from "@/lib/isp/ficha";

const id = z.string().regex(/^[1-9]\d{0,14}$/);
const instante = z.string().datetime();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const contagem = z.number().int().min(0).max(100_000);

export const painel = z.object({
  contrato: id,
  /** `bloqueada` = o leitor antigo, que não separa o motivo. */
  internet: z.enum(["ativa", "bloqueio_atraso", "bloqueio_manual", "financeiro_em_atraso", "aguardando_assinatura", "desativada", "bloqueada", "indefinida"]),
  confianca: z.object({
    situacao: z.enum(["tem_direito", "usada_no_mes", "ativa", "sem_bloqueio", "nao_permitido", "conferir", "inativo"]),
    ultima: dia.nullable(),
  }).strict().nullable(),
  /** As últimas faturas pagas do contrato, da mais nova à mais antiga. */
  pagas: z.array(z.object({ vencimento: dia.nullable(), paga_em: dia.nullable(), valor_cents: z.number().int().min(0) }).strict()).max(3).nullable(),
  rede: z.object({
    sessao: z.enum(["online", "offline", "indefinida"]), atualizacao: instante.nullable(),
    rx: z.number().min(-60).max(10).nullable(), sinal_em: instante.nullable(),
  }).strict().nullable(),
  /** `leituras` = contadas nas leituras a cada 15 minutos: queda curta pode ficar fora. */
  quedas: z.object({ total: contagem, ultima: instante.nullable(), fonte: z.enum(["fibra", "leituras"]) }).strict().nullable(),
  wifi: z.object({
    dispositivos: contagem, regulares: contagem.nullable(), fracos: contagem.nullable(),
    media: z.number().min(-120).max(0).nullable(), atualizado: instante.nullable(),
  }).strict().nullable(),
  /** Quem divide a mesma porta de fibra e caiu nas últimas horas. */
  regiao: z.object({ estado: z.enum(["normal", "suspeita"]), vizinhos: contagem, fora: contagem }).strict().nullable(),
  consulta: instante,
}).strict();
export type Painel = z.infer<typeof painel>;

/** O que dá para mostrar enquanto o leitor não conhece a consulta do painel. */
export function painelDaFicha(ficha: Ficha): Painel | null {
  const c = ficha.contratos.find((k) => k.id === ficha.leitura?.contrato);
  if (!c || !ficha.leitura) return null;
  const { sessao, atualizacao, rx, sinal_em } = ficha.leitura;
  return {
    contrato: c.id, internet: c.internet, confianca: null, pagas: null, rede: { sessao, atualizacao, rx, sinal_em },
    quedas: null, wifi: null, regiao: null, consulta: ficha.consulta,
  };
}

export type Nivel = "bom" | "atencao" | "ruim" | "neutro";

export const INTERNET_NO_IXC: Record<Painel["internet"], { rotulo: string; nivel: Nivel }> = {
  ativa: { rotulo: "Liberada", nivel: "bom" },
  bloqueio_atraso: { rotulo: "Bloqueada por atraso", nivel: "ruim" },
  bloqueio_manual: { rotulo: "Bloqueio manual", nivel: "ruim" },
  financeiro_em_atraso: { rotulo: "Financeiro em atraso", nivel: "atencao" },
  aguardando_assinatura: { rotulo: "Aguardando assinatura", nivel: "atencao" },
  desativada: { rotulo: "Desativada", nivel: "neutro" },
  bloqueada: { rotulo: "Bloqueada", nivel: "ruim" },
  indefinida: { rotulo: "Sem situação clara", nivel: "neutro" },
};
const BLOQUEIOS: ReadonlySet<Painel["internet"]> = new Set(["bloqueio_atraso", "bloqueio_manual", "bloqueada"]);

export const CONFIANCA: Record<NonNullable<Painel["confianca"]>["situacao"], { rotulo: string; nivel: Nivel }> = {
  tem_direito: { rotulo: "Tem direito", nivel: "bom" },
  usada_no_mes: { rotulo: "Já usado neste mês", nivel: "atencao" },
  ativa: { rotulo: "Em uso agora", nivel: "atencao" },
  sem_bloqueio: { rotulo: "Não precisa, está liberada", nivel: "neutro" },
  nao_permitido: { rotulo: "Não permitido no contrato", nivel: "ruim" },
  conferir: { rotulo: "Conferir no IXC", nivel: "atencao" },
  inativo: { rotulo: "Contrato inativo", nivel: "neutro" },
};

const UM_DIA_MIN = 24 * 60;

/** Faixa usual de fibra residencial: até -25 dBm bom, até -27 no limite. Leitura de mais de um dia não vale. */
export function nivelDoSinal(rede: Painel["rede"], agora: number): Nivel {
  if (!rede || rede.rx === null || !recente(rede.sinal_em, agora, UM_DIA_MIN)) return "neutro";
  if (rede.rx >= -25) return "bom";
  return rede.rx >= -27 ? "atencao" : "ruim";
}

/** `null` = aparelho sem leitura das últimas seis horas, ou ninguém conectado para medir. */
export function qualidadeDoWifi(wifi: Painel["wifi"], agora: number): { rotulo: string; nivel: Nivel } | null {
  if (!wifi || !recente(wifi.atualizado, agora, 6 * 60) || wifi.dispositivos === 0) return null;
  const parte = (n: number | null) => (n ?? 0) / wifi.dispositivos;
  if (wifi.media === null && wifi.fracos === null && wifi.regulares === null) return null;
  if (parte(wifi.fracos) >= 0.3 || (wifi.media ?? 0) < -75) return { rotulo: "Fraca", nivel: "ruim" };
  if ((wifi.fracos ?? 0) > 0 || parte(wifi.regulares) >= 0.5 || (wifi.media ?? 0) < -67) return { rotulo: "Regular", nivel: "atencao" };
  return { rotulo: "Boa", nivel: "bom" };
}

export const MUITAS_QUEDAS = 3;

/** As frases saem inteiras daqui para a tela traduzir. A primeira é a que manda na cor. */
export function analisar(p: Painel, agora: number): { nivel: Nivel; frases: string[] } {
  const achados: { nivel: Nivel; frase: string }[] = [];
  const add = (nivel: Nivel, frase: string) => achados.push({ nivel, frase });
  const sessao = p.rede && recente(p.rede.atualizacao, agora) ? p.rede.sessao : "indefinida";
  const sinal = nivelDoSinal(p.rede, agora);
  const wifi = qualidadeDoWifi(p.wifi, agora);
  const bloqueada = BLOQUEIOS.has(p.internet);

  if (p.regiao?.estado === "suspeita") add("ruim", "Vários clientes da mesma porta de fibra caíram. Fale com a operação de rede antes de agendar visita.");
  if (bloqueada) add("ruim", "A internet está bloqueada no IXC. Resolva o bloqueio antes de tratar como defeito.");
  if (sessao === "offline" && !bloqueada && p.regiao?.estado !== "suspeita") add("ruim", "A conexão está offline. Confira se o aparelho está ligado e as luzes dele.");
  if (sinal === "ruim") add("ruim", "O sinal da fibra está fraco. Encaminhe para o suporte técnico.");
  if (sinal === "atencao") add("atencao", "O sinal da fibra está no limite. Acompanhe e confira se há fibra dobrada ou conector solto.");
  if ((p.quedas?.total ?? 0) >= MUITAS_QUEDAS) add("atencao", "A conexão caiu várias vezes nas últimas 24 horas. Verifique energia, cabo e fibra.");
  if (wifi && wifi.nivel !== "bom") add("atencao", "Há sinais de instabilidade no Wi-Fi da casa. Verifique os aparelhos com sinal fraco.");
  if (achados.length > 0) return { nivel: achados.some((a) => a.nivel === "ruim") ? "ruim" : "atencao", frases: achados.map((a) => a.frase) };
  if (sessao === "online" && sinal === "bom") return { nivel: "bom", frases: ["Nenhum sinal de problema nas leituras disponíveis."] };
  return { nivel: "neutro", frases: ["Faltam leituras recentes para analisar a conexão."] };
}

export interface Financeiro {
  /** Valor da próxima fatura do contrato ou, sem ela, da última paga. */
  mensalidade_cents: number | null;
  proximo: string | null;
  vencidas: number;
  vencidas_cents: number;
  /** A fatura mais recente que já venceu: em aberto há prioridade sobre a última paga. */
  ultima: { paga: boolean; vencimento: string | null; paga_em: string | null } | null;
}

/** `faturas` = as em aberto. Fatura sem contrato no cadastro entra na conta: pode ser deste. */
export function resumoFinanceiro(faturas: Fatura[], pagas: Painel["pagas"], contrato: string, hoje: string): Financeiro {
  const doContrato = faturas.filter((f) => f.contrato === null || f.contrato === contrato)
    .sort((a, b) => (a.vencimento ?? "9999").localeCompare(b.vencimento ?? "9999"));
  const emAtraso = doContrato.filter((f) => vencida(f.vencimento, hoje));
  const aVencer = doContrato.filter((f) => f.vencimento !== null && !vencida(f.vencimento, hoje));
  const proxima = aVencer.find((f) => f.contrato === contrato) ?? aVencer[0];
  const paga = pagas?.[0];
  const aberta = emAtraso.at(-1);
  const ultima = aberta && (aberta.vencimento ?? "") >= (paga?.vencimento ?? "")
    ? { paga: false, vencimento: aberta.vencimento, paga_em: null }
    : paga ? { paga: true, vencimento: paga.vencimento, paga_em: paga.paga_em } : null;
  return {
    mensalidade_cents: proxima?.valor_cents ?? paga?.valor_cents ?? null,
    proximo: proxima?.vencimento ?? null,
    vencidas: emAtraso.length, vencidas_cents: emAtraso.reduce((s, f) => s + f.valor_cents, 0), ultima,
  };
}
