"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { salvarModeloDoPainel } from "@/app/actions/inbox/modeloDoPainel";
import { useT } from "@/hooks/i18n/useT";
import { ehLateralLimpa, MODELOS_DO_PAINEL, type ModeloDoPainel } from "@/lib/inbox/modelo-do-painel";
import { CheckCircle } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const TEXTO: Record<ModeloDoPainel, { nome: string; descricao: string }> = {
  atual: { nome: "Painel atual", descricao: "A conversa e a ficha do cliente, com o copiloto dentro da ficha." },
  atalhos: { nome: "Atalhos por setor", descricao: "Lista de clientes e todos os botões à vista, separados por setor, com busca." },
  copiloto: { nome: "Próximo passo", descricao: "Lista de clientes e o copiloto: ele lê o que o cliente pediu e já traz as opções certas." },
  situacao: { nome: "Situação com ação", descricao: "Lista de clientes e quatro cartões: cada situação do cliente com o botão ao lado." },
  cartoes: { nome: "Cartões", descricao: "Menu em pé e um cartão por assunto, com a situação e os botões no mesmo lugar." },
  lista: { nome: "Lista que abre", descricao: "Tudo numa lista só, com a resposta de cada assunto à vista. Toque em um e ele abre no lugar." },
  resposta: { nome: "Resposta primeiro", descricao: "Abas no alto e a situação do cliente em letra grande, com o botão que resolve logo abaixo." },
};

/** O desenho do modelo, em blocos: só para reconhecer de relance. */
function Miniatura({ modelo }: { modelo: ModeloDoPainel }) {
  const bloco = "rounded-sm bg-border";
  const acao = "rounded-sm bg-accent/50";
  return (
    <div aria-hidden className="flex h-28 gap-1.5 rounded-md border border-border bg-background p-2">
      {modelo !== "atual" && <div className="flex w-1/6 flex-col gap-1">{[0, 1, 2, 3].map((i) => <div key={i} className={cn(bloco, "h-4")} />)}</div>}
      <div className="flex flex-1 flex-col justify-end gap-1.5">
        <div className={cn(bloco, "h-4 w-2/3")} /><div className={cn(bloco, "h-4 w-1/2 self-end")} /><div className={cn(bloco, "h-3 w-full")} />
      </div>
      {!ehLateralLimpa(modelo) && <div className="flex w-1/5 flex-col gap-1">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={cn(bloco, "h-2")} />)}</div>}
      {modelo === "cartoes" && (
        <div className="flex w-2/5 gap-1">
          <div className="flex w-1/5 flex-col gap-1">{[0, 1, 2, 3, 4].map((i) => <div key={i} className={cn(i === 1 ? acao : bloco, "h-3")} />)}</div>
          <div className="flex flex-1 flex-col gap-1">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-1 flex-col justify-between rounded-sm border border-border p-1">
                <div className={cn(bloco, "h-2 w-2/3")} /><div className="grid grid-cols-3 gap-1">{[0, 1, 2].map((j) => <div key={j} className={cn(acao, "h-4")} />)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {modelo === "lista" && (
        <div className="flex w-2/5 flex-col gap-1">
          <div className={cn(bloco, "h-3")} />
          <div className="flex flex-1 flex-col justify-between rounded-sm border border-accent bg-accent-soft p-1"><div className={cn(bloco, "h-2 w-2/3")} /><div className={cn(acao, "h-3")} /></div>
          {[0, 1, 2].map((i) => <div key={i} className={cn(bloco, "h-3")} />)}
        </div>
      )}
      {modelo === "resposta" && (
        <div className="flex w-2/5 flex-col gap-1.5">
          <div className="flex gap-1">{[0, 1, 2, 3, 4].map((i) => <div key={i} className={cn(i === 1 ? acao : bloco, "h-2 flex-1")} />)}</div>
          <div className={cn(bloco, "h-5 w-4/5")} /><div className={cn(acao, "h-4")} />
          <div className="grid grid-cols-2 gap-1">{[0, 1, 2, 3].map((i) => <div key={i} className={cn(bloco, "h-4")} />)}</div>
        </div>
      )}
      {modelo === "atalhos" && <div className="flex w-1/4 flex-col gap-1">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={cn(acao, "h-3")} />)}</div>}
      {modelo === "copiloto" && (
        <div className="flex w-1/4 flex-col gap-1">
          <div className="h-10 rounded-sm border border-accent bg-accent-soft" />
          <div className="grid grid-cols-2 gap-1">{[0, 1, 2, 3].map((i) => <div key={i} className={cn(acao, "h-5")} />)}</div>
        </div>
      )}
      {modelo === "situacao" && (
        <div className="flex w-1/4 flex-col gap-1">
          {[0, 1, 2, 3].map((i) => <div key={i} className="flex h-5 items-center gap-1 rounded-sm border border-border p-0.5"><div className={cn(bloco, "h-2 flex-1")} /><div className={cn(acao, "h-3 w-1/3")} /></div>)}
        </div>
      )}
    </div>
  );
}

export function EscolhaDoModelo({ inicial }: { inicial: ModeloDoPainel }) {
  const t = useT();
  const [modelo, setModelo] = useState(inicial);
  const [salvando, comecar] = useTransition();

  function escolher(novo: ModeloDoPainel) {
    const antes = modelo;
    setModelo(novo);
    comecar(async () => {
      const r = await salvarModeloDoPainel(novo).catch(() => ({ ok: false as const, erro: "falha" as const }));
      if (r.ok) return void toast.success(t("Modelo salvo. Ele já vale no próximo atendimento que você abrir."));
      setModelo(antes);
      toast.error(r.erro === "somente_leitura" ? t("Seu acesso é só de leitura.") : t("Não foi possível salvar. Tente de novo."));
    });
  }

  return (
    <fieldset disabled={salvando} className="flex flex-col gap-3">
      <legend className="sr-only">{t("Modelo do painel de atendimento")}</legend>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {MODELOS_DO_PAINEL.map((id) => (
          <label
            key={id}
            className={cn(
              "flex cursor-pointer flex-col gap-3 rounded-lg border bg-surface p-4 text-text transition-colors focus-within:ring-2 focus-within:ring-ring",
              id === modelo ? "border-accent" : "border-border hover:border-accent",
            )}
          >
            <input type="radio" name="modelo-do-painel" value={id} checked={id === modelo} onChange={() => escolher(id)} className="sr-only" />
            <Miniatura modelo={id} />
            <span className="flex items-center justify-between gap-2 font-semibold">
              {t(TEXTO[id].nome)}
              {id === modelo && <CheckCircle size={20} weight="fill" aria-hidden className="shrink-0 text-accent" />}
            </span>
            <span className="text-sm text-text-muted">{t(TEXTO[id].descricao)}</span>
          </label>
        ))}
      </div>
      <Link href="/app/inbox" className="w-fit text-sm font-medium text-accent underline underline-offset-4">{t("Abrir os atendimentos")}</Link>
    </fieldset>
  );
}
