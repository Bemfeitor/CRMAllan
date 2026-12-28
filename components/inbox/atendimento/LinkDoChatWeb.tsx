"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import { Copy, Globe } from "@/lib/ui/icons";

interface Props {
  conversaId: string;
  /** Escreve no compositor. `false` = a conversa não aceita resposta agora. */
  onColocarNaMensagem: (texto: string) => boolean;
}

/**
 * Gera o link pessoal para o cliente continuar a conversa no chat web. O link é copiado ou vai
 * para o compositor: quem envia é sempre a pessoa.
 */
export function LinkDoChatWeb({ conversaId, onColocarNaMensagem }: Props) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function gerar() {
    setUrl(null);
    setErro(null);
    try {
      const res = await apiClient.post<{ data: { url: string } }>(`/api/v1/conversations/${conversaId}/webchat-link`, {});
      setUrl(res.data.url);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : t("Não foi possível gerar o link. Tente de novo."));
    }
  }

  async function copiar() {
    if (!url) return;
    if (await copyToClipboard(url)) toast.success(t("Link copiado"));
    else toast.error(t("Não foi possível copiar. Selecione o link e copie."));
  }

  function colocar() {
    if (!url) return;
    if (!onColocarNaMensagem(`${t("Vamos continuar pelo nosso chat? É só tocar no link:")} ${url}`)) {
      toast.error(t("Esta conversa não aceita resposta agora. Copie o link."));
      return;
    }
    setAberto(false);
  }

  return (
    <Dialog
      open={aberto}
      onOpenChange={(abrir) => {
        setAberto(abrir);
        if (abrir) void gerar();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Globe size={16} aria-hidden />
          {t("Continuar pelo chat web")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Continuar pelo chat web")}</DialogTitle>
          <DialogDescription>
            {t("O link é só deste cliente, abre uma vez e vale por 7 dias. A conversa nova chega aqui, com o mesmo atendente.")}
          </DialogDescription>
        </DialogHeader>
        {erro ? (
          <p role="alert" className="text-sm text-destructive">{erro}</p>
        ) : (
          <Input readOnly value={url ?? t("Gerando o link…")} aria-label={t("Link do chat web")} onFocus={(e) => e.target.select()} />
        )}
        <DialogFooter className="gap-2">
          {erro ? (
            <Button variant="outline" onClick={() => void gerar()}>{t("Tentar de novo")}</Button>
          ) : (
            <>
              <Button variant="outline" className="gap-1.5" disabled={!url} onClick={() => void copiar()}>
                <Copy size={16} aria-hidden />
                {t("Copiar link")}
              </Button>
              <Button disabled={!url} onClick={colocar}>{t("Colocar na mensagem")}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
