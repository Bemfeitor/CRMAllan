"use client";

/**
 * AS PEÇAS DAS LATERAIS LIMPAS: o mesmo bloco, botão e etiqueta, vestidos conforme o modelo que a pessoa
 * escolheu. Quem monta o conteúdo não pergunta qual é o modelo; só a arrumação muda.
 */

import { createContext, useContext, useId, type ReactNode } from "react";

import { useT } from "@/hooks/i18n/useT";
import type { LateralLimpa } from "@/lib/inbox/modelo-do-painel";
import type { AbaDoTrilho } from "@/lib/inbox/trilho-do-contato";
import type { Nivel } from "@/lib/isp/painel";
import { Lock, type House } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export interface Etiquetado {
  texto: string;
  nivel: Nivel;
}
/** O que o conteúdo conta à moldura: a identidade do alto e a resposta curta de cada seção. */
export interface Relato {
  contrato?: string;
  etiquetas?: Etiquetado[];
  abas: Partial<Record<AbaDoTrilho, Etiquetado>>;
}

export interface Lateral {
  modelo: LateralLimpa;
  irPara: (aba: AbaDoTrilho) => void;
  relatar: (parte: "ficha" | "incidentes", relato: Relato | null) => void;
}
/** Ausente = os outros modelos do painel. */
export const LateralLimpaContext = createContext<Lateral | null>(null);

const ETIQUETA: Record<Nivel, string> = {
  bom: "bg-success-bg text-success-fg", atencao: "bg-warning-bg text-warning-fg", ruim: "bg-error-bg text-error-fg", neutro: "bg-surface-elevated text-text-muted",
};
export const COR_DO_TEXTO: Record<Nivel, string> = {
  bom: "text-success-fg", atencao: "text-warning-fg", ruim: "text-error-fg", neutro: "text-text-muted",
};

export function Etiqueta({ nivel, children }: { nivel: Nivel; children: ReactNode }) {
  return (
    <span className={cn("inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold", ETIQUETA[nivel])}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{children}</span>
    </span>
  );
}

const BLOCO: Record<LateralLimpa, string> = {
  cartoes: "rounded-xl border border-border bg-surface p-4",
  lista: "border-t border-border pt-4 first:border-t-0 first:pt-0",
  resposta: "border-b border-border px-5 py-4 last:border-b-0",
};
const TITULO: Record<LateralLimpa, string> = { cartoes: "text-accent", lista: "text-text", resposta: "text-text" };

export function Bloco({ titulo, lado, children }: { titulo: string; lado?: ReactNode; children: ReactNode }) {
  const modelo = useContext(LateralLimpaContext)?.modelo ?? "cartoes";
  return (
    <section aria-label={titulo} className={cn("flex flex-col gap-3 text-sm text-text", BLOCO[modelo])}>
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h3 className={cn("font-semibold", TITULO[modelo])}>{titulo}</h3>
        {lado}
      </div>
      {children}
    </section>
  );
}

/** Nome e valor. No modelo de resposta viram números grandes, dois por linha. */
export function Medidas({ itens }: { itens: { nome: string; valor: ReactNode; nivel?: Nivel; detalhe?: string | null }[] }) {
  const grade = useContext(LateralLimpaContext)?.modelo === "resposta";
  return (
    <dl className={grade ? "grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border" : "flex flex-col"}>
      {itens.map(({ nome, valor, nivel, detalhe }) => (
        <div
          key={nome}
          className={grade ? "min-w-0 bg-surface p-3 last:odd:col-span-2"
            : "flex items-baseline justify-between gap-3 border-b border-border py-2 first:pt-0 last:border-b-0 last:pb-0"}
        >
          <dt className={cn("text-text-muted", grade && "text-xs")}>{nome}</dt>
          <dd className={cn("min-w-0 break-words font-semibold", grade ? "text-base" : "text-right", nivel && nivel !== "neutro" && COR_DO_TEXTO[nivel])}>
            {valor}
            {detalhe && <span className="block text-xs font-normal text-text-muted">{detalhe}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const FOCO = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed";

interface PropsDoBotao {
  rotulo: string;
  icone: typeof House;
  onClick: () => void;
  /** Por que não dá para tocar. Com texto, o botão trava. */
  travado?: string | null;
  ocupado?: boolean;
  senha?: boolean;
  acao?: string;
}

/** O botão do assunto: largura inteira, na cor da marca. Travado, mostra o cadeado e o motivo. */
export function BotaoPrincipal({ rotulo, icone: Icone, onClick, travado, ocupado, acao, motivoJaNaTela }: PropsDoBotao & { motivoJaNaTela?: boolean }) {
  const motivo = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button" data-acao={acao} disabled={!!travado || ocupado} onClick={onClick} aria-describedby={travado ? motivo : undefined}
        className={cn(
          "flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-opacity", FOCO,
          travado ? "border-dashed border-border bg-surface-elevated text-text-muted" : "border-transparent bg-primary text-primary-foreground hover:opacity-90",
          ocupado && "opacity-70",
        )}
      >
        {travado ? <Lock size={18} aria-hidden className="shrink-0" /> : <Icone size={18} aria-hidden className="shrink-0" />}
        {rotulo}
      </button>
      {travado && <p id={motivo} className={motivoJaNaTela ? "sr-only" : "text-xs text-text-muted"}>{travado}</p>}
    </div>
  );
}

const GRUPO: Record<LateralLimpa, string> = {
  cartoes: "grid grid-cols-2 gap-2 @xs:grid-cols-3",
  lista: "flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface",
  resposta: "grid grid-cols-1 gap-2 @xs:grid-cols-2",
};
const ITEM: Record<LateralLimpa, string> = {
  cartoes: "min-h-[4.5rem] flex-col justify-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-1.5 py-2 text-center text-xs leading-tight",
  lista: "min-h-11 gap-3 px-3 py-2 text-left text-sm",
  resposta: "min-h-11 gap-2.5 rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm",
};

/** Os botões de um assunto. O motivo dos travados aparece uma vez só, embaixo, e não repetido em cada um. */
export function Botoes({ itens }: { itens: PropsDoBotao[] }) {
  const t = useT();
  const nota = useId();
  const modelo = useContext(LateralLimpaContext)?.modelo ?? "cartoes";
  const motivos = [...new Set(itens.flatMap((i) => (i.travado ? [i.travado] : [])))];
  return (
    <div className="flex flex-col gap-2">
      <div className={GRUPO[modelo]}>
        {itens.map(({ rotulo, icone: Icone, onClick, travado, ocupado, senha, acao }) => (
          <button
            key={acao ?? rotulo} type="button" data-acao={acao} disabled={!!travado || ocupado} onClick={onClick}
            title={travado ?? undefined} aria-describedby={travado ? nota : undefined}
            className={cn("relative flex min-w-0 items-center font-medium text-text transition-colors", FOCO, ITEM[modelo],
              travado ? "border-dashed text-text-muted" : "hover:border-accent hover:bg-accent-soft", ocupado && "opacity-70")}
          >
            <Icone size={20} aria-hidden className={cn("shrink-0", !travado && "text-accent")} />
            <span className={cn("min-w-0 break-words", modelo !== "cartoes" && "flex-1")}>{rotulo}</span>
            {senha && (
              <Lock size={14} role="img" aria-label={t("Pede a senha de manutenção")} className={cn("shrink-0 text-text-muted", modelo === "cartoes" && "absolute right-1.5 top-1.5")} />
            )}
          </button>
        ))}
      </div>
      {motivos.length > 0 && (
        <ul id={nota} className="flex flex-col gap-0.5 text-xs text-text-muted">
          {motivos.map((m) => {
            const travados = itens.filter((i) => i.travado === m);
            return <li key={m}><span className="font-semibold">{m}</span>{travados.length < itens.length && `: ${travados.map((i) => i.rotulo).join(", ")}`}</li>;
          })}
        </ul>
      )}
    </div>
  );
}

/** A frase que responde antes da tabela. Só o modelo de resposta a mostra grande. */
export function Manchete({ titulo, detalhe, nivel, children }: { titulo: string; detalhe?: string; nivel: Nivel; children?: ReactNode }) {
  return (
    <section aria-label={titulo} className="flex flex-col gap-3 border-b border-border px-5 py-5">
      <div className="flex flex-col gap-1">
        <h3 className={cn("text-balance text-2xl font-semibold leading-tight", nivel === "neutro" || nivel === "bom" ? "text-text" : COR_DO_TEXTO[nivel])}>{titulo}</h3>
        {detalhe && <p className="text-sm text-text-muted">{detalhe}</p>}
      </div>
      {children}
    </section>
  );
}
