"use client";

/**
 * O QUE CADA BOTÃO FAZ no painel de atendimento, sem a aparência: por que está travado, o que acontece ao
 * tocar, a confirmação com o efeito escrito e a senha da manutenção. Todos os modelos usam este mesmo motor.
 *
 * Nada vai ao cliente daqui: Pix, boleto, orientação e link caem no compositor, e a pessoa envia.
 */

import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  ACOES, EFEITO, ehDoProvedor, pedeSenha, textoDeOrientacao, textoDoLinkDoWifi, type AcaoDoProvedor, type AcaoId,
} from "@/lib/isp/acoes";
import type { Fatura } from "@/lib/isp/assinante";
import type { Tema } from "@/lib/isp/copiloto";
import type { AbaDoTrilho } from "@/lib/inbox/trilho-do-contato";
import {
  ArrowsClockwise, CalendarPlus, ChatText, ClipboardText, FileText, Headset, Key, Lightning, Lock, Plugs, QrCode, Warning,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export const ICONE_DA_ACAO: Record<AcaoId, typeof Lock> = {
  pix: QrCode, boleto: FileText, leitura: ArrowsClockwise, orientacao: ChatText, reconectar: Plugs, reiniciar: Lightning,
  senha_wifi: Key, chamado: ClipboardText, visita: Headset, agendar: CalendarPlus, incidentes: Warning,
};

const RESULTADO: Record<string, string> = {
  feita: "Feito", recusada: "O provedor recusou", desligada: "Desligada no servidor do provedor", incerta: "Sem confirmação",
  fila: "Enviando…", executando: "Executando…",
};
/** Desde o pedido até o provedor responder: a rota espera a fila por quase trinta segundos. */
const PRAZO_DA_ACAO_MS = 42_000;

interface Estado {
  ligadas: AcaoDoProvedor[];
  senha_definida: boolean;
  feitas: { id: string; acao: string; estado: string; em: string }[];
}

export interface MotorDasAcoes {
  irPara: (aba: AbaDoTrilho) => void;
  contrato: string;
  confirmado: boolean;
  pendente: boolean;
  tema: Tema;
  faturas: Fatura[];
  /** `false` enquanto a lista de faturas é a cópia do CRM, sem Pix nem boleto. */
  faturasAoVivo: boolean;
  base: string;
  headers: Record<string, string>;
  chave: readonly unknown[];
  reler: () => void;
  pedir?: (f: Fatura, forma: "pix" | "boleto") => void;
  pedindo: boolean;
  escrever?: (texto: string) => boolean;
}

export function useAcoesDoAtendimento({
  irPara, contrato, confirmado, pendente, tema, faturas, faturasAoVivo, base, headers, chave, reler, pedir, pedindo, escrever,
}: MotorDasAcoes) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  const cache = useQueryClient();
  const [aConfirmar, setAConfirmar] = useState<AcaoDoProvedor | null>(null);
  const [senha, setSenha] = useState("");
  const [aviso, setAviso] = useState<{ texto: string; ruim: boolean } | null>(null);
  const confirmacao = useRef<HTMLDivElement>(null);

  const chaveDoEstado = [...chave, "manutencao"];
  const estado = useQuery({
    queryKey: chaveDoEstado,
    retry: false,
    staleTime: 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => (await apiClient.get<{ data: Estado }>(`${base}/manutencao`, { headers, signal, timeoutMs: 9_000 })).data,
  });

  const executar = useMutation({
    mutationFn: async (acao: AcaoDoProvedor) =>
      (await apiClient.post<{ data: { resultado: string; link: string | null } }>(
        `${base}/manutencao`, { contrato, acao, ...(pedeSenha(acao) ? { senha } : {}) }, { headers, timeoutMs: PRAZO_DA_ACAO_MS },
      )).data,
    onSuccess: (r, acao) => {
      fechar();
      const feita = r.resultado === "feita";
      if (r.link) {
        const levou = escrever?.(textoDoLinkDoWifi(r.link)) ?? false;
        setAviso({ texto: levou ? t("O link está na mensagem. Confira e envie.") : t("O link foi gerado, mas esta conversa não aceita resposta agora."), ruim: !levou });
      } else {
        setAviso({
          texto: feita ? `${t(ACOES[acao].rotulo)}: ${t("feito")}.`
            : r.resultado === "incerta" ? t("Sem confirmação do provedor. Confira a situação antes de repetir.")
              : `${t(ACOES[acao].rotulo)}: ${t(RESULTADO[r.resultado] ?? "Sem confirmação")}.`,
          ruim: !feita,
        });
      }
      if (feita) reler();
      void cache.invalidateQueries({ queryKey: chaveDoEstado });
    },
    onError: (e, acao) => {
      setSenha("");
      const conhecido = e instanceof ApiError && !e.semEnvelope && !!e.message;
      // Senha errada mantém a confirmação aberta; qualquer outra falha a fecha.
      if (!(conhecido && e.status === 403 && pedeSenha(acao))) setAConfirmar(null);
      setAviso({ texto: conhecido ? e.message : t("Sem confirmação do provedor. Confira a situação antes de repetir."), ruim: true });
      void cache.invalidateQueries({ queryKey: chaveDoEstado });
    },
  });

  function fechar() {
    setAConfirmar(null);
    setSenha("");
  }
  useEffect(() => {
    if (!aConfirmar) return;
    const quadro = confirmacao.current;
    quadro?.scrollIntoView?.({ block: "nearest" });
    (quadro?.querySelector("input") ?? quadro)?.focus();
  }, [aConfirmar]);

  /** A mais antiga que tem o meio pedido: é a que destrava o cliente. */
  const faturaPara = (forma: "pix" | "boleto") => faturas.find((f) => f[forma]);

  /** Por que o botão está travado. `null` = pode tocar. */
  function motivo(id: AcaoId): string | null {
    if (id === "agendar" || id === "incidentes") return null;
    if (!confirmado) return t("Confirme o contrato");
    if (id === "leitura") return pendente ? t("Consultando…") : null;
    if (id === "orientacao") return escrever ? null : t("Você não pode responder aqui");
    if (id === "pix" || id === "boleto") {
      if (!pedir) return t("Você não pode responder aqui");
      if (faturas.length === 0) return t("Nenhuma em aberto");
      if (!faturasAoVivo) return t("Atualize a aba Financeiro");
      return faturaPara(id) ? null : t("Não registrado no IXC");
    }
    if (estado.isPending) return t("Consultando…");
    if (!estado.data?.ligadas.includes(id)) return t("Falta ligar no servidor");
    if (pedeSenha(id) && !estado.data.senha_definida) return t("Falta definir a senha");
    return null;
  }

  function tocar(id: AcaoId) {
    setAviso(null);
    if (ehDoProvedor(id)) {
      setSenha("");
      setAConfirmar(id);
      return;
    }
    fechar();
    if (id === "pix" || id === "boleto") {
      const f = faturaPara(id);
      if (f) pedir?.(f, id);
    } else if (id === "orientacao") {
      const levou = escrever?.(textoDeOrientacao(tema)) ?? false;
      setAviso({ texto: levou ? t("A orientação está na mensagem. Confira e envie.") : t("Esta conversa não aceita resposta agora."), ruim: !levou });
    } else if (id === "leitura") {
      reler();
    } else irPara(id);
  }

  const confirmar = aConfirmar && (
    <div
      ref={confirmacao}
      role="group"
      tabIndex={-1}
      aria-label={t("Confirmar ação")}
      className="rounded-lg border border-warning/50 bg-warning-bg p-3 text-xs text-warning-fg outline-hidden"
    >
      <form
        autoComplete="off"
        className="flex flex-col gap-2"
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!executar.isPending) fechar(); } }}
        onSubmit={(e) => { e.preventDefault(); if (!executar.isPending) executar.mutate(aConfirmar); }}
      >
        <p className="text-sm font-semibold">{t(ACOES[aConfirmar].rotulo)}?</p>
        <p>{t("Contrato")} {contrato}. {t(EFEITO[aConfirmar])}</p>
        {pedeSenha(aConfirmar) && (
          <label htmlFor={campo} className="flex flex-col gap-1 font-medium">
            {t("Senha de manutenção")}
            <Input
              id={campo} type="password" value={senha} maxLength={64} autoComplete="new-password" disabled={executar.isPending}
              onChange={(e) => setSenha(e.target.value)} className="bg-background text-text"
            />
          </label>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="outline" className="text-text" disabled={executar.isPending} onClick={fechar}>{t("Cancelar")}</Button>
          <Button type="submit" size="sm" disabled={executar.isPending || (pedeSenha(aConfirmar) && senha === "")}>
            {executar.isPending ? t("Executando…") : t("Confirmar")}
          </Button>
        </div>
      </form>
    </div>
  );

  const resultado = aviso && (
    <p role={aviso.ruim ? "alert" : "status"} className={cn("rounded-md border p-2 text-xs", aviso.ruim ? "border-warning/40 bg-warning-bg text-warning-fg" : "border-success/40 bg-success-bg text-text")}>
      {aviso.texto}
    </p>
  );
  const feitas = (estado.data?.feitas.length ?? 0) > 0 && (
    <section aria-label={t("Feito neste atendimento")} className="text-xs">
      <h3 className="font-semibold">{t("Feito neste atendimento")}</h3>
      <ul className="mt-1 flex flex-col gap-1 text-text-muted">
        {estado.data!.feitas.map((a) => (
          <li key={a.id} className="flex justify-between gap-2">
            <span className="min-w-0 break-words">{ehDoProvedor(a.acao) ? t(ACOES[a.acao].rotulo) : a.acao}: {t(RESULTADO[a.estado] ?? "Sem confirmação")}</span>
            <time dateTime={a.em} className="shrink-0 tabular-nums">{new Date(a.em).toLocaleTimeString(idioma, { hour: "2-digit", minute: "2-digit" })}</time>
          </li>
        ))}
      </ul>
    </section>
  );

  return { motivo, tocar, confirmar, resultado, feitas, ocupado: pedindo || executar.isPending };
}
