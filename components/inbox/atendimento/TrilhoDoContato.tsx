"use client";

/**
 * O PAINEL DO CONTATO NA JANELA DE ATENDIMENTO: menu vertical de abas à esquerda
 * e o conteúdo à direita, com a identidade do cliente sempre no alto.
 *
 * Como `PainelDoContatoAbas`, não conhece bloco nenhum: recebe os blocos prontos
 * e distribui pelas abas de `lib/inbox/trilho-do-contato.ts`.
 *
 * A ficha do assinante fica montada UMA vez, fora das abas. A consulta ao ERP
 * vale para as abas do provedor, e trocar de aba não pode refazê-la nem
 * perder o contrato que a pessoa já escolheu.
 */

import { createContext, useCallback, useId, useMemo, useState, type ReactNode } from "react";

import { ColunaDeAcoesContext, type ColunaDeAcoes } from "@/components/inbox/atendimento/coluna-de-acoes";
import { useT } from "@/hooks/i18n/useT";
import { temColunaDeAcoes, type ModeloDoPainel } from "@/lib/inbox/modelo-do-painel";
import type { IdModuloDaLateral, ModuloDaLateral } from "@/lib/inbox/modulos-da-lateral";
import {
  ABA_DO_BLOCO_NO_TRILHO,
  abasDoTrilho,
  secaoDaFicha,
  type AbaDoTrilho,
  type SecaoDaFicha,
} from "@/lib/inbox/trilho-do-contato";
import {
  CalendarPlus,
  CaretDoubleRight,
  CurrencyDollar,
  Headset,
  House,
  IdentificationCard,
  Lightning,
  Warning,
  WifiHigh,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** Que recorte da ficha do assinante desenhar. Fora do trilho, ela inteira. */
export const SecaoDaFichaContext = createContext<SecaoDaFicha>("tudo");

export const ICONE_DA_ABA: Record<AbaDoTrilho, typeof House> = {
  inicio: House,
  cliente: IdentificationCard,
  financeiro: CurrencyDollar,
  suporte: Headset,
  incidentes: Warning,
  agendar: CalendarPlus,
  rede: WifiHigh,
};

export interface PropsDoTrilho {
  identidade: ReactNode;
  topo?: ReactNode;
  aviso?: ReactNode;
  /** O que a aba Início mostra primeiro, acima da ficha do assinante. */
  abertura?: ReactNode;
  modulos: readonly ModuloDaLateral[];
  conteudo: Record<IdModuloDaLateral, ReactNode>;
  /** O que uma aba mostra acima dos seus blocos. */
  destaques?: Partial<Record<AbaDoTrilho, ReactNode>>;
  provedor: boolean;
  recolhido?: boolean;
  onAlternarRecolhido?: () => void;
  /** Fora do `atual`, o painel ganha a coluna de ações; na gaveta estreita, ela é a primeira aba. */
  modelo?: ModeloDoPainel;
}

export function TrilhoDoContato({
  identidade, topo, aviso, abertura, modulos, conteudo, destaques, provedor, recolhido = false, onAlternarRecolhido,
  modelo = "atual",
}: PropsDoTrilho) {
  const t = useT();
  const base = useId();
  const [aba, setAba] = useState<AbaDoTrilho>("inicio");
  const comAcoes = temColunaDeAcoes(modelo) && provedor;
  // Só pesa na largura em que a coluna não cabe ao lado: lá, ações e dados se alternam.
  const [nasAcoes, setNasAcoes] = useState(true);
  const [alvo, setAlvo] = useState<HTMLDivElement | null>(null);
  const irPara = useCallback((id: AbaDoTrilho) => { setAba(id); setNasAcoes(false); }, []);
  const coluna = useMemo<ColunaDeAcoes | null>(
    () => (temColunaDeAcoes(modelo) && provedor ? { modelo, alvo, irPara } : null), [modelo, provedor, alvo, irPara]);
  const abas = abasDoTrilho(provedor);
  const atual = abas.find((a) => a.id === aba) ?? abas[0]!;
  const secao = secaoDaFicha(atual.id);
  const visiveis = modulos.filter((m) => m.visivel);
  // A ficha é o conteúdo das abas de provedor: "Personalizar" não a esconde delas.
  const ficha = conteudo.instalacao;
  const itemDoMenu =
    "flex w-full flex-col items-center gap-1 rounded-md px-1 py-2 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

  function escolher(id: AbaDoTrilho) {
    irPara(id);
    if (recolhido) onAlternarRecolhido?.();
  }

  return (
    <ColunaDeAcoesContext.Provider value={coluna}>
      <nav aria-label={t("Dados do atendimento")} className="flex w-20 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-background p-1.5">
        {onAlternarRecolhido && (
          <button
            type="button"
            aria-expanded={!recolhido}
            onClick={onAlternarRecolhido}
            className={cn(itemDoMenu, "text-text-muted hover:bg-surface-elevated")}
          >
            <CaretDoubleRight size={18} aria-hidden className={recolhido ? "rotate-180" : undefined} />
            {recolhido ? t("Expandir") : t("Recolher")}
          </button>
        )}
        {comAcoes && !recolhido && (
          <button
            type="button"
            aria-current={nasAcoes ? "true" : undefined}
            aria-controls={`${base}-acoes`}
            onClick={() => setNasAcoes(true)}
            className={cn(itemDoMenu, "@2xl:hidden", nasAcoes ? "bg-accent-soft text-accent" : "text-text-muted hover:bg-surface-elevated hover:text-text")}
          >
            <Lightning size={20} aria-hidden weight={nasAcoes ? "fill" : "regular"} />
            {t("Ações")}
          </button>
        )}
        {abas.map((a) => {
          const Icone = ICONE_DA_ABA[a.id];
          const ativa = a.id === atual.id && !recolhido;
          return (
            <button
              key={a.id}
              type="button"
              aria-current={ativa ? "true" : undefined}
              aria-controls={`${base}-painel`}
              data-aba-do-trilho={a.id}
              onClick={() => escolher(a.id)}
              className={cn(itemDoMenu, !ativa ? "text-text-muted hover:bg-surface-elevated hover:text-text"
                : comAcoes && nasAcoes ? "text-text-muted @2xl:bg-accent-soft @2xl:text-accent" : "bg-accent-soft text-accent")}
            >
              <Icone size={20} aria-hidden weight={ativa ? "fill" : "regular"} />
              {t(a.rotulo)}
            </button>
          );
        })}
      </nav>
      <div
        id={`${base}-painel`}
        role="region"
        aria-label={t(atual.rotulo)}
        hidden={recolhido}
        className={cn("min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto bg-surface-elevated p-3", recolhido ? "hidden" : comAcoes && nasAcoes ? "hidden @2xl:flex" : "flex")}
      >
        <div className="sticky -top-3 z-10 -mx-3 -mt-3 flex shrink-0 flex-col gap-2 border-b border-border bg-background px-3 py-2">
          {topo}
          {identidade}
        </div>
        {aviso}
        {abertura && <div hidden={atual.id !== "inicio"}>{abertura}</div>}
        <SecaoDaFichaContext.Provider value={secao}>
          <div hidden={secao === "nenhuma" || !ficha}>{ficha}</div>
        </SecaoDaFichaContext.Provider>
        {provedor && secao !== "nenhuma" && secao !== "inicio" && !ficha && (
          <p className="rounded-md border border-border bg-surface p-3 text-xs text-text-muted">
            {t("A ficha do assinante só pode ser consultada com o atendimento aberto e o contato identificado.")}
          </p>
        )}
        {abas.map((a) => (
          <div key={a.id} data-painel-do-trilho={a.id} hidden={a.id !== atual.id} className={cn("flex-col gap-4", a.id === atual.id ? "flex" : "hidden")}>
            {destaques?.[a.id]}
            {visiveis
              .filter((m) => m.id !== "instalacao" && ABA_DO_BLOCO_NO_TRILHO[m.id] === a.id)
              .map((m) => (
                <div key={m.id} data-modulo={m.id} className="contents">{conteudo[m.id]}</div>
              ))}
          </div>
        ))}
      </div>
      {comAcoes && (
        <div
          id={`${base}-acoes`}
          role="region"
          aria-label={t("Ações do atendimento")}
          data-testid="coluna-de-acoes"
          className={cn(
            "@container min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto border-border bg-background p-3 text-text @2xl:flex-[1.15] @2xl:border-l",
            recolhido ? "hidden" : nasAcoes ? "flex" : "hidden @2xl:flex",
          )}
        >
          <div ref={setAlvo} className="peer flex flex-col gap-3 empty:hidden" />
          <p className="hidden rounded-md border border-border bg-surface p-3 text-xs text-text-muted peer-empty:block">
            {t("Identifique o cliente na aba Início para liberar as ações deste atendimento.")}
          </p>
        </div>
      )}
    </ColunaDeAcoesContext.Provider>
  );
}
