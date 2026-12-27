"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { GravadorDeAudio } from "@/components/team-chat/GravadorDeAudio";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { useEnviarArquivo, useEnviarTexto } from "@/hooks/team-chat/useTeamChat";
import { ARQUIVO_MAXIMO_BYTES, TEXTO_MAXIMO } from "@/lib/team-chat/regras";
import { Paperclip, PaperPlaneTilt } from "@/lib/ui/icons";

const ACEITOS =
  "image/jpeg,image/png,image/webp,image/gif,audio/*,video/mp4,application/pdf," +
  ".doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.xml";

/** Enter envia, Shift+Enter quebra a linha. Com o campo vazio, o botão de enviar vira microfone. */
export function Compositor({ chatId }: { chatId: string }) {
  const t = useT();
  const [texto, setTexto] = useState("");
  const [gravando, setGravando] = useState(false);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const enviarTexto = useEnviarTexto(chatId);
  const enviarArquivo = useEnviarArquivo(chatId);
  const vazio = texto.trim() === "";

  function enviar() {
    const body = texto.trim();
    if (!body) return;
    setTexto("");
    // Se falhar, o que a pessoa escreveu volta ao campo, a menos que ela já esteja escrevendo outra coisa.
    enviarTexto.mutate(body, { onError: () => setTexto((atual) => atual || body) });
  }

  function anexar(arquivo: File | undefined) {
    if (!arquivo) return;
    if (arquivo.size > ARQUIVO_MAXIMO_BYTES) {
      toast.error(t("O arquivo precisa ter até 15 MB."));
      return;
    }
    enviarArquivo.mutate({ arquivo, nome: arquivo.name, gravado: false });
  }

  return (
    <div className="border-t p-3">
      {enviarArquivo.isPending && (
        <p role="status" className="pb-2 text-xs text-muted-foreground">
          {t("Enviando arquivo...")}
        </p>
      )}
      <div className="flex items-end gap-2">
        {!gravando && (
          <>
            <input
              ref={arquivoRef}
              type="file"
              className="hidden"
              accept={ACEITOS}
              aria-label={t("Anexar arquivo")}
              onChange={(e) => {
                anexar(e.target.files?.[0]);
                // Sem limpar, escolher o mesmo arquivo de novo não dispara nada.
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="shrink-0"
              aria-label={t("Anexar arquivo")}
              disabled={enviarArquivo.isPending}
              onClick={() => arquivoRef.current?.click()}
            >
              <Paperclip aria-hidden />
            </Button>
            <Textarea
              value={texto}
              rows={1}
              maxLength={TEXTO_MAXIMO}
              className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none py-2.5 lg:min-h-9 lg:py-1.5"
              aria-label={t("Mensagem")}
              placeholder={t("Escreva uma mensagem")}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                // `isComposing`: o Enter que confirma um acento ou ideograma não é o de enviar.
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                enviar();
              }}
            />
          </>
        )}
        {vazio || gravando ? (
          <GravadorDeAudio
            disabled={enviarArquivo.isPending}
            onGravando={setGravando}
            onGravado={(arquivo, nome) => enviarArquivo.mutate({ arquivo, nome, gravado: true })}
          />
        ) : (
          <Button type="button" size="icon" className="shrink-0" aria-label={t("Enviar mensagem")} onClick={enviar}>
            <PaperPlaneTilt weight="fill" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}
