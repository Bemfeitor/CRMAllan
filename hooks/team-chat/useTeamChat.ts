"use client";
import { useCallback, useMemo } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useRefetchDeSeguranca } from "@/hooks/realtime/useRefetchDeSeguranca";
import { apiClient } from "@/lib/api/client";
import { ApiError, type ApiErrorBody } from "@/lib/api/types";
import { randomId } from "@/lib/random-id";
import type {
  ConversaDaEquipe,
  MensagemDaEquipe,
  PaginaDeMensagens,
  PessoaDaEquipe,
} from "@/lib/team-chat/regras";

const LISTA = ["team-chat", "lista"] as const;
const MENSAGENS = ["team-chat", "mensagens"] as const;
const base = (chatId: string) => `/api/v1/team-chat/${chatId}`;

export function enderecoDaMidia(chatId: string, mensagemId: string, baixar = false): string {
  return `${base(chatId)}/messages/${mensagemId}/media${baixar ? "?baixar=1" : ""}`;
}

export function useConversasDaEquipe() {
  return useQuery({
    queryKey: LISTA,
    queryFn: async () => (await apiClient.get<{ data: ConversaDaEquipe[] }>("/api/v1/team-chat")).data,
  });
}

export function usePessoasDaEquipe(enabled: boolean) {
  return useQuery({
    queryKey: ["team-chat", "pessoas"],
    queryFn: async () => (await apiClient.get<{ data: PessoaDaEquipe[] }>("/api/v1/team-chat/people")).data,
    enabled,
    staleTime: 60_000,
  });
}

export function useMensagensDaEquipe(chatId: string) {
  return useInfiniteQuery({
    queryKey: [...MENSAGENS, chatId],
    queryFn: ({ pageParam }) =>
      apiClient.get<PaginaDeMensagens>(
        `${base(chatId)}/messages${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (pagina) => (pagina.meta?.has_more ? (pagina.meta.cursor ?? undefined) : undefined),
  });
}

/**
 * Mensagem nova, apagada e leitura chegam pelo Realtime; a RLS do banco entrega só o das conversas de
 * que a pessoa participa. Nome de grupo e saída de membro não têm evento próprio: a releitura
 * periódica, que também cobre evento perdido, os traz.
 */
export function useTeamChatAoVivo(orgId: string | null, userId: string, chatAberto: string | null) {
  const qc = useQueryClient();

  const aoMudarMensagem = useCallback(
    (payload: unknown) => {
      const evento = payload as { new?: { chat_id?: string } } | null;
      const chatId = evento?.new?.chat_id;
      void qc.invalidateQueries({ queryKey: LISTA });
      void qc.invalidateQueries({ queryKey: chatId ? [...MENSAGENS, chatId] : MENSAGENS });
    },
    [qc],
  );
  const { ultimaEntrega } = useRealtimeChannel({
    name: `team-chat-mensagens-${orgId ?? "sem-org"}`,
    ...(orgId
      ? {
          postgresChanges: {
            event: "*" as const,
            schema: "public",
            table: "team_chat_messages",
            filter: `organization_id=eq.${orgId}`,
          },
        }
      : {}),
    onChange: aoMudarMensagem,
    enabled: !!orgId,
    queryKeys: [["team-chat"]],
  });

  // Entrar numa conversa (ou ler em outra aba) mexe na linha da própria pessoa.
  const aoMudarParticipacao = useCallback(() => {
    void qc.invalidateQueries({ queryKey: LISTA });
  }, [qc]);
  useRealtimeChannel({
    name: `team-chat-participacoes-${orgId ?? "sem-org"}-${userId}`,
    ...(orgId
      ? {
          postgresChanges: {
            event: "*" as const,
            schema: "public",
            table: "team_chat_members",
            filter: `user_id=eq.${userId}`,
          },
        }
      : {}),
    onChange: aoMudarParticipacao,
    enabled: !!orgId,
    queryKeys: [LISTA],
  });

  useRefetchDeSeguranca<ConversaDaEquipe[]>({
    queryKey: LISTA,
    assinatura: assinaturaDaLista,
    ultimaEntrega,
  });
  const chaveAberta = useMemo(() => [...MENSAGENS, chatAberto ?? "nenhuma"], [chatAberto]);
  useRefetchDeSeguranca<InfiniteData<PaginaDeMensagens>>({
    queryKey: chaveAberta,
    assinatura: assinaturaDasMensagens,
    ultimaEntrega,
    enabled: chatAberto !== null,
  });
}

/** Só o que o canal de MENSAGENS deveria ter trazido: não lidas e membros mudam por outros caminhos. */
function assinaturaDaLista(lista: ConversaDaEquipe[] | undefined): string {
  return (lista ?? []).map((c) => `${c.id}:${c.last_message?.created_at ?? ""}`).sort().join("|");
}

function assinaturaDasMensagens(dado: InfiniteData<PaginaDeMensagens> | undefined): string {
  return (dado?.pages[0]?.data ?? []).map((m) => `${m.id}:${m.deleted}`).join("|");
}

/** Põe a mensagem enviada na tela sem esperar a releitura. */
function mostrarEnviada(qc: QueryClient, chatId: string, mensagem: MensagemDaEquipe) {
  qc.setQueryData<InfiniteData<PaginaDeMensagens, string | null>>([...MENSAGENS, chatId], (antes) => {
    const [primeira, ...resto] = antes?.pages ?? [];
    if (!antes || !primeira || primeira.data.some((m) => m.id === mensagem.id)) return antes;
    return { ...antes, pages: [{ ...primeira, data: [mensagem, ...primeira.data] }, ...resto] };
  });
  void qc.invalidateQueries({ queryKey: LISTA });
}

export function useEnviarTexto(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: string) =>
      (await apiClient.post<{ data: MensagemDaEquipe }>(`${base(chatId)}/messages`, { id: randomId(), body }))
        .data,
    onSuccess: (mensagem) => mostrarEnviada(qc, chatId, mensagem),
    onError: showApiError,
  });
}

export function useEnviarArquivo(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ arquivo, nome, gravado }: { arquivo: Blob; nome: string; gravado: boolean }) => {
      const form = new FormData();
      form.append("id", randomId());
      if (gravado) form.append("gravado", "1");
      form.append("file", arquivo, nome);
      const res = await fetch(`${base(chatId)}/files`, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as Partial<ApiErrorBody> & { data?: MensagemDaEquipe };
      if (!res.ok || !json.data) {
        const e = json.error;
        throw new ApiError(res.status, e?.code ?? "upload_failed", e?.details, e?.request_id ?? "", e?.message);
      }
      return json.data;
    },
    onSuccess: (mensagem) => mostrarEnviada(qc, chatId, mensagem),
    onError: showApiError,
  });
}

export function useApagarMensagem(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mensagemId: string) => apiClient.delete(`${base(chatId)}/messages/${mensagemId}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...MENSAGENS, chatId] });
      void qc.invalidateQueries({ queryKey: LISTA });
    },
    onError: showApiError,
  });
}

/** Sem aviso de erro: falhar aqui só deixa o contador como estava, e a próxima leitura tenta de novo. */
export function useMarcarComoLida() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => apiClient.post(`${base(chatId)}/read`, {}),
    onSuccess: (_resposta, chatId) => {
      qc.setQueryData<ConversaDaEquipe[]>(LISTA, (antes) =>
        antes?.map((c) => (c.id === chatId ? { ...c, unread: 0 } : c)),
      );
    },
  });
}

export type NovaConversa =
  | { kind: "direct"; user_id: string }
  | { kind: "group"; name: string; member_ids: string[] };

export function useCriarConversa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (pedido: NovaConversa) =>
      (await apiClient.post<{ data: { id: string } }>("/api/v1/team-chat", pedido)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: LISTA }),
    onError: showApiError,
  });
}

export function useEditarGrupo(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mudanca: { name?: string; add?: string[]; remove?: string[] }) =>
      apiClient.patch(base(chatId), mudanca),
    onSuccess: () => qc.invalidateQueries({ queryKey: LISTA }),
    onError: showApiError,
  });
}

export function useSairDoGrupo(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post(`${base(chatId)}/leave`, {}),
    onSuccess: () => {
      qc.removeQueries({ queryKey: [...MENSAGENS, chatId] });
      return qc.invalidateQueries({ queryKey: LISTA });
    },
    onError: showApiError,
  });
}
