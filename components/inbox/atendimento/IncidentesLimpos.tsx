"use client";

/** OS SERVIÇOS EXTERNOS na lateral limpa: a lista com o estado de cada um; tocar abre o que se sabe dele. */

import { useContext, useEffect, useState } from "react";

import { Bloco, Botoes, BotaoPrincipal, COR_DO_TEXTO, Etiqueta, LateralLimpaContext, Manchete, Medidas } from "./lateral-limpa";
import { useIncidentes, type Servico } from "./useIncidentes";
import { SecaoDaFichaContext } from "@/components/inbox/atendimento/TrilhoDoContato";
import { Button } from "@/components/ui/button";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { normalizar } from "@/lib/isp/incidentes";
import { lerServico } from "@/lib/isp/situacao-do-servico";
import { ArrowsClockwise, CaretLeft, CaretRight, ChatText, MagnifyingGlass, Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const PRIMEIROS = 10;
const ACESSO: Record<string, string> = { ok: "Abre normalmente", falha: "Não abre", incerto: "Inconclusivo" };
const OFICIAL: Record<string, string> = { normal: "Sem alerta", incidente: "Com incidente", manutencao: "Em manutenção" };

interface Props {
  id: string;
  contato: string;
  revisao: string;
  mensagem?: string | null;
  escrever?: (texto: string) => boolean;
}

export function IncidentesLimpos({ id, contato, revisao, mensagem, escrever }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const secao = useContext(SecaoDaFichaContext);
  const { modelo, irPara, relatar } = useContext(LateralLimpaContext)!;
  const { dados, erro, atualizar, sugerido } = useIncidentes({ id, contato, revisao, mensagem });
  const [aberto, setAberto] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [quantos, setQuantos] = useState(PRIMEIROS);

  const itens = dados?.itens ?? [];
  const alertas = itens.filter((x) => x.alerta).length;
  const resumo = erro ? t("Monitoramento sem resposta")
    : !dados ? t("Consultando…")
      : alertas === 0 ? t("Nenhum serviço com alerta")
        : alertas === 1 ? t("1 serviço com alerta") : t("{n} serviços com alerta").replace("{n}", String(alertas));
  const nivel = alertas > 0 ? "atencao" as const : "neutro" as const;
  useEffect(() => relatar("incidentes", { abas: { incidentes: { texto: resumo, nivel } } }), [relatar, resumo, nivel]);
  useEffect(() => () => relatar("incidentes", null), [relatar]);

  const mencionados = itens.filter((x) => sugerido(x.nome));
  if (secao === "inicio" || secao === "suporte") {
    return mencionados.length === 0 ? null : (
      <Bloco titulo={t("O cliente falou de")}>
        <ul className="flex flex-col gap-2">{mencionados.map(linha)}</ul>
      </Bloco>
    );
  }
  if (secao !== "incidentes") return null;

  function abrir(x: Servico) {
    setAberto(x.id);
    irPara("incidentes");
  }
  function linha(x: Servico) {
    const l = lerServico(x);
    return (
      <li key={x.id}>
        <button
          type="button" onClick={() => abrir(x)}
          className={cn(
            "flex min-h-14 w-full items-center gap-3 text-left text-sm text-text transition-colors hover:bg-accent-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            modelo === "cartoes" ? "rounded-lg border border-border bg-surface px-3 py-2" : "rounded-md border-b border-border py-2",
          )}
        >
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-elevated text-xs font-semibold text-text-muted">
            {x.nome.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{x.nome}</span>
            {x.alerta && <span className="block truncate text-xs text-text-muted">{t(l.explica)}</span>}
          </span>
          <Etiqueta nivel={l.nivel}>{t(l.etiqueta)}</Etiqueta>
          <CaretRight size={16} aria-hidden className="shrink-0 text-text-muted" />
        </button>
      </li>
    );
  }

  const hora = (n?: number) => (n ? new Date(n * 1000).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }) : t("Sem leitura"));
  const acesso = (estado?: string, ms?: number) => `${t(estado ? ACESSO[estado]! : "Sem leitura")}${estado === "ok" && ms != null ? ` · ${ms} ms` : ""}`;
  const x = itens.find((i) => i.id === aberto);

  if (x) {
    const l = lerServico(x);
    const texto = l.mensagem?.(x.nome);
    return (
      <div className={cn("flex flex-col gap-3", modelo === "resposta" && "p-5")}>
        <Button type="button" size="sm" variant="outline" className="gap-1.5 self-start" onClick={() => setAberto(null)}>
          <CaretLeft size={16} aria-hidden />{t("Voltar aos serviços")}
        </Button>
        <section aria-label={x.nome} className={cn("flex flex-col gap-4 text-sm text-text", modelo === "cartoes" && "rounded-xl border border-border bg-surface p-4")}>
          <div className="flex items-center gap-3">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">{x.nome.slice(0, 2).toUpperCase()}</span>
            <div className="flex min-w-0 flex-col items-start gap-1">
              <h3 className="text-base font-semibold">{x.nome}</h3>
              <Etiqueta nivel={l.nivel}>{t(l.etiqueta)}</Etiqueta>
            </div>
          </div>
          <p>{t(l.explica)}</p>
          <Medidas itens={[
            { nome: t("Pela rede da Prata"), valor: acesso(x.prata, x.msPrata), nivel: x.prata === "falha" ? "ruim" : undefined },
            { nome: t("Por fora da rede"), valor: acesso(x.vps, x.msVps), nivel: x.vps === "falha" ? "ruim" : undefined },
            {
              nome: t("Aviso oficial"),
              valor: x.status
                ? <a className="underline underline-offset-2" target="_blank" rel="noopener noreferrer" href={`https://${x.status}`}>{t(OFICIAL[x.oficial] ?? "Sem leitura")}</a>
                : t("Não há página oficial"),
            },
            { nome: t("Última verificação"), valor: hora(Math.max(dados?.prata ?? 0, dados?.vps ?? 0)) },
          ]} />
          {texto && (
            <BotaoPrincipal
              rotulo={t("Explicar ao cliente")} icone={ChatText} travado={escrever ? null : t("Você não pode responder aqui")}
              onClick={() => {
                if (escrever?.(texto)) toast.success(t("A explicação está na mensagem. Confira e envie."));
                else toast.error(t("Esta conversa não aceita resposta agora."));
              }}
            />
          )}
          <p className="text-xs text-text-muted">{t("O teste confere se o site abre. Login, pagamento e outras funções podem ter falha própria.")}</p>
        </section>
      </div>
    );
  }

  const termo = normalizar(busca);
  const filtrados = itens.filter((i) => normalizar(`${i.nome} ${i.host}`).includes(termo))
    .sort((a, b) => Number(sugerido(b.nome)) - Number(sugerido(a.nome)) || Number(b.alerta) - Number(a.alerta) || a.nome.localeCompare(b.nome, "pt-BR"));
  const visiveis = termo ? filtrados : filtrados.slice(0, Math.max(quantos, alertas));
  const campo = (
    <label className="flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm">
      <MagnifyingGlass size={18} aria-hidden className="shrink-0 text-text-muted" />
      <input
        type="search" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label={t("Buscar serviço")} placeholder={t("Buscar serviço")}
        className="min-w-0 flex-1 bg-transparent outline-hidden placeholder:text-text-muted"
      />
    </label>
  );
  const corpo = erro ? <Botoes itens={[{ rotulo: t("Tentar de novo"), icone: ArrowsClockwise, onClick: atualizar }]} /> : dados && (
    <>
      <ul className={cn("flex flex-col", modelo === "cartoes" && "gap-2")}>{visiveis.map(linha)}</ul>
      {filtrados.length === 0 && <p className="text-sm text-text-muted">{t("Nenhum serviço com esse nome.")}</p>}
      {visiveis.length < filtrados.length && (
        <Button type="button" variant="outline" onClick={() => setQuantos(visiveis.length + PRIMEIROS)}>{t("Mostrar mais")}</Button>
      )}
    </>
  );
  if (modelo === "resposta") {
    return (
      <>
        <Manchete titulo={resumo} nivel={nivel} detalhe={t("Toque em um serviço para ver o que está acontecendo.")}>{campo}</Manchete>
        <div className="flex flex-col gap-3 px-5 py-3">{corpo}</div>
      </>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {modelo === "cartoes" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">{t("Status dos serviços")}</h3>
          <span className={cn("flex items-center gap-1.5 text-sm font-semibold", COR_DO_TEXTO[nivel])}>{alertas > 0 && <Warning size={16} aria-hidden />}{resumo}</span>
        </div>
      )}
      {campo}
      {corpo}
    </div>
  );
}
