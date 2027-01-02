"use client";

/**
 * A COLUNA DE AÇÕES do painel de atendimento, nos três modelos: atalhos por setor, copiloto com o próximo
 * passo, e situação com a ação ao lado. Os três usam os mesmos botões e a mesma confirmação; muda só a
 * arrumação.
 *
 * Nada vai ao cliente daqui: Pix, boleto, orientação e link caem no compositor, e a pessoa envia. As
 * ações do provedor passam pela confirmação com o efeito escrito, e a manutenção pede também a senha.
 */

import { useId, useState, type ReactNode } from "react";

import type { ColunaDeAcoes } from "@/components/inbox/atendimento/coluna-de-acoes";
import { ICONE_DA_ACAO, useAcoesDoAtendimento, type MotorDasAcoes } from "@/components/inbox/atendimento/useAcoesDoAtendimento";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { ACOES, ehCobranca, GRUPOS, NOME_DO_GRUPO, pedeSenha, sugerirAcoes, TODAS_AS_ACOES, type AcaoId, type Grupo } from "@/lib/isp/acoes";
import { vencida, type Assinante } from "@/lib/isp/assinante";
import { demandas } from "@/lib/isp/copiloto";
import { sessaoNaHora } from "@/lib/isp/ficha";
import { qualidadeDoWifi, type Painel } from "@/lib/isp/painel";
import { Lock, MagnifyingGlass } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const DO_WIFI: AcaoId[] = ["orientacao", "senha_wifi"];
const CARTAO = "flex flex-col gap-2 rounded-lg border border-border bg-surface p-3";

interface Props extends Omit<MotorDasAcoes, "irPara"> {
  coluna: ColunaDeAcoes;
  p?: Painel;
  agora: number;
  hoje: string;
  /** O copiloto inteiro, com o desbloqueio. Só o modelo `copiloto` o mostra aqui. */
  copiloto: ReactNode;
  chamados: Assinante["chamados"];
  ordens: Assinante["ordens"];
}

export function AcoesDoAtendimento({ coluna, p, agora, hoje, copiloto, chamados, ordens, ...resto }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  const { modelo, irPara } = coluna;
  const { confirmado, pendente, tema, faturas } = resto;
  const [grupoEscolhido, setGrupo] = useState<Grupo | null>(null);
  const [busca, setBusca] = useState("");
  const { motivo, tocar, confirmar, resultado, feitas, ocupado } = useAcoesDoAtendimento({ ...resto, irPara });
  const vencidas = faturas.filter((f) => vencida(f.vencimento, hoje));

  const botao = (id: AcaoId, destaque = false) => {
    const Icone = ICONE_DA_ACAO[id];
    const travado = motivo(id);
    return (
      <button
        key={id}
        type="button"
        data-acao={id}
        disabled={!!travado || ocupado}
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

  const alto = (
    <>
      {!confirmado && (
        <p className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
          {t("Este cliente tem mais de um contrato.")}{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => irPara("inicio")}>{t("Confirmar o contrato")}</button>
        </p>
      )}
      {confirmar}
      {resultado}
    </>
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
        <div role="tablist" aria-label={t("Todas as ações")} className="flex gap-1 rounded-md bg-surface-elevated p-1">
          {GRUPOS.map((g) => (
            <button
              key={g} type="button" role="tab" aria-selected={g === grupo} aria-controls={`${campo}-grupo`} onClick={() => setGrupo(g)}
              className={cn(
                "min-w-0 flex-auto truncate rounded-sm px-1 py-1.5 text-xs font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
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
