import { useEffect, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { recente } from "@/lib/isp/ficha";
import type { Painel } from "@/lib/isp/painel";

interface Pedido {
  p?: Painel;
  alvo: string;
  agora: number;
  base: string;
  headers: Record<string, string>;
  reler: () => void;
  confirmado: boolean;
  pendente: boolean;
}

/**
 * O DESBLOQUEIO DE CONFIANÇA em dois passos: o servidor confere o direito e devolve um recibo de 60
 * segundos; só o segundo toque libera. Sem direito lido há menos de dois minutos, nada sai daqui.
 */
export function useDesbloqueio({ p, alvo, agora, base, headers, reler, confirmado, pendente }: Pedido) {
  const [recibo, guardar] = useState("");
  const [ocupado, aguardar] = useState(false);
  const [aviso, dizer] = useState("");
  useEffect(() => {
    if (!recibo) return;
    const prazo = setTimeout(() => guardar(""), 60_000);
    return () => clearTimeout(prazo);
  }, [recibo]);
  const comDireito = p?.contrato === alvo && p.internet === "bloqueio_atraso" && p.confianca?.situacao === "tem_direito";
  const permitido = confirmado && !pendente && comDireito && recente(p.consulta, agora, 2);

  async function solicitar() {
    if (ocupado || !permitido) return;
    aguardar(true);
    dizer("");
    try {
      const { data } = await apiClient.post<{ data: { recibo?: string; resultado?: string } }>(
        base + "/copiloto",
        { contrato: alvo, ...(recibo ? { confirmar: recibo } : {}) },
        { headers, timeoutMs: 36000 },
      );
      if (!recibo && data.recibo) {
        guardar(data.recibo);
        return;
      }
      guardar("");
      dizer(
        data.resultado === "liberada"
          ? "Liberação confirmada pelo Dell. Peça ao cliente para testar."
          : data.resultado === "sem_direito"
            ? "O IXC não confirmou o direito."
            : data.resultado === "desligada"
              ? "Liberação desativada no Dell."
              : "Sem confirmação. Confira no IXC antes de repetir.",
      );
      reler();
    } catch {
      guardar("");
      dizer(
        recibo
          ? "Resultado não confirmado. Confira no IXC antes de repetir."
          : "Assuma a conversa e atualize o contrato para conferir a elegibilidade.",
      );
    } finally {
      aguardar(false);
    }
  }

  return { comDireito, permitido, recibo, ocupado, aviso, solicitar, cancelar: () => guardar("") };
}
