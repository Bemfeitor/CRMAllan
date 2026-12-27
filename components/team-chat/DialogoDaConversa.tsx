"use client";
import { useState } from "react";

import { iniciaisDe } from "@/components/agenda/paleta";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { useCriarConversa, useEditarGrupo, usePessoasDaEquipe } from "@/hooks/team-chat/useTeamChat";
import { NOME_DO_GRUPO_MAXIMO, type ConversaDaEquipe, type PessoaDaEquipe } from "@/lib/team-chat/regras";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

/** Busca sem acento nem caixa: "joao" acha "João". */
const normalizar = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function EscolherPessoas({ children }: { children: (pessoa: PessoaDaEquipe, nome: string) => React.ReactNode }) {
  const t = useT();
  const { data, isPending, isError, refetch } = usePessoasDaEquipe(true);
  const [busca, setBusca] = useState("");
  if (isPending) {
    return (
      <div className="space-y-2" role="status" aria-label={t("Carregando a equipe")}>
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    );
  }
  if (isError) {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>{t("Não foi possível carregar a equipe.")}</p>
        <Button type="button" variant="outline" onClick={() => void refetch()}>
          {t("Tentar de novo")}
        </Button>
      </div>
    );
  }
  if (data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("Ainda não há outra pessoa na equipe. Convide alguém em Configurações, Equipe.")}
      </p>
    );
  }
  const pessoas = data
    .map((pessoa) => ({ pessoa, nome: rotuloDoMembro(pessoa, t) }))
    .filter(({ nome }) => normalizar(nome).includes(normalizar(busca.trim())))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={busca}
        aria-label={t("Buscar pessoa")}
        placeholder={t("Buscar pessoa")}
        onChange={(e) => setBusca(e.target.value)}
      />
      <ul className="max-h-64 overflow-y-auto">
        {pessoas.map(({ pessoa, nome }) => (
          <li key={pessoa.user_id}>{children(pessoa, nome)}</li>
        ))}
      </ul>
      {pessoas.length === 0 && <p className="text-sm text-muted-foreground">{t("Ninguém com esse nome.")}</p>}
    </div>
  );
}

interface FormularioProps {
  nomeInicial: string;
  membrosIniciais: string[];
  salvando: boolean;
  rotulo: string;
  onSalvar: (nome: string, membros: string[]) => void;
}

function FormularioDoGrupo({ nomeInicial, membrosIniciais, salvando, rotulo, onSalvar }: FormularioProps) {
  const t = useT();
  const [nome, setNome] = useState(nomeInicial);
  const [membros, setMembros] = useState(() => new Set(membrosIniciais));
  const pronto = nome.trim() !== "" && membros.size > 0;

  function alternar(id: string, dentro: boolean) {
    const proximo = new Set(membros);
    if (dentro) proximo.add(id);
    else proximo.delete(id);
    setMembros(proximo);
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (pronto && !salvando) onSalvar(nome.trim(), [...membros]);
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="nome-do-grupo">{t("Nome do grupo")}</Label>
        <Input
          id="nome-do-grupo"
          value={nome}
          maxLength={NOME_DO_GRUPO_MAXIMO}
          required
          onChange={(e) => setNome(e.target.value)}
        />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">{t("Quem participa")}</legend>
        <p className="text-xs text-muted-foreground">{t("Quem entra depois também vê as mensagens anteriores.")}</p>
        <EscolherPessoas>
          {(pessoa, rotuloDaPessoa) => (
            <CheckboxField
              className="py-1.5"
              label={rotuloDaPessoa}
              checked={membros.has(pessoa.user_id)}
              onChange={(e) => alternar(pessoa.user_id, e.target.checked)}
            />
          )}
        </EscolherPessoas>
      </fieldset>
      <DialogFooter>
        <Button type="submit" disabled={!pronto || salvando}>
          {salvando ? t("Salvando...") : rotulo}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface NovaProps {
  modo: "direct" | "group";
  onFechar: () => void;
  onCriada: (id: string) => void;
}

export function DialogoDeNovaConversa({ modo, onFechar, onCriada }: NovaProps) {
  const t = useT();
  const criar = useCriarConversa();
  const aoCriar = {
    onSuccess: ({ id }: { id: string }) => {
      onCriada(id);
      onFechar();
    },
  };
  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{modo === "direct" ? t("Nova conversa") : t("Novo grupo")}</DialogTitle>
          <DialogDescription>
            {modo === "direct"
              ? t("Escolha com quem você quer falar.")
              : t("Só quem participa vê as mensagens, nem a administração lê de fora.")}
          </DialogDescription>
        </DialogHeader>
        {modo === "direct" ? (
          <EscolherPessoas>
            {(pessoa, nome) => (
              <button
                type="button"
                disabled={criar.isPending}
                onClick={() => criar.mutate({ kind: "direct", user_id: pessoa.user_id }, aoCriar)}
                className="flex min-h-11 w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset disabled:opacity-50"
              >
                <Avatar className="h-8 w-8 shrink-0" aria-hidden>
                  <AvatarFallback className="bg-surface-elevated text-xs font-medium text-text-muted">
                    {iniciaisDe(nome)}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 truncate">{nome}</span>
              </button>
            )}
          </EscolherPessoas>
        ) : (
          <FormularioDoGrupo
            nomeInicial=""
            membrosIniciais={[]}
            salvando={criar.isPending}
            rotulo={t("Criar grupo")}
            onSalvar={(name, member_ids) => criar.mutate({ kind: "group", name, member_ids }, aoCriar)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DialogoDoGrupo({
  conversa,
  eu,
  onFechar,
}: {
  conversa: ConversaDaEquipe;
  eu: string;
  onFechar: () => void;
}) {
  const t = useT();
  const editar = useEditarGrupo(conversa.id);
  // A lista de quando o diálogo abriu: a releitura ao vivo não desfaz o que a pessoa está marcando, e
  // o servidor recebe só o que ELA mudou.
  const [antes] = useState(() => conversa.members.map((m) => m.user_id).filter((id) => id !== eu));

  function salvar(nome: string, membros: string[]) {
    const add = membros.filter((id) => !antes.includes(id));
    const remove = antes.filter((id) => !membros.includes(id));
    const renomeou = nome !== conversa.name;
    if (!renomeou && add.length === 0 && remove.length === 0) {
      onFechar();
      return;
    }
    editar.mutate({ ...(renomeou ? { name: nome } : {}), add, remove }, { onSuccess: onFechar });
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Editar grupo")}</DialogTitle>
          <DialogDescription>{t("Mude o nome e quem participa.")}</DialogDescription>
        </DialogHeader>
        <FormularioDoGrupo
          nomeInicial={conversa.name ?? ""}
          membrosIniciais={antes}
          salvando={editar.isPending}
          rotulo={t("Salvar")}
          onSalvar={salvar}
        />
      </DialogContent>
    </Dialog>
  );
}
