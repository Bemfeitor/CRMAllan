import { outraPessoa, type ConversaDaEquipe } from "@/lib/team-chat/regras";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

type Tradutor = (texto: string) => string;

/** O grupo tem nome; a direta leva o nome da outra pessoa. */
export function tituloDaConversa(conversa: ConversaDaEquipe, eu: string, t: Tradutor): string {
  if (conversa.kind === "group") return conversa.name ?? t("Grupo");
  const outra = outraPessoa(conversa, eu);
  return outra ? rotuloDoMembro(outra, t) : t("Pessoa que saiu da equipe");
}

export function resumoDaMidia(mime: string, t: Tradutor): string {
  if (mime.startsWith("image/")) return t("Imagem");
  if (mime.startsWith("audio/")) return t("Áudio");
  if (mime.startsWith("video/")) return t("Vídeo");
  return t("Arquivo");
}

/** A última mensagem na lista. Em grupo, e quando é da própria pessoa, diz de quem é. */
export function previaDaConversa(conversa: ConversaDaEquipe, eu: string, t: Tradutor): string {
  const ultima = conversa.last_message;
  if (!ultima) return t("Nenhuma mensagem ainda");
  const texto = ultima.deleted
    ? t("Mensagem apagada")
    : (ultima.body ?? resumoDaMidia(ultima.media_mime ?? "", t));
  if (ultima.author_user_id === eu) return `${t("Você")}: ${texto}`;
  if (conversa.kind === "direct") return texto;
  const autor = conversa.members.find((m) => m.user_id === ultima.author_user_id);
  return autor ? `${rotuloDoMembro(autor, t)}: ${texto}` : texto;
}
