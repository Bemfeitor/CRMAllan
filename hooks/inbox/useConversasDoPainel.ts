"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAutomaticoAtivo } from "@/hooks/ai/useAutomaticoAtivo";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { apiClient } from "@/lib/api/client";
import { consultasDoPainel } from "@/lib/inbox/painel-de-atendimento";

interface RespostaDaLista<C> {
  data: C[];
  meta?: { has_more?: boolean };
}

/**
 * As conversas das telas em colunas (Painel de atendimento e o quadro da Inbox):
 * as três consultas, o relógio e o "há mais de 100". A regra das colunas é de
 * quem chama.
 */
export function useConversasDoPainel<C>(numero: string) {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const fuso = activeOrg?.timezone;
  const { data: automaticoDaOrg } = useAutomaticoAtivo();
  // Identical poll responses keep their reference, but elapsed time and the local day still change.
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setAgora(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const consultas = consultasDoPainel({ numero, automaticoDaOrg, fuso });

  const abertas = useQuery({
    queryKey: ["painel-de-atendimento", consultas.abertas],
    queryFn: () => apiClient.get<RespostaDaLista<C>>(consultas.abertas),
    refetchInterval: 15_000,
    enabled: !!orgId,
  });
  const fila = useQuery({
    queryKey: ["painel-de-atendimento", consultas.fila],
    queryFn: () => apiClient.get<RespostaDaLista<C>>(consultas.fila),
    refetchInterval: 15_000,
    enabled: !!orgId,
  });
  const encerradas = useQuery({
    // Recompute midnight on each poll without fetching both yesterday and today at rollover.
    queryKey: ["painel-de-atendimento", "encerradas", orgId, numero, fuso],
    queryFn: () => apiClient.get<RespostaDaLista<C>>(consultasDoPainel({ numero, automaticoDaOrg, fuso }).encerradas),
    refetchInterval: 60_000,
    enabled: !!orgId,
  });

  const conversas = useMemo(
    () => [...(abertas.data?.data ?? []), ...(fila.data?.data ?? []), ...(encerradas.data?.data ?? [])],
    [abertas.data, fila.data, encerradas.data],
  );
  const listas = [abertas, fila, encerradas];
  return {
    conversas,
    agora,
    fuso,
    automaticoDaOrg,
    carregando: listas.some((lista) => lista.isPending),
    erro: listas.some((lista) => lista.isError),
    // Cada consulta devolve no máximo 100: se há mais, a coluna não é a lista inteira.
    truncado: listas.some((lista) => lista.data?.meta?.has_more === true),
  };
}
