"use client";
import type { ReactNode } from "react";
import { useDesbloqueio } from "@/components/inbox/atendimento/useDesbloqueio";
import { demandas, orientar, type Triagem } from "@/lib/isp/copiloto";
import type { Painel } from "@/lib/isp/painel";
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
  const tema = intencao?.tema ?? "geral";
  const { permitido, recibo, ocupado, aviso, solicitar, cancelar } = useDesbloqueio({
    p, alvo, agora, base, headers, reler, confirmado, pendente,
  });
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
              onClick={cancelar}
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
