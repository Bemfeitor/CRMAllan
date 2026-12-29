"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { RegrasDoAtendimento } from "@/lib/atendimento/regras-do-atendimento";

export interface AtendimentoRegistrado {
  id: string;
  conversation_id: string;
  protocolo: string;
  started_at: string;
  closed_at: string | null;
  close_reason: string | null;
  closed_kind: "atendente" | "automacao" | "outro" | null;
  assigned_to_user_id: string | null;
  assigned_to_user_name: string | null;
  sector_id: string | null;
}

/** O atendimento atual e o histórico do contato. A revisão muda ao encerrar e ao reabrir. */
export function useAtendimentos(conversa: { id: string; service_revision?: number | null } | null) {
  return useQuery({
    queryKey: ["atendimentos", conversa?.id, conversa?.service_revision ?? null],
    enabled: conversa !== null,
    queryFn: () => apiClient.get<{ data: AtendimentoRegistrado[] }>(`/api/v1/conversations/${conversa!.id}/atendimentos`),
    staleTime: 30_000,
  });
}

/** O atendimento desta conversa: o aberto ou, encerrada, o último. */
export function atendimentoDaConversa(
  lista: readonly AtendimentoRegistrado[] | undefined,
  conversationId: string | undefined,
): AtendimentoRegistrado | null {
  return lista?.find((a) => a.conversation_id === conversationId) ?? null;
}

/** Motivos, tag obrigatória e meta de espera da organização. */
export function useRegrasDoAtendimento(ligado = true) {
  return useQuery({
    queryKey: ["regras-do-atendimento"],
    enabled: ligado,
    queryFn: () => apiClient.get<{ data: RegrasDoAtendimento }>("/api/v1/settings/regras-do-atendimento"),
    staleTime: 60_000,
  });
}
