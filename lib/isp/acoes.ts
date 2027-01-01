/**
 * AS AÇÕES DO PAINEL DE ATENDIMENTO: o que o atendente pode fazer pelo assinante, e o que o copiloto sugere.
 *
 * Duas origens. As do CRM funcionam aqui mesmo: levam Pix, boleto ou texto ao compositor, relêem o
 * contrato, abrem uma aba. As do provedor quem executa é o servidor dele, e só existem quando ele as
 * anuncia em `/v1/saude`: botão sem quem execute aparece travado, com o motivo.
 *
 * `senha` é a senha de manutenção. Só a manutenção da conexão a pede: cobrança, desbloqueio, chamado e
 * visita não.
 */
import type { Tema } from "./copiloto";
import { recente } from "./ficha";
import type { Painel } from "./painel";

export const ACOES_DO_PROVEDOR = ["reconectar", "reiniciar", "senha_wifi", "chamado", "visita"] as const;
export type AcaoDoProvedor = (typeof ACOES_DO_PROVEDOR)[number];
export type AcaoDoCrm = "pix" | "boleto" | "leitura" | "orientacao" | "agendar" | "incidentes";
export type AcaoId = AcaoDoProvedor | AcaoDoCrm;

export const GRUPOS = ["financeiro", "suporte", "atendimento"] as const;
export type Grupo = (typeof GRUPOS)[number];
export const NOME_DO_GRUPO: Record<Grupo, string> = { financeiro: "Financeiro", suporte: "Suporte", atendimento: "Atendimento" };

export const ACOES: Record<AcaoId, { rotulo: string; grupo: Grupo }> = {
  pix: { rotulo: "Enviar Pix", grupo: "financeiro" },
  boleto: { rotulo: "Enviar boleto", grupo: "financeiro" },
  leitura: { rotulo: "Atualizar leitura", grupo: "suporte" },
  orientacao: { rotulo: "Enviar orientação", grupo: "suporte" },
  reconectar: { rotulo: "Refazer conexão", grupo: "suporte" },
  reiniciar: { rotulo: "Reiniciar aparelho", grupo: "suporte" },
  senha_wifi: { rotulo: "Trocar senha do Wi-Fi", grupo: "suporte" },
  chamado: { rotulo: "Abrir chamado", grupo: "atendimento" },
  visita: { rotulo: "Abrir visita técnica", grupo: "atendimento" },
  agendar: { rotulo: "Agendar retorno", grupo: "atendimento" },
  incidentes: { rotulo: "Ver incidentes", grupo: "atendimento" },
};
export const TODAS_AS_ACOES = Object.keys(ACOES) as AcaoId[];

/** O que acontece com o cliente. É o texto da confirmação. */
export const EFEITO: Record<AcaoDoProvedor, string> = {
  reconectar: "A conexão cai e volta sozinha em instantes.",
  reiniciar: "O aparelho desliga e liga. O cliente fica alguns minutos sem internet.",
  senha_wifi: "Gera um link para o titular escolher a nova senha. O link vai para a mensagem, e você confere antes de enviar.",
  chamado: "Registra um chamado para este contrato no sistema do provedor.",
  visita: "Registra um pedido de visita técnica para este contrato no sistema do provedor.",
};

const MANUTENCAO: readonly string[] = ["reconectar", "reiniciar", "senha_wifi"];

export const ehDoProvedor = (id: string): id is AcaoDoProvedor => (ACOES_DO_PROVEDOR as readonly string[]).includes(id);
export const pedeSenha = (id: string): boolean => MANUTENCAO.includes(id);

const COBRANCA: readonly Tema[] = ["financeiro", "confianca", "pagamento"];
export const ehCobranca = (tema: Tema): boolean => COBRANCA.includes(tema);

/** As ações que o pedido do cliente e a leitura do contrato indicam, da primeira a tentar à última. */
export function sugerirAcoes(tema: Tema, p: Painel | undefined, agora: number): AcaoId[] {
  const atual = p && recente(p.consulta, agora, 5) ? p : undefined;
  // Queda de vizinhos na mesma porta: mexer no aparelho deste cliente não resolve e ainda o derruba.
  if (atual?.regiao?.estado === "suspeita" && !ehCobranca(tema)) return ["incidentes", "chamado"];
  if (tema === "pagamento") return ["leitura"];
  if (ehCobranca(tema) || atual?.internet === "bloqueio_atraso") return ["pix", "boleto"];
  switch (tema) {
    case "offline": return ["orientacao", "reconectar", "reiniciar", "visita"];
    case "wifi": return ["orientacao", "reiniciar", "senha_wifi"];
    case "quedas": return ["leitura", "orientacao", "reconectar", "visita"];
    case "rede": return ["leitura", "orientacao", "chamado"];
    default: return ["leitura"];
  }
}

/** Mensagem pronta para o cliente. Vai ao compositor; quem confere e envia é a pessoa. */
export function textoDeOrientacao(tema: Tema): string {
  switch (tema) {
    case "offline":
      return "Vamos resolver isso juntos. Por favor, confira se os cabos do aparelho estão bem encaixados, desligue-o da tomada por 30 segundos e ligue de novo. Depois, me diga quais luzes ficaram acesas.";
    case "wifi":
      return "Para entender a lentidão, faça um teste bem perto do aparelho de internet e me diga se melhora. Se tiver um computador ligado por cabo, teste nele também.";
    case "quedas":
      return "Para eu entender as quedas, me conte em quais horários elas acontecem e se as luzes do aparelho mudam de cor nesse momento.";
    default:
      return "Me conte o que está acontecendo com a sua internet: está sem conexão, lenta ou caindo de vez em quando?";
  }
}

export const textoDoLinkDoWifi = (link: string): string =>
  `Aqui está o link para você trocar a senha do seu Wi-Fi: ${link}\nEle vale por pouco tempo e só pode ser usado uma vez.`;
