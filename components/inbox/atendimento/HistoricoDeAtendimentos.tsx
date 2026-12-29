"use client";

import { format, type Locale } from "date-fns";

import { Card } from "@/components/ui/card";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useAtendimentos } from "@/hooks/inbox/useAtendimentos";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { Printer } from "@/lib/ui/icons";

const quando = (iso: string, locale: Locale) => format(new Date(iso), "dd/MM/yy HH:mm", { locale });

/** Os atendimentos anteriores do contato: protocolo, quando, com quem, por que encerrou e o PDF. */
export function HistoricoDeAtendimentos({ conversation }: { conversation: ConversationWithContact }) {
  const t = useT();
  const locale = useLocaleDeData();
  const { data, isPending, isError } = useAtendimentos(conversation);
  const encerrados = (data?.data ?? []).filter((a) => a.closed_at !== null);
  return (
    <section data-testid="historico-de-atendimentos">
      <h3 className="text-xs font-semibold text-text">{t("Histórico de atendimentos")}</h3>
      {isPending ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("Carregando…")}</p>
      ) : isError ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("Não consegui ler estes dados.")}</p>
      ) : encerrados.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("Nenhum atendimento encerrado com este contato.")}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {encerrados.map((a) => (
            <li key={a.id}>
              <Card className="flex items-start gap-2 p-3 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-semibold tabular-nums">{a.protocolo}</p>
                  <p className="text-muted-foreground">{quando(a.started_at, locale)} – {quando(a.closed_at!, locale)}</p>
                  <p className="truncate">{a.close_reason ? t(a.close_reason) : t("Sem motivo registrado")}</p>
                  <p className="truncate text-muted-foreground">
                    {a.assigned_to_user_name ?? (a.closed_kind === "automacao" ? t("Automação") : t("Sem responsável"))}
                  </p>
                </div>
                <a
                  href={`/api/v1/conversations/${a.conversation_id}/export?formato=pdf&atendimento=${a.id}`}
                  aria-label={`${t("Imprimir este atendimento")} ${a.protocolo}`}
                  title={t("Imprimir este atendimento (PDF)")}
                  className="shrink-0 rounded-md p-1 text-text-muted hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Printer size={16} aria-hidden />
                </a>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
