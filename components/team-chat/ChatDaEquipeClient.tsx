"use client";
import { useState } from "react";

import { EmptyState } from "@/components/empty/EmptyState";
import { ConversaAberta } from "@/components/team-chat/ConversaAberta";
import { DialogoDeNovaConversa } from "@/components/team-chat/DialogoDaConversa";
import { ListaDeConversas } from "@/components/team-chat/ListaDeConversas";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useConversasDaEquipe, useTeamChatAoVivo } from "@/hooks/team-chat/useTeamChat";
import { roleAtLeast } from "@/lib/auth/types";
import { ChatsCircle, Plus, UsersThree } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** Lista à esquerda e conversa à direita; no celular, uma de cada vez. */
export function ChatDaEquipeClient() {
  const t = useT();
  const { user, activeOrg } = useAuth();
  const podeEscrever = roleAtLeast(activeOrg?.role, "agent");
  const lista = useConversasDaEquipe();
  const [aberta, setAberta] = useState<string | null>(null);
  const [criando, setCriando] = useState<"direct" | "group" | null>(null);
  useTeamChatAoVivo(activeOrg?.orgId ?? null, user.id, aberta);

  const conversas = lista.data ?? [];
  // Quem saiu do grupo (ou foi tirado) deixa de tê-lo na lista, e a conversa fecha sozinha.
  const conversa = conversas.find((c) => c.id === aberta) ?? null;

  return (
    <div className="flex h-[calc(100dvh-var(--faixas-de-cima,0px)-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] min-h-[24rem] flex-col gap-4">
      <header className={cn("flex flex-wrap items-center gap-2", conversa && "max-md:hidden")}>
        <h1 className="mr-auto text-2xl font-semibold tracking-tight">{t("Chat da equipe")}</h1>
        {podeEscrever && (
          <>
            <Button type="button" variant="outline" onClick={() => setCriando("group")}>
              <UsersThree aria-hidden />
              {t("Novo grupo")}
            </Button>
            <Button type="button" onClick={() => setCriando("direct")}>
              <Plus aria-hidden />
              {t("Nova conversa")}
            </Button>
          </>
        )}
      </header>

      {lista.isPending ? (
        <div className="space-y-2" role="status" aria-label={t("Carregando conversas")}>
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : lista.isError && conversas.length === 0 ? (
        <div className="m-auto space-y-3 text-center text-sm text-muted-foreground">
          <p>{t("Não foi possível carregar as conversas da equipe.")}</p>
          <Button type="button" variant="outline" onClick={() => void lista.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : conversas.length === 0 ? (
        <EmptyState
          icon={ChatsCircle}
          headline={t("Nenhuma conversa com a equipe ainda")}
          subcopy={
            podeEscrever
              ? t("Fale com um colega ou crie um grupo. O cliente não vê nada do que é dito aqui.")
              : t("Quando alguém da equipe falar com você, a conversa aparece aqui.")
          }
          {...(podeEscrever
            ? { primary: { label: t("Nova conversa"), onClick: () => setCriando("direct") } }
            : {})}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-md border bg-card md:grid-cols-[20rem_minmax(0,1fr)]">
          <div className={cn("min-h-0 overflow-y-auto md:border-r", conversa && "max-md:hidden")}>
            <ListaDeConversas conversas={conversas} eu={user.id} aberta={aberta} onAbrir={setAberta} />
          </div>
          <div className={cn("min-h-0", !conversa && "max-md:hidden")}>
            {conversa ? (
              // A chave zera rascunho, gravação e diálogos ao trocar de conversa.
              <ConversaAberta
                key={conversa.id}
                conversa={conversa}
                eu={user.id}
                podeEscrever={podeEscrever}
                onVoltar={() => setAberta(null)}
              />
            ) : (
              <p className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
                {t("Escolha uma conversa na lista.")}
              </p>
            )}
          </div>
        </div>
      )}

      {criando && (
        <DialogoDeNovaConversa modo={criando} onFechar={() => setCriando(null)} onCriada={setAberta} />
      )}
    </div>
  );
}
