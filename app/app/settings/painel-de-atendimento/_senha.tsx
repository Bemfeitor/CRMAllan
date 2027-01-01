"use client";

import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

const ROTA = "/api/v1/isp/senha-de-manutencao";
interface Situacao { definida: boolean; trocada_em: string | null }

export function SenhaDeManutencao() {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  const cache = useQueryClient();
  const [senha, setSenha] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState("");
  const situacao = useQuery({
    queryKey: ["senha-de-manutencao"], retry: false,
    queryFn: async () => (await apiClient.get<{ data: Situacao }>(ROTA)).data,
  });
  const salvar = useMutation({
    mutationFn: async () => (await apiClient.put<{ data: Situacao }>(ROTA, { senha })).data,
    onSuccess: (s) => {
      cache.setQueryData(["senha-de-manutencao"], s);
      setSenha("");
      setRepetida("");
      toast.success(t("Senha de manutenção salva."));
    },
    onError: (e) => setErro(e instanceof ApiError && !e.semEnvelope && e.message ? e.message : t("Não foi possível salvar. Tente de novo.")),
  });

  return (
    <section aria-labelledby={`${campo}-titulo`} className="flex max-w-2xl flex-col gap-3 rounded-lg border border-border bg-surface p-4 text-text">
      <div>
        <h2 id={`${campo}-titulo`} className="font-semibold">{t("Senha de manutenção")}</h2>
        <p className="text-sm text-text-muted">
          {t("O atendente digita esta senha antes de reiniciar o aparelho, refazer a conexão ou trocar a senha do Wi-Fi de um cliente. Pix, boleto, desbloqueio, chamado e visita não pedem senha.")}
        </p>
      </div>
      <p role="status" className="text-sm font-medium">
        {situacao.isPending ? t("Carregando…") : situacao.isError ? t("Não foi possível consultar a senha agora.")
          : situacao.data.definida ? `${t("Definida em")} ${new Date(situacao.data.trocada_em!).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" })}`
            : t("Ainda não definida. Sem ela, a manutenção fica travada.")}
      </p>
      <form
        autoComplete="off" className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const falta = senha.length < 6 ? t("Use de 6 a 64 caracteres.") : senha !== repetida ? t("As duas senhas não são iguais.") : "";
          setErro(falta);
          if (!falta) salvar.mutate();
        }}
      >
        <label htmlFor={campo} className="flex flex-col gap-1 text-sm font-medium">
          {t("Nova senha")}
          <Input id={campo} type="password" autoComplete="new-password" maxLength={64} value={senha} aria-describedby={`${campo}-erro`} onChange={(e) => setSenha(e.target.value)} />
        </label>
        <label htmlFor={`${campo}-2`} className="flex flex-col gap-1 text-sm font-medium">
          {t("Repita a senha")}
          <Input id={`${campo}-2`} type="password" autoComplete="new-password" maxLength={64} value={repetida} onChange={(e) => setRepetida(e.target.value)} />
        </label>
        <p id={`${campo}-erro`} role="alert" className="text-sm text-destructive empty:hidden sm:col-span-2">{erro}</p>
        <Button type="submit" className="justify-self-start" disabled={salvar.isPending || senha === ""}>{t("Salvar senha")}</Button>
      </form>
    </section>
  );
}
