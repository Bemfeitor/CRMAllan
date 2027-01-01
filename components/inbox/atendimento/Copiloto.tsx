"use client";
import { useEffect, useState, type ReactNode } from "react";
import { apiClient } from "@/lib/api/client";
import { demandas, orientar, type Triagem } from "@/lib/isp/copiloto";
import type { Painel } from "@/lib/isp/painel";
import { recente } from "@/lib/isp/ficha";
import { Button } from "@/components/ui/button";
export function Copiloto({
  p,
  alvo,
  agora,
  intencao,
  base,
  headers,
  reler,
  cobranca,
  confirmado,
  pendente,
}: {
  p?: Painel;
  alvo: string;
  agora: number;
  intencao?: Triagem;
  base: string;
  headers: Record<string, string>;
  reler: () => void;
  cobranca: ReactNode;
  confirmado: boolean;
  pendente: boolean;
}) {
  const [recibo, guardar] = useState(""),
    [ocupado, aguardar] = useState(false),
    [aviso, dizer] = useState("");
  useEffect(()=>{
    if(!recibo)return;
    const prazo=setTimeout(()=>guardar(""),60000);
    return ()=>clearTimeout(prazo);
  },[recibo]);
  const tema = intencao?.tema ?? "geral";
  const permitido =
    confirmado &&
    !pendente &&
    p?.contrato === alvo &&
    p.internet === "bloqueio_atraso" &&
    p.confianca?.situacao === "tem_direito" &&
    recente(p.consulta, agora, 2);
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
  return (
    <section
      aria-label="Copiloto inteligente"
      className="space-y-2 rounded-lg border border-accent/30 bg-accent-soft p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-accent">Copiloto</strong>
        <span className="text-text-muted">{intencao?.fonte ?? "Análise local"}</span>
      </div>
      <h4 className="text-sm font-semibold">{demandas[tema]}</h4>
      {!confirmado && <p>Confirme o contrato no seletor acima antes de agir.</p>}
      {pendente ? (
        <p>Consultando o Dell…</p>
      ) : (
        orientar(p, tema, agora).map((frase) => <p key={frase}>{frase}</p>)
      )}
      {confirmado &&
        (["financeiro", "pagamento", "confianca"].includes(tema) ||
          p?.internet === "bloqueio_atraso") &&
        cobranca}
      {permitido && !aviso && (
        <div className="space-y-2">
          {recibo && (
            <p>
              O cliente pediu a liberação do contrato #{alvo}? A ação consome o benefício do mês e
              não pode ser desfeita. Confirme em até 60 segundos.
            </p>
          )}
          <Button type="button" disabled={ocupado} size="sm" onClick={() => void solicitar()}>
            {ocupado ? "Consultando…" : recibo ? "Confirmar liberação" : "Verificar e desbloquear"}
          </Button>
          {recibo && (
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={ocupado}
              onClick={() => guardar("")}
            >
              Cancelar
            </Button>
          )}
        </div>
      )}
      {aviso && <p role="status">{aviso}</p>}
    </section>
  );
}
