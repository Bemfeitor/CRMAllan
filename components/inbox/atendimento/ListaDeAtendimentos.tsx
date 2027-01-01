"use client";

/**
 * A LISTA DE CLIENTES ao lado da conversa, na janela de atendimento: as mesmas colunas do quadro, em abas.
 * Trocar de cliente chama o mesmo `onAbrir` da Inbox, sem fechar a janela.
 */

import { useMemo, useState } from "react";

import { CartaoDaConversa, type Conversa } from "@/components/inbox/atendimento/QuadroDeAtendimento";
import { useT } from "@/hooks/i18n/useT";
import { useConversasDoPainel } from "@/hooks/inbox/useConversasDoPainel";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { montarQuadro } from "@/lib/inbox/quadro-de-atendimento";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const ABAS = [
  { id: "emAndamento", rotulo: "Andamento", vazio: "Nenhum atendimento em andamento." },
  { id: "emEspera", rotulo: "Espera", vazio: "Ninguém esperando." },
  { id: "naAutomacao", rotulo: "Automação", vazio: "Nenhuma conversa com a automação." },
] as const;

export function ListaDeAtendimentos({ selecionada, onAbrir, filas, className }: {
  selecionada: string;
  onAbrir: (id: string) => void;
  filas: ReadonlyArray<{ id: string; name: string }>;
  className?: string;
}) {
  const t = useT();
  const [escolhida, setEscolhida] = useState<(typeof ABAS)[number]["id"] | null>(null);
  const [busca, setBusca] = useState("");
  const { conversas, agora, fuso, automaticoDaOrg, carregando, erro } = useConversasDoPainel<Conversa>("");
  const quadro = useMemo(() => montarQuadro(conversas, { fuso, automaticoDaOrg, agora }), [conversas, fuso, automaticoDaOrg, agora]);
  // Sem escolha, a aba é a do cliente aberto.
  const aba = ABAS.find((a) => a.id === escolhida) ?? ABAS.find((a) => quadro[a.id].some((c) => c.id === selecionada)) ?? ABAS[0];
  const termo = busca.trim().toLocaleLowerCase();
  const digitos = termo.replace(/\D/g, "");
  const itens = quadro[aba.id].filter((c) => !termo || rotuloDoContato(c.contacts, t).toLocaleLowerCase().includes(termo) ||
    (digitos.length >= 4 && (c.contacts?.phone_number ?? "").replace(/\D/g, "").includes(digitos)));

  return (
    <aside aria-label={t("Clientes em atendimento")} data-testid="lista-de-atendimentos" className={cn("min-h-0 min-w-0 flex-col gap-2 border-r border-border bg-background p-2", className)}>
      <div className="grid grid-cols-3 gap-1">
        {ABAS.map((a) => (
          <button
            key={a.id} type="button" aria-pressed={a.id === aba.id} onClick={() => setEscolhida(a.id)}
            className={cn(
              "flex min-w-0 flex-col items-center rounded-md px-1 py-1.5 text-xs font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
              a.id === aba.id ? "bg-accent-soft text-accent" : "text-text-muted hover:bg-surface-elevated hover:text-text",
            )}
          >
            <span className="text-sm font-semibold tabular-nums">{quadro[a.id].length}</span>
            <span className="max-w-full truncate">{t(a.rotulo)}</span>
          </button>
        ))}
      </div>
      <label className="flex h-9 shrink-0 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm">
        <MagnifyingGlass size={16} aria-hidden className="shrink-0 text-text-muted" />
        <input
          type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Nome ou telefone")} aria-label={t("Buscar por nome ou telefone")}
          className="min-w-0 flex-1 bg-transparent outline-hidden placeholder:text-text-muted"
        />
      </label>
      {erro && <p role="alert" className="text-xs text-error-fg">{t("Não deu para carregar as conversas agora.")}</p>}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {itens.map((c) => (
          <CartaoDaConversa key={c.id} c={c} agora={agora} setor={filas.find((f) => f.id === c.sector_id)?.name} aberto={c.id === selecionada} onAbrir={onAbrir} />
        ))}
        {itens.length === 0 && <p className="px-2 py-6 text-center text-xs text-text-muted">{carregando ? t("Carregando…") : t(aba.vazio)}</p>}
      </div>
    </aside>
  );
}
