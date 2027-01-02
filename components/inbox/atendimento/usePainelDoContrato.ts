import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import type { Assinante } from "@/lib/isp/assinante";
import type { Painel } from "@/lib/isp/painel";

interface Pedido {
  chave: readonly unknown[];
  contratos: Assinante["contratos"];
  /** Última mensagem do cliente: a leitura velha é refeita quando chega outra. */
  mensagem?: string | null;
  consultar: (contrato: string, signal: AbortSignal) => Promise<Painel>;
}

/** O contrato em atendimento e a leitura dele. Com mais de um contrato, só vale depois que a pessoa escolhe. */
export function usePainelDoContrato({ chave, contratos, mensagem, consultar }: Pedido) {
  // Nulo é o provedor não ter devolvido a lista.
  const todos = contratos ?? [];
  const ativos = todos.filter((c) => c.status === "ativo");
  const opcoes = ativos.length > 0 ? ativos : todos;
  const [escolha, setEscolha] = useState<string | null>(null);
  const contrato = opcoes.find((c) => c.id === escolha) ?? opcoes[0];

  const leitura = useQuery({
    queryKey: [...chave, "painel", contrato?.id],
    enabled: !!contrato,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => consultar(contrato!.id, signal),
  });
  useEffect(() => {
    if (!mensagem || !contrato || !leitura.dataUpdatedAt || Date.now() - leitura.dataUpdatedAt < 60_000) return;
    void leitura.refetch();
  }, [mensagem, contrato?.id]);
  // As leituras envelhecem com a tela aberta: "Online" de uma hora atrás não pode continuar verde.
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => {
    const relogio = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(relogio);
  }, []);

  return {
    opcoes, contrato, escolha, setEscolha, leitura,
    agora: Math.max(agora, leitura.dataUpdatedAt),
    confirmado: contrato?.status === "ativo" && (opcoes.length === 1 || escolha === contrato.id),
  };
}
