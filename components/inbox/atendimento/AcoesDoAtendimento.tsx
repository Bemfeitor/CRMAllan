"use client";

/**
 * A COLUNA DE AÇÕES do painel de atendimento, nos três modelos: atalhos por setor, copiloto com o próximo
 * passo, e situação com a ação ao lado. Os três usam os mesmos botões e a mesma confirmação; muda só a
 * arrumação.
 *
 * Nada vai ao cliente daqui: Pix, boleto, orientação e link caem no compositor, e a pessoa envia. As
 * ações do provedor passam pela confirmação com o efeito escrito, e a manutenção pede também a senha.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ColunaDeAcoes } from "@/components/inbox/atendimento/coluna-de-acoes";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  ACOES, EFEITO, ehCobranca, ehDoProvedor, GRUPOS, NOME_DO_GRUPO, pedeSenha, sugerirAcoes, textoDeOrientacao, textoDoLinkDoWifi,
  TODAS_AS_ACOES, type AcaoDoProvedor, type AcaoId, type Grupo,
} from "@/lib/isp/acoes";
import { vencida, type Assinante, type Fatura } from "@/lib/isp/assinante";
import { demandas, type Tema } from "@/lib/isp/copiloto";
import { sessaoNaHora } from "@/lib/isp/ficha";
import { qualidadeDoWifi, type Painel } from "@/lib/isp/painel";
import {
  ArrowsClockwise, CalendarPlus, ChatText, ClipboardText, FileText, Headset, Key, Lightning, Lock, MagnifyingGlass, Plugs, QrCode,
  Warning,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const ICONE: Record<AcaoId, typeof Lock> = {
  pix: QrCode, boleto: FileText, leitura: ArrowsClockwise, orientacao: ChatText, reconectar: Plugs, reiniciar: Lightning,
  senha_wifi: Key, chamado: ClipboardText, visita: Headset, agendar: CalendarPlus, incidentes: Warning,
};

const RESULTADO: Record<string, string> = {
  feita: "Feito", recusada: "O provedor recusou", desligada: "Desligada no servidor do provedor", incerta: "Sem confirmação",
  fila: "Enviando…", executando: "Executando…",
};
const DO_WIFI: AcaoId[] = ["orientacao", "senha_wifi"];
/** Desde o pedido até o provedor responder: a rota espera a fila por quase trinta segundos. */
const PRAZO_DA_ACAO_MS = 42_000;
const CARTAO = "flex flex-col gap-2 rounded-lg border border-border bg-surface p-3";

interface Estado {
  ligadas: AcaoDoProvedor[];
  senha_definida: boolean;
  feitas: { id: string; acao: string; estado: string; em: string }[];
}

interface Props {
  coluna: ColunaDeAcoes;
  p?: Painel;
  contrato: string;
  agora: number;
  hoje: string;
  confirmado: boolean;
  pendente: boolean;
  tema: Tema;
  /** O copiloto inteiro, com o desbloqueio. Só o modelo `copiloto` o mostra aqui. */
  copiloto: ReactNode;
  faturas: Fatura[];
  /** `false` enquanto a lista de faturas é a cópia do CRM, sem Pix nem boleto. */
  faturasAoVivo: boolean;
  chamados: Assinante["chamados"];
  ordens: Assinante["ordens"];
  base: string;
  headers: Record<string, string>;
  chave: readonly unknown[];
  reler: () => void;
  pedir?: (f: Fatura, forma: "pix" | "boleto") => void;
  pedindo: boolean;
  escrever?: (texto: string) => boolean;
}

export function AcoesDoAtendimento({
  coluna, p, contrato, agora, hoje, confirmado, pendente, tema, copiloto, faturas, faturasAoVivo, chamados, ordens, base, headers, chave,
  reler, pedir, pedindo, escrever,
}: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  const cache = useQueryClient();
  const { modelo, irPara } = coluna;
  const [aConfirmar, setAConfirmar] = useState<AcaoDoProvedor | null>(null);
  const [senha, setSenha] = useState("");
  const [aviso, setAviso] = useState<{ texto: string; ruim: boolean } | null>(null);
  const [grupoEscolhido, setGrupo] = useState<Grupo | null>(null);
  const [busca, setBusca] = useState("");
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

  const vencidas = faturas.filter((f) => vencida(f.vencimento, hoje));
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

  const botao = (id: AcaoId, destaque = false) => {
    const Icone = ICONE[id];
    const travado = motivo(id);
    return (
      <button
        key={id}
        type="button"
        data-acao={id}
        disabled={!!travado || pedindo || executar.isPending}
        onClick={() => tocar(id)}
        className={cn(
          "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition-colors",
          "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
          destaque && !travado ? "border-accent bg-accent-soft text-accent hover:bg-surface" : "border-border bg-background text-text hover:border-accent",
          travado && "border-dashed text-text-muted hover:border-border",
        )}
      >
        <Icone size={18} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block break-words">{t(ACOES[id].rotulo)}</span>
          {travado && <span className="block font-normal text-text-muted">{travado}</span>}
        </span>
        {pedeSenha(id) && <Lock size={14} role="img" aria-label={t("Pede a senha de manutenção")} className="shrink-0 text-text-muted" />}
      </button>
    );
  };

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

  const alto = (
    <>
      {!confirmado && (
        <p className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
          {t("Este cliente tem mais de um contrato.")}{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => irPara("inicio")}>{t("Confirmar o contrato")}</button>
        </p>
      )}
      {confirmar}
      {aviso && (
        <p role={aviso.ruim ? "alert" : "status"} className={cn("rounded-md border p-2 text-xs", aviso.ruim ? "border-warning/40 bg-warning-bg text-warning-fg" : "border-success/40 bg-success-bg text-text")}>
          {aviso.texto}
        </p>
      )}
    </>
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
  const doGrupo = (g: Grupo) => TODAS_AS_ACOES.filter((id) => ACOES[id].grupo === g);

  if (modelo === "atalhos") {
    const termo = busca.trim().toLocaleLowerCase();
    const casa = (id: AcaoId) => !termo || t(ACOES[id].rotulo).toLocaleLowerCase().includes(termo);
    const grupos = GRUPOS.map((g) => ({ g, ids: doGrupo(g).filter(casa) })).filter(({ ids }) => ids.length > 0);
    return (
      <>
        <h2 className="text-sm font-semibold">{t("Atalhos")}</h2>
        <label className="flex h-9 items-center gap-2 rounded-md border border-border bg-background px-3 text-sm">
          <MagnifyingGlass size={16} aria-hidden className="shrink-0 text-text-muted" />
          <input
            type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Buscar atalho")} aria-label={t("Buscar atalho")}
            className="min-w-0 flex-1 bg-transparent outline-hidden placeholder:text-text-muted"
          />
        </label>
        {alto}
        {grupos.map(({ g, ids }) => (
          <section key={g} aria-label={t(NOME_DO_GRUPO[g])} className="flex flex-col gap-1.5">
            <h3 className="text-xs font-semibold text-text-muted">{t(NOME_DO_GRUPO[g])}</h3>
            {ids.map((id) => botao(id))}
          </section>
        ))}
        {grupos.length === 0 && <p className="text-xs text-text-muted">{t("Nenhum atalho com esse nome.")}</p>}
        {feitas}
      </>
    );
  }

  if (modelo === "situacao") {
    const dinheiro = (cents: number) => (cents / 100).toLocaleString(idioma, { style: "currency", currency: "BRL" });
    const semLeitura = pendente ? t("Consultando…") : t("Sem leitura");
    const sessao = p ? sessaoNaHora(p.rede, p.consulta, agora) : null;
    const wifi = p ? qualidadeDoWifi(p.wifi, agora) : null;
    const abertos = chamados?.filter((c) => !["solucionado", "cancelado"].includes(c.status)).length;
    const visitas = ordens?.filter((o) => o.status !== "finalizada").length;
    const cartao = (titulo: string, linhas: [string, string][], ids: AcaoId[]) => (
      <section key={titulo} aria-label={titulo} className={CARTAO}>
        <h3 className="text-sm font-semibold">{titulo}</h3>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {linhas.map(([nome, valor]) => (
            <div key={nome} className="contents"><dt className="text-text-muted">{nome}</dt><dd className="break-words text-right font-medium">{valor}</dd></div>
          ))}
        </dl>
        <div className="grid grid-cols-1 gap-1.5 @2xs:grid-cols-2">{ids.map((id) => botao(id))}</div>
      </section>
    );
    return (
      <>
        <h2 className="text-sm font-semibold">{t("Situação e ações")}</h2>
        {alto}
        {cartao(t("Financeiro"), [
          [t("Em aberto"), faturas.length ? `${faturas.length} · ${dinheiro(faturas.reduce((s, f) => s + f.valor_cents, 0))}` : t("Nenhuma")],
          [t("Vencidas"), vencidas.length ? `${vencidas.length} · ${dinheiro(vencidas.reduce((s, f) => s + f.valor_cents, 0))}` : t("Nenhuma")],
        ], ["pix", "boleto"])}
        {cartao(t("Conexão"), [
          [t("Internet"), sessao === "online" ? t("Online") : sessao === "offline" ? t("Offline") : semLeitura],
          [t("Potência óptica"), p?.rede?.rx != null ? `${p.rede.rx.toLocaleString(idioma)} dBm` : semLeitura],
          [t("Quedas em 24 horas"), p?.quedas ? String(p.quedas.total) : semLeitura],
        ], ["leitura", "reconectar", "reiniciar"])}
        {cartao(t("Wi-Fi"), [
          [t("Qualidade"), wifi ? t(wifi.rotulo) : semLeitura],
          [t("Aparelhos"), p?.wifi ? `${p.wifi.dispositivos}${p.wifi.fracos ? ` · ${p.wifi.fracos} ${t("com sinal fraco")}` : ""}` : semLeitura],
        ], DO_WIFI)}
        {cartao(t("Chamados e visitas"), [
          [t("Chamados abertos"), abertos == null ? t("Sem leitura") : String(abertos)],
          [t("Visitas em andamento"), visitas == null ? t("Sem leitura") : String(visitas)],
        ], ["chamado", "visita", "agendar", "incidentes"])}
        {feitas}
      </>
    );
  }

  const sugeridas = sugerirAcoes(tema, p, agora);
  const grupo = grupoEscolhido ?? (ehCobranca(tema) ? "financeiro" : "suporte");
  return (
    <>
      <h2 className="text-sm font-semibold">{t("Próximo passo")}</h2>
      {copiloto}
      {alto}
      <section aria-label={t("Sugestão para este atendimento")} className="flex flex-col gap-1.5">
        <h3 className="text-xs font-semibold">{t("Sugestão para este atendimento")}</h3>
        <p className="text-xs text-text-muted">{t("Assunto")}: {t(demandas[tema])}</p>
        <div className="grid grid-cols-1 gap-1.5 @2xs:grid-cols-2">{sugeridas.map((id) => botao(id, true))}</div>
      </section>
      <section aria-label={t("Todas as ações")} className="flex flex-col gap-2">
        <div role="tablist" aria-label={t("Todas as ações")} className="grid grid-cols-3 gap-1 rounded-md bg-surface-elevated p-1">
          {GRUPOS.map((g) => (
            <button
              key={g} type="button" role="tab" aria-selected={g === grupo} aria-controls={`${campo}-grupo`} onClick={() => setGrupo(g)}
              className={cn(
                "min-w-0 truncate rounded-sm px-1 py-1.5 text-xs font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                g === grupo ? "bg-background text-accent shadow-xs" : "text-text-muted hover:text-text",
              )}
            >
              {t(NOME_DO_GRUPO[g])}
            </button>
          ))}
        </div>
        <div id={`${campo}-grupo`} role="tabpanel" aria-label={t(NOME_DO_GRUPO[grupo])} className="grid grid-cols-1 gap-1.5 @2xs:grid-cols-2">
          {doGrupo(grupo).map((id) => botao(id))}
        </div>
      </section>
      {feitas}
    </>
  );
}
