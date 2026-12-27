"use client";
import { Button } from "@/components/ui/button";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { enderecoDaMidia } from "@/hooks/team-chat/useTeamChat";
import { dataEHoraCompletas } from "@/lib/i18n/hora-curta";
import type { MensagemDaEquipe } from "@/lib/team-chat/regras";
import { FileText, Trash } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";
import { cn } from "@/lib/utils";

interface Props {
  chatId: string;
  mensagem: MensagemDaEquipe;
  minha: boolean;
  /** Em grupo, de quem é; numa sequência da mesma pessoa, só na primeira. */
  mostrarAutor: boolean;
  /** `null` quando a pessoa não pode apagar esta mensagem. */
  onApagar: (() => void) | null;
}

function Midia({ chatId, mensagem }: { chatId: string; mensagem: MensagemDaEquipe }) {
  const t = useT();
  const mime = mensagem.media_mime ?? "";
  const endereco = enderecoDaMidia(chatId, mensagem.id);
  if (mime.startsWith("image/")) {
    return (
      <a href={endereco} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- rota autenticada que redireciona para URL assinada */}
        <img
          src={endereco}
          alt={mensagem.media_name ?? t("Imagem")}
          loading="lazy"
          className="max-h-72 min-h-16 max-w-full rounded-lg object-contain"
        />
      </a>
    );
  }
  if (mime.startsWith("audio/")) {
    return <audio controls preload="none" src={endereco} className="w-64 max-w-full" aria-label={t("Áudio")} />;
  }
  if (mime.startsWith("video/")) {
    return <video controls preload="none" src={endereco} className="max-h-72 max-w-full rounded-lg" />;
  }
  return (
    <a
      href={enderecoDaMidia(chatId, mensagem.id, true)}
      className="flex min-h-11 items-center gap-2 underline underline-offset-2"
    >
      <FileText size={22} className="shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{mensagem.media_name ?? t("Arquivo")}</span>
    </a>
  );
}

export function BalaoDaMensagem({ chatId, mensagem, minha, mostrarAutor, onApagar }: Props) {
  const t = useT();
  const locale = useLocaleDeData();
  const quando = new Date(mensagem.created_at);
  const hora = `${String(quando.getHours()).padStart(2, "0")}:${String(quando.getMinutes()).padStart(2, "0")}`;
  return (
    <div className={cn("group flex items-center gap-1", minha ? "justify-end" : "justify-start")}>
      {onApagar && !mensagem.deleted && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          // No toque não existe passar o mouse: ali o botão fica sempre à vista.
          className="shrink-0 text-muted-foreground pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"
          aria-label={t("Apagar mensagem")}
          onClick={onApagar}
        >
          <Trash aria-hidden />
        </Button>
      )}
      <div
        className={cn(
          "max-w-[75%] min-w-0 rounded-2xl px-3 py-2 text-sm shadow-sm",
          minha ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted text-foreground",
          mensagem.deleted && "bg-muted/60 text-muted-foreground italic ring-1 ring-border",
        )}
      >
        {mostrarAutor && (
          <p className="mb-0.5 text-xs font-semibold">
            {rotuloDoMembro({ full_name: mensagem.author_name, user_id: mensagem.author_user_id }, t)}
          </p>
        )}
        {mensagem.deleted ? (
          <p>{t("Mensagem apagada")}</p>
        ) : (
          <>
            {mensagem.media_mime && <Midia chatId={chatId} mensagem={mensagem} />}
            {mensagem.body && <p className="break-words whitespace-pre-wrap">{mensagem.body}</p>}
          </>
        )}
        <time
          dateTime={mensagem.created_at}
          title={dataEHoraCompletas(mensagem.created_at, locale)}
          className="mt-0.5 block text-right text-[11px] tabular-nums"
        >
          {hora}
        </time>
      </div>
    </div>
  );
}
