"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { ehCodigoPix } from "@/lib/messaging/codigo-pix";
import { FileText, QrCode } from "@/lib/ui/icons";

interface Props {
  /** Leva o código sozinho ao compositor: com qualquer texto junto, o banco recusa a cópia. */
  onPix: (codigo: string) => boolean;
  /** Abre a prévia de envio do compositor com a fatura. */
  onFatura: (arquivos: File[]) => boolean;
}

/** Fatura em PDF e código Pix, na aba Financeiro. O envio é sempre do compositor, pela pessoa. */
export function EnviarCobranca({ onPix, onFatura }: Props) {
  const t = useT();
  const arquivo = useRef<HTMLInputElement | null>(null);
  const [pixAberto, setPixAberto] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState(false);
  const recusado = () => toast.error(t("Esta conversa não aceita resposta agora."));

  function usarPix() {
    const limpo = codigo.trim();
    if (!ehCodigoPix(limpo)) {
      setErro(true);
      return;
    }
    if (!onPix(limpo)) {
      recusado();
      return;
    }
    setCodigo("");
    setErro(false);
    setPixAberto(false);
  }

  return (
    <section aria-label={t("Enviar cobrança")} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
      <h3 className="text-sm font-semibold">{t("Enviar cobrança")}</h3>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => arquivo.current?.click()}>
          <FileText size={16} aria-hidden />
          {t("Fatura em PDF")}
        </Button>
        <Button variant="outline" size="sm" className="gap-1.5" aria-expanded={pixAberto} onClick={() => setPixAberto((v) => !v)}>
          <QrCode size={16} aria-hidden />
          {t("Código Pix")}
        </Button>
      </div>
      <input
        ref={arquivo}
        type="file"
        accept=".pdf"
        multiple
        className="hidden"
        aria-label={t("Fatura em PDF")}
        onChange={(e) => {
          const arquivos = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (arquivos.length > 0 && !onFatura(arquivos)) recusado();
        }}
      />
      {pixAberto && (
        <div className="flex flex-col gap-2">
          <Textarea
            rows={3}
            value={codigo}
            aria-label={t("Pix copia e cola")}
            aria-invalid={erro}
            placeholder={t("Cole o Pix copia e cola")}
            onChange={(e) => {
              setCodigo(e.target.value);
              setErro(false);
            }}
          />
          {erro && <p role="alert" className="text-xs text-destructive">{t("Este código Pix não confere. Copie de novo, inteiro.")}</p>}
          <Button size="sm" className="self-end" disabled={codigo.trim() === ""} onClick={usarPix}>{t("Colocar na mensagem")}</Button>
        </div>
      )}
    </section>
  );
}
