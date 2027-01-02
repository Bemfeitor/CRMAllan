import { useEffect, useState } from "react";

import { apiClient } from "@/lib/api/client";
import type { interpretar } from "@/lib/isp/incidentes";

export type Servico = ReturnType<typeof interpretar>[number];
export interface LeituraDosIncidentes {
  itens: Servico[];
  prata?: number;
  vps?: number;
  sugestao?: { nomes: string[]; origem: string; classe: string } | null;
}

/** A leitura dos serviços externos, refeita a cada minuto com a tela à vista. */
export function useIncidentes({ id, contato, revisao, mensagem }: { id: string; contato: string; revisao: string; mensagem?: string | null }) {
  const [dados, setDados] = useState<LeituraDosIncidentes>();
  const [erro, setErro] = useState(false);
  const [vez, setVez] = useState(0);
  useEffect(() => {
    let valido = true;
    async function ler() {
      try {
        const r = await apiClient.get<{ data: LeituraDosIncidentes }>(`/api/v1/conversations/${id}/incidentes`, {
          headers: { "x-isp-contato": contato, "x-isp-revisao": revisao }, timeoutMs: 6000,
        });
        if (!Array.isArray(r.data?.itens)) throw Error();
        if (valido) {
          setDados(r.data);
          setErro(false);
        }
      } catch {
        if (valido) {
          setErro(true);
          setDados(undefined);
        }
      }
    }
    void ler();
    const relogio = setInterval(() => { if (!document.hidden) void ler(); }, 60_000);
    return () => {
      valido = false;
      clearInterval(relogio);
    };
  }, [id, contato, revisao, mensagem, vez]);
  const foco = dados?.sugestao;
  return {
    dados, erro, atualizar: () => setVez((v) => v + 1),
    sugerido: (nome: string) => foco?.classe !== "outro" && !!foco?.nomes.includes(nome),
  };
}
