import { analisar, CONFIANCA, INTERNET_NO_IXC, qualidadeDoWifi, type Painel } from "./painel";
import { recente } from "./ficha";
import { normalizar } from "./incidentes";

export const demandas = {
  pagamento: "Pagamento informado",
  confianca: "Desbloqueio de confiança",
  financeiro: "Faturas e pagamentos",
  offline: "Sem conexão",
  wifi: "Wi-Fi e lentidão",
  quedas: "Quedas de conexão",
  rede: "Suporte técnico",
  geral: "Visão geral",
};
export type Tema = keyof typeof demandas;
export type Triagem = { tema: Tema; fonte: string };
export function termos(texto: string) {
  return normalizar(texto.slice(0, 900))
    .split(" ")
    .filter((t) =>
      /^(internet|net|conexao|wifi|wi|fi|rede|roteador|modem|fibra|sinal|vermelha|luz|lenta|lento|lentidao|devagar|fraco|fraca|ruim|oscilando|oscilacao|cai|caindo|quedas|queda|instavel|caiu|offline|voltou|sem|nao|funciona|conecta|acesso|consigo|abre|acessar|libera|liberar|liberacao|desbloqueio|desbloquear|desbloqueia|confianca|bloqueado|bloqueada|pagar|paguei|pago|pagamento|comprovante|ja|pix|vencimento|fatura|faturas|boleto|boletos|segunda|via|mensalidade|vencida|financeiro|atraso|suporte|tecnico|visita|cabo|travando|velocidade|hoje|ontem|ainda|quero|preciso|enviar|mandar|recebi)$/.test(
        t,
      ),
    )
    .slice(0, 45);
}
export function local(t: string[]): Tema {
  const tem = (r: RegExp) => t.some((x) => r.test(x));
  if (tem(/^(paguei|comprovante|pago)$/) && !t.join(" ").includes("nao paguei")) return "pagamento";
  if (tem(/^(libera|desbloque|confianca|bloquead)/)) return "confianca";
  if (tem(/^(boleto|pix|fatura|venc|mensalidade|financeiro|via|pagamento)/)) return "financeiro";
  if (tem(/^(caindo|oscil|quedas?|instavel|cai$)/)) return "quedas";
  if (tem(/^(lent|devagar|fraco|fraca|velocidade|travando)/)) return "wifi";
  if (
    tem(/^(caiu|offline|sem|nao|vermelha)$/) &&
    tem(/^(internet|net|conexao|wifi|rede|sinal|conecta|offline|luz|acesso)$/)
  )
    return "offline";
  return tem(/^(suporte|tecnico|visita|internet|wifi|rede|modem|roteador|fibra|conexao)$/)
    ? "rede"
    : "geral";
}
export function orientar(p: Painel | undefined, tema: Tema, agora: number) {
  if (!p || !recente(p.consulta, agora, 5))
    return ["Atualize a consulta para confirmar a situação no IXC."];
  const linhas: string[] = [];
  if (tema === "pagamento")
    linhas.push("Confira a baixa da fatura antes de solicitar outro pagamento.");
  if (p.internet !== "ativa") linhas.push(INTERNET_NO_IXC[p.internet].rotulo);
  if (tema === "confianca" || p.internet === "bloqueio_atraso")
    linhas.push(
      "Confiança · " + (p.confianca ? CONFIANCA[p.confianca.situacao].rotulo : "sem leitura"),
    );
  if (!["financeiro", "confianca"].includes(tema) || p.regiao?.estado === "suspeita") {
    linhas.push(...analisar(p, agora).frases);
    if (tema === "wifi")
      linhas.push(
        qualidadeDoWifi(p.wifi, agora)
          ? "Compare o desempenho perto do roteador e por cabo."
          : "Wi-Fi sem leitura válida. Confirme se também ocorre por cabo.",
      );
    if (tema === "quedas" || tema === "offline")
      linhas.push(
        p.quedas
          ? "Quedas em 24 h · " +
              p.quedas.total +
              (p.quedas.fonte === "leituras" ? " (amostragem)" : "")
          : "Sem histórico recente de quedas.",
      );
  }
  return linhas;
}
