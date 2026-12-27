"use client";
import { Fragment, useEffect, useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { tituloDaConversa } from "@/components/team-chat/apresentacao";
import { BalaoDaMensagem } from "@/components/team-chat/BalaoDaMensagem";
import { Compositor } from "@/components/team-chat/Compositor";
import { DialogoDoGrupo } from "@/components/team-chat/DialogoDaConversa";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import {
  useApagarMensagem,
  useMarcarComoLida,
  useMensagensDaEquipe,
  useSairDoGrupo,
} from "@/hooks/team-chat/useTeamChat";
import { chaveDoDia, mensagensEmOrdem, outraPessoa, type ConversaDaEquipe } from "@/lib/team-chat/regras";
import { ArrowLeft, PencilSimple, SignOut } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

interface Props {
  conversa: ConversaDaEquipe;
  eu: string;
  podeEscrever: boolean;
  /** No celular a conversa ocupa a tela; é o caminho de volta para a lista. */
  onVoltar: () => void;
}

function SeparadorDeDia({ iso }: { iso: string }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  const dia = chaveDoDia(iso);
  const texto =
    dia === chaveDoDia(hoje.toISOString())
      ? t("Hoje")
      : dia === chaveDoDia(ontem.toISOString())
        ? t("Ontem")
        : new Date(iso).toLocaleDateString(tag, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <p className="my-3 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {texto}
    </p>
  );
}

export function ConversaAberta({ conversa, eu, podeEscrever, onVoltar }: Props) {
  const t = useT();
  const consulta = useMensagensDaEquipe(conversa.id);
  const apagar = useApagarMensagem(conversa.id);
  const sair = useSairDoGrupo(conversa.id);
  const { mutate: marcarComoLida } = useMarcarComoLida();
  const [apagando, setApagando] = useState<string | null>(null);
  const [saindo, setSaindo] = useState(false);
  const [editando, setEditando] = useState(false);

  // Só conta como lida com a aba à vista; quem volta para ela marca na volta.
  const { id, unread } = conversa;
  useEffect(() => {
    if (unread === 0) return;
    const marcar = () => {
      if (document.visibilityState === "visible") marcarComoLida(id);
    };
    marcar();
    document.addEventListener("visibilitychange", marcar);
    return () => document.removeEventListener("visibilitychange", marcar);
  }, [id, unread, marcarComoLida]);

  const mensagens = mensagensEmOrdem(consulta.data?.pages ?? []);
  const grupo = conversa.kind === "group";
  const outra = grupo ? null : outraPessoa(conversa, eu);
  const semDestinatario = !grupo && !outra?.active;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={tituloDaConversa(conversa, eu, t)}>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="shrink-0 md:hidden"
          aria-label={t("Voltar para as conversas")}
          onClick={onVoltar}
        >
          <ArrowLeft aria-hidden />
        </Button>
        <div className="min-w-0 flex-1 py-1">
          <h2 className="truncate text-sm font-semibold">{tituloDaConversa(conversa, eu, t)}</h2>
          {grupo && (
            <p className="truncate text-xs text-muted-foreground">
              {conversa.members.map((m) => (m.user_id === eu ? t("Você") : rotuloDoMembro(m, t))).join(", ")}
            </p>
          )}
        </div>
        {conversa.can_manage && podeEscrever && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="shrink-0"
            aria-label={t("Editar grupo")}
            onClick={() => setEditando(true)}
          >
            <PencilSimple aria-hidden />
          </Button>
        )}
        {grupo && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="shrink-0"
            aria-label={t("Sair do grupo")}
            onClick={() => setSaindo(true)}
          >
            <SignOut aria-hidden />
          </Button>
        )}
      </header>

      {/* `flex-col-reverse`: a conversa abre no fim e acompanha mensagem nova sem código de rolagem, e
          quem rolou para cima para ler fica onde está. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto p-3" tabIndex={0} role="log" aria-label={t("Mensagens")}>
        {consulta.isPending ? (
          <div className="space-y-3" role="status" aria-label={t("Carregando mensagens")}>
            <Skeleton className="h-10 w-1/2 rounded-2xl" />
            <Skeleton className="ml-auto h-10 w-2/5 rounded-2xl" />
            <Skeleton className="h-16 w-3/5 rounded-2xl" />
          </div>
        ) : consulta.isError && mensagens.length === 0 ? (
          <div className="m-auto space-y-3 text-center text-sm text-muted-foreground">
            <p>{t("Não foi possível carregar as mensagens.")}</p>
            <Button type="button" variant="outline" onClick={() => void consulta.refetch()}>
              {t("Tentar de novo")}
            </Button>
          </div>
        ) : mensagens.length === 0 ? (
          <p className="m-auto text-center text-sm text-muted-foreground">
            {podeEscrever && !semDestinatario
              ? t("Nenhuma mensagem ainda. Escreva a primeira.")
              : t("Nenhuma mensagem ainda")}
          </p>
        ) : (
          <div className="mb-auto space-y-1.5">
            {consulta.hasNextPage && (
              <div className="text-center">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={consulta.isFetchingNextPage}
                  onClick={() => void consulta.fetchNextPage().then((r) => r.isError && showApiError(r.error))}
                >
                  {consulta.isFetchingNextPage ? t("Carregando...") : t("Ver mensagens anteriores")}
                </Button>
              </div>
            )}
            {mensagens.map((mensagem, i) => {
              const anterior = mensagens[i - 1];
              const novoDia = !anterior || chaveDoDia(anterior.created_at) !== chaveDoDia(mensagem.created_at);
              const minha = mensagem.author_user_id === eu;
              return (
                <Fragment key={mensagem.id}>
                  {novoDia && <SeparadorDeDia iso={mensagem.created_at} />}
                  <BalaoDaMensagem
                    chatId={conversa.id}
                    mensagem={mensagem}
                    minha={minha}
                    mostrarAutor={
                      grupo && !minha && (novoDia || anterior?.author_user_id !== mensagem.author_user_id)
                    }
                    onApagar={minha && podeEscrever ? () => setApagando(mensagem.id) : null}
                  />
                </Fragment>
              );
            })}
          </div>
        )}
      </div>

      {!podeEscrever ? (
        <p className="border-t p-3 text-center text-sm text-muted-foreground">
          {t("Seu acesso é só de leitura: você acompanha a conversa, mas não envia mensagens.")}
        </p>
      ) : semDestinatario ? (
        <p className="border-t p-3 text-center text-sm text-muted-foreground">
          {t("Esta pessoa não faz mais parte da equipe. A conversa fica guardada para consulta.")}
        </p>
      ) : (
        <Compositor chatId={conversa.id} />
      )}

      {editando && <DialogoDoGrupo conversa={conversa} eu={eu} onFechar={() => setEditando(false)} />}

      <AlertDialog open={apagando !== null} onOpenChange={(aberto) => !aberto && setApagando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Apagar esta mensagem?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("O texto e o arquivo somem para todos e não voltam. No lugar aparece que a mensagem foi apagada.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => apagando && apagar.mutate(apagando)}>{t("Apagar")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={saindo} onOpenChange={setSaindo}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Sair deste grupo?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Você deixa de ver as mensagens. Para voltar, quem administra o grupo precisa adicionar você.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => sair.mutate(undefined, { onSuccess: onVoltar })}>
              {t("Sair do grupo")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
