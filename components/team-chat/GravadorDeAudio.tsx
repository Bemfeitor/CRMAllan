"use client";
/**
 * Gravador do chat da equipe. Separado do `AudioRecorder` do Inbox, que grava, sobe e envia na
 * conversa do CLIENTE; aqui a gravação só é entregue a quem chamou.
 */
import { useEffect, useRef, useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { Microphone, PaperPlaneTilt, Trash } from "@/lib/ui/icons";

const FORMATOS = ["audio/mp4", "audio/ogg;codecs=opus", "audio/webm;codecs=opus"];

function extensao(mime: string): string {
  if (mime.startsWith("audio/ogg")) return "ogg";
  if (mime.startsWith("audio/webm")) return "webm";
  return "m4a";
}

interface Props {
  disabled?: boolean;
  onGravado: (audio: Blob, nome: string) => void;
  /** O campo de texto some enquanto grava. */
  onGravando: (gravando: boolean) => void;
}

export function GravadorDeAudio({ disabled = false, onGravado, onGravando }: Props) {
  const t = useT();
  const [segundos, setSegundos] = useState<number | null>(null);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const microfoneRef = useRef<MediaStream | null>(null);
  const descartarRef = useRef(false);
  const abrindoRef = useRef(false);
  const vivoRef = useRef(true);
  const gravando = segundos !== null;

  const soltarMicrofone = () => {
    microfoneRef.current?.getTracks().forEach((faixa) => faixa.stop());
    microfoneRef.current = null;
  };

  // Sair da conversa no meio de uma gravação não pode deixar o microfone aberto nem enviar o áudio.
  useEffect(() => {
    vivoRef.current = true;
    return () => {
      vivoRef.current = false;
      descartarRef.current = true;
      if (gravadorRef.current && gravadorRef.current.state !== "inactive") gravadorRef.current.stop();
      soltarMicrofone();
    };
  }, []);

  useEffect(() => {
    if (!gravando) return;
    const relogio = setInterval(() => setSegundos((s) => (s ?? 0) + 1), 1000);
    return () => clearInterval(relogio);
  }, [gravando]);

  async function comecar() {
    if (abrindoRef.current || gravando) return;
    abrindoRef.current = true;
    try {
      const microfone = await navigator.mediaDevices.getUserMedia({ audio: true });
      microfoneRef.current = microfone;
      if (!vivoRef.current) {
        soltarMicrofone();
        return;
      }
      const formato = FORMATOS.find((f) => MediaRecorder.isTypeSupported(f));
      const gravador = new MediaRecorder(microfone, formato ? { mimeType: formato } : undefined);
      const pedacos: Blob[] = [];
      descartarRef.current = false;
      gravador.ondataavailable = (e) => {
        if (e.data.size > 0) pedacos.push(e.data);
      };
      gravador.onstop = () => {
        soltarMicrofone();
        if (vivoRef.current) {
          setSegundos(null);
          onGravando(false);
        }
        if (descartarRef.current || pedacos.length === 0) return;
        const tipo = gravador.mimeType || formato || "audio/webm";
        onGravado(new Blob(pedacos, { type: tipo }), `audio.${extensao(tipo)}`);
      };
      gravadorRef.current = gravador;
      gravador.start();
      setSegundos(0);
      onGravando(true);
    } catch {
      soltarMicrofone();
      if (vivoRef.current) {
        showApiError(new Error(t("Não consegui acessar o microfone. Verifique a permissão do navegador.")));
      }
    } finally {
      abrindoRef.current = false;
    }
  }

  function parar(descartar: boolean) {
    descartarRef.current = descartar;
    if (gravadorRef.current && gravadorRef.current.state !== "inactive") gravadorRef.current.stop();
  }

  if (segundos === null) {
    return (
      <Button
        type="button"
        size="icon"
        className="shrink-0"
        aria-label={t("Gravar áudio")}
        disabled={disabled}
        onClick={() => void comecar()}
      >
        <Microphone weight="fill" aria-hidden />
      </Button>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-end gap-2">
      <span className="flex items-center gap-1.5 text-sm text-destructive tabular-nums">
        <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" aria-hidden />
        {Math.floor(segundos / 60)}:{String(segundos % 60).padStart(2, "0")}
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="shrink-0 text-destructive"
        aria-label={t("Cancelar gravação")}
        onClick={() => parar(true)}
      >
        <Trash aria-hidden />
      </Button>
      <Button
        type="button"
        size="icon"
        className="shrink-0"
        aria-label={t("Enviar áudio")}
        onClick={() => parar(false)}
      >
        <PaperPlaneTilt weight="fill" aria-hidden />
      </Button>
    </div>
  );
}
