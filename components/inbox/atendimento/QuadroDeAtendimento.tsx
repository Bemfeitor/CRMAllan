"use client";

/**
 * O QUADRO DA INBOX no formato `janela`: as conversas em colunas, por quem está
 * com elas. Tocar num cartão chama o MESMO `onAbrir` da lista (`handleSelect`),
 * então URL, rascunho e voltar do navegador continuam sendo os da Inbox.
 *
 * Só no computador. No celular a Inbox segue na lista de sempre.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";

import { ChannelLogo } from "@/components/inbox/ChannelLogo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { useConversasDoPainel } from "@/hooks/inbox/useConversasDoPainel";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { clienteFalouPorUltimo, haQuantoTempo, type ConversaDoPainel } from "@/lib/inbox/painel-de-atendimento";
import { montarQuadro, type CartaoDoQuadro } from "@/lib/inbox/quadro-de-atendimento";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export type Conversa = ConversationWithContact & ConversaDoPainel;
type Cartao = CartaoDoQuadro<Conversa>;

interface Props {
  selecionada: string | null;
  onAbrir: (id: string) => void;
  /** Os setores da organização: o cartão mostra o da conversa. */
  filas: ReadonlyArray<{ id: string; name: string }>;
}

const SEM_DEPARTAMENTO = "sem";
const CAMPO = "h-9 min-w-0 rounded-md border border-border bg-surface px-3 text-sm";

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter((p) => /\p{L}/u.test(p));
  return ((partes[0]?.[0] ?? "") + (partes.length > 1 ? (partes.at(-1)?.[0] ?? "") : "")).toUpperCase() || "#";
}

export function CartaoDaConversa({ c, agora, setor, aberto, onAbrir }: {
  c: Cartao;
  agora: Date;
  setor: string | undefined;
  aberto: boolean;
  onAbrir: (id: string) => void;
}) {
  const t = useT();
  const nome = rotuloDoContato(c.contacts, t);
  // Reaberta, a conversa guarda a hora do encerramento anterior.
  const encerrada = ["closed", "resolved", "archived"].includes(c.status);
  const quando = (encerrada ? c.service_closed_at : null) ?? c.last_message_at;
  const etiqueta = "max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium";
  return (
    <button
      type="button"
      data-cartao-do-quadro={c.id}
      aria-current={aberto ? "true" : undefined}
      onClick={() => onAbrir(c.id)}
      className={cn(
        "flex w-full gap-3 rounded-lg border border-border bg-surface p-3 text-left shadow-xs transition-shadow hover:border-accent hover:shadow-md",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        aberto && "border-accent",
      )}
    >
      <span className="relative h-10 w-10 shrink-0">
        <Avatar className="h-10 w-10">
          {c.contacts?.avatar_storage_path && !c.contacts.is_anonymized ? (
            <AvatarImage src={`/api/v1/contacts/${c.contacts.id}/avatar`} alt="" className="object-cover" />
          ) : null}
          <AvatarFallback className="bg-surface-elevated text-xs font-semibold text-text-muted">{iniciais(nome)}</AvatarFallback>
        </Avatar>
        <ChannelLogo channel={c.channel_sessions} size={14} className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-surface" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold" title={nome}>{nome}</span>
          {quando && <span className="shrink-0 text-xs text-text-muted">{haQuantoTempo(quando, agora)}</span>}
        </span>
        {c.last_message_preview && (
          <span className="mt-0.5 line-clamp-2 text-xs text-text-muted">
            <span className="font-medium">{clienteFalouPorUltimo(c) ? t("Cliente") : t("Equipe")}: </span>
            {c.last_message_preview}
          </span>
        )}
        <span className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
          {setor && <span className={cn(etiqueta, "bg-surface-elevated text-text-muted")}>{setor}</span>}
          {c.assigned_to_user_id && (
            <span className={cn(etiqueta, "bg-accent-soft text-accent")}>{c.assigned_to_user_name ?? t("Com atendente")}</span>
          )}
          {c.esperandoDesde && (
            <span className={cn(etiqueta, "bg-warning-bg text-warning-fg")}>
              {t("esperando há {tempo}").replace("{tempo}", haQuantoTempo(c.esperandoDesde, agora))}
            </span>
          )}
          {c.unread_count_for_assignee > 0 && (
            <span className="ml-auto rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground" aria-label={t("Não lidas")}>
              {c.unread_count_for_assignee}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

export function QuadroDeAtendimento({ selecionada, onAbrir, filas }: Props) {
  const t = useT();
  const cache = useQueryClient();
  const [numero, setNumero] = useState("");
  const [atendente, setAtendente] = useState("");
  const [departamento, setDepartamento] = useState("");
  const [tag, setTag] = useState("");
  const [busca, setBusca] = useState("");
  const [aba, setAba] = useState<"abertos" | "encerrados">("abertos");
  const { data: numeros } = useChannelSessions();
  const { conversas, agora, fuso, automaticoDaOrg, carregando, erro, truncado } = useConversasDoPainel<Conversa>(numero);

  // Abrir ou fechar um atendimento costuma mudá-lo de coluna: não espera o próximo ciclo.
  useEffect(() => {
    void cache.invalidateQueries({ queryKey: ["painel-de-atendimento"] });
  }, [cache, selecionada]);

  const atendentes = useMemo(() => {
    const nomes = new Map<string, string>();
    for (const c of conversas) if (c.assigned_to_user_id) nomes.set(c.assigned_to_user_id, c.assigned_to_user_name ?? t("Sem nome"));
    return [...nomes].sort((a, b) => a[1].localeCompare(b[1]));
  }, [conversas, t]);

  const tags = useMemo(
    () => [...new Set(conversas.flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b)),
    [conversas],
  );

  const quadro = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase();
    const digitos = termo.replace(/\D/g, "");
    const visiveis = conversas.filter((c) => {
      if (atendente && c.assigned_to_user_id !== atendente) return false;
      if (departamento && (departamento === SEM_DEPARTAMENTO ? c.sector_id : c.sector_id !== departamento)) return false;
      if (tag && !(c.tags ?? []).includes(tag)) return false;
      if (!termo) return true;
      return rotuloDoContato(c.contacts, t).toLocaleLowerCase().includes(termo) ||
        (digitos.length >= 4 && (c.contacts?.phone_number ?? "").replace(/\D/g, "").includes(digitos));
    });
    return montarQuadro(visiveis, { fuso, automaticoDaOrg, agora });
  }, [conversas, busca, atendente, departamento, tag, fuso, automaticoDaOrg, agora, t]);

  const abertos = quadro.emAndamento.length + quadro.emEspera.length + quadro.naAutomacao.length;
  const setorDe = (c: Conversa) => filas.find((f) => f.id === c.sector_id)?.name;
  const cartao = (c: Cartao) => (
    <CartaoDaConversa key={c.id} c={c} agora={agora} setor={setorDe(c)} aberto={c.id === selecionada} onAbrir={onAbrir} />
  );
  const colunas = [
    { id: "andamento", titulo: t("Em andamento"), itens: quadro.emAndamento, vazio: t("Nenhum atendimento em andamento.") },
    { id: "espera", titulo: t("Em espera"), itens: quadro.emEspera, vazio: t("Ninguém esperando.") },
    { id: "automacao", titulo: t("Na automação"), itens: quadro.naAutomacao, vazio: t("Nenhuma conversa com a automação.") },
  ];
  const botaoDaAba = (id: typeof aba, rotulo: string, total: number) => (
    <button
      type="button"
      aria-pressed={aba === id}
      onClick={() => setAba(id)}
      className={cn(
        "h-9 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        aba === id ? "bg-primary text-primary-foreground" : "bg-surface text-text-muted hover:text-text",
      )}
    >
      {rotulo} ({total})
    </button>
  );

  return (
    <section
      aria-label={t("Quadro de atendimento")}
      data-testid="quadro-de-atendimento"
      // Atrás da janela aberta nada recebe foco nem leitura.
      inert={selecionada !== null}
      className="hidden h-[calc(100dvh-var(--faixas-de-cima,0px)-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] min-h-0 flex-col gap-3 md:flex"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="sr-only">{t("Atendimentos")}</h1>
        {botaoDaAba("abertos", t("Todos os atendimentos"), abertos)}
        {botaoDaAba("encerrados", t("Encerrados hoje"), quadro.encerradosHoje.length)}
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          <label className={cn(CAMPO, "flex w-56 items-center gap-2")}>
            <MagnifyingGlass size={16} aria-hidden className="shrink-0 text-text-muted" />
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              aria-label={t("Buscar por nome ou telefone")}
              placeholder={t("Nome ou telefone")}
              className="min-w-0 flex-1 bg-transparent outline-hidden placeholder:text-text-muted"
            />
          </label>
          <select aria-label={t("Número")} value={numero} onChange={(e) => setNumero(e.target.value)} className={cn(CAMPO, "max-w-48")}>
            <option value="">{t("Todos os números")}</option>
            {(numeros ?? []).map((n) => <option key={n.id} value={n.id}>{channelLabel(n, t)}</option>)}
          </select>
          <select aria-label={t("Atendente")} value={atendente} onChange={(e) => setAtendente(e.target.value)} className={cn(CAMPO, "max-w-48")}>
            <option value="">{t("Todos os atendentes")}</option>
            {atendentes.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
          {filas.length > 0 && (
            <select aria-label={t("Departamento")} value={departamento} onChange={(e) => setDepartamento(e.target.value)} className={cn(CAMPO, "max-w-48")}>
              <option value="">{t("Todos os departamentos")}</option>
              {filas.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              <option value={SEM_DEPARTAMENTO}>{t("Sem departamento")}</option>
            </select>
          )}
          {(tags.length > 0 || tag) && (
            <select aria-label={t("Tag")} value={tag} onChange={(e) => setTag(e.target.value)} className={cn(CAMPO, "max-w-40")}>
              <option value="">{t("Todas as tags")}</option>
              {/* A escolhida continua na lista mesmo se a última conversa com ela saiu do quadro. */}
              {(tags.includes(tag) || !tag ? tags : [tag, ...tags]).map((nome) => <option key={nome} value={nome}>{nome}</option>)}
            </select>
          )}
          <Link href="/app/inbox?ver=lista" className={cn(CAMPO, "leading-9 font-medium hover:border-accent")}>
            {t("Ver em lista")}
          </Link>
        </div>
      </header>
      {erro && <p role="alert" className="text-sm text-error-fg">{t("Não deu para carregar as conversas agora.")}</p>}
      {truncado && <p className="text-xs text-text-muted">{t("Há mais de 100 conversas. O quadro mostra as mais recentes; use a lista para ver todas.")}</p>}
      {aba === "abertos" ? (
        <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-[minmax(0,1fr)] gap-4">
          {colunas.map((coluna) => (
            <section key={coluna.id} data-coluna-do-quadro={coluna.id} aria-label={coluna.titulo} className="flex min-h-0 min-w-0 flex-col rounded-xl bg-surface-elevated">
              <header className="flex items-center justify-between px-4 py-3">
                <h2 className="text-sm font-semibold">{coluna.titulo}</h2>
                <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-text-muted">{coluna.itens.length}</span>
              </header>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
                {coluna.itens.map(cartao)}
                {coluna.itens.length === 0 && (
                  <p className="px-2 py-8 text-center text-sm text-text-muted">{carregando ? t("Carregando…") : coluna.vazio}</p>
                )}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-3 lg:grid-cols-3 2xl:grid-cols-4">{quadro.encerradosHoje.map(cartao)}</div>
          {quadro.encerradosHoje.length === 0 && (
            <p className="py-8 text-center text-sm text-text-muted">{carregando ? t("Carregando…") : t("Nada encerrado hoje ainda.")}</p>
          )}
        </div>
      )}
    </section>
  );
}
