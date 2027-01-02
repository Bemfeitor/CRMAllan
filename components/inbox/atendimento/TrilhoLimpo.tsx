"use client";

/**
 * A MOLDURA DAS LATERAIS LIMPAS: quem é o cliente, as seções e o conteúdo da que está aberta.
 *
 * `cartoes` põe o menu em pé, `resposta` põe as abas no alto e `lista` abre cada seção no lugar. Nos três, a
 * ficha do assinante é UMA só e muda de lugar com a seção aberta, sem desmontar: a consulta ao provedor e o
 * contrato escolhido valem para todas. Os blocos do CRM ficam em "Mais opções", dentro da seção deles.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { COR_DO_TEXTO, Etiqueta, LateralLimpaContext, type Lateral, type Relato } from "./lateral-limpa";
import { ICONE_DA_ABA, SecaoDaFichaContext, type PropsDoTrilho } from "./TrilhoDoContato";
import { useT } from "@/hooks/i18n/useT";
import type { LateralLimpa } from "@/lib/inbox/modelo-do-painel";
import { ABA_DO_BLOCO_NO_TRILHO, abasDoTrilho, secaoDaFicha, type AbaDoTrilho, type SecaoDaFicha } from "@/lib/inbox/trilho-do-contato";
import { CaretDoubleRight, CaretRight } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const FOCO = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** A lista nomeia a seção por inteiro, na ordem do que mais se procura no atendimento. */
const NA_LISTA: { id: AbaDoTrilho; nome: string }[] = [
  { id: "financeiro", nome: "Financeiro" }, { id: "suporte", nome: "Suporte e ações na rede" }, { id: "incidentes", nome: "Incidentes" },
  { id: "rede", nome: "Wi-Fi e aparelhos" }, { id: "cliente", nome: "Dados do cliente" }, { id: "inicio", nome: "Este atendimento" },
  { id: "agendar", nome: "Agendar retorno" },
];

type Props = Omit<PropsDoTrilho, "modelo" | "provedor"> & { modelo: LateralLimpa };

export function TrilhoLimpo({
  modelo, identidade, topo, aviso, abertura, modulos, conteudo, destaques, recolhido = false, onAlternarRecolhido,
}: Props) {
  const t = useT();
  const base = useId();
  const rolagem = useRef<HTMLDivElement>(null);
  const [aba, setAba] = useState<AbaDoTrilho | null>(modelo === "lista" ? "financeiro" : "inicio");
  const [saltos, setSaltos] = useState(0);
  const [relatos, setRelatos] = useState<{ ficha: Relato | null; incidentes: Relato | null }>({ ficha: null, incidentes: null });
  const relatar = useCallback<Lateral["relatar"]>((parte, relato) => setRelatos((r) => (r[parte] === relato ? r : { ...r, [parte]: relato })), []);
  const irPara = useCallback((id: AbaDoTrilho) => {
    setAba(id);
    setSaltos((n) => n + 1);
  }, []);
  // A seção nova começa do alto: a rolagem da anterior não diz nada sobre ela.
  useEffect(() => {
    if (rolagem.current) rolagem.current.scrollTop = 0;
  }, [saltos]);
  const lateral = useMemo<Lateral>(() => ({ modelo, irPara, relatar }), [modelo, irPara, relatar]);

  const ficha = conteudo.instalacao;
  const identificado = relatos.ficha;
  const abas = abasDoTrilho(true);
  const visiveis = modulos.filter((m) => m.visivel);

  function escolher(id: AbaDoTrilho) {
    if (recolhido) onAlternarRecolhido?.();
    // Na lista, tocar na seção aberta fecha; e a página não pula, porque a seção abre no lugar.
    if (modelo === "lista") setAba(aba === id && !recolhido ? null : id);
    else irPara(id);
  }

  const daFicha = (secao: SecaoDaFicha) => (
    <SecaoDaFichaContext.Provider value={secao}>{ficha}</SecaoDaFichaContext.Provider>
  );
  const semFicha = (
    <p className={cn("text-sm text-text-muted", modelo === "resposta" && "px-5 py-4")}>
      {t("A ficha do assinante só pode ser consultada com o atendimento aberto e o contato identificado.")}
    </p>
  );
  /** O que o CRM guarda sobre a seção. Agendar é todo do CRM, e por isso já vem aberto. */
  const doCrm = (id: AbaDoTrilho): ReactNode => {
    const blocos = (
      <div data-blocos="" className="flex flex-col gap-4">
        {destaques?.[id]}
        {visiveis
          .filter((m) => m.id !== "instalacao" && ABA_DO_BLOCO_NO_TRILHO[m.id] === id)
          .map((m) => <div key={m.id} data-modulo={m.id} className="contents">{conteudo[m.id]}</div>)}
      </div>
    );
    if (id === "agendar") return <div className={cn(modelo === "resposta" && "px-5 py-4")}>{blocos}</div>;
    return (
      // Sem bloco nenhum para mostrar, a linha some junto.
      <details
        className={cn(
          "hidden text-sm has-[[data-modulo]>*]:block has-[[data-blocos]>:not([data-modulo])]:block",
          modelo === "cartoes" ? "rounded-xl border border-border bg-surface p-4" : modelo === "resposta" ? "px-5 py-4" : "border-t border-border pt-4",
        )}
      >
        <summary className={cn("cursor-pointer rounded-sm font-semibold text-text", FOCO)}>{t("Mais opções")}</summary>
        <div className="mt-4">{blocos}</div>
      </details>
    );
  };
  const daAbertura = abertura && <div className={cn(modelo === "resposta" && "border-b border-border px-5 py-4")}>{abertura}</div>;

  const botaoDeRecolher = onAlternarRecolhido && (
    <button
      type="button" aria-expanded={!recolhido} aria-label={recolhido ? t("Expandir") : t("Recolher")} title={recolhido ? t("Expandir") : t("Recolher")}
      onClick={onAlternarRecolhido}
      className={cn("grid size-7 shrink-0 place-items-center rounded-md text-text-muted hover:bg-surface-elevated hover:text-text", FOCO)}
    >
      <CaretDoubleRight size={16} aria-hidden className={recolhido ? "rotate-180" : undefined} />
    </button>
  );
  const quem = (
    <div className="flex flex-col gap-2.5">
      {/* Sem o botão de recolher, é a gaveta do celular: o canto é do X que a fecha. */}
      <div className={cn("flex items-start gap-1", !onAlternarRecolhido && "pr-6")}>
        <div className="min-w-0 flex-1">{identidade}</div>
        {topo}
        {botaoDeRecolher}
      </div>
      {identificado?.contrato && <p className="break-words text-xs text-text-muted">{identificado.contrato}</p>}
      {(identificado?.etiquetas?.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-1.5">{identificado!.etiquetas!.map((e) => <Etiqueta key={e.texto} nivel={e.nivel}>{e.texto}</Etiqueta>)}</div>
      )}
    </div>
  );

  const menu = (deitado: boolean) => (
    <nav
      aria-label={t("Dados do atendimento")}
      className={deitado ? "flex shrink-0 overflow-x-auto border-b border-border px-1"
        : cn("flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-background p-1.5", recolhido ? "w-20" : "w-20 2xl:w-[5.875rem]")}
    >
      {recolhido && <div className="flex justify-center py-1">{botaoDeRecolher}</div>}
      {abas.map((a) => {
        const Icone = ICONE_DA_ABA[a.id];
        const ativa = a.id === aba && !recolhido;
        return (
          <button
            key={a.id} type="button" aria-current={ativa ? "true" : undefined} aria-controls={`${base}-conteudo`} data-aba-do-trilho={a.id} onClick={() => escolher(a.id)}
            className={cn(
              "flex flex-col items-center gap-1 text-xs font-medium transition-colors", FOCO,
              deitado ? "min-w-fit flex-auto border-b-2 px-0.5 pb-2 pt-3" : "w-full rounded-md px-1 py-2.5",
              deitado ? (ativa ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text")
                : ativa ? "bg-accent-soft text-accent" : "text-text-muted hover:bg-surface-elevated hover:text-text",
            )}
          >
            <Icone size={22} aria-hidden weight={ativa ? "fill" : "regular"} />
            {t(a.rotulo)}
          </button>
        );
      })}
    </nav>
  );

  if (modelo === "lista") {
    // Sem cliente identificado, o campo do CPF vem antes da lista: é o que destrava todo o resto.
    const noAlto = !!ficha && !identificado && aba !== "incidentes";
    const secaoAberta = noAlto ? "inicio" : aba ? secaoDaFicha(aba) : "nenhuma";
    // Um vetor só, com `key` fixa: a ficha muda de lugar entre as seções e o React a move em vez de remontar.
    const aFicha = <div key="ficha" hidden={!noAlto && secaoAberta === "nenhuma"} className={cn("bg-surface-elevated px-4", noAlto ? "border-b border-border py-4" : "pb-4")}>{daFicha(secaoAberta)}</div>;
    return (
      <LateralLimpaContext.Provider value={lateral}>
        {recolhido && menu(false)}
        <div id={`${base}-conteudo`} className={cn("@container min-w-0 flex-1 flex-col bg-background", recolhido ? "hidden" : "flex")}>
          <header className="shrink-0 border-b border-border px-4 py-3">{quem}</header>
          <div ref={rolagem} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            {aviso && <div className="p-4">{aviso}</div>}
            {[...(noAlto || (!aba && ficha) ? [aFicha] : []), ...NA_LISTA.flatMap((linha) => {
              const { id } = linha;
              const Icone = ICONE_DA_ABA[id];
              const aberta = aba === id;
              const resposta = (id === "incidentes" ? relatos.incidentes : identificado)?.abas[id];
              return [
                <button
                  key={`cabeca-${id}`} type="button" aria-expanded={aberta} aria-controls={`${base}-${id}`} data-aba-do-trilho={id} onClick={() => escolher(id)}
                  className={cn("flex min-h-16 w-full items-center gap-3 border-b border-border px-4 py-3 text-left transition-colors hover:bg-surface-elevated", FOCO, aberta && "border-b-transparent bg-surface-elevated")}
                >
                  <Icone size={22} aria-hidden className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text">{t(linha.nome)}</span>
                    {resposta && <span className={cn("block truncate text-xs", COR_DO_TEXTO[resposta.nivel])}>{resposta.texto}</span>}
                  </span>
                  <CaretRight size={16} aria-hidden className={cn("shrink-0 text-text-muted transition-transform motion-reduce:transition-none", aberta && "rotate-90")} />
                </button>,
                ...(aberta && !noAlto && ficha ? [aFicha] : []),
                <div key={`corpo-${id}`} id={`${base}-${id}`} role="region" aria-label={t(linha.nome)} hidden={!aberta} className="border-b border-border bg-surface-elevated px-4 pb-4 empty:hidden">
                  {id !== "agendar" && id !== "inicio" && (!ficha ? semFicha : noAlto && <p className="text-sm text-text-muted">{t("Identifique o cliente para ver esta parte.")}</p>)}
                  {id === "inicio" && daAbertura}
                  <div className={cn(id !== "agendar" && "pt-4 empty:hidden")}>{doCrm(id)}</div>
                </div>,
              ];
            })]}
          </div>
        </div>
      </LateralLimpaContext.Provider>
    );
  }

  const atual = aba ?? "inicio";
  const secao = secaoDaFicha(atual);
  const cartoes = modelo === "cartoes";
  return (
    <LateralLimpaContext.Provider value={lateral}>
      {(cartoes || recolhido) && menu(false)}
      <div className={cn("min-w-0 flex-1 flex-col", recolhido ? "hidden" : "flex", cartoes ? "bg-surface-elevated" : "bg-surface")}>
        {!cartoes && <header className="shrink-0 px-5 py-3">{quem}</header>}
        {!cartoes && menu(true)}
        <div
          ref={rolagem} id={`${base}-conteudo`} role="region" aria-label={t(abas.find((a) => a.id === atual)!.rotulo)}
          className={cn("@container min-h-0 flex-1 overflow-x-hidden overflow-y-auto", cartoes && "p-3")}
        >
          <div className={cn("flex flex-col", cartoes && "gap-3")}>
            {cartoes && <section aria-label={t("Cliente")} className="rounded-xl border border-border bg-surface p-4">{quem}</section>}
            {aviso && <div className={cn(!cartoes && "px-5 py-3")}>{aviso}</div>}
            <div hidden={secao === "nenhuma" || !ficha} className={cn("flex-col", secao === "nenhuma" || !ficha ? "hidden" : "flex", cartoes && "gap-3", !cartoes && !identificado && secao !== "incidentes" && "p-5")}>
              {daFicha(secao)}
            </div>
            {secao !== "nenhuma" && secao !== "inicio" && !ficha && semFicha}
            {abas.map((a) => (
              <div key={a.id} data-painel-do-trilho={a.id} hidden={a.id !== atual} className={cn("flex-col", a.id === atual ? "flex" : "hidden", cartoes && "gap-3")}>
                {a.id === "inicio" && daAbertura}
                {doCrm(a.id)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </LateralLimpaContext.Provider>
  );
}
