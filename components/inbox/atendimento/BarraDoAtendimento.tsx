"use client";

import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { tempoDecorrido } from "@/lib/inbox/quadro-de-atendimento";
import { Clock, X } from "@/lib/ui/icons";

/** O alto da janela de atendimento: há quanto tempo ele dura e a saída. */
export function BarraDoAtendimento({ conversa, onFechar, acoes }: { conversa: ConversationWithContact | null; onFechar: () => void; acoes?: ReactNode }) {
  const t = useT();
  // Nasce vazio: o relógio do servidor e o do navegador discordariam no segundo.
  const [agora, setAgora] = useState<Date | null>(null);
  useEffect(() => {
    setAgora(new Date());
    const timer = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const tempo = agora && conversa ? tempoDecorrido(conversa.service_started_at, conversa.service_closed_at, agora) : null;
  return (
    <div className="col-span-full hidden items-center gap-3 border-b border-border bg-background px-4 py-2 md:flex">
      {tempo && (
        <p data-testid="tempo-do-atendimento" className="flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
          <Clock size={14} aria-hidden />
          <span>{conversa?.service_closed_at ? t("Duração do atendimento") : t("Tempo decorrido")}</span>
          <span className="tabular-nums">
            {t("{d} dias {h} h {m} min {s} s")
              .replace("{d}", String(tempo.d)).replace("{h}", String(tempo.h))
              .replace("{m}", String(tempo.m)).replace("{s}", String(tempo.s))}
          </span>
        </p>
      )}
      <div className="ml-auto flex items-center gap-2">
      {acoes}
      <Button variant="ghost" size="sm" className="gap-1.5" onClick={onFechar} title={t("Fechar a janela não encerra o atendimento.")}>
        <X size={16} aria-hidden />
        {t("Fechar janela")}
      </Button>
      </div>
    </div>
  );
}
