"use client";

import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { atendimentoDaConversa, useAtendimentos } from "@/hooks/inbox/useAtendimentos";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { apiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { tempoDecorrido } from "@/lib/inbox/quadro-de-atendimento";
import { textoDaConversa } from "@/lib/inbox/texto-da-conversa";
import type { Message } from "@/lib/types/messaging";
import { Clock, Copy, Printer, X } from "@/lib/ui/icons";

const ESTADOS_ENCERRADOS: readonly string[] = ["closed", "resolved", "archived"];

/** O alto da janela de atendimento: há quanto tempo ele dura, o protocolo e a saída. */
export function BarraDoAtendimento({ conversa, onFechar, acoes }: { conversa: ConversationWithContact | null; onFechar: () => void; acoes?: ReactNode }) {
  const t = useT();
  const locale = useLocaleDeData();
  const { data } = useAtendimentos(conversa);
  const atendimento = atendimentoDaConversa(data?.data, conversa?.id);
  const [copiando, setCopiando] = useState(false);
  // Nasce vazio: o relógio do servidor e o do navegador discordariam no segundo.
  const [agora, setAgora] = useState<Date | null>(null);
  useEffect(() => {
    setAgora(new Date());
    const timer = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Reaberta, a conversa guarda a hora do encerramento anterior: quem diz que acabou é o status.
  const fim = conversa && ESTADOS_ENCERRADOS.includes(conversa.status) ? conversa.service_closed_at : null;
  const tempo = agora && conversa ? tempoDecorrido(conversa.service_started_at, fim, agora) : null;

  async function copiar(texto: string, aviso: string) {
    try {
      if (!(await copyToClipboard(texto))) throw new Error("copia_recusada");
      toast.success(aviso);
    } catch {
      toast.error(t("Não deu para copiar. Selecione o texto e copie."));
    }
  }

  async function copiarConversa() {
    if (!conversa) return;
    setCopiando(true);
    try {
      const { data: mensagens } = await apiClient.get<{ data: Message[] }>(`/api/v1/conversations/${conversa.id}/messages?limit=100`);
      const texto = textoDaConversa(mensagens, { cliente: rotuloDoContato(conversa.contacts, t), locale: locale.code, t });
      if (!texto) toast.info(t("Esta conversa ainda não tem texto para copiar."));
      else await copiar(texto, t("Conversa copiada."));
    } catch (erro) {
      showApiError(erro);
    } finally {
      setCopiando(false);
    }
  }

  return (
    <div className="col-span-full hidden items-center gap-3 border-b border-border bg-background px-4 py-2 md:flex">
      {tempo && (
        <p data-testid="tempo-do-atendimento" className="flex shrink-0 items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
          <Clock size={14} aria-hidden />
          <span>{fim ? t("Duração do atendimento") : t("Tempo decorrido")}</span>
          <span className="tabular-nums">
            {t("{d} dias {h} h {m} min {s} s")
              .replace("{d}", String(tempo.d)).replace("{h}", String(tempo.h))
              .replace("{m}", String(tempo.m)).replace("{s}", String(tempo.s))}
          </span>
        </p>
      )}
      {atendimento && (
        <button
          type="button"
          data-testid="protocolo-do-atendimento"
          onClick={() => void copiar(atendimento.protocolo, t("Protocolo copiado."))}
          title={t("Copiar o protocolo")}
          className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs text-text-muted hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{t("Protocolo")}</span>
          <span className="truncate font-semibold tabular-nums text-text">{atendimento.protocolo}</span>
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {conversa && (
          <Button variant="ghost" size="sm" className="w-8 px-0" disabled={copiando} aria-label={t("Copiar a conversa")} title={t("Copiar a conversa")} onClick={() => void copiarConversa()}>
            <Copy size={16} aria-hidden />
          </Button>
        )}
        {conversa && atendimento && (
          <Button asChild variant="ghost" size="sm" className="w-8 px-0">
            <a
              href={`/api/v1/conversations/${conversa.id}/export?formato=pdf&atendimento=${atendimento.id}`}
              aria-label={t("Imprimir este atendimento")}
              title={t("Imprimir este atendimento (PDF)")}
            >
              <Printer size={16} aria-hidden />
            </a>
          </Button>
        )}
        {acoes}
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={onFechar} title={t("Fechar a janela não encerra o atendimento.")}>
          <X size={16} aria-hidden />
          {t("Fechar janela")}
        </Button>
      </div>
    </div>
  );
}
