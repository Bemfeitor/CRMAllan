/**
 * A SITUAÇÃO DO CLIENTE EM UMA FRASE, por assunto. É o que as laterais limpas mostram em letra grande, ou
 * ao lado do nome de cada seção, para o atendente entender sem ler a tabela.
 *
 * Falta de leitura nunca vira "tudo bem": sem dado, a frase diz que não há leitura.
 */
import { vencida, type Assinante } from "./assinante";
import { sessaoNaHora } from "./ficha";
import { analisar, INTERNET_NO_IXC, MUITAS_QUEDAS, nivelDoSinal, qualidadeDoWifi, type Nivel, type Painel } from "./painel";

export interface Frase {
  titulo: string;
  detalhe?: string;
  nivel: Nivel;
}

interface Dados {
  t: (texto: string) => string;
  dinheiro: (cents: number) => string;
  dia: (iso: string | null) => string;
  p?: Painel;
  /** A situação no IXC com o motivo do bloqueio, quando a cópia do CRM o conhece. */
  internet?: Painel["internet"];
  faturas: Assinante["faturas"];
  hoje: string;
  agora: number;
  consultando: boolean;
}

export type Situacoes = Record<"inicio" | "financeiro" | "suporte" | "rede", Frase>;

const BLOQUEADA: ReadonlySet<Painel["internet"]> = new Set(["bloqueio_atraso", "bloqueio_manual", "bloqueada"]);
const ORDEM: Record<Nivel, number> = { ruim: 3, atencao: 2, neutro: 1, bom: 0 };

function financeiro({ t, dinheiro, dia, faturas, hoje }: Dados): Frase {
  if (!faturas) return { titulo: t("Faturas sem leitura"), nivel: "neutro" };
  const atrasadas = faturas.itens.filter((f) => vencida(f.vencimento, hoje));
  if (atrasadas.length > 0) {
    return {
      titulo: t("{valor} em atraso").replace("{valor}", dinheiro(atrasadas.reduce((s, f) => s + f.valor_cents, 0))),
      detalhe: `${atrasadas.length} ${atrasadas.length === 1 ? t("fatura vencida") : t("faturas vencidas")}`,
      nivel: "ruim",
    };
  }
  // A lista veio cortada: as que faltam podem estar vencidas.
  if (faturas.total > faturas.itens.length) return { titulo: t("Confira as faturas no IXC"), nivel: "neutro" };
  const proxima = faturas.itens.flatMap((f) => (f.vencimento ? [f.vencimento] : [])).sort()[0];
  return faturas.itens.length > 0
    ? { titulo: t("Nenhuma fatura em atraso"), detalhe: proxima && `${t("Próximo vencimento")} ${dia(proxima)}`, nivel: "bom" }
    : { titulo: t("Nenhuma fatura em aberto"), nivel: "bom" };
}

function suporte({ t, p, internet, agora, consultando }: Dados): Frase {
  if (!p) return { titulo: consultando ? t("Consultando…") : t("Conexão sem leitura"), nivel: "neutro" };
  const analise = analisar(p, agora);
  const detalhe = analise.frases[0] && t(analise.frases[0]);
  const diz = (titulo: string, nivel: Nivel): Frase => ({ titulo, detalhe, nivel });
  const sessao = sessaoNaHora(p.rede, p.consulta, agora);
  const sinal = nivelDoSinal(p.rede, agora);
  const wifi = qualidadeDoWifi(p.wifi, agora);
  if (p.regiao?.estado === "suspeita") return diz(t("Possível problema na região"), "ruim");
  if (BLOQUEADA.has(p.internet)) return diz(`${t("Internet")}: ${t(INTERNET_NO_IXC[internet ?? p.internet].rotulo).toLocaleLowerCase()}`, "ruim");
  if (sessao === "offline") return diz(t("Cliente sem conexão"), "ruim");
  if (sinal === "ruim") return diz(t("Sinal da fibra fraco"), "ruim");
  if (sinal === "atencao") return diz(t("Sinal da fibra no limite"), "atencao");
  if (wifi && wifi.nivel !== "bom") return diz(wifi.nivel === "ruim" ? t("Wi-Fi fraco na casa") : t("Wi-Fi regular na casa"), "atencao");
  if ((p.quedas?.total ?? 0) >= MUITAS_QUEDAS) return diz(t("{n} quedas em 24 horas").replace("{n}", String(p.quedas!.total)), "atencao");
  if (sessao !== "online") return diz(t("Conexão sem leitura"), "neutro");
  return sinal === "bom" ? diz(t("Online, sem alertas"), "bom") : diz(t("Online"), "neutro");
}

function rede({ t, p, agora, consultando }: Dados): Frase {
  const wifi = p ? qualidadeDoWifi(p.wifi, agora) : null;
  if (!wifi) return { titulo: consultando && !p ? t("Consultando…") : t("Wi-Fi sem leitura"), nivel: "neutro" };
  return {
    titulo: wifi.nivel === "bom" ? t("Wi-Fi bom na casa") : wifi.nivel === "ruim" ? t("Wi-Fi fraco na casa") : t("Wi-Fi regular na casa"),
    detalhe: `${t("Dispositivos conectados")}: ${p!.wifi!.dispositivos}`,
    nivel: wifi.nivel === "ruim" ? "atencao" : wifi.nivel,
  };
}

export function situacoes(d: Dados): Situacoes {
  const s = { financeiro: financeiro(d), suporte: suporte(d), rede: rede(d) };
  // No empate manda a conexão: cliente bloqueado ou sem internet é o assunto antes da conta.
  return { ...s, inicio: ORDEM[s.financeiro.nivel] > ORDEM[s.suporte.nivel] && s.financeiro.nivel !== "neutro" ? s.financeiro : s.suporte };
}

/** O que dizer do desbloqueio de confiança. As frases saem inteiras para a tela traduzir. */
export function explicarConfianca(p: Painel | undefined): string {
  switch (p?.confianca?.situacao) {
    case "tem_direito":
      return p.internet === "bloqueio_atraso" ? "O cliente tem direito à liberação deste mês." : "O bloqueio não é por atraso. A liberação não se aplica.";
    case "usada_no_mes": return "A liberação deste mês já foi usada.";
    case "ativa": return "A liberação está valendo agora.";
    case "sem_bloqueio": return "A internet não está bloqueada por atraso.";
    case "nao_permitido": return "O contrato não permite o desbloqueio de confiança.";
    case "conferir": return "O IXC não deixou claro. Confira lá antes de prometer.";
    case "inativo": return "O contrato está inativo.";
    default: return "O IXC não informou se o cliente tem direito.";
  }
}
