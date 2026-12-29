"use client";

import { useT } from "@/hooks/i18n/useT";
import { useRegrasDoAtendimento } from "@/hooks/inbox/useAtendimentos";
import { MOTIVOS_PADRAO } from "@/lib/atendimento/regras-do-atendimento";

/**
 * A pergunta "por que está encerrando?" do diálogo Fechar, no formato `janela`.
 *
 * A lista é da organização. Se ela não carregou, valem os motivos padrão: a
 * leitura que falha não pode impedir ninguém de encerrar.
 */
export function MotivoDoEncerramento({ motivo, onMotivo, temTag }: {
  motivo: string;
  onMotivo: (motivo: string) => void;
  temTag: boolean;
}) {
  const t = useT();
  const { data } = useRegrasDoAtendimento();
  const motivos = data?.data.motivos ?? MOTIVOS_PADRAO;
  const faltaTag = data?.data.tag_obrigatoria === true && !temTag;
  return (
    <div className="space-y-2" data-testid="motivo-do-encerramento">
      <label htmlFor="motivo-do-encerramento" className="block text-sm font-medium">
        {t("Motivo do encerramento")}
      </label>
      <select
        id="motivo-do-encerramento"
        value={motivo}
        onChange={(e) => onMotivo(e.target.value)}
        className="h-11 w-full rounded-md border border-input bg-background px-3 text-base md:h-9 md:text-sm"
      >
        <option value="">{t("Escolha o motivo")}</option>
        {motivos.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
      {faltaTag && (
        <p role="alert" className="text-xs text-warning-fg">
          {t("Coloque ao menos uma tag na conversa antes de encerrar.")}
        </p>
      )}
    </div>
  );
}
