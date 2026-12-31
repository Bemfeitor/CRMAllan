"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { valorDoCodigoPix } from "@/lib/messaging/codigo-pix";
import { Barcode, QrCode } from "@/lib/ui/icons";

/** Código de pagamento pronto para sair. Sem `fatura`, foi colado por quem atende. */
export interface CobrancaPronta {
  tipo: "pix" | "boleto";
  codigo: string;
  fatura?: { valor_cents: number; vencimento: string | null };
}

interface Props {
  cobranca: CobrancaPronta;
  enviando: boolean;
  /** A conversa não aceita resposta agora. */
  barrado: boolean;
  onEnviar: () => void;
  onCancelar: () => void;
}

/**
 * O código toma o lugar do campo de texto e não pode ser editado: um dígito a menos e o banco recusa.
 * O rascunho que estava no campo volta ao enviar ou cancelar.
 */
export function CobrancaProntaCard({ cobranca, enviando, barrado, onEnviar, onCancelar }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const cartao = useRef<HTMLElement | null>(null);
  // O foco vai para o cartão, não para o Enviar: um Enter ainda pressionado mandaria sem conferência.
  useEffect(() => cartao.current?.focus(), [cobranca]);

  const { tipo, codigo, fatura } = cobranca;
  const dinheiro = (cents: number) => (cents / 100).toLocaleString(idioma, { style: "currency", currency: "BRL" });
  const noPix = tipo === "pix" ? valorDoCodigoPix(codigo) : null;
  const titulo = tipo === "pix" ? t("Pix copia e cola") : t("Linha digitável do boleto");
  const Icone = tipo === "pix" ? QrCode : Barcode;

  return (
    <section
      ref={cartao} tabIndex={-1} aria-label={titulo} data-testid="cobranca-pronta"
      className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 text-sm text-text outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
    >
      <h3 className="flex items-center gap-1.5 font-semibold"><Icone size={16} aria-hidden />{titulo}</h3>
      {fatura && (
        <p className="tabular-nums">
          {t("Fatura")}: {dinheiro(fatura.valor_cents)}
          {fatura.vencimento && ` · ${t("Vencimento")} ${new Date(`${fatura.vencimento}T00:00:00Z`).toLocaleDateString(idioma, { timeZone: "UTC" })}`}
        </p>
      )}
      {noPix !== null && noPix !== fatura?.valor_cents && <p className="tabular-nums">{t("Valor no Pix")}: {dinheiro(noPix)}</p>}
      <code className="max-h-24 overflow-y-auto break-all rounded-sm bg-muted px-2 py-1.5 text-xs">{codigo}</code>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-xs text-text-muted">{t("Código protegido contra edição.")}</p>
        <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={onCancelar}>{t("Cancelar")}</Button>
        <Button type="button" size="sm" disabled={enviando || barrado} onClick={onEnviar}>{enviando ? t("Enviando…") : t("Enviar")}</Button>
      </div>
    </section>
  );
}
