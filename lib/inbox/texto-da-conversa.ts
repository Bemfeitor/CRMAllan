/**
 * A conversa em texto puro, para o botão "Copiar a conversa" da janela de
 * atendimento. Mensagem apagada ou retida não entra: o que a tela esconde não
 * pode sair pela área de transferência.
 */
import type { Message } from "@/lib/types/messaging";

type Linha = Pick<
  Message,
  "body" | "type" | "direction" | "sent_at" | "created_at" | "revoked_at" | "texto_retido" | "sent_by_user_name"
>;

export function textoDaConversa(
  mensagens: readonly Linha[],
  { cliente, locale, t }: { cliente: string; locale: string; t: (texto: string) => string },
): string {
  const instante = (m: Linha) => m.sent_at ?? m.created_at;
  return [...mensagens]
    .sort((a, b) => new Date(instante(a)).getTime() - new Date(instante(b)).getTime())
    .filter((m) => !m.revoked_at && !m.texto_retido)
    .map((m) => {
      const quem = m.direction === "inbound" ? cliente : (m.sent_by_user_name ?? t("Equipe"));
      const quando = new Date(instante(m)).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
      return `[${quando}] ${quem}: ${m.body?.trim() || `(${t("mídia")})`}`;
    })
    .join("\n");
}
