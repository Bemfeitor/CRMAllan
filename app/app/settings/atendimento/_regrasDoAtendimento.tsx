"use client";

/**
 * As regras de encerramento e a meta do Painel de atendimento: motivos oferecidos
 * ao encerrar, tag obrigatória e meta de espera. Mudar é de `admin`, como a rota
 * `/api/v1/settings/regras-do-atendimento` cobra.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { regrasDoAtendimentoSchema, type RegrasDoAtendimento } from "@/lib/atendimento/regras-do-atendimento";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function RegrasDoAtendimentoForm({
  regras,
  idioma,
  podeMudar,
}: {
  regras: RegrasDoAtendimento;
  idioma: Idioma;
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [motivos, setMotivos] = useState(regras.motivos.join("\n"));
  const [tag, setTag] = useState(regras.tag_obrigatoria);
  const [meta, setMeta] = useState(String(regras.meta_espera_min));
  const [salvando, startTransition] = useTransition();
  const lido = regrasDoAtendimentoSchema.safeParse({
    motivos: motivos.split("\n").filter((linha) => linha.trim()),
    tag_obrigatoria: tag,
    meta_espera_min: Number(meta),
  });

  function salvar() {
    if (!lido.success) return;
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/regras-do-atendimento", lido.data);
        toast.success(t("Opção salva."));
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar agora."));
      }
    });
  }

  return (
    <Card className="flex flex-col gap-4 p-6" data-testid="regras-do-atendimento">
      <div>
        <h2 className="text-sm font-semibold">{t("Encerramento e meta de espera")}</h2>
        {!podeMudar && (
          <p className="text-xs text-muted-foreground">
            {t("Só um administrador da organização pode mudar esta opção.")}
          </p>
        )}
      </div>
      <div className="flex max-w-xl flex-col gap-1">
        <Label htmlFor="motivos_do_encerramento">{t("Motivos de encerramento, um por linha")}</Label>
        <Textarea
          id="motivos_do_encerramento"
          rows={6}
          value={motivos}
          disabled={salvando || !podeMudar}
          onChange={(e) => setMotivos(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          {t("Aparecem para quem encerra o atendimento. De 1 a 20 motivos, com até 60 letras cada.")}
        </p>
      </div>
      <div className="flex max-w-xl items-center justify-between gap-4">
        <Label htmlFor="tag_obrigatoria">{t("Exigir uma tag no cliente para encerrar")}</Label>
        <Switch id="tag_obrigatoria" checked={tag} disabled={salvando || !podeMudar} onCheckedChange={setTag} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="meta_de_espera">{t("Meta de espera (minutos)")}</Label>
        <Input
          id="meta_de_espera"
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          className="w-28"
          value={meta}
          disabled={salvando || !podeMudar}
          onChange={(e) => setMeta(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          {t("O Painel de atendimento destaca a espera que passa desta meta.")}
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        className="self-start"
        disabled={salvando || !podeMudar || !lido.success}
        onClick={salvar}
      >
        {t("Salvar regras")}
      </Button>
    </Card>
  );
}
