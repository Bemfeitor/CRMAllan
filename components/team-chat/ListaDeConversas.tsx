"use client";
import { iniciaisDe } from "@/components/agenda/paleta";
import { previaDaConversa, tituloDaConversa } from "@/components/team-chat/apresentacao";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { dataEHoraCompletas, horaCurta } from "@/lib/i18n/hora-curta";
import { NAO_LIDAS_MAXIMO, type ConversaDaEquipe } from "@/lib/team-chat/regras";
import { UsersThree } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Props {
  conversas: ConversaDaEquipe[];
  eu: string;
  aberta: string | null;
  onAbrir: (id: string) => void;
}

export function ListaDeConversas({ conversas, eu, aberta, onAbrir }: Props) {
  const t = useT();
  const locale = useLocaleDeData();
  return (
    <ul className="divide-y" aria-label={t("Conversas da equipe")}>
      {conversas.map((conversa) => {
        const titulo = tituloDaConversa(conversa, eu, t);
        const quando = conversa.last_message?.created_at;
        return (
          <li key={conversa.id}>
            <button
              type="button"
              aria-current={conversa.id === aberta ? "true" : undefined}
              onClick={() => onAbrir(conversa.id)}
              className={cn(
                "flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset",
                conversa.id === aberta && "bg-accent-soft hover:bg-accent-soft",
              )}
            >
              <Avatar className="h-9 w-9 shrink-0" aria-hidden>
                <AvatarFallback className="bg-surface-elevated text-xs font-medium text-text-muted">
                  {conversa.kind === "group" ? <UsersThree size={18} /> : iniciaisDe(titulo)}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{titulo}</span>
                  {quando && (
                    <span
                      className="shrink-0 text-xs text-muted-foreground"
                      title={dataEHoraCompletas(quando, locale)}
                    >
                      {horaCurta(quando, locale)}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-xs text-muted-foreground",
                      conversa.unread > 0 && "font-medium text-foreground",
                    )}
                  >
                    {previaDaConversa(conversa, eu, t)}
                  </span>
                  {conversa.unread > 0 && (
                    <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-foreground tabular-nums">
                      {conversa.unread >= NAO_LIDAS_MAXIMO ? "99+" : conversa.unread}
                      <span className="sr-only"> {t("não lidas")}</span>
                    </span>
                  )}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
